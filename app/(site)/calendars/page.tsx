import type { Metadata } from "next";
import { CalendarWorkspace } from "@/components/calendars/calendar-workspace";
import { isMonth } from "@/lib/calendars/model";
import { publishedWorkspace } from "@/lib/calendars/service";

export const metadata: Metadata = {
  title: "Activities & Healthcare Calendars",
  description:
    "Explore published SSC activity and healthcare calendars, accessible daily agendas and printable monthly schedules for Willow Lane, Hickory, Maple and Oak.",
};
export const dynamic = "force-dynamic";

/** Links like /calendars?calendar=willow&month=2026-12 open that calendar and month. */
export default async function CalendarsPage({
  searchParams,
}: {
  searchParams: Promise<{ calendar?: string | string[]; month?: string | string[] }>;
}) {
  const params = await searchParams;
  const calendar = typeof params.calendar === "string" ? params.calendar : undefined;
  const month = typeof params.month === "string" && isMonth(params.month) ? params.month : undefined;
  return (
    <section className="mx-auto max-w-screen-2xl px-4 py-10 sm:px-6 sm:py-16">
      <CalendarWorkspace initial={await publishedWorkspace()} initialCalendarId={calendar} initialMonth={month} />
    </section>
  );
}
