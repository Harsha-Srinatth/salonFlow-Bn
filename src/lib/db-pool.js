import { Pool } from "pg"

function intFromEnv(name, fallback) {
  const value = Number(process.env[name])
  return Number.isFinite(value) && value >= 0 ? value : fallback
}

/**
 * Single shared PostgreSQL pool for the API process.
 *
 * The limits matter as much as the sharing:
 *  - `connectionTimeoutMillis`: without it a request that cannot get a connection waits
 *    forever, so one exhausted pool silently wedges every route. With it the request fails
 *    fast (and the error handler answers 500) instead of hanging until a restart.
 *  - `statement_timeout`: one runaway query cannot hold a connection indefinitely.
 *  - `max`: per-process ceiling. Total connections = max x instances, which must stay
 *    below Postgres `max_connections` (or sit behind a pooler such as PgBouncer).
 */
export const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: intFromEnv("DB_POOL_MAX", 10),
  connectionTimeoutMillis: intFromEnv("DB_CONNECTION_TIMEOUT_MS", 10_000),
  idleTimeoutMillis: intFromEnv("DB_IDLE_TIMEOUT_MS", 30_000),
  statement_timeout: intFromEnv("DB_STATEMENT_TIMEOUT_MS", 30_000),
  // A connection left "idle in transaction" (a handler that threw between BEGIN and COMMIT
  // without releasing, a crashed request) keeps its row locks and blocks writers on those rows.
  // The server aborts such a session instead of letting it hold locks indefinitely.
  idle_in_transaction_session_timeout: intFromEnv("DB_IDLE_IN_TRANSACTION_TIMEOUT_MS", 60_000),
  // Shows which service holds a connection in pg_stat_activity.
  application_name: process.env.DB_APPLICATION_NAME || "sahasra-api",
  // TCP keepalive detects connections silently dropped by a NAT/LB/failover, rather than a
  // query hanging on a dead socket until statement_timeout.
  keepAlive: true,
  // Recycle connections periodically so a DNS change (RDS failover, PgBouncer rotation) is
  // eventually picked up and long-lived backends do not accumulate memory. 0 disables.
  maxLifetimeSeconds: intFromEnv("DB_MAX_LIFETIME_SECONDS", 30 * 60),
})

// An idle client dying (DB restart, network drop) emits 'error' on the pool; with no
// listener Node treats it as an uncaught exception and exits.
pool.on("error", error => {
  console.error("pg_pool_idle_client_error", error instanceof Error ? error.message : error)
})

/**
 * Slow-query log. Cheap: one Date.now() pair per query, and only the first 200 characters of
 * the SQL text are logged (never the parameters, which can hold personal data). Covers both
 * `pool.query` and transaction clients from `pool.connect()`, since pg-pool runs both through
 * a pooled client. DB_SLOW_QUERY_MS=0 turns it off.
 */
const SLOW_QUERY_MS = intFromEnv("DB_SLOW_QUERY_MS", 1000)
const WRAPPED = Symbol("slowQueryWrapped")

if (SLOW_QUERY_MS > 0) {
  pool.on("connect", client => {
    if (client[WRAPPED]) return
    client[WRAPPED] = true
    const originalQuery = client.query
    client.query = function timedQuery(...args) {
      // Submittables (cursors, streams) are passed through untouched.
      if (typeof args[0]?.submit === "function") return originalQuery.apply(this, args)
      const startedAt = Date.now()
      const last = args.length - 1
      // Callback style is what pg-pool's own `pool.query` uses internally.
      if (typeof args[last] === "function") {
        const callback = args[last]
        args[last] = function timedCallback(...callbackArgs) {
          logIfSlow(args[0], startedAt)
          return callback.apply(this, callbackArgs)
        }
        return originalQuery.apply(this, args)
      }
      const result = originalQuery.apply(this, args)
      if (result && typeof result.then === "function") {
        result.then(
          () => logIfSlow(args[0], startedAt),
          () => logIfSlow(args[0], startedAt)
        )
      }
      return result
    }
  })
}

function logIfSlow(query, startedAt) {
  const durationMs = Date.now() - startedAt
  if (durationMs < SLOW_QUERY_MS) return
  const text = typeof query === "string" ? query : query?.text ?? query?.name ?? ""
  console.warn("db_slow_query", {
    durationMs,
    sql: `${text}`.replace(/\s+/g, " ").trim().slice(0, 200),
    pool: { total: pool.totalCount, idle: pool.idleCount, waiting: pool.waitingCount },
  })
}
