import "dotenv/config"
import cookieParser from "cookie-parser"
import cors from "cors"
import express from "express"
import compression from "compression"
import helmet from "helmet"
import { createServer } from "node:http"

import { closeRedisClients, tryAcquireSlot } from "./lib/redis.js"
import { assertProductionEnv } from "./lib/env-check.js"
import "./lib/async-routes.js"
import { pool } from "./lib/db-pool.js"
import { attachRequestId } from "./middleware/request-id.js"
import { requireAppRole, requireFirebaseAuth } from "./middleware/auth.js"

import adminRoutes from "./routes/admin.js"
import authRoutes from "./routes/auth.js"
import customerRoutes from "./routes/customer.js"
import notificationRoutes from "./routes/notifications.js"
import paymentRoutes, { razorpayWebhookHandler } from "./routes/payments.js"
import receptionRoutes from "./routes/reception.js"
import staffRoutes from "./routes/staff.js"
import publicRoutes from "./routes/public.js"
import assistantRoutes from "./routes/assistant.js"
import emailRoutes from "./routes/email.js"

import {
  initSocketGateway,
  publishBookingEvent,
  publishQueueSnapshotEvent,
} from "./realtime/socket-gateway.js"

import {
  autoCompleteOverdueStartedBookings,
  autoMarkNoShowBookings,
} from "./bookings/service.js"

import { ensureBookingsSchema } from "./bookings/schema-init.js"
import { queueConfig } from "./queue/constants.js"
import { ensureQueueSchema } from "./queue/schema-init.js"
import { ensureUserProfileSchema } from "./auth/schema-init.js"
import { broadcastQueueSnapshot, runQueueReminderSweep } from "./queue/service.js"
import { ensureLoyaltySchema, runReferralSettlementSweep } from "./loyalty/service.js"
import { isRazorpayConfigured, razorpayConfig } from "./payments/config.js"
import { ensurePaymentsRuntime, runRazorpaySweep } from "./payments/service.js"
import { runMembershipSweep } from "./membership/purchases.js"
import { startSmsReminders } from "./sms/reminders.js"
import { startEmailService } from "./email/service.js"
import { sesWebhookHandler } from "./email/events.js"

assertProductionEnv()

let shuttingDown = false
let stopSmsReminders = async () => {}
let stopEmailService = async () => {}
const BOOKING_SWEEP_SLOT_KEY = "sahasra:bookings:sweep-slot"

const app = express()

const port = Number(process.env.PORT || 18081)
const host = "0.0.0.0"

// Local dev servers are only trusted outside production: with `credentials: true`, any page
// served from a developer's localhost could otherwise call the production API as the user.
// Production trusts exactly FRONTEND_ORIGIN (required by env-check). No hosted origin is written
// here: a retired preview domain (e.g. a deleted Vercel project) can be claimed by anyone, and a
// trusted origin can read signed-in customers' data.
const allowedOrigins = process.env.NODE_ENV === "production"
  ? []
  : [
      "http://localhost:5173",
      "http://localhost:5178",
      "http://localhost:55000",
      "http://127.0.0.1:5173",
      "http://127.0.0.1:5178",
      "http://127.0.0.1:55000",
    ]

// Every deployed frontend origin comes from env
if (process.env.FRONTEND_ORIGIN) {
  process.env.FRONTEND_ORIGIN
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean)
    .forEach((origin) => {
      if (!allowedOrigins.includes(origin)) {
        allowedOrigins.push(origin)
      }
    })
}

// TRUST_PROXY = number of proxy hops in front of the app ("1"/"true" = one load balancer,
// "2" = CDN + LB). Trusting more hops than exist lets a client spoof X-Forwarded-For and dodge
// per-IP rate limits; trusting fewer makes every client share the proxy's IP.
{
  const trustProxy = `${process.env.TRUST_PROXY ?? ""}`.trim().toLowerCase()
  if (trustProxy === "true") app.set("trust proxy", 1)
  else if (/^[1-9]\d?$/.test(trustProxy)) app.set("trust proxy", Number(trustProxy))
}
app.disable("x-powered-by")

app.use(
  helmet({
    contentSecurityPolicy: false,
    crossOriginResourcePolicy: {
      policy: "cross-origin",
    },
  })
)

// gzip JSON responses. The service catalog (≈150 services with details/variants) and booking
// lists were sent uncompressed; text JSON shrinks ~80%, which is most of a list's load time on
// a phone connection. Tiny bodies are skipped (threshold) since gzip would only add overhead.
// Streaming responses (SSE) must not be buffered by gzip; socket.io is attached to the HTTP server
// directly, so Express middleware (this included) never sees its traffic.
app.use(compression({
  threshold: 1024,
  filter(req, res) {
    if (`${res.getHeader("Content-Type") ?? ""}`.startsWith("text/event-stream")) return false
    return compression.filter(req, res)
  },
}))

app.use(
  cors({
    origin(origin, callback) {
      // Allow Postman/server-side requests
      if (!origin) {
        return callback(null, true)
      }

      if (allowedOrigins.includes(origin)) {
        return callback(null, true)
      }

      console.log("Blocked Origin:", origin)
      return callback(Object.assign(new Error(`CORS blocked for origin: ${origin}`), { status: 403 }))
    },
    credentials: true,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: [
      "Content-Type",
      "Authorization",
      "X-Requested-With",
      // Custom headers used in auth-client.js for session sync
      "x-signup-role",
      "x-user-phone",
      "x-user-name",
      "x-user-gender",
      "x-referral-code",
      "x-device-id",
    ],
  })
)

// Service photos arrive as base64 inside JSON (the route allows 8 MB of image, ~11 MB encoded);
// everything else keeps a small cap so a large body cannot be used to burn memory.
// Razorpay signs the exact bytes it sends, so its webhook gets the raw body (no JSON parsing)
// and must be registered before the global JSON parser below.
app.post("/api/payments/razorpay/webhook", express.raw({ type: "*/*", limit: "256kb" }), attachRequestId, razorpayWebhookHandler)

// SNS posts JSON as text/plain, and its signature covers fields inside that JSON.
app.post("/api/webhooks/ses", express.text({ type: "*/*", limit: "256kb" }), attachRequestId, sesWebhookHandler)

// Only a signed-in ADMIN may make the server buffer and parse a 12 MB body: authenticate first,
// then parse. (The admin router re-checks the same credentials; cookie-parser and the global
// JSON parser below both skip work that has already been done.) Anyone else is refused before a
// byte of the body is read, and other paths keep the small cap.
app.use(
  "/api/admin/services/upload-image",
  cookieParser(),
  requireFirebaseAuth,
  requireAppRole("ADMIN"),
  express.json({ limit: "12mb" })
)
app.use(express.json({ limit: "256kb" }))
app.use(cookieParser())
app.use(attachRequestId)

// API responses carry personal data (bookings, profiles, payments); a shared proxy or the browser
// cache must not keep them unless a route opts in (public catalog routes set their own
// Cache-Control, which replaces this default).
app.use("/api", (_req, res, next) => {
  res.setHeader("Cache-Control", "no-store")
  next()
})

// While draining, ask keep-alive clients (and the LB) to open their next request elsewhere.
app.use((_req, res, next) => {
  if (shuttingDown) res.setHeader("Connection", "close")
  next()
})

app.get("/health", (_req, res) => {
  res.status(200).json({
    ok: true,
    message: "Backend is running",
  })
})

// Readiness: unlike /health (process is alive) this proves the database answers, so a
// load balancer can stop routing to an instance whose pool is wedged or whose DB is gone.
app.get("/ready", async (_req, res) => {
  if (shuttingDown) return res.status(503).json({ ok: false, error: "shutting_down" })
  try {
    await Promise.race([
      pool.query("SELECT 1"),
      new Promise((_, reject) => setTimeout(() => reject(new Error("db_timeout")), 3000)),
    ])
    res.status(200).json({ ok: true })
  } catch (error) {
    res.status(503).json({ ok: false, error: "database_unavailable" })
  }
})

app.use("/api/auth", authRoutes)
app.use("/api/admin", adminRoutes)
app.use("/api/customer", customerRoutes)
app.use("/api/payments", paymentRoutes)
app.use("/api/reception", receptionRoutes)
app.use("/api/staff", staffRoutes)
app.use("/api/notifications", notificationRoutes)
app.use("/api/public", publicRoutes)
app.use("/api/assistant", assistantRoutes)
app.use("/api/email", emailRoutes)

// Unknown routes answer JSON (with the request id) instead of Express's HTML "Cannot GET" page.
app.use((req, res) => {
  res.status(404).json({ error: "Not found", requestId: req.requestId })
})

// Postgres errors that mean "the client sent something malformed" rather than
// "the server broke": invalid uuid/number/timestamp text, out-of-range values.
const CLIENT_INPUT_PG_CODES = new Set(["22P02", "22007", "22008", "22003", "22001", "23514"])

app.use((err, req, res, next) => {
  if (res.headersSent) return next(err)

  let status = Number(err?.status ?? err?.statusCode)
  if (!(status >= 400 && status < 600)) {
    // 23505 = unique violation (duplicate e-mail/phone/etc.): the client's conflict, not a crash.
    status = err?.code === "23505" ? 409 : CLIENT_INPUT_PG_CODES.has(err?.code) ? 400 : 500
  }

  if (status >= 500 && err?.expose !== true) {
    console.error("request_failed", {
      requestId: req.requestId,
      method: req.method,
      path: req.path,
      error: err instanceof Error ? err.stack ?? err.message : err,
    })
  }

  const messages = {
    400: "Invalid request",
    401: "Unauthorized",
    403: "Forbidden",
    404: "Not found",
    409: "That already exists",
    413: "Request body too large",
    415: "Unsupported content type",
    429: "Too many requests",
  }
  // `expose` marks errors whose message was written for the end user (validation, "not configured").
  const exposed = err?.expose === true && typeof err.message === "string" && err.message
  res.status(status).json({
    error: exposed ? err.message : status >= 500 ? "Internal server error" : messages[status] ?? "Request failed",
    requestId: req.requestId,
  })
})

// Last line of defence: log and keep serving. A rejected promise outside a request
// (a background sweep, a fire-and-forget notification) must not take the API down.
process.on("unhandledRejection", reason => {
  console.error("unhandled_rejection", reason instanceof Error ? reason.stack ?? reason.message : reason)
})
process.on("uncaughtException", error => {
  console.error("uncaught_exception", error instanceof Error ? error.stack ?? error.message : error)
  // State may be inconsistent after a synchronous throw: exit and let the supervisor restart.
  setTimeout(() => process.exit(1), 100).unref()
})

const httpServer = createServer(app)

function intFromEnv(name, fallback) {
  const value = Number(process.env[name])
  return Number.isFinite(value) && value >= 0 ? value : fallback
}

// Load balancers (ALB default idle timeout 60s) reuse upstream keep-alive sockets. If Node closes
// an idle socket first (its default is 5s), the LB can send a request down a socket that is being
// torn down and the client sees a sporadic 502. Keep Node's idle timeout above the LB's, and
// headersTimeout above keepAliveTimeout (Node requirement for the two to interact correctly).
httpServer.keepAliveTimeout = intFromEnv("HTTP_KEEP_ALIVE_TIMEOUT_MS", 65_000)
httpServer.headersTimeout = Math.max(intFromEnv("HTTP_HEADERS_TIMEOUT_MS", 66_000), httpServer.keepAliveTimeout + 1000)
// Upper bound for receiving a whole request (slow-loris protection). Does not limit how long a
// handler may run, and does not apply to upgraded WebSocket connections.
httpServer.requestTimeout = intFromEnv("HTTP_REQUEST_TIMEOUT_MS", 120_000)

const io = await initSocketGateway(httpServer, {
  corsOrigin(origin, callback) {
    if (!origin) {
      return callback(null, true)
    }

    if (allowedOrigins.includes(origin)) {
      return callback(null, true)
    }

    return callback(new Error(`Socket CORS blocked for origin: ${origin}`))
  },
})

httpServer.listen(port, host, () => {
  console.log(`Backend listening on http://${host}:${port}`)
})

// Orchestrators stop a container with SIGTERM and kill it after a grace period. Finish what is
// in flight (HTTP, sockets), release database connections, then exit, instead of dropping
// requests and leaving transactions to time out on the database side.
async function shutdown(signal) {
  if (shuttingDown) return
  shuttingDown = true
  console.log("shutdown_start", { signal })
  const shutdownTimeoutMs = intFromEnv("SHUTDOWN_TIMEOUT_MS", 10_000)
  setTimeout(() => {
    console.error("shutdown_timeout", { shutdownTimeoutMs })
    process.exit(1)
  }, shutdownTimeoutMs).unref()
  // No new sweep ticks: they would grab pool connections that are about to be closed.
  for (const timer of backgroundTimers) clearInterval(timer)
  try {
    // Idle keep-alive sockets would otherwise hold server.close() open until they time out (65s).
    // Busy ones finish their current request (and get `Connection: close` above); anything still
    // open shortly before the hard deadline is cut so pool/redis cleanup still gets to run.
    const closed = new Promise(resolve => io.close(() => resolve())) // also closes the HTTP server
    httpServer.closeIdleConnections?.()
    const idleSweep = setInterval(() => httpServer.closeIdleConnections?.(), 1000)
    const forceClose = setTimeout(() => httpServer.closeAllConnections?.(), Math.max(1000, shutdownTimeoutMs - 3000))
    await closed
    clearInterval(idleSweep)
    clearTimeout(forceClose)
    // Let an in-flight SMS send finish and record its result before the pool closes.
    await stopSmsReminders().catch(error => console.error("sms_stop_failed", error))
    await stopEmailService().catch(error => console.error("email_stop_failed", error))
    await Promise.allSettled([pool.end(), closeRedisClients()])
    console.log("shutdown_complete")
    process.exit(0)
  } catch (error) {
    console.error("shutdown_failed", error)
    process.exit(1)
  }
}
process.on("SIGTERM", () => void shutdown("SIGTERM"))
process.on("SIGINT", () => void shutdown("SIGINT"))

/** Every recurring background job, so shutdown can stop them before the pool closes. */
const backgroundTimers = []
function every(intervalMs, task) {
  const timer = setInterval(() => {
    if (!shuttingDown) task()
  }, intervalMs)
  backgroundTimers.push(timer)
  return timer
}

const autoCompleteIntervalMs = Number(
  process.env.BOOKING_AUTO_COMPLETE_INTERVAL_MS ?? 60000
)

// These two sweeps used to run inside every booking-list request as well, which put
// writes and extra table scans on every read path. They now run only here, and are
// guarded twice: `running` stops a slow tick overlapping the next one in this process,
// and the Redis slot makes one instance per interval do the work fleet-wide (without
// Redis there is a single process by definition, so the slot is always granted).
let bookingSweepRunning = false

async function runBookingSweeps(label) {
  if (bookingSweepRunning) return
  bookingSweepRunning = true
  try {
    if (!(await tryAcquireSlot(BOOKING_SWEEP_SLOT_KEY, Math.max(1000, Math.round(autoCompleteIntervalMs * 0.9))))) return
    try {
      await autoCompleteOverdueStartedBookings({ publishEvent: publishBookingEvent })
    } catch (error) {
      console.error(`booking_auto_complete_${label}_failed`, error)
    }
    try {
      await autoMarkNoShowBookings({ publishEvent: publishBookingEvent })
    } catch (error) {
      console.error(`booking_auto_no_show_${label}_failed`, error)
    }
  } finally {
    bookingSweepRunning = false
  }
}

every(autoCompleteIntervalMs, () => void runBookingSweeps("tick"))
void runBookingSweeps("startup")

// Live queue (SRS 4.7). Both workers are safe to run on every instance: the
// broadcaster holds a fleet-wide Redis slot so only one copy of each snapshot is
// pushed, and the reminder sweep claims each notification through a unique key
// so a customer can only ever be nudged once.
const { broadcastIntervalMs, reminderSweepIntervalMs } = queueConfig()

// Background workers start before any request has been served, so the tables
// they read cannot be assumed to exist yet. A failure here is logged rather than
// fatal — the per-route `ensure*Schema` middleware retries on the first request.
try {
  // First: `middleware/auth.js` selects the profile columns on every
  // authenticated request, including routes that mount no `ensure*Schema`
  // middleware of their own. Without this, the first such request after a
  // deploy that adds a profile column fails with "column does not exist"
  // instead of quietly migrating.
  await ensureUserProfileSchema()
  await ensureBookingsSchema()
  await ensureQueueSchema()
  await ensureLoyaltySchema()
  if (isRazorpayConfigured()) await ensurePaymentsRuntime()
} catch (error) {
  console.error("queue_schema_bootstrap_failed", error)
}

// SMS appointment reminders. A failure here leaves reminders off but never stops the API.
try {
  stopSmsReminders = await startSmsReminders()
} catch (error) {
  console.error("sms_reminders_start_failed", error)
}

// Email outbox worker. A failure here leaves email off but never stops the API.
try {
  stopEmailService = await startEmailService()
} catch (error) {
  console.error("email_service_start_failed", error)
}

if (isRazorpayConfigured()) {
  console.log("razorpay_enabled", { mode: razorpayConfig().mode, webhookSecretConfigured: Boolean(razorpayConfig().webhookSecret) })
  // Reconciles open/late payments with Razorpay, expires truly unpaid checkouts, retries refunds.
  // Safe on every instance (all state changes are row-locked / conditional); the Redis slot just
  // avoids N instances asking Razorpay the same thing.
  const razorpaySweepIntervalMs = Number(process.env.RAZORPAY_SWEEP_INTERVAL_MS ?? 60_000)
  let razorpaySweepRunning = false
  every(razorpaySweepIntervalMs, async () => {
    if (razorpaySweepRunning || shuttingDown) return
    razorpaySweepRunning = true
    try {
      if (await tryAcquireSlot("sahasra:payments:razorpay-sweep", Math.max(1000, Math.round(razorpaySweepIntervalMs * 0.9)))) await runRazorpaySweep()
      if (await tryAcquireSlot("sahasra:membership:sweep", Math.max(1000, Math.round(razorpaySweepIntervalMs * 0.9)))) await runMembershipSweep()
    } catch (error) {
      console.error("razorpay_sweep_failed", error)
    } finally {
      razorpaySweepRunning = false
    }
  })
}

every(broadcastIntervalMs, () => {
  void broadcastQueueSnapshot({ publish: publishQueueSnapshotEvent }).catch((error) => {
    console.error("queue_snapshot_broadcast_failed", error)
  })
})

every(reminderSweepIntervalMs, () => {
  void runQueueReminderSweep().catch((error) => {
    console.error("queue_reminder_sweep_failed", error)
  })
})

// Referral settlement: clears the cooling period, re-checks for abuse, and pays
// out approved rewards. Fleet-safe without a lock — every state change is a
// conditional UPDATE guarded on the status it is moving away from, so a second
// instance running the same tick simply matches no rows.
const referralSweepIntervalMs = Number(process.env.REFERRAL_SETTLEMENT_INTERVAL_MS ?? 5 * 60 * 1000)

every(referralSweepIntervalMs, () => {
  void runReferralSettlementSweep().catch((error) => {
    console.error("referral_settlement_sweep_failed", error)
  })
})

void runReferralSettlementSweep().catch((error) => {
  console.error("referral_settlement_startup_failed", error)
})