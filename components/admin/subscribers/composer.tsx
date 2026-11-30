"use client"

import { useEffect, useMemo, useRef, useState, useTransition } from "react"
import {
  AlertTriangleIcon,
  BoldIcon,
  CalendarClockIcon,
  CheckCircle2Icon,
  FlaskConicalIcon,
  Heading2Icon,
  ItalicIcon,
  LinkIcon,
  ListIcon,
  ListOrderedIcon,
  Loader2Icon,
  MinusIcon,
  MonitorIcon,
  QuoteIcon,
  SaveIcon,
  SendIcon,
  SmartphoneIcon,
  SparklesIcon,
  UserIcon,
  XIcon,
} from "lucide-react"
import { toast } from "sonner"

import {
  previewAnnouncementAction,
  saveCampaignAction,
  scheduleCampaignAction,
  sendCampaignAction,
  sendTestAnnouncementAction,
} from "@/app/admin/subscriber-actions"
import { ImageField } from "@/components/admin/image-field"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import {
  MERGE_TAGS,
  STARTER_TEMPLATES,
  checkContent,
  describeAudience,
  normalizeEmailList,
  resolveRecipients,
  type AnnouncementContent,
  type AudienceSpec,
} from "@/lib/email/announcement"
import type { AudienceOption, SubscriberRow } from "@/lib/email/subscribers"
import { cn } from "@/lib/utils"

export type ComposerState = { id: string | null; content: AnnouncementContent; audience: AudienceSpec; status: "draft" | "scheduled"; scheduledFor: string | null }

export const selectClass =
  "h-10 w-full rounded-md border border-input bg-background px-3 text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"

function addDays(isoDate: string, days: number) {
  const date = new Date(`${isoDate}T12:00:00Z`)
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}

function formatDay(isoDate: string) {
  return new Date(`${isoDate}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" })
}

export function Composer({
  state,
  setState,
  dirty,
  onSaved,
  subscribers,
  audiences,
  adminEmail,
  emailConfigured,
  today,
}: {
  state: ComposerState
  setState: (updater: (current: ComposerState) => ComposerState) => void
  dirty: boolean
  onSaved: (id: string) => void
  subscribers: SubscriberRow[]
  audiences: AudienceOption[]
  adminEmail: string
  emailConfigured: boolean
  today: string
}) {
  const [pending, startTransition] = useTransition()
  const { content, audience } = state
  const messageRef = useRef<HTMLTextAreaElement>(null)

  const update = (patch: Partial<AnnouncementContent>) => setState((current) => ({ ...current, content: { ...current.content, ...patch } }))
  const updateAudience = (patch: Partial<AudienceSpec>) => setState((current) => ({ ...current, audience: { ...current.audience, ...patch } }))

  /* -------------------------------- Audience -------------------------------- */
  const recipients = useMemo(() => resolveRecipients(subscribers, audience), [subscribers, audience])
  const listLabels = useMemo(() => Object.fromEntries(audiences.map((option) => [option.id, option.label])), [audiences])
  const [excludeText, setExcludeText] = useState(audience.exclude.join("\n"))
  useEffect(() => setExcludeText(audience.exclude.join("\n")), [state.id]) // eslint-disable-line react-hooks/exhaustive-deps

  function toggleList(id: string) {
    const has = audience.lists.includes(id)
    let lists = has ? audience.lists.filter((list) => list !== id) : [...audience.lists, id]
    if (!has && id === "all") lists = ["all"]
    else if (!has) lists = lists.filter((list) => list !== "all")
    updateAudience({ lists })
  }

  /* ---------------------------- Formatting toolbar ---------------------------- */
  function applyFormat(kind: "bold" | "italic" | "heading" | "list" | "ordered" | "quote" | "link" | "divider" | "tag", tag?: string) {
    const el = messageRef.current
    if (!el) return
    const { selectionStart: start, selectionEnd: end, value } = el
    const selected = value.slice(start, end)
    let insert = selected
    let cursorFrom = start
    let cursorTo = start
    const prefixLines = (prefix: (index: number) => string, fallback: string) =>
      (selected || fallback)
        .split("\n")
        .map((line, index) => `${prefix(index)}${line}`)
        .join("\n")
    switch (kind) {
      case "bold":
        insert = `**${selected || "bold text"}**`
        cursorFrom = start + 2
        cursorTo = start + insert.length - 2
        break
      case "italic":
        insert = `*${selected || "italic text"}*`
        cursorFrom = start + 1
        cursorTo = start + insert.length - 1
        break
      case "heading":
        insert = `\n\n## ${selected || "Section heading"}\n\n`
        cursorFrom = start + 5
        cursorTo = start + insert.length - 2
        break
      case "list":
        insert = `\n\n${prefixLines(() => "- ", "First item\nSecond item")}\n\n`
        cursorTo = cursorFrom = start + insert.length
        break
      case "ordered":
        insert = `\n\n${prefixLines((i) => `${i + 1}. `, "First step\nSecond step")}\n\n`
        cursorTo = cursorFrom = start + insert.length
        break
      case "quote":
        insert = `\n\n${prefixLines(() => "> ", "A quote worth sharing")}\n\n`
        cursorTo = cursorFrom = start + insert.length
        break
      case "link": {
        const url = window.prompt("Link address (https://…)", "https://")
        if (!url) return
        insert = `[${selected || "link text"}](${url.trim()})`
        cursorFrom = start + 1
        cursorTo = start + 1 + (selected || "link text").length
        break
      }
      case "divider":
        insert = "\n\n---\n\n"
        cursorTo = cursorFrom = start + insert.length
        break
      case "tag":
        insert = tag ?? ""
        cursorTo = cursorFrom = start + insert.length
        break
    }
    const next = value.slice(0, start) + insert + value.slice(end)
    // Extra blank lines are harmless: the renderer treats any run of them as one paragraph break.
    update({ message: next })
    requestAnimationFrame(() => {
      el.focus()
      el.setSelectionRange(cursorFrom, cursorTo)
    })
  }

  function insertTagInto(field: "subject" | "heading" | "preheader", tag: string) {
    update({ [field]: `${content[field]}${content[field] && !content[field].endsWith(" ") ? " " : ""}${tag}` })
  }

  function applyTemplate(id: string) {
    const template = STARTER_TEMPLATES.find((item) => item.id === id)
    if (!template) return
    const hasContent = content.subject.trim() || content.message.trim()
    if (hasContent && !window.confirm(`Replace your current message with the "${template.label}" template?`)) return
    setState((current) => ({ ...current, content: { ...current.content, ...template.content } }))
    toast.success(`${template.label} template loaded. Replace the [bracketed] text.`)
  }

  /* --------------------------------- Preview -------------------------------- */
  const [previewHtml, setPreviewHtml] = useState("")
  const [previewSubject, setPreviewSubject] = useState("")
  const [previewLoading, setPreviewLoading] = useState(false)
  const [device, setDevice] = useState<"desktop" | "mobile">("desktop")
  const [previewAs, setPreviewAs] = useState("")
  const previewRun = useRef(0)
  const sampleOptions = useMemo(() => recipients.slice(0, 100), [recipients])

  useEffect(() => {
    const run = ++previewRun.current
    setPreviewLoading(true)
    const timer = setTimeout(async () => {
      const result = await previewAnnouncementAction(content, previewAs || undefined)
      if (run !== previewRun.current) return
      setPreviewLoading(false)
      if (result.ok) {
        setPreviewHtml(result.html)
        setPreviewSubject(result.subject)
      }
    }, 600)
    return () => clearTimeout(timer)
  }, [content, previewAs])

  /* ---------------------------------- Checks --------------------------------- */
  const issues = useMemo(() => checkContent(content), [content])
  const errors = issues.filter((issue) => issue.level === "error")
  const warnings = issues.filter((issue) => issue.level === "warning")
  const [testedVersion, setTestedVersion] = useState<string | null>(null)
  const contentKey = JSON.stringify(content)
  const testedCurrent = testedVersion === contentKey

  /* --------------------------------- Actions --------------------------------- */
  const [testTo, setTestTo] = useState(adminEmail)
  const [confirming, setConfirming] = useState(false)
  const [scheduling, setScheduling] = useState(false)
  const [scheduleDate, setScheduleDate] = useState(state.scheduledFor ?? addDays(today, 1))
  const canSend = emailConfigured && !errors.length && recipients.length > 0

  function save() {
    startTransition(async () => {
      const result = await saveCampaignAction(state.id, content, audience)
      if (!result.ok) toast.error(result.error)
      else {
        onSaved(result.id)
        toast.success(state.status === "scheduled" ? "Scheduled email updated" : "Draft saved")
      }
    })
  }

  function sendTest() {
    startTransition(async () => {
      const result = await sendTestAnnouncementAction(state.id, content, testTo)
      if (!result.ok) toast.error(result.error)
      else {
        setTestedVersion(contentKey)
        toast.success(`Test sent to ${result.sentTo.join(", ")}`)
      }
    })
  }

  function sendNow() {
    startTransition(async () => {
      const result = await sendCampaignAction(state.id, content, audience, recipients.length)
      setConfirming(false)
      if (!result.ok) {
        toast.error(result.error)
        return
      }
      if (result.failed) toast.warning(`Sent to ${result.sent}. ${result.failed} failed. Open Sent & scheduled to retry.`)
      else toast.success(`Sent to ${result.sent} subscriber${result.sent === 1 ? "" : "s"}`)
      onSaved(result.id)
    })
  }

  function schedule() {
    startTransition(async () => {
      const result = await scheduleCampaignAction(state.id, content, audience, scheduleDate)
      setScheduling(false)
      if (!result.ok) toast.error(result.error)
      else {
        toast.success(`Scheduled for the morning of ${formatDay(scheduleDate)}`)
        onSaved(result.id)
      }
    })
  }

  const toolbar: { kind: Parameters<typeof applyFormat>[0]; label: string; icon: typeof BoldIcon }[] = [
    { kind: "bold", label: "Bold", icon: BoldIcon },
    { kind: "italic", label: "Italic", icon: ItalicIcon },
    { kind: "heading", label: "Section heading", icon: Heading2Icon },
    { kind: "list", label: "Bulleted list", icon: ListIcon },
    { kind: "ordered", label: "Numbered list", icon: ListOrderedIcon },
    { kind: "quote", label: "Quote", icon: QuoteIcon },
    { kind: "link", label: "Link", icon: LinkIcon },
    { kind: "divider", label: "Divider line", icon: MinusIcon },
  ]

  return (
    <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      {/* ------------------------------ Left: editor ------------------------------ */}
      <div className="flex min-w-0 flex-col gap-6">
        {state.status === "scheduled" && state.scheduledFor && (
          <Alert>
            <CalendarClockIcon />
            <AlertTitle>Scheduled for {formatDay(state.scheduledFor)}</AlertTitle>
            <AlertDescription>Changes you save here go out with the scheduled send. Cancel the schedule in Sent &amp; scheduled.</AlertDescription>
          </Alert>
        )}

        <Card>
          <CardHeader>
            <CardTitle>Recipients</CardTitle>
            <CardDescription>Combine lists, narrow by signup date, or leave people out. Each address gets one copy.</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-5">
            {audience.emails.length > 0 ? (
              <div className="flex flex-wrap items-center gap-3 rounded-xl border border-primary/30 bg-primary/5 p-4">
                <UserIcon className="size-5 text-primary" aria-hidden="true" />
                <p className="flex-1 text-sm">
                  Sending to <strong>{audience.emails.length}</strong> hand-picked subscriber{audience.emails.length === 1 ? "" : "s"} from the Subscribers tab.
                </p>
                <Button type="button" size="sm" variant="outline" onClick={() => updateAudience({ emails: [] })}>
                  <XIcon data-icon="inline-start" /> Use lists instead
                </Button>
              </div>
            ) : (
              <>
                <fieldset className="flex flex-col gap-2">
                  <legend className="mb-2 text-sm font-medium">Lists</legend>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {audiences.map((option) => {
                      const checked = audience.lists.includes(option.id)
                      return (
                        <label
                          key={option.id}
                          className={cn(
                            "flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border px-3 py-2 text-sm transition-colors",
                            checked ? "border-primary bg-primary/5" : "border-border hover:bg-muted/60",
                          )}
                        >
                          <input type="checkbox" className="size-4 accent-[var(--primary)]" checked={checked} onChange={() => toggleList(option.id)} />
                          <span className="flex-1">{option.label}</span>
                          <Badge variant="outline" className="tabular-nums">{option.count}</Badge>
                        </label>
                      )
                    })}
                  </div>
                </fieldset>
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field>
                    <FieldLabel htmlFor="audience-joined">Only people who joined on or after</FieldLabel>
                    <Input id="audience-joined" type="date" max={today} value={audience.joinedAfter} onChange={(e) => updateAudience({ joinedAfter: e.target.value })} />
                    <FieldDescription>Leave empty to include everyone.</FieldDescription>
                  </Field>
                  <Field>
                    <FieldLabel htmlFor="audience-exclude">Leave these people out</FieldLabel>
                    <Textarea
                      id="audience-exclude"
                      value={excludeText}
                      onChange={(e) => setExcludeText(e.target.value)}
                      onBlur={() => updateAudience({ exclude: normalizeEmailList(excludeText) })}
                      placeholder="One email per line"
                      className="min-h-[74px]"
                    />
                  </Field>
                </div>
              </>
            )}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted/50 px-4 py-3 text-sm">
              <span className="text-muted-foreground">{describeAudience(audience, listLabels)}</span>
              <span className="font-semibold tabular-nums">
                {recipients.length} recipient{recipients.length === 1 ? "" : "s"}
              </span>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3">
            <div className="flex flex-col gap-1.5">
              <CardTitle>Message</CardTitle>
              <CardDescription>Personalize with merge tags. The preview updates as you type.</CardDescription>
            </div>
            <label className="flex items-center gap-2 text-sm">
              <SparklesIcon className="size-4 text-primary" aria-hidden="true" />
              <span className="sr-only">Start from a template</span>
              <select className={cn(selectClass, "h-9 w-auto")} value="" onChange={(e) => applyTemplate(e.target.value)}>
                <option value="">Start from a template…</option>
                {STARTER_TEMPLATES.map((template) => (
                  <option key={template.id} value={template.id}>
                    {template.label}
                  </option>
                ))}
              </select>
            </label>
          </CardHeader>
          <CardContent>
            <FieldGroup>
              <Field>
                <div className="flex items-center justify-between gap-2">
                  <FieldLabel htmlFor="announce-subject">Subject line</FieldLabel>
                  <span className={cn("text-xs tabular-nums", content.subject.length > 60 ? "text-amber-700 dark:text-amber-400" : "text-muted-foreground")}>
                    {content.subject.length}/60
                  </span>
                </div>
                <Input id="announce-subject" value={content.subject} maxLength={200} onChange={(e) => update({ subject: e.target.value })} placeholder="e.g. Holiday events at SSC this December" />
                <TagButtons onInsert={(tag) => insertTagInto("subject", tag)} />
              </Field>
              <Field>
                <FieldLabel htmlFor="announce-preheader">Preview text</FieldLabel>
                <Input id="announce-preheader" value={content.preheader} maxLength={200} onChange={(e) => update({ preheader: e.target.value })} placeholder="The short line inboxes show after the subject" />
              </Field>
              <Field>
                <FieldLabel htmlFor="announce-heading">Heading (optional)</FieldLabel>
                <Input id="announce-heading" value={content.heading} maxLength={200} onChange={(e) => update({ heading: e.target.value })} placeholder="Defaults to the subject line" />
              </Field>

              <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
                <ImageField label="Header image (optional)" value={content.imageUrl} onChange={(url) => update({ imageUrl: url })} aspect={16 / 9} />
                <Field>
                  <FieldLabel htmlFor="announce-image-alt">Image description</FieldLabel>
                  <Input id="announce-image-alt" value={content.imageAlt} maxLength={200} onChange={(e) => update({ imageAlt: e.target.value })} placeholder="e.g. Residents decorating the holiday tree" disabled={!content.imageUrl} />
                  <FieldDescription>Shown when images are off and read by screen readers.</FieldDescription>
                </Field>
              </div>

              <Field>
                <FieldLabel htmlFor="announce-message">Message</FieldLabel>
                <div className="overflow-hidden rounded-md border border-input focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50">
                  <div role="toolbar" aria-label="Formatting" className="flex flex-wrap items-center gap-0.5 border-b border-border bg-muted/50 p-1">
                    {toolbar.map(({ kind, label, icon: Icon }) => (
                      <button
                        key={kind}
                        type="button"
                        title={label}
                        aria-label={label}
                        onClick={() => applyFormat(kind)}
                        className="flex size-9 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-background hover:text-foreground"
                      >
                        <Icon className="size-4" aria-hidden="true" />
                      </button>
                    ))}
                    <span className="mx-1 h-6 w-px bg-border" aria-hidden="true" />
                    {MERGE_TAGS.map((item) => (
                      <button
                        key={item.tag}
                        type="button"
                        onClick={() => applyFormat("tag", item.tag)}
                        className="rounded-md px-2 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-background hover:text-foreground"
                        title={`Insert ${item.tag}`}
                      >
                        + {item.label}
                      </button>
                    ))}
                  </div>
                  <textarea
                    id="announce-message"
                    ref={messageRef}
                    value={content.message}
                    onChange={(e) => update({ message: e.target.value })}
                    className="block min-h-[300px] w-full resize-y bg-background px-3 py-2 font-mono text-sm leading-relaxed outline-none"
                    placeholder={"Hi {{first_name|there}},\n\nWrite your message here. Leave a blank line between paragraphs."}
                  />
                </div>
                <FieldDescription>
                  **bold**, *italic*, [link text](https://…), ## heading, - bullet, 1. numbered, &gt; quote, --- divider. Web addresses become links. {"{{first_name|there}}"} uses &ldquo;there&rdquo; when no name is known.
                </FieldDescription>
              </Field>

              <div className="grid gap-4 sm:grid-cols-2">
                <Field>
                  <FieldLabel htmlFor="announce-button-label">Button label (optional)</FieldLabel>
                  <Input id="announce-button-label" value={content.buttonLabel} maxLength={80} onChange={(e) => update({ buttonLabel: e.target.value })} placeholder="e.g. See upcoming events" />
                </Field>
                <Field>
                  <FieldLabel htmlFor="announce-button-url">Button link</FieldLabel>
                  <Input id="announce-button-url" type="url" value={content.buttonUrl} onChange={(e) => update({ buttonUrl: e.target.value })} placeholder="https://" />
                </Field>
              </div>
              <Field>
                <FieldLabel htmlFor="announce-reply-to">Replies go to (optional)</FieldLabel>
                <Input id="announce-reply-to" type="email" value={content.replyTo} onChange={(e) => update({ replyTo: e.target.value })} placeholder="e.g. events@sscnonprofit.org" />
                <FieldDescription>Leave empty to use the site&apos;s default reply address.</FieldDescription>
              </Field>
            </FieldGroup>
          </CardContent>
        </Card>
      </div>

      {/* ------------------------- Right: preview & send ------------------------- */}
      <div className="flex min-w-0 flex-col gap-6 xl:sticky xl:top-4 xl:self-start">
        <Card>
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
            <div className="flex min-w-0 flex-col gap-1">
              <CardTitle className="flex items-center gap-2">
                Live preview {previewLoading && <Loader2Icon className="size-4 animate-spin text-muted-foreground" aria-label="Updating preview" />}
              </CardTitle>
              <CardDescription className="truncate">Subject: {previewSubject || "…"}</CardDescription>
            </div>
            <div className="flex items-center gap-1 rounded-lg border border-border p-0.5" role="group" aria-label="Preview size">
              {(["desktop", "mobile"] as const).map((mode) => {
                const Icon = mode === "desktop" ? MonitorIcon : SmartphoneIcon
                return (
                  <button
                    key={mode}
                    type="button"
                    aria-pressed={device === mode}
                    onClick={() => setDevice(mode)}
                    className={cn("flex h-8 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium capitalize", device === mode ? "bg-muted text-foreground" : "text-muted-foreground hover:text-foreground")}
                  >
                    <Icon className="size-4" aria-hidden="true" /> {mode}
                  </button>
                )
              })}
            </div>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            <label className="flex flex-wrap items-center gap-2 text-sm">
              <span className="text-muted-foreground">Preview as</span>
              <select className={cn(selectClass, "h-9 w-auto max-w-full flex-1")} value={previewAs} onChange={(e) => setPreviewAs(e.target.value)}>
                <option value="">You ({adminEmail})</option>
                {sampleOptions.map((recipient) => (
                  <option key={recipient.email} value={recipient.email}>
                    {recipient.name ? `${recipient.name} (${recipient.email})` : recipient.email}
                  </option>
                ))}
              </select>
            </label>
            <div className="flex justify-center rounded-xl bg-muted/60 p-3">
              <iframe
                title="Email preview"
                srcDoc={previewHtml}
                sandbox=""
                className={cn("h-[560px] rounded-lg border border-border bg-white transition-[width]", device === "mobile" ? "w-[375px] max-w-full" : "w-full")}
              />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Ready to send?</CardTitle>
            <CardDescription>Fix anything marked in red before sending. Yellow items are suggestions.</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-5">
            <ul className="flex flex-col gap-2 text-sm">
              {errors.map((issue) => (
                <li key={issue.message} className="flex gap-2 text-destructive">
                  <XIcon className="mt-0.5 size-4 shrink-0" aria-hidden="true" /> {issue.message}
                </li>
              ))}
              {warnings.map((issue) => (
                <li key={issue.message} className="flex gap-2 text-amber-700 dark:text-amber-400">
                  <AlertTriangleIcon className="mt-0.5 size-4 shrink-0" aria-hidden="true" /> {issue.message}
                </li>
              ))}
              <CheckItem ok={recipients.length > 0} text={recipients.length ? `${recipients.length} recipient${recipients.length === 1 ? "" : "s"} selected` : "No recipients selected yet"} />
              <CheckItem ok={testedCurrent} text={testedCurrent ? "Test sent for this version" : "Send yourself a test of this version (recommended)"} soft />
              <CheckItem ok={emailConfigured} text={emailConfigured ? "Email delivery is configured" : "RESEND_API_KEY is missing, so sending is off"} />
            </ul>

            <Field>
              <FieldLabel htmlFor="announce-test-to">Send a test to</FieldLabel>
              <div className="flex flex-col gap-2 sm:flex-row">
                <Input id="announce-test-to" value={testTo} onChange={(e) => setTestTo(e.target.value)} placeholder={adminEmail} />
                <Button type="button" variant="outline" disabled={pending || !emailConfigured || errors.length > 0} onClick={sendTest}>
                  <FlaskConicalIcon data-icon="inline-start" /> Send test
                </Button>
              </div>
              <FieldDescription>Up to 5 addresses. The subject starts with &ldquo;[Test]&rdquo;; subscribers don&apos;t get it.</FieldDescription>
            </Field>

            <div className="flex flex-wrap items-center gap-2 border-t border-border pt-5">
              <Button type="button" variant="outline" disabled={pending} onClick={save}>
                <SaveIcon data-icon="inline-start" /> {state.status === "scheduled" ? "Save changes" : "Save draft"}
              </Button>
              {dirty && <span className="text-xs text-muted-foreground">Unsaved changes</span>}
              <span className="flex-1" />
              <Button type="button" variant="outline" disabled={pending || !canSend} onClick={() => setScheduling(true)}>
                <CalendarClockIcon data-icon="inline-start" /> {state.status === "scheduled" ? "Reschedule" : "Schedule"}
              </Button>
              <Button type="button" disabled={pending || !canSend} onClick={() => setConfirming(true)}>
                <SendIcon data-icon="inline-start" /> Send now
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>

      {confirming && (
        <Dialog open onOpenChange={(open) => { if (!open && !pending) setConfirming(false) }}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>Send to {recipients.length} subscriber{recipients.length === 1 ? "" : "s"}?</DialogTitle>
              <DialogDescription>
                &ldquo;{content.subject}&rdquo; goes to {describeAudience(audience, listLabels)}. Emails can&apos;t be recalled once sent.
              </DialogDescription>
            </DialogHeader>
            {(!testedCurrent || warnings.length > 0) && (
              <ul className="flex flex-col gap-1.5 rounded-lg bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
                {!testedCurrent && <li>You haven&apos;t sent a test of this version.</li>}
                {warnings.map((issue) => (
                  <li key={issue.message}>{issue.message}</li>
                ))}
              </ul>
            )}
            <DialogFooter>
              <Button type="button" variant="outline" disabled={pending} onClick={() => setConfirming(false)}>
                Cancel
              </Button>
              <Button type="button" disabled={pending} onClick={sendNow}>
                {pending ? <Loader2Icon className="animate-spin" data-icon="inline-start" /> : <SendIcon data-icon="inline-start" />}
                {pending ? "Sending…" : "Send now"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}

      {scheduling && (
        <Dialog open onOpenChange={(open) => { if (!open && !pending) setScheduling(false) }}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>Schedule this email</DialogTitle>
              <DialogDescription>
                It goes out with the morning email run (about 7–8 AM Central) on the day you pick. Recipients are worked out on that morning, so new subscribers are included and anyone who unsubscribes is left out.
              </DialogDescription>
            </DialogHeader>
            <Field>
              <FieldLabel htmlFor="schedule-date">Send on</FieldLabel>
              <Input id="schedule-date" type="date" min={addDays(today, 1)} value={scheduleDate} onChange={(e) => setScheduleDate(e.target.value)} />
              {scheduleDate && <FieldDescription>{formatDay(scheduleDate)}</FieldDescription>}
            </Field>
            <DialogFooter>
              <Button type="button" variant="outline" disabled={pending} onClick={() => setScheduling(false)}>
                Cancel
              </Button>
              <Button type="button" disabled={pending || !scheduleDate || scheduleDate <= today} onClick={schedule}>
                <CalendarClockIcon data-icon="inline-start" /> Schedule
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </div>
  )
}

function CheckItem({ ok, text, soft = false }: { ok: boolean; text: string; soft?: boolean }) {
  return (
    <li className={cn("flex gap-2", ok ? "text-emerald-700 dark:text-emerald-400" : soft ? "text-muted-foreground" : "text-destructive")}>
      {ok ? <CheckCircle2Icon className="mt-0.5 size-4 shrink-0" aria-hidden="true" /> : soft ? <AlertTriangleIcon className="mt-0.5 size-4 shrink-0" aria-hidden="true" /> : <XIcon className="mt-0.5 size-4 shrink-0" aria-hidden="true" />}
      {text}
    </li>
  )
}

function TagButtons({ onInsert }: { onInsert: (tag: string) => void }) {
  return (
    <div className="flex flex-wrap gap-1">
      {MERGE_TAGS.slice(0, 2).map((item) => (
        <button key={item.tag} type="button" onClick={() => onInsert(item.tag)} className="rounded-md border border-dashed border-border px-2 py-0.5 text-xs text-muted-foreground hover:border-primary hover:text-foreground">
          + {item.label}
        </button>
      ))}
    </div>
  )
}
