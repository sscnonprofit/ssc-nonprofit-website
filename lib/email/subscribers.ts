import "server-only"

import { createHmac, timingSafeEqual } from "node:crypto"
import { and, count, desc, eq, inArray, isNull, max, sql } from "drizzle-orm"

import { readStore } from "@/lib/calendars/service"
import { db } from "@/lib/db"
import { calendarSubscriptions, contactMessages, emailLog } from "@/lib/db/schema"

import { siteUrl } from "./config"

/**
 * Everyone who has signed up for email from the public site, gathered from
 * the two places signups land:
 *  - calendar_subscriptions: the double-opt-in calendar digest
 *  - contact_messages (kind "newsletter"): the footer newsletter form
 *
 * Newsletter unsubscribes reuse contact_messages by flipping the rows' kind to
 * "newsletter-unsubscribed", so no schema migration is needed. A later
 * signup inserts a fresh "newsletter" row, which makes that address active again.
 */

export const NEWSLETTER_KIND = "newsletter"
export const NEWSLETTER_UNSUBSCRIBED_KIND = "newsletter-unsubscribed"

export type SubscriberStatus = "active" | "pending" | "unsubscribed"

export type SubscriberRow = {
  key: string
  email: string
  name: string
  source: "calendar" | "newsletter"
  calendarId: string | null
  /** "Newsletter" for footer signups, otherwise the calendar's name. */
  list: string
  status: SubscriberStatus
  subscribedAt: string
  lastSentAt: string | null
}

export type AudienceOption = { id: string; label: string; count: number }

export async function listSubscribers(): Promise<SubscriberRow[]> {
  const [calendarRows, newsletterRows, calendarNames] = await Promise.all([
    db.select().from(calendarSubscriptions).orderBy(desc(calendarSubscriptions.createdAt)),
    db
      .select({ id: contactMessages.id, email: contactMessages.email, name: contactMessages.name, kind: contactMessages.kind, createdAt: contactMessages.createdAt })
      .from(contactMessages)
      .where(inArray(contactMessages.kind, [NEWSLETTER_KIND, NEWSLETTER_UNSUBSCRIBED_KIND]))
      .orderBy(desc(contactMessages.createdAt)),
    readStore()
      .then((store) => new Map(store.document.calendars.map((calendar) => [calendar.id, calendar.name])))
      .catch(() => new Map<string, string>()),
  ])

  const rows: SubscriberRow[] = calendarRows.map((row) => ({
    key: `calendar-${row.id}`,
    email: row.email.toLowerCase(),
    name: row.name,
    source: "calendar",
    calendarId: row.calendarId,
    list: calendarNames.get(row.calendarId) ?? "Removed calendar",
    status: row.unsubscribedAt ? "unsubscribed" : row.confirmedAt ? "active" : "pending",
    subscribedAt: row.createdAt.toISOString(),
    lastSentAt: row.lastSentAt?.toISOString() ?? null,
  }))

  // One row per newsletter address; the newest signup decides its status.
  const seen = new Map<string, SubscriberRow>()
  for (const row of newsletterRows) {
    const email = row.email.trim().toLowerCase()
    const existing = seen.get(email)
    if (existing) {
      existing.subscribedAt = row.createdAt.toISOString() // keep the earliest signup date
      if (!existing.name && row.name) existing.name = row.name
      continue
    }
    seen.set(email, {
      key: `newsletter-${row.id}`,
      email,
      name: row.name,
      source: "newsletter",
      calendarId: null,
      list: "Newsletter",
      status: row.kind === NEWSLETTER_KIND ? "active" : "unsubscribed",
      subscribedAt: row.createdAt.toISOString(),
      lastSentAt: null,
    })
  }

  return [...rows, ...seen.values()].sort((a, b) => b.subscribedAt.localeCompare(a.subscribedAt))
}

/** Audience ids: "all", "newsletter", "calendars", or "calendar:<id>". */
export function resolveAudience(rows: SubscriberRow[], audience: string): string[] {
  const active = rows.filter((row) => row.status === "active")
  const picked =
    audience === "all"
      ? active
      : audience === "newsletter"
        ? active.filter((row) => row.source === "newsletter")
        : audience === "calendars"
          ? active.filter((row) => row.source === "calendar")
          : audience.startsWith("calendar:")
            ? active.filter((row) => row.source === "calendar" && row.calendarId === audience.slice("calendar:".length))
            : []
  return Array.from(new Set(picked.map((row) => row.email)))
}

export function audienceOptions(rows: SubscriberRow[]): AudienceOption[] {
  const options: AudienceOption[] = [
    { id: "all", label: "Everyone subscribed", count: resolveAudience(rows, "all").length },
    { id: "newsletter", label: "Newsletter signups", count: resolveAudience(rows, "newsletter").length },
    { id: "calendars", label: "All calendar subscribers", count: resolveAudience(rows, "calendars").length },
  ]
  const calendars = new Map<string, string>()
  for (const row of rows) if (row.source === "calendar" && row.calendarId) calendars.set(row.calendarId, row.list)
  for (const [id, name] of calendars) {
    options.push({ id: `calendar:${id}`, label: `Calendar: ${name}`, count: resolveAudience(rows, `calendar:${id}`).length })
  }
  return options
}

/* ------------------------------ Unsubscribe links ------------------------------ */

function signingSecret() {
  const secret = process.env.BETTER_AUTH_SECRET
  if (!secret) throw new Error("BETTER_AUTH_SECRET is required to sign unsubscribe links.")
  return secret
}

function signature(email: string) {
  return createHmac("sha256", signingSecret()).update(`unsubscribe-all:${email.trim().toLowerCase()}`).digest("hex")
}

export function verifyUnsubscribeSignature(email: string, sig: string) {
  const expected = Buffer.from(signature(email), "hex")
  const given = Buffer.from(sig, "hex")
  return given.length === expected.length && timingSafeEqual(given, expected)
}

/** A link that removes an address from every SSC list, signed so it can't be forged for other addresses. */
export function unsubscribeAllUrl(email: string) {
  const normalized = email.trim().toLowerCase()
  const params = new URLSearchParams({ email: normalized, sig: signature(normalized) })
  return `${siteUrl()}/api/email/unsubscribe-all?${params}`
}

/** Removes an address from the newsletter and every calendar digest. Returns true if anything changed. */
export async function unsubscribeEverywhere(email: string) {
  const normalized = email.trim().toLowerCase()
  if (!normalized) return false
  const [calendars, newsletters] = await Promise.all([
    db
      .update(calendarSubscriptions)
      .set({ unsubscribedAt: new Date() })
      .where(and(sql`lower(${calendarSubscriptions.email}) = ${normalized}`, isNull(calendarSubscriptions.unsubscribedAt)))
      .returning({ id: calendarSubscriptions.id }),
    db
      .update(contactMessages)
      .set({ kind: NEWSLETTER_UNSUBSCRIBED_KIND })
      .where(and(sql`lower(trim(${contactMessages.email})) = ${normalized}`, eq(contactMessages.kind, NEWSLETTER_KIND)))
      .returning({ id: contactMessages.id }),
  ])
  return calendars.length + newsletters.length > 0
}

/* ------------------------------ Send history ------------------------------ */

export const ANNOUNCEMENT_KIND = "announcement"
export const ANNOUNCEMENT_TEST_KIND = "announcement-test"

export type AnnouncementHistory = { subject: string; sent: number; failed: number; lastSentAt: string }

export async function recentAnnouncements(limit = 8): Promise<AnnouncementHistory[]> {
  const rows = await db
    .select({
      subject: emailLog.subject,
      sent: count(sql`case when ${emailLog.status} = 'sent' then 1 end`),
      failed: count(sql`case when ${emailLog.status} <> 'sent' then 1 end`),
      lastSentAt: max(emailLog.createdAt),
    })
    .from(emailLog)
    .where(eq(emailLog.kind, ANNOUNCEMENT_KIND))
    .groupBy(emailLog.subject)
    .orderBy(desc(max(emailLog.createdAt)))
    .limit(limit)
  return rows.map((row) => ({
    subject: row.subject,
    sent: Number(row.sent),
    failed: Number(row.failed),
    lastSentAt: row.lastSentAt ? new Date(row.lastSentAt).toISOString() : "",
  }))
}
