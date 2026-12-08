"use client"

import { useMemo, useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import {
  BanIcon,
  CheckIcon,
  CopyIcon,
  DownloadIcon,
  InboxIcon,
  MailIcon,
  MoreHorizontalIcon,
  PencilIcon,
  PhoneIcon,
  SearchIcon,
  ShieldAlertIcon,
  ShieldCheckIcon,
  Trash2Icon,
  UndoIcon,
} from "lucide-react"
import { toast } from "sonner"

import {
  blockSendersAction,
  bulkDeleteMessagesAction,
  bulkSetMessageStatusAction,
  emptySpamAction,
  updateMessageAction,
  type MessageEdit,
} from "@/app/admin/message-actions"
import { SpamFiltersPanel } from "@/components/admin/messages/spam-filters-panel"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import type { MessageFilters } from "@/lib/messages/filters"

export type AdminMessage = {
  id: number
  kind: string
  name: string
  email: string
  phone: string
  topic: string
  message: string
  status: string
  createdAt: string
  spamReason: string | null
}

const STATUS_TABS = [
  { id: "new", label: "Inbox" },
  { id: "handled", label: "Handled" },
  { id: "spam", label: "Spam" },
  { id: "all", label: "All" },
] as const
type StatusTab = (typeof STATUS_TABS)[number]["id"]

const KINDS = [
  { id: "any", label: "All types" },
  { id: "contact", label: "Contact form" },
  { id: "newsletter", label: "Newsletter" },
] as const
type KindFilter = (typeof KINDS)[number]["id"]

function formatDate(iso: string) {
  return new Date(iso).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" })
}

function kindLabel(kind: string) {
  if (kind === "newsletter") return "Newsletter"
  if (kind === "newsletter-unsubscribed") return "Newsletter (unsubscribed)"
  if (kind === "newsletter-spam") return "Newsletter"
  return "Contact"
}

function csvCell(value: string) {
  return /[",\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value
}

function exportCsv(rows: AdminMessage[]) {
  const header = ["Date", "Status", "Type", "Name", "Email", "Phone", "Topic", "Message"]
  const lines = rows.map((m) => [m.createdAt, m.status, kindLabel(m.kind), m.name, m.email, m.phone, m.topic, m.message].map(csvCell).join(","))
  const blob = new Blob([[header.join(","), ...lines].join("\n")], { type: "text/csv;charset=utf-8" })
  const url = URL.createObjectURL(blob)
  const link = document.createElement("a")
  link.href = url
  link.download = `messages-${new Date().toISOString().slice(0, 10)}.csv`
  link.click()
  URL.revokeObjectURL(url)
}

export function MessagesManager({
  messages,
  filters,
  canEdit,
  canDelete,
}: {
  messages: AdminMessage[]
  filters: MessageFilters
  canEdit: boolean
  canDelete: boolean
}) {
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  const [tab, setTab] = useState<StatusTab>("new")
  const [kind, setKind] = useState<KindFilter>("any")
  const [query, setQuery] = useState("")
  const [sort, setSort] = useState<"newest" | "oldest">("newest")
  const [selected, setSelected] = useState<Set<number>>(new Set())
  const [editingId, setEditingId] = useState<number | null>(null)

  const counts = useMemo(
    () => ({
      new: messages.filter((m) => m.status === "new").length,
      handled: messages.filter((m) => m.status === "handled").length,
      spam: messages.filter((m) => m.status === "spam").length,
      all: messages.length,
    }),
    [messages],
  )

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase()
    const rows = messages.filter((m) => {
      if (tab !== "all" && m.status !== tab) return false
      if (kind === "contact" && m.kind !== "contact") return false
      if (kind === "newsletter" && !m.kind.startsWith("newsletter")) return false
      if (q && ![m.name, m.email, m.phone, m.topic, m.message].some((field) => field.toLowerCase().includes(q))) return false
      return true
    })
    return sort === "oldest" ? [...rows].reverse() : rows
  }, [messages, tab, kind, query, sort])

  // Messages still in the inbox or handled that the current filters would catch.
  const suspicious = useMemo(() => messages.filter((m) => m.status !== "spam" && m.spamReason), [messages])

  const visibleIds = visible.map((m) => m.id)
  const selectedVisible = visibleIds.filter((id) => selected.has(id))
  const allSelected = visible.length > 0 && selectedVisible.length === visible.length

  function run(task: () => Promise<{ ok: true; count?: number } | { ok: false; error: string }>, success?: (count?: number) => string) {
    startTransition(async () => {
      const result = await task()
      if (!result.ok) {
        toast.error(result.error)
        return
      }
      if (success) toast.success(success(result.count))
      setSelected(new Set())
      router.refresh()
    })
  }

  const plural = (n: number, word = "message") => `${n} ${word}${n === 1 ? "" : "s"}`

  function setStatus(ids: number[], status: string) {
    const label = status === "spam" ? "moved to Spam" : status === "handled" ? "marked handled" : status === "new" ? "moved to Inbox" : "updated"
    run(() => bulkSetMessageStatusAction(ids, status), () => `${plural(ids.length)} ${label}`)
  }

  function remove(ids: number[]) {
    if (!window.confirm(`Delete ${plural(ids.length)} permanently? This can't be undone.`)) return
    run(() => bulkDeleteMessagesAction(ids), () => `${plural(ids.length)} deleted`)
  }

  function block(ids: number[], scope: "email" | "domain") {
    const target = scope === "domain" ? "domain" : "sender"
    if (!window.confirm(`Block the ${target}${ids.length === 1 ? "" : "s"} of ${plural(ids.length)}? Future submissions will go straight to Spam, and their existing messages will be moved there.`)) return
    run(() => blockSendersAction(ids, scope), (count) => `Blocked. ${plural(count ?? 0)} moved to Spam`)
  }

  function emptySpam() {
    if (!window.confirm(`Permanently delete all ${plural(counts.spam)} in Spam?`)) return
    run(() => emptySpamAction(), (count) => `${plural(count ?? 0)} deleted`)
  }

  function save(id: number, values: MessageEdit) {
    startTransition(async () => {
      const result = await updateMessageAction(id, values)
      if (!result.ok) toast.error(result.error)
      else {
        toast.success("Message updated")
        setEditingId(null)
        router.refresh()
      }
    })
  }

  function toggle(id: number, checked: boolean) {
    setSelected((prev) => {
      const next = new Set(prev)
      if (checked) next.add(id)
      else next.delete(id)
      return next
    })
  }

  function toggleAll(checked: boolean) {
    setSelected((prev) => {
      const next = new Set(prev)
      for (const id of visibleIds) {
        if (checked) next.add(id)
        else next.delete(id)
      }
      return next
    })
  }

  return (
    <div className="flex flex-col gap-4">
      <SpamFiltersPanel filters={filters} canEdit={canEdit} />

      {canEdit && suspicious.length > 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-sm">
          <p className="flex items-center gap-2 text-destructive">
            <ShieldAlertIcon className="size-4 shrink-0" aria-hidden="true" />
            {plural(suspicious.length)} outside Spam match{suspicious.length === 1 ? "es" : ""} your spam filters.
          </p>
          <Button type="button" size="sm" variant="outline" disabled={pending} onClick={() => setStatus(suspicious.map((m) => m.id), "spam")}>
            Move {suspicious.length} to Spam
          </Button>
        </div>
      ) : null}

      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap gap-2" role="tablist" aria-label="Filter messages by status">
          {STATUS_TABS.map((item) => (
            <Button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={tab === item.id}
              size="sm"
              variant={tab === item.id ? "default" : "outline"}
              onClick={() => {
                setTab(item.id)
                setSelected(new Set())
              }}
            >
              {item.label}
              <span className="ml-1.5 tabular-nums opacity-80">{counts[item.id]}</span>
            </Button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <Input
              type="search"
              aria-label="Search messages"
              placeholder="Search name, email, message…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className="w-60 pl-8"
            />
          </div>
          <select
            aria-label="Filter by type"
            value={kind}
            onChange={(e) => setKind(e.target.value as KindFilter)}
            className="h-8 rounded-md border border-input bg-transparent px-2 text-sm"
          >
            {KINDS.map((k) => (
              <option key={k.id} value={k.id}>
                {k.label}
              </option>
            ))}
          </select>
          <select
            aria-label="Sort order"
            value={sort}
            onChange={(e) => setSort(e.target.value as "newest" | "oldest")}
            className="h-8 rounded-md border border-input bg-transparent px-2 text-sm"
          >
            <option value="newest">Newest first</option>
            <option value="oldest">Oldest first</option>
          </select>
          <Button type="button" size="sm" variant="outline" onClick={() => exportCsv(visible)} disabled={visible.length === 0}>
            <DownloadIcon className="size-4" aria-hidden="true" /> Export
          </Button>
          {tab === "spam" && canDelete && counts.spam > 0 ? (
            <Button type="button" size="sm" variant="destructive" onClick={emptySpam} disabled={pending}>
              <Trash2Icon className="size-4" aria-hidden="true" /> Empty spam
            </Button>
          ) : null}
        </div>
      </div>

      {canEdit && visible.length > 0 ? (
        <div className="sticky top-0 z-10 flex flex-wrap items-center gap-2 rounded-lg border border-border bg-card/95 px-3 py-2 backdrop-blur">
          <label className="flex items-center gap-2 text-sm">
            <Checkbox checked={allSelected} indeterminate={selectedVisible.length > 0 && !allSelected} onCheckedChange={(checked) => toggleAll(Boolean(checked))} />
            {selectedVisible.length ? `${selectedVisible.length} selected` : "Select all"}
          </label>
          {selectedVisible.length > 0 ? (
            <div className="flex flex-wrap gap-2 sm:ml-auto">
              {tab !== "handled" ? (
                <Button type="button" size="sm" variant="outline" disabled={pending} onClick={() => setStatus(selectedVisible, "handled")}>
                  <CheckIcon className="size-4" aria-hidden="true" /> Mark handled
                </Button>
              ) : null}
              {tab !== "new" ? (
                <Button type="button" size="sm" variant="outline" disabled={pending} onClick={() => setStatus(selectedVisible, "new")}>
                  <InboxIcon className="size-4" aria-hidden="true" /> {tab === "spam" ? "Not spam" : "Move to Inbox"}
                </Button>
              ) : null}
              {tab !== "spam" ? (
                <Button type="button" size="sm" variant="outline" disabled={pending} onClick={() => setStatus(selectedVisible, "spam")}>
                  <ShieldAlertIcon className="size-4" aria-hidden="true" /> Spam
                </Button>
              ) : null}
              <Button type="button" size="sm" variant="outline" disabled={pending} onClick={() => block(selectedVisible, "email")}>
                <BanIcon className="size-4" aria-hidden="true" /> Block senders
              </Button>
              {canDelete ? (
                <Button type="button" size="sm" variant="destructive" disabled={pending} onClick={() => remove(selectedVisible)}>
                  <Trash2Icon className="size-4" aria-hidden="true" /> Delete
                </Button>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}

      {visible.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border bg-card p-10 text-center text-sm text-muted-foreground">
          {messages.length === 0
            ? "No messages yet. Submissions from the contact form and newsletter signup will appear here."
            : tab === "spam" && !query && kind === "any"
              ? "Spam is empty."
              : tab === "new" && !query && kind === "any"
                ? "Inbox zero. Every message has been handled."
                : "No messages match these filters."}
        </div>
      ) : (
        <ul className="flex flex-col gap-3">
          {visible.map((m) => (
            <li key={m.id} className={`rounded-xl border bg-card p-4 sm:p-5 ${selected.has(m.id) ? "border-primary" : "border-border"}`}>
              <div className="flex items-start gap-3">
                {canEdit ? (
                  <Checkbox className="mt-1" checked={selected.has(m.id)} onCheckedChange={(checked) => toggle(m.id, Boolean(checked))} aria-label={`Select message from ${m.name || m.email}`} />
                ) : null}
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="truncate text-base font-semibold text-foreground">{m.name || m.email}</h2>
                        {m.status === "spam" ? (
                          <Badge variant="destructive">Spam</Badge>
                        ) : (
                          <Badge variant={m.status === "new" ? "default" : "secondary"}>{m.status === "new" ? "New" : "Handled"}</Badge>
                        )}
                        <Badge variant="outline">{kindLabel(m.kind)}</Badge>
                        {m.topic && !m.kind.startsWith("newsletter") ? <Badge variant="outline">{m.topic}</Badge> : null}
                      </div>
                      <p className="mt-1 text-xs text-muted-foreground">{formatDate(m.createdAt)}</p>
                      {m.spamReason ? (
                        <p className={`mt-1 flex items-center gap-1.5 text-xs ${m.status === "spam" ? "text-muted-foreground" : "text-destructive"}`}>
                          <ShieldAlertIcon className="size-3.5" aria-hidden="true" />
                          {m.status === "spam" ? m.spamReason : `Looks like spam: ${m.spamReason}`}
                        </p>
                      ) : null}
                    </div>

                    {canEdit ? (
                      <div className="flex flex-wrap gap-2">
                        {m.status === "spam" ? (
                          <Button type="button" size="sm" variant="outline" disabled={pending} onClick={() => setStatus([m.id], "new")}>
                            <ShieldCheckIcon className="size-4" aria-hidden="true" /> Not spam
                          </Button>
                        ) : m.status === "new" ? (
                          <Button type="button" size="sm" variant="outline" disabled={pending} onClick={() => setStatus([m.id], "handled")}>
                            <CheckIcon className="size-4" aria-hidden="true" /> Mark handled
                          </Button>
                        ) : (
                          <Button type="button" size="sm" variant="outline" disabled={pending} onClick={() => setStatus([m.id], "new")}>
                            <UndoIcon className="size-4" aria-hidden="true" /> Mark new
                          </Button>
                        )}
                        <DropdownMenu>
                          <DropdownMenuTrigger render={<Button type="button" size="sm" variant="ghost" disabled={pending} />}>
                            <MoreHorizontalIcon className="size-4" aria-hidden="true" />
                            <span className="sr-only">More actions for message from {m.name || m.email}</span>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end" className="w-52">
                            <DropdownMenuItem onClick={() => setEditingId(m.id)}>
                              <PencilIcon className="size-4" /> Edit details
                            </DropdownMenuItem>
                            <DropdownMenuItem
                              onClick={() => {
                                void navigator.clipboard.writeText(m.email).then(() => toast.success("Email copied"))
                              }}
                            >
                              <CopyIcon className="size-4" /> Copy email
                            </DropdownMenuItem>
                            <DropdownMenuSeparator />
                            {m.status !== "spam" ? (
                              <DropdownMenuItem onClick={() => setStatus([m.id], "spam")}>
                                <ShieldAlertIcon className="size-4" /> Mark as spam
                              </DropdownMenuItem>
                            ) : null}
                            <DropdownMenuItem onClick={() => block([m.id], "email")}>
                              <BanIcon className="size-4" /> Block this sender
                            </DropdownMenuItem>
                            <DropdownMenuItem onClick={() => block([m.id], "domain")}>
                              <BanIcon className="size-4" /> Block @{m.email.split("@").pop()}
                            </DropdownMenuItem>
                            {canDelete ? (
                              <>
                                <DropdownMenuSeparator />
                                <DropdownMenuItem variant="destructive" onClick={() => remove([m.id])}>
                                  <Trash2Icon className="size-4" /> Delete
                                </DropdownMenuItem>
                              </>
                            ) : null}
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </div>
                    ) : null}
                  </div>

                  {editingId === m.id ? (
                    <EditMessageForm message={m} pending={pending} onCancel={() => setEditingId(null)} onSave={(values) => save(m.id, values)} />
                  ) : (
                    <>
                      {m.message ? <p className="mt-3 whitespace-pre-wrap text-pretty text-sm leading-relaxed text-foreground">{m.message}</p> : null}
                      <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-sm">
                        <a href={`mailto:${m.email}`} className="inline-flex items-center gap-1.5 text-primary hover:underline">
                          <MailIcon className="size-4" aria-hidden="true" /> {m.email}
                        </a>
                        {m.phone ? (
                          <a href={`tel:${m.phone}`} className="inline-flex items-center gap-1.5 text-primary hover:underline">
                            <PhoneIcon className="size-4" aria-hidden="true" /> {m.phone}
                          </a>
                        ) : null}
                      </div>
                    </>
                  )}
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function EditMessageForm({
  message,
  pending,
  onCancel,
  onSave,
}: {
  message: AdminMessage
  pending: boolean
  onCancel: () => void
  onSave: (values: MessageEdit) => void
}) {
  const [values, setValues] = useState<MessageEdit>({
    name: message.name,
    email: message.email,
    phone: message.phone,
    topic: message.topic,
    message: message.message,
  })
  const field = (key: keyof MessageEdit) => ({
    id: `edit-${message.id}-${key}`,
    value: values[key],
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setValues((prev) => ({ ...prev, [key]: e.target.value })),
  })

  return (
    <form
      className="mt-4 flex flex-col gap-3 rounded-lg border border-border bg-muted/30 p-4"
      onSubmit={(e) => {
        e.preventDefault()
        onSave(values)
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`edit-${message.id}-name`}>Name</Label>
          <Input {...field("name")} />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`edit-${message.id}-email`}>Email</Label>
          <Input type="email" required {...field("email")} />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`edit-${message.id}-phone`}>Phone</Label>
          <Input type="tel" {...field("phone")} />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`edit-${message.id}-topic`}>Topic</Label>
          <Input {...field("topic")} />
        </div>
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`edit-${message.id}-message`}>Message</Label>
        <Textarea rows={5} {...field("message")} />
      </div>
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={pending}>
          {pending ? "Saving…" : "Save changes"}
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={onCancel} disabled={pending}>
          Cancel
        </Button>
      </div>
    </form>
  )
}
