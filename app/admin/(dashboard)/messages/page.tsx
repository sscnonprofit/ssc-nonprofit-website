import type { Metadata } from "next"
import { desc } from "drizzle-orm"

import { MessagesManager } from "@/components/admin/messages/messages-manager"
import { getSessionUser } from "@/lib/cms/auth-helpers"
import { hasPermission } from "@/lib/cms/roles"
import { db } from "@/lib/db"
import { contactMessages } from "@/lib/db/schema"
import { getMessageFilters } from "@/lib/messages/filter-store"
import { classifyMessage } from "@/lib/messages/filters"

export const metadata: Metadata = { title: "Messages" }
export const dynamic = "force-dynamic"

export default async function MessagesAdminPage() {
  const [user, rows, filters] = await Promise.all([
    getSessionUser(),
    db.select().from(contactMessages).orderBy(desc(contactMessages.createdAt)).limit(1000),
    getMessageFilters(),
  ])

  const messages = rows.map((row) => ({
    id: row.id,
    kind: row.kind,
    name: row.name,
    email: row.email,
    phone: row.phone,
    topic: row.topic,
    message: row.message,
    status: row.status,
    createdAt: row.createdAt.toISOString(),
    // Why the current filters would flag it (shown as a warning on messages not yet in Spam).
    spamReason: classifyMessage(row, filters)?.reason ?? null,
  }))

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="font-serif text-2xl font-semibold text-foreground">Messages</h1>
        <p className="mt-1 text-sm text-muted-foreground">Contact form enquiries and newsletter signups from the public site.</p>
      </div>
      <MessagesManager
        messages={messages}
        filters={filters}
        canEdit={user ? hasPermission(user.role, "edit_content") : false}
        canDelete={user?.role === "admin"}
      />
    </div>
  )
}
