import type { Metadata } from "next";
import { CalendarWorkspace } from "@/components/calendars/calendar-workspace";
import { SubscribersPanel } from "@/components/admin/subscribers/subscribers-panel";
import { adminWorkspace } from "@/lib/calendars/service";
import { getSessionUser } from "@/lib/cms/auth-helpers";
import { isEmailConfigured } from "@/lib/email/config";
import { audienceOptions, listSubscribers, recentAnnouncements } from "@/lib/email/subscribers";

export const metadata: Metadata = { title: "Calendar" };
export const dynamic = "force-dynamic";
// Bulk announcement sends run as a server action on this page.
export const maxDuration = 300;

async function subscriberData() {
  try {
    const [subscribers, history] = await Promise.all([listSubscribers(), recentAnnouncements()]);
    return { subscribers, history, audiences: audienceOptions(subscribers) };
  } catch (error) {
    console.log("[v0] Failed to load subscribers:", error);
    return null;
  }
}

export default async function CalendarBuilderPage() {
  const [workspace, user] = await Promise.all([adminWorkspace(), getSessionUser()]);
  const isAdmin = user?.role === "admin";
  const data = isAdmin ? await subscriberData() : null;

  return (
    <div className="flex flex-col gap-10">
      <CalendarWorkspace initial={workspace} admin />
      {isAdmin && data ? (
        <SubscribersPanel
          subscribers={data.subscribers}
          audiences={data.audiences}
          history={data.history}
          adminEmail={user.email}
          emailConfigured={isEmailConfigured()}
        />
      ) : null}
    </div>
  );
}
