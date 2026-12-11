import { headers } from "next/headers"
import { notFound } from "next/navigation"

import { PageEditor } from "@/components/admin/page-editor"
import { auth } from "@/lib/auth"
import { getPageRow, listRevisions } from "@/lib/cms/pages"
import { getCmsDoc } from "@/lib/cms/registry"
import { getLeadershipDefaults } from "@/lib/cms/leadership-content"
import { getBundledDefaults } from "@/lib/cms/defaults"

export default async function AdminPageEditorRoute({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params
  const doc = getCmsDoc(slug)
  if (!doc) notFound()

  const [row, revisions, session] = await Promise.all([
    getPageRow(slug),
    listRevisions(slug),
    auth.api.getSession({ headers: await headers() }),
  ])

  const role = (session?.user as { role?: string } | undefined)?.role ?? "editor"
  const savedContent = row?.draftContent ?? row?.content
  const activeContent =
    savedContent === undefined || savedContent === null
      ? slug === "leadership"
        ? await getLeadershipDefaults()
        : getBundledDefaults(slug) ?? {}
      : slug === "services"
        ? withMissingServices(savedContent)
        : slug === "home"
          ? withMissingTopLevel(savedContent, getBundledDefaults("home"))
          : savedContent

  return (
    <PageEditor
      slug={slug}
      label={doc.label}
      routes={doc.routes}
      initialTitle={row?.title ?? doc.label}
      initialContent={JSON.stringify(activeContent, null, 2)}
      status={row?.status ?? "draft"}
      hasDraft={Boolean(row?.draftContent)}
      canPublish={role === "admin"}
      revisions={revisions}
    />
  )
}

// The services doc is keyed by service slug. A service added to
// content/services.json after the doc was first saved (e.g. End-of-Life Care)
// is missing from the saved copy; the public page falls back to the bundled
// entry, so add it here too or editors can't see or edit it.
function withMissingServices(saved: unknown): unknown {
  return withMissingTopLevel(saved, getBundledDefaults("services"))
}

// Same idea for sections added to a doc after it was first saved (e.g. the
// Home video): show the bundled section so editors can find and edit it.
function withMissingTopLevel(saved: unknown, defaults: unknown): unknown {
  if (!isRecord(saved) || !isRecord(defaults)) return saved
  const merged: Record<string, unknown> = { ...saved }
  for (const [key, value] of Object.entries(defaults)) {
    if (!(key in merged)) merged[key] = value
  }
  return merged
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}
