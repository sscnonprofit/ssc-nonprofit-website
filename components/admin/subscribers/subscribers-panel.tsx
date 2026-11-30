"use client"

import { useEffect, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import { HistoryIcon, MailIcon, PenSquareIcon, PlusIcon, UsersIcon } from "lucide-react"
import { toast } from "sonner"

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { DEFAULT_AUDIENCE, EMPTY_CONTENT } from "@/lib/email/announcement"
import type { AudienceOption, SubscriberRow } from "@/lib/email/subscribers"

import { CampaignList, type CampaignView } from "./campaign-list"
import { Composer, type ComposerState } from "./composer"
import { SubscriberTable } from "./subscriber-table"

const AUTOSAVE_KEY = "ssc-announcement-autosave"
const blank = (): ComposerState => ({ id: null, content: { ...EMPTY_CONTENT }, audience: { ...DEFAULT_AUDIENCE, lists: ["all"] }, status: "draft", scheduledFor: null })
const snapshot = (state: ComposerState) => JSON.stringify({ content: state.content, audience: state.audience })

export function SubscribersPanel({
  subscribers,
  audiences,
  campaigns,
  adminEmail,
  emailConfigured,
  today,
}: {
  subscribers: SubscriberRow[]
  audiences: AudienceOption[]
  campaigns: CampaignView[]
  adminEmail: string
  emailConfigured: boolean
  today: string
}) {
  const router = useRouter()
  const [tab, setTab] = useState("compose")
  const [state, setStateRaw] = useState<ComposerState>(blank)
  const [savedSnapshot, setSavedSnapshot] = useState(() => snapshot(blank()))
  const [composerKey, setComposerKey] = useState(0)
  const restored = useRef(false)
  const dirty = snapshot(state) !== savedSnapshot

  const setState = (updater: (current: ComposerState) => ComposerState) => setStateRaw(updater)

  // Restore unsaved work after a refresh or accidental navigation.
  useEffect(() => {
    if (restored.current) return
    restored.current = true
    try {
      const raw = window.localStorage.getItem(AUTOSAVE_KEY)
      if (!raw) return
      const saved = JSON.parse(raw) as ComposerState
      if (!saved?.content || (!saved.content.subject && !saved.content.message)) return
      if (saved.id && !campaigns.some((item) => item.id === saved.id && (item.status === "draft" || item.status === "scheduled"))) saved.id = null
      setStateRaw({ ...blank(), ...saved, content: { ...EMPTY_CONTENT, ...saved.content }, audience: { ...DEFAULT_AUDIENCE, ...saved.audience } })
      setComposerKey((key) => key + 1)
      toast.info("Restored the message you were working on.")
    } catch {
      window.localStorage.removeItem(AUTOSAVE_KEY)
    }
  }, [campaigns])

  useEffect(() => {
    const timer = setTimeout(() => {
      if (dirty) window.localStorage.setItem(AUTOSAVE_KEY, JSON.stringify(state))
      else window.localStorage.removeItem(AUTOSAVE_KEY)
    }, 800)
    return () => clearTimeout(timer)
  }, [state, dirty])

  useEffect(() => {
    if (!dirty) return
    const warn = (event: BeforeUnloadEvent) => event.preventDefault()
    window.addEventListener("beforeunload", warn)
    return () => window.removeEventListener("beforeunload", warn)
  }, [dirty])

  function load(next: ComposerState) {
    setStateRaw(next)
    setSavedSnapshot(snapshot(next))
    setComposerKey((key) => key + 1)
    setTab("compose")
  }

  function confirmDiscard() {
    return !dirty || window.confirm("You have unsaved changes in the composer. Discard them?")
  }

  function openCampaign(campaign: CampaignView) {
    if (!confirmDiscard()) return
    load({
      id: campaign.id,
      content: { ...EMPTY_CONTENT, ...campaign.content },
      audience: { ...DEFAULT_AUDIENCE, ...campaign.audience },
      status: campaign.status === "scheduled" ? "scheduled" : "draft",
      scheduledFor: campaign.scheduledFor,
    })
  }

  function startNew() {
    if (!confirmDiscard()) return
    window.localStorage.removeItem(AUTOSAVE_KEY)
    load(blank())
  }

  function emailSelected(emails: string[]) {
    setState((current) => ({ ...current, audience: { ...current.audience, emails } }))
    setTab("compose")
    toast.success(`${emails.length} subscriber${emails.length === 1 ? "" : "s"} added as recipients`)
  }

  function onSaved(id: string) {
    const next = { ...state, id }
    setStateRaw(next)
    setSavedSnapshot(snapshot(next))
    // Refreshing pulls the new status; a finished send then resets the composer (effect below).
    router.refresh()
  }

  // When a send completes the campaign shows up as sent; reset the composer then.
  useEffect(() => {
    if (!state.id) return
    const current = campaigns.find((item) => item.id === state.id)
    if (current && (current.status === "sent" || current.status === "sending")) {
      window.localStorage.removeItem(AUTOSAVE_KEY)
      load(blank())
      setTab("history")
    } else if (current && current.status !== state.status) {
      setStateRaw((s) => ({ ...s, status: current.status === "scheduled" ? "scheduled" : "draft", scheduledFor: current.scheduledFor }))
    }
  }, [campaigns]) // eslint-disable-line react-hooks/exhaustive-deps

  const scheduledCount = campaigns.filter((item) => item.status === "scheduled").length
  const draftCount = campaigns.filter((item) => item.status === "draft").length
  const activeCount = new Set(subscribers.filter((row) => row.status === "active").map((row) => row.email)).size

  return (
    <div className="flex flex-col gap-6">
      {!emailConfigured && (
        <Alert>
          <MailIcon />
          <AlertTitle>Email isn&apos;t configured</AlertTitle>
          <AlertDescription>Add RESEND_API_KEY to the project&apos;s environment variables to enable sending. You can still write, save and preview emails.</AlertDescription>
        </Alert>
      )}

      <Tabs value={tab} onValueChange={(value) => setTab(String(value))}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <TabsList>
            <TabsTrigger value="compose">
              <PenSquareIcon data-icon="inline-start" /> Compose
            </TabsTrigger>
            <TabsTrigger value="subscribers">
              <UsersIcon data-icon="inline-start" /> Subscribers <Badge variant="secondary" className="ml-1 tabular-nums">{activeCount}</Badge>
            </TabsTrigger>
            <TabsTrigger value="history">
              <HistoryIcon data-icon="inline-start" /> Sent &amp; scheduled
              {scheduledCount + draftCount > 0 && <Badge variant="secondary" className="ml-1 tabular-nums">{scheduledCount + draftCount}</Badge>}
            </TabsTrigger>
          </TabsList>
          {tab === "compose" && (
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              {state.id ? (state.status === "scheduled" ? "Editing a scheduled email" : "Editing a saved draft") : "New email"}
              <Button type="button" size="sm" variant="outline" onClick={startNew}>
                <PlusIcon data-icon="inline-start" /> New email
              </Button>
            </div>
          )}
        </div>

        <TabsContent value="compose" className="mt-4">
          <Composer
            key={composerKey}
            state={state}
            setState={setState}
            dirty={dirty}
            onSaved={onSaved}
            subscribers={subscribers}
            audiences={audiences}
            adminEmail={adminEmail}
            emailConfigured={emailConfigured}
            today={today}
          />
        </TabsContent>
        <TabsContent value="subscribers" className="mt-4">
          <SubscriberTable subscribers={subscribers} onEmailSelected={emailSelected} />
        </TabsContent>
        <TabsContent value="history" className="mt-4">
          <CampaignList campaigns={campaigns} onOpen={openCampaign} />
        </TabsContent>
      </Tabs>
    </div>
  )
}
