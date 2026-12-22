import { randomBytes, scrypt, timingSafeEqual } from "node:crypto"
import { promisify } from "node:util"
import bcrypt from "bcryptjs"

/**
 * Password hashing for `users.password_hash`.
 *
 * New hashes use Node's built-in scrypt. It runs on libuv's thread pool, so a burst of logins no
 * longer blocks the event loop the way pure-JS bcryptjs did (about 250 ms of main-thread CPU per
 * hash at 12 rounds, which stalled every other request on the instance). The thread pool has 4
 * threads by default; set UV_THREADPOOL_SIZE (before start) to raise parallel hashing per instance.
 *
 * Stored format: `scrypt$<N>$<r>$<p>$<salt base64>$<hash base64>`. Parameters live in the hash, so
 * they can be raised later and old hashes still verify.
 *
 * Existing bcrypt hashes (`$2a$`, `$2b$`, `$2y$`) still verify. `verifyPassword` reports
 * `needsRehash` for them, and the login route then stores a fresh scrypt hash, so accounts move
 * over on their next successful sign-in with no forced reset.
 */

const scryptAsync = promisify(scrypt)

function intFromEnv(name, fallback) {
  const value = Number(process.env[name])
  return Number.isInteger(value) && value > 0 ? value : fallback
}

// N = 2^15, r = 8: 32 MiB per hash and roughly 50-100 ms on one pool thread.
const PARAMS = {
  N: intFromEnv("PASSWORD_SCRYPT_N", 2 ** 15),
  r: intFromEnv("PASSWORD_SCRYPT_R", 8),
  p: intFromEnv("PASSWORD_SCRYPT_P", 1),
}
const KEY_LENGTH = 32
const SALT_BYTES = 16
const PREFIX = "scrypt"

function maxmemFor({ N, r, p }) {
  // scrypt needs about 128 * N * r * p bytes; leave headroom so Node never refuses the call.
  return 128 * N * r * p * 2 + 1024 * 1024
}

async function derive(password, salt, params) {
  return scryptAsync(Buffer.from(`${password ?? ""}`, "utf8"), salt, KEY_LENGTH, {
    N: params.N,
    r: params.r,
    p: params.p,
    maxmem: maxmemFor(params),
  })
}

/** @param {string} password */
export async function hashPassword(password) {
  const salt = randomBytes(SALT_BYTES)
  const key = await derive(password, salt, PARAMS)
  return [PREFIX, PARAMS.N, PARAMS.r, PARAMS.p, salt.toString("base64"), key.toString("base64")].join("$")
}

function isBcryptHash(stored) {
  return /^\$2[aby]\$\d{2}\$/.test(stored)
}

/**
 * @param {string} password
 * @param {string | null | undefined} stored
 * @returns {Promise<{ ok: boolean, needsRehash: boolean }>}
 */
export async function verifyPassword(password, stored) {
  const value = `${stored ?? ""}`
  if (!value) return { ok: false, needsRehash: false }

  if (isBcryptHash(value)) {
    const ok = await bcrypt.compare(`${password ?? ""}`, value)
    return { ok, needsRehash: ok }
  }

  const parts = value.split("$")
  if (parts.length !== 6 || parts[0] !== PREFIX) return { ok: false, needsRehash: false }
  const params = { N: Number(parts[1]), r: Number(parts[2]), p: Number(parts[3]) }
  if (![params.N, params.r, params.p].every(n => Number.isInteger(n) && n > 0)) return { ok: false, needsRehash: false }
  const salt = Buffer.from(parts[4], "base64")
  const expected = Buffer.from(parts[5], "base64")
  if (!salt.length || expected.length !== KEY_LENGTH) return { ok: false, needsRehash: false }

  const actual = await derive(password, salt, params)
  const ok = actual.length === expected.length && timingSafeEqual(actual, expected)
  const outdated = params.N !== PARAMS.N || params.r !== PARAMS.r || params.p !== PARAMS.p
  return { ok, needsRehash: ok && outdated }
}

let dummyHashPromise = null
/**
 * Burns the same work as a real check when there is no account (or no password) to check, so the
 * response time does not reveal which addresses are registered.
 *
 * @param {string} password
 */
export async function verifyAgainstDummy(password) {
  dummyHashPromise ??= hashPassword(randomBytes(24).toString("hex"))
  await verifyPassword(password, await dummyHashPromise)
  return { ok: false, needsRehash: false }
}
