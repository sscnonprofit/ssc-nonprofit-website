"use client"

import { useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { ChevronDownIcon, ScanSearchIcon, ShieldCheckIcon, ShieldAlertIcon } from "lucide-react"
import { toast } from "sonner"

import { saveMessageFiltersAction, scanMessagesAction } from "@/app/admin/message-actions"
import { Button } from "@/components/ui/button"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import { classifyMessage, sanitizeFilters, type MessageFilters } from "@/lib/messages/filters"

const toLines = (list: string[]) => list.join("\n")
const fromLines = (text: string) => text.split(/[\n,]+/).map((line) => line.trim()).filter(Boolean)

export function SpamFiltersPanel({ filters, canEdit }: { filters: MessageFilters; canEdit: boolean }) {
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  const [open, setOpen] = useState(false)
  const [dotted, setDotted] = useState(filters.blockDottedEmails)
  const [maxDots, setMaxDots] = useState(String(filters.maxEmailDots))
  const [links, setLinks] = useState(filters.blockLinks)
  const [maxLinks, setMaxLinks] = useState(String(filters.maxLinks))
  const [senders, setSenders] = useState(toLines(filters.blockedSenders))
  const [keywords, setKeywords] = useState(toLines(filters.blockedKeywords))
  const [testEmail, setTestEmail] = useState("")
  const [testMessage, setTestMessage] = useState("")

  // Re-sync when the server sends new settings (e.g. after "Block sender" elsewhere on the page).
  const [synced, setSynced] = useState(filters)
  if (synced !== filters) {
    setSynced(filters)
    setDotted(filters.blockDottedEmails)
    setMaxDots(String(filters.maxEmailDots))
    setLinks(filters.blockLinks)
    setMaxLinks(String(filters.maxLinks))
    setSenders(toLines(filters.blockedSenders))
    setKeywords(toLines(filters.blockedKeywords))
  }

  const draft = sanitizeFilters({
    blockDottedEmails: dotted,
    maxEmailDots: Number(maxDots),
    blockLinks: links,
    maxLinks: Number(maxLinks),
    blockedSenders: fromLines(senders),
    blockedKeywords: fromLines(keywords),
  })
  const testVerdict = testEmail.trim() || testMessage.trim() ? classifyMessage({ email: testEmail, message: testMessage }, draft) : undefined
  const ruleCount = draft.blockedSenders.length + draft.blockedKeywords.length + (draft.blockDottedEmails ? 1 : 0) + (draft.blockLinks ? 1 : 0)

  function save() {
    startTransition(async () => {
      const result = await saveMessageFiltersAction(draft)
      if (!result.ok) toast.error(result.error)
      else {
        toast.success("Spam filters saved. New submissions are checked against them.")
        router.refresh()
      }
    })
  }

  function scan(includeHandled: boolean) {
    startTransition(async () => {
      const result = await scanMessagesAction(includeHandled)
      if (!result.ok) toast.error(result.error)
      else {
        toast.success(result.count ? `Moved ${result.count} message${result.count === 1 ? "" : "s"} to Spam` : "No matching messages found")
        router.refresh()
      }
    })
  }

  return (
    <Collapsible open={open} onOpenChange={setOpen} className="rounded-xl border border-border bg-card">
      <CollapsibleTrigger className="flex w-full items-center justify-between gap-3 p-4 text-left">
        <span className="flex items-center gap-2.5">
          <ShieldCheckIcon className="size-5 text-primary" aria-hidden="true" />
          <span>
            <span className="block text-sm font-semibold text-foreground">Spam filters</span>
            <span className="block text-xs text-muted-foreground">
              {ruleCount} active rule{ruleCount === 1 ? "" : "s"} · matching submissions go straight to Spam with no email alerts or auto-replies
            </span>
          </span>
        </span>
        <ChevronDownIcon className={`size-4 shrink-0 text-muted-foreground transition-transform ${open ? "rotate-180" : ""}`} aria-hidden="true" />
      </CollapsibleTrigger>

      <CollapsibleContent>
        <div className="grid gap-6 border-t border-border p-4 sm:p-5 lg:grid-cols-2">
          <fieldset className="flex flex-col gap-5" disabled={!canEdit || pending}>
            <div className="flex items-start justify-between gap-4">
              <div>
                <Label htmlFor="filter-dotted">Block dot-padded email addresses</Label>
                <p className="mt-1 text-xs text-muted-foreground">
                  Bots often sign up with addresses like <code>g.us.tavo.c.ru.z@gmail.com</code>. Flags addresses with repeated dots (..) or at least the number of dots below before the @.
                </p>
              </div>
              <Switch id="filter-dotted" checked={dotted} onCheckedChange={setDotted} className="mt-0.5 shrink-0" />
            </div>
            <div className="flex items-center gap-3">
              <Label htmlFor="filter-max-dots" className="shrink-0">Dots allowed before flagging</Label>
              <Input id="filter-max-dots" type="number" min={2} max={20} value={maxDots} onChange={(e) => setMaxDots(e.target.value)} className="w-20" disabled={!dotted} />
            </div>
            <p className="-mt-3 text-xs text-muted-foreground">
              Real addresses like <code>jane.m.doe@gmail.com</code> rarely have more than 2 dots, so 3 is a safe setting.
            </p>

            <div className="flex items-start justify-between gap-4">
              <div>
                <Label htmlFor="filter-links">Block messages full of links</Label>
                <p className="mt-1 text-xs text-muted-foreground">Flags messages with more web links than allowed.</p>
              </div>
              <Switch id="filter-links" checked={links} onCheckedChange={setLinks} className="mt-0.5 shrink-0" />
            </div>
            <div className="flex items-center gap-3">
              <Label htmlFor="filter-max-links" className="shrink-0">Links allowed</Label>
              <Input id="filter-max-links" type="number" min={0} max={50} value={maxLinks} onChange={(e) => setMaxLinks(e.target.value)} className="w-20" disabled={!links} />
            </div>
          </fieldset>

          <fieldset className="flex flex-col gap-5" disabled={!canEdit || pending}>
            <div className="flex flex-col gap-2">
              <Label htmlFor="filter-senders">Blocked senders and domains</Label>
              <Textarea id="filter-senders" rows={5} value={senders} onChange={(e) => setSenders(e.target.value)} placeholder={"spammer@example.com\nbad-domain.ru"} className="font-mono text-xs" />
              <p className="text-xs text-muted-foreground">
                One per line. A full address blocks that sender (for Gmail, every dotted variant too); a bare domain blocks everyone at it.
              </p>
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="filter-keywords">Blocked words and phrases</Label>
              <Textarea id="filter-keywords" rows={4} value={keywords} onChange={(e) => setKeywords(e.target.value)} placeholder={"crypto\nseo services\nbacklinks"} className="font-mono text-xs" />
              <p className="text-xs text-muted-foreground">One per line, not case-sensitive. Checked against the name, topic and message.</p>
            </div>
          </fieldset>

          <div className="flex flex-col gap-3 rounded-lg border border-dashed border-border p-4 lg:col-span-2">
            <p className="text-sm font-medium text-foreground">Test a submission</p>
            <div className="grid gap-3 sm:grid-cols-2">
              <Input aria-label="Test email address" placeholder="Email address" value={testEmail} onChange={(e) => setTestEmail(e.target.value)} />
              <Input aria-label="Test message text" placeholder="Message text (optional)" value={testMessage} onChange={(e) => setTestMessage(e.target.value)} />
            </div>
            {testVerdict !== undefined ? (
              <p className={`flex items-center gap-2 text-sm ${testVerdict ? "text-destructive" : "text-primary"}`} role="status">
                {testVerdict ? <ShieldAlertIcon className="size-4" aria-hidden="true" /> : <ShieldCheckIcon className="size-4" aria-hidden="true" />}
                {testVerdict ? `Would go to Spam: ${testVerdict.reason}` : "Would be delivered to the inbox"}
              </p>
            ) : null}
          </div>

          {canEdit ? (
            <div className="flex flex-wrap items-center gap-2 lg:col-span-2">
              <Button type="button" onClick={save} disabled={pending}>
                {pending ? "Saving…" : "Save filters"}
              </Button>
              <Button type="button" variant="outline" onClick={() => scan(false)} disabled={pending}>
                <ScanSearchIcon className="size-4" aria-hidden="true" /> Scan new messages
              </Button>
              <Button type="button" variant="ghost" onClick={() => scan(true)} disabled={pending}>
                Scan all, including handled
              </Button>
              <p className="text-xs text-muted-foreground">Save first: scans use the saved filters.</p>
            </div>
          ) : (
            <p className="text-xs text-muted-foreground lg:col-span-2">Only admins and editors can change spam filters.</p>
          )}
        </div>
      </CollapsibleContent>
    </Collapsible>
  )
}
