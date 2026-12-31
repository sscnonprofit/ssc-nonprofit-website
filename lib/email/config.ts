export const EMAIL_TIME_ZONE = "America/Chicago"

/**
 * Resend only delivers to arbitrary recipients from a verified domain
 * (sscnonprofit.net is verified). The shared onboarding@resend.dev sender can
 * only reach the Resend account owner, so it must never be the default.
 * EMAIL_FROM overrides this, but must also use a verified domain.
 */
export function fromAddress() {
  return process.env.EMAIL_FROM || process.env.CONTACT_FROM_EMAIL || "Sheboygan Senior Community <noreply@sscnonprofit.net>"
}

export function replyToAddress() {
  return process.env.EMAIL_REPLY_TO || undefined
}

/** Inbox for staff alerts (new inquiries, applications, RSVPs). */
export function staffInbox() {
  return process.env.STAFF_NOTIFY_EMAIL || process.env.CONTACT_TO_EMAIL || ""
}

export function siteUrl() {
  const explicit = process.env.NEXT_PUBLIC_SITE_URL || process.env.BETTER_AUTH_URL
  if (explicit) return explicit.replace(/\/$/, "")
  if (process.env.VERCEL_PROJECT_PRODUCTION_URL) return `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
  if (process.env.VERCEL_URL) return `https://${process.env.VERCEL_URL}`
  if (process.env.V0_RUNTIME_URL) return process.env.V0_RUNTIME_URL.replace(/\/$/, "")
  return "http://localhost:3000"
}

/** Where the "Send me a test" copy of a calendar email goes. EMAIL_TEST_RECIPIENT overrides it. */
export function testRecipient() {
  return process.env.EMAIL_TEST_RECIPIENT || "ssc.nonprofitdev@gmail.com"
}

export function isEmailConfigured() {
  return Boolean(process.env.RESEND_API_KEY)
}
