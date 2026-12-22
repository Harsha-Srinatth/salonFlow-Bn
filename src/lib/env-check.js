import { emailConfig, validateEmailConfig } from "../email/config.js"
import { smsConfig, validateSmsConfig } from "../sms/config.js"

/**
 * Fail fast on a mis-configured production deploy.
 *
 * Without this, a missing STAFF_ACCESS_SECRET silently falls back to a value that is
 * written in the source code: anyone who has read the repo could mint a valid session
 * cookie for any user id. Better to refuse to start than to start insecure.
 * Outside production nothing is enforced, so local development stays zero-config.
 */
const PLACEHOLDERS = new Set(["staff-access-dev-secret", "changeme", "secret", "sahasra-development-queue-secret"])

export function assertProductionEnv(env = process.env) {
  if (env.NODE_ENV !== "production") return
  const problems = []
  const need = name => {
    const value = `${env[name] ?? ""}`.trim()
    if (!value) problems.push(`${name} is not set`)
    return value
  }
  need("DATABASE_URL")
  need("FRONTEND_ORIGIN")
  const accessSecret = need("STAFF_ACCESS_SECRET")
  if (accessSecret && (accessSecret.length < 32 || PLACEHOLDERS.has(accessSecret))) {
    problems.push("STAFF_ACCESS_SECRET must be a random value of at least 32 characters")
  }
  if (`${env.RAZORPAY_KEY_ID ?? ""}`.trim()) {
    if (!`${env.RAZORPAY_KEY_SECRET ?? ""}`.trim()) problems.push("RAZORPAY_KEY_SECRET is not set")
    if (!`${env.RAZORPAY_WEBHOOK_SECRET ?? ""}`.trim()) problems.push("RAZORPAY_WEBHOOK_SECRET is not set (webhooks cannot be verified)")
    if (`${env.RAZORPAY_KEY_ID}`.startsWith("rzp_test_")) {
      console.warn("env_check_warning", { message: "RAZORPAY_KEY_ID is a TEST key: no real money will move." })
    }
  }
  if (!`${env.QUEUE_TICKET_SECRET ?? env.JWT_SECRET ?? ""}`.trim()) {
    problems.push("QUEUE_TICKET_SECRET (or JWT_SECRET) is not set")
  }
  if (!`${env.ANTHROPIC_API_KEY ?? ""}`.trim()) {
    console.warn("env_check_warning", {
      message: "ANTHROPIC_API_KEY is unset: the support assistant runs in basic (rule-based) mode and admin AI tools are disabled.",
    })
  }
  if (!["CLOUDINARY_CLOUD_NAME", "CLOUDINARY_API_KEY", "CLOUDINARY_API_SECRET"].every(name => `${env[name] ?? ""}`.trim())) {
    console.warn("env_check_warning", {
      message: "Cloudinary is not fully configured: admins cannot upload service photos.",
    })
  }
  if (!`${env.TRUST_PROXY ?? ""}`.trim()) {
    console.warn("env_check_warning", {
      message: "TRUST_PROXY is unset: behind a load balancer every client will share one IP for rate limiting.",
    })
  }
  if (!`${env.REDIS_URL ?? ""}`.trim()) {
    console.warn("env_check_warning", {
      message: "REDIS_URL is unset: run a single instance only (socket events, cache invalidation, rate limits and sweep locks are per-process).",
    })
  }
  // Numeric tuning knobs: a typo (e.g. "10s") would otherwise silently fall back to a default
  // or, for PORT, bind somewhere unexpected.
  for (const name of [
    "PORT", "DB_POOL_MAX", "DB_CONNECTION_TIMEOUT_MS", "DB_IDLE_TIMEOUT_MS", "DB_STATEMENT_TIMEOUT_MS",
    "DB_IDLE_IN_TRANSACTION_TIMEOUT_MS", "DB_MAX_LIFETIME_SECONDS", "DB_SLOW_QUERY_MS",
    "HTTP_KEEP_ALIVE_TIMEOUT_MS", "HTTP_HEADERS_TIMEOUT_MS", "HTTP_REQUEST_TIMEOUT_MS", "SHUTDOWN_TIMEOUT_MS",
    "REDIS_CONNECT_TIMEOUT_MS", "REDIS_COMMAND_TIMEOUT_MS",
  ]) {
    const raw = `${env[name] ?? ""}`.trim()
    if (raw && !(Number.isFinite(Number(raw)) && Number(raw) >= 0)) problems.push(`${name} must be a non-negative number (got "${raw}")`)
  }
  if (`${env.DB_POOL_MAX ?? ""}`.trim() && Number(env.DB_POOL_MAX) < 1) problems.push("DB_POOL_MAX must be at least 1")
  // SMS is optional, but once SMS_ENABLED=true it must be complete: a half-set
  // configuration would accept bookings and silently never send their reminders.
  problems.push(...validateSmsConfig(smsConfig(env)))
  // Same for email: registration depends on it once EMAIL_VERIFICATION_ENABLED is on.
  problems.push(...validateEmailConfig(emailConfig(env)))
  if (problems.length) {
    console.error("env_check_failed", problems)
    throw new Error(`Refusing to start: ${problems.join("; ")}`)
  }
}
