import { test } from "node:test"
import assert from "node:assert/strict"
import { customerOwnsBooking, verifiedCustomerIdentity } from "../../src/bookings/ownership.js"

const booking = { createdBy: "reception-1", customerEmail: "Asha@Mail.in", customerPhone: "+919876500001" }

test("ownership: unverified email or phone never claims someone else's booking", () => {
  const squatter = { id: "u-2", email: "asha@mail.in", phone: "+919876500001", emailVerified: false, phoneVerified: false }
  assert.equal(customerOwnsBooking(booking, squatter), false)
  assert.deepEqual(verifiedCustomerIdentity(squatter), { userId: "u-2", email: null, phone: null })
})

test("ownership: a verified email or phone, or being the creator, does", () => {
  assert.equal(customerOwnsBooking(booking, { id: "u-3", email: " ASHA@mail.in ", emailVerified: true }), true)
  assert.equal(customerOwnsBooking(booking, { id: "u-4", phone: "+919876500001", phoneVerified: true }), true)
  assert.equal(customerOwnsBooking(booking, { id: "reception-1" }), true)
  assert.equal(customerOwnsBooking(null, { id: "reception-1" }), false)
})

test("ownership: blank contact details match nothing", () => {
  const blank = { createdBy: null, customerEmail: "", customerPhone: "" }
  assert.equal(customerOwnsBooking(blank, { id: "u-5", email: "", phone: "", emailVerified: true, phoneVerified: true }), false)
})
