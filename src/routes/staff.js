import express from "express"
import { rejectMalformedId } from "../lib/validation.js"
import {
  completeStylistBookingController,
  downloadBookingInvoiceController,
  listQueueController,
  startStylistBookingController,
} from "../bookings/controller.js"
import { ensureBookingsSchema } from "../bookings/schema-init.js"
import { getOperationalQueueBoardController } from "../queue/controller.js"
import { ensureQueueSchema } from "../queue/schema-init.js"
import { requireAppRole, requireStaffSessionAuth } from "../middleware/auth.js"
import { queueLiveRateLimit } from "../middleware/rate-limiters.js"
import { publishBookingEvent } from "../realtime/socket-gateway.js"
import { listStylistFeedback } from "../feedback/service.js"
import { getCustomerVisitSnapshot } from "../customers/service.js"
import { getBookingById } from "../bookings/repository.js"

const router = express.Router()
router.param("id", rejectMalformedId)

router.use(requireStaffSessionAuth, requireAppRole("STAFF"))
router.use(async (_req, _res, next) => {
  try {
    await ensureBookingsSchema()
    await ensureQueueSchema()
    next()
  } catch (error) {
    next(error)
  }
})

router.get("/queue", (req, res) => listQueueController(req, res, { publishEvent: publishBookingEvent }))
router.get("/queue/live", queueLiveRateLimit, getOperationalQueueBoardController)
router.get("/bookings/:id/invoice.pdf", downloadBookingInvoiceController)
router.get("/feedback", async (req, res) => {
  try {
    return res.json(await listStylistFeedback(req.appUser.id))
  } catch (error) {
    console.error("Failed to load stylist feedback", error)
    return res.status(500).json({ error: "Could not load reviews" })
  }
})
// The client's past visits, before the service starts. Only for a booking assigned to this stylist.
router.get("/bookings/:id/client", async (req, res) => {
  try {
    const booking = await getBookingById(req.params.id)
    if (!booking || booking.stylistId !== req.appUser.id) return res.status(404).json({ error: "Not found" })
    const history = await getCustomerVisitSnapshot({ email: booking.customerEmail, phone: booking.customerPhone })
    if (history) history.recent = history.recent.filter(v => v.at !== booking.startsAt)
    return res.json({ history })
  } catch (error) {
    console.error("Failed to load client history", error)
    return res.status(500).json({ error: "Could not load client history" })
  }
})
router.post("/bookings/:id/start", (req, res) => startStylistBookingController(req, res, { publishEvent: publishBookingEvent }))
router.post("/bookings/:id/complete", (req, res) =>
  completeStylistBookingController(req, res, { publishEvent: publishBookingEvent })
)

export default router
