import { clearMonth, isDate, monthKey, occurrences, type CalendarDocument } from "./model";
import { CalendarInputError, text, validateEvent } from "./validation";

export type ImportMonthInput = {
  mode?: string;
  events?: unknown[];
  notes?: { date?: unknown; text?: unknown; banner?: unknown }[];
  remove?: unknown[];
  replaceNotes?: boolean;
  source?: unknown;
};

/**
 * Applies a reviewed import to one calendar's month, in place.
 *  - "sync":    add the given activities and take this calendar off the `remove` occurrences
 *  - "add":     add the given activities only
 *  - "replace": clear the month first (one-offs removed, recurring schedule hidden)
 * Everything is validated before the document is touched. Returns a History summary.
 */
export function applyImport(doc: CalendarDocument, calendarId: string, month: string, data: ImportMonthInput) {
  const calendar = doc.calendars.find((c) => c.id === calendarId);
  if (!calendar) throw new CalendarInputError("Calendar not found");
  const mode = data.mode;
  if (mode !== "sync" && mode !== "add" && mode !== "replace") throw new CalendarInputError("Choose how to import");
  const events = Array.isArray(data.events) ? data.events : [];
  const notes = Array.isArray(data.notes) ? data.notes : [];
  const remove = Array.isArray(data.remove) ? data.remove : [];
  if (events.length > 400 || notes.length > 200 || remove.length > 400)
    throw new CalendarInputError("Import up to 400 activities at a time");
  if (!events.length && !notes.length && !remove.length && mode !== "replace")
    throw new CalendarInputError("Nothing selected to import");

  const values = events.map((raw, i) => {
    try {
      const e = validateEvent({ ...(raw as object), calendarIds: [calendarId], overrides: {} }, doc);
      if (!e.date.startsWith(month)) throw new CalendarInputError("Date is outside this month");
      return e;
    } catch (error) {
      const title = (raw as { title?: unknown })?.title;
      throw new CalendarInputError(
        `Row ${i + 1}${typeof title === "string" && title ? ` (${title.slice(0, 60)})` : ""}: ${(error as Error).message}`,
      );
    }
  });
  const noteValues = notes.map((n) => {
    const date = typeof n?.date === "string" ? n.date : "";
    const value = text(n?.text, 300);
    if (!isDate(date) || !date.startsWith(month) || !value)
      throw new CalendarInputError("Each day note needs a date in this month and some text");
    return { id: crypto.randomUUID(), date, calendarIds: [calendarId], text: value, banner: !!n.banner };
  });

  let removed = 0;
  if (mode === "replace") clearMonth(doc, calendarId, month);
  else if (mode === "sync" && remove.length) {
    // Take this calendar off each listed activity for that one date; other calendars keep theirs.
    const current = new Map(occurrences(doc, month).map((e) => [e.id, e]));
    for (const raw of remove) {
      const eventId = text(raw, 150);
      const e = current.get(eventId);
      if (!e || !e.calendarIds.includes(calendarId)) continue;
      removed++;
      if (e.seriesId) {
        const s = doc.series.find((v) => v.id === e.seriesId);
        if (!s) continue;
        // Use the series' own calendars, not just those generated this month, so other calendars keep this date.
        const others = (s.exceptions[e.date]?.calendarIds ?? s.calendarIds).filter((c) => c !== calendarId);
        s.exceptions[e.date] = others.length
          ? { ...s.exceptions[e.date], calendarIds: others }
          : { calendarIds: [], cancelled: true };
      } else {
        doc.events = doc.events.flatMap((v) => {
          if (v.id !== eventId) return [v];
          const calendarIds = v.calendarIds.filter((c) => c !== calendarId);
          if (!calendarIds.length) return [];
          const overrides = { ...v.overrides };
          delete overrides[calendarId];
          return [{ ...v, calendarIds, overrides }];
        });
      }
    }
  }
  if (data.replaceNotes && mode !== "add")
    doc.notes = doc.notes.flatMap((n) => {
      if (!n.date.startsWith(month) || !n.calendarIds.includes(calendarId)) return [n];
      const calendarIds = n.calendarIds.filter((c) => c !== calendarId);
      return calendarIds.length ? [{ ...n, calendarIds }] : [];
    });
  doc.events.push(...values.map((e) => ({ ...e, id: crypto.randomUUID(), seriesId: undefined })));
  doc.notes.push(...noteValues);
  doc.months[monthKey(calendarId, month)] ||= {
    generated: false,
    status: "draft",
    headerImage: "",
    snapshot: [],
    notes: [],
  };

  const source = typeof data.source === "string" && data.source ? ` from ${data.source.slice(0, 80)}` : "";
  const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  return `Imported${source} into ${calendar.name}, ${month}: ${[
    plural(values.length, "activity", "activities"),
    plural(noteValues.length, "day note", "day notes"),
    removed ? `took off ${removed}` : "",
  ]
    .filter(Boolean)
    .join(", ")}${mode === "replace" ? " (replaced the month)" : ""}`;
}
