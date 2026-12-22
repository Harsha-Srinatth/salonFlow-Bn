import { randomUUID } from "node:crypto"
import { pool } from "../lib/db-pool.js"
import { createSchemaEnsurer } from "../lib/schema-guard.js"
import { notifyRole, notifyUser } from "../notifications/service.js"
import { publishSupportEvent } from "../realtime/socket-gateway.js"

/**
 * Customer <-> salon support chat. One thread per customer (the customer always talks to
 * "Sahasra"); admins see every thread as an inbox.
 *
 * Ported from the Eve recruiter/candidate conversation service:
 *  - every thread keeps `last_message_seq`; each message takes the next seq under a row lock,
 *    so seq is gap-free and unread = last_message_seq - <side>_last_read_seq is exact;
 *  - sending also marks the sender's side read up to its own message;
 *  - a retried send (same clientMessageId from the same side) returns the stored message and
 *    consumes no seq;
 *  - per-sender rate limit, body length/line caps; message bodies are never logged.
 */
export const MAX_BODY_CHARS = 2000
export const MAX_BODY_LINES = 60
const PAGE_DEFAULT = 40
const PAGE_MAX = 100
const PREVIEW_CHARS = 140
const MESSAGES_PER_MINUTE = 30
const MAX_SEQ = 2_147_483_647
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export class SupportError extends Error {
  constructor(status, code, message, extra = {}) {
    super(message)
    this.status = status
    this.code = code
    Object.assign(this, extra)
  }
}

export const ensureSupportSchema = createSchemaEnsurer({
  name: "support",
  async migrate(client) {
    // Same idempotent column the membership and offers modules add; the inbox shows it.
    await client.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS membership_segment VARCHAR(16) NOT NULL DEFAULT 'FREE'`)
    await client.query(`
      CREATE TABLE IF NOT EXISTS support_conversations (
        id UUID PRIMARY KEY,
        customer_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        status VARCHAR(16) NOT NULL DEFAULT 'OPEN',
        last_message_seq INTEGER NOT NULL DEFAULT 0,
        customer_last_read_seq INTEGER NOT NULL DEFAULT 0,
        salon_last_read_seq INTEGER NOT NULL DEFAULT 0,
        last_message_at TIMESTAMPTZ,
        last_message_preview TEXT,
        last_sender VARCHAR(16),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        CONSTRAINT support_conversations_customer_uq UNIQUE (customer_id)
      )
    `)
    await client.query(`
      CREATE TABLE IF NOT EXISTS support_messages (
        id UUID PRIMARY KEY,
        conversation_id UUID NOT NULL REFERENCES support_conversations(id) ON DELETE CASCADE,
        seq INTEGER NOT NULL,
        sender_role VARCHAR(16) NOT NULL,
        sender_id UUID REFERENCES users(id) ON DELETE SET NULL,
        body TEXT NOT NULL,
        client_message_id UUID,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        CONSTRAINT support_messages_seq_uq UNIQUE (conversation_id, seq),
        CONSTRAINT support_messages_client_uq UNIQUE (conversation_id, sender_role, client_message_id)
      )
    `)
    await client.query(`CREATE INDEX IF NOT EXISTS support_conversations_last_idx ON support_conversations(last_message_at DESC NULLS LAST)`)
    await client.query(`CREATE INDEX IF NOT EXISTS support_messages_sender_time_idx ON support_messages(sender_id, created_at)`)
  },
})

export function normalizeBody(raw) {
  const body = `${raw ?? ""}`.replace(/\r\n/g, "\n").trim()
  if (!body) throw new SupportError(400, "empty_message", "Type a message first")
  if (body.length > MAX_BODY_CHARS) throw new SupportError(400, "message_too_long", `Messages can be at most ${MAX_BODY_CHARS} characters`)
  if (body.split("\n").length > MAX_BODY_LINES) throw new SupportError(400, "message_too_long", `Messages can be at most ${MAX_BODY_LINES} lines`)
  return body
}

function requireClientId(value) {
  if (!UUID_RE.test(`${value ?? ""}`)) throw new SupportError(400, "invalid_client_message_id", "clientMessageId must be a UUID")
  return value
}

function requireUuid(value, what = "conversation") {
  if (!UUID_RE.test(`${value ?? ""}`)) throw new SupportError(404, "not_found", `That ${what} doesn't exist`)
  return value
}

const toMessage = row => ({
  id: row.id,
  seq: Number(row.seq),
  sender: row.sender_role,
  body: row.body,
  clientMessageId: row.client_message_id ?? null,
  createdAt: row.created_at,
})

function toConversation(row, side) {
  const last = Number(row.last_message_seq ?? 0)
  const customerRead = Number(row.customer_last_read_seq ?? 0)
  const salonRead = Number(row.salon_last_read_seq ?? 0)
  return {
    id: row.id,
    status: row.status,
    lastMessageSeq: last,
    lastMessageAt: row.last_message_at,
    lastMessagePreview: row.last_message_preview ?? "",
    lastSender: row.last_sender ?? null,
    unread: Math.max(0, last - (side === "CUSTOMER" ? customerRead : salonRead)),
    // The other side's read marker, for "Seen" under your own messages.
    otherReadSeq: side === "CUSTOMER" ? salonRead : customerRead,
    customer: row.customer_id
      ? {
          id: row.customer_id,
          name: row.customer_name ?? "Customer",
          email: row.customer_email ?? "",
          phone: row.customer_phone ?? "",
          membershipSegment: row.membership_segment ?? "FREE",
        }
      : undefined,
    createdAt: row.created_at,
  }
}

async function assertRate(senderId) {
  const { rows } = await pool.query(
    `SELECT COUNT(*)::INT AS n, MIN(created_at) AS first FROM support_messages WHERE sender_id = $1 AND created_at > NOW() - INTERVAL '1 minute'`,
    [senderId]
  )
  if (Number(rows[0]?.n ?? 0) >= MESSAGES_PER_MINUTE) {
    const retryAfter = Math.max(1, 60 - Math.floor((Date.now() - new Date(rows[0].first).getTime()) / 1000))
    throw new SupportError(429, "rate_limited", "You're sending messages too quickly. Wait a moment and try again.", { retryAfter })
  }
}

const CONVERSATION_SELECT = `
  SELECT c.*, u.name AS customer_name, u.email AS customer_email, u.phone AS customer_phone, u.membership_segment
  FROM support_conversations c
  JOIN users u ON u.id = c.customer_id
`

async function getConversationRow(id) {
  const { rows } = await pool.query(`${CONVERSATION_SELECT} WHERE c.id = $1`, [id])
  return rows[0] ?? null
}

async function getOrCreateConversationId(client, customerId) {
  const found = await client.query(`SELECT id FROM support_conversations WHERE customer_id = $1`, [customerId])
  if (found.rows[0]) return found.rows[0].id
  const created = await client.query(
    `INSERT INTO support_conversations (id, customer_id) VALUES ($1, $2) ON CONFLICT (customer_id) DO UPDATE SET updated_at = support_conversations.updated_at RETURNING id`,
    [randomUUID(), customerId]
  )
  return created.rows[0].id
}

/** Append one message under the thread's row lock. Returns { message, duplicate, row }. */
async function append({ customerId, conversationId, side, senderId, body, clientMessageId }) {
  const client = await pool.connect()
  try {
    await client.query("BEGIN")
    const id = conversationId ?? (await getOrCreateConversationId(client, customerId))
    const locked = await client.query(`SELECT * FROM support_conversations WHERE id = $1 FOR UPDATE`, [id])
    if (!locked.rows[0]) throw new SupportError(404, "not_found", "That conversation doesn't exist")
    const dup = await client.query(
      `SELECT * FROM support_messages WHERE conversation_id = $1 AND sender_role = $2 AND client_message_id = $3`,
      [id, side, clientMessageId]
    )
    if (dup.rows[0]) {
      await client.query("COMMIT")
      return { message: toMessage(dup.rows[0]), duplicate: true, conversationId: id }
    }
    const readCol = side === "CUSTOMER" ? "customer_last_read_seq" : "salon_last_read_seq"
    const preview = body.replace(/\s+/g, " ").slice(0, PREVIEW_CHARS)
    // A new customer message reopens a resolved thread.
    const updated = await client.query(
      `UPDATE support_conversations
          SET last_message_seq = last_message_seq + 1,
              ${readCol} = last_message_seq + 1,
              last_message_at = NOW(),
              last_message_preview = $2::text,
              last_sender = $3::varchar,
              status = CASE WHEN $3::varchar = 'CUSTOMER' THEN 'OPEN' ELSE status END,
              updated_at = NOW()
        WHERE id = $1
        RETURNING last_message_seq`,
      [id, preview, side]
    )
    const seq = updated.rows[0].last_message_seq
    const inserted = await client.query(
      `INSERT INTO support_messages (id, conversation_id, seq, sender_role, sender_id, body, client_message_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
      [randomUUID(), id, seq, side, senderId, body, clientMessageId]
    )
    await client.query("COMMIT")
    return { message: toMessage(inserted.rows[0]), duplicate: false, conversationId: id, wasFirst: seq === 1 }
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined)
    throw error
  } finally {
    client.release()
  }
}

async function listMessages(conversationId, { before, limit } = {}) {
  const max = Math.min(Math.max(Number(limit) || PAGE_DEFAULT, 1), PAGE_MAX)
  const values = [conversationId, max + 1]
  let where = ""
  // seq is INT4: anything outside 0..2^31-1 would make Postgres throw (a 500), and "" is not a cursor.
  if (before != null && `${before}`.trim() !== "" && Number.isInteger(Number(before)) && Number(before) >= 0 && Number(before) <= MAX_SEQ) {
    values.push(Number(before))
    where = `AND seq < $3`
  }
  const { rows } = await pool.query(
    `SELECT * FROM support_messages WHERE conversation_id = $1 ${where} ORDER BY seq DESC LIMIT $2`,
    values
  )
  const hasMore = rows.length > max
  return { messages: rows.slice(0, max).reverse().map(toMessage), hasMore }
}

function broadcast(eventName, conversationRow, extra) {
  publishSupportEvent(
    eventName,
    { conversationId: conversationRow.id, customerId: conversationRow.customer_id, ...extra },
    { customerId: conversationRow.customer_id }
  )
}

/* ----------------------------- customer side ----------------------------- */

export async function getCustomerThread(customerId, { before, limit } = {}) {
  await ensureSupportSchema()
  const { rows } = await pool.query(`${CONVERSATION_SELECT} WHERE c.customer_id = $1`, [customerId])
  if (!rows[0]) return { conversation: null, messages: [], hasMore: false }
  const page = await listMessages(rows[0].id, { before, limit })
  const conversation = toConversation(rows[0], "CUSTOMER")
  delete conversation.customer
  return { conversation, ...page }
}

export async function sendAsCustomer({ customer, body, clientMessageId }) {
  await ensureSupportSchema()
  const text = normalizeBody(body)
  const clientId = requireClientId(clientMessageId)
  await assertRate(customer.id)
  const result = await append({ customerId: customer.id, side: "CUSTOMER", senderId: customer.id, body: text, clientMessageId: clientId })
  const row = await getConversationRow(result.conversationId)
  if (!result.duplicate) {
    broadcast("support.message.v1", row, { message: result.message, conversation: toConversation(row, "SALON") })
    // One bell notification per waiting stretch, not one per message.
    if (Number(row.last_message_seq) - Number(row.salon_last_read_seq) === 1) {
      notifyRole({
        role: "ADMIN",
        type: "SUPPORT_MESSAGE",
        title: `New message from ${row.customer_name ?? "a customer"}`,
        body: text.slice(0, 120),
        data: { conversationId: row.id },
      }).catch(error => console.error("notify_support_message_failed", error?.code ?? error?.name))
    }
  }
  const conversation = toConversation(row, "CUSTOMER")
  delete conversation.customer
  return { message: result.message, duplicate: result.duplicate, conversation }
}

export async function markCustomerRead({ customerId, upToSeq }) {
  await ensureSupportSchema()
  const seq = Number(upToSeq)
  if (!Number.isInteger(seq) || seq < 0 || seq > MAX_SEQ) throw new SupportError(400, "invalid_seq", "upToSeq must be a non-negative integer")
  const { rows } = await pool.query(
    `UPDATE support_conversations SET customer_last_read_seq = GREATEST(customer_last_read_seq, LEAST($2, last_message_seq))
      WHERE customer_id = $1 RETURNING *`,
    [customerId, seq]
  )
  if (!rows[0]) return { unread: 0 }
  broadcast("support.read.v1", rows[0], { side: "CUSTOMER", readSeq: Number(rows[0].customer_last_read_seq) })
  return { unread: Math.max(0, Number(rows[0].last_message_seq) - Number(rows[0].customer_last_read_seq)) }
}

export async function customerUnread(customerId) {
  await ensureSupportSchema()
  const { rows } = await pool.query(
    `SELECT GREATEST(0, last_message_seq - customer_last_read_seq)::INT AS unread FROM support_conversations WHERE customer_id = $1`,
    [customerId]
  )
  return { unread: Number(rows[0]?.unread ?? 0) }
}

/* ------------------------------- salon side ------------------------------- */

export async function listInbox({ filter = "all", q, limit } = {}) {
  await ensureSupportSchema()
  const where = []
  const values = []
  if (filter === "unread") where.push(`c.last_message_seq > c.salon_last_read_seq`)
  if (filter === "open") where.push(`c.status = 'OPEN'`)
  if (filter === "resolved") where.push(`c.status = 'RESOLVED'`)
  const search = `${q ?? ""}`.trim().slice(0, 80)
  if (search) {
    values.push(`%${search.replace(/[%_\\]/g, ch => `\\${ch}`)}%`)
    where.push(`(u.name ILIKE $${values.length} OR u.email ILIKE $${values.length} OR u.phone ILIKE $${values.length} OR c.last_message_preview ILIKE $${values.length})`)
  }
  values.push(Math.min(Math.max(Number(limit) || 100, 1), 200))
  // Independent reads: run them together instead of back to back.
  const [{ rows }, counts] = await Promise.all([
    pool.query(
      `${CONVERSATION_SELECT}
        ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
        ORDER BY (c.last_message_seq > c.salon_last_read_seq) DESC, c.last_message_at DESC NULLS LAST
        LIMIT $${values.length}`,
      values
    ),
    pool.query(`
      SELECT
        COUNT(*) FILTER (WHERE last_message_seq > salon_last_read_seq)::INT AS unread_threads,
        COALESCE(SUM(GREATEST(0, last_message_seq - salon_last_read_seq)), 0)::INT AS unread_messages,
        COUNT(*) FILTER (WHERE status = 'OPEN')::INT AS open_threads
      FROM support_conversations
    `),
  ])
  return {
    conversations: rows.map(row => toConversation(row, "SALON")),
    counts: {
      unreadThreads: Number(counts.rows[0]?.unread_threads ?? 0),
      unreadMessages: Number(counts.rows[0]?.unread_messages ?? 0),
      openThreads: Number(counts.rows[0]?.open_threads ?? 0),
    },
  }
}

export async function getInboxThread(conversationId, { before, limit } = {}) {
  await ensureSupportSchema()
  const row = await getConversationRow(requireUuid(conversationId))
  if (!row) throw new SupportError(404, "not_found", "That conversation doesn't exist")
  const page = await listMessages(row.id, { before, limit })
  return { conversation: toConversation(row, "SALON"), ...page }
}

/** Start (or reopen) a thread with a registered customer from the admin side. */
export async function openThreadForCustomer(customerId) {
  await ensureSupportSchema()
  const { rows: users } = await pool.query(`SELECT id FROM users WHERE id = $1 AND role = 'USER'`, [requireUuid(customerId, "customer")])
  if (!users[0]) throw new SupportError(404, "not_found", "That customer doesn't exist")
  const client = await pool.connect()
  let id
  try {
    id = await getOrCreateConversationId(client, customerId)
  } finally {
    client.release()
  }
  return getInboxThread(id)
}

export async function sendAsSalon({ staffUser, conversationId, body, clientMessageId }) {
  await ensureSupportSchema()
  requireUuid(conversationId)
  const text = normalizeBody(body)
  const clientId = requireClientId(clientMessageId)
  await assertRate(staffUser.id)
  const result = await append({ conversationId, side: "SALON", senderId: staffUser.id, body: text, clientMessageId: clientId })
  const row = await getConversationRow(result.conversationId)
  if (!result.duplicate) {
    broadcast("support.message.v1", row, { message: result.message, conversation: toConversation(row, "SALON") })
    // Bell notification only when this reply starts a new unread stretch for the customer.
    if (Number(row.last_message_seq) - Number(row.customer_last_read_seq) === 1) {
      notifyUser({
        userId: row.customer_id,
        type: "SUPPORT_REPLY",
        title: "Sahasra replied to your message",
        body: text.slice(0, 120),
        data: { conversationId: row.id },
      }).catch(error => console.error("notify_support_reply_failed", error?.code ?? error?.name))
    }
  }
  return { message: result.message, duplicate: result.duplicate, conversation: toConversation(row, "SALON") }
}

export async function markSalonRead({ conversationId, upToSeq }) {
  await ensureSupportSchema()
  requireUuid(conversationId)
  const seq = Number(upToSeq)
  if (!Number.isInteger(seq) || seq < 0 || seq > MAX_SEQ) throw new SupportError(400, "invalid_seq", "upToSeq must be a non-negative integer")
  const { rows } = await pool.query(
    `UPDATE support_conversations SET salon_last_read_seq = GREATEST(salon_last_read_seq, LEAST($2, last_message_seq))
      WHERE id = $1 RETURNING *`,
    [conversationId, seq]
  )
  if (!rows[0]) throw new SupportError(404, "not_found", "That conversation doesn't exist")
  broadcast("support.read.v1", rows[0], { side: "SALON", readSeq: Number(rows[0].salon_last_read_seq) })
  return { unread: Math.max(0, Number(rows[0].last_message_seq) - Number(rows[0].salon_last_read_seq)) }
}

export async function setThreadStatus({ conversationId, status }) {
  await ensureSupportSchema()
  requireUuid(conversationId)
  const next = `${status ?? ""}`.toUpperCase()
  if (!["OPEN", "RESOLVED"].includes(next)) throw new SupportError(400, "invalid_status", "Status must be OPEN or RESOLVED")
  const { rows } = await pool.query(`UPDATE support_conversations SET status = $2, updated_at = NOW() WHERE id = $1 RETURNING id`, [conversationId, next])
  if (!rows[0]) throw new SupportError(404, "not_found", "That conversation doesn't exist")
  const row = await getConversationRow(conversationId)
  broadcast("support.status.v1", row, { status: next, conversation: toConversation(row, "SALON") })
  return { conversation: toConversation(row, "SALON") }
}

/** Registered customers to start a chat with (admin "New message"). */
export async function searchCustomersForChat(q) {
  await ensureSupportSchema()
  const search = `${q ?? ""}`.trim().slice(0, 80)
  const values = []
  let where = `u.role = 'USER'`
  if (search) {
    values.push(`%${search.replace(/[%_\\]/g, ch => `\\${ch}`)}%`)
    where += ` AND (u.name ILIKE $1 OR u.email ILIKE $1 OR u.phone ILIKE $1)`
  }
  const { rows } = await pool.query(
    `SELECT u.id, u.name, u.email, u.phone, u.membership_segment, c.id AS conversation_id
       FROM users u LEFT JOIN support_conversations c ON c.customer_id = u.id
      WHERE ${where}
      ORDER BY u.created_at DESC
      LIMIT 30`,
    values
  )
  return rows.map(r => ({ id: r.id, name: r.name ?? "Customer", email: r.email ?? "", phone: r.phone ?? "", membershipSegment: r.membership_segment ?? "FREE", conversationId: r.conversation_id ?? null }))
}

export function sendSupportError(res, error, label) {
  if (error instanceof SupportError) {
    if (error.retryAfter != null) res.set("Retry-After", String(error.retryAfter))
    return res.status(error.status).json({ error: error.message, code: error.code, ...(error.retryAfter != null ? { retryAfter: error.retryAfter } : {}) })
  }
  // Codes only: a message body never reaches a log line.
  console.error(`support_${label}_failed`, error?.code ?? error?.name ?? "error")
  return res.status(500).json({ error: "Something went wrong. Please try again." })
}
