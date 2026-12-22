import Redis from "ioredis"

/**
 * Shared ioredis clients for the API process.
 *
 * Three connections at most, created lazily and reused for the lifetime of the
 * process: one for commands, one for pub/sub publishing, one subscriber (a
 * subscribed ioredis connection cannot run normal commands, so it must be its
 * own socket).
 *
 * Everything here is optional: when `REDIS_URL` is not set every getter returns
 * `null` and callers fall back to their single-instance behaviour. That keeps
 * local development dependency-free while the same code runs unchanged against
 * ElastiCache / MemoryDB in production.
 */

const clients = {
  command: null,
  publisher: null,
  subscriber: null,
}

let warnedMissingUrl = false

export function hasRedis() {
  return Boolean(`${process.env.REDIS_URL ?? ""}`.trim())
}

function createClient(label) {
  const url = `${process.env.REDIS_URL ?? ""}`.trim()
  if (!url) {
    if (!warnedMissingUrl) {
      warnedMissingUrl = true
      console.warn("redis_not_configured", {
        message: "REDIS_URL is unset — shared cache falls back to per-process memory only.",
      })
    }
    return null
  }
  const isSubscriber = label === "subscriber"
  const client = new Redis(url, {
    // A cache read must never become the slowest part of a request: fail fast and
    // let the caller fall through to Postgres instead of queueing while Redis is down.
    enableOfflineQueue: false,
    maxRetriesPerRequest: 1,
    connectTimeout: intFromEnv("REDIS_CONNECT_TIMEOUT_MS", 3000),
    // A command on a half-open socket (failover, network partition) would otherwise wait for the
    // TCP stack to notice. Not applied to the subscriber, whose SUBSCRIBE reply can lag.
    ...(isSubscriber ? {} : { commandTimeout: intFromEnv("REDIS_COMMAND_TIMEOUT_MS", 1000) || undefined }),
    keepAlive: 30_000,
    connectionName: `sahasra-api:${label}:${process.pid}`,
    // Reconnect forever with capped, jittered backoff, so N instances recovering from the same
    // outage do not reconnect in lockstep. Callers already degrade while it is down.
    retryStrategy(times) {
      const base = Math.min(200 * 2 ** Math.min(times, 6), REDIS_MAX_BACKOFF_MS)
      return Math.round(base / 2 + Math.random() * (base / 2))
    },
    // After an ElastiCache/MemoryDB failover the old primary answers READONLY; reconnecting
    // re-resolves the endpoint to the new primary.
    reconnectOnError(error) {
      return /READONLY|LOADING/.test(error?.message ?? "") ? 2 : false
    },
  })
  // Log state changes once per transition, not once per failed retry, so a Redis outage does
  // not flood the logs at the reconnect rate.
  let down = false
  client.on("error", error => {
    if (down) return
    down = true
    console.error("redis_error", { label, message: error instanceof Error ? error.message : error })
  })
  client.on("ready", () => {
    if (down) console.log("redis_recovered", { label })
    down = false
  })
  return client
}

function intFromEnv(name, fallback) {
  const value = Number(process.env[name])
  return Number.isFinite(value) && value >= 0 ? value : fallback
}

const REDIS_MAX_BACKOFF_MS = 5000

/**
 * Close every shared client (graceful shutdown). QUIT lets in-flight replies arrive; a client
 * that cannot QUIT (already disconnected) is dropped instead.
 */
export async function closeRedisClients() {
  const open = Object.entries(clients).filter(([, client]) => client)
  await Promise.allSettled(
    open.map(async ([label, client]) => {
      clients[label] = null
      try {
        await client.quit()
      } catch {
        client.disconnect()
      }
    })
  )
}

export function getRedisCommandClient() {
  if (!hasRedis()) return null
  if (!clients.command) clients.command = createClient("command")
  return clients.command
}

export function getRedisPublisher() {
  if (!hasRedis()) return null
  if (!clients.publisher) clients.publisher = createClient("publisher")
  return clients.publisher
}

export function getRedisSubscriber() {
  if (!hasRedis()) return null
  if (!clients.subscriber) clients.subscriber = createClient("subscriber")
  return clients.subscriber
}

/**
 * Best-effort distributed "only one instance does this tick" lock.
 *
 * Used for work that is correct but wasteful when every instance repeats it
 * (broadcasting the same realtime snapshot, running the same reminder sweep).
 * Returns `true` when this process may proceed. Without Redis there is only one
 * process by definition, so it always returns `true`.
 *
 * @param {string} key Lock name
 * @param {number} ttlMs How long the slot stays claimed
 * @returns {Promise<boolean>}
 */
export async function tryAcquireSlot(key, ttlMs) {
  const client = getRedisCommandClient()
  if (!client) return true
  try {
    const result = await client.set(key, `${process.pid}:${Date.now()}`, "PX", Math.max(1, Math.trunc(ttlMs)), "NX")
    return result === "OK"
  } catch (error) {
    // A Redis outage must not silently stop scheduled work — degrade to "every
    // instance runs it", which the callers are individually safe against.
    console.error("redis_slot_acquire_failed", { key, message: error instanceof Error ? error.message : error })
    return true
  }
}
