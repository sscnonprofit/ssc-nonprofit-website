import { NextResponse } from "next/server"

import { runScheduledCampaigns } from "@/lib/email/campaigns"
import { runDigestJob } from "@/lib/email/digest"
import { runReminderJob } from "@/lib/email/events"

export const dynamic = "force-dynamic"
export const maxDuration = 300

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET
  const authorized = secret
    ? request.headers.get("authorization") === `Bearer ${secret}`
    : process.env.NODE_ENV !== "production"
  if (!authorized) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  const [digests, reminders, announcements] = await Promise.all([
    runDigestJob(),
    runReminderJob(),
    runScheduledCampaigns().catch((error) => ({ error: error instanceof Error ? error.message : "Failed" })),
  ])
  return NextResponse.json({ digests, reminders, announcements })
}
