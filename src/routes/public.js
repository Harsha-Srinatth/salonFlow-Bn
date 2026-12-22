import express from "express"
import { ensureBusinessSchema, getPublicBusinessInfo } from "../business/service.js"
import { getLegalDocument } from "../legal/service.js"
import { listPublicRewardCards } from "../loyalty/service.js"
import { parseSelectableGender } from "../lib/gender.js"
import { publicInfoRateLimit } from "../middleware/rate-limiters.js"

/** Unauthenticated, read-only endpoints for the public landing page. Nothing here is private. */
const router = express.Router()

router.get("/rewards", publicInfoRateLimit, async (req, res, next) => {
  const gender = parseSelectableGender(req.query.gender)
  if (!gender) return res.status(400).json({ error: "Choose a reward audience" })
  try {
    const cards = await listPublicRewardCards(gender)
    res.set("Cache-Control", "public, max-age=60")
    return res.json({ cards })
  } catch (error) {
    return next(error)
  }
})

// Express 4 does not catch rejected promises from async handlers: an uncaught
// throw left the request hanging until the client timed out. Errors go to next().
router.get("/business", publicInfoRateLimit, async (_req, res, next) => {
  try {
    await ensureBusinessSchema()
    const info = await getPublicBusinessInfo()
    // Shared caches may hold it briefly; an admin edit shows up on the site within about a minute.
    res.set("Cache-Control", "public, max-age=60, stale-while-revalidate=300")
    return res.json({ profile: info.profile, hours: info.hours, cancellationPolicy: info.cancellationPolicy })
  } catch (error) {
    return next(error)
  }
})

// The salon's Privacy Policy and Terms & Conditions (/privacy, /terms on the website).
router.get("/legal/:slug", publicInfoRateLimit, async (req, res, next) => {
  try {
    const document = await getLegalDocument(`${req.params.slug ?? ""}`)
    res.set("Cache-Control", "public, max-age=300, stale-while-revalidate=3600")
    return res.json({ document })
  } catch (error) {
    if (error?.code === "NOT_FOUND") return res.status(404).json({ error: "Not found" })
    return next(error)
  }
})

export default router
