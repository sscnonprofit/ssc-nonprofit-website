"use client"

import { useMemo, useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { DownloadIcon, EyeIcon, FlaskConicalIcon, MailIcon, SearchIcon, SendIcon, UserMinusIcon, UsersIcon } from "lucide-react"
import { toast } from "sonner"

import {
  previewAnnouncementAction,
  sendAnnouncementAction,
  sendTestAnnouncementAction,
  unsubscribeSubscriberAction,
  type AnnouncementInput,
} from "@/app/admin/subscriber-actions"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import type { AnnouncementHistory, AudienceOption, SubscriberRow } from "@/lib/email/subscribers"

const STATUS_LABEL: Record<SubscriberRow["status"], string> = { active: "Active", pending: "Awaiting confirmation", unsubscribed: "Unsubscribed" }
const selectClass =
  "h-10 w-full rounded-md border border-input bg-background px-3 text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"

function formatDate(iso: string | null) {
  if (!iso) return "—"
  return new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "America/Chicago" })
}

function csvCell(value: string) {
  return /[",\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value
}

function newSendId() {
  return typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`
}

const EMPTY: AnnouncementInput = { subject: "", heading: "", message: "", buttonLabel: "", buttonUrl: "" }

export function SubscribersPanel({
  subscribers,
  audiences,
  history,
  adminEmail,
  emailConfigured,
}: {
  subscribers: SubscriberRow[]
  audiences: AudienceOption[]
  history: AnnouncementHistory[]
  adminEmail: string
  emailConfigured: boolean
}) {
  const router = useRouter()
  const [pending, startTransition] = useTransition()

  /* ----------------------------- Subscriber list ----------------------------- */
  const [query, setQuery] = useState("")
  const [statusFilter, setStatusFilter] = useState<"all" | SubscriberRow["status"]>("active")
  const [listFilter, setListFilter] = useState("all")
  const lists = useMemo(() => Array.from(new Set(subscribers.map((row) => row.list))).sort(), [subscribers])
  const visible = subscribers.filter(
    (row) =>
      (statusFilter === "all" || row.status === statusFilter) &&
      (listFilter === "all" || row.list === listFilter) &&
      `${row.email} ${row.name}`.toLowerCase().includes(query.trim().toLowerCase()),
  )
  const uniqueActive = new Set(subscribers.filter((row) => row.status === "active").map((row) => row.email)).size
  const pendingCount = subscribers.filter((row) => row.status === "pending").length
  const unsubscribedCount = new Set(subscribers.filter((row) => row.status === "unsubscribed").map((row) => row.email)).size

  function exportCsv() {
    const header = ["Email", "Name", "List", "Status", "Subscribed", "Last digest sent"]
    const lines = visible.map((row) =>
      [row.email, row.name, row.list, STATUS_LABEL[row.status], row.subscribedAt.slice(0, 10), row.lastSentAt?.slice(0, 10) ?? ""].map(csvCell).join(","),
    )
    const blob = new Blob([[header.join(","), ...lines].join("\n")], { type: "text/csv;charset=utf-8" })
    const url = URL.createObjectURL(blob)
    const link = document.createElement("a")
    link.href = url
    link.download = `ssc-subscribers-${new Date().toISOString().slice(0, 10)}.csv`
    link.click()
    URL.revokeObjectURL(url)
  }

  function unsubscribe(email: string) {
    if (!window.confirm(`Remove ${email} from every SSC email list? They can sign up again later.`)) return
    startTransition(async () => {
      const result = await unsubscribeSubscriberAction(email)
      if (!result.ok) toast.error(result.error)
      else {
        toast.success(`${email} was unsubscribed`)
        router.refresh()
      }
    })
  }

  /* -------------------------------- Composer -------------------------------- */
  const [draft, setDraft] = useState<AnnouncementInput>(EMPTY)
  const [audience, setAudience] = useState(audiences[0]?.id ?? "all")
  const [testTo, setTestTo] = useState(adminEmail)
  const [preview, setPreview] = useState<{ html: string; subject: string } | null>(null)
  const [confirming, setConfirming] = useState(false)
  const [sendId, setSendId] = useState(newSendId)
  const selectedAudience = audiences.find((option) => option.id === audience)
  const recipientCount = selectedAudience?.count ?? 0
  const update = (patch: Partial<AnnouncementInput>) => setDraft((current) => ({ ...current, ...patch }))

  function showPreview() {
    startTransition(async () => {
      const result = await previewAnnouncementAction(draft)
      if (!result.ok) toast.error(result.error)
      else setPreview({ html: result.html, subject: result.subject })
    })
  }

  function sendTest() {
    startTransition(async () => {
      const result = await sendTestAnnouncementAction(draft, testTo)
      if (!result.ok) toast.error(result.error)
      else toast.success(`Test sent to ${result.sentTo.join(", ")}`)
    })
  }

  function sendForReal() {
    startTransition(async () => {
      const result = await sendAnnouncementAction(draft, audience, recipientCount, sendId)
      setConfirming(false)
      if (!result.ok) {
        toast.error(result.error)
        router.refresh()
        return
      }
      if (result.failed) {
        toast.warning(`Sent to ${result.sent}. ${result.failed} failed: ${result.failedEmails.join(", ")}`)
      } else {
        toast.success(`Announcement sent to ${result.sent} subscriber${result.sent === 1 ? "" : "s"}`)
        setDraft(EMPTY)
        setSendId(newSendId())
      }
      router.refresh()
    })
  }

  return (
    <div className="flex flex-col gap-6" id="subscribers">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <UsersIcon className="size-5" aria-hidden="true" /> Email subscribers
          </CardTitle>
          <CardDescription>Everyone who signed up for calendar emails or the website newsletter. Only admins can see this list.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-5">
          <dl className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            {[
              { label: "Active subscribers", value: uniqueActive, hint: "Unique email addresses" },
              { label: "Awaiting confirmation", value: pendingCount, hint: "Calendar signups not yet confirmed" },
              { label: "Unsubscribed", value: unsubscribedCount, hint: "Never emailed again" },
            ].map((stat) => (
              <div key={stat.label} className="rounded-xl border border-border bg-muted/40 p-4">
                <dt className="text-sm text-muted-foreground">{stat.label}</dt>
                <dd className="mt-1 text-2xl font-semibold tabular-nums">{stat.value}</dd>
                <dd className="text-xs text-muted-foreground">{stat.hint}</dd>
              </div>
            ))}
          </dl>

          <div className="grid gap-2 sm:grid-cols-[1fr_auto_auto_auto]">
            <div className="relative">
              <SearchIcon className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
              <Input type="search" aria-label="Search subscribers" placeholder="Search by email or name…" value={query} onChange={(e) => setQuery(e.target.value)} className="pl-9" />
            </div>
            <select aria-label="Filter by status" className={selectClass} value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)}>
              <option value="all">All statuses</option>
              <option value="active">Active</option>
              <option value="pending">Awaiting confirmation</option>
              <option value="unsubscribed">Unsubscribed</option>
            </select>
            <select aria-label="Filter by list" className={selectClass} value={listFilter} onChange={(e) => setListFilter(e.target.value)}>
              <option value="all">All lists</option>
              {lists.map((list) => (
                <option key={list} value={list}>
                  {list}
                </option>
              ))}
            </select>
            <Button type="button" variant="outline" onClick={exportCsv} disabled={!visible.length}>
              <DownloadIcon data-icon="inline-start" /> Export CSV
            </Button>
          </div>

          <p role="status" className="text-sm text-muted-foreground">
            Showing {visible.length} of {subscribers.length} signups
          </p>

          {visible.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
              {subscribers.length === 0 ? "No one has subscribed yet. Signups from the calendar and newsletter forms will appear here." : "No subscribers match these filters."}
            </div>
          ) : (
            <div className="max-h-[480px] overflow-auto rounded-xl border border-border">
              <table className="w-full text-left text-sm">
                <thead className="sticky top-0 bg-muted text-xs uppercase tracking-wide text-muted-foreground">
                  <tr>
                    <th scope="col" className="px-3 py-2 font-medium">Email</th>
                    <th scope="col" className="px-3 py-2 font-medium">List</th>
                    <th scope="col" className="px-3 py-2 font-medium">Status</th>
                    <th scope="col" className="px-3 py-2 font-medium">Subscribed</th>
                    <th scope="col" className="px-3 py-2 font-medium"><span className="sr-only">Actions</span></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {visible.map((row) => (
                    <tr key={row.key}>
                      <td className="px-3 py-2">
                        <a href={`mailto:${row.email}`} className="font-medium hover:underline">{row.email}</a>
                        {row.name ? <div className="text-xs text-muted-foreground">{row.name}</div> : null}
                      </td>
                      <td className="px-3 py-2">{row.list}</td>
                      <td className="px-3 py-2">
                        <Badge variant={row.status === "active" ? "default" : row.status === "pending" ? "secondary" : "outline"}>{STATUS_LABEL[row.status]}</Badge>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-muted-foreground">{formatDate(row.subscribedAt)}</td>
                      <td className="px-3 py-2 text-right">
                        {row.status !== "unsubscribed" ? (
                          <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={() => unsubscribe(row.email)} aria-label={`Unsubscribe ${row.email}`}>
                            <UserMinusIcon className="size-4" aria-hidden="true" />
                          </Button>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <MailIcon className="size-5" aria-hidden="true" /> Send an email to subscribers
          </CardTitle>
          <CardDescription>
            Each person gets their own copy with an unsubscribe link. Pending and unsubscribed addresses are never emailed, and anyone on more than one list gets only one copy.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-6">
          {!emailConfigured && (
            <Alert>
              <MailIcon />
              <AlertTitle>Email isn&apos;t configured</AlertTitle>
              <AlertDescription>Add RESEND_API_KEY to the project&apos;s environment variables to enable sending. You can still write and preview messages.</AlertDescription>
            </Alert>
          )}
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="announce-audience">Send to</FieldLabel>
              <select id="announce-audience" className={selectClass} value={audience} onChange={(e) => setAudience(e.target.value)}>
                {audiences.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.label} ({option.count})
                  </option>
                ))}
              </select>
            </Field>
            <Field>
              <FieldLabel htmlFor="announce-subject">Subject line</FieldLabel>
              <Input id="announce-subject" value={draft.subject} maxLength={200} onChange={(e) => update({ subject: e.target.value })} placeholder="e.g. Holiday events at SSC this December" />
            </Field>
            <Field>
              <FieldLabel htmlFor="announce-heading">Heading (optional)</FieldLabel>
              <Input id="announce-heading" value={draft.heading} maxLength={200} onChange={(e) => update({ heading: e.target.value })} placeholder="Defaults to the subject line" />
            </Field>
            <Field>
              <FieldLabel htmlFor="announce-message">Message</FieldLabel>
              <Textarea id="announce-message" value={draft.message} onChange={(e) => update({ message: e.target.value })} className="min-h-[220px]" placeholder="Write your message. Leave a blank line between paragraphs. Web addresses become links automatically." />
              <FieldDescription>Plain text. Separate paragraphs with a blank line.</FieldDescription>
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field>
                <FieldLabel htmlFor="announce-button-label">Button label (optional)</FieldLabel>
                <Input id="announce-button-label" value={draft.buttonLabel} maxLength={80} onChange={(e) => update({ buttonLabel: e.target.value })} placeholder="e.g. See upcoming events" />
              </Field>
              <Field>
                <FieldLabel htmlFor="announce-button-url">Button link</FieldLabel>
                <Input id="announce-button-url" type="url" value={draft.buttonUrl} onChange={(e) => update({ buttonUrl: e.target.value })} placeholder="https://" />
              </Field>
            </div>
          </FieldGroup>

          <div className="flex flex-col gap-3 rounded-xl border border-border bg-muted/40 p-4">
            <Field>
              <FieldLabel htmlFor="announce-test-to">Send a test first</FieldLabel>
              <div className="flex flex-col gap-2 sm:flex-row">
                <Input id="announce-test-to" value={testTo} onChange={(e) => setTestTo(e.target.value)} placeholder={adminEmail} />
                <Button type="button" variant="outline" disabled={pending || !emailConfigured} onClick={sendTest}>
                  <FlaskConicalIcon data-icon="inline-start" /> Send test
                </Button>
              </div>
              <FieldDescription>Up to 5 addresses, separated by commas. The subject starts with &ldquo;[Test]&rdquo;, and subscribers do not receive it.</FieldDescription>
            </Field>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2">
            <Button type="button" variant="outline" disabled={pending} onClick={showPreview}>
              <EyeIcon data-icon="inline-start" /> Preview
            </Button>
            <Button
              type="button"
              disabled={pending || !emailConfigured || !recipientCount || !draft.subject.trim() || !draft.message.trim()}
              onClick={() => setConfirming(true)}
            >
              <SendIcon data-icon="inline-start" /> Send to {recipientCount} subscriber{recipientCount === 1 ? "" : "s"}
            </Button>
          </div>

          {history.length > 0 && (
            <div className="flex flex-col gap-2 border-t border-border pt-5">
              <h3 className="text-sm font-semibold">Recent announcements</h3>
              <ul className="flex flex-col divide-y divide-border text-sm">
                {history.map((item) => (
                  <li key={item.subject} className="flex flex-wrap items-center justify-between gap-2 py-2">
                    <span className="min-w-0 flex-1 truncate font-medium">{item.subject}</span>
                    <span className="text-muted-foreground">
                      {item.sent} sent{item.failed ? `, ${item.failed} failed` : ""} · {formatDate(item.lastSentAt)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </CardContent>
      </Card>

      {preview && (
        <Dialog open onOpenChange={(open) => { if (!open) setPreview(null) }}>
          <DialogContent className="max-h-[92svh] overflow-y-auto sm:max-w-3xl">
            <DialogHeader>
              <DialogTitle>Preview: {preview.subject}</DialogTitle>
              <DialogDescription>This is how the email looks. The unsubscribe link is personal to each recipient.</DialogDescription>
            </DialogHeader>
            <iframe title="Email preview" srcDoc={preview.html} sandbox="" className="h-[65svh] w-full rounded-lg border border-border bg-white" />
          </DialogContent>
        </Dialog>
      )}

      {confirming && (
        <Dialog open onOpenChange={(open) => { if (!open && !pending) setConfirming(false) }}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>Send to {recipientCount} subscriber{recipientCount === 1 ? "" : "s"}?</DialogTitle>
              <DialogDescription>
                &ldquo;{draft.subject}&rdquo; will go to <strong>{selectedAudience?.label}</strong>. Emails can&apos;t be recalled once sent.
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button type="button" variant="outline" disabled={pending} onClick={() => setConfirming(false)}>
                Cancel
              </Button>
              <Button type="button" disabled={pending} onClick={sendForReal}>
                <SendIcon data-icon="inline-start" /> {pending ? "Sending…" : "Send now"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </div>
  )
}
