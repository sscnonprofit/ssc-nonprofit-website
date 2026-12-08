import { facilityToday, type Calendar, type CalendarDocument } from "./model";

/** A published activity-calendar entry, flattened for the public events views. */
export type ActivityItem = {
  key: string;
  calendarId: string;
  date: string;
  time: string;
  endTime: string;
  allDay: boolean;
  title: string;
  host: string;
  location: string;
  detail: string;
  notes: string;
  category: string;
  featured: boolean;
  banner: boolean;
  cancelled: boolean;
  signUp: boolean;
  contact: string;
};

export type ActivityCalendar = {
  id: string;
  name: string;
  subtitle: string;
  color: Calendar["color"];
  printMode: Calendar["printMode"];
  /** Published months, oldest first. */
  months: string[];
  /** The month to show by default: this month if published, else the nearest published one. */
  currentMonth: string | null;
};

/** Public calendars with their published months. Pass a `publicDocument()`. */
export function activityCalendars(doc: CalendarDocument): ActivityCalendar[] {
  const today = facilityToday().slice(0, 7);
  return [...doc.calendars]
    .filter((c) => c.visibility === "public" && !c.archived)
    .sort((a, b) => a.order - b.order)
    .map((c) => {
      const months = Object.entries(doc.months)
        .filter(([key, state]) => key.startsWith(`${c.id}:`) && state.status === "published")
        .map(([key]) => key.slice(c.id.length + 1))
        .sort();
      const past = months.filter((m) => m <= today);
      return {
        id: c.id,
        name: c.name,
        subtitle: c.subtitle,
        color: c.color,
        printMode: c.printMode,
        months,
        currentMonth: months.includes(today) ? today : (past.at(-1) ?? months[0] ?? null),
      };
    });
}

/** Every published activity between two months (inclusive), one item per calendar. */
export function publicActivities(doc: CalendarDocument, fromMonth: string, toMonth: string): ActivityItem[] {
  const items: ActivityItem[] = [];
  const publicIds = new Set(doc.calendars.filter((c) => c.visibility === "public" && !c.archived).map((c) => c.id));
  for (const e of doc.events) {
    const month = e.date.slice(0, 7);
    if (month < fromMonth || month > toMonth || !e.title) continue;
    const location = doc.locations.find((l) => l.id === e.locationId);
    for (const calendarId of e.calendarIds) {
      if (!publicIds.has(calendarId)) continue;
      items.push({
        key: `${calendarId}:${e.id}`,
        calendarId,
        date: e.date,
        time: e.allDay ? "" : e.time,
        endTime: e.allDay ? "" : e.endTime,
        allDay: e.allDay,
        title: e.title,
        host: e.host,
        location: location ? `${location.name}${location.code && location.code !== location.name ? ` (${location.code})` : ""}` : "",
        detail: e.detail,
        notes: e.notes,
        category: e.category,
        featured: e.featured,
        banner: e.banner,
        cancelled: !!e.cancelled,
        signUp: e.signUp,
        contact: e.contact,
      });
    }
  }
  return items.sort(
    (a, b) => a.date.localeCompare(b.date) || (a.allDay ? "" : a.time).localeCompare(b.allDay ? "" : b.time) || a.title.localeCompare(b.title),
  );
}
