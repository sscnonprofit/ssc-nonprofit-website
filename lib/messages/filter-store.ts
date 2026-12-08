import "server-only"

import { eq } from "drizzle-orm"

import { db } from "@/lib/db"
import { pages } from "@/lib/db/schema"

import { DEFAULT_FILTERS, sanitizeFilters, type MessageFilters } from "./filters"

/**
 * Spam-filter settings live in the shared `pages` JSON store (like the email
 * campaigns), so no database migration is needed.
 */
export const MESSAGE_FILTERS_SLUG = "message-filters"

export async function getMessageFilters(): Promise<MessageFilters> {
  try {
    const [row] = await db.select({ content: pages.content }).from(pages).where(eq(pages.slug, MESSAGE_FILTERS_SLUG)).limit(1)
    return row ? sanitizeFilters(row.content) : DEFAULT_FILTERS
  } catch {
    // Never break the public contact form because settings could not load.
    return DEFAULT_FILTERS
  }
}

/** Read-modify-write under a row lock so two admins editing at once don't clobber each other. */
export async function updateMessageFilters(userId: string, fn: (current: MessageFilters) => MessageFilters): Promise<MessageFilters> {
  return db.transaction(async (tx) => {
    let [row] = await tx.select().from(pages).where(eq(pages.slug, MESSAGE_FILTERS_SLUG)).for("update")
    if (!row) {
      await tx
        .insert(pages)
        .values({ slug: MESSAGE_FILTERS_SLUG, title: "Message spam filters", content: DEFAULT_FILTERS, status: "published", updatedBy: userId })
        .onConflictDoNothing()
      ;[row] = await tx.select().from(pages).where(eq(pages.slug, MESSAGE_FILTERS_SLUG)).for("update")
    }
    const next = sanitizeFilters(fn(sanitizeFilters(row.content)))
    await tx.update(pages).set({ content: next, updatedAt: new Date(), updatedBy: userId }).where(eq(pages.id, row.id))
    return next
  })
}
