import { pool } from "./db-pool.js"
import { ensureBaseSchema } from "./base-schema.js"

/**
 * Single advisory lock shared by every schema module.
 *
 * Per-module lock ids look tidier but deadlock: nearly every module also runs
 * `ALTER TABLE users ADD COLUMN IF NOT EXISTS`, which holds ACCESS EXCLUSIVE on
 * `users` for the rest of its transaction. Instance A can then hold the "offers"
 * lock while waiting for `users`, which instance B holds while waiting for the
 * "offers" lock — a textbook lock-ordering cycle, and Postgres kills one of
 * them. One lock for all schema bootstrap removes the ordering problem entirely,
 * and costs nothing real: these modules share `users`, `bookings` and
 * `service_catalog`, so their DDL was never going to run in parallel anyway.
 */
const SCHEMA_BOOTSTRAP_LOCK_ID = 4823001

const NO_OP_RESULT = Object.freeze({ command: "SKIPPED", rowCount: 0, rows: [], fields: [] })
const CREATE_INDEX_RE = /^\s*CREATE\s+(?:UNIQUE\s+)?INDEX\s+IF\s+NOT\s+EXISTS\s+("[^"]+"|[A-Za-z_][\w$]*)\s+ON\b/i
const ALTER_ADD_COLUMNS_RE = /^\s*ALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:ONLY\s+)?((?:"[^"]+"|[A-Za-z_][\w$]*)(?:\.(?:"[^"]+"|[A-Za-z_][\w$]*))?)\s+ADD\s+COLUMN\s+IF\s+NOT\s+EXISTS\b/i
const ADD_COLUMN_NAME_RE = /\bADD\s+COLUMN\s+IF\s+NOT\s+EXISTS\s+(?:"([^"]+)"|([A-Za-z_][\w$]*))/gi
// Any ALTER TABLE action other than "ADD COLUMN IF NOT EXISTS" means the statement does real work.
const OTHER_ALTER_ACTION_RE = /\b(?:DROP|RENAME|VALIDATE|OWNER|ALTER\s+COLUMN|ADD\s+(?!COLUMN\s+IF\s+NOT\s+EXISTS\b)|SET\s+(?:SCHEMA|LOGGED|UNLOGGED|TABLESPACE|ACCESS|WITHOUT)|ENABLE|DISABLE|INHERIT|ATTACH|DETACH|CLUSTER|REPLICA)\b/gi

function identifierName(raw) {
  return raw.startsWith('"') ? raw.slice(1, -1) : raw.toLowerCase()
}

/**
 * Skip DDL that would be a no-op, before it takes a table lock.
 *
 * `ALTER TABLE t ADD COLUMN IF NOT EXISTS c …` takes ACCESS EXCLUSIVE on `t` (blocks every read
 * and write) *before* it finds out that `c` already exists, and `CREATE INDEX IF NOT EXISTS`
 * takes SHARE (blocks writes) before it notices the index exists. Both locks are then held until
 * this bootstrap transaction commits — on every process start, for `users`, `bookings` and the
 * other hot tables, even though nothing changes. A catalog lookup (no table lock) answers the
 * same question first; only statements that would actually change the schema reach Postgres.
 *
 * Only single, parameterless statements of exactly those two shapes are inspected; anything
 * else (DO blocks, CREATE TABLE, data seeding, multi-statement strings) passes through as is.
 * When the catalog says "already there" the original statement would have done nothing, so
 * skipping it is behaviour-preserving.
 *
 * @param {import("pg").PoolClient} client
 */
function skipNoOpDdl(client) {
  async function isNoOp(text) {
    const body = text.trim().replace(/;\s*$/, "")
    if (body.includes(";")) return false

    const index = CREATE_INDEX_RE.exec(body)
    if (index) {
      const { rows } = await client.query("SELECT to_regclass($1) IS NOT NULL AS present", [index[1]])
      return rows[0]?.present === true
    }

    const alter = ALTER_ADD_COLUMNS_RE.exec(body)
    if (alter) {
      if (body.slice(alter[0].length).match(OTHER_ALTER_ACTION_RE)) return false
      const columns = [...body.matchAll(ADD_COLUMN_NAME_RE)].map(match => match[1] ?? match[2].toLowerCase())
      if (columns.length === 0) return false
      const table = alter[1].split(".").map(part => (part.startsWith('"') ? part : identifierName(part))).join(".")
      const { rows } = await client.query(
        `SELECT count(DISTINCT attname)::int AS present
           FROM pg_attribute
          WHERE attrelid = to_regclass($1) AND attnum > 0 AND NOT attisdropped AND attname = ANY($2::text[])`,
        [table, columns]
      )
      return rows[0]?.present === new Set(columns).size
    }
    return false
  }

  async function query(...args) {
    if (args.length === 1 && typeof args[0] === "string" && (await isNoOp(args[0]))) return NO_OP_RESULT
    return client.query(...args)
  }

  return new Proxy(client, {
    get(target, prop) {
      if (prop === "query") return query
      const value = Reflect.get(target, prop, target)
      return typeof value === "function" ? value.bind(target) : value
    },
  })
}

/**
 * Concurrency-safe bootstrap for the `ensure*Schema` functions.
 *
 * `CREATE TABLE IF NOT EXISTS` is not safe to run concurrently: two callers that
 * pass the existence check at the same moment both proceed, and one fails with
 * `duplicate key value violates unique constraint "pg_type_typname_nsp_index"`,
 * turning a normal request into a 500. Two things go wrong independently:
 *
 *  1. Within one process, several requests arriving together on a cold start all
 *     see the "not ensured yet" flag and run the DDL at once. Memoizing the
 *     in-flight promise collapses them into a single run.
 *  2. Across instances, several pods booting together race the same way, and no
 *     amount of per-process state helps. A transaction-scoped advisory lock
 *     serialises the DDL fleet-wide; it releases automatically on commit or
 *     rollback, so a crashed instance cannot wedge the others.
 *
 * `migrate` receives the locked client and must use it for every statement,
 * including any data seeding. Anything that touches these tables on a *different*
 * connection has to wait until after the ensure resolves: while this transaction
 * is open it holds `users` exclusively, so a concurrent insert elsewhere that
 * needs a foreign-key lock on `users` deadlocks against it.
 *
 * @param {{ name: string, migrate: (client: import("pg").PoolClient) => Promise<void> }} options
 * @returns {() => Promise<void>} idempotent ensure function
 */
export function createSchemaEnsurer({ name, migrate }) {
  let ensurePromise = null

  async function run() {
    const client = await pool.connect()
    try {
      await client.query("BEGIN")
      // DDL such as `ALTER TABLE users …` needs an exclusive lock. If a slow query holds
      // the table, the ALTER waits — and while it waits, every new query on that table
      // queues behind it, which takes the whole app down. A short lock_timeout makes the
      // bootstrap fail fast instead (the failure is not cached, so the next request or
      // process start retries) and never holds other traffic hostage.
      await client.query(`SET LOCAL lock_timeout = '${Number(process.env.SCHEMA_LOCK_TIMEOUT_MS ?? 5000)}ms'`)
      await client.query("SELECT pg_advisory_xact_lock($1)", [SCHEMA_BOOTSTRAP_LOCK_ID])
      // Whichever module boots first creates `users`/`salons` on an empty database, so
      // module order never matters. A no-op (one lookup) on an existing database.
      const guarded = skipNoOpDdl(client)
      await ensureBaseSchema(guarded)
      await migrate(guarded)
      await client.query("COMMIT")
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {})
      throw Object.assign(error, { schemaModule: name })
    } finally {
      client.release()
    }
  }

  return async function ensureSchema() {
    if (!ensurePromise) {
      ensurePromise = run().catch(error => {
        // Clear on failure so the next caller retries, rather than caching a
        // broken bootstrap for the lifetime of the process.
        ensurePromise = null
        throw error
      })
    }
    return ensurePromise
  }
}
