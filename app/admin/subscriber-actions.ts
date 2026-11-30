"use server"

import { revalidatePath } from "next/cache"

import { requireAdmin } from "@/lib/cms/auth-helpers"
import { isEmailConfigured } from "@/lib/email/config"
import { sendEmailBatch } from "@/lib/email/send"
import {
  ANNOUNCEMENT_KIND,
  ANNOUNCEMENT_TEST_KIND,
  listSubscribers,
  resolveAudience,
  unsubscribeAllUrl,
  unsubscribeEverywhere,
} from "@/lib/email/subscribers"
import { announcementEmail } from "@/lib/email/templates"

export type AnnouncementInput = {
  subject: string
  heading: string
  message: string
  buttonLabel: string
  buttonUrl: string
}

type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string }

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const MAX_TEST_RECIPIENTS = 5

function fail(error: unknown, fallback: string): { ok: false; error: string } {
  return { ok: false, error: error instanceof Error ? error.message : fallback }
}

/** Validates the composer fields and returns a render function for one recipient. */
function prepare(input: AnnouncementInput) {
  const subject = String(input.subject ?? "").trim().slice(0, 200)
  const heading = String(input.heading ?? "").trim().slice(0, 200)
  const message = String(input.message ?? "").trim().slice(0, 20_000)
  const buttonLabel = String(input.buttonLabel ?? "").trim().slice(0, 80)
  const buttonUrlRaw = String(input.buttonUrl ?? "").trim()
  if (!subject) throw new Error("Add a subject line.")
  if (!message) throw new Error("Write a message before sending.")

  let cta: { label: string; url: string } | undefined
  if (buttonLabel || buttonUrlRaw) {
    if (!buttonLabel || !buttonUrlRaw) throw new Error("A button needs both a label and a link, or leave both empty.")
    let url: URL
    try {
      url = new URL(buttonUrlRaw)
    } catch {
      throw new Error("The button link must be a full web address, starting with https://")
    }
    if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error("The button link must start with https://")
    cta = { label: buttonLabel, url: url.toString() }
  }

  return (email: string, isTest = false) => {
    const unsubscribeUrl = unsubscribeAllUrl(email)
    const mail = announcementEmail({ subject: isTest ? `[Test] ${subject}` : subject, heading, message, cta, unsubscribeUrl })
    return {
      to: email,
      ...mail,
      headers: { "List-Unsubscribe": `<${unsubscribeUrl}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
    }
  }
}

/** Renders the email HTML so the admin can preview exactly what subscribers will see. */
export async function previewAnnouncementAction(input: AnnouncementInput): Promise<Result<{ html: string; subject: string }>> {
  try {
    const admin = await requireAdmin()
    const message = prepare(input)(admin.email)
    return { ok: true, html: message.html, subject: message.subject }
  } catch (error) {
    return fail(error, "Couldn't build the preview.")
  }
}

/** Sends a "[Test]" copy to staff addresses only. Defaults to the signed-in admin. */
export async function sendTestAnnouncementAction(input: AnnouncementInput, recipients: string): Promise<Result<{ sentTo: string[] }>> {
  try {
    const admin = await requireAdmin()
    if (!isEmailConfigured()) throw new Error("Email isn't configured yet (RESEND_API_KEY is missing).")
    const render = prepare(input)
    const list = Array.from(
      new Set(
        (recipients.trim() ? recipients : admin.email)
          .split(/[,;\s]+/)
          .map((value) => value.trim().toLowerCase())
          .filter(Boolean),
      ),
    )
    if (!list.length) throw new Error("Add at least one test address.")
    if (list.length > MAX_TEST_RECIPIENTS) throw new Error(`Send a test to ${MAX_TEST_RECIPIENTS} addresses or fewer.`)
    const invalid = list.find((email) => !EMAIL_PATTERN.test(email))
    if (invalid) throw new Error(`"${invalid}" isn't a valid email address.`)

    const result = await sendEmailBatch({ kind: ANNOUNCEMENT_TEST_KIND, messages: list.map((email) => render(email, true)) })
    if (result.failed.length) throw new Error(`The test didn't send: ${result.failed[0].error}`)
    return { ok: true, sentTo: list }
  } catch (error) {
    return fail(error, "Couldn't send the test email.")
  }
}

/**
 * Sends the announcement to every active subscriber in the chosen audience.
 * `expectedCount` must match the server's count, so nobody sends to a list
 * that changed after the confirmation dialog was shown. `sendId` makes a
 * retried request idempotent at Resend.
 */
export async function sendAnnouncementAction(
  input: AnnouncementInput,
  audience: string,
  expectedCount: number,
  sendId: string,
): Promise<Result<{ sent: number; failed: number; failedEmails: string[] }>> {
  try {
    await requireAdmin()
    if (!isEmailConfigured()) throw new Error("Email isn't configured yet (RESEND_API_KEY is missing).")
    const render = prepare(input)
    const recipients = resolveAudience(await listSubscribers(), String(audience))
    if (!recipients.length) throw new Error("There are no active subscribers in this audience.")
    if (recipients.length !== expectedCount) {
      throw new Error(`The subscriber list changed (now ${recipients.length} recipients). Review the count and confirm again.`)
    }
    const safeId = String(sendId ?? "").replace(/[^a-zA-Z0-9-]/g, "").slice(0, 64)

    const result = await sendEmailBatch({
      kind: ANNOUNCEMENT_KIND,
      messages: recipients.map((email) => render(email)),
      idempotencyPrefix: safeId ? `announcement-${safeId}` : undefined,
    })
    revalidatePath("/admin/subscribers")
    return { ok: true, sent: result.sent, failed: result.failed.length, failedEmails: result.failed.map((item) => item.email).slice(0, 20) }
  } catch (error) {
    return fail(error, "Couldn't send the announcement.")
  }
}

/** Lets an admin remove an address from every list (e.g. after a phone request). */
export async function unsubscribeSubscriberAction(email: string): Promise<Result> {
  try {
    await requireAdmin()
    const changed = await unsubscribeEverywhere(String(email ?? ""))
    if (!changed) throw new Error("That address is already unsubscribed.")
    revalidatePath("/admin/subscribers")
    return { ok: true }
  } catch (error) {
    return fail(error, "Couldn't unsubscribe that address.")
  }
}
