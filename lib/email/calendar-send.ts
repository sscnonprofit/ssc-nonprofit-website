import "server-only"

import { randomUUID } from "node:crypto"
import { and, count, desc, eq, isNotNull, isNull, max } from "drizzle-orm"

import { createIcs } from "@/lib/calendars/ics"
import { monthKey, monthLabel, type CalendarEvent } from "@/lib/calendars/model"
import { publicDocument, readStore } from "@/lib/calendars/service"
import { db } from "@/lib/db"
import { calendarSubscriptions, emailLog } from "@/lib/db/schema"

import { siteUrl } from "./config"
import { groupEventsForEmail, manageUrl, unsubscribeUrl, type Subscription } from "./digest"
import { sendEmail } from "./send"
import { calendarReleaseEmail } from "./templates"

/**
 * "Email this calendar to its subscribers": an admin publishes a month (new or
 * imported) and sends it to everyone confirmed on that calendar. Each person gets
 * their own message (with their own unsubscribe link and .ics file) filtered to the
 * categories they chose. Only the *published* version is ever emailed, so the email
 * always matches what residents see on the site.
 */

/** One message per second or so keeps us under Resend's rate limit; this also bounds the request time. */
export const MAX_RELEASE_RECIPIENTS = 400
const SEND_GAP_MS = 550
/** Guards against a double click or two admins sending the same month at once. */
const DUPLICATE_WINDOW_MS = 2 * 60 * 1000
export const MAX_NOTE_LENGTH = 1500

export const releaseKind = (calendarId: string, month: string) => `calendar-release:${calendarId}:${month}`

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

export function cleanNote(value: unknown) {
  return String(value ?? "")
    .replace(/\r\n/g, "\n")
    .trim()
    .slice(0, MAX_NOTE_LENGTH)
}

async function loadRelease(calendarId: string, month: string) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new Error("Choose a valid month.")
  const store = await readStore()
  const doc = publicDocument(store.document)
  const calendar = doc.calendars.find((item) => item.id === calendarId)
  if (!calendar) throw new Error("Only public calendars can be emailed. Check this calendar's visibility in its settings.")
  if (doc.months[monthKey(calendarId, month)]?.status !== "published") {
    throw new Error(`Publish ${calendar.name} for ${monthLabel(month)} first. Subscribers only receive the published version.`)
  }
  const events = doc.events
    .filter((event) => event.title && !event.cancelled && event.calendarIds.includes(calendarId) && event.date.startsWith(month))
    .sort((a, b) => a.date.localeCompare(b.date) || (a.allDay ? "" : a.time).localeCompare(b.allDay ? "" : b.time))
  return { store, doc, calendar, events, month }
}

type Release = Awaited<ReturnType<typeof loadRelease>>

/** Confirmed, still-subscribed people on this calendar, one per email address. */
async function activeSubscribers(calendarId: string): Promise<Subscription[]> {
  const rows = await db
    .select()
    .from(calendarSubscriptions)
    .where(and(eq(calendarSubscriptions.calendarId, calendarId), isNotNull(calendarSubscriptions.confirmedAt), isNull(calendarSubscriptions.unsubscribedAt)))
    .orderBy(desc(calendarSubscriptions.createdAt))
  const seen = new Set<string>()
  return rows.filter((row) => {
    const email = row.email.trim().toLowerCase()
    if (!email || seen.has(email)) return false
    seen.add(email)
    return true
  })
}

function eventsFor(release: Release, subscription: Subscription | null): CalendarEvent[] {
  const categories = subscription && Array.isArray(subscription.categories) ? (subscription.categories as string[]) : []
  return categories.length ? release.events.filter((event) => categories.includes(event.category)) : release.events
}

function buildFor(release: Release, subscription: Subscription | null, note: string, subjectPrefix = "") {
  const matching = eventsFor(release, subscription)
  const { doc, calendar, store, month } = release
  const mail = calendarReleaseEmail({
    calendarName: calendar.name,
    monthLabel: monthLabel(month),
    groups: groupEventsForEmail(doc, matching),
    note,
    calendarUrl: `${siteUrl()}/calendars?calendar=${encodeURIComponent(calendar.id)}&month=${month}`,
    manageUrl: subscription ? manageUrl(subscription.token) : `${siteUrl()}/calendars`,
    unsubscribeUrl: subscription ? unsubscribeUrl(subscription.token) : `${siteUrl()}/calendars`,
    subjectPrefix,
  })
  const ics = createIcs({ ...doc, events: matching }, calendar, store.version, store.updatedAt)
  return { mail, ics, count: matching.length }
}

async function lastSend(calendarId: string, month: string) {
  const [row] = await db
    .select({ at: max(emailLog.createdAt), total: count() })
    .from(emailLog)
    .where(and(eq(emailLog.kind, releaseKind(calendarId, month)), eq(emailLog.status, "sent")))
  return row?.at ? { at: row.at.toISOString(), total: Number(row.total) } : null
}

export type ReleasePreview = {
  calendarName: string
  monthLabel: string
  eventCount: number
  /** Confirmed subscribers who would receive it. */
  recipients: number
  tooMany: boolean
  /** The most recent time this month was emailed, if ever. */
  lastSent: { at: string; total: number } | null
}

export async function previewRelease(calendarId: string, month: string): Promise<ReleasePreview> {
  const release = await loadRelease(calendarId, month)
  const [subscribers, previous] = await Promise.all([activeSubscribers(calendarId), lastSend(calendarId, month)])
  return {
    calendarName: release.calendar.name,
    monthLabel: monthLabel(month),
    eventCount: release.events.length,
    recipients: subscribers.length,
    tooMany: subscribers.length > MAX_RELEASE_RECIPIENTS,
    lastSent: previous,
  }
}

/** One real-looking copy to the admin's own address, marked [TEST]. */
export async function sendReleaseTest(input: { calendarId: string; month: string; note: string; to: string }) {
  const release = await loadRelease(input.calendarId, input.month)
  const built = buildFor(release, null, input.note, "[TEST] ")
  const result = await sendEmail({
    kind: "calendar-release-test",
    to: input.to,
    ...built.mail,
    attachments: built.count ? [{ filename: "ssc-activities.ics", content: built.ics, contentType: "text/calendar" }] : undefined,
  })
  if (!result.ok) throw new Error(result.error)
}

export type ReleaseResult = { sent: number; failed: number; skipped: number; failedEmails: string[] }

/**
 * Sends the published month to every active subscriber of the calendar.
 * `expectedCount` must match the live subscriber count so nobody sends to a list
 * that changed after the confirmation step.
 */
export async function sendRelease(input: { calendarId: string; month: string; note: string; expectedCount: number }): Promise<ReleaseResult> {
  const release = await loadRelease(input.calendarId, input.month)
  const subscribers = await activeSubscribers(input.calendarId)
  if (!subscribers.length) throw new Error("This calendar has no confirmed subscribers yet.")
  if (subscribers.length > MAX_RELEASE_RECIPIENTS) {
    throw new Error(`This calendar has ${subscribers.length} subscribers, more than the ${MAX_RELEASE_RECIPIENTS} that can be sent from here at once.`)
  }
  if (subscribers.length !== input.expectedCount) {
    throw new Error(`The subscriber list changed (now ${subscribers.length}). Review the count and confirm again.`)
  }
  const previous = await lastSend(input.calendarId, input.month)
  if (previous && Date.now() - Date.parse(previous.at) < DUPLICATE_WINDOW_MS) {
    throw new Error("This calendar was just sent. Wait a couple of minutes before sending it again.")
  }

  const runId = randomUUID()
  const result: ReleaseResult = { sent: 0, failed: 0, skipped: 0, failedEmails: [] }
  const deliveredIds: number[] = []
  let first = true
  for (const subscription of subscribers) {
    const built = buildFor(release, subscription, input.note)
    // Someone who only follows categories with nothing this month has nothing to receive.
    if (!built.count) {
      result.skipped += 1
      continue
    }
    if (!first) await wait(SEND_GAP_MS)
    first = false
    const outcome = await sendEmail({
      kind: releaseKind(input.calendarId, input.month),
      to: subscription.email,
      ...built.mail,
      idempotencyKey: `release-${runId}-${subscription.id}`,
      headers: {
        "List-Unsubscribe": `<${unsubscribeUrl(subscription.token)}>`,
        "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
      },
      attachments: [{ filename: "ssc-activities.ics", content: built.ics, contentType: "text/calendar" }],
    })
    if (outcome.ok) {
      result.sent += 1
      deliveredIds.push(subscription.id)
    } else {
      result.failed += 1
      if (result.failedEmails.length < 20) result.failedEmails.push(subscription.email)
    }
  }

  // They just received the calendar, so push their next 30-day digest out from today.
  if (deliveredIds.length) {
    const now = new Date()
    await Promise.all(deliveredIds.map((id) => db.update(calendarSubscriptions).set({ lastSentAt: now }).where(eq(calendarSubscriptions.id, id)))).catch(
      () => undefined,
    )
  }
  return result
}
