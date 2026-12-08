import "server-only"

import { list } from "@vercel/blob"

import { isBuilderDoc } from "@/lib/builder/schema"
import { getCmsDoc } from "@/lib/cms/registry"
import { db } from "@/lib/db"
import { events, galleryAlbums, galleryExhibitions, galleryPhotos, gallerySubmissions, pages, user } from "@/lib/db/schema"

export const MEDIA_PREFIX = "content/"
const MAX_ITEMS = 5000

export type MediaUsage = { label: string; href: string }

export type MediaItem = {
  url: string
  pathname: string
  /** Human-friendly name recovered from the upload's file name. */
  name: string
  size: number
  uploadedAt: string
  usage?: MediaUsage[]
}

/**
 * Uploads are stored as `content/<file-name>-<8 hex>.<ext>`; older uploads are
 * `content/<uuid>.<ext>` and have no meaningful name.
 */
export function displayName(pathname: string) {
  const file = pathname.slice(pathname.lastIndexOf("/") + 1)
  const base = file.replace(/\.[a-z0-9]+$/i, "")
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(base)) return "Untitled image"
  const cleaned = base.replace(/-[0-9a-f]{8}$/i, "").replace(/[-_]+/g, " ").trim()
  return cleaned ? cleaned.charAt(0).toUpperCase() + cleaned.slice(1) : "Untitled image"
}

/** Every uploaded file, newest first. Blob storage lists alphabetically, so we read all pages before sorting. */
export async function listAllMedia(): Promise<MediaItem[]> {
  const items: MediaItem[] = []
  let cursor: string | undefined
  do {
    const page = await list({ prefix: MEDIA_PREFIX, limit: 1000, cursor })
    for (const blob of page.blobs) {
      items.push({ url: blob.url, pathname: blob.pathname, name: displayName(blob.pathname), size: blob.size, uploadedAt: new Date(blob.uploadedAt).toISOString() })
    }
    cursor = page.hasMore ? page.cursor : undefined
  } while (cursor && items.length < MAX_ITEMS)
  return items.sort((a, b) => b.uploadedAt.localeCompare(a.uploadedAt))
}

function pageHref(slug: string, content: unknown) {
  if (slug === "cafe-menu") return "/admin/cafe-menu"
  if (slug === "theme") return "/admin/design"
  if (slug === "email-campaigns") return "/admin/subscribers"
  if (slug === "message-filters") return "/admin/messages"
  if (getCmsDoc(slug)) return `/admin/pages/${slug}`
  if (isBuilderDoc(content)) return `/admin/builder/${slug}`
  return "/admin"
}

/**
 * Finds where each URL appears: CMS pages and drafts, events, albums,
 * exhibitions, artwork submissions and profile photos. Matching is on the
 * blob's pathname so it survives URL variations (query strings, encoding).
 */
export async function mediaUsage(items: Pick<MediaItem, "url" | "pathname">[]): Promise<Map<string, MediaUsage[]>> {
  const usage = new Map<string, MediaUsage[]>(items.map((item) => [item.url, []]))
  if (!items.length) return usage

  const [pageRows, eventRows, albumRows, photoRows, exhibitionRows, submissionRows, userRows] = await Promise.all([
    db.select({ slug: pages.slug, title: pages.title, content: pages.content, draftContent: pages.draftContent }).from(pages),
    db.select({ id: events.id, title: events.title, image: events.image }).from(events),
    db.select({ id: galleryAlbums.id, title: galleryAlbums.title, coverUrl: galleryAlbums.coverUrl }).from(galleryAlbums),
    db.select({ albumId: galleryPhotos.albumId, url: galleryPhotos.url }).from(galleryPhotos),
    db.select({ id: galleryExhibitions.id, title: galleryExhibitions.title, coverUrl: galleryExhibitions.coverUrl }).from(galleryExhibitions),
    db.select({ id: gallerySubmissions.id, exhibitionId: gallerySubmissions.exhibitionId, imageUrls: gallerySubmissions.imageUrls }).from(gallerySubmissions),
    db.select({ name: user.name, image: user.image }).from(user),
  ])

  const albumTitles = new Map(albumRows.map((row) => [row.id, row.title]))
  const sources: { text: string; usage: MediaUsage }[] = [
    ...pageRows.map((row) => ({
      text: `${JSON.stringify(row.content)} ${row.draftContent ? JSON.stringify(row.draftContent) : ""}`,
      usage: { label: `Page: ${row.title}`, href: pageHref(row.slug, row.content) },
    })),
    ...eventRows.filter((row) => row.image).map((row) => ({ text: row.image!, usage: { label: `Event: ${row.title}`, href: "/admin/events" } })),
    ...albumRows.filter((row) => row.coverUrl).map((row) => ({ text: row.coverUrl!, usage: { label: `Album cover: ${row.title}`, href: `/admin/gallery/${row.id}` } })),
    ...photoRows.map((row) => ({ text: row.url, usage: { label: `Album photo: ${albumTitles.get(row.albumId) ?? "Album"}`, href: `/admin/gallery/${row.albumId}` } })),
    ...exhibitionRows.filter((row) => row.coverUrl).map((row) => ({ text: row.coverUrl!, usage: { label: `Exhibition: ${row.title}`, href: `/admin/exhibitions/${row.id}` } })),
    ...submissionRows.map((row) => ({ text: JSON.stringify(row.imageUrls), usage: { label: "Artwork submission", href: `/admin/exhibitions/${row.exhibitionId}` } })),
    ...userRows.filter((row) => row.image).map((row) => ({ text: row.image!, usage: { label: `Profile photo: ${row.name}`, href: "/admin/users" } })),
  ]

  for (const item of items) {
    const found = usage.get(item.url)!
    for (const source of sources) {
      if (source.text.includes(item.pathname) && !found.some((entry) => entry.label === source.usage.label)) found.push(source.usage)
    }
  }
  return usage
}
