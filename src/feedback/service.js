import { v4 as uuid } from "uuid"
import { pool } from "../lib/db-pool.js"
import { createSchemaEnsurer } from "../lib/schema-guard.js"
import { getBookingById } from "../bookings/repository.js"
import { normalizeBookingStatus } from "../bookings/validators.js"
import { notifyRole, notifyUser } from "../notifications/service.js"

export const ensureFeedbackSchema = createSchemaEnsurer({
  name: "feedback",
  async migrate(client) {
    await client.query(`
      CREATE TABLE IF NOT EXISTS feedback (
        id UUID PRIMARY KEY,
        booking_id UUID NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
        customer_id UUID REFERENCES users(id) ON DELETE SET NULL,
        customer_name VARCHAR(255) NOT NULL,
        service_name VARCHAR(255),
        stylist_id UUID REFERENCES users(id) ON DELETE SET NULL,
        stylist_name VARCHAR(255),
        rating SMALLINT NOT NULL,
        comment TEXT,
        type VARCHAR(16) NOT NULL DEFAULT 'FEEDBACK',
        status VARCHAR(16) NOT NULL DEFAULT 'OPEN',
        admin_response TEXT,
        resolved_by UUID REFERENCES users(id) ON DELETE SET NULL,
        resolved_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        CONSTRAINT feedback_booking_uq UNIQUE (booking_id),
        CONSTRAINT feedback_rating_range CHECK (rating BETWEEN 1 AND 5)
      )
    `)
    await client.query(`CREATE INDEX IF NOT EXISTS feedback_status_idx ON feedback(status)`)
    await client.query(`CREATE INDEX IF NOT EXISTS feedback_customer_id_idx ON feedback(customer_id)`)
    await client.query(`CREATE INDEX IF NOT EXISTS feedback_created_at_idx ON feedback(created_at)`)
    // "What stood out" chips the customer picks, and a note only the salon team sees.
    await client.query(`ALTER TABLE feedback ADD COLUMN IF NOT EXISTS tags TEXT[] NOT NULL DEFAULT '{}'`)
    await client.query(`ALTER TABLE feedback ADD COLUMN IF NOT EXISTS internal_note TEXT`)
    await client.query(`ALTER TABLE feedback ADD COLUMN IF NOT EXISTS responded_at TIMESTAMPTZ`)
  },
})

/**
 * The chips a customer can pick after rating a visit. Kept to a fixed list so the admin page can
 * count them ("what clients mention") without free-text noise. Unknown values are dropped.
 */
export const FEEDBACK_TAGS = [
  "Great result",
  "Friendly stylist",
  "On time",
  "Clean salon",
  "Relaxing",
  "Good value",
  "Long wait",
  "Rushed",
  "Not what I asked for",
  "Cleanliness",
  "Pricing",
  "Staff attitude",
]
const TAG_SET = new Set(FEEDBACK_TAGS)

function normalizeTags(tags) {
  if (!Array.isArray(tags)) return []
  return [...new Set(tags.map(tag => `${tag ?? ""}`.trim()).filter(tag => TAG_SET.has(tag)))].slice(0, 6)
}

function customerOwnsBooking(booking, actorUser) {
  const email = `${actorUser?.email ?? ""}`.trim().toLowerCase()
  const phone = `${actorUser?.phone ?? ""}`.trim()
  const bookingEmail = `${booking?.customerEmail ?? ""}`.trim().toLowerCase()
  const bookingPhone = `${booking?.customerPhone ?? ""}`.trim()
  if (booking?.createdBy && actorUser?.id && booking.createdBy === actorUser.id) return true
  if (email && bookingEmail && email === bookingEmail) return true
  if (phone && bookingPhone && phone === bookingPhone) return true
  return false
}

function toFeedbackDto(row) {
  return {
    id: row.id,
    bookingId: row.booking_id,
    customerId: row.customer_id ?? null,
    customerName: row.customer_name,
    serviceName: row.service_name ?? "",
    stylistId: row.stylist_id ?? null,
    stylistName: row.stylist_name ?? "",
    rating: Number(row.rating ?? 0),
    comment: row.comment ?? "",
    type: row.type,
    status: row.status,
    adminResponse: row.admin_response ?? "",
    tags: Array.isArray(row.tags) ? row.tags : [],
    internalNote: row.internal_note ?? "",
    respondedAt: row.responded_at ?? null,
    resolvedAt: row.resolved_at ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

/** Customer-facing view: the internal note is staff-only, so it is blanked rather than sent. */
function toCustomerFeedbackDto(row) {
  return { ...toFeedbackDto(row), internalNote: "" }
}

export async function createCustomerFeedback({ bookingId, actorUser, rating, comment, type, tags }) {
  await ensureFeedbackSchema()
  const booking = await getBookingById(bookingId)
  if (!booking) throw Object.assign(new Error("Booking not found"), { code: "NOT_FOUND" })
  if (!customerOwnsBooking(booking, actorUser)) {
    throw Object.assign(new Error("Forbidden"), { code: "FORBIDDEN" })
  }
  if (normalizeBookingStatus(booking.status) !== "COMPLETED") {
    throw Object.assign(new Error("You can only review a completed service"), { code: "BAD_REQUEST" })
  }
  const numericRating = Number(rating)
  if (!Number.isInteger(numericRating) || numericRating < 1 || numericRating > 5) {
    throw Object.assign(new Error("Rating must be a whole number between 1 and 5"), { code: "BAD_REQUEST" })
  }
  const normalizedType = `${type ?? ""}`.trim().toUpperCase() === "COMPLAINT" ? "COMPLAINT" : "FEEDBACK"
  const normalizedComment = `${comment ?? ""}`.trim().slice(0, 2000) || null

  try {
    const { rows } = await pool.query(
      `
        INSERT INTO feedback (
          id, booking_id, customer_id, customer_name, service_name, stylist_id, stylist_name,
          rating, comment, type, status, tags
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'OPEN', $11)
        RETURNING *
      `,
      [
        uuid(),
        booking.id,
        actorUser?.id ?? null,
        booking.customer,
        booking.service,
        booking.stylistId,
        booking.stylistName,
        numericRating,
        normalizedComment,
        normalizedType,
        normalizeTags(tags),
      ]
    )
    const feedback = toCustomerFeedbackDto(rows[0])
    notifyRole({
      role: "ADMIN",
      type: normalizedType === "COMPLAINT" ? "FEEDBACK_COMPLAINT" : "FEEDBACK_NEW",
      title: normalizedType === "COMPLAINT" ? "New complaint received" : "New review received",
      body: `${booking.customer} rated ${booking.service} ${numericRating}★${normalizedComment ? `: "${normalizedComment.slice(0, 120)}"` : "."}`,
      data: { feedbackId: feedback.id, bookingId: booking.id },
    }).catch(error => console.error("notify_feedback_new_failed", error))
    return feedback
  } catch (error) {
    if (error?.code === "23505") {
      throw Object.assign(new Error("You have already reviewed this booking"), { code: "BAD_REQUEST" })
    }
    throw error
  }
}

export async function listCustomerFeedback(actorUser) {
  await ensureFeedbackSchema()
  const { rows } = await pool.query(
    `SELECT * FROM feedback WHERE customer_id = $1 ORDER BY created_at DESC LIMIT 200`,
    [actorUser?.id ?? null]
  )
  return rows.map(toCustomerFeedbackDto)
}

export async function listAdminFeedback({ status, type, rating, replied, stylistId, tag, q, sort, limit = 100, offset = 0 } = {}) {
  await ensureFeedbackSchema()
  const where = []
  const values = []
  const normalizedStatus = `${status ?? ""}`.trim().toUpperCase()
  const normalizedType = `${type ?? ""}`.trim().toUpperCase()
  if (["OPEN", "REVIEWED", "RESOLVED"].includes(normalizedStatus)) {
    values.push(normalizedStatus)
    where.push(`status = $${values.length}`)
  }
  if (["FEEDBACK", "COMPLAINT"].includes(normalizedType)) {
    values.push(normalizedType)
    where.push(`type = $${values.length}`)
  }
  const stars = Number(rating)
  if (Number.isInteger(stars) && stars >= 1 && stars <= 5) {
    values.push(stars)
    where.push(`rating = $${values.length}`)
  }
  if (replied === "yes") where.push(`COALESCE(admin_response, '') <> ''`)
  if (replied === "no") where.push(`COALESCE(admin_response, '') = ''`)
  const stylist = `${stylistId ?? ""}`.trim()
  if (/^[0-9a-f-]{36}$/i.test(stylist)) {
    values.push(stylist)
    where.push(`stylist_id = $${values.length}`)
  }
  if (TAG_SET.has(`${tag ?? ""}`)) {
    values.push(`${tag}`)
    where.push(`$${values.length} = ANY(tags)`)
  }
  const search = `${q ?? ""}`.trim().slice(0, 80)
  if (search) {
    values.push(`%${search.replace(/[%_\\]/g, ch => `\\${ch}`)}%`)
    const i = values.length
    where.push(`(customer_name ILIKE $${i} OR comment ILIKE $${i} OR service_name ILIKE $${i} OR stylist_name ILIKE $${i})`)
  }
  const order = { oldest: "created_at ASC", lowest: "rating ASC, created_at DESC", highest: "rating DESC, created_at DESC" }[sort] ?? "created_at DESC"
  values.push(Math.min(Math.max(Number(limit) || 100, 1), 200))
  values.push(Math.max(Number(offset) || 0, 0))
  const { rows } = await pool.query(
    `
      SELECT *
      FROM feedback
      ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
      ORDER BY ${order}
      LIMIT $${values.length - 1} OFFSET $${values.length}
    `,
    values
  )
  return rows.map(toFeedbackDto)
}

export async function getFeedbackSummary() {
  await ensureFeedbackSchema()
  const { rows } = await pool.query(`
    SELECT
      COUNT(*)::INT AS total,
      COALESCE(AVG(rating), 0)::FLOAT AS average_rating,
      COUNT(*) FILTER (WHERE type = 'COMPLAINT')::INT AS total_complaints,
      COUNT(*) FILTER (WHERE status = 'OPEN')::INT AS open_count,
      COUNT(*) FILTER (WHERE status = 'RESOLVED')::INT AS resolved_count,
      COUNT(*) FILTER (WHERE COALESCE(admin_response, '') = '')::INT AS unreplied_count,
      COUNT(*) FILTER (WHERE type = 'COMPLAINT' AND status <> 'RESOLVED')::INT AS open_complaints,
      COUNT(*) FILTER (WHERE created_at >= NOW() - INTERVAL '30 days')::INT AS last30_count,
      COALESCE(AVG(rating) FILTER (WHERE created_at >= NOW() - INTERVAL '30 days'), 0)::FLOAT AS last30_average,
      COALESCE(AVG(rating) FILTER (WHERE created_at < NOW() - INTERVAL '30 days' AND created_at >= NOW() - INTERVAL '60 days'), 0)::FLOAT AS prev30_average,
      COALESCE(AVG(EXTRACT(EPOCH FROM (responded_at - created_at)) / 3600) FILTER (WHERE responded_at IS NOT NULL), 0)::FLOAT AS avg_response_hours
    FROM feedback
  `)
  const [{ rows: dist }, { rows: stylists }, { rows: tags }] = await Promise.all([
    pool.query(`SELECT rating, COUNT(*)::INT AS count FROM feedback GROUP BY rating`),
    pool.query(`
      SELECT stylist_id, MAX(stylist_name) AS stylist_name, COUNT(*)::INT AS count, AVG(rating)::FLOAT AS average
      FROM feedback
      WHERE stylist_id IS NOT NULL
      GROUP BY stylist_id
      ORDER BY AVG(rating) DESC, COUNT(*) DESC
      LIMIT 12
    `),
    pool.query(`
      SELECT tag, COUNT(*)::INT AS count
      FROM feedback, UNNEST(tags) AS tag
      GROUP BY tag
      ORDER BY COUNT(*) DESC
      LIMIT 12
    `),
  ])
  const distribution = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 }
  for (const r of dist) distribution[Number(r.rating)] = Number(r.count)
  const round1 = n => Math.round(Number(n ?? 0) * 10) / 10
  const row = rows[0] ?? {}
  return {
    total: Number(row.total ?? 0),
    averageRating: round1(row.average_rating),
    totalComplaints: Number(row.total_complaints ?? 0),
    openCount: Number(row.open_count ?? 0),
    resolvedCount: Number(row.resolved_count ?? 0),
    unrepliedCount: Number(row.unreplied_count ?? 0),
    openComplaints: Number(row.open_complaints ?? 0),
    last30Count: Number(row.last30_count ?? 0),
    last30Average: round1(row.last30_average),
    prev30Average: round1(row.prev30_average),
    avgResponseHours: round1(row.avg_response_hours),
    distribution,
    stylists: stylists.map(s => ({ stylistId: s.stylist_id, stylistName: s.stylist_name ?? "", count: Number(s.count), average: round1(s.average) })),
    tags: tags.map(t => ({ tag: t.tag, count: Number(t.count) })),
  }
}

export async function updateFeedbackStatus({ feedbackId, status, adminResponse, internalNote, actorUserId }) {
  await ensureFeedbackSchema()
  const normalizedStatus = `${status ?? ""}`.trim().toUpperCase()
  if (!["OPEN", "REVIEWED", "RESOLVED"].includes(normalizedStatus)) {
    throw Object.assign(new Error("Status must be OPEN, REVIEWED, or RESOLVED"), { code: "BAD_REQUEST" })
  }
  const response = `${adminResponse ?? ""}`.trim().slice(0, 2000) || null
  // undefined = leave the note alone; "" clears it.
  const note = internalNote === undefined ? undefined : `${internalNote ?? ""}`.trim().slice(0, 2000)
  const resolved = normalizedStatus === "RESOLVED"
  const { rows: before } = await pool.query(`SELECT admin_response FROM feedback WHERE id = $1`, [feedbackId])
  const replyChanged = Boolean(response) && response !== (before[0]?.admin_response ?? null)
  const { rows } = await pool.query(
    `
      UPDATE feedback
      SET
        status = $2,
        admin_response = COALESCE($3, admin_response),
        resolved_by = CASE WHEN $4 THEN $5 ELSE resolved_by END,
        resolved_at = CASE WHEN $4 THEN NOW() ELSE resolved_at END,
        internal_note = CASE WHEN $6 THEN $7 ELSE internal_note END,
        responded_at = CASE WHEN $8 THEN NOW() ELSE responded_at END,
        updated_at = NOW()
      WHERE id = $1
      RETURNING *
    `,
    [feedbackId, normalizedStatus, response, resolved, actorUserId ?? null, note !== undefined, note || null, replyChanged]
  )
  if (!rows[0]) throw Object.assign(new Error("Feedback entry not found"), { code: "NOT_FOUND" })
  const feedback = toFeedbackDto(rows[0])
  if (replyChanged && rows[0].customer_id) {
    notifyUser({
      userId: rows[0].customer_id,
      type: "FEEDBACK_RESPONDED",
      title: "The salon replied to your review",
      body: response,
      data: { feedbackId: feedback.id, bookingId: feedback.bookingId },
    }).catch(error => console.error("notify_feedback_responded_failed", error))
  }
  return feedback
}

/** A stylist's own reviews. Customers appear by first name only; internal notes are never sent. */
export async function listStylistFeedback(stylistId) {
  await ensureFeedbackSchema()
  const [{ rows }, { rows: dist }, { rows: tags }] = await Promise.all([
    pool.query(`SELECT * FROM feedback WHERE stylist_id = $1 ORDER BY created_at DESC LIMIT 30`, [stylistId]),
    pool.query(`SELECT rating, COUNT(*)::INT AS count FROM feedback WHERE stylist_id = $1 GROUP BY rating`, [stylistId]),
    pool.query(
      `SELECT tag, COUNT(*)::INT AS count FROM feedback, UNNEST(tags) AS tag WHERE stylist_id = $1 GROUP BY tag ORDER BY COUNT(*) DESC LIMIT 8`,
      [stylistId]
    ),
  ])
  const distribution = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 }
  let total = 0
  let sum = 0
  for (const r of dist) {
    distribution[Number(r.rating)] = Number(r.count)
    total += Number(r.count)
    sum += Number(r.rating) * Number(r.count)
  }
  return {
    summary: { total, averageRating: total ? Math.round((sum / total) * 10) / 10 : 0, distribution, tags: tags.map(t => ({ tag: t.tag, count: Number(t.count) })) },
    reviews: rows.map(row => ({
      id: row.id,
      customerName: `${row.customer_name ?? ""}`.trim().split(/\s+/)[0] || "Client",
      serviceName: row.service_name ?? "",
      rating: Number(row.rating ?? 0),
      comment: row.comment ?? "",
      tags: Array.isArray(row.tags) ? row.tags : [],
      type: row.type,
      adminResponse: row.admin_response ?? "",
      createdAt: row.created_at,
    })),
  }
}
