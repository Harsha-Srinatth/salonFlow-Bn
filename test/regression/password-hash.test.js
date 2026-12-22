import { test } from "node:test"
import assert from "node:assert/strict"
import bcrypt from "bcryptjs"
import { hashPassword, verifyAgainstDummy, verifyPassword } from "../../src/lib/password-hash.js"

test("password hash: scrypt round trip, salted, and wrong passwords fail", async () => {
  const a = await hashPassword("correct horse 1")
  const b = await hashPassword("correct horse 1")
  assert.ok(a.startsWith("scrypt$"))
  assert.notEqual(a, b, "each hash has its own salt")
  assert.deepEqual(await verifyPassword("correct horse 1", a), { ok: true, needsRehash: false })
  assert.equal((await verifyPassword("correct horse 2", a)).ok, false)
})

test("password hash: legacy bcrypt verifies and asks for a rehash", async () => {
  const legacy = await bcrypt.hash("legacy-pass-1", 4)
  assert.deepEqual(await verifyPassword("legacy-pass-1", legacy), { ok: true, needsRehash: true })
  assert.deepEqual(await verifyPassword("nope", legacy), { ok: false, needsRehash: false })
})

test("password hash: empty, malformed and dummy checks never pass", async () => {
  for (const stored of [null, "", "scrypt$1$2", "plain-text", "scrypt$x$8$1$AAAA$BBBB"]) {
    assert.equal((await verifyPassword("anything", stored)).ok, false)
  }
  assert.equal((await verifyAgainstDummy("anything")).ok, false)
})
