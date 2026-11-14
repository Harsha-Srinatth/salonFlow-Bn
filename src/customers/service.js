import { pool } from "../lib/db-pool.js"
import { decryptPiiText } from "../security/crypto-envelope.js"
import { ensureFeedbackSchema } from "../feedback/service.js"

/**
 * Admin client roster built from bookings (walk-ins never get a user row, so bookings are the only
 * complete record of who visited). One customer = same email, else same phone, else same name.
 * Aggregated in JS because the PII columns may be encrypted.
 */
const MAX_ROWS = 10_000
const DAY_MS = 86_400_000

function keyOf(email, phone, name) {
  const e = `${email ?? ""}`.trim().toLowerCase()
  if (e) return `e:${e}`
  const digits = `${phone ?? ""}`.replace(/\D/g, "").slice(-10)
  if (digits.length === 10) return `p:${digits}`
  return `n:${`${name ?? ""}`.trim().toLowerCase()}`
}

export const encodeCustomerKey = key => Buffer.from(key, "utf8").toString("base64url")
export const decodeCustomerKey = id => {
  try {
    return Buffer.from(`${id ?? ""}`, "base64url").toString("utf8")
  } catch {
    return ""
  }
}

async function loadBookingRows() {
  const { rows } = await pool.query(
    `
      SELECT b.id, b.customer_name, b.customer_name_enc, b.customer_email, b.customer_email_enc,
             b.customer_phone, b.customer_phone_enc, b.service_name, b.stylist_id, u.name AS stylist_name,
             b.starts_at, b.payable_amount, b.status
      FROM bookings b
      LEFT JOIN users u ON u.id = b.stylist_id
      ORDER BY b.starts_at DESC
      LIMIT ${MAX_ROWS}
    `
  )
  return rows.map(row => {
    const name = decryptPiiText(row.customer_name_enc) ?? row.customer_name ?? ""
    const email = decryptPiiText(row.customer_email_enc) ?? row.customer_email ?? ""
    const phone = decryptPiiText(row.customer_phone_enc) ?? row.customer_phone ?? ""
    return {
      id: row.id,
      key: keyOf(email, phone, name),
      name,
      email,
      phone,
      service: row.service_name ?? "",
      stylistId: row.stylist_id ?? null,
      stylistName: row.stylist_name ?? "",
      startsAt: row.starts_at,
      amount: Number(row.payable_amount ?? 0),
      status: `${row.status ?? ""}`.toUpperCase(),
    }
  })
}

function topOf(counts) {
  let best = ""
  let n = 0
  for (const [k, v] of counts) if (k && v > n) [best, n] = [k, v]
  return best
}

function summarize(key, bookings, now = Date.now()) {
  const done = bookings.filter(b => b.status === "COMPLETED")
  const spent = done.reduce((sum, b) => sum + b.amount, 0)
  const times = done.map(b => new Date(b.startsAt).getTime()).filter(Number.isFinite)
  const upcoming = bookings
    .filter(b => ["PENDING", "CONFIRMED"].includes(b.status) && new Date(b.startsAt).getTime() > now)
    .sort((a, b) => new Date(a.startsAt) - new Date(b.startsAt))
  const services = new Map()
  const stylists = new Map()
  for (const b of done) {
    services.set(b.service, (services.get(b.service) ?? 0) + 1)
    if (b.stylistName) stylists.set(b.stylistName, (stylists.get(b.stylistName) ?? 0) + 1)
  }
  const latest = bookings[0]
  const firstVisit = times.length ? new Date(Math.min(...times)).toISOString() : null
  const lastVisit = times.length ? new Date(Math.max(...times)).toISOString() : null
  const lastMs = lastVisit ? new Date(lastVisit).getTime() : null
  let segment = "regular"
  if (!done.length) segment = upcoming.length ? "new" : "prospect"
  else if (done.length >= 5 || spent >= 10000) segment = "loyal"
  else if (firstVisit && now - new Date(firstVisit).getTime() < 30 * DAY_MS) segment = "new"
  if (done.length && lastMs && now - lastMs > 60 * DAY_MS && !upcoming.length) segment = "lapsed"
  return {
    id: encodeCustomerKey(key),
    name: latest?.name || "Customer",
    email: bookings.find(b => b.email)?.email ?? "",
    phone: bookings.find(b => b.phone)?.phone ?? "",
    bookings: bookings.length,
    visits: done.length,
    totalSpent: Math.round(spent),
    averageSpend: done.length ? Math.round(spent / done.length) : 0,
    cancellations: bookings.filter(b => b.status === "CANCELLED").length,
    noShows: bookings.filter(b => b.status === "NO-SHOW").length,
    firstVisit,
    lastVisit,
    lastActivity: latest?.startsAt ?? null,
    nextVisit: upcoming[0] ? { at: upcoming[0].startsAt, service: upcoming[0].service } : null,
    favouriteService: topOf(services),
    favouriteStylist: topOf(stylists),
    segment,
  }
}

function group(rows) {
  const map = new Map()
  for (const row of rows) {
    if (!row.name && !row.email && !row.phone) continue
    const list = map.get(row.key) ?? []
    list.push(row)
    map.set(row.key, list)
  }
  return map
}

export async function listAdminCustomers() {
  const rows = await loadBookingRows()
  const now = Date.now()
  const customers = [...group(rows).entries()].map(([key, list]) => summarize(key, list, now))
  customers.sort((a, b) => new Date(b.lastActivity ?? 0) - new Date(a.lastActivity ?? 0))
  const totals = {
    customers: customers.length,
    newThisMonth: customers.filter(c => c.segment === "new").length,
    loyal: customers.filter(c => c.segment === "loyal").length,
    lapsed: customers.filter(c => c.segment === "lapsed").length,
    returningRate: customers.filter(c => c.visits > 0).length
      ? Math.round((customers.filter(c => c.visits > 1).length / customers.filter(c => c.visits > 0).length) * 100)
      : 0,
  }
  return { customers, totals, truncated: rows.length >= MAX_ROWS }
}

export async function getAdminCustomer(id) {
  const key = decodeCustomerKey(id)
  if (!key) return null
  const rows = (await loadBookingRows()).filter(r => r.key === key)
  if (!rows.length) return null
  await ensureFeedbackSchema()
  const { rows: fb } = await pool.query(
    `SELECT booking_id, rating, comment, tags, type, admin_response, created_at, id FROM feedback WHERE booking_id = ANY($1::uuid[]) ORDER BY created_at DESC`,
    [rows.map(r => r.id)]
  )
  return {
    customer: summarize(key, rows),
    history: rows.slice(0, 50).map(({ key: _k, email: _e, phone: _p, name: _n, ...b }) => b),
    reviews: fb.map(r => ({
      id: r.id,
      bookingId: r.booking_id,
      rating: Number(r.rating),
      comment: r.comment ?? "",
      tags: r.tags ?? [],
      type: r.type,
      replied: Boolean(r.admin_response),
      createdAt: r.created_at,
    })),
  }
}

/**
 * Front-desk view of one person's visits, matched by email or phone (last 10 digits). Used by the
 * reception walk-in lookup so the desk sees "8 visits, usually a haircut with Asha" before booking.
 */
export async function getCustomerVisitSnapshot({ email, phone }) {
  const e = `${email ?? ""}`.trim().toLowerCase()
  const digits = `${phone ?? ""}`.replace(/\D/g, "").slice(-10)
  if (!e && digits.length !== 10) return null
  const { rows } = await pool.query(
    `
      SELECT b.id, b.customer_name, b.customer_name_enc, b.customer_email, b.customer_email_enc,
             b.customer_phone, b.customer_phone_enc, b.service_name, b.stylist_id, u.name AS stylist_name,
             b.starts_at, b.payable_amount, b.status
      FROM bookings b
      LEFT JOIN users u ON u.id = b.stylist_id
      WHERE ($1 <> '' AND lower(btrim(b.customer_email)) = $1)
         OR ($2 <> '' AND right(regexp_replace(COALESCE(b.customer_phone, ''), '[^0-9]', '', 'g'), 10) = $2)
      ORDER BY b.starts_at DESC
      LIMIT 200
    `,
    [e, digits.length === 10 ? digits : ""]
  )
  if (!rows.length) return null
  const list = rows.map(row => ({
    id: row.id,
    name: decryptPiiText(row.customer_name_enc) ?? row.customer_name ?? "",
    email: "",
    phone: "",
    service: row.service_name ?? "",
    stylistId: row.stylist_id ?? null,
    stylistName: row.stylist_name ?? "",
    startsAt: row.starts_at,
    amount: Number(row.payable_amount ?? 0),
    status: `${row.status ?? ""}`.toUpperCase(),
  }))
  const s = summarize("", list)
  return {
    visits: s.visits,
    lastVisit: s.lastVisit,
    noShows: s.noShows,
    cancellations: s.cancellations,
    favouriteService: s.favouriteService,
    favouriteStylist: s.favouriteStylist,
    segment: s.segment,
    nextVisit: s.nextVisit,
    recent: list
      .filter(b => b.status === "COMPLETED")
      .slice(0, 3)
      .map(b => ({ service: b.service, stylistName: b.stylistName, stylistId: b.stylistId, at: b.startsAt })),
  }
}
