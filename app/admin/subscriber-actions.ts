"use server"

import { revalidatePath } from "next/cache"

import { facilityToday } from "@/lib/calendars/model"
import { requirePermission } from "@/lib/cms/auth-helpers"
import { checkContent, isEmail, normalizeEmailList, resolveRecipients } from "@/lib/email/announcement"
import {
  campaignReport,
  deleteCampaign,
  deliverCampaign,
  duplicateCampaign,
  markTestSent,
  parseCampaignInput,
  renderFor,
  saveCampaign,
  scheduleCampaign,
} from "@/lib/email/campaigns"
import { isEmailConfigured } from "@/lib/email/config"
import { sendEmailBatch } from "@/lib/email/send"
import { listSubscribers, unsubscribeEverywhere } from "@/lib/email/subscribers"

type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string }

const MAX_TEST_RECIPIENTS = 5
const PATH = "/admin/subscribers"

function fail(error: unknown, fallback: string): { ok: false; error: string } {
  return { ok: false, error: error instanceof Error ? error.message : fallback }
}

function assertSendable(content: ReturnType<typeof parseCampaignInput>["content"]) {
  const error = checkContent(content).find((issue) => issue.level === "error")
  if (error) throw new Error(error.message)
}

function assertConfigured() {
  if (!isEmailConfigured()) throw new Error("Email isn't configured yet (RESEND_API_KEY is missing).")
}

/** Saves the composer as a draft (or updates a scheduled email). */
export async function saveCampaignAction(id: string | null, content: unknown, audience: unknown): Promise<Result<{ id: string }>> {
  try {
    const user = await requirePermission("manage_subscribers")
    const input = parseCampaignInput(content, audience)
    const savedId = await saveCampaign({ id, ...input }, user)
    revalidatePath(PATH)
    return { ok: true, id: savedId }
  } catch (error) {
    return fail(error, "Couldn't save the draft.")
  }
}

export async function deleteCampaignAction(id: string): Promise<Result> {
  try {
    const user = await requirePermission("manage_subscribers")
    await deleteCampaign(String(id), user.id)
    revalidatePath(PATH)
    return { ok: true }
  } catch (error) {
    return fail(error, "Couldn't delete that email.")
  }
}

export async function duplicateCampaignAction(id: string): Promise<Result<{ id: string }>> {
  try {
    const user = await requirePermission("manage_subscribers")
    const newId = await duplicateCampaign(String(id), user)
    revalidatePath(PATH)
    return { ok: true, id: newId }
  } catch (error) {
    return fail(error, "Couldn't duplicate that email.")
  }
}

/** Saves, then schedules for the morning send on `date` (YYYY-MM-DD, after today). */
export async function scheduleCampaignAction(id: string | null, content: unknown, audience: unknown, date: string): Promise<Result<{ id: string }>> {
  try {
    const user = await requirePermission("manage_subscribers")
    assertConfigured()
    const input = parseCampaignInput(content, audience)
    assertSendable(input.content)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date <= facilityToday()) throw new Error("Pick a date after today.")
    if (!resolveRecipients(await listSubscribers(), input.audience).length) throw new Error("There are no active subscribers in this audience.")
    const savedId = await saveCampaign({ id, ...input }, user)
    await scheduleCampaign(savedId, date, user.id)
    revalidatePath(PATH)
    return { ok: true, id: savedId }
  } catch (error) {
    return fail(error, "Couldn't schedule the email.")
  }
}

export async function unscheduleCampaignAction(id: string): Promise<Result> {
  try {
    const user = await requirePermission("manage_subscribers")
    await scheduleCampaign(String(id), null, user.id)
    revalidatePath(PATH)
    return { ok: true }
  } catch (error) {
    return fail(error, "Couldn't cancel the schedule.")
  }
}

/**
 * Saves and sends now. `expectedCount` must match the server's count so
 * nobody sends to a list that changed after the confirmation dialog.
 */
export async function sendCampaignAction(
  id: string | null,
  content: unknown,
  audience: unknown,
  expectedCount: number,
): Promise<Result<{ id: string; sent: number; failed: number; failedEmails: string[] }>> {
  let savedId = id
  try {
    const user = await requirePermission("manage_subscribers")
    assertConfigured()
    const input = parseCampaignInput(content, audience)
    assertSendable(input.content)
    savedId = await saveCampaign({ id, ...input }, user)
    const result = await deliverCampaign(savedId, user, { type: "initial", expectedCount: Number(expectedCount) })
    revalidatePath(PATH)
    return { ok: true, id: savedId, ...result }
  } catch (error) {
    revalidatePath(PATH)
    return fail(error, "Couldn't send the email.")
  }
}

/** Re-sends to failed addresses, or finishes an interrupted send. */
export async function retryCampaignAction(id: string, mode: "retry-failed" | "resume"): Promise<Result<{ sent: number; failed: number }>> {
  try {
    const user = await requirePermission("manage_subscribers")
    assertConfigured()
    const result = await deliverCampaign(String(id), user, { type: mode === "resume" ? "resume" : "retry-failed" })
    revalidatePath(PATH)
    return { ok: true, sent: result.sent, failed: result.failed }
  } catch (error) {
    revalidatePath(PATH)
    return fail(error, "Couldn't retry the send.")
  }
}

export async function campaignReportAction(id: string): Promise<Result<{ rows: Awaited<ReturnType<typeof campaignReport>> }>> {
  try {
    await requirePermission("manage_subscribers")
    return { ok: true, rows: await campaignReport(String(id)) }
  } catch (error) {
    return fail(error, "Couldn't load the delivery report.")
  }
}

/**
 * Renders exactly what one recipient will get. `sampleEmail` previews the
 * personalization for a real subscriber; otherwise the signed-in admin.
 */
export async function previewAnnouncementAction(content: unknown, sampleEmail?: string): Promise<Result<{ html: string; subject: string; text: string; recipient: string }>> {
  try {
    const admin = await requirePermission("manage_subscribers")
    const { content: parsed } = parseCampaignInput(content, {})
    const sample = sampleEmail ? (await listSubscribers()).find((row) => row.email === sampleEmail.trim().toLowerCase()) : undefined
    const recipient = sample ? { email: sample.email, name: sample.name } : { email: admin.email, name: admin.name }
    const message = renderFor({ ...parsed, subject: parsed.subject || "(No subject yet)", message: parsed.message || "*Your message will appear here.*" }, recipient)
    return { ok: true, html: message.html, subject: message.subject, text: message.text ?? "", recipient: recipient.email }
  } catch (error) {
    return fail(error, "Couldn't build the preview.")
  }
}

/** Sends a "[Test]" copy to staff addresses only. Defaults to the signed-in admin. */
export async function sendTestAnnouncementAction(id: string | null, content: unknown, recipients: string): Promise<Result<{ sentTo: string[] }>> {
  try {
    const admin = await requirePermission("manage_subscribers")
    assertConfigured()
    const { content: parsed } = parseCampaignInput(content, {})
    assertSendable(parsed)
    const list = normalizeEmailList(recipients.trim() ? recipients : admin.email)
    if (!list.length) throw new Error("Add at least one test address.")
    if (list.length > MAX_TEST_RECIPIENTS) throw new Error(`Send a test to ${MAX_TEST_RECIPIENTS} addresses or fewer.`)
    const invalid = list.find((email) => !isEmail(email))
    if (invalid) throw new Error(`"${invalid}" isn't a valid email address.`)

    const subscribers = await listSubscribers()
    const messages = list.map((email) => {
      const known = subscribers.find((row) => row.email === email)
      const name = known?.name || (email === admin.email.toLowerCase() ? admin.name : "")
      return renderFor(parsed, { email, name }, "[Test] ")
    })
    const result = await sendEmailBatch({ kind: "announcement-test", messages })
    if (result.failed.length) throw new Error(`The test didn't send: ${result.failed[0].error}`)
    if (id) await markTestSent(String(id), admin.id)
    return { ok: true, sentTo: list }
  } catch (error) {
    return fail(error, "Couldn't send the test email.")
  }
}

/** Lets an admin remove an address from every list (e.g. after a phone request). */
export async function unsubscribeSubscriberAction(email: string): Promise<Result> {
  try {
    await requirePermission("manage_subscribers")
    const changed = await unsubscribeEverywhere(String(email ?? ""))
    if (!changed) throw new Error("That address is already unsubscribed.")
    revalidatePath(PATH)
    return { ok: true }
  } catch (error) {
    return fail(error, "Couldn't unsubscribe that address.")
  }
}
