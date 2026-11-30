"use client"

import { useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { BarChart3Icon, CalendarClockIcon, CalendarXIcon, CopyIcon, FileEditIcon, Loader2Icon, PlayIcon, RotateCwIcon, SearchIcon, Trash2Icon } from "lucide-react"
import { toast } from "sonner"

import {
  campaignReportAction,
  deleteCampaignAction,
  duplicateCampaignAction,
  retryCampaignAction,
  unscheduleCampaignAction,
} from "@/app/admin/subscriber-actions"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import type { Campaign } from "@/lib/email/campaigns"

import { formatDate } from "./subscriber-table"

export type CampaignView = Campaign & { interrupted: boolean }

type ReportRow = { email: string; status: string; error: string | null; at: string }

function formatDay(isoDate: string) {
  return new Date(`${isoDate}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" })
}

export function CampaignList({ campaigns, onOpen }: { campaigns: CampaignView[]; onOpen: (campaign: CampaignView) => void }) {
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  const [report, setReport] = useState<{ campaign: CampaignView; rows: ReportRow[] | null } | null>(null)
  const [reportQuery, setReportQuery] = useState("")

  const scheduled = campaigns.filter((item) => item.status === "scheduled").sort((a, b) => (a.scheduledFor ?? "").localeCompare(b.scheduledFor ?? ""))
  const drafts = campaigns.filter((item) => item.status === "draft")
  const sent = campaigns.filter((item) => item.status === "sent" || item.status === "sending").sort((a, b) => (b.sentAt ?? b.updatedAt).localeCompare(a.sentAt ?? a.updatedAt))

  function act(fn: () => Promise<{ ok: true } | { ok: false; error: string }>, success: string) {
    startTransition(async () => {
      const result = await fn()
      if (!result.ok) toast.error(result.error)
      else toast.success(success)
      router.refresh()
    })
  }

  function openReport(campaign: CampaignView) {
    setReportQuery("")
    setReport({ campaign, rows: null })
    startTransition(async () => {
      const result = await campaignReportAction(campaign.id)
      if (!result.ok) {
        toast.error(result.error)
        setReport(null)
      } else setReport({ campaign, rows: result.rows })
    })
  }

  function retry(campaign: CampaignView, mode: "retry-failed" | "resume") {
    const verb = mode === "resume" ? "Finish sending to everyone who hasn't received it yet" : `Retry the ${campaign.failed} failed address${campaign.failed === 1 ? "" : "es"}`
    if (!window.confirm(`${verb}?`)) return
    startTransition(async () => {
      const result = await retryCampaignAction(campaign.id, mode)
      if (!result.ok) toast.error(result.error)
      else toast.success(`Sent to ${result.sent} more${result.failed ? `, ${result.failed} still failing` : ""}`)
      setReport(null)
      router.refresh()
    })
  }

  function duplicate(campaign: CampaignView) {
    startTransition(async () => {
      const result = await duplicateCampaignAction(campaign.id)
      if (!result.ok) toast.error(result.error)
      else toast.success("Copied to a new draft. Find it under Drafts.")
      router.refresh()
    })
  }

  const empty = !campaigns.length

  return (
    <div className="flex flex-col gap-6">
      {empty && (
        <Card>
          <CardContent className="py-10 text-center text-sm text-muted-foreground">Nothing here yet. Drafts you save, emails you schedule and everything you send will be listed here.</CardContent>
        </Card>
      )}

      {scheduled.length > 0 && (
        <Section title="Scheduled" description="Sent by the morning email run (about 7–8 AM Central) on the date shown.">
          {scheduled.map((campaign) => (
            <Row key={campaign.id} campaign={campaign} meta={`Sends ${formatDay(campaign.scheduledFor!)} · ${campaign.audienceLabel}`} badge={<Badge><CalendarClockIcon data-icon="inline-start" />{formatDay(campaign.scheduledFor!)}</Badge>}>
              <Button type="button" size="sm" variant="outline" disabled={pending} onClick={() => onOpen(campaign)}>
                <FileEditIcon data-icon="inline-start" /> Edit
              </Button>
              <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={() => act(() => unscheduleCampaignAction(campaign.id), "Schedule cancelled. It's back in Drafts.")}>
                <CalendarXIcon data-icon="inline-start" /> Unschedule
              </Button>
            </Row>
          ))}
        </Section>
      )}

      {drafts.length > 0 && (
        <Section title="Drafts" description="Saved but not sent.">
          {drafts.map((campaign) => (
            <Row key={campaign.id} campaign={campaign} meta={`Edited ${formatDate(campaign.updatedAt)} by ${campaign.updatedBy} · ${campaign.audienceLabel}`} badge={<Badge variant="secondary">Draft</Badge>}>
              <Button type="button" size="sm" variant="outline" disabled={pending} onClick={() => onOpen(campaign)}>
                <FileEditIcon data-icon="inline-start" /> Open
              </Button>
              <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={() => duplicate(campaign)} aria-label={`Duplicate ${campaign.content.subject || "draft"}`}>
                <CopyIcon className="size-4" aria-hidden="true" />
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={pending}
                aria-label={`Delete ${campaign.content.subject || "draft"}`}
                onClick={() => window.confirm("Delete this draft? This can't be undone.") && act(() => deleteCampaignAction(campaign.id), "Draft deleted")}
              >
                <Trash2Icon className="size-4" aria-hidden="true" />
              </Button>
            </Row>
          ))}
        </Section>
      )}

      {sent.length > 0 && (
        <Section title="Sent" description="Delivery results come from the email provider. Open a report to see every recipient.">
          {sent.map((campaign) => {
            const sending = campaign.status === "sending" && !campaign.interrupted
            return (
              <Row
                key={campaign.id}
                campaign={campaign}
                meta={`${campaign.sentAt ? `Sent ${formatDate(campaign.sentAt)}` : "Started " + formatDate(campaign.sendStartedAt)}${campaign.sentBy ? ` by ${campaign.sentBy}` : ""} · ${campaign.audienceLabel}`}
                badge={
                  campaign.interrupted ? (
                    <Badge variant="destructive">Interrupted</Badge>
                  ) : sending ? (
                    <Badge variant="secondary"><Loader2Icon className="animate-spin" data-icon="inline-start" />Sending</Badge>
                  ) : (
                    <Badge variant={campaign.failed ? "destructive" : "default"}>
                      {campaign.delivered}/{campaign.recipients} delivered{campaign.failed ? ` · ${campaign.failed} failed` : ""}
                    </Badge>
                  )
                }
              >
                <Button type="button" size="sm" variant="outline" disabled={pending} onClick={() => openReport(campaign)}>
                  <BarChart3Icon data-icon="inline-start" /> Report
                </Button>
                {campaign.interrupted && (
                  <Button type="button" size="sm" disabled={pending} onClick={() => retry(campaign, "resume")}>
                    <PlayIcon data-icon="inline-start" /> Finish sending
                  </Button>
                )}
                {campaign.status === "sent" && campaign.failed > 0 && (
                  <Button type="button" size="sm" variant="outline" disabled={pending} onClick={() => retry(campaign, "retry-failed")}>
                    <RotateCwIcon data-icon="inline-start" /> Retry failed
                  </Button>
                )}
                <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={() => duplicate(campaign)}>
                  <CopyIcon data-icon="inline-start" /> Reuse
                </Button>
              </Row>
            )
          })}
        </Section>
      )}

      {report && (
        <Dialog open onOpenChange={(open) => { if (!open) setReport(null) }}>
          <DialogContent className="max-h-[90svh] overflow-y-auto sm:max-w-2xl">
            <DialogHeader>
              <DialogTitle>Delivery report</DialogTitle>
              <DialogDescription>
                &ldquo;{report.campaign.content.subject}&rdquo; · {report.campaign.audienceLabel}
              </DialogDescription>
            </DialogHeader>
            {!report.rows ? (
              <p className="flex items-center gap-2 py-6 text-sm text-muted-foreground"><Loader2Icon className="size-4 animate-spin" /> Loading…</p>
            ) : (
              <div className="flex flex-col gap-3">
                <div className="grid grid-cols-3 gap-2 text-center">
                  {[
                    { label: "Recipients", value: report.rows.length },
                    { label: "Delivered to provider", value: report.rows.filter((row) => row.status === "sent").length },
                    { label: "Failed", value: report.rows.filter((row) => row.status !== "sent").length },
                  ].map((stat) => (
                    <div key={stat.label} className="rounded-lg border border-border bg-muted/40 p-3">
                      <div className="text-xl font-semibold tabular-nums">{stat.value}</div>
                      <div className="text-xs text-muted-foreground">{stat.label}</div>
                    </div>
                  ))}
                </div>
                <div className="relative">
                  <SearchIcon className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                  <Input type="search" aria-label="Search recipients" placeholder="Search recipients…" value={reportQuery} onChange={(e) => setReportQuery(e.target.value)} className="pl-9" />
                </div>
                <ul className="max-h-[45svh] divide-y divide-border overflow-auto rounded-lg border border-border text-sm">
                  {report.rows
                    .filter((row) => row.email.includes(reportQuery.trim().toLowerCase()))
                    .map((row) => (
                      <li key={row.email} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                        <span className="min-w-0 truncate">{row.email}</span>
                        <span className="flex items-center gap-2">
                          {row.error && <span className="max-w-[260px] truncate text-xs text-destructive" title={row.error}>{row.error}</span>}
                          <Badge variant={row.status === "sent" ? "outline" : "destructive"}>{row.status === "sent" ? "Delivered" : row.status === "skipped" ? "Skipped" : "Failed"}</Badge>
                        </span>
                      </li>
                    ))}
                </ul>
              </div>
            )}
            <DialogFooter>
              {report.campaign.status === "sent" && report.rows?.some((row) => row.status !== "sent") && (
                <Button type="button" variant="outline" disabled={pending} onClick={() => retry(report.campaign, "retry-failed")}>
                  <RotateCwIcon data-icon="inline-start" /> Retry failed
                </Button>
              )}
              <Button type="button" onClick={() => setReport(null)}>Close</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </div>
  )
}

function Section({ title, description, children }: { title: string; description: string; children: React.ReactNode }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent>
        <ul className="flex flex-col divide-y divide-border">{children}</ul>
      </CardContent>
    </Card>
  )
}

function Row({ campaign, meta, badge, children }: { campaign: CampaignView; meta: string; badge: React.ReactNode; children: React.ReactNode }) {
  return (
    <li className="flex flex-wrap items-center gap-3 py-3 first:pt-0 last:pb-0">
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="truncate font-medium">{campaign.content.subject || "(No subject)"}</span>
          {badge}
        </div>
        <p className="text-sm text-muted-foreground">{meta}</p>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">{children}</div>
    </li>
  )
}
