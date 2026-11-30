import "server-only"

import { randomUUID } from "node:crypto"
import { asc, eq } from "drizzle-orm"

import { facilityToday } from "@/lib/calendars/model"
import { db } from "@/lib/db"
import { emailLog, pages } from "@/lib/db/schema"

import {
  DEFAULT_AUDIENCE,
  checkContent,
  describeAudience,
  normalizeEmailList,
  personalizeContent,
  resolveRecipients,
  type AnnouncementContent,
  type AudienceSpec,
  type Recipient,
} from "./announcement"
import { sendEmailBatch, type BatchMessage } from "./send"
import { audienceOptions, listSubscribers, unsubscribeAllUrl } from "./subscribers"
import { announcementEmail } from "./templates"

/**
 * Announcement drafts, schedules and send history live in one JSON document
 * in the `pages` table under a reserved slug (the same approach as the café
 * menu), so the feature needs no schema migration. Per-recipient delivery
 * results are in email_log with kind `announcement:<campaign id>`.
 */
export const CAMPAIGN_SLUG = "email-campaigns"
const MAX_CAMPAIGNS = 200
/** A send still marked "sending" after this long was interrupted (e.g. a timeout). */
const STALE_SENDING_MS = 15 * 60 * 1000

export type CampaignStatus = "draft" | "scheduled" | "sending" | "sent"

export type Campaign = {
  id: string
  status: CampaignStatus
  content: AnnouncementContent
  audience: AudienceSpec
  audienceLabel: string
  /** YYYY-MM-DD; sent by the morning email job on or after this date. */
  scheduledFor: string | null
  createdAt: string
  updatedAt: string
  updatedBy: string
  testSentAt: string | null
  sendStartedAt: string | null
  sentAt: string | null
  sentBy: string | null
  recipients: number
  delivered: number
  failed: number
}

type Store = { campaigns: Campaign[] }

export const campaignKind = (id: string) => `announcement:${id}`

function sanitizeContent(value: unknown): AnnouncementContent {
  const input = (value && typeof value === "object" ? value : {}) as Record<string, unknown>
  const text = (key: keyof AnnouncementContent, max: number) => String(input[key] ?? "").slice(0, max)
  return {
    subject: text("subject", 200),
    preheader: text("preheader", 200),
    heading: text("heading", 200),
    message: text("message", 20_000),
    imageUrl: text("imageUrl", 1000),
    imageAlt: text("imageAlt", 200),
    buttonLabel: text("buttonLabel", 80),
    buttonUrl: text("buttonUrl", 1000),
    replyTo: text("replyTo", 200),
  }
}

function sanitizeAudience(value: unknown): AudienceSpec {
  const input = (value && typeof value === "object" ? value : {}) as Record<string, unknown>
  const strings = (raw: unknown) => (Array.isArray(raw) ? raw.filter((item): item is string => typeof item === "string") : [])
  const lists = strings(input.lists).filter((list) => /^(all|newsletter|calendars|calendar:[\w-]+)$/.test(list)).slice(0, 20)
  const joinedAfter = typeof input.joinedAfter === "string" && /^\d{4}-\d{2}-\d{2}$/.test(input.joinedAfter) ? input.joinedAfter : ""
  return {
    lists: lists.length ? Array.from(new Set(lists)) : [],
    joinedAfter,
    exclude: normalizeEmailList(strings(input.exclude)).slice(0, 2000),
    emails: normalizeEmailList(strings(input.emails)).slice(0, 5000),
  }
}

export function parseCampaignInput(content: unknown, audience: unknown) {
  return { content: sanitizeContent(content), audience: sanitizeAudience(audience) }
}

function readCampaigns(value: unknown): Campaign[] {
  const list = (value as Store | null)?.campaigns
  return Array.isArray(list) ? list : []
}

export function isInterrupted(campaign: Campaign, now = Date.now()) {
  return campaign.status === "sending" && (!campaign.sendStartedAt || now - Date.parse(campaign.sendStartedAt) > STALE_SENDING_MS)
}

export async function listCampaigns(): Promise<Campaign[]> {
  const [row] = await db.select().from(pages).where(eq(pages.slug, CAMPAIGN_SLUG)).limit(1)
  return readCampaigns(row?.content).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
}

/** Read-modify-write the store inside a row lock so concurrent admins and the cron job can't clobber each other. */
async function mutate<T>(userId: string | null, fn: (campaigns: Campaign[]) => T): Promise<T> {
  return db.transaction(async (tx) => {
    let [row] = await tx.select().from(pages).where(eq(pages.slug, CAMPAIGN_SLUG)).for("update")
    if (!row) {
      await tx
        .insert(pages)
        .values({ slug: CAMPAIGN_SLUG, title: "Email campaigns", content: { campaigns: [] }, status: "published", updatedBy: userId })
        .onConflictDoNothing()
      ;[row] = await tx.select().from(pages).where(eq(pages.slug, CAMPAIGN_SLUG)).for("update")
    }
    const campaigns = readCampaigns(row.content).map((item) => ({ ...item }))
    const result = fn(campaigns)
    // Keep every draft/scheduled item; trim the oldest finished sends.
    const open = campaigns.filter((item) => item.status !== "sent")
    const finished = campaigns.filter((item) => item.status === "sent").sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    const kept = [...open, ...finished.slice(0, Math.max(0, MAX_CAMPAIGNS - open.length))]
    await tx.update(pages).set({ content: { campaigns: kept }, updatedAt: new Date(), updatedBy: userId }).where(eq(pages.id, row.id))
    return result
  })
}

function find(campaigns: Campaign[], id: string) {
  const campaign = campaigns.find((item) => item.id === id)
  if (!campaign) throw new Error("That email no longer exists. Reload the page.")
  return campaign
}

async function labelFor(audience: AudienceSpec) {
  const options = audienceOptions(await listSubscribers())
  return describeAudience(audience, Object.fromEntries(options.map((option) => [option.id, option.label])))
}

/** Creates or updates a draft (or an already-scheduled email). Returns its id. */
export async function saveCampaign(input: { id?: string | null; content: AnnouncementContent; audience: AudienceSpec }, user: { id: string; name: string }) {
  const audienceLabel = await labelFor(input.audience)
  return mutate(user.id, (campaigns) => {
    const now = new Date().toISOString()
    if (input.id) {
      const campaign = find(campaigns, input.id)
      if (campaign.status === "sending" || campaign.status === "sent") throw new Error("This email was already sent. Duplicate it to send again.")
      Object.assign(campaign, { content: input.content, audience: input.audience, audienceLabel, updatedAt: now, updatedBy: user.name })
      return campaign.id
    }
    const campaign: Campaign = {
      id: randomUUID(),
      status: "draft",
      content: input.content,
      audience: input.audience,
      audienceLabel,
      scheduledFor: null,
      createdAt: now,
      updatedAt: now,
      updatedBy: user.name,
      testSentAt: null,
      sendStartedAt: null,
      sentAt: null,
      sentBy: null,
      recipients: 0,
      delivered: 0,
      failed: 0,
    }
    campaigns.push(campaign)
    return campaign.id
  })
}

export async function deleteCampaign(id: string, userId: string) {
  return mutate(userId, (campaigns) => {
    const index = campaigns.findIndex((item) => item.id === id)
    if (index < 0) return
    if (campaigns[index].status === "sending") throw new Error("This email is sending right now and can't be deleted.")
    campaigns.splice(index, 1)
  })
}

export async function duplicateCampaign(id: string, user: { id: string; name: string }) {
  const source = (await listCampaigns()).find((item) => item.id === id)
  if (!source) throw new Error("That email no longer exists. Reload the page.")
  const content = { ...source.content, subject: source.content.subject ? `Copy of ${source.content.subject}`.slice(0, 200) : "" }
  return saveCampaign({ content, audience: source.audience }, user)
}

export async function scheduleCampaign(id: string, date: string | null, userId: string) {
  return mutate(userId, (campaigns) => {
    const campaign = find(campaigns, id)
    if (campaign.status === "sending" || campaign.status === "sent") throw new Error("This email was already sent.")
    campaign.status = date ? "scheduled" : "draft"
    campaign.scheduledFor = date
    campaign.updatedAt = new Date().toISOString()
  })
}

export async function markTestSent(id: string, userId: string) {
  await mutate(userId, (campaigns) => {
    const campaign = campaigns.find((item) => item.id === id)
    if (campaign) campaign.testSentAt = new Date().toISOString()
  }).catch(() => undefined)
}

/* --------------------------------- Delivery -------------------------------- */

export function renderFor(content: AnnouncementContent, recipient: Recipient, subjectPrefix = ""): BatchMessage {
  const personal = personalizeContent(content, recipient)
  const unsubscribeUrl = unsubscribeAllUrl(recipient.email)
  const mail = announcementEmail({ ...personal, subject: `${subjectPrefix}${personal.subject}` }, unsubscribeUrl)
  return {
    to: recipient.email,
    ...mail,
    replyTo: content.replyTo.trim() || undefined,
    headers: { "List-Unsubscribe": `<${unsubscribeUrl}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
  }
}

/** Per-recipient delivery results; a later success overrides an earlier failure. */
export async function campaignReport(id: string) {
  const rows = await db
    .select({ recipient: emailLog.recipient, status: emailLog.status, error: emailLog.error, createdAt: emailLog.createdAt })
    .from(emailLog)
    .where(eq(emailLog.kind, campaignKind(id)))
    .orderBy(asc(emailLog.createdAt))
  const byEmail = new Map<string, { email: string; status: string; error: string | null; at: string }>()
  for (const row of rows) {
    const existing = byEmail.get(row.recipient)
    if (existing?.status === "sent") continue
    byEmail.set(row.recipient, { email: row.recipient, status: row.status, error: row.error, at: row.createdAt.toISOString() })
  }
  return Array.from(byEmail.values()).sort((a, b) => (a.status === b.status ? a.email.localeCompare(b.email) : a.status === "sent" ? 1 : -1))
}

type DeliveryMode = { type: "initial"; expectedCount?: number } | { type: "retry-failed" } | { type: "resume" }

/**
 * Sends a campaign. "initial" sends to the resolved audience; "retry-failed"
 * re-sends only to addresses that failed; "resume" finishes an interrupted
 * send, skipping everyone who already received it.
 */
export async function deliverCampaign(id: string, actor: { id: string | null; name: string }, mode: DeliveryMode) {
  const campaign = (await listCampaigns()).find((item) => item.id === id)
  if (!campaign) throw new Error("That email no longer exists. Reload the page.")
  const errors = checkContent(campaign.content).filter((issue) => issue.level === "error")
  if (errors.length) throw new Error(errors[0].message)

  const subscribers = await listSubscribers()
  let recipients: Recipient[]
  if (mode.type === "initial") {
    recipients = resolveRecipients(subscribers, campaign.audience)
    if (!recipients.length) throw new Error("There are no active subscribers in this audience.")
    if (mode.expectedCount !== undefined && recipients.length !== mode.expectedCount) {
      throw new Error(`The subscriber list changed (now ${recipients.length} recipients). Review the count and confirm again.`)
    }
  } else {
    const report = await campaignReport(id)
    const delivered = new Set(report.filter((row) => row.status === "sent").map((row) => row.email))
    // Still honor unsubscribes that happened since the first attempt.
    const stillActive = new Map(resolveRecipients(subscribers, { ...DEFAULT_AUDIENCE, lists: ["all"] }).map((r) => [r.email, r]))
    recipients =
      mode.type === "retry-failed"
        ? report.filter((row) => row.status !== "sent").map((row) => stillActive.get(row.email)).filter((r): r is Recipient => Boolean(r))
        : resolveRecipients(subscribers, campaign.audience).filter((r) => !delivered.has(r.email))
    if (!recipients.length) throw new Error(mode.type === "retry-failed" ? "There are no failed addresses left to retry." : "Everyone in this audience already received it.")
  }

  const startedAt = new Date().toISOString()
  await mutate(actor.id, (campaigns) => {
    const current = find(campaigns, id)
    if (mode.type === "initial" && current.status !== "draft" && current.status !== "scheduled") {
      throw new Error("This email was already sent or is sending now.")
    }
    if (mode.type === "resume" && !isInterrupted(current)) throw new Error("This email isn't interrupted.")
    if (mode.type === "retry-failed" && current.status !== "sent") throw new Error("Only finished sends can be retried.")
    current.status = "sending"
    current.sendStartedAt = startedAt
    if (mode.type === "initial") current.recipients = recipients.length
    current.updatedAt = startedAt
  })

  const result = await sendEmailBatch({
    kind: campaignKind(id),
    messages: recipients.map((recipient) => renderFor(campaign.content, recipient)),
    idempotencyPrefix: mode.type === "initial" ? `campaign-${id}` : `campaign-${id}-${Date.now()}`,
  })

  const report = await campaignReport(id)
  const delivered = report.filter((row) => row.status === "sent").length
  const failed = report.length - delivered
  await mutate(actor.id, (campaigns) => {
    const current = find(campaigns, id)
    const now = new Date().toISOString()
    Object.assign(current, {
      status: "sent",
      delivered,
      failed,
      recipients: Math.max(current.recipients, report.length),
      sentAt: current.sentAt ?? now,
      sentBy: current.sentBy ?? actor.name,
      scheduledFor: null,
      updatedAt: now,
    })
  })
  return { sent: result.sent, failed: result.failed.length, failedEmails: result.failed.map((item) => item.email).slice(0, 20) }
}

/** Called by the daily email cron: sends every scheduled campaign that is due. */
export async function runScheduledCampaigns(today = facilityToday()) {
  const due = (await listCampaigns()).filter((item) => item.status === "scheduled" && item.scheduledFor && item.scheduledFor <= today)
  const results: { id: string; ok: boolean; error?: string }[] = []
  for (const campaign of due) {
    try {
      await deliverCampaign(campaign.id, { id: null, name: "Scheduled send" }, { type: "initial" })
      results.push({ id: campaign.id, ok: true })
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unknown error"
      results.push({ id: campaign.id, ok: false, error: message })
      // Leave a visible trail: back to draft so an admin can see and fix it.
      await mutate(null, (campaigns) => {
        const current = campaigns.find((item) => item.id === campaign.id)
        if (current && current.status === "scheduled") {
          current.status = "draft"
          current.scheduledFor = null
          current.updatedAt = new Date().toISOString()
          current.updatedBy = `Scheduled send failed: ${message}`.slice(0, 200)
        }
      }).catch(() => undefined)
    }
  }
  return { due: due.length, results }
}

