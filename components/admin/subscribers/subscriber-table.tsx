"use client"

import { useMemo, useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { DownloadIcon, MailIcon, SearchIcon, UserMinusIcon } from "lucide-react"
import { toast } from "sonner"

import { unsubscribeSubscriberAction } from "@/app/admin/subscriber-actions"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import type { SubscriberRow } from "@/lib/email/subscribers"

import { selectClass } from "./composer"

const STATUS_LABEL: Record<SubscriberRow["status"], string> = { active: "Active", pending: "Awaiting confirmation", unsubscribed: "Unsubscribed" }

export function formatDate(iso: string | null) {
  if (!iso) return "—"
  return new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "America/Chicago" })
}

function csvCell(value: string) {
  return /[",\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value
}

export function SubscriberTable({ subscribers, onEmailSelected }: { subscribers: SubscriberRow[]; onEmailSelected: (emails: string[]) => void }) {
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  const [query, setQuery] = useState("")
  const [statusFilter, setStatusFilter] = useState<"all" | SubscriberRow["status"]>("active")
  const [listFilter, setListFilter] = useState("all")
  const [selected, setSelected] = useState<Set<string>>(new Set())

  const lists = useMemo(() => Array.from(new Set(subscribers.map((row) => row.list))).sort(), [subscribers])
  const visible = subscribers.filter(
    (row) =>
      (statusFilter === "all" || row.status === statusFilter) &&
      (listFilter === "all" || row.list === listFilter) &&
      `${row.email} ${row.name}`.toLowerCase().includes(query.trim().toLowerCase()),
  )
  const activeEmails = new Set(subscribers.filter((row) => row.status === "active").map((row) => row.email))
  const selectableVisible = Array.from(new Set(visible.filter((row) => row.status === "active").map((row) => row.email)))
  const allVisibleSelected = selectableVisible.length > 0 && selectableVisible.every((email) => selected.has(email))
  const selectedActive = Array.from(selected).filter((email) => activeEmails.has(email))

  const stats = [
    { label: "Active subscribers", value: activeEmails.size, hint: "Unique email addresses" },
    { label: "Awaiting confirmation", value: subscribers.filter((row) => row.status === "pending").length, hint: "Calendar signups not yet confirmed" },
    { label: "Unsubscribed", value: new Set(subscribers.filter((row) => row.status === "unsubscribed").map((row) => row.email)).size, hint: "Never emailed again" },
    {
      label: "New in last 30 days",
      value: new Set(subscribers.filter((row) => row.status === "active" && Date.now() - Date.parse(row.subscribedAt) < 30 * 86_400_000).map((row) => row.email)).size,
      hint: "Active signups",
    },
  ]

  function toggle(email: string) {
    setSelected((current) => {
      const next = new Set(current)
      if (next.has(email)) next.delete(email)
      else next.add(email)
      return next
    })
  }

  function toggleAllVisible() {
    setSelected((current) => {
      const next = new Set(current)
      for (const email of selectableVisible) {
        if (allVisibleSelected) next.delete(email)
        else next.add(email)
      }
      return next
    })
  }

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
        setSelected((current) => {
          const next = new Set(current)
          next.delete(email)
          return next
        })
        router.refresh()
      }
    })
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Subscribers</CardTitle>
        <CardDescription>Everyone who signed up for calendar emails or the website newsletter. Tick people to email just them.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-5">
        <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {stats.map((stat) => (
            <div key={stat.label} className="rounded-xl border border-border bg-muted/40 p-4">
              <dt className="text-sm text-muted-foreground">{stat.label}</dt>
              <dd className="mt-1 text-2xl font-semibold tabular-nums">{stat.value}</dd>
              <dd className="text-xs text-muted-foreground">{stat.hint}</dd>
            </div>
          ))}
        </dl>

        <div className="grid gap-2 md:grid-cols-[1fr_auto_auto_auto]">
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

        <div className="flex flex-wrap items-center justify-between gap-2">
          <p role="status" className="text-sm text-muted-foreground">
            Showing {visible.length} of {subscribers.length} signups{selectedActive.length ? ` · ${selectedActive.length} selected` : ""}
          </p>
          {selectedActive.length > 0 && (
            <div className="flex gap-2">
              <Button type="button" size="sm" variant="ghost" onClick={() => setSelected(new Set())}>
                Clear selection
              </Button>
              <Button type="button" size="sm" onClick={() => onEmailSelected(selectedActive)}>
                <MailIcon data-icon="inline-start" /> Email {selectedActive.length} selected
              </Button>
            </div>
          )}
        </div>

        {visible.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
            {subscribers.length === 0 ? "No one has subscribed yet. Signups from the calendar and newsletter forms will appear here." : "No subscribers match these filters."}
          </div>
        ) : (
          <div className="max-h-[560px] overflow-auto rounded-xl border border-border">
            <table className="w-full text-left text-sm">
              <thead className="sticky top-0 z-10 bg-muted text-xs uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th scope="col" className="w-10 px-3 py-2">
                    <input
                      type="checkbox"
                      className="size-4 accent-[var(--primary)]"
                      aria-label="Select all active subscribers shown"
                      checked={allVisibleSelected}
                      disabled={!selectableVisible.length}
                      onChange={toggleAllVisible}
                    />
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium">Email</th>
                  <th scope="col" className="px-3 py-2 font-medium">List</th>
                  <th scope="col" className="px-3 py-2 font-medium">Status</th>
                  <th scope="col" className="px-3 py-2 font-medium">Subscribed</th>
                  <th scope="col" className="px-3 py-2 font-medium"><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {visible.map((row) => (
                  <tr key={row.key} className={selected.has(row.email) && row.status === "active" ? "bg-primary/5" : undefined}>
                    <td className="px-3 py-2">
                      <input
                        type="checkbox"
                        className="size-4 accent-[var(--primary)]"
                        aria-label={`Select ${row.email}`}
                        disabled={row.status !== "active"}
                        checked={row.status === "active" && selected.has(row.email)}
                        onChange={() => toggle(row.email)}
                      />
                    </td>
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
  )
}
