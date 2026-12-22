import { BOOKING_STATUS_ORDER } from "./constants.js"

export function normalizeBookingStatus(status) {
  const normalized = `${status ?? ""}`.trim().toUpperCase()
  if (BOOKING_STATUS_ORDER.includes(normalized)) return normalized
  return null
}

/** Admin "PENDING" tab = paid/confirmed but service not yet started. */
export const BOOKING_UPCOMING_STATUSES = ["PENDING", "CONFIRMED"]

export function resolveBookingListStatuses(status) {
  const normalized = normalizeBookingStatus(status)
  if (!normalized) return null
  if (normalized === "PENDING") return BOOKING_UPCOMING_STATUSES
  return [normalized]
}

export function canTransitionBookingStatus(currentStatus, nextStatus) {
  return (
    (currentStatus === "PENDING" && nextStatus === "CONFIRMED") ||
    (currentStatus === "PENDING" && nextStatus === "CANCELLED") ||
    (currentStatus === "PENDING" && nextStatus === "NO-SHOW") ||
    (currentStatus === "CONFIRMED" && nextStatus === "STARTED") ||
    (currentStatus === "CONFIRMED" && nextStatus === "CANCELLED") ||
    (currentStatus === "CONFIRMED" && nextStatus === "NO-SHOW") ||
    (currentStatus === "STARTED" && nextStatus === "COMPLETED")
  )
}

const ISO_DATE_FILTER = /^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2}(\.\d{1,6})?)?(Z|[+-]\d{2}(:?\d{2})?)?)?$/

/** A from/to filter that Postgres can parse as a timestamptz, or "" (no filter). */
export function validDateFilter(value) {
  const text = `${value ?? ""}`.trim()
  if (!text || !ISO_DATE_FILTER.test(text)) return ""
  return Number.isNaN(new Date(text).getTime()) ? "" : text
}

const BOOKING_LIST_SORTS = new Set(["starts_asc", "latest", "proximity"])

export function sanitizeBookingFilters(query) {
  const limitRaw = Number(query.limit ?? 25)
  const offsetRaw = Number(query.offset ?? 0)
  // Whole numbers only: Postgres rejects "2.5" as a LIMIT/OFFSET and the request failed.
  const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(Math.trunc(limitRaw), 1), 100) : 25
  const offset = Number.isFinite(offsetRaw) ? Math.max(Math.trunc(offsetRaw), 0) : 0
  const status = normalizeBookingStatus(query.status)
  const statuses = resolveBookingListStatuses(status)
  const search = `${query.search ?? ""}`.trim().slice(0, 100)
  // An unparseable date used to reach Postgres as a timestamptz cast and fail the request.
  const from = validDateFilter(query.from)
  const to = validDateFilter(query.to)
  const sortRaw = `${query.sort ?? ""}`.trim().toLowerCase()
  const sort = BOOKING_LIST_SORTS.has(sortRaw) ? sortRaw : "starts_asc"
  return {
    limit,
    offset,
    status,
    statuses,
    search,
    from,
    to,
    sort,
  }
}
