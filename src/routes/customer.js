import express from "express"
import { pool } from "../lib/db-pool.js"
import { parseSelectableGender } from "../lib/gender.js"
import { isValidFullName, normalizeName, parseDateOfBirth, rejectMalformedId } from "../lib/validation.js"
import { USER_PROFILE_COLUMNS, toAppUserDto } from "../lib/user-dto.js"
import { ensureMembershipSchema, getCustomerMembershipView } from "../membership/service.js"
import { getMembershipPurchaseStatus, startMembershipCheckout, verifyMembershipPayment } from "../membership/purchases.js"
import { paymentCreateRateLimit, paymentStatusRateLimit } from "../middleware/rate-limiters.js"
import {
  ensureOfferSchema,
  getCustomerOffersForUser,
  getMembershipSegmentForUser,
} from "../offers/service.js"
import { createCustomerFeedback, ensureFeedbackSchema, listCustomerFeedback } from "../feedback/service.js"
import { customerUnread, getCustomerThread, markCustomerRead, sendAsCustomer, sendSupportError } from "../support/service.js"
import { drawRewardCard, ensureLoyaltySchema, getCustomerLoyaltyOverview, getCustomerRewardVault } from "../loyalty/service.js"
import {
  createCustomerBookingController,
  cancelCustomerBookingController,
  getCustomerCancellationPreviewController,
  removeCustomerBookingFromHistoryController,
  downloadBookingInvoiceController,
  listAvailableSlotsController,
  listBookableServicesController,
  listCustomerBookingsController,
  listQueueController,
  listRecommendedStylistsController,
  listReceptionStylistsController,
} from "../bookings/controller.js"
import { ensureBookingsSchema } from "../bookings/schema-init.js"
import { ensureUserProfileSchema } from "../auth/schema-init.js"
import { ensureEmailSchema } from "../email/schema.js"
import { getEmailPreferences, updateEmailPreferences } from "../email/marketing.js"
import { getLiveQueueBoardController, getMyQueuePositionController } from "../queue/controller.js"
import { ensureQueueSchema } from "../queue/schema-init.js"
import { requireAppRole, requireFirebaseAuth } from "../middleware/auth.js"
import { queueLiveRateLimit } from "../middleware/rate-limiters.js"
import { publishBookingEvent, publishPaymentEvent } from "../realtime/socket-gateway.js"

const router = express.Router()
router.param("id", rejectMalformedId)

router.use(requireFirebaseAuth, requireAppRole("USER"))
router.use(async (_req, _res, next) => {
  try {
    await ensureUserProfileSchema()
    await ensureBookingsSchema()
    await ensureOfferSchema()
    await ensureMembershipSchema()
    await ensureFeedbackSchema()
    await ensureLoyaltySchema()
    await ensureQueueSchema()
    next()
  } catch (error) {
    next(error)
  }
})

router.get("/bookings", (req, res) => listCustomerBookingsController(req, res, { publishEvent: publishBookingEvent }))
router.post("/bookings", (req, res) =>
  createCustomerBookingController(req, res, {
    publishEvent: publishBookingEvent,
    publishPaymentEvent,
  })
)
router.get("/bookings/:id/cancellation-preview", getCustomerCancellationPreviewController)
router.post("/bookings/:id/cancel", (req, res) =>
  cancelCustomerBookingController(req, res, {
    publishEvent: publishBookingEvent,
    publishPaymentEvent,
  })
)
router.delete("/bookings/:id", (req, res) =>
  removeCustomerBookingFromHistoryController(req, res, { publishEvent: publishBookingEvent })
)
router.get("/stylists", listReceptionStylistsController)
// Changes only on an admin edit; let the browser reuse it briefly and revalidate in the background.
router.get(
  "/services",
  (_req, res, next) => {
    res.set("Cache-Control", "private, max-age=30, stale-while-revalidate=120")
    next()
  },
  listBookableServicesController
)
router.get("/offers", async (req, res) => {
  try {
    const segment = req.appUser?.membershipSegment ?? (await getMembershipSegmentForUser(req.appUser?.id))
    const offers = await getCustomerOffersForUser({ membershipSegment: segment })
    // Per-membership view; only an admin edit changes it, so a short private reuse is safe.
    res.set("Cache-Control", "private, max-age=30, stale-while-revalidate=120")
    return res.json(offers)
  } catch (error) {
    console.error("Failed to load customer offers", error)
    return res.status(500).json({ error: "Could not load offers" })
  }
})
router.get("/membership", async (req, res) => {
  try {
    const segment = req.appUser?.membershipSegment ?? (await getMembershipSegmentForUser(req.appUser?.id))
    const membership = await getCustomerMembershipView({ membershipSegment: segment, userId: req.appUser?.id })
    return res.json(membership)
  } catch (error) {
    console.error("Failed to load customer membership", error)
    return res.status(500).json({ error: "Could not load membership" })
  }
})
const ORDER_ID = /^order_[A-Za-z0-9]{6,40}$/
const PAYMENT_ID = /^pay_[A-Za-z0-9]{6,40}$/
const SIGNATURE = /^[a-f0-9]{64}$/
function membershipPaymentError(res, error, label) {
  switch (error?.code) {
    case "BAD_REQUEST":
      return res.status(400).json({ error: error.message })
    case "NOT_FOUND":
      return res.status(404).json({ error: "Payment not found" })
    case "INVALID_SIGNATURE":
    case "ORDER_MISMATCH":
      return res.status(400).json({ error: "We could not verify this payment.", code: "VERIFICATION_FAILED" })
    case "GATEWAY_UNAVAILABLE":
      return res.status(502).json({ error: error.message, code: "GATEWAY_UNAVAILABLE" })
    default:
      console.error(label, error)
      return res.status(500).json({ error: "Internal server error" })
  }
}
router.post("/membership/checkout", paymentCreateRateLimit, async (req, res) => {
  try {
    return res.json(await startMembershipCheckout({ actorUser: req.appUser, segment: req.body?.segment }))
  } catch (error) {
    return membershipPaymentError(res, error, "Failed to start membership checkout")
  }
})
router.post("/membership/verify", paymentStatusRateLimit, async (req, res) => {
  const orderId = `${req.body?.razorpay_order_id ?? ""}`
  const paymentId = `${req.body?.razorpay_payment_id ?? ""}`
  const signature = `${req.body?.razorpay_signature ?? ""}`
  if (!ORDER_ID.test(orderId) || !PAYMENT_ID.test(paymentId) || !SIGNATURE.test(signature)) return res.status(400).json({ error: "Invalid request" })
  try {
    return res.json(await verifyMembershipPayment({ userId: req.appUser.id, orderId, paymentId, signature }))
  } catch (error) {
    return membershipPaymentError(res, error, "Failed to verify membership payment")
  }
})
router.get("/membership/orders/:orderId/status", paymentStatusRateLimit, async (req, res) => {
  if (!ORDER_ID.test(req.params.orderId)) return res.status(400).json({ error: "Invalid request" })
  try {
    return res.json(await getMembershipPurchaseStatus({ userId: req.appUser.id, orderId: req.params.orderId }))
  } catch (error) {
    return membershipPaymentError(res, error, "Failed to read membership payment status")
  }
})
router.get("/stylists/recommendations", listRecommendedStylistsController)
router.get("/slots", listAvailableSlotsController)
router.get("/queue", listQueueController)
router.get("/queue/live", queueLiveRateLimit, getLiveQueueBoardController)
router.get("/queue/me", queueLiveRateLimit, getMyQueuePositionController)
router.get("/bookings/:id/invoice.pdf", downloadBookingInvoiceController)

/* Support chat with the salon: one thread per customer. */
router.get("/support", async (req, res) => {
  try {
    return res.json(await getCustomerThread(req.appUser.id, { before: req.query.before, limit: req.query.limit }))
  } catch (error) {
    return sendSupportError(res, error, "thread")
  }
})
router.get("/support/unread", async (req, res) => {
  try {
    return res.json(await customerUnread(req.appUser.id))
  } catch (error) {
    return sendSupportError(res, error, "unread")
  }
})
router.post("/support/messages", async (req, res) => {
  try {
    const result = await sendAsCustomer({ customer: req.appUser, body: req.body?.body, clientMessageId: req.body?.clientMessageId })
    return res.status(result.duplicate ? 200 : 201).json(result)
  } catch (error) {
    return sendSupportError(res, error, "send")
  }
})
router.post("/support/read", async (req, res) => {
  try {
    return res.json(await markCustomerRead({ customerId: req.appUser.id, upToSeq: req.body?.upToSeq }))
  } catch (error) {
    return sendSupportError(res, error, "read")
  }
})

router.get("/feedback", async (req, res) => {
  try {
    const feedback = await listCustomerFeedback(req.appUser)
    return res.json({ feedback })
  } catch (error) {
    console.error("Failed to load customer feedback", error)
    return res.status(500).json({ error: "Could not load feedback" })
  }
})
router.post("/bookings/:id/feedback", async (req, res) => {
  try {
    const feedback = await createCustomerFeedback({
      bookingId: `${req.params.id ?? ""}`.trim(),
      actorUser: req.appUser,
      rating: req.body?.rating,
      comment: req.body?.comment,
      type: req.body?.type,
      tags: req.body?.tags,
    })
    return res.status(201).json({ feedback })
  } catch (error) {
    if (error?.code === "FORBIDDEN") return res.status(403).json({ error: error.message })
    if (error?.code === "NOT_FOUND") return res.status(404).json({ error: error.message })
    if (error?.code === "BAD_REQUEST") return res.status(400).json({ error: error.message })
    console.error("Failed to create customer feedback", error)
    return res.status(500).json({ error: "Internal server error" })
  }
})

/** GET/PATCH /api/customer/email-preferences: promotional emails and booking updates, kept separate. */
// Express 4 does not route async rejections to the error handler; without the
// try/catch a DB error left the request hanging.
router.get("/email-preferences", async (req, res, next) => {
  try {
    await ensureEmailSchema()
    return res.json({ preferences: await getEmailPreferences(req.appUser.id) })
  } catch (error) {
    return next(error)
  }
})

router.patch("/email-preferences", async (req, res, next) => {
  try {
    await ensureEmailSchema()
    const { marketingEmails, bookingEmails } = req.body ?? {}
    return res.json({ preferences: await updateEmailPreferences(req.appUser.id, { marketingEmails, bookingEmails }) })
  } catch (error) {
    return next(error)
  }
})

/**
 * PATCH /api/customer/profile — partial update of name, gender and date of birth.
 *
 * Partial by design: the reward-vault prompt sends only `gender`, the profile
 * editor sends all three, and a field that isn't in the body is left alone
 * rather than being cleared. Email and phone are excluded — both are verified
 * identity, tied to the Firebase account, and are not editable here.
 */
router.patch("/profile", async (req, res) => {
  try {
    const updates = []
    const values = []

    if (req.body?.name !== undefined) {
      const name = normalizeName(req.body.name)
      if (!isValidFullName(name)) {
        return res.status(400).json({ error: "Enter your full name (first and last, letters only)." })
      }
      values.push(name)
      updates.push(`name = $${values.length}`)
    }

    if (req.body?.gender !== undefined) {
      const gender = parseSelectableGender(req.body.gender)
      if (!gender) return res.status(400).json({ error: "Select Male, Female or Other" })
      values.push(gender)
      updates.push(`gender = $${values.length}`)
    }

    if (req.body?.dateOfBirth !== undefined) {
      // Empty string is an explicit "clear it", distinct from omitting the key.
      const raw = `${req.body.dateOfBirth ?? ""}`.trim()
      if (!raw) {
        updates.push(`date_of_birth = NULL`)
      } else {
        const dateOfBirth = parseDateOfBirth(raw)
        if (!dateOfBirth) {
          return res.status(400).json({ error: "Enter a real date of birth that isn't in the future." })
        }
        values.push(dateOfBirth)
        updates.push(`date_of_birth = $${values.length}`)
      }
    }

    if (!updates.length) return res.status(400).json({ error: "Nothing to update" })

    values.push(req.appUser.id)
    const { rows } = await pool.query(
      `
        UPDATE users
        SET ${updates.join(", ")}, updated_at = NOW()
        WHERE id = $${values.length}
        RETURNING ${USER_PROFILE_COLUMNS}
      `,
      values
    )
    if (!rows[0]) return res.status(404).json({ error: "Account not found" })
    return res.json({ user: toAppUserDto(rows[0]) })
  } catch (error) {
    console.error("Failed to update customer profile", error)
    return res.status(500).json({ error: "Could not save your profile" })
  }
})

router.get("/loyalty", async (req, res) => {
  try {
    const overview = await getCustomerLoyaltyOverview(req.appUser.id)
    return res.json(overview)
  } catch (error) {
    console.error("Failed to load customer loyalty overview", error)
    return res.status(500).json({ error: "Could not load your rewards" })
  }
})
router.get("/loyalty/vault", async (req, res) => {
  try {
    const vault = await getCustomerRewardVault({ userId: req.appUser.id, gender: req.appUser.gender })
    return res.json(vault)
  } catch (error) {
    console.error("Failed to load reward vault", error)
    return res.status(500).json({ error: "Could not load your reward vault" })
  }
})
router.post("/loyalty/vault/draw", async (req, res) => {
  try {
    const result = await drawRewardCard({
      userId: req.appUser.id,
      referralId: `${req.body?.referralId ?? ""}`.trim(),
      gender: req.appUser.gender,
    })
    return res.status(201).json(result)
  } catch (error) {
    if (error?.message === "GENDER_REQUIRED") {
      return res.status(400).json({
        error: "Add your gender to your profile first, so your reward matches the services you can book.",
        code: "GENDER_REQUIRED",
      })
    }
    if (error?.code === "BAD_REQUEST") return res.status(400).json({ error: error.message })
    if (error?.code === "NOT_FOUND") return res.status(404).json({ error: error.message })
    console.error("Failed to draw reward card", error)
    return res.status(500).json({ error: "Internal server error" })
  }
})

export default router
