/**
 * Per-IP+email brute-force mitigation for password login endpoints.
 * After `LOGIN_FAILS_BEFORE_LOCKOUT` consecutive failed password checks, further attempts
 * receive HTTP 429 until `LOGIN_LOCKOUT_MS` elapses (default 5 minutes).
 *
 * With `REDIS_URL` set the counters live in Redis, so every API instance shares one budget
 * (in memory, N instances behind a load balancer meant N times the attempts). Without Redis,
 * or while Redis is unreachable, it falls back to this process's memory.
 */
import { getRedisCommandClient } from "./redis.js"

const store = new Map()
const MEMORY_MAX_ENTRIES = 50_000
const IDLE_TTL_MS = 24 * 60 * 60 * 1000

function keyFor(ip, email) {
  return `${ip}::${`${email ?? ""}`.trim().toLowerCase()}`
}

function maxFails() {
  return Number(process.env.LOGIN_FAILS_BEFORE_LOCKOUT ?? 5)
}

function lockMs() {
  return Number(process.env.LOGIN_LOCKOUT_MS ?? 300000)
}

function lockedError(retryAfterMs) {
  const err = new Error("Too many failed attempts. Try again later.")
  err.code = "LOCKED"
  err.retryAfterSeconds = Math.max(1, Math.ceil(retryAfterMs / 1000))
  return err
}

/** A Redis client ready for commands, or null (not configured, or down: use memory). */
function redisClient() {
  const client = getRedisCommandClient()
  return client && client.status === "ready" ? client : null
}

const redisKeys = key => [`login-lockout:fails:${key}`, `login-lockout:block:${key}`]

const RECORD_FAILURE_LUA = `
if redis.call('EXISTS', KEYS[2]) == 1 then return 0 end
local n = redis.call('INCR', KEYS[1])
redis.call('PEXPIRE', KEYS[1], ARGV[3])
if n >= tonumber(ARGV[1]) then
  redis.call('SET', KEYS[2], '1', 'PX', ARGV[2])
  redis.call('DEL', KEYS[1])
end
return n
`

/**
 * @param {string} ip From getClientIp
 * @param {string} email Normalized email used in login attempt
 * @returns {{ blockedUntil: number, failCount: number, touchedAt?: number }}
 */
function getRecord(ip, email) {
  return store.get(keyFor(ip, email)) ?? { failCount: 0, blockedUntil: 0 }
}

/** Keeps the in-memory fallback bounded: every new IP+email pair used to stay forever. */
function pruneMemory(now) {
  if (store.size < MEMORY_MAX_ENTRIES) return
  for (const [k, rec] of store) {
    if (rec.blockedUntil <= now && now - (rec.touchedAt ?? 0) > IDLE_TTL_MS) store.delete(k)
  }
  // Still full (an attacker cycling addresses): drop the oldest entries, not new ones.
  for (const k of store.keys()) {
    if (store.size < MEMORY_MAX_ENTRIES) break
    store.delete(k)
  }
}

/**
 * Rejects with an Error carrying `code: "LOCKED"` and `retryAfterSeconds` if the pair is in its
 * lockout window. Await it at the start of each password login attempt.
 *
 * @param {string} ip
 * @param {string} email
 */
export async function assertPasswordLoginNotLocked(ip, email) {
  const client = redisClient()
  if (client) {
    try {
      const ttl = await client.pttl(redisKeys(keyFor(ip, email))[1])
      if (ttl > 0) throw lockedError(ttl)
      return
    } catch (error) {
      if (error?.code === "LOCKED") throw error
      console.error("login_lockout_redis_failed", { message: error instanceof Error ? error.message : error })
    }
  }
  const now = Date.now()
  const rec = getRecord(ip, email)
  if (rec.blockedUntil > now) throw lockedError(rec.blockedUntil - now)
}

/**
 * Increment failure count; when threshold reached, start lockout window.
 *
 * @param {string} ip
 * @param {string} email
 */
export async function recordPasswordLoginFailure(ip, email) {
  const client = redisClient()
  if (client) {
    try {
      const [failsKey, blockKey] = redisKeys(keyFor(ip, email))
      await client.eval(RECORD_FAILURE_LUA, 2, failsKey, blockKey, maxFails(), lockMs(), IDLE_TTL_MS)
      return
    } catch (error) {
      console.error("login_lockout_redis_failed", { message: error instanceof Error ? error.message : error })
    }
  }
  const now = Date.now()
  const k = keyFor(ip, email)
  let rec = getRecord(ip, email)
  if (rec.blockedUntil > now) return
  if (rec.blockedUntil > 0 && rec.blockedUntil <= now) {
    rec = { failCount: 0, blockedUntil: 0 }
  }
  rec.failCount += 1
  rec.touchedAt = now
  if (rec.failCount >= maxFails()) {
    rec.blockedUntil = now + lockMs()
    rec.failCount = 0
  }
  store.delete(k)
  pruneMemory(now)
  store.set(k, rec)
}

/**
 * Clear counters after a successful password verification (same IP+email key).
 *
 * @param {string} ip
 * @param {string} email
 */
export async function clearPasswordLoginFailures(ip, email) {
  const key = keyFor(ip, email)
  store.delete(key)
  const client = redisClient()
  if (!client) return
  try {
    await client.del(...redisKeys(key))
  } catch (error) {
    console.error("login_lockout_redis_failed", { message: error instanceof Error ? error.message : error })
  }
}
