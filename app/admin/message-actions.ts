"use server"

import { eq, inArray, ne, sql } from "drizzle-orm"
import { revalidatePath } from "next/cache"

import { requirePermission } from "@/lib/cms/auth-helpers"
import { db } from "@/lib/db"
import { contactMessages } from "@/lib/db/schema"
import { getMessageFilters, updateMessageFilters } from "@/lib/messages/filter-store"
import { classifyMessage, sanitizeFilters, splitEmail, type MessageFilters } from "@/lib/messages/filters"

type Result = { ok: true } | { ok: false; error: string }
type CountResult = { ok: true; count: number } | { ok: false; error: string }

const STATUSES = ["new", "handled", "spam"] as const
type Status = (typeof STATUSES)[number]

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const MAX_BULK = 500

function refresh() {
  revalidatePath("/admin/messages")
  revalidatePath("/admin", "layout")
  revalidatePath("/admin/subscribers")
}

function validIds(ids: unknown): number[] | null {
  if (!Array.isArray(ids) || ids.length === 0 || ids.length > MAX_BULK) return null
  return ids.every((id) => Number.isInteger(id)) ? Array.from(new Set(ids as number[])) : null
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : "Something went wrong."
}

/**
 * Newsletter signups marked as spam switch to the "newsletter-spam" kind so they
 * drop off every mailing list; un-marking them puts them back on the list.
 */
function kindFor(status: Status) {
  return status === "spam"
    ? sql`case when ${contactMessages.kind} = 'newsletter' then 'newsletter-spam' else ${contactMessages.kind} end`
    : sql`case when ${contactMessages.kind} = 'newsletter-spam' then 'newsletter' else ${contactMessages.kind} end`
}

async function applyStatus(ids: number[], status: Status) {
  await db.update(contactMessages).set({ status, kind: kindFor(status) }).where(inArray(contactMessages.id, ids))
}

export async function setMessageStatusAction(id: number, status: string): Promise<Result> {
  return bulkSetMessageStatusAction([id], status)
}

export async function bulkSetMessageStatusAction(ids: number[], status: string): Promise<Result> {
  try {
    await requirePermission("manage_messages")
    const valid = validIds(ids)
    if (!valid || !STATUSES.includes(status as Status)) return { ok: false, error: "Invalid request." }
    await applyStatus(valid, status as Status)
    refresh()
    return { ok: true }
  } catch (error) {
    return { ok: false, error: errorMessage(error) }
  }
}

export async function deleteMessageAction(id: number): Promise<Result> {
  return bulkDeleteMessagesAction([id])
}

export async function bulkDeleteMessagesAction(ids: number[]): Promise<Result> {
  try {
    await requirePermission("delete_messages")
    const valid = validIds(ids)
    if (!valid) return { ok: false, error: "Invalid request." }
    await db.delete(contactMessages).where(inArray(contactMessages.id, valid))
    refresh()
    return { ok: true }
  } catch (error) {
    return { ok: false, error: errorMessage(error) }
  }
}

export async function emptySpamAction(): Promise<CountResult> {
  try {
    await requirePermission("delete_messages")
    const deleted = await db.delete(contactMessages).where(eq(contactMessages.status, "spam")).returning({ id: contactMessages.id })
    refresh()
    return { ok: true, count: deleted.length }
  } catch (error) {
    return { ok: false, error: errorMessage(error) }
  }
}

export type MessageEdit = { name: string; email: string; phone: string; topic: string; message: string }

export async function updateMessageAction(id: number, input: MessageEdit): Promise<Result> {
  try {
    await requirePermission("manage_messages")
    if (!Number.isInteger(id) || !input || typeof input !== "object") return { ok: false, error: "Invalid request." }
    const text = (value: unknown, max: number) => (typeof value === "string" ? value.trim().slice(0, max) : "")
    const values = {
      name: text(input.name, 120),
      email: text(input.email, 200),
      phone: text(input.phone, 40),
      topic: text(input.topic, 80),
      message: text(input.message, 4000),
    }
    if (!EMAIL_RE.test(values.email)) return { ok: false, error: "Please enter a valid email address." }
    await db.update(contactMessages).set(values).where(eq(contactMessages.id, id))
    refresh()
    return { ok: true }
  } catch (error) {
    return { ok: false, error: errorMessage(error) }
  }
}

export async function saveMessageFiltersAction(input: MessageFilters): Promise<{ ok: true; filters: MessageFilters } | { ok: false; error: string }> {
  try {
    const user = await requirePermission("manage_messages")
    const filters = await updateMessageFilters(user.id, () => sanitizeFilters(input))
    refresh()
    return { ok: true, filters }
  } catch (error) {
    return { ok: false, error: errorMessage(error) }
  }
}

/**
 * Adds the senders (or their domains) of the given messages to the blocklist,
 * then moves every message from them into Spam.
 */
export async function blockSendersAction(ids: number[], scope: "email" | "domain"): Promise<CountResult> {
  try {
    const user = await requirePermission("manage_messages")
    const valid = validIds(ids)
    if (!valid || (scope !== "email" && scope !== "domain")) return { ok: false, error: "Invalid request." }

    const rows = await db.select({ email: contactMessages.email }).from(contactMessages).where(inArray(contactMessages.id, valid))
    const entries = rows
      .map((row) => (scope === "domain" ? splitEmail(row.email).domain : row.email.trim().toLowerCase()))
      .filter(Boolean)
    if (scope === "domain" && entries.some((domain) => ["gmail.com", "googlemail.com", "yahoo.com", "outlook.com", "hotmail.com", "icloud.com", "aol.com"].includes(domain))) {
      return { ok: false, error: "That would block a public email provider for everyone. Block the individual sender instead." }
    }

    const filters = await updateMessageFilters(user.id, (current) => ({ ...current, blockedSenders: [...current.blockedSenders, ...entries] }))
    const count = await moveMatchesToSpam(filters, { rules: ["sender"], includeHandled: true })
    refresh()
    return { ok: true, count }
  } catch (error) {
    return { ok: false, error: errorMessage(error) }
  }
}

/** Runs the current filters over existing messages and moves matches into Spam. */
export async function scanMessagesAction(includeHandled: boolean): Promise<CountResult> {
  try {
    await requirePermission("manage_messages")
    const filters = await getMessageFilters()
    const count = await moveMatchesToSpam(filters, { includeHandled: Boolean(includeHandled) })
    refresh()
    return { ok: true, count }
  } catch (error) {
    return { ok: false, error: errorMessage(error) }
  }
}

async function moveMatchesToSpam(filters: MessageFilters, options: { rules?: string[]; includeHandled?: boolean }) {
  const rows = await db
    .select({ id: contactMessages.id, name: contactMessages.name, email: contactMessages.email, topic: contactMessages.topic, message: contactMessages.message, status: contactMessages.status })
    .from(contactMessages)
    .where(ne(contactMessages.status, "spam"))
  const ids = rows
    .filter((row) => options.includeHandled || row.status === "new")
    .filter((row) => {
      const verdict = classifyMessage(row, filters)
      return verdict && (!options.rules || options.rules.includes(verdict.rule))
    })
    .map((row) => row.id)
  for (let i = 0; i < ids.length; i += MAX_BULK) await applyStatus(ids.slice(i, i + MAX_BULK), "spam")
  return ids.length
}
