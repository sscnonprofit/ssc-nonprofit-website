import { del } from "@vercel/blob"
import { type NextRequest, NextResponse } from "next/server"

import { listAllMedia, MEDIA_PREFIX, mediaUsage } from "@/lib/admin/media"
import { requireEditor, requirePermission } from "@/lib/cms/auth-helpers"

export const dynamic = "force-dynamic"

/** Lists the whole library, newest first. `?usage=1` adds where each image is used. */
export async function GET(request: NextRequest) {
  try {
    await requireEditor()
  } catch {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }
  try {
    const items = await listAllMedia()
    if (request.nextUrl.searchParams.get("usage") === "1") {
      const usage = await mediaUsage(items).catch((error) => {
        console.error("[v0] Media usage lookup failed:", error)
        return null
      })
      if (usage) for (const item of items) item.usage = usage.get(item.url) ?? []
    }
    return NextResponse.json({ items })
  } catch (error) {
    console.error("[v0] Media list failed:", error)
    return NextResponse.json({ error: "Could not load media" }, { status: 500 })
  }
}

function blobPathname(url: string) {
  const parsed = new URL(url)
  if (!parsed.hostname.endsWith(".blob.vercel-storage.com")) throw new Error("bad host")
  const pathname = decodeURIComponent(parsed.pathname.slice(1))
  if (!pathname.startsWith(MEDIA_PREFIX) || pathname.includes("..")) throw new Error("bad path")
  return pathname
}

/**
 * Deletes one or more images (`{ url }` or `{ urls }`). Images that are still
 * used somewhere are refused unless `force: true` is sent.
 */
export async function DELETE(request: NextRequest) {
  try {
    await requirePermission("delete_media")
  } catch {
    return NextResponse.json({ error: "You do not have permission to delete media" }, { status: 403 })
  }
  const body = (await request.json().catch(() => ({}))) as { url?: unknown; urls?: unknown; force?: unknown }
  const raw = Array.isArray(body.urls) ? body.urls : [body.url]
  const urls = Array.from(new Set(raw.filter((value): value is string => typeof value === "string" && value.length > 0))).slice(0, 200)
  if (!urls.length) return NextResponse.json({ error: "Missing url" }, { status: 400 })

  let targets: { url: string; pathname: string }[]
  try {
    targets = urls.map((url) => ({ url, pathname: blobPathname(url) }))
  } catch {
    return NextResponse.json({ error: "Invalid url" }, { status: 400 })
  }

  try {
    if (body.force !== true) {
      const usage = await mediaUsage(targets)
      const inUse = targets.filter((target) => (usage.get(target.url) ?? []).length > 0)
      if (inUse.length) {
        return NextResponse.json(
          { error: `${inUse.length === 1 ? "This image is" : `${inUse.length} images are`} still used on the site.`, inUse: inUse.map((target) => ({ url: target.url, usage: usage.get(target.url) })) },
          { status: 409 },
        )
      }
    }
    await del(targets.map((target) => target.url))
    return NextResponse.json({ ok: true, deleted: targets.length })
  } catch (error) {
    console.error("[v0] Media delete failed:", error)
    return NextResponse.json({ error: "Could not delete. Please try again." }, { status: 500 })
  }
}
