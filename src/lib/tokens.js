import { SignJWT, jwtVerify } from "jose"

const encoder = new TextEncoder()
// Dev-only fallbacks. In production `lib/env-check.js` refuses to boot without real
// values, so these can never sign a session someone else could forge.
const ACCESS_SECRET = encoder.encode(process.env.STAFF_ACCESS_SECRET ?? "staff-access-dev-secret")

/**
 * Issues the HTTP-only cookie JWT for app + staff sessions (`sub` = `users.id`).
 * One active token per user is tracked in memory (`store.js`); new login replaces the previous server-side session.
 *
 * @param {string} userId Database user primary key
 * @returns {Promise<string>} Signed JWT
 */
export async function signStaffAccessToken(userId, jti = undefined, { sessionEpoch } = {}) {
  // `sv` (app logins only): the user's app_session_epoch at sign-in; logout bumps it.
  const jwt = new SignJWT(Number.isInteger(sessionEpoch) ? { sv: sessionEpoch } : {})
  if (jti) jwt.setJti(jti)
  return jwt
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(`${userId}`)
    .setIssuedAt()
    .setExpirationTime("7d")
    .sign(ACCESS_SECRET)
}

/**
 * Validates access JWT and returns claims (`sub` is app user id).
 *
 * @param {string} token Raw JWT from Cookie or Authorization header
 * @returns {Promise<import("jose").JWTPayload>}
 */
export async function verifyStaffAccessToken(token) {
  // Pin the algorithm we sign with and insist on `exp`/`sub`: a token missing either is not one we issued.
  const verified = await jwtVerify(token, ACCESS_SECRET, { algorithms: ["HS256"], requiredClaims: ["exp", "sub"] })
  return verified.payload
}
