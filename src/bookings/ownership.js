/**
 * Which bookings belong to a signed-in customer.
 *
 * A booking is the customer's when they created it, or when its contact e-mail / phone is one the
 * customer has *proved* they own. Matching on an unverified value would let anyone register with
 * someone else's phone number or address and then see, cancel or review that person's bookings
 * (walk-ins and reception bookings carry the contact details but not the customer's user id).
 *
 * `actorUser` is the `req.appUser` shape from `lib/user-dto.js` (`emailVerified`, `phoneVerified`).
 */

/**
 * @param {{ id?: string, email?: string | null, phone?: string | null, emailVerified?: boolean, phoneVerified?: boolean } | null | undefined} actorUser
 * @returns {{ userId: string | null, email: string | null, phone: string | null }}
 */
export function verifiedCustomerIdentity(actorUser) {
  const email = `${actorUser?.email ?? ""}`.trim().toLowerCase()
  const phone = `${actorUser?.phone ?? ""}`.trim()
  return {
    userId: actorUser?.id ? `${actorUser.id}` : null,
    email: actorUser?.emailVerified === true && email ? email : null,
    phone: actorUser?.phoneVerified === true && phone ? phone : null,
  }
}

/**
 * @param {{ createdBy?: string | null, customerEmail?: string | null, customerPhone?: string | null } | null | undefined} booking
 * @param {Parameters<typeof verifiedCustomerIdentity>[0]} actorUser
 */
export function customerOwnsBooking(booking, actorUser) {
  if (!booking) return false
  const { userId, email, phone } = verifiedCustomerIdentity(actorUser)
  if (userId && booking.createdBy && booking.createdBy === userId) return true
  const bookingEmail = `${booking.customerEmail ?? ""}`.trim().toLowerCase()
  const bookingPhone = `${booking.customerPhone ?? ""}`.trim()
  if (email && bookingEmail && email === bookingEmail) return true
  if (phone && bookingPhone && phone === bookingPhone) return true
  return false
}
