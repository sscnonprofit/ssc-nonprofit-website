"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import useSWR from "swr"
import Link from "next/link"
import {
  AlertTriangleIcon,
  CheckIcon,
  CopyIcon,
  ExternalLinkIcon,
  ImagesIcon,
  Loader2Icon,
  SearchIcon,
  Trash2Icon,
  UploadCloudIcon,
  UploadIcon,
  XIcon,
} from "lucide-react"
import { toast } from "sonner"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import type { MediaItem, MediaUsage } from "@/lib/admin/media"
import { ACCEPTED_IMAGE_TYPES, uploadImage } from "@/lib/cms/upload-image"
import { cn } from "@/lib/utils"

export type { MediaItem }

type Sort = "newest" | "oldest" | "largest" | "name"
type UsageFilter = "all" | "used" | "unused"
type UploadTask = { id: string; name: string; status: "uploading" | "done" | "error"; error?: string }

const PAGE_SIZE = 60
const CONCURRENCY = 3
const selectClass =
  "h-11 rounded-md border border-input bg-background px-3 text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 sm:h-9"

const fetcher = async (url: string): Promise<{ items: MediaItem[] }> => {
  const res = await fetch(url)
  if (!res.ok) throw new Error("Could not load media")
  return res.json()
}

function formatSize(bytes: number) {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

function formatDate(iso: string) {
  return new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "America/Chicago" })
}

async function copy(text: string) {
  try {
    await navigator.clipboard.writeText(text)
    toast.success("Link copied")
  } catch {
    toast.error("Couldn't copy automatically. Open the image and copy the address instead.")
  }
}

/**
 * The media library. With `onPick` it is a compact picker (used by the page
 * builder, café menu and partner dialogs); without it, it is the full
 * library with usage tracking, details and bulk delete.
 */
export function MediaGrid({
  onPick,
  selectedUrl,
  canDelete = false,
}: {
  onPick?: (url: string) => void
  selectedUrl?: string
  canDelete?: boolean
}) {
  const library = !onPick
  const { data, error, isLoading, mutate } = useSWR(library ? "/api/admin/media?usage=1" : "/api/admin/media", fetcher, { revalidateOnFocus: false })
  const items = useMemo(() => data?.items ?? [], [data])
  const usageKnown = items.some((item) => item.usage !== undefined)

  const [query, setQuery] = useState("")
  const [sort, setSort] = useState<Sort>("newest")
  const [usageFilter, setUsageFilter] = useState<UsageFilter>("all")
  const [limit, setLimit] = useState(PAGE_SIZE)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [details, setDetails] = useState<MediaItem | null>(null)
  const [uploads, setUploads] = useState<UploadTask[]>([])
  const [dragDepth, setDragDepth] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    const list = items.filter((item) => {
      if (q && !`${item.name} ${item.pathname}`.toLowerCase().includes(q)) return false
      if (usageFilter === "used") return (item.usage?.length ?? 0) > 0
      if (usageFilter === "unused") return item.usage !== undefined && item.usage.length === 0
      return true
    })
    const sorted = [...list]
    if (sort === "oldest") sorted.sort((a, b) => a.uploadedAt.localeCompare(b.uploadedAt))
    else if (sort === "largest") sorted.sort((a, b) => b.size - a.size)
    else if (sort === "name") sorted.sort((a, b) => a.name.localeCompare(b.name))
    return sorted
  }, [items, query, sort, usageFilter])

  useEffect(() => setLimit(PAGE_SIZE), [query, sort, usageFilter])

  const visible = filtered.slice(0, limit)
  const totalSize = items.reduce((sum, item) => sum + item.size, 0)
  const unusedCount = items.filter((item) => item.usage !== undefined && item.usage.length === 0).length
  const uploading = uploads.filter((task) => task.status === "uploading").length

  /* --------------------------------- Upload --------------------------------- */
  async function upload(fileList: FileList | File[] | null) {
    const all = Array.from(fileList ?? [])
    const files = all.filter((file) => ACCEPTED_IMAGE_TYPES.includes(file.type))
    const skipped = all.length - files.length
    if (skipped) toast.error(`${skipped} file${skipped === 1 ? " was" : "s were"} skipped. Use JPG, PNG, WEBP, GIF or AVIF images.`)
    if (!files.length) return

    const tasks = files.map((file, index) => ({ id: `${Date.now()}-${index}`, name: file.name, status: "uploading" as const }))
    setUploads((current) => [...current.filter((task) => task.status === "uploading"), ...tasks])

    let next = 0
    let succeeded = 0
    const firstUrls: string[] = []
    const worker = async () => {
      while (next < files.length) {
        const index = next++
        try {
          const url = await uploadImage(files[index])
          firstUrls.push(url)
          succeeded += 1
          setUploads((current) => current.map((task) => (task.id === tasks[index].id ? { ...task, status: "done" } : task)))
        } catch (err) {
          const message = err instanceof Error ? err.message : "Upload failed"
          setUploads((current) => current.map((task) => (task.id === tasks[index].id ? { ...task, status: "error", error: message } : task)))
        }
      }
    }
    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, files.length) }, worker))
    await mutate()
    if (succeeded) toast.success(succeeded > 1 ? `${succeeded} images uploaded` : "Image uploaded")
    if (succeeded < files.length) toast.error(`${files.length - succeeded} upload${files.length - succeeded === 1 ? "" : "s"} failed. See the list for details.`)
    // In picker mode a single upload is picked straight away.
    if (!library && files.length === 1 && firstUrls[0]) onPick?.(firstUrls[0])
    setTimeout(() => setUploads((current) => current.filter((task) => task.status !== "done")), 2500)
  }

  // Paste an image from the clipboard (library page only).
  useEffect(() => {
    if (!library) return
    const onPaste = (event: ClipboardEvent) => {
      const target = event.target as HTMLElement | null
      if (target?.closest("input, textarea, [contenteditable=true]")) return
      const files = Array.from(event.clipboardData?.files ?? []).filter((file) => file.type.startsWith("image/"))
      if (files.length) {
        event.preventDefault()
        upload(files)
      }
    }
    window.addEventListener("paste", onPaste)
    return () => window.removeEventListener("paste", onPaste)
  }) // re-bind each render so `upload` sees fresh state

  /* --------------------------------- Delete --------------------------------- */
  async function remove(urls: string[], force = false): Promise<boolean> {
    const res = await fetch("/api/admin/media", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ urls, force }) })
    const json = (await res.json().catch(() => ({}))) as { error?: string; deleted?: number; inUse?: { url: string; usage: MediaUsage[] }[] }
    if (res.status === 409 && json.inUse) {
      const places = Array.from(new Set(json.inUse.flatMap((entry) => entry.usage.map((use) => use.label)))).slice(0, 6)
      const ok = window.confirm(`${json.error}\n\nUsed on:\n• ${places.join("\n• ")}\n\nThose spots will show a broken image. Delete anyway?`)
      return ok ? remove(urls, true) : false
    }
    if (!res.ok) {
      toast.error(json.error ?? "Could not delete")
      return false
    }
    toast.success(urls.length > 1 ? `${json.deleted ?? urls.length} images deleted` : "Image deleted")
    setSelected((current) => {
      const next = new Set(current)
      urls.forEach((url) => next.delete(url))
      return next
    })
    await mutate()
    return true
  }

  async function deleteSelected() {
    const urls = Array.from(selected)
    if (!urls.length || !window.confirm(`Delete ${urls.length} selected image${urls.length === 1 ? "" : "s"}? This can't be undone.`)) return
    await remove(urls)
  }

  async function deleteOne(item: MediaItem) {
    const inUse = (item.usage?.length ?? 0) > 0
    if (!inUse && !window.confirm(`Delete "${item.name}"? This can't be undone.`)) return
    if (await remove([item.url])) setDetails(null)
  }

  function toggle(url: string) {
    setSelected((current) => {
      const next = new Set(current)
      if (next.has(url)) next.delete(url)
      else next.add(url)
      return next
    })
  }

  const allVisibleSelected = visible.length > 0 && visible.every((item) => selected.has(item.url))
  const bulk = library && canDelete

  return (
    <div className="flex flex-col gap-4">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-0 flex-1 sm:max-w-xs">
          <SearchIcon className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search by name" className="h-11 pl-9 sm:h-9" aria-label="Search media" />
        </div>
        <select aria-label="Sort images" className={selectClass} value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
          <option value="newest">Newest first</option>
          <option value="oldest">Oldest first</option>
          <option value="largest">Largest first</option>
          <option value="name">Name A–Z</option>
        </select>
        {library && usageKnown && (
          <select aria-label="Filter by usage" className={selectClass} value={usageFilter} onChange={(e) => setUsageFilter(e.target.value as UsageFilter)}>
            <option value="all">All images</option>
            <option value="used">In use</option>
            <option value="unused">Not used anywhere</option>
          </select>
        )}
        <Button type="button" onClick={() => inputRef.current?.click()} disabled={uploading > 0} className="h-11 shrink-0 sm:ml-auto sm:h-9">
          {uploading > 0 ? <Loader2Icon className="size-4 animate-spin" /> : <UploadIcon className="size-4" />}
          {uploading > 0 ? `Uploading ${uploading}…` : "Upload"}
        </Button>
        <input
          ref={inputRef}
          type="file"
          accept={ACCEPTED_IMAGE_TYPES.join(",")}
          multiple
          className="hidden"
          onChange={(e) => {
            upload(e.target.files)
            e.target.value = ""
          }}
        />
      </div>

      {/* Summary + bulk actions */}
      {library && data && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-muted-foreground">
          <span role="status">
            {filtered.length === items.length ? `${items.length} images` : `${filtered.length} of ${items.length} images`} · {formatSize(totalSize)} total
            {usageKnown && unusedCount > 0 && (
              <>
                {" · "}
                <button type="button" className="underline underline-offset-4 hover:text-foreground" onClick={() => setUsageFilter("unused")}>
                  {unusedCount} not used anywhere
                </button>
              </>
            )}
          </span>
          {bulk && visible.length > 0 && (
            <label className="flex cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                className="size-4 accent-[var(--primary)]"
                checked={allVisibleSelected}
                onChange={() =>
                  setSelected((current) => {
                    const next = new Set(current)
                    visible.forEach((item) => (allVisibleSelected ? next.delete(item.url) : next.add(item.url)))
                    return next
                  })
                }
              />
              Select all shown
            </label>
          )}
          {bulk && selected.size > 0 && (
            <span className="flex items-center gap-2 sm:ml-auto">
              <span className="font-medium text-foreground">{selected.size} selected</span>
              <Button type="button" size="sm" variant="ghost" onClick={() => setSelected(new Set())}>
                Clear
              </Button>
              <Button type="button" size="sm" variant="destructive" onClick={deleteSelected}>
                <Trash2Icon data-icon="inline-start" /> Delete selected
              </Button>
            </span>
          )}
        </div>
      )}

      {/* Upload progress */}
      {uploads.length > 0 && (
        <ul className="flex flex-col gap-1 rounded-lg border border-border bg-muted/40 p-3 text-sm" aria-live="polite">
          {uploads.map((task) => (
            <li key={task.id} className="flex items-center gap-2">
              {task.status === "uploading" ? (
                <Loader2Icon className="size-4 shrink-0 animate-spin text-muted-foreground" aria-hidden="true" />
              ) : task.status === "done" ? (
                <CheckIcon className="size-4 shrink-0 text-emerald-600" aria-hidden="true" />
              ) : (
                <AlertTriangleIcon className="size-4 shrink-0 text-destructive" aria-hidden="true" />
              )}
              <span className="min-w-0 flex-1 truncate">{task.name}</span>
              {task.error && <span className="text-xs text-destructive">{task.error}</span>}
              {task.status === "error" && (
                <button type="button" aria-label={`Dismiss ${task.name}`} className="text-muted-foreground hover:text-foreground" onClick={() => setUploads((current) => current.filter((t) => t.id !== task.id))}>
                  <XIcon className="size-4" />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      {/* Drop zone + grid */}
      <div
        className={cn("relative min-h-48 rounded-xl border-2 border-dashed transition-colors", dragDepth > 0 ? "border-primary bg-primary/5" : "border-transparent")}
        onDragEnter={(e) => {
          if (!e.dataTransfer.types.includes("Files")) return
          e.preventDefault()
          setDragDepth((depth) => depth + 1)
        }}
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes("Files")) e.preventDefault()
        }}
        onDragLeave={() => setDragDepth((depth) => Math.max(0, depth - 1))}
        onDrop={(e) => {
          e.preventDefault()
          setDragDepth(0)
          upload(e.dataTransfer.files)
        }}
      >
        {dragDepth > 0 && (
          <div className="pointer-events-none absolute inset-0 z-10 flex flex-col items-center justify-center gap-2 rounded-xl bg-background/80 text-primary">
            <UploadCloudIcon className="size-10" aria-hidden="true" />
            <p className="font-medium">Drop images to upload</p>
          </div>
        )}
        {error ? (
          <div className="flex flex-col items-center gap-3 p-8 text-center">
            <p className="text-sm text-destructive">Could not load the media library.</p>
            <Button type="button" size="sm" variant="outline" onClick={() => mutate()}>
              Try again
            </Button>
          </div>
        ) : isLoading ? (
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5" aria-label="Loading media">
            {Array.from({ length: 10 }, (_, i) => (
              <li key={i} className="aspect-[4/5] animate-pulse rounded-lg bg-muted" />
            ))}
          </ul>
        ) : filtered.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-2 p-12 text-center text-muted-foreground">
            <ImagesIcon className="size-8" />
            <p className="text-sm font-medium text-foreground">{items.length ? "No images match" : "No images yet"}</p>
            <p className="text-xs">{items.length ? "Try a different search or filter." : `Drop images here, use Upload${library ? ", or paste an image" : ""}.`}</p>
          </div>
        ) : (
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
            {visible.map((item) => {
              const isCurrent = item.url === selectedUrl
              const isSelected = selected.has(item.url)
              const usedCount = item.usage?.length
              return (
                <li key={item.url} className={cn("group relative overflow-hidden rounded-lg border border-border bg-muted", (isCurrent || isSelected) && "ring-2 ring-primary")}>
                  <button
                    type="button"
                    onClick={() => (library ? setDetails(item) : onPick?.(item.url))}
                    className="block aspect-square w-full focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-primary"
                    aria-label={library ? `View details for ${item.name}` : `Use ${item.name}`}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={item.url} alt="" loading="lazy" decoding="async" className="size-full object-cover transition-transform duration-200 group-hover:scale-[1.03]" />
                  </button>
                  {isCurrent && (
                    <span className="absolute left-2 top-2 flex size-6 items-center justify-center rounded-full bg-primary text-primary-foreground">
                      <CheckIcon className="size-3.5" />
                    </span>
                  )}
                  {bulk && (
                    <label className={cn("absolute left-2 top-2 flex size-8 cursor-pointer items-center justify-center rounded-md bg-background/90 shadow-sm transition-opacity", isSelected ? "opacity-100" : "opacity-0 group-hover:opacity-100 focus-within:opacity-100")}>
                      <input type="checkbox" className="size-4 accent-[var(--primary)]" checked={isSelected} onChange={() => toggle(item.url)} aria-label={`Select ${item.name}`} />
                    </label>
                  )}
                  {library && usedCount !== undefined && (
                    <span className="absolute right-2 top-2">
                      <Badge variant={usedCount ? "secondary" : "outline"} className="bg-background/90 shadow-sm">
                        {usedCount ? `Used ${usedCount}×` : "Unused"}
                      </Badge>
                    </span>
                  )}
                  <div className="flex items-center justify-between gap-1 border-t border-border bg-card px-2 py-1.5">
                    <span className="flex min-w-0 flex-col">
                      <span className="truncate text-xs font-medium" title={item.name}>{item.name}</span>
                      <span className="text-[11px] text-muted-foreground">{formatSize(item.size)}</span>
                    </span>
                    <Button type="button" size="icon" variant="ghost" className="size-10 shrink-0 sm:size-7" onClick={() => copy(item.url)}>
                      <CopyIcon className="size-3" />
                      <span className="sr-only">Copy link for {item.name}</span>
                    </Button>
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      </div>

      {filtered.length > visible.length && (
        <Button type="button" variant="outline" size="sm" className="self-center" onClick={() => setLimit((n) => n + PAGE_SIZE)}>
          Show more ({filtered.length - visible.length} more)
        </Button>
      )}

      {details && <MediaDetails item={details} canDelete={canDelete} onClose={() => setDetails(null)} onDelete={() => deleteOne(details)} />}
    </div>
  )
}

function MediaDetails({ item, canDelete, onClose, onDelete }: { item: MediaItem; canDelete: boolean; onClose: () => void; onDelete: () => void }) {
  const [dimensions, setDimensions] = useState<string | null>(null)
  const [deleting, setDeleting] = useState(false)
  const usage = item.usage ?? []

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent className="max-h-[92svh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle className="truncate pr-8">{item.name}</DialogTitle>
          <DialogDescription>Uploaded {formatDate(item.uploadedAt)}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-5 md:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
          <div className="flex items-center justify-center rounded-lg bg-[repeating-conic-gradient(var(--muted)_0_25%,transparent_0_50%)] bg-[length:20px_20px] p-2">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={item.url}
              alt={item.name}
              className="max-h-[55svh] w-auto rounded object-contain"
              onLoad={(e) => setDimensions(`${e.currentTarget.naturalWidth} × ${e.currentTarget.naturalHeight} px`)}
            />
          </div>
          <div className="flex flex-col gap-4 text-sm">
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2">
              <dt className="text-muted-foreground">Size</dt>
              <dd>{formatSize(item.size)}</dd>
              <dt className="text-muted-foreground">Dimensions</dt>
              <dd>{dimensions ?? "…"}</dd>
              <dt className="text-muted-foreground">File</dt>
              <dd className="break-all text-xs">{item.pathname}</dd>
            </dl>
            <div className="flex flex-wrap gap-2">
              <Button type="button" size="sm" variant="outline" onClick={() => copy(item.url)}>
                <CopyIcon data-icon="inline-start" /> Copy link
              </Button>
              <a href={item.url} target="_blank" rel="noopener noreferrer" className="inline-flex h-8 items-center gap-1 rounded-md border border-border px-3 text-[0.8rem] font-medium hover:bg-muted">
                <ExternalLinkIcon className="size-3.5" aria-hidden="true" /> Open original
              </a>
            </div>
            <section className="flex flex-col gap-2">
              <h3 className="font-semibold">Where it&apos;s used</h3>
              {item.usage === undefined ? (
                <p className="text-muted-foreground">Usage information isn&apos;t available right now.</p>
              ) : usage.length ? (
                <ul className="flex flex-col gap-1">
                  {usage.map((use) => (
                    <li key={use.label}>
                      <Link href={use.href} className="text-primary underline-offset-4 hover:underline">
                        {use.label}
                      </Link>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-muted-foreground">Not used on any page, event, album or exhibition. Safe to delete.</p>
              )}
            </section>
          </div>
        </div>
        <DialogFooter>
          {canDelete && (
            <Button
              type="button"
              variant="destructive"
              disabled={deleting}
              onClick={async () => {
                setDeleting(true)
                await onDelete()
                setDeleting(false)
              }}
              className="sm:mr-auto"
            >
              {deleting ? <Loader2Icon className="animate-spin" data-icon="inline-start" /> : <Trash2Icon data-icon="inline-start" />}
              Delete{usage.length ? " (in use)" : ""}
            </Button>
          )}
          <Button type="button" variant="outline" onClick={onClose}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
