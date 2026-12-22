import { pool } from "../lib/db-pool.js"
import { createSchemaEnsurer } from "../lib/schema-guard.js"
import { NEEDS_ATTENTION, SWEEP_CONCURRENCY, forEachLimit } from "./concurrency.js"
import { razorpay } from "./razorpay-client.js"

/**
 * Refunds for a second payment captured on an order that is already paid (booking or membership).
 *
 * The refund is owed the moment the duplicate is seen, so it is written down first (one row per
 * Razorpay payment id: a redelivered webhook or a second route cannot queue it twice), then sent.
 * If Razorpay is down the sweep retries with backoff. Before every request Razorpay is asked whether
 * a refund we started for this payment already exists (matched on our notes), so a crash between
 * "Razorpay accepted it" and "we saved the id" never produces a second refund.
 *
 *   status: PENDING -> REQUESTING -> INITIATED -> PROCESSED   (or FAILED, needs a human)
 */

const MAX_ATTEMPTS = 12
const REASON = "duplicate_payment"

function plog(event, fields = {}) {
  console.log(JSON.stringify({ ts: new Date().toISOString(), scope: "payments", event, ...fields }))
}

export const ensureDuplicateRefundSchema = createSchemaEnsurer({
  name: "duplicate-refunds",
  async migrate(client) {
    await client.query(`
      CREATE TABLE IF NOT EXISTS razorpay_duplicate_refunds (
        razorpay_payment_id VARCHAR(64) PRIMARY KEY,
        purpose VARCHAR(16) NOT NULL,
        ref_id UUID NOT NULL,
        razorpay_order_id VARCHAR(64),
        amount_paise BIGINT NOT NULL CHECK (amount_paise > 0),
        status VARCHAR(16) NOT NULL DEFAULT 'PENDING',
        refund_id VARCHAR(64),
        attempts INT NOT NULL DEFAULT 0,
        last_error VARCHAR(128),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `)
    await client.query(`CREATE INDEX IF NOT EXISTS razorpay_duplicate_refunds_status_idx ON razorpay_duplicate_refunds (status, updated_at)`)
  },
})

async function journal(row, eventType, source, detail) {
  // Booking payments keep their history in razorpay_payment_events; memberships have no journal.
  if (row.purpose !== "BOOKING") return
  await pool
    .query(`INSERT INTO razorpay_payment_events (payment_id, event_type, source, detail) VALUES ($1, $2, $3, $4::jsonb)`, [row.ref_id, eventType, source, JSON.stringify(detail)])
    .catch(() => undefined)
}

function notesFor(row) {
  // Same note shapes the booking / membership flows used before, so old refunds are still recognised.
  return row.purpose === "MEMBERSHIP"
    ? { purpose: "membership", purchase_ref: row.ref_id, reason: REASON }
    : { payment_ref: row.ref_id, reason: REASON }
}

function isOurs(row, item) {
  return item?.notes?.reason === REASON && (item.notes.payment_ref === row.ref_id || item.notes.purchase_ref === row.ref_id)
}

/**
 * Records that `paymentId` must be refunded in full and tries once right away.
 * Idempotent: calling it again for the same payment only retries a still-pending refund.
 */
export async function queueDuplicateRefund({ purpose, refId, orderId, paymentId, amountPaise, source = "SERVER" }) {
  if (!paymentId || !(Number(amountPaise) > 0)) return { result: "IGNORED" }
  await ensureDuplicateRefundSchema()
  const { rowCount } = await pool.query(
    `INSERT INTO razorpay_duplicate_refunds (razorpay_payment_id, purpose, ref_id, razorpay_order_id, amount_paise)
     VALUES ($1, $2, $3, $4, $5) ON CONFLICT (razorpay_payment_id) DO NOTHING`,
    [paymentId, purpose, refId, orderId ?? null, Math.round(Number(amountPaise))]
  )
  if (rowCount) plog("duplicate_payment_refund_queued", { purpose, ref: refId, paymentId, amountPaise: Number(amountPaise), source })
  const { rows } = await pool.query(
    `UPDATE razorpay_duplicate_refunds SET status = 'REQUESTING', attempts = attempts + 1, updated_at = NOW()
     WHERE razorpay_payment_id = $1 AND status = 'PENDING' RETURNING *`,
    [paymentId]
  )
  if (!rows[0]) return { result: "DUPLICATE_REFUND_IN_PROGRESS" }
  return sendRefund(rows[0], source)
}

/** `row` must already be claimed (status REQUESTING) by this caller. Never throws. */
async function sendRefund(row, source) {
  try {
    const existing = ((await razorpay.fetchPaymentRefunds(row.razorpay_payment_id))?.items ?? []).find(item => isOurs(row, item) && item.status !== "failed")
    const refund =
      existing ?? (await razorpay.refundPayment({ paymentId: row.razorpay_payment_id, amountPaise: Number(row.amount_paise), notes: notesFor(row) }))
    const status = refund.status === "processed" ? "PROCESSED" : "INITIATED"
    await pool.query(
      `UPDATE razorpay_duplicate_refunds SET status = $2, refund_id = COALESCE(refund_id, $3), last_error = NULL, updated_at = NOW()
       WHERE razorpay_payment_id = $1 AND status = 'REQUESTING'`,
      [row.razorpay_payment_id, status, refund.id ?? null]
    )
    await journal(row, "DUPLICATE_PAYMENT_REFUNDED", source, { paymentId: row.razorpay_payment_id, refundId: refund.id, adopted: Boolean(existing) })
    plog("duplicate_payment_refunded", { purpose: row.purpose, ref: row.ref_id, paymentId: row.razorpay_payment_id, refundId: refund.id, status: refund.status, adopted: Boolean(existing), source })
    return { result: "DUPLICATE_REFUNDED" }
  } catch (error) {
    const code = `${error?.code ?? error?.message ?? "error"}`.slice(0, 128)
    const giveUp = Number(row.attempts) >= MAX_ATTEMPTS
    await pool
      .query(`UPDATE razorpay_duplicate_refunds SET status = $2, last_error = $3, updated_at = NOW() WHERE razorpay_payment_id = $1 AND status = 'REQUESTING'`, [
        row.razorpay_payment_id,
        giveUp ? "FAILED" : "PENDING",
        code,
      ])
      .catch(() => undefined)
    await journal(row, "DUPLICATE_PAYMENT_REFUND_FAILED", source, { paymentId: row.razorpay_payment_id, code, attempts: Number(row.attempts), gaveUp: giveUp })
    plog("duplicate_payment_refund_failed", {
      purpose: row.purpose,
      ref: row.ref_id,
      paymentId: row.razorpay_payment_id,
      attempts: Number(row.attempts),
      code,
      source,
      ...(giveUp ? { alert: NEEDS_ATTENTION } : {}),
    })
    return { result: giveUp ? "DUPLICATE_REFUND_FAILED" : "DUPLICATE_REFUND_PENDING" }
  }
}

/** refund.processed / refund.failed webhook. Returns null when the refund is not a duplicate refund. */
export async function applyDuplicateRefundWebhook({ refund, eventType }) {
  const paymentId = `${refund?.payment_id ?? ""}`
  if (!paymentId) return null
  await ensureDuplicateRefundSchema()
  const row = (await pool.query(`SELECT * FROM razorpay_duplicate_refunds WHERE razorpay_payment_id = $1`, [paymentId])).rows[0]
  if (!row) return null
  if (row.refund_id ? row.refund_id !== refund.id : !isOurs(row, refund)) return null
  if (eventType === "refund.processed") {
    await pool.query(
      `UPDATE razorpay_duplicate_refunds SET status = 'PROCESSED', refund_id = COALESCE(refund_id, $2), updated_at = NOW() WHERE razorpay_payment_id = $1 AND status <> 'PROCESSED'`,
      [paymentId, refund.id ?? null]
    )
    plog("duplicate_refund_processed", { purpose: row.purpose, ref: row.ref_id, paymentId, refundId: refund.id, source: "WEBHOOK" })
    return "DUPLICATE_REFUND_PROCESSED"
  }
  if (eventType === "refund.failed") {
    await pool.query(`UPDATE razorpay_duplicate_refunds SET status = 'FAILED', updated_at = NOW() WHERE razorpay_payment_id = $1 AND status <> 'PROCESSED'`, [paymentId])
    plog("duplicate_refund_failed_needs_attention", { purpose: row.purpose, ref: row.ref_id, paymentId, refundId: refund.id, alert: NEEDS_ATTENTION })
    return "DUPLICATE_REFUND_FAILED"
  }
  return "IGNORED"
}

/**
 * Sweep. Every row is claimed with `FOR UPDATE SKIP LOCKED` and a status / timestamp change in the
 * same statement, so two instances running the sweep never act on the same refund.
 */
export async function reconcileDuplicateRefunds({ limit = 20 } = {}) {
  await ensureDuplicateRefundSchema()
  await pool.query(`UPDATE razorpay_duplicate_refunds SET status = 'PENDING' WHERE status = 'REQUESTING' AND updated_at < NOW() - interval '2 minutes'`)
  // Backoff: one more minute of wait per failed attempt, capped at 15 minutes.
  const { rows: pending } = await pool.query(
    `UPDATE razorpay_duplicate_refunds SET status = 'REQUESTING', attempts = attempts + 1, updated_at = NOW()
     WHERE razorpay_payment_id IN (
       SELECT razorpay_payment_id FROM razorpay_duplicate_refunds
       WHERE status = 'PENDING' AND updated_at < NOW() - make_interval(mins => LEAST(attempts, 15))
       ORDER BY updated_at ASC LIMIT $1 FOR UPDATE SKIP LOCKED
     ) RETURNING *`,
    [limit]
  )
  await forEachLimit(pending, SWEEP_CONCURRENCY, row => sendRefund(row, "SWEEP"))

  // Refunds Razorpay accepted but whose webhook never arrived. Bumping updated_at is the lease.
  const { rows: initiated } = await pool.query(
    `UPDATE razorpay_duplicate_refunds SET updated_at = NOW()
     WHERE razorpay_payment_id IN (
       SELECT razorpay_payment_id FROM razorpay_duplicate_refunds
       WHERE status = 'INITIATED' AND refund_id IS NOT NULL AND updated_at < NOW() - interval '5 minutes'
       ORDER BY updated_at ASC LIMIT $1 FOR UPDATE SKIP LOCKED
     ) RETURNING *`,
    [limit]
  )
  await forEachLimit(initiated, SWEEP_CONCURRENCY, async row => {
    try {
      const refund = await razorpay.fetchRefund(row.refund_id)
      if (refund.status === "processed") {
        await pool.query(`UPDATE razorpay_duplicate_refunds SET status = 'PROCESSED', updated_at = NOW() WHERE razorpay_payment_id = $1 AND status = 'INITIATED'`, [row.razorpay_payment_id])
        plog("duplicate_refund_processed", { purpose: row.purpose, ref: row.ref_id, paymentId: row.razorpay_payment_id, refundId: row.refund_id, source: "SWEEP" })
      } else if (refund.status === "failed") {
        await pool.query(`UPDATE razorpay_duplicate_refunds SET status = 'FAILED', updated_at = NOW() WHERE razorpay_payment_id = $1 AND status = 'INITIATED'`, [row.razorpay_payment_id])
        plog("duplicate_refund_failed_needs_attention", { purpose: row.purpose, ref: row.ref_id, paymentId: row.razorpay_payment_id, refundId: row.refund_id, alert: NEEDS_ATTENTION })
      }
    } catch (error) {
      plog("duplicate_refund_status_lookup_failed", { paymentId: row.razorpay_payment_id, code: error?.code ?? null })
    }
  })
  if (pending.length || initiated.length) plog("duplicate_refund_sweep_done", { attempted: pending.length, checked: initiated.length })
}
