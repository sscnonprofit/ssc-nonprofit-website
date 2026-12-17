"use client"

import { useEffect, useRef, useState, useTransition } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import {
  ArrowLeftIcon,
  CheckIcon,
  CloudIcon,
  CopyIcon,
  EyeIcon,
  FullscreenIcon,
  HistoryIcon,
  KeyboardIcon,
  LayersIcon,
  LinkIcon,
  Loader2Icon,
  MonitorIcon,
  MoreHorizontalIcon,
  Redo2Icon,
  SaveIcon,
  SlidersHorizontalIcon,
  SmartphoneIcon,
  TabletIcon,
  Trash2Icon,
  TriangleAlertIcon,
  Undo2Icon,
  UploadCloudIcon,
  XIcon,
} from "lucide-react"
import { toast } from "sonner"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet"
import {
  deleteBuilderPageAction,
  duplicateBuilderPageAction,
  publishBuilderPageAction,
  saveBuilderDraftAction,
  unpublishBuilderPageAction,
} from "@/app/admin/builder-actions"
import { sanitizeDoc } from "@/lib/builder/registry"
import type { BuilderDoc } from "@/lib/builder/schema"
import { cn } from "@/lib/utils"

import { Canvas, type Device } from "./canvas"
import { Inspector } from "./inspector"
import { LeftPanel, type LeftTab } from "./left-panel"
import { useBuilder } from "./use-builder"

export type RevisionSummary = { id: number; note: string | null; createdAt: string; content: unknown }
type SaveState = "saved" | "pending" | "saving" | "error"

function isTyping(target: EventTarget | null) {
  const el = target as HTMLElement | null
  return Boolean(el && (el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName)))
}

export function BuilderEditor({
  slug,
  initialDoc,
  status,
  hasDraft,
  canPublish,
  themeVars,
  revisions,
}: {
  slug: string
  initialDoc: BuilderDoc
  status: string
  hasDraft: boolean
  canPublish: boolean
  themeVars: Record<string, string>
  revisions: RevisionSummary[]
}) {
  const router = useRouter()
  const builder = useBuilder(initialDoc)
  const { doc } = builder
  const [device, setDevice] = useState<Device>("mobile")
  const [leftTab, setLeftTab] = useState<LeftTab>(initialDoc.sections.length ? "layers" : "add")
  const [insertAt, setInsertAt] = useState<number | null>(null)
  const [saveState, setSaveState] = useState<SaveState>("saved")
  const [unpublished, setUnpublished] = useState(hasDraft || status !== "published")
  const [historyOpen, setHistoryOpen] = useState(false)
  const [shortcutsOpen, setShortcutsOpen] = useState(false)
  const [focusMode, setFocusMode] = useState(false)
  const [sectionsSheetOpen, setSectionsSheetOpen] = useState(false)
  const [inspectorSheetOpen, setInspectorSheetOpen] = useState(false)
  const [busy, startTransition] = useTransition()
  const lastSaved = useRef(JSON.stringify(initialDoc))
  const latest = useRef(doc)
  const saveQueue = useRef<Promise<boolean>>(Promise.resolve(true))
  const publishing = useRef(false)
  const importRef = useRef<HTMLInputElement>(null)
  latest.current = doc

  function persist(snapshot = false, note?: string) {
    const task = saveQueue.current.then(async () => {
      if (publishing.current) return false
      const savedDoc = latest.current
      const json = JSON.stringify(savedDoc)
      if (!snapshot && json === lastSaved.current) {
        setSaveState("saved")
        return true
      }
      setSaveState("saving")
      try {
        const res = await saveBuilderDraftAction(slug, savedDoc, { snapshot, note })
        if (!res.ok) throw new Error(res.error)
        lastSaved.current = json
        setUnpublished(true)
        const changedDuringSave = JSON.stringify(latest.current) !== json
        setSaveState(changedDuringSave ? "pending" : "saved")
        if (changedDuringSave) void persist()
        return true
      } catch (error) {
        setSaveState("error")
        toast.error(error instanceof Error ? error.message : "Could not save")
        return false
      }
    })
    saveQueue.current = task
    return task
  }

  useEffect(() => {
    if (JSON.stringify(doc) === lastSaved.current) {
      setSaveState("saved")
      return
    }
    setSaveState("pending")
    const timer = setTimeout(() => void persist(), 1200)
    return () => clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc])

  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (JSON.stringify(latest.current) !== lastSaved.current) e.preventDefault()
    }
    window.addEventListener("beforeunload", warn)
    return () => window.removeEventListener("beforeunload", warn)
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey
      if (mod && e.key.toLowerCase() === "s") {
        e.preventDefault()
        void persist(true, "Saved version").then((ok) => ok && (toast.success("Version saved"), router.refresh()))
        return
      }
      if (isTyping(e.target)) return
      if (mod && e.key.toLowerCase() === "z") {
        e.preventDefault()
        if (e.shiftKey) builder.redo()
        else builder.undo()
      } else if (mod && e.key.toLowerCase() === "y") {
        e.preventDefault()
        builder.redo()
      } else if (mod && e.key.toLowerCase() === "d" && builder.selectedId) {
        e.preventDefault()
        builder.duplicate(builder.selectedId)
      } else if ((e.key === "Delete" || e.key === "Backspace") && builder.selectedId) {
        e.preventDefault()
        builder.remove(builder.selectedId)
      } else if (e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown") && builder.selectedId) {
        e.preventDefault()
        builder.move(builder.selectedId, e.key === "ArrowUp" ? -1 : 1)
      } else if (e.key === "?" && !isTyping(e.target)) {
        e.preventDefault()
        setShortcutsOpen(true)
      } else if (e.key === "Escape") {
        builder.select(null)
        setShortcutsOpen(false)
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  })

  function openInsert(index: number) {
    setInsertAt(index)
    setLeftTab("add")
    if (!window.matchMedia("(min-width: 1024px)").matches) setSectionsSheetOpen(true)
  }

  async function openPreview() {
    const preview = window.open("about:blank", "_blank")
    if (preview) preview.opener = null
    const ok = await persist()
    if (ok && preview) preview.location.replace(`/api/admin/preview?path=${encodeURIComponent(`/${slug}`)}`)
    else {
      preview?.close()
      if (ok) toast.error("Allow popups to open the draft preview")
    }
  }

  async function copyPreviewLink() {
    const ok = await persist()
    if (!ok) return
    const path = `/api/admin/preview?path=${encodeURIComponent(`/${slug}`)}`
    await navigator.clipboard.writeText(`${window.location.origin}${path}`)
    toast.success("Preview link copied")
  }

  function publish() {
    if (publishing.current) return
    publishing.current = true
    startTransition(async () => {
      try {
        await saveQueue.current
        const publishedDoc = latest.current
        const res = await publishBuilderPageAction(slug, publishedDoc)
        if (!res.ok) throw new Error(res.error)
        const json = JSON.stringify(publishedDoc)
        lastSaved.current = json
        const changedDuringPublish = JSON.stringify(latest.current) !== json
        setSaveState(changedDuringPublish ? "pending" : "saved")
        setUnpublished(changedDuringPublish)
        toast.success("Page published", { action: { label: "View", onClick: () => window.open(`/${slug}`, "_blank", "noopener,noreferrer") } })
        router.refresh()
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "Could not publish")
      } finally {
        publishing.current = false
        if (JSON.stringify(latest.current) !== lastSaved.current) void persist()
      }
    })
  }

  function exportPage() {
    const url = URL.createObjectURL(new Blob([JSON.stringify(latest.current, null, 2)], { type: "application/json" }))
    const link = document.createElement("a")
    link.href = url
    link.download = `${slug}-page.json`
    link.click()
    URL.revokeObjectURL(url)
  }

  async function importPage(file: File) {
    try {
      if (file.size > 1_000_000) throw new Error("Page exports must be under 1 MB")
      const raw = JSON.parse(await file.text())
      if (raw?.kind !== "builder" || !Array.isArray(raw.sections)) throw new Error("Choose a valid builder page export")
      const imported = sanitizeDoc(raw)
      if (!window.confirm("Replace this draft with the imported page? You can undo this change.")) return
      builder.commit(imported, null)
      toast.success("Page imported into draft. Review before publishing.")
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not import page")
    }
  }

  function run(action: () => Promise<{ ok: boolean; error?: string; data?: { slug: string } }>, done: (data?: { slug: string }) => void) {
    startTransition(async () => {
      const res = await action()
      if (!res.ok) return void toast.error(res.error ?? "Something went wrong")
      done(res.data)
    })
  }

  const saveLabel = { saved: "Saved", pending: "Unsaved changes", saving: "Saving...", error: "Save failed" }[saveState]
  const SaveStatusIcon = { saved: CheckIcon, pending: CloudIcon, saving: Loader2Icon, error: TriangleAlertIcon }[saveState]
  const devices = [
    { value: "desktop" as const, label: "Desktop", icon: MonitorIcon },
    { value: "tablet" as const, label: "Tablet", icon: TabletIcon },
    { value: "mobile" as const, label: "Mobile", icon: SmartphoneIcon },
  ]

  return (
    <div className="flex h-dvh flex-col bg-background text-foreground">
      <input ref={importRef} type="file" accept="application/json,.json" className="hidden" aria-label="Import page JSON" onChange={(event) => {
        const file = event.target.files?.[0]
        if (file) void importPage(file)
        event.target.value = ""
      }} />
      <header className="flex h-14 shrink-0 items-center gap-2 border-b border-border px-3">
        <Button variant="ghost" size="icon" className="size-8" nativeButton={false} render={<Link href="/admin" />}>
          <ArrowLeftIcon className="size-4" />
          <span className="sr-only">Back to pages</span>
        </Button>
        <div className="flex min-w-0 flex-col">
          <span className="truncate text-sm font-semibold">{doc.title || "Untitled page"}</span>
          <span className="truncate font-mono text-[11px] text-muted-foreground">/{slug}</span>
        </div>
        <Badge variant={unpublished ? "secondary" : "default"} className="ml-1 hidden sm:inline-flex">
          {status !== "published" ? "Draft" : unpublished ? "Unpublished changes" : "Live"}
        </Badge>
        <span
          className={cn("ml-1 hidden items-center gap-1 text-xs text-muted-foreground md:flex", saveState === "error" && "text-destructive")}
          aria-live="polite"
        >
          <SaveStatusIcon className={cn("size-3.5", saveState === "saving" && "animate-spin")} />
          {saveLabel}
        </span>

        <div className="ml-auto flex items-center gap-1">
          <Button variant="ghost" size="icon" className="size-8" disabled={!builder.canUndo} onClick={builder.undo} title="Undo (Ctrl+Z)">
            <Undo2Icon className="size-4" />
            <span className="sr-only">Undo</span>
          </Button>
          <Button variant="ghost" size="icon" className="size-8" disabled={!builder.canRedo} onClick={builder.redo} title="Redo (Ctrl+Shift+Z)">
            <Redo2Icon className="size-4" />
            <span className="sr-only">Redo</span>
          </Button>
          <div role="radiogroup" aria-label="Preview device" className="mx-1 hidden rounded-lg bg-muted p-0.5 sm:flex">
            {devices.map(({ value, label, icon: Icon }) => (
              <button
                key={value}
                type="button"
                role="radio"
                aria-checked={device === value}
                title={label}
                onClick={() => setDevice(value)}
                className={cn("flex size-7 items-center justify-center rounded-md text-muted-foreground", device === value && "bg-background text-foreground shadow-sm")}
              >
                <Icon className="size-4" />
                <span className="sr-only">{label}</span>
              </button>
            ))}
          </div>
          <Button variant="ghost" size="sm" className="hidden sm:inline-flex" onClick={() => setHistoryOpen(true)}>
            <HistoryIcon className="size-4" />
            <span className="hidden lg:inline">History</span>
            <span className="sr-only lg:hidden">History</span>
          </Button>
          <Button variant="ghost" size="sm" className="hidden sm:inline-flex" onClick={() => void openPreview()}>
            <EyeIcon className="size-4" />
            <span className="hidden lg:inline">Preview</span>
            <span className="sr-only lg:hidden">Preview</span>
          </Button>
          <Button variant="ghost" size="icon" className="hidden size-8 md:inline-flex" onClick={() => setFocusMode((value) => !value)} title={focusMode ? "Exit focus mode" : "Focus mode"}>
            {focusMode ? <XIcon className="size-4" /> : <FullscreenIcon className="size-4" />}
            <span className="sr-only">{focusMode ? "Exit focus mode" : "Focus mode"}</span>
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger render={<Button variant="ghost" size="icon" className="size-8" />}>
              <MoreHorizontalIcon className="size-4" />
              <span className="sr-only">More page actions</span>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-52">
              <DropdownMenuGroup className="sm:hidden">
                <DropdownMenuItem onClick={() => void openPreview()}>
                  <EyeIcon className="size-4" />
                  Preview draft
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => void copyPreviewLink()}>
                  <LinkIcon className="size-4" />
                  Copy preview link
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => setHistoryOpen(true)}>
                  <HistoryIcon className="size-4" />
                  Version history
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => setShortcutsOpen(true)}>
                  <KeyboardIcon className="size-4" />
                  Keyboard shortcuts
                </DropdownMenuItem>
              </DropdownMenuGroup>
              <DropdownMenuSeparator className="sm:hidden" />
              <DropdownMenuGroup>
                <DropdownMenuItem
                  onClick={() => void persist(true, "Saved version").then((ok) => ok && (toast.success("Version saved"), router.refresh()))}
                >
                  <CheckIcon className="size-4" />
                  Save version
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => run(() => duplicateBuilderPageAction(slug), (d) => d && router.push(`/admin/builder/${d.slug}`))}>
                  <CopyIcon className="size-4" />
                  Duplicate page
                </DropdownMenuItem>
                <DropdownMenuItem onClick={exportPage}>Export page JSON</DropdownMenuItem>
                <DropdownMenuItem onClick={() => importRef.current?.click()} disabled={busy}>Import page JSON</DropdownMenuItem>
              </DropdownMenuGroup>
              {canPublish && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuGroup>
                    {status === "published" && (
                      <DropdownMenuItem
                        onClick={() =>
                          run(
                            () => unpublishBuilderPageAction(slug),
                            () => {
                              toast.success("Page taken offline")
                              router.refresh()
                            },
                          )
                        }
                      >
                        <UploadCloudIcon className="size-4 rotate-180" />
                        Unpublish
                      </DropdownMenuItem>
                    )}
                    <DropdownMenuItem
                      variant="destructive"
                      onClick={() => {
                        if (!confirm(`Delete "${doc.title}"? This removes the page and its history.`)) return
                        run(
                          () => deleteBuilderPageAction(slug),
                          () => {
                            lastSaved.current = JSON.stringify(latest.current)
                            toast.success("Page deleted")
                            router.push("/admin")
                          },
                        )
                      }}
                    >
                      <Trash2Icon className="size-4" />
                      Delete page
                    </DropdownMenuItem>
                  </DropdownMenuGroup>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
          {canPublish ? (
            <Button size="sm" onClick={publish} disabled={busy}>
              {busy ? <Loader2Icon className="size-4 animate-spin" /> : <UploadCloudIcon className="size-4" />}
              Publish
            </Button>
          ) : (
            <Button size="sm" variant="outline" disabled title="Only admins can publish">
              Publish (admin)
            </Button>
          )}
        </div>
      </header>

      <div className="flex min-h-0 flex-1">
        {!focusMode && (
          <aside className="hidden w-72 shrink-0 border-r border-border lg:block" aria-label="Sections and page settings">
            <LeftPanel builder={builder} slug={slug} tab={leftTab} setTab={setLeftTab} insertAt={insertAt} setInsertAt={setInsertAt} />
          </aside>
        )}
        <main className="min-w-0 flex-1 overflow-y-auto bg-muted/60" aria-label="Page canvas">
          <div className="sticky top-0 z-40 hidden justify-end border-b border-border bg-background p-2 lg:flex xl:hidden">
            <Button variant="outline" disabled={!builder.selectedId} onClick={() => setInspectorSheetOpen(true)}>
              <SlidersHorizontalIcon data-icon="inline-start" />
              {builder.selectedId ? "Edit selected section" : "Select a section to edit"}
            </Button>
          </div>
          <Canvas builder={builder} device={device} themeVars={themeVars} onInsert={openInsert} />
        </main>
        {!focusMode && (
          <aside className="hidden w-80 shrink-0 border-l border-border xl:block" aria-label="Section inspector">
            <Inspector builder={builder} />
          </aside>
        )}
      </div>

      <nav
        aria-label="Builder tools"
        className="flex shrink-0 flex-col gap-2 border-t border-border bg-background p-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] lg:hidden"
      >
        <div className="flex items-center justify-between gap-2 px-1 text-sm text-muted-foreground" role="status" aria-live="polite">
          <span className="flex items-center gap-2"><SaveStatusIcon className={cn("size-4", saveState === "saving" && "animate-spin")} />{saveLabel}</span>
          <span>{doc.sections.length} sections</span>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <Button variant="outline" className="h-11" onClick={() => setSectionsSheetOpen(true)}>
            <LayersIcon className="size-4" />
            Sections
          </Button>
          <Button
            variant={builder.selectedId ? "default" : "outline"}
            className="h-11 xl:hidden"
            disabled={!builder.selectedId}
            onClick={() => setInspectorSheetOpen(true)}
          >
            <SlidersHorizontalIcon className="size-4" />
            {builder.selectedId ? "Edit section" : "Select a section"}
          </Button>
        </div>
        <div className="flex items-center gap-1 rounded-lg bg-muted p-1" role="radiogroup" aria-label="Preview device">
          {devices.map(({ value, label, icon: Icon }) => (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={device === value}
              onClick={() => setDevice(value)}
              className={cn("flex min-h-10 flex-1 items-center justify-center gap-1.5 rounded-md text-xs font-medium text-muted-foreground", device === value && "bg-background text-foreground shadow-sm")}
            >
              <Icon className="size-4" />
              {label}
            </button>
          ))}
        </div>
        <div className="grid grid-cols-2 gap-2">
          <Button variant="outline" className="h-11" onClick={() => void persist(true, "Saved version")}>
            <SaveIcon className="size-4" />
            Save version
          </Button>
          <Button variant="outline" className="h-11" onClick={() => void openPreview()}>
            <EyeIcon className="size-4" />
            Preview
          </Button>
        </div>
      </nav>

      <Sheet open={sectionsSheetOpen} onOpenChange={setSectionsSheetOpen}>
        <SheetContent side="left" className="w-full max-w-sm gap-0 p-0 sm:max-w-sm">
          <SheetHeader className="border-b border-border">
            <SheetTitle>Sections</SheetTitle>
            <SheetDescription className="sr-only">Add, reorder, and configure page sections</SheetDescription>
          </SheetHeader>
          <div className="min-h-0 flex-1">
            <LeftPanel builder={builder} slug={slug} tab={leftTab} setTab={setLeftTab} insertAt={insertAt} setInsertAt={setInsertAt} />
          </div>
        </SheetContent>
      </Sheet>

      <Sheet open={inspectorSheetOpen && Boolean(builder.selectedId)} onOpenChange={setInspectorSheetOpen}>
        <SheetContent side="bottom" className="max-h-[85dvh] gap-0 rounded-t-xl p-0">
          <SheetHeader className="border-b border-border">
            <SheetTitle>Edit section</SheetTitle>
            <SheetDescription className="sr-only">Change the selected section&apos;s content and design</SheetDescription>
          </SheetHeader>
          <div className="min-h-0 flex-1 overflow-y-auto">
            <Inspector builder={builder} />
          </div>
        </SheetContent>
      </Sheet>

      <Dialog open={shortcutsOpen} onOpenChange={setShortcutsOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Keyboard shortcuts</DialogTitle>
            <DialogDescription>Speed up common editing actions without leaving the canvas.</DialogDescription>
          </DialogHeader>
          <div className="grid grid-cols-1 gap-2 text-sm">
            {[
              ["Save version", "Ctrl / Cmd + S"],
              ["Undo", "Ctrl / Cmd + Z"],
              ["Redo", "Ctrl / Cmd + Shift + Z"],
              ["Duplicate section", "Ctrl / Cmd + D"],
              ["Move section", "Alt + Arrow Up / Down"],
              ["Delete section", "Delete / Backspace"],
              ["Show shortcuts", "?"],
            ].map(([label, shortcut]) => (
              <div key={label} className="flex items-center justify-between gap-4 rounded-lg border border-border bg-muted/40 px-3 py-2.5">
                <span>{label}</span>
                <kbd className="rounded border border-border bg-background px-2 py-1 font-mono text-xs text-muted-foreground">{shortcut}</kbd>
              </div>
            ))}
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={historyOpen} onOpenChange={setHistoryOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Version history</DialogTitle>
            <DialogDescription>Restoring loads a version into the editor. You can undo it or publish when ready.</DialogDescription>
          </DialogHeader>
          {revisions.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">No saved versions yet. Press Ctrl+S to save one.</p>
          ) : (
            <ul className="flex max-h-96 flex-col divide-y divide-border overflow-y-auto">
              {revisions.map((rev) => (
                <li key={rev.id} className="flex items-center justify-between gap-3 py-3">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">{rev.note || "Saved"}</p>
                    <p className="text-xs text-muted-foreground">
                      {new Date(rev.createdAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}
                    </p>
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      builder.commit(sanitizeDoc(rev.content), null)
                      setHistoryOpen(false)
                      toast.success("Version restored to the editor")
                    }}
                  >
                    Restore
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </DialogContent>
      </Dialog>
    </div>
  )
}
