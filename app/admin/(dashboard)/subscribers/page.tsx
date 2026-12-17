import type { Metadata } from "next"
import { redirect } from "next/navigation"

import { SubscribersPanel } from "@/components/admin/subscribers/subscribers-panel"
import { facilityToday } from "@/lib/calendars/model"
import { getSessionUser, userCan } from "@/lib/cms/auth-helpers"
import { isInterrupted, listCampaigns } from "@/lib/email/campaigns"
import { isEmailConfigured } from "@/lib/email/config"
import { audienceOptions, listSubscribers } from "@/lib/email/subscribers"

export const metadata: Metadata = { title: "Email subscribers" }
export const dynamic = "force-dynamic"
// Bulk announcement sends run as a server action on this page.
export const maxDuration = 300

export default async function SubscribersAdminPage() {
  const user = await getSessionUser()
  if (!user || !userCan(user, "manage_subscribers")) redirect("/admin")

  const [subscribers, campaigns] = await Promise.all([listSubscribers(), listCampaigns()])
  const now = Date.now()

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="font-serif text-2xl font-semibold text-foreground">Email subscribers</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Write, test, schedule and send emails to people who signed up on the website, and see how each send went.
        </p>
      </div>
      <SubscribersPanel
        subscribers={subscribers}
        audiences={audienceOptions(subscribers)}
        campaigns={campaigns.map((campaign) => ({ ...campaign, interrupted: isInterrupted(campaign, now) }))}
        adminEmail={user.email}
        emailConfigured={isEmailConfigured()}
        today={facilityToday()}
      />
    </div>
  )
}
