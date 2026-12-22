import { Server } from "socket.io"
import { createAdapter } from "@socket.io/redis-adapter"
import Redis from "ioredis"
import { verifyFirebaseToken } from "../lib/firebase-admin.js"
import { pool } from "../lib/db-pool.js"
import { verifyStaffAccessToken } from "../lib/tokens.js"
import { isSessionTokenLive } from "../middleware/auth.js"
import { QUEUE_LIVE_ROOM, QUEUE_SNAPSHOT_EVENT } from "../queue/constants.js"
import { getSocketClientIp } from "../lib/client-ip.js"
import { markQueueMutated } from "../queue/cache-hooks.js"
import { decryptEnvelope, encryptEnvelope, hasEnvelopeCryptoEnabled } from "../security/crypto-envelope.js"

let ioRef = null
/** Redis connections owned by the socket.io adapter (not the shared ones in lib/redis.js). */
let adapterClients = []

async function closeAdapterClients() {
  const open = adapterClients
  adapterClients = []
  await Promise.allSettled(
    open.map(async client => {
      try {
        await client.quit()
      } catch {
        client.disconnect()
      }
    })
  )
}

/** Room for events that carry no personal data (e.g. service catalog changes). */
const PUBLIC_UPDATES_ROOM = "public:updates"
const handshakeWindowMs = Number(process.env.RATE_SOCKET_HANDSHAKE_WINDOW_MS ?? 60 * 1000)
const handshakeMax = Number(process.env.RATE_SOCKET_HANDSHAKE_MAX ?? 40)
const handshakeBuckets = new Map()

// Expired buckets are otherwise never removed, so the map grows by one entry per distinct IP forever.
setInterval(() => {
  const cutoff = Date.now() - handshakeWindowMs
  for (const [key, bucket] of handshakeBuckets) if (bucket.start < cutoff) handshakeBuckets.delete(key)
}, 60_000).unref()

// Hard cap on tracked IPs so a burst from many addresses inside one window cannot grow the map
// without bound between sweeps; past it, the oldest entries are dropped (Map keeps insertion order).
const handshakeBucketCap = 50_000

/** Per-socket inbound event budget. Clients only ever send a handful of events. */
const socketEventWindowMs = Math.max(1000, Number(process.env.SOCKET_EVENT_WINDOW_MS ?? 10_000) || 10_000)
const socketEventMax = Math.max(1, Number(process.env.SOCKET_EVENT_MAX ?? 50) || 50)

function canAcceptHandshake(key) {
  const now = Date.now()
  if (!handshakeBuckets.has(key) && handshakeBuckets.size >= handshakeBucketCap) {
    const oldest = handshakeBuckets.keys().next().value
    handshakeBuckets.delete(oldest)
  }
  const bucket = handshakeBuckets.get(key) ?? { start: now, count: 0 }
  if (now - bucket.start > handshakeWindowMs) {
    handshakeBuckets.set(key, { start: now, count: 1 })
    return true
  }
  if (bucket.count >= handshakeMax) return false
  bucket.count += 1
  handshakeBuckets.set(key, bucket)
  return true
}

async function resolveUserFromToken(token) {
  if (!token) return null
  try {
    const staffPayload = await verifyStaffAccessToken(token)
    const { rows } = await pool.query(
      `
        SELECT id, role, email, phone, account_status, staff_session_jti, app_session_epoch
        FROM users
        WHERE id = $1
        LIMIT 1
      `,
      [staffPayload.sub]
    )
    const row = rows[0] ?? null
    // A staff cookie carries a session id; once it is replaced or revoked (new login, logout)
    // the old cookie must not keep a live socket either.
    if (!row || !isSessionTokenLive(staffPayload, row)) return null
    return { user: row, exp: Number(staffPayload.exp) || null, sessionClaims: { jti: staffPayload.jti, sv: staffPayload.sv } }
  } catch {
    try {
      const firebaseUser = await verifyFirebaseToken(token)
      const { rows } = await pool.query(
        `
          SELECT id, role, email, phone, account_status
          FROM users
          WHERE firebase_uid = $1 OR ($3::boolean AND lower(btrim(email)) = $2)
          ORDER BY updated_at DESC NULLS LAST
          LIMIT 1
        `,
        // E-mail only counts when Firebase verified the mailbox (see middleware/auth.js).
        [firebaseUser.uid, `${firebaseUser.email ?? ""}`.trim().toLowerCase(), firebaseUser.email_verified === true]
      )
      return rows[0] ? { user: rows[0], exp: Number(firebaseUser.exp) || null, sessionClaims: null } : null
    } catch {
      return null
    }
  }
}

function parseHandshakeToken(socket) {
  const authHeader = socket.handshake.auth?.token ?? socket.handshake.headers.authorization ?? ""
  if (typeof authHeader === "string" && authHeader.startsWith("Bearer ")) return authHeader.slice("Bearer ".length)
  if (typeof authHeader === "string" && authHeader.length > 20) return authHeader
  const cookieHeader = `${socket.handshake.headers.cookie ?? ""}`
  if (cookieHeader) {
    const cookies = Object.fromEntries(
      cookieHeader
        .split(";")
        .map(part => part.trim())
        .filter(Boolean)
        .map(part => {
          const idx = part.indexOf("=")
          if (idx < 0) return [part, ""]
          // A malformed %-escape must not throw out of the handshake middleware.
          try {
            return [part.slice(0, idx), decodeURIComponent(part.slice(idx + 1))]
          } catch {
            return [part.slice(0, idx), ""]
          }
        })
    )
    const sessionToken = cookies.staff_access_token ?? cookies.app_access_token ?? null
    if (typeof sessionToken === "string" && sessionToken.length > 20) return sessionToken
  }
  return null
}

export async function initSocketGateway(httpServer, { corsOrigin }) {
  const io = new Server(httpServer, {
    cors: {
      origin: corsOrigin,
      credentials: true,
    },
    path: "/socket.io",
    // Clients send only tiny control events; the 1 MB default lets one socket push large frames
    // that are buffered and parsed in full. Keep inbound payloads small.
    maxHttpBufferSize: Math.max(1024, Number(process.env.SOCKET_MAX_BUFFER_BYTES ?? 16 * 1024) || 16 * 1024),
    // Drop sockets that never finish the namespace handshake instead of holding them open.
    connectTimeout: 10_000,
  })
  if (process.env.REDIS_URL) {
    // Same reconnect behaviour as the shared clients in lib/redis.js: capped, jittered backoff
    // (so a fleet does not reconnect in lockstep) and a reconnect after failover READONLY.
    // The offline queue is kept so adapter publishes issued during a blip are not dropped.
    const pubClient = new Redis(process.env.REDIS_URL, {
      connectTimeout: Number(process.env.REDIS_CONNECT_TIMEOUT_MS ?? 3000) || 3000,
      keepAlive: 30_000,
      connectionName: `sahasra-api:socket-pub:${process.pid}`,
      retryStrategy(times) {
        const base = Math.min(200 * 2 ** Math.min(times, 6), 5000)
        return Math.round(base / 2 + Math.random() * (base / 2))
      },
      reconnectOnError(error) {
        return /READONLY|LOADING/.test(error?.message ?? "") ? 2 : false
      },
    })
    const subClient = pubClient.duplicate({ connectionName: `sahasra-api:socket-sub:${process.pid}` })
    // Without a listener ioredis reports every failed reconnect as an "Unhandled error event".
    let adapterRedisDown = false
    const onAdapterRedisError = error => {
      if (adapterRedisDown) return
      adapterRedisDown = true
      console.error("socket_adapter_redis_error", { message: error instanceof Error ? error.message : error })
    }
    for (const client of [pubClient, subClient]) {
      client.on("error", onAdapterRedisError)
      client.on("ready", () => { adapterRedisDown = false })
    }
    io.adapter(createAdapter(pubClient, subClient))
    adapterClients = [pubClient, subClient]
  }
  // `io.close()` (the shutdown path) closes the adapter, which only unsubscribes: quit the
  // adapter's own Redis connections too before reporting the server closed.
  let sessionSweepTimer = null
  const closeIo = io.close.bind(io)
  io.close = fn => closeIo(async err => {
    clearInterval(sessionSweepTimer)
    await closeAdapterClients()
    fn?.(err)
  })

  io.use(async (socket, next) => {
    // An async middleware that throws never calls `next`, leaving the handshake hanging.
    try {
      const ip = getSocketClientIp(socket.handshake)
      if (!canAcceptHandshake(ip)) return next(new Error("Too many socket handshake attempts"))
      const token = parseHandshakeToken(socket)
      const session = await resolveUserFromToken(token)
      const user = session?.user ?? null
      if (!isSocketUserAllowed(user)) return next(new Error("Forbidden"))
      socket.data.user = user
      socket.data.session = { exp: session.exp, claims: session.sessionClaims }
      return next()
    } catch (error) {
      console.error("socket_handshake_failed", { message: error instanceof Error ? error.message : error })
      return next(new Error("Forbidden"))
    }
  })

  // The handshake is the only auth check a socket gets, but sockets live for days. Periodically
  // re-check every local socket: an expired token closes the transport (the client reconnects
  // and re-authenticates with a fresh token), a revoked session / role change / deactivation
  // disconnects for good so it stops receiving booking PII.
  const sessionSweepMs = Math.max(10_000, Number(process.env.SOCKET_SESSION_RECHECK_MS ?? 5 * 60 * 1000) || 5 * 60 * 1000)
  let sessionSweepRunning = false
  sessionSweepTimer = setInterval(() => {
    if (sessionSweepRunning) return
    sessionSweepRunning = true
    void revalidateLocalSockets(io)
      .catch(error => console.error("socket_session_sweep_failed", { message: error instanceof Error ? error.message : error }))
      .finally(() => { sessionSweepRunning = false })
  }, sessionSweepMs).unref()

  io.on("connection", socket => {
    // Rooms are decided here, from the authenticated identity, and nowhere else. A client
    // must never choose its own rooms: room names are guessable (`admin:bookings`,
    // `user:<id>:bookings`, `notify:user:<id>`), so letting a socket join what it asks for
    // would hand every customer the admin feed and every other customer's inbox.
    const user = socket.data.user
    if (user?.role === "ADMIN") socket.join("admin:bookings")
    if (user?.role === "RECEPTIONIST") socket.join("reception:bookings")
    if (user?.role === "STAFF") socket.join(`staff:${user.id}:bookings`)
    if (user?.role === "USER") socket.join(`user:${user.id}:bookings`)
    // Notification center: the caller's own inbox only.
    if (user?.id) socket.join(`notify:user:${user.id}`)
    if (user?.role) socket.join(`notify:role:${user.role}`)
    // Non-personal broadcasts (service catalog changes) every signed-in role may see.
    socket.join(PUBLIC_UPDATES_ROOM)
    // Live queue: one anonymised snapshot serves every role, so every authenticated
    // socket joins the same room and the server serialises the payload once per tick
    // no matter how many clients are watching.
    socket.join(QUEUE_LIVE_ROOM)
    // Older clients still announce the room they want. It is accepted and ignored so they
    // keep working; membership above is the only thing that grants events.
    socket.on("booking.subscribe.v1", () => {})
    // Inbound event budget per socket: a client flooding events is disconnected rather than
    // allowed to burn CPU on this instance.
    let windowStart = Date.now()
    let eventCount = 0
    socket.use((_packet, next) => {
      const now = Date.now()
      if (now - windowStart > socketEventWindowMs) {
        windowStart = now
        eventCount = 0
      }
      eventCount += 1
      if (eventCount > socketEventMax) {
        console.warn("socket_event_rate_limited", { userId: user?.id ?? null })
        socket.disconnect(true)
        return
      }
      next()
    })
  })
  ioRef = io
  return io
}

function isSocketUserAllowed(user) {
  if (!user || !["ADMIN", "RECEPTIONIST", "USER", "STAFF"].includes(user.role)) return false
  if (["RECEPTIONIST", "STAFF"].includes(user.role) && user.account_status !== "ACTIVE") return false
  return true
}

async function revalidateLocalSockets(io) {
  const sockets = [...io.of("/").sockets.values()].filter(socket => socket.data?.user?.id)
  if (!sockets.length) return
  const nowSec = Math.floor(Date.now() / 1000)
  const ids = [...new Set(sockets.map(socket => `${socket.data.user.id}`))]
  const { rows } = await pool.query(
    `SELECT id, role, account_status, staff_session_jti, app_session_epoch FROM users WHERE id = ANY($1::uuid[])`,
    [ids]
  )
  const byId = new Map(rows.map(row => [`${row.id}`, row]))
  for (const socket of sockets) {
    const { user, session } = socket.data
    const row = byId.get(`${user.id}`)
    const revoked =
      !row ||
      row.role !== user.role ||
      !isSocketUserAllowed({ ...user, ...row }) ||
      (session?.claims && !isSessionTokenLive(session.claims, row))
    if (revoked) {
      socket.disconnect(true)
      continue
    }
    // Close only the transport: socket.io clients auto-reconnect after a transport close
    // (not after a server disconnect) and their auth callback supplies a fresh token.
    if (session?.exp && session.exp <= nowSec) socket.conn?.close()
  }
}

export function disconnectUserSockets(userId) {
  ioRef?.in(`notify:user:${userId}`).disconnectSockets(true)
}

export function publishBookingEvent(eventName, payload) {
  // Every booking mutation funnels through here, which makes it the one place
  // that can keep the live-queue cache from serving a queue that no longer exists.
  markQueueMutated()
  if (!ioRef) return
  const body = hasEnvelopeCryptoEnabled() ? { encrypted: encryptEnvelope(payload) } : payload
  // Booking payloads carry customer name/email/phone and amounts, so they go only to the
  // people entitled to them: admin, reception, the assigned stylist and the booking's
  // own customer. A single `to(...)` with all rooms also delivers each event once per
  // socket even when a socket sits in more than one of them.
  const rooms = ["admin:bookings", "reception:bookings"]
  if (payload?.stylistId) rooms.push(`staff:${payload.stylistId}:bookings`)
  if (payload?.createdBy) rooms.push(`user:${payload.createdBy}:bookings`)
  ioRef.to(rooms).emit(eventName, body)
}

export function publishServiceCatalogEvent(eventName, payload) {
  if (!ioRef) return
  const body = hasEnvelopeCryptoEnabled() ? { encrypted: encryptEnvelope(payload) } : payload
  ioRef.to(PUBLIC_UPDATES_ROOM).emit(eventName, body)
}

export function publishPaymentEvent(eventName, payload) {
  if (!ioRef) return
  const body = hasEnvelopeCryptoEnabled() ? { encrypted: encryptEnvelope(payload) } : payload
  ioRef.to(["admin:bookings", "reception:bookings"]).emit(eventName, body)
}

export function publishOfferEvent(eventName, payload) {
  if (!ioRef) return
  const body = hasEnvelopeCryptoEnabled() ? { encrypted: encryptEnvelope(payload) } : payload
  ioRef.to(["admin:bookings", "reception:bookings"]).emit(eventName, body)
}

/**
 * Fans the anonymised live-queue snapshot out to every authenticated socket.
 *
 * With the Redis adapter attached this single call reaches sockets on every
 * instance, so the caller broadcasts once for the whole fleet rather than once
 * per process (see `broadcastQueueSnapshot`, which holds the fleet-wide slot).
 *
 * @param {object} board Public queue board payload
 */
export function publishQueueSnapshotEvent(board) {
  if (!ioRef || !board) return
  const body = hasEnvelopeCryptoEnabled() ? { encrypted: encryptEnvelope(board) } : board
  ioRef.to(QUEUE_LIVE_ROOM).emit(QUEUE_SNAPSHOT_EVENT, body)
}

/**
 * Pushes a single notification row to whoever should see it right now:
 * a specific user's inbox (`userId`), or an entire role's inbox (`role`)
 * for cases where every recipient already got their own persisted row
 * (see notifications/service.js `notifyRole`, which fans out per-user).
 */
export function publishNotificationEvent(notification) {
  if (!ioRef || !notification) return
  const body = hasEnvelopeCryptoEnabled() ? { encrypted: encryptEnvelope(notification) } : notification
  if (notification.userId) ioRef.to(`notify:user:${notification.userId}`).emit("notification.created.v1", body)
}

/**
 * Support chat events (`support.message.v1`, `support.read.v1`): to the customer's own room and to
 * every admin. Message bodies never go to reception or stylists.
 */
export function publishSupportEvent(eventName, payload, { customerId } = {}) {
  if (!ioRef || !payload) return
  const body = hasEnvelopeCryptoEnabled() ? { encrypted: encryptEnvelope(payload) } : payload
  const rooms = ["notify:role:ADMIN"]
  if (customerId) rooms.push(`notify:user:${customerId}`)
  ioRef.to(rooms).emit(eventName, body)
}
