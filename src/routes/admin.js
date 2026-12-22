import { disconnectUserSockets } from "../realtime/socket-gateway.js"
import express from "express"
import { v4 as uuid } from "uuid"
import {
  createStaffLeaveController,
  createAdminServiceController,
  downloadBookingInvoiceController,
  getPayrollPolicyController,
  getAdminRevenueReportController,
  listAdminServicesController,
  listMonthlyDeductionsController,
  listQueueController,
  upsertStaffShiftController,
  updatePayrollPolicyController,
  updateAdminServiceController,
  updateAdminServiceDiscountsController,
  uploadAdminServiceImageController,
} from "../bookings/controller.js"
import { ensureBookingsSchema } from "../bookings/schema-init.js"
import { getLiveRevenue } from "../revenue/live.js"
import { pool } from "../lib/db-pool.js"
import { invalidateStylistRoster } from "../lib/catalog-cache.js"
import { GENDER_UNSPECIFIED, normalizeCustomerGender, parseSelectableGender } from "../lib/gender.js"
import { isValidFullName, rejectMalformedId } from "../lib/validation.js"
import { requireAppRole, requireFirebaseAuth } from "../middleware/auth.js"
import { ensureOfferSchema, createComboOffer, createMembershipDiscount, createServiceDiscount, deleteOfferByType, getOfferCenterData, listOfferCalendarEvents, previewOffers, updateOfferByType, upsertGlobalDiscount } from "../offers/service.js"
import { ensureMembershipSchema, getAdminMembershipCenter, upsertMembershipPlan } from "../membership/service.js"
import { listMembershipPurchases, reconcileMembershipPurchase } from "../membership/purchases.js"
import { ensureFeedbackSchema, getFeedbackSummary, listAdminFeedback, updateFeedbackStatus } from "../feedback/service.js"
import { getAdminCustomer, listAdminCustomers } from "../customers/service.js"
import { getInboxThread, listInbox, markSalonRead, openThreadForCustomer, searchCustomersForChat, sendAsSalon, sendSupportError, setThreadStatus } from "../support/service.js"
import {
  approveReferral,
  deleteAdminRewardCard,
  ensureLoyaltySchema,
  getAdminLoyaltyOverview,
  listAdminRewardCards,
  rejectReferral,
  saveAdminRewardCard,
  saveLoyaltySettings,
} from "../loyalty/service.js"
import { getOperationalQueueBoardController } from "../queue/controller.js"
import emailAdminRoutes from "./email-admin.js"
import { ensureQueueSchema } from "../queue/schema-init.js"
import { queueLiveRateLimit } from "../middleware/rate-limiters.js"
import { publishOfferEvent, publishServiceCatalogEvent } from "../realtime/socket-gateway.js"
import adminBookingRoutes from "./admin-bookings.js"
import { ensureBusinessSchema, getAdminBusinessProfile, updateBusinessProfile } from "../business/service.js"
import { listLegalDocuments, resetLegalDocument, saveLegalDocument } from "../legal/service.js"
import { ensureAgentSchema, getAgentUsageSummary } from "../agents/agent-log.js"
import { isLlmConfigured, AGENT_MODEL } from "../agents/llm.js"
import { AGENTS, SERVICE_CONTENT_AGENT } from "../agents/registry.js"
import { draftServiceContent, runConversationalAgent } from "../agents/runner.js"
import { assistantBurstRateLimit, assistantDailyRateLimit } from "../middleware/rate-limiters.js"

const router = express.Router()
router.param("id", rejectMalformedId)
const OFFER_SEGMENTS = ["FREE", "BASIC", "PREMIUM"]


const normalizeGender = parseSelectableGender

function normalizeStylistGenderType(value) {
  const normalized = `${value ?? ""}`.trim().toUpperCase()
  if (!normalized) return null
  if (["MEN", "WOMEN", "UNISEX"].includes(normalized)) return normalized
  return null
}

const STAFF_EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
// Staff onboard by confirming an SMS to this number, and the server matches it against
// Firebase's E.164 claim exactly, so anything that is not E.164 can never complete onboarding.
const STAFF_PHONE_PATTERN = /^\+[1-9]\d{7,14}$/

function normalizeStaffEmail(value) {
  return typeof value === "string" ? value.trim().toLowerCase() : ""
}

function normalizeAllowedServiceIds(value) {
  const list = Array.isArray(value) ? value : []
  const ids = list.map(item => `${item ?? ""}`.trim().toLowerCase()).filter(Boolean)
  const uuidLike = ids.filter(id => /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id))
  return Array.from(new Set(uuidLike))
}

function normalizeWorkingHours(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {}
  return value
}

async function upsertStaffCapabilities(client, { staffId, genderType, allowedServiceIds, workingHours, isActive, replaceAllowedServices = true }) {
  const safeAllowedServiceIds = Array.isArray(allowedServiceIds) ? allowedServiceIds : []
  await client.query(
    `
      INSERT INTO stylist_profiles (stylist_id, target_segment, working_hours_json, is_active, updated_at)
      VALUES ($1, $2, $3::jsonb, $4, NOW())
      ON CONFLICT (stylist_id) DO UPDATE
      SET target_segment = EXCLUDED.target_segment,
          working_hours_json = EXCLUDED.working_hours_json,
          is_active = EXCLUDED.is_active,
          updated_at = NOW()
    `,
    [staffId, genderType, JSON.stringify(workingHours ?? {}), Boolean(isActive)]
  )
  if (replaceAllowedServices) {
    await client.query("DELETE FROM stylist_service_map WHERE stylist_id = $1", [staffId])
    if (!safeAllowedServiceIds.length) return
    const { rows: serviceRows } = await client.query("SELECT id FROM service_catalog WHERE id = ANY($1::uuid[])", [safeAllowedServiceIds])
    const validIds = new Set(serviceRows.map(row => row.id))
    if (validIds.size !== safeAllowedServiceIds.length) {
      const error = new Error("One or more allowed services are invalid")
      error.code = "BAD_REQUEST"
      throw error
    }
    for (const serviceId of safeAllowedServiceIds) {
      await client.query(
        `
          INSERT INTO stylist_service_map (id, stylist_id, service_id)
          VALUES ($1, $2, $3)
          ON CONFLICT (stylist_id, service_id) DO NOTHING
        `,
        [uuid(), staffId, serviceId]
      )
    }
  }
}

router.use(requireFirebaseAuth, requireAppRole("ADMIN"))
router.use(async (_req, _res, next) => {
  try {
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
router.use("/bookings", adminBookingRoutes)
router.use("/email", emailAdminRoutes)
// Any successful staff write (create, edit, shifts, leaves, delete) can change who is bookable,
// so drop the cached stylist roster once the response has gone out.
router.use("/staff", (req, res, next) => {
  if (req.method !== "GET") {
    res.on("finish", () => {
      if (res.statusCode < 400) void invalidateStylistRoster()
    })
  }
  next()
})
router.get("/loyalty", async (_req, res) => {
  try {
    const overview = await getAdminLoyaltyOverview()
    return res.json(overview)
  } catch (error) {
    console.error("Failed to load admin loyalty overview", error)
    return res.status(500).json({ error: "Could not load loyalty overview" })
  }
})
router.patch("/loyalty/settings", async (req, res) => {
  try {
    const settings = await saveLoyaltySettings({
      referrerRewardPoints: req.body?.referrerRewardPoints,
      referredWelcomePoints: req.body?.referredWelcomePoints,
      firstBookingDiscountPercent: req.body?.firstBookingDiscountPercent,
      coolingHours: req.body?.coolingHours,
      autoApproveMaxRisk: req.body?.autoApproveMaxRisk,
      autoRejectMinRisk: req.body?.autoRejectMinRisk,
      velocityMaxReferrals: req.body?.velocityMaxReferrals,
      velocityWindowHours: req.body?.velocityWindowHours,
      updatedBy: req.appUser.id,
    })
    return res.json({ settings })
  } catch (error) {
    if (error?.code === "BAD_REQUEST") return res.status(400).json({ error: error.message })
    console.error("Failed to save loyalty settings", error)
    return res.status(500).json({ error: "Internal server error" })
  }
})
router.post("/loyalty/referrals/:id/approve", async (req, res) => {
  try {
    const referral = await approveReferral({
      referralId: `${req.params.id ?? ""}`.trim(),
      actorUserId: req.appUser.id,
    })
    return res.json({ referral })
  } catch (error) {
    if (error?.code === "BAD_REQUEST") return res.status(400).json({ error: error.message })
    console.error("Failed to approve referral", error)
    return res.status(500).json({ error: "Internal server error" })
  }
})
router.post("/loyalty/referrals/:id/reject", async (req, res) => {
  try {
    const referral = await rejectReferral({
      referralId: `${req.params.id ?? ""}`.trim(),
      reason: req.body?.reason,
      actorUserId: req.appUser.id,
    })
    return res.json({ referral })
  } catch (error) {
    if (error?.code === "BAD_REQUEST") return res.status(400).json({ error: error.message })
    console.error("Failed to reject referral", error)
    return res.status(500).json({ error: "Internal server error" })
  }
})
router.get("/loyalty/cards", async (_req, res) => {
  try {
    const cards = await listAdminRewardCards()
    return res.json({ cards })
  } catch (error) {
    console.error("Failed to load reward cards", error)
    return res.status(500).json({ error: "Could not load reward cards" })
  }
})
router.post("/loyalty/cards", async (req, res) => {
  try {
    const card = await saveAdminRewardCard({
      serviceId: req.body?.serviceId,
      rank: req.body?.rank,
      probabilityPercent: req.body?.probabilityPercent,
      isActive: req.body?.isActive,
      actorUserId: req.appUser.id,
    })
    return res.status(201).json({ card })
  } catch (error) {
    if (error?.code === "BAD_REQUEST") return res.status(400).json({ error: error.message })
    console.error("Failed to create reward card", error)
    return res.status(500).json({ error: "Internal server error" })
  }
})
router.patch("/loyalty/cards/:id", async (req, res) => {
  try {
    const card = await saveAdminRewardCard({
      id: `${req.params.id ?? ""}`.trim(),
      serviceId: req.body?.serviceId,
      rank: req.body?.rank,
      probabilityPercent: req.body?.probabilityPercent,
      isActive: req.body?.isActive,
      actorUserId: req.appUser.id,
    })
    return res.json({ card })
  } catch (error) {
    if (error?.code === "BAD_REQUEST") return res.status(400).json({ error: error.message })
    console.error("Failed to update reward card", error)
    return res.status(500).json({ error: "Internal server error" })
  }
})
router.delete("/loyalty/cards/:id", async (req, res) => {
  try {
    const deleted = await deleteAdminRewardCard(`${req.params.id ?? ""}`.trim())
    if (!deleted) return res.status(404).json({ error: "Reward card not found" })
    return res.json({ deleted: true })
  } catch (error) {
    console.error("Failed to delete reward card", error)
    return res.status(500).json({ error: "Internal server error" })
  }
})
router.get("/feedback", async (req, res) => {
  try {
    const [feedback, summary] = await Promise.all([
      listAdminFeedback({
        status: req.query.status,
        type: req.query.type,
        rating: req.query.rating,
        replied: req.query.replied,
        stylistId: req.query.stylistId,
        tag: req.query.tag,
        q: req.query.q,
        sort: req.query.sort,
        limit: req.query.limit,
        offset: req.query.offset,
      }),
      getFeedbackSummary(),
    ])
    return res.json({ feedback, summary })
  } catch (error) {
    console.error("Failed to load admin feedback", error)
    return res.status(500).json({ error: "Could not load feedback" })
  }
})
/* Support inbox. `:conversationId` (not `:id`, which must pass the UUID param guard anyway) */
router.get("/support/conversations", async (req, res) => {
  try {
    return res.json(await listInbox({ filter: req.query.filter, q: req.query.q, limit: req.query.limit }))
  } catch (error) {
    return sendSupportError(res, error, "inbox")
  }
})
router.get("/support/customers", async (req, res) => {
  try {
    return res.json({ customers: await searchCustomersForChat(req.query.q) })
  } catch (error) {
    return sendSupportError(res, error, "customers")
  }
})
router.post("/support/conversations", async (req, res) => {
  try {
    return res.json(await openThreadForCustomer(req.body?.customerId))
  } catch (error) {
    return sendSupportError(res, error, "open")
  }
})
router.get("/support/conversations/:conversationId", async (req, res) => {
  try {
    return res.json(await getInboxThread(req.params.conversationId, { before: req.query.before, limit: req.query.limit }))
  } catch (error) {
    return sendSupportError(res, error, "thread")
  }
})
router.post("/support/conversations/:conversationId/messages", async (req, res) => {
  try {
    const result = await sendAsSalon({ staffUser: req.appUser, conversationId: req.params.conversationId, body: req.body?.body, clientMessageId: req.body?.clientMessageId })
    return res.status(result.duplicate ? 200 : 201).json(result)
  } catch (error) {
    return sendSupportError(res, error, "send")
  }
})
router.post("/support/conversations/:conversationId/read", async (req, res) => {
  try {
    return res.json(await markSalonRead({ conversationId: req.params.conversationId, upToSeq: req.body?.upToSeq }))
  } catch (error) {
    return sendSupportError(res, error, "read")
  }
})
router.patch("/support/conversations/:conversationId", async (req, res) => {
  try {
    return res.json(await setThreadStatus({ conversationId: req.params.conversationId, status: req.body?.status }))
  } catch (error) {
    return sendSupportError(res, error, "status")
  }
})

router.get("/customers", async (_req, res) => {
  try {
    return res.json(await listAdminCustomers())
  } catch (error) {
    console.error("Failed to load customers", error)
    return res.status(500).json({ error: "Could not load customers" })
  }
})
// Not `:id`: that param must be a UUID, and a customer key is base64url of their email/phone/name.
router.get("/customers/:customerKey", async (req, res) => {
  try {
    const key = `${req.params.customerKey ?? ""}`
    if (!/^[A-Za-z0-9_-]{1,400}$/.test(key)) return res.status(404).json({ error: "Customer not found" })
    const data = await getAdminCustomer(key)
    if (!data) return res.status(404).json({ error: "Customer not found" })
    return res.json(data)
  } catch (error) {
    console.error("Failed to load customer", error)
    return res.status(500).json({ error: "Could not load customer" })
  }
})
router.patch("/feedback/:id", async (req, res) => {
  try {
    const feedback = await updateFeedbackStatus({
      feedbackId: `${req.params.id ?? ""}`.trim(),
      status: req.body?.status,
      adminResponse: req.body?.adminResponse,
      internalNote: req.body?.internalNote,
      actorUserId: req.appUser.id,
    })
    return res.json({ feedback })
  } catch (error) {
    if (error?.code === "BAD_REQUEST") return res.status(400).json({ error: error.message })
    if (error?.code === "NOT_FOUND") return res.status(404).json({ error: error.message })
    console.error("Failed to update feedback status", error)
    return res.status(500).json({ error: "Internal server error" })
  }
})
router.get("/services", listAdminServicesController)
router.post("/services", (req, res) => createAdminServiceController(req, res, { publishServiceEvent: publishServiceCatalogEvent }))
// Static segment first: `/services/:id` would otherwise swallow `/services/discounts`.
router.patch("/services/discounts", (req, res) =>
  updateAdminServiceDiscountsController(req, res, { publishServiceEvent: publishServiceCatalogEvent })
)
router.patch("/services/:id", (req, res) => updateAdminServiceController(req, res, { publishServiceEvent: publishServiceCatalogEvent }))
router.post("/services/upload-image", uploadAdminServiceImageController)
router.get("/queue", listQueueController)
router.get("/queue/live", queueLiveRateLimit, getOperationalQueueBoardController)
router.get("/bookings/:id/invoice.pdf", downloadBookingInvoiceController)
router.get("/payroll/policy", getPayrollPolicyController)
router.patch("/payroll/policy", updatePayrollPolicyController)
router.get("/payroll/deductions", listMonthlyDeductionsController)
router.get("/reports/payments", getAdminRevenueReportController)
router.get("/reports/revenue-live", async (req, res, next) => {
  try {
    res.json(await getLiveRevenue({ days: req.query.days }))
  } catch (error) {
    next(error)
  }
})

router.get("/users/gender-pending", async (_req, res) => {
  const { rows } = await pool.query(
    `
      SELECT id, name, email, phone, role, gender, created_at, updated_at
      FROM users
      -- 'OTHER' is included on purpose: until signup started requiring an answer
      -- it was the pre-selected default, so those rows are "never asked" too.
      WHERE role = 'USER' AND (gender IS NULL OR gender IN ('OTHER', '${GENDER_UNSPECIFIED}'))
      ORDER BY updated_at DESC NULLS LAST, created_at DESC
      LIMIT 500
    `
  )
  const users = rows.map(row => ({
    id: row.id,
    name: row.name,
    email: row.email,
    phone: row.phone,
    role: row.role,
    gender: normalizeCustomerGender(row.gender),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }))
  return res.json({ users })
})

router.patch("/users/:id/gender", async (req, res) => {
  const userId = `${req.params.id ?? ""}`.trim()
  const gender = normalizeGender(req.body?.gender)
  if (!userId) return res.status(400).json({ error: "User id is required" })
  if (!gender) return res.status(400).json({ error: "Invalid gender" })
  const { rows } = await pool.query(
    `
      UPDATE users
      SET gender = $2, updated_at = NOW()
      WHERE id = $1 AND role = 'USER'
      RETURNING id, name, email, phone, role, gender, created_at, updated_at
    `,
    [userId, gender]
  )
  if (!rows.length) return res.status(404).json({ error: "User not found" })
  const row = rows[0]
  return res.json({
    user: {
      id: row.id,
      name: row.name,
      email: row.email,
      phone: row.phone,
      role: row.role,
      gender: row.gender,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    },
  })
})

router.get("/staff", async (_req, res) => {
  const { rows } = await pool.query(
    `
      SELECT
        u.id,
        u.name,
        u.email,
        u.role,
        u.phone,
        u.account_status,
        u.created_at,
        COALESCE(sp.target_segment, 'UNISEX') AS gender_type,
        COALESCE(sp.working_hours_json, '{}'::jsonb) AS working_hours_json,
        COALESCE(sp.is_active, TRUE) AS stylist_active,
        COALESCE(array_agg(m.service_id) FILTER (WHERE m.service_id IS NOT NULL), '{}') AS allowed_service_ids
      FROM users u
      LEFT JOIN stylist_profiles sp ON sp.stylist_id = u.id
      LEFT JOIN stylist_service_map m ON m.stylist_id = u.id
      WHERE role IN ('STAFF', 'RECEPTIONIST')
      GROUP BY u.id, u.name, u.email, u.role, u.phone, u.account_status, u.created_at, sp.target_segment, sp.working_hours_json, sp.is_active
      ORDER BY u.created_at DESC
      LIMIT 500
    `
  )
  const staff = rows.map(row => ({
    id: row.id,
    name: row.name,
    email: row.email,
    role: row.role,
    phone: row.phone,
    accountStatus: row.account_status,
    genderType: row.gender_type,
    allowedServiceIds: Array.isArray(row.allowed_service_ids) ? row.allowed_service_ids : [],
    workingHours: row.working_hours_json ?? {},
    isActive: Boolean(row.stylist_active),
    createdAt: row.created_at,
  }))
  res.json({ staff })
})

router.get("/staff/account", async (req, res) => {
  const email = normalizeStaffEmail(req.query.email)
  if (!STAFF_EMAIL_PATTERN.test(email) || email.length > 254) return res.status(400).json({ error: "Enter the account's full email address." })
  const { rows } = await pool.query(
    "SELECT id, name, email FROM users WHERE lower(btrim(email)) = $1 AND role = 'USER' AND account_status = 'ACTIVE' AND email_verified IS TRUE LIMIT 2",
    [email]
  )
  return res.json({ account: rows.length === 1 ? rows[0] : null })
})

router.post("/staff", async (req, res) => {
  const { accountId, role } = req.body ?? {}
  if (typeof accountId !== "string" || !["STAFF", "RECEPTIONIST"].includes(role)) {
    return res.status(400).json({ error: "Select a verified customer account and a team role." })
  }
  const client = await pool.connect()
  try {
    await client.query("BEGIN")
    const { rows } = await client.query(
      `UPDATE users SET role = $2, app_session_epoch = app_session_epoch + 1,
          staff_session_jti = NULL, updated_at = NOW()
        WHERE id::text = $1 AND role = 'USER' AND account_status = 'ACTIVE' AND email_verified IS TRUE
        RETURNING id, name, email, role`,
      [accountId, role]
    )
    if (!rows.length) {
      await client.query("ROLLBACK")
      return res.status(409).json({ error: "This account is no longer eligible. Search again." })
    }
    if (role === "STAFF") {
      await client.query(
        "INSERT INTO stylist_profiles (stylist_id) VALUES ($1) ON CONFLICT (stylist_id) DO NOTHING",
        [accountId]
      )
    }
    await client.query("COMMIT")
    disconnectUserSockets(accountId)
    return res.status(201).json({ user: rows[0] })
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined)
    throw error
  } finally {
    client.release()
  }
})

router.patch("/staff/:id", async (req, res) => {
  const { id } = req.params
  const { name, role } = req.body ?? {}
  const email = req.body?.email === undefined ? undefined : normalizeStaffEmail(req.body.email)
  const phone = typeof req.body?.phone === "string" ? req.body.phone.trim() : req.body?.phone
  const genderTypeProvided = req.body?.genderType !== undefined
  const genderType = normalizeStylistGenderType(req.body?.genderType)
  const allowedServicesProvided = req.body?.allowedServiceIds !== undefined
  const allowedServiceIds = normalizeAllowedServiceIds(req.body?.allowedServiceIds)
  const workingHoursProvided = req.body?.workingHours !== undefined
  const workingHours = normalizeWorkingHours(req.body?.workingHours)
  const stylistActiveProvided = req.body?.isActive !== undefined
  const stylistActive = Boolean(req.body?.isActive)
  if (role && !["STAFF", "RECEPTIONIST"].includes(role)) {
    return res.status(400).json({ error: "Invalid role" })
  }
  if (genderTypeProvided && !genderType) {
    return res.status(400).json({ error: "Invalid genderType. Use men, women, or unisex." })
  }
  if (name && !isValidFullName(name)) {
    return res.status(400).json({ error: "Please provide a valid full name." })
  }
  if (typeof email === "string" && !STAFF_EMAIL_PATTERN.test(email)) {
    return res.status(400).json({ error: "Enter a valid e-mail address." })
  }
  if (typeof phone === "string" && !STAFF_PHONE_PATTERN.test(phone)) {
    return res.status(400).json({ error: "Enter the phone number in international format, e.g. +919876543210." })
  }

  const patch = {
    name: typeof name === "string" ? name : null,
    email: typeof email === "string" ? email : null,
    phone: typeof phone === "string" ? phone : null,
    role: typeof role === "string" ? role : null,
  }
  const client = await pool.connect()
  let rows
  try {
    await client.query("BEGIN")
    const updated = await client.query(
      `
        UPDATE users
        SET
          name = COALESCE($2, name),
          email = COALESCE($3, email),
          phone = COALESCE($4, phone),
          role = COALESCE($5, role),
          -- Changing who this account is (e-mail, phone, role) ends any session that was
          -- opened under the old identity; they sign in again.
          staff_session_jti = CASE WHEN $3 IS NOT NULL OR $4 IS NOT NULL OR $5 IS NOT NULL THEN NULL ELSE staff_session_jti END,
          app_session_epoch = CASE WHEN $5 IS NOT NULL AND $5 <> role THEN app_session_epoch + 1 ELSE app_session_epoch END,
          -- An admin-typed address/number has not been proved by the account holder. Keeping the
          -- old "verified" flag would let this account (once back to USER) claim the bookings
          -- and marketing consent of whoever really owns the new address or number.
          email_verified = CASE WHEN $6::text IS NOT NULL AND lower(btrim(COALESCE(email, ''))) <> $6::text THEN FALSE ELSE email_verified END,
          phone_verified = CASE WHEN $4 IS NOT NULL AND phone IS DISTINCT FROM $4 THEN FALSE ELSE phone_verified END,
          updated_at = NOW()
        WHERE id = $1 AND role IN ('STAFF', 'RECEPTIONIST')
        RETURNING id, name, email, role, phone, account_status, created_at
      `,
      [id, patch.name, patch.email, patch.phone, patch.role, patch.email]
    )
    rows = updated.rows
    if (!rows.length) {
      await client.query("ROLLBACK")
      return res.status(404).json({ error: "Staff not found" })
    }
    const current = await client.query(
      `
        SELECT
          COALESCE(target_segment, 'UNISEX') AS gender_type,
          COALESCE(working_hours_json, '{}'::jsonb) AS working_hours_json,
          COALESCE(is_active, TRUE) AS is_active
        FROM stylist_profiles
        WHERE stylist_id = $1
      `,
      [id]
    )
    const profile = current.rows[0] ?? { gender_type: "UNISEX", working_hours_json: {}, is_active: true }
    await upsertStaffCapabilities(client, {
      staffId: id,
      genderType: genderTypeProvided ? genderType : profile.gender_type,
      allowedServiceIds,
      workingHours: workingHoursProvided ? workingHours : profile.working_hours_json,
      isActive: stylistActiveProvided ? stylistActive : profile.is_active,
      replaceAllowedServices: allowedServicesProvided,
    })
    await client.query("COMMIT")
    if (patch.role) disconnectUserSockets(id)
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined)
    // Invalid allowedServiceIds and a taken e-mail/phone are the caller's mistake, not a 500.
    if (error?.code === "BAD_REQUEST") return res.status(400).json({ error: error.message })
    if (error?.code === "23505") {
      if (error.constraint === "users_phone_unique") return res.status(409).json({ error: "Phone already exists" })
      if (error.constraint === "users_email_unique") return res.status(409).json({ error: "Email already exists" })
      return res.status(409).json({ error: "Staff already exists" })
    }
    throw error
  } finally {
    client.release()
  }
  const row = rows[0]
  const user = {
    id: row.id,
    name: row.name,
    email: row.email,
    role: row.role,
    phone: row.phone,
    accountStatus: row.account_status,
    createdAt: row.created_at,
  }
  return res.json({ user })
})
router.patch("/staff/:id/shifts", upsertStaffShiftController)
router.post("/staff/:id/leaves", createStaffLeaveController)

router.delete("/staff/:id", async (req, res) => {
  const result = await pool.query(
    `UPDATE users SET role = 'USER', staff_session_jti = NULL, app_session_epoch = app_session_epoch + 1, updated_at = NOW()
      WHERE id = $1 AND role IN ('STAFF', 'RECEPTIONIST')`,
    [req.params.id]
  )
  if (!result.rowCount) return res.status(404).json({ error: "Team member not found" })
  disconnectUserSockets(req.params.id)
  return res.json({ success: true })
})

router.get("/business-profile", async (_req, res) => {
  await ensureBusinessSchema()
  res.json(await getAdminBusinessProfile())
})

router.put("/business-profile", async (req, res) => {
  try {
    res.json(await updateBusinessProfile({ payload: req.body ?? {}, actorUserId: req.appUser.id }))
  } catch (error) {
    if (error?.code === "BAD_REQUEST") return res.status(400).json({ error: error.message })
    throw error
  }
})

// --- Legal pages (Privacy Policy, Terms & Conditions) -------------------------------------

function legalError(res, error) {
  if (error?.code === "BAD_REQUEST") return res.status(400).json({ error: error.message })
  if (error?.code === "NOT_FOUND") return res.status(404).json({ error: "Not found" })
  throw error
}

router.get("/legal", async (_req, res) => {
  res.json({ documents: await listLegalDocuments() })
})

router.put("/legal/:slug", async (req, res) => {
  try {
    res.json({ document: await saveLegalDocument({ slug: req.params.slug, payload: req.body ?? {}, actorUserId: req.appUser.id }) })
  } catch (error) {
    return legalError(res, error)
  }
})

// Restores the built-in text.
router.delete("/legal/:slug", async (req, res) => {
  try {
    res.json({ document: await resetLegalDocument({ slug: req.params.slug, actorUserId: req.appUser.id }) })
  } catch (error) {
    return legalError(res, error)
  }
})

// --- AI agents (admin) -------------------------------------------------------------------
router.get("/agents", async (_req, res) => {
  await ensureAgentSchema()
  res.json({
    llmConfigured: isLlmConfigured(),
    model: isLlmConfigured() ? AGENT_MODEL : null,
    agents: [...Object.values(AGENTS), SERVICE_CONTENT_AGENT].map(agent => ({
      id: agent.id,
      responsibility: agent.responsibility,
      scopes: agent.scopes,
      tools: agent.tools ?? [],
    })),
    usageLast7Days: await getAgentUsageSummary({ days: 7 }),
  })
})

router.post("/agents/insights", assistantBurstRateLimit, assistantDailyRateLimit, async (req, res) => {
  await ensureAgentSchema()
  res.set("Cache-Control", "no-store")
  res.json(await runConversationalAgent({ agentId: "admin-insights", appUser: req.appUser, conversation: req.body?.messages }))
})

router.post("/agents/service-content/:id", assistantBurstRateLimit, assistantDailyRateLimit, async (req, res) => {
  await ensureAgentSchema()
  const serviceId = `${req.params.id ?? ""}`.trim()
  res.set("Cache-Control", "no-store")
  res.json(await draftServiceContent({ serviceId, appUser: req.appUser, instructions: req.body?.instructions }))
})

router.get("/salons", async (_req, res) => {
  const { rows } = await pool.query(
    `
      SELECT id, name, address, pincode, latitude, longitude, owner_id
      FROM salons
      ORDER BY created_at DESC
      LIMIT 500
    `
  )
  const salons = rows.map(row => ({
    id: row.id,
    name: row.name,
    address: row.address,
    pincode: row.pincode,
    latitude: row.latitude,
    longitude: row.longitude,
    ownerId: row.owner_id,
  }))
  res.json({ salons })
})

router.post("/salons", async (req, res) => {
  const { name, address, pincode, latitude, longitude } = req.body ?? {}
  if (typeof name !== "string" || typeof address !== "string" || !name.trim() || !address.trim()) {
    return res.status(400).json({ error: "Name and address are required" })
  }
  if (name.length > 200 || address.length > 500 || `${pincode ?? ""}`.length > 16) {
    return res.status(400).json({ error: "Name, address or pincode is too long" })
  }
  const lat = Number(latitude ?? 0)
  const lng = Number(longitude ?? 0)
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
    return res.status(400).json({ error: "Invalid coordinates" })
  }
  const id = uuid()
  const { rows } = await pool.query(
    `
      INSERT INTO salons (id, name, address, pincode, latitude, longitude, owner_id)
      VALUES ($1, $2, $3, $4, $5, $6, $7)
      RETURNING id, name, address, pincode, latitude, longitude, owner_id
    `,
    [id, name.trim(), address.trim(), `${pincode ?? ""}`, lat, lng, req.appUser.id]
  )
  const row = rows[0]
  const salon = {
    id: row.id,
    name: row.name,
    address: row.address,
    pincode: row.pincode,
    latitude: row.latitude,
    longitude: row.longitude,
    ownerId: row.owner_id,
  }
  return res.status(201).json({ salon })
})

router.get("/offers/center", async (_req, res) => {
  const data = await getOfferCenterData()
  return res.json(data)
})

async function buildOfferRealtimePayload(action) {
  const [center, events] = await Promise.all([getOfferCenterData(), listOfferCalendarEvents()])
  const previews = {}
  for (const segment of OFFER_SEGMENTS) {
    previews[segment] = await previewOffers({ membershipSegment: segment })
  }
  return {
    action,
    center,
    events,
    previews,
    generatedAt: new Date().toISOString(),
  }
}

router.get("/offers/calendar", async (_req, res) => {
  const events = await listOfferCalendarEvents()
  return res.json({ events })
})

router.post("/offers/global", async (req, res) => {
  try {
    const result = await upsertGlobalDiscount({ payload: req.body ?? {}, actorUserId: req.appUser.id })
    publishOfferEvent("offers.updated.v1", await buildOfferRealtimePayload("GLOBAL_UPDATED"))
    return res.status(200).json(result)
  } catch (error) {
    if (error?.code === "BAD_REQUEST") return res.status(400).json({ error: error.message })
    console.error("Failed to update global discount", error)
    return res.status(500).json({ error: "Internal server error" })
  }
})

router.post("/offers/service", async (req, res) => {
  try {
    const center = await createServiceDiscount({ payload: req.body ?? {}, actorUserId: req.appUser.id })
    publishOfferEvent("offers.updated.v1", await buildOfferRealtimePayload("SERVICE_DISCOUNT_UPDATED"))
    return res.status(201).json({ center })
  } catch (error) {
    if (error?.code === "BAD_REQUEST") return res.status(400).json({ error: error.message })
    console.error("Failed to create service discount", error)
    return res.status(500).json({ error: "Internal server error" })
  }
})

router.post("/offers/membership", async (req, res) => {
  try {
    const center = await createMembershipDiscount({ payload: req.body ?? {}, actorUserId: req.appUser.id })
    publishOfferEvent("offers.updated.v1", await buildOfferRealtimePayload("MEMBERSHIP_DISCOUNT_UPDATED"))
    return res.status(201).json({ center })
  } catch (error) {
    if (error?.code === "BAD_REQUEST") return res.status(400).json({ error: error.message })
    console.error("Failed to create membership discount", error)
    return res.status(500).json({ error: "Internal server error" })
  }
})

router.post("/offers/combos", async (req, res) => {
  try {
    const center = await createComboOffer({ payload: req.body ?? {}, actorUserId: req.appUser.id })
    publishOfferEvent("offers.updated.v1", await buildOfferRealtimePayload("COMBO_UPDATED"))
    return res.status(201).json({ center })
  } catch (error) {
    if (error?.code === "BAD_REQUEST") return res.status(400).json({ error: error.message })
    console.error("Failed to create combo offer", error)
    return res.status(500).json({ error: "Internal server error" })
  }
})

router.get("/offers/preview", async (req, res) => {
  const membershipSegment = `${req.query.membershipSegment ?? "FREE"}`
  const preview = await previewOffers({ membershipSegment })
  return res.json(preview)
})

router.delete("/offers/:type/:id", async (req, res) => {
  try {
    const result = await deleteOfferByType({ type: req.params.type, id: req.params.id })
    publishOfferEvent("offers.updated.v1", await buildOfferRealtimePayload("OFFER_DELETED"))
    return res.json(result)
  } catch (error) {
    if (error?.code === "BAD_REQUEST") return res.status(400).json({ error: error.message })
    console.error("Failed to delete offer", error)
    return res.status(500).json({ error: "Internal server error" })
  }
})

router.patch("/offers/:type/:id", async (req, res) => {
  try {
    const result = await updateOfferByType({ type: req.params.type, id: req.params.id, payload: req.body ?? {}, actorUserId: req.appUser.id })
    publishOfferEvent("offers.updated.v1", await buildOfferRealtimePayload("OFFER_UPDATED"))
    return res.json(result)
  } catch (error) {
    if (error?.code === "BAD_REQUEST") return res.status(400).json({ error: error.message })
    console.error("Failed to update offer", error)
    return res.status(500).json({ error: "Internal server error" })
  }
})

router.get("/membership", async (_req, res) => {
  try {
    const center = await getAdminMembershipCenter()
    return res.json(center)
  } catch (error) {
    console.error("Failed to load membership center", error)
    return res.status(500).json({ error: "Could not load membership plans" })
  }
})

router.get("/membership/purchases", async (req, res) => {
  try {
    return res.json(await listMembershipPurchases({ status: req.query.status, search: req.query.search, limit: req.query.limit, offset: req.query.offset }))
  } catch (error) {
    console.error("Failed to list membership purchases", error)
    return res.status(500).json({ error: "Could not load membership payments" })
  }
})

router.post("/membership/purchases/:id/reconcile", async (req, res) => {
  if (!/^[0-9a-f-]{36}$/i.test(req.params.id)) return res.status(400).json({ error: "Invalid request" })
  try {
    return res.json(await reconcileMembershipPurchase(req.params.id))
  } catch (error) {
    if (error?.code === "NOT_FOUND") return res.status(404).json({ error: error.message })
    console.error("Failed to reconcile membership purchase", error?.code ?? error?.message)
    return res.status(502).json({ error: "Could not check with Razorpay right now" })
  }
})

router.put("/membership/plans/:segment", async (req, res) => {
  try {
    const plan = await upsertMembershipPlan({ segment: req.params.segment, payload: req.body ?? {} })
    return res.json({ plan })
  } catch (error) {
    if (error?.code === "BAD_REQUEST") return res.status(400).json({ error: error.message })
    console.error("Failed to save membership plan", error)
    return res.status(500).json({ error: "Could not save membership plan" })
  }
})

export default router
