import type { Metadata } from "next";
import { CalendarWorkspace } from "@/components/calendars/calendar-workspace";
import { getSessionUser, userCan } from "@/lib/cms/auth-helpers";
import { isMonth } from "@/lib/calendars/model";
import { adminWorkspace } from "@/lib/calendars/service";

export const metadata: Metadata = { title: "Calendar" };
export const dynamic = "force-dynamic";
// "Email subscribers" runs as a server action on this page and sends one message at a time.
export const maxDuration = 300;
export default async function CalendarBuilderPage({
  searchParams,
}: {
  searchParams: Promise<{ calendar?: string | string[]; month?: string | string[] }>;
}) {
  const params = await searchParams;
  const user = await getSessionUser();
  return (
    <CalendarWorkspace
      initial={await adminWorkspace()}
      admin
      canEmailSubscribers={userCan(user, "manage_subscribers")}
      initialCalendarId={typeof params.calendar === "string" ? params.calendar : undefined}
      initialMonth={typeof params.month === "string" && isMonth(params.month) ? params.month : undefined}
    />
  );
}
