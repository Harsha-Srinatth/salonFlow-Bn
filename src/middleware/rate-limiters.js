import rateLimit, { MemoryStore } from "express-rate-limit"
import { getRedisCommandClient } from "../lib/redis.js"

const INCREMENT_LUA = `
local hits = redis.call('INCR', KEYS[1])
local ttl = redis.call('PTTL', KEYS[1])
if ttl < 0 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
  ttl = tonumber(ARGV[1])
end
return { hits, ttl }
`

const DECREMENT_LUA = `
if redis.call('EXISTS', KEYS[1]) == 1 then return redis.call('DECR', KEYS[1]) end
return 0
`

/**
 * express-rate-limit store that counts in Redis when `REDIS_URL` is set and reachable, so every
 * API instance shares one budget per client (the default memory store gave each instance its
 * own, multiplying every limit by the instance count). Without Redis, or while it is down, it
 * counts in this process's memory exactly as before, so a Redis outage never blocks requests.
 */
class SharedRateLimitStore {
  constructor(prefix) {
    this.prefix = prefix
    this.localKeys = false
    this.memory = new MemoryStore()
  }

  init(options) {
    this.windowMs = options.windowMs
    this.memory.init(options)
  }

  redis() {
    const client = getRedisCommandClient()
    return client && client.status === "ready" ? client : null
  }

  logFailure(error) {
    console.error("rate_limit_redis_failed", { prefix: this.prefix, message: error instanceof Error ? error.message : error })
  }

  async increment(key) {
    const client = this.redis()
    if (client) {
      try {
        const [hits, ttl] = await client.eval(INCREMENT_LUA, 1, `${this.prefix}${key}`, this.windowMs)
        return { totalHits: Number(hits), resetTime: new Date(Date.now() + Number(ttl)) }
      } catch (error) {
        this.logFailure(error)
      }
    }
    return this.memory.increment(key)
  }

  async decrement(key) {
    const client = this.redis()
    if (client) {
      try {
        await client.eval(DECREMENT_LUA, 1, `${this.prefix}${key}`)
        return
      } catch (error) {
        this.logFailure(error)
      }
    }
    return this.memory.decrement(key)
  }

  async resetKey(key) {
    await this.memory.resetKey(key)
    const client = this.redis()
    if (!client) return
    try {
      await client.del(`${this.prefix}${key}`)
    } catch (error) {
      this.logFailure(error)
    }
  }
}

// Each limiter needs its own key space. Limiters are created once at import, in source order,
// so the sequence number is the same on every instance running the same build.
let limiterSequence = 0

/**
 * Shared factory: returns a standard JSON 429 body when the limiter trips.
 * Counts in Redis when configured (shared across instances), in memory otherwise.
 *
 * @param {import("express-rate-limit").Options} options express-rate-limit options
 * @returns {import("express").RequestHandler}
 */
function createLimiter(options) {
  limiterSequence += 1
  return rateLimit({
    standardHeaders: true,
    legacyHeaders: false,
    validate: { xForwardedForHeader: false },
    store: new SharedRateLimitStore(`rl:${limiterSequence}:`),
    handler(req, res) {
      res.status(429).json({
        error: "TOO_MANY_REQUESTS",
        message: "Too many requests from this address. Please wait and try again.",
      })
    },
    ...options,
  })
}

/**
 * Brute-force / credential-stuffing throttle for customer + admin email login (`POST /api/auth/login`).
 * Keyed by IP; pairs with per-email lockout inside the handler after failures exceed threshold.
 */
export const loginRateLimit = createLimiter({
  windowMs: Number(process.env.RATE_LOGIN_WINDOW_MS ?? 15 * 60 * 1000),
  limit: Number(process.env.RATE_LOGIN_MAX ?? 25),
})

/**
 * Limits `POST /api/auth/session` (Firebase token → DB user create/sync) to reduce automated fake signups.
 */
export const sessionSyncRateLimit = createLimiter({
  windowMs: Number(process.env.RATE_SESSION_WINDOW_MS ?? 60 * 60 * 1000),
  limit: Number(process.env.RATE_SESSION_MAX ?? 60),
})

/**
 * Throttles `GET /api/auth/phone-exists` to slow phone enumeration during signup.
 */
export const phoneExistsRateLimit = createLimiter({
  windowMs: Number(process.env.RATE_PHONE_EXISTS_WINDOW_MS ?? 60 * 60 * 1000),
  limit: Number(process.env.RATE_PHONE_EXISTS_MAX ?? 120),
})

/**
 * Throttles `GET /api/auth/email-exists`, the signup-step duplicate check.
 * Same intent as `phoneExistsRateLimit` — an unauthenticated yes/no on whether an
 * address is registered is an enumeration oracle, so it gets its own ceiling.
 */
export const emailExistsRateLimit = createLimiter({
  windowMs: Number(process.env.RATE_EMAIL_EXISTS_WINDOW_MS ?? 60 * 60 * 1000),
  limit: Number(process.env.RATE_EMAIL_EXISTS_MAX ?? 120),
})

/**
 * Protects `POST /api/auth/complete-db-password-reset` (OOB verification + DB write + Firebase consume).
 */
export const passwordResetCompleteRateLimit = createLimiter({
  windowMs: Number(process.env.RATE_PWRESET_COMPLETE_WINDOW_MS ?? 60 * 60 * 1000),
  limit: Number(process.env.RATE_PWRESET_COMPLETE_MAX ?? 10),
})

/**
 * Protects `POST /api/auth/request-password-reset` so attackers cannot spam Firebase outbound email.
 */
export const passwordResetRequestRateLimit = createLimiter({
  windowMs: Number(process.env.RATE_PWRESET_REQUEST_WINDOW_MS ?? 60 * 60 * 1000),
  limit: Number(process.env.RATE_PWRESET_REQUEST_MAX ?? 5),
})

/** `POST /api/auth/register`: each call costs a bcrypt hash and may send an email. */
export const registerRateLimit = createLimiter({
  windowMs: Number(process.env.RATE_REGISTER_WINDOW_MS ?? 60 * 60 * 1000),
  limit: Number(process.env.RATE_REGISTER_MAX ?? 10),
})

/** `POST /api/auth/resend-verification`. Each account also has its own limit in auth/email-accounts.js. */
export const resendVerificationRateLimit = createLimiter({
  windowMs: Number(process.env.RATE_RESEND_VERIFICATION_WINDOW_MS ?? 60 * 60 * 1000),
  limit: Number(process.env.RATE_RESEND_VERIFICATION_MAX ?? 5),
})

/** `POST /api/auth/verify-email` and the reset-link check: slows guessing, though tokens are 256 random bits. */
export const emailTokenRateLimit = createLimiter({
  windowMs: Number(process.env.RATE_EMAIL_TOKEN_WINDOW_MS ?? 60 * 60 * 1000),
  limit: Number(process.env.RATE_EMAIL_TOKEN_MAX ?? 30),
})

/** Unsubscribe links, opened by people and POSTed by mail providers, so deliberately generous. */
export const unsubscribeRateLimit = createLimiter({
  windowMs: Number(process.env.RATE_UNSUBSCRIBE_WINDOW_MS ?? 60 * 60 * 1000),
  limit: Number(process.env.RATE_UNSUBSCRIBE_MAX ?? 120),
})

/**
 * Throttles `GET /api/admin/bookings` list/filter endpoint.
 */
export const adminBookingsListRateLimit = createLimiter({
  windowMs: Number(process.env.RATE_ADMIN_BOOKINGS_LIST_WINDOW_MS ?? 60 * 1000),
  limit: Number(process.env.RATE_ADMIN_BOOKINGS_LIST_MAX ?? 180),
})

/**
 * Throttles `PATCH /api/admin/bookings/:id/status` mutation endpoint.
 */
export const adminBookingsUpdateRateLimit = createLimiter({
  windowMs: Number(process.env.RATE_ADMIN_BOOKINGS_UPDATE_WINDOW_MS ?? 60 * 1000),
  limit: Number(process.env.RATE_ADMIN_BOOKINGS_UPDATE_MAX ?? 90),
})

export const receptionBookingsListRateLimit = createLimiter({
  windowMs: Number(process.env.RATE_RECEPTION_BOOKINGS_LIST_WINDOW_MS ?? 60 * 1000),
  limit: Number(process.env.RATE_RECEPTION_BOOKINGS_LIST_MAX ?? 180),
})

export const receptionBookingsCreateRateLimit = createLimiter({
  windowMs: Number(process.env.RATE_RECEPTION_BOOKINGS_CREATE_WINDOW_MS ?? 60 * 1000),
  limit: Number(process.env.RATE_RECEPTION_BOOKINGS_CREATE_MAX ?? 90),
})

/**
 * Guards the live queue endpoints (`/queue/live`, `/queue/me`).
 *
 * These are cache-backed and cheap, and clients are expected to hold a websocket
 * rather than poll — the ceiling is deliberately generous so a genuine burst
 * (everyone opening the app at once) is served, while a client stuck in a tight
 * polling loop is still capped instead of multiplying across a million users.
 */
export const queueLiveRateLimit = createLimiter({
  windowMs: Number(process.env.RATE_QUEUE_LIVE_WINDOW_MS ?? 60 * 1000),
  limit: Number(process.env.RATE_QUEUE_LIVE_MAX ?? 240),
})

/**
 * Razorpay order creation: each call can hit the Razorpay API, so it is capped per customer
 * (falls back to IP). Re-clicking Pay is already deduplicated server-side; this stops abuse.
 */
export const paymentCreateRateLimit = createLimiter({
  windowMs: Number(process.env.RATE_PAYMENT_CREATE_WINDOW_MS ?? 60 * 1000),
  limit: Number(process.env.RATE_PAYMENT_CREATE_MAX ?? 20),
  keyGenerator: req => req.appUser?.id ?? req.ip,
})

/** Razorpay verify / status polling / checkout events. The status page polls every few seconds. */
export const paymentStatusRateLimit = createLimiter({
  windowMs: Number(process.env.RATE_PAYMENT_STATUS_WINDOW_MS ?? 60 * 1000),
  limit: Number(process.env.RATE_PAYMENT_STATUS_MAX ?? 120),
  keyGenerator: req => req.appUser?.id ?? req.ip,
})

/** Public, unauthenticated business info (landing page footer). Cached server-side; cap scrapers. */
export const publicInfoRateLimit = createLimiter({
  windowMs: Number(process.env.RATE_PUBLIC_INFO_WINDOW_MS ?? 60 * 1000),
  limit: Number(process.env.RATE_PUBLIC_INFO_MAX ?? 120),
})

/**
 * AI assistant turns. Each one can cost a paid model call, so there are two ceilings: a short
 * burst window and a daily budget. Signed-in callers are keyed by user (a shared office IP does
 * not starve everyone); anonymous visitors by IP with a lower allowance.
 */
const assistantKey = req => (req.appUser?.id ? `u:${req.appUser.id}` : `ip:${req.ip}`)
export const assistantBurstRateLimit = createLimiter({
  windowMs: Number(process.env.RATE_ASSISTANT_WINDOW_MS ?? 60 * 1000),
  limit: req => (req.appUser ? Number(process.env.RATE_ASSISTANT_MAX ?? 12) : Number(process.env.RATE_ASSISTANT_PUBLIC_MAX ?? 6)),
  keyGenerator: assistantKey,
})
export const assistantDailyRateLimit = createLimiter({
  windowMs: 24 * 60 * 60 * 1000,
  limit: req =>
    req.appUser ? Number(process.env.RATE_ASSISTANT_DAILY_MAX ?? 150) : Number(process.env.RATE_ASSISTANT_PUBLIC_DAILY_MAX ?? 40),
  keyGenerator: assistantKey,
})
/** Coarse per-IP ceiling applied before authentication, so a flood never reaches token verification. */
export const assistantIpRateLimit = createLimiter({
  windowMs: 60 * 1000,
  limit: Number(process.env.RATE_ASSISTANT_IP_MAX ?? 60),
})
