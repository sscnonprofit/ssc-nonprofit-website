"use client";

import { useEffect, useState } from "react";
import useSWR from "swr";
import Link from "next/link";
import {
  ChevronLeft,
  ChevronRight,
  Plus,
  Printer,
  Settings,
  History,
  CalendarDays,
  ListPlus,
  Copy,
  RefreshCw,
  Eraser,
  FileUp,
  StickyNote,
  Send,
  EyeOff,
  CalendarPlus,
  Mail,
  MapPin,
} from "lucide-react";
import { toast } from "sonner";
import { Button, buttonVariants } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Alert, AlertTitle, AlertDescription } from "@/components/ui/alert";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { CalendarView, EventDetails } from "./calendar-view";
import { EventEditor, selectClass } from "./event-editor";
import { CalendarSettings } from "./calendar-settings";
import { CalendarGuide } from "./calendar-guide";
import { EmailSubscribersDialog } from "./email-subscribers-dialog";
import { ImportDialog } from "./import-dialog";
import { NotesDialog } from "./notes-dialog";
import {
  blankEvent,
  CATEGORIES,
  facilityToday,
  monthKey,
  monthLabel,
  timeLabel,
  notesFor,
  occurrences,
  shiftMonth,
  warnings,
  type CalendarDocument,
  type CalendarEvent,
  type Workspace,
} from "@/lib/calendars/model";
import type { CalendarAction } from "@/lib/calendars/service";
import { cn } from "@/lib/utils";

async function fetcher(url: string) {
  const res = await fetch(url);
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "Could not load calendars");
  return data;
}
export function CalendarWorkspace({
  initial,
  admin = false,
  initialCalendarId,
  initialMonth,
  canEmailSubscribers = false,
}: {
  initial: Workspace | CalendarDocument;
  admin?: boolean;
  /** Signed-in user may email subscribers (the "manage_subscribers" permission). */
  canEmailSubscribers?: boolean;
  /** From ?calendar= in the URL. */
  initialCalendarId?: string;
  /** From ?month= in the URL. */
  initialMonth?: string;
}) {
  const {
    data,
    mutate,
    error: loadError,
  } = useSWR<Workspace | CalendarDocument>(
    `/api/calendars${admin ? "?admin=1" : ""}`,
    fetcher,
    { fallbackData: initial, revalidateOnFocus: false },
  );
  const workspace = admin ? (data as Workspace) : undefined;
  const doc = (admin ? workspace!.document : data) as CalendarDocument;
  const calendars = [...doc.calendars]
    .filter((c) => !c.archived)
    .sort((a, b) => a.order - b.order);
  const [calendarId, setCalendarId] = useState(() =>
    initialCalendarId &&
    (initialCalendarId === "all" || calendars.some((c) => c.id === initialCalendarId))
      ? initialCalendarId
      : calendars[0]?.id || "all",
  );
  /** Months that have a calendar (published ones, on the public site), for one calendar or all. */
  const monthsFor = (id: string) =>
    [
      ...new Set(
        Object.entries(doc.months)
          .filter(([k, s]) => (id === "all" || k.startsWith(`${id}:`)) && (admin || s.status === "published"))
          .map(([k]) => k.split(":")[1]),
      ),
    ].sort();
  const pickMonth = (id: string) => {
    const now = facilityToday().slice(0, 7);
    const months = monthsFor(id);
    return months.includes(now) ? now : months.filter((m) => m <= now).at(-1) || months[0] || now;
  };
  const [month, setMonth] = useState(() => initialMonth || pickMonth(calendarId));
  const availableMonths = monthsFor(calendarId);

  // Keep the address bar in step, so the page can be bookmarked or shared.
  useEffect(() => {
    const url = new URL(window.location.href);
    url.searchParams.set("calendar", calendarId);
    url.searchParams.set("month", month);
    if (url.href !== window.location.href) window.history.replaceState(null, "", url);
  }, [calendarId, month]);
  // Links like /calendars?…#day-2026-12-07 jump to that day once the page has rendered.
  useEffect(() => {
    const hash = window.location.hash.slice(1);
    if (!hash.startsWith("day-")) return;
    const wide = window.matchMedia("(min-width: 1024px)").matches;
    window.setTimeout(
      () => document.getElementById(wide ? `grid-${hash}` : hash)?.scrollIntoView({ behavior: "smooth", block: "center" }),
      150,
    );
  }, []);
  const [category, setCategory] = useState("all"),
    [large, setLarge] = useState(false),
    [pending, setPending] = useState(false);
  const [selected, setSelected] = useState<CalendarEvent | null>(null),
    [panel, setPanel] = useState("");
  const [error, setError] = useState("");
  const calendar = calendars.find((c) => c.id === calendarId);
  const editable = calendars.filter(
    (c) =>
      !!workspace &&
      (workspace.role === "admin" ||
        (workspace.role === "editor" && c.editorIds.includes(workspace.userId))),
  );
  const canEdit = !!calendar && editable.includes(calendar);
  const all = occurrences(doc, month);
  const events = all.filter(
    (e) =>
      (calendarId === "all" || e.calendarIds.includes(calendarId)) &&
      (category === "all" || e.category === category),
  );
  const notes = admin
    ? calendars
        .filter((c) => calendarId === "all" || c.id === calendarId)
        .flatMap((c) => notesFor(doc, c, month))
    : doc.notes.filter(
        (n) =>
          n.date.startsWith(month) &&
          (calendarId === "all" || n.calendarIds.includes(calendarId)),
      );
  const dedupedNotes = [
    ...new Map(notes.map((n) => [`${n.id}:${n.text}`, n])).values(),
  ];
  const issues = calendar ? warnings(all, calendarId) : [];
  const state = doc.months[monthKey(calendarId, month)];
  const monthCount = all.filter((e) => e.calendarIds.includes(calendarId)).length;
  const monthNotes = doc.notes.filter(
    (n) => n.date.startsWith(month) && n.calendarIds.includes(calendarId),
  ).length;
  const hasSchedule = doc.series.some((s) => s.calendarIds.includes(calendarId));
  async function run(action: Omit<CalendarAction, "version">) {
    if (!workspace || pending) return false;
    setPending(true);
    setError("");
    try {
      const res = await fetch("/api/calendars", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...action, version: workspace.version }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Unable to save");
      await mutate(json, false);
      toast.success("Calendar saved");
      return true;
    } catch (e) {
      const message = e instanceof Error ? e.message : "Unable to save";
      setError(message);
      toast.error(message);
      return false;
    } finally {
      setPending(false);
    }
  }
  const base = { calendarId, month };
  return (
    <div className="flex min-w-0 flex-col gap-6 font-sans text-foreground">
      <header className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex flex-col gap-2">
          <p className="text-sm font-semibold uppercase tracking-wider text-muted-foreground">
            {admin
              ? "Resident life · Calendar"
              : "Sheboygan Senior Community"}
          </p>
          <h1 className="text-balance font-sans text-3xl font-semibold tracking-tight">
            {admin ? "Activity calendars" : "A good day starts here."}
          </h1>
          <p className="max-w-xl text-base leading-relaxed text-muted-foreground">
            {admin
              ? "Plan once. Share across neighborhoods. Print with confidence."
              : "Find familiar favorites, new experiences and time together. Choose your community below."}
          </p>
        </div>
        {admin && (
          <Link
            href="/calendars"
            className={cn(buttonVariants({ variant: "outline" }), "min-h-11")}
          >
            Public calendar
          </Link>
        )}
      </header>
      {(error || loadError) && (
        <Alert variant="destructive">
          <AlertTitle>Could not save or load</AlertTitle>
          <AlertDescription>
            {error || loadError?.message}
            <Button
              variant="outline"
              className="min-h-11"
              onClick={() => {
                mutate();
                setError("");
              }}
            >
              Reload latest version
            </Button>
          </AlertDescription>
        </Alert>
      )}
      <section
        className="flex flex-col gap-4 rounded-xl border border-border bg-card p-4 text-card-foreground"
        aria-label="Calendar controls"
      >
        {!admin && calendars.length > 0 && (
          <div role="tablist" aria-label="Choose a calendar" className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {[...calendars, { id: "all", name: "All calendars", subtitle: "Every community together" }].map((c) => {
              const on = calendarId === c.id;
              return (
                <button
                  key={c.id}
                  type="button"
                  role="tab"
                  aria-selected={on}
                  onClick={() => {
                    setCalendarId(c.id);
                    if (!monthsFor(c.id).includes(month)) setMonth(pickMonth(c.id));
                  }}
                  className={cn(
                    "flex min-h-16 flex-col items-start justify-center rounded-xl border-2 px-4 py-3 text-left transition-colors",
                    on ? "border-primary bg-primary/5" : "border-border hover:bg-muted",
                  )}
                >
                  <span className="text-lg font-semibold leading-tight">{c.name}</span>
                  {c.subtitle && <span className="text-sm text-muted-foreground">{c.subtitle}</span>}
                </button>
              );
            })}
          </div>
        )}
        <div className="flex flex-col gap-3 md:flex-row md:items-end">
          {admin && (
            <Field className="flex-1">
              <FieldLabel htmlFor="calendar-select">
                Community calendar
              </FieldLabel>
              <select
                id="calendar-select"
                className={selectClass}
                value={calendarId}
                onChange={(e) => setCalendarId(e.target.value)}
              >
                {calendars.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
                <option value="all">All calendars</option>
              </select>
            </Field>
          )}
          <Field className="md:w-48">
            <FieldLabel htmlFor="category-select">Category</FieldLabel>
            <select
              id="category-select"
              className={selectClass}
              value={category}
              onChange={(e) => setCategory(e.target.value)}
            >
              <option value="all">All activities</option>
              {CATEGORIES.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </Field>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
          <div className="flex items-center gap-1">
            <Button
              variant="outline"
              size="icon"
              className="min-h-11 min-w-11"
              aria-label="Previous month"
              onClick={() => setMonth(shiftMonth(month, -1))}
            >
              <ChevronLeft />
            </Button>
            <label className="sr-only" htmlFor="calendar-month">
              Month
            </label>
            <Input
              id="calendar-month"
              type="month"
              className="min-h-11 w-44 text-base"
              value={month}
              onChange={(e) => e.target.value && setMonth(e.target.value)}
            />
            <Button
              variant="outline"
              size="icon"
              className="min-h-11 min-w-11"
              aria-label="Next month"
              onClick={() => setMonth(shiftMonth(month, 1))}
            >
              <ChevronRight />
            </Button>
          </div>
          <Button
            variant="outline"
            className="min-h-11"
            onClick={() => {
              const today = facilityToday();
              setMonth(today.slice(0, 7));
              window.setTimeout(
                () =>
                  document
                    .getElementById(`day-${today}`)
                    ?.scrollIntoView({ behavior: "smooth", block: "start" }),
                50,
              );
            }}
          >
            Today
          </Button>
        </div>
        <div className="flex flex-wrap gap-2">
          {canEdit && (
            <Button
              className="min-h-11"
              onClick={() => setSelected(blankEvent(`${month}-01`, calendarId))}
            >
              <Plus data-icon="inline-start" />
              Add activity
            </Button>
          )}
          {editable.length > 0 && (
            <Button
              variant={canEdit ? "outline" : "default"}
              className="min-h-11"
              onClick={() => setPanel("import")}
            >
              <FileUp data-icon="inline-start" />
              Import PDF
            </Button>
          )}
          <Button
            variant="outline"
            className="min-h-11"
            onClick={() => setPanel("print")}
          >
            <Printer data-icon="inline-start" />
            Print / PDF
          </Button>
          {!admin && (
            <>
              <Button
                variant="outline"
                className="min-h-11"
                aria-pressed={large}
                onClick={() => setLarge((v) => !v)}
              >
                {large ? "Standard text" : "Larger text"}
              </Button>
              {calendar && (
                <a
                  href={`/api/calendars/ics?calendar=${encodeURIComponent(calendar.id)}`}
                  className={cn(buttonVariants({ variant: "outline" }), "min-h-11")}
                >
                  <CalendarPlus data-icon="inline-start" />
                  Add to my phone
                </a>
              )}
              <Link
                href="/upcoming-events#subscribe"
                className={cn(buttonVariants({ variant: "outline" }), "min-h-11")}
              >
                <Mail data-icon="inline-start" />
                Email it to me
              </Link>
            </>
          )}
          {admin && workspace?.role === "admin" && (
            <Button
              variant="outline"
              className="min-h-11"
              onClick={() => setPanel("settings")}
            >
              <Settings data-icon="inline-start" />
              Manage
            </Button>
          )}
        </div>
      </section>
      <section className="flex flex-col gap-3" aria-label="Month overview">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="text-2xl font-semibold tracking-tight">
            {monthLabel(month)}
          </h2>
          {admin && (
            <Badge variant="secondary">
              {state?.status === "published"
                ? "Published snapshot · editing draft"
                : "Draft"}
            </Badge>
          )}
          <span className="text-sm text-muted-foreground">
            {events.length} activities
          </span>
        </div>
        {calendar && (
          <p className="text-base text-muted-foreground">{calendar.subtitle}</p>
        )}
        <div className="flex flex-wrap gap-x-5 gap-y-2">
          {calendars
            .filter((c) => calendarId === "all" || c.id === calendarId)
            .map((c) => (
              <span key={c.id} className="flex items-center gap-2 text-sm">
                <span
                  className={cn(
                    "size-3 rounded-full",
                    c.color === "wine" ? "bg-primary" : "bg-accent",
                  )}
                  aria-hidden="true"
                />
                {c.name}
              </span>
            ))}
        </div>
        {!admin && availableMonths.length > 1 && (
          <div className="flex flex-wrap gap-2" role="group" aria-label="Posted months">
            {availableMonths.map((m) => (
              <Button
                key={m}
                size="sm"
                variant={m === month ? "default" : "outline"}
                aria-pressed={m === month}
                className="min-h-11 rounded-full px-4"
                onClick={() => setMonth(m)}
              >
                {monthLabel(m)}
              </Button>
            ))}
          </div>
        )}
        {!admin && !events.length && (
          <div className="flex flex-col items-start gap-3 rounded-xl border border-dashed border-border p-6">
            <p className="text-lg font-semibold">
              {availableMonths.includes(month)
                ? "No activities match this filter."
                : `The ${monthLabel(month)} calendar hasn’t been posted yet.`}
            </p>
            {!availableMonths.includes(month) && availableMonths.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {availableMonths.map((m) => (
                  <Button key={m} variant="outline" className="min-h-11" onClick={() => setMonth(m)}>
                    See {monthLabel(m)}
                  </Button>
                ))}
              </div>
            )}
            {category !== "all" && (
              <Button variant="outline" className="min-h-11" onClick={() => setCategory("all")}>
                Show all activities
              </Button>
            )}
          </div>
        )}
        {!admin && <TodayCard document={doc} events={all} calendarId={calendarId} month={month} onEvent={setSelected} />}
        {canEdit && (
          <div className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4">
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span className="font-medium">{calendar!.name}:</span>
              <Badge variant={state?.status === "published" ? "default" : "outline"}>
                {state?.status === "published" ? "Published" : "Not published"}
              </Badge>
              <span className="text-muted-foreground">
                {monthCount} {monthCount === 1 ? "activity" : "activities"} · {monthNotes} day {monthNotes === 1 ? "note" : "notes"}
                {hasSchedule ? ` · recurring schedule ${state?.generated ? "on" : "not generated"}` : ""}
              </span>
            </div>
            {monthCount === 0 && (
              <p className="text-base leading-relaxed text-muted-foreground">
                This month is empty. Import the PDF you made the calendar in
                {hasSchedule ? ", generate the recurring schedule," : ""} or copy last month to get started.
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              <Button
                variant={monthCount === 0 ? "default" : "outline"}
                className="min-h-11"
                onClick={() => setPanel("import")}
              >
                <FileUp data-icon="inline-start" />
                Import PDF
              </Button>
              <Button
                variant="outline"
                className="min-h-11"
                onClick={() => setPanel("list")}
              >
                <ListPlus data-icon="inline-start" />
                Paste a list
              </Button>
              {hasSchedule && (
                <Button
                  variant="outline"
                  className="min-h-11"
                  disabled={pending}
                  onClick={() =>
                    run({ action: "month", ...base, data: { generate: true } })
                  }
                >
                  <RefreshCw data-icon="inline-start" />
                  {state?.generated ? "Regenerate schedule" : "Generate schedule"}
                </Button>
              )}
              <Button
                variant="outline"
                className="min-h-11"
                disabled={pending}
                onClick={() => {
                  if (
                    window.confirm(
                      "Copy last month’s one-off activities to the same day numbers? Recurring series are not copied.",
                    )
                  )
                    run({ action: "copyPrevious", ...base });
                }}
              >
                <Copy data-icon="inline-start" />
                Copy last month
              </Button>
              <Button
                variant="outline"
                className="min-h-11"
                onClick={() => setPanel("note")}
              >
                <StickyNote data-icon="inline-start" />
                Day notes{monthNotes ? ` (${monthNotes})` : ""}
              </Button>
              {workspace?.role === "admin" && (
                <>
                  <Button
                    className="min-h-11"
                    disabled={pending || !monthCount}
                    onClick={async () => {
                      if (
                        !window.confirm(
                          `Publish ${calendar!.name} for ${monthLabel(month)} to residents?`,
                        )
                      )
                        return;
                      const publishedCalendar = calendar!;
                      const ok = await run({
                        action: "month",
                        ...base,
                        data: { publish: true },
                      });
                      // Right after publishing is when people want to tell subscribers.
                      if (ok && canEmailSubscribers && publishedCalendar.visibility === "public")
                        toast(`${publishedCalendar.name} for ${monthLabel(month)} is live`, {
                          description: "Email it to the people subscribed to this calendar?",
                          duration: 12000,
                          action: { label: "Email subscribers", onClick: () => setPanel("email") },
                        });
                    }}
                  >
                    <Send data-icon="inline-start" />
                    {state?.status === "published" ? "Publish changes" : "Publish month"}
                  </Button>
                  {state?.status === "published" && (
                    <Button
                      variant="outline"
                      className="min-h-11"
                      disabled={pending}
                      onClick={() => {
                        if (
                          window.confirm(
                            "Remove this month from the public calendar?",
                          )
                        )
                          run({
                            action: "month",
                            ...base,
                            data: { unpublish: true },
                          });
                      }}
                    >
                      <EyeOff data-icon="inline-start" />
                      Unpublish
                    </Button>
                  )}
                  <Button
                    variant="outline"
                    className="min-h-11"
                    onClick={() => setPanel("history")}
                  >
                    <History data-icon="inline-start" />
                    History & undo
                  </Button>
                </>
              )}
              {canEmailSubscribers && calendar!.visibility === "public" && (
                <Button
                  variant="outline"
                  className="min-h-11"
                  disabled={pending || state?.status !== "published"}
                  title={state?.status === "published" ? undefined : "Publish this month first"}
                  onClick={() => setPanel("email")}
                >
                  <Mail data-icon="inline-start" />
                  Email subscribers
                </Button>
              )}
              <Button
                variant="ghost"
                className="min-h-11 text-destructive hover:text-destructive"
                disabled={pending || !monthCount}
                onClick={() => {
                  if (
                    window.confirm(
                      [
                        `Clear all ${monthCount} ${monthCount === 1 ? "activity" : "activities"} from ${calendar!.name} for ${monthLabel(month)}?`,
                        "One-off activities are removed and the recurring schedule is hidden until you generate it again. Day notes are kept.",
                        state?.status === "published"
                          ? "The published calendar stays live until you publish again."
                          : "",
                        "An admin can undo this from History.",
                      ]
                        .filter(Boolean)
                        .join("\n\n"),
                    )
                  )
                    run({ action: "clearMonth", ...base });
                }}
              >
                <Eraser data-icon="inline-start" />
                Clear month
              </Button>
            </div>
            <p className="text-sm leading-relaxed text-muted-foreground">
              Changes are saved as a draft{state?.status === "published" ? "; residents keep seeing the published version until you publish again" : ""}.
              Drag activities between days on desktop, or edit their date on mobile.
            </p>
          </div>
        )}
        {admin && issues.length > 0 && (
          <details className="rounded-lg border border-border bg-muted/40 p-3">
            <summary className="min-h-11 cursor-pointer py-2 font-medium">
              {issues.length} planning warnings
            </summary>
            <ul className="flex list-disc flex-col gap-2 pl-5 text-sm leading-relaxed">
              {issues.map((s) => (
                <li key={s}>{s}</li>
              ))}
            </ul>
            <p className="pt-3 text-sm text-muted-foreground">
              Events without end times are checked for identical start times.
              Add end times for full overlap checks.
            </p>
          </details>
        )}
      </section>
      <CalendarView
        document={doc}
        month={month}
        events={events}
        notes={dedupedNotes}
        calendarId={calendarId}
        large={large}
        onEvent={(e) =>
          setSelected(admin ? all.find((v) => v.id === e.id) || e : e)
        }
        onDay={
          canEdit
            ? (date) => setSelected(blankEvent(date, calendarId))
            : undefined
        }
        onMove={
          canEdit
            ? (event, date) =>
                run({ action: "event", data: { ...event, date }, scope: "one" })
            : undefined
        }
      />
      <CalendarGuide
        locations={doc.locations.filter((l) =>
          calendars.some(
            (c) =>
              (calendarId === "all" || c.id === calendarId) &&
              c.locationIds.includes(l.id),
          ),
        )}
        calendars={calendars.filter((c) => c.visibility === "public")}
      />
      {selected &&
        (admin &&
        (workspace?.role === "admin" ||
          (workspace?.role === "editor" &&
            selected.calendarIds.every((id) =>
              doc.calendars
                .find((c) => c.id === id)
                ?.editorIds.includes(workspace.userId),
            ))) ? (
          <EventEditor
            key={selected.id || selected.date}
            event={selected}
            document={doc}
            pending={pending}
            onClose={() => setSelected(null)}
            onSave={async (event, scope) => {
              if (await run({ action: "event", data: event, scope }))
                setSelected(null);
            }}
            onDelete={async (id) => {
              if (await run({ action: "delete", id })) setSelected(null);
            }}
          />
        ) : (
          <EventDetails
            event={selected}
            document={doc}
            onClose={() => setSelected(null)}
          />
        ))}
      {panel === "settings" && workspace && (
        <CalendarSettings
          workspace={workspace}
          pending={pending}
          run={run}
          onClose={() => setPanel("")}
        />
      )}
      {(panel === "import" || panel === "list") && workspace && (
        <ImportDialog
          document={doc}
          calendars={editable}
          calendarId={calendarId}
          month={month}
          source={panel === "list" ? "list" : "pdf"}
          pending={pending}
          onClose={() => setPanel("")}
          onImport={async (targetCalendar, targetMonth, payload) => {
            const ok = await run({
              action: "importMonth",
              calendarId: targetCalendar,
              month: targetMonth,
              data: payload,
            });
            if (ok) {
              setCalendarId(targetCalendar);
              setMonth(targetMonth);
            }
            return ok;
          }}
        />
      )}
      {panel === "email" && calendar && canEmailSubscribers && (
        <EmailSubscribersDialog
          calendarId={calendar.id}
          calendarName={calendar.name}
          month={month}
          onClose={() => setPanel("")}
        />
      )}
      {panel === "note" && calendar && (
        <NotesDialog
          document={doc}
          calendar={calendar}
          month={month}
          pending={pending}
          run={run}
          onClose={() => setPanel("")}
        />
      )}
      {panel === "print" && (
        <PrintDialog
          document={doc}
          calendarId={calendarId}
          month={month}
          admin={admin}
          canEdit={canEdit}
          pending={pending}
          onClose={() => setPanel("")}
          onHeader={(url) =>
            run({ action: "month", ...base, data: { headerImage: url } })
          }
        />
      )}
      {panel === "history" && (
        <Dialog open onOpenChange={(v) => !v && setPanel("")}>
          <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-xl [&_[data-slot=dialog-close]]:min-h-11 [&_[data-slot=dialog-close]]:min-w-11">
            <DialogHeader>
              <DialogTitle>Change history</DialogTitle>
              <DialogDescription>
                Restore a complete workspace to its state before a change.
                Restoration is itself recorded.
              </DialogDescription>
            </DialogHeader>
            {!workspace?.history.length && (
              <p>No changes yet. Your first save will appear here.</p>
            )}
            {workspace?.history.map((h) => (
              <div
                key={h.id}
                className="flex flex-col gap-2 border-b border-border py-3"
              >
                <p className="font-medium">{h.summary}</p>
                <p className="text-sm text-muted-foreground">
                  {h.actorName} · {new Date(h.createdAt).toLocaleString()}
                </p>
                <Button
                  variant="outline"
                  className="min-h-11"
                  disabled={pending}
                  onClick={() => {
                    if (
                      window.confirm(
                        "Restore the entire calendar workspace, including publication snapshots and settings?",
                      )
                    )
                      run({ action: "restore", id: String(h.id) });
                  }}
                >
                  Restore this version
                </Button>
              </div>
            ))}
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}

/** Public "what's on today" summary, shown when today falls in the month being viewed. */
function TodayCard({
  document: doc,
  events,
  calendarId,
  month,
  onEvent,
}: {
  document: CalendarDocument;
  events: CalendarEvent[];
  calendarId: string;
  month: string;
  onEvent: (event: CalendarEvent) => void;
}) {
  const today = facilityToday();
  if (!today.startsWith(month)) return null;
  const list = events
    .filter((e) => e.date === today && e.title && (calendarId === "all" || e.calendarIds.includes(calendarId)))
    .sort((a, b) => (a.allDay ? "" : a.time).localeCompare(b.allDay ? "" : b.time));
  if (!list.length) return null;
  const now = new Intl.DateTimeFormat("en-GB", { timeZone: "America/Chicago", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date());
  const next = list.find((e) => !e.allDay && !e.cancelled && e.time >= now);
  return (
    <section aria-labelledby="today-heading" className="rounded-xl border-2 border-primary/30 bg-primary/5 p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 id="today-heading" className="text-xl font-semibold">
          Today ·{" "}
          {new Date(`${today}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" })}
        </h3>
        {next && (
          <p className="text-base">
            Up next: <span className="font-semibold">{timeLabel(next.time)} {next.title}</span>
          </p>
        )}
      </div>
      <ul className="mt-3 grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
        {list.map((e) => {
          const location = doc.locations.find((l) => l.id === e.locationId);
          const past = !e.allDay && (e.endTime || e.time) < now;
          return (
            <li key={e.id}>
              <button
                type="button"
                onClick={() => onEvent(e)}
                className={cn(
                  "flex min-h-11 w-full items-start gap-3 rounded-lg bg-card px-3 py-2 text-left hover:bg-muted",
                  past && "opacity-60",
                )}
              >
                <span className="w-20 shrink-0 font-medium tabular-nums">{e.allDay ? "All day" : timeLabel(e.time)}</span>
                <span className="min-w-0 flex-1">
                  <span className={cn("block leading-snug", e.featured && "font-semibold", e.cancelled && "line-through")}>{e.title}</span>
                  {location && (
                    <span className="flex items-center gap-1 text-sm text-muted-foreground">
                      <MapPin className="size-3.5" aria-hidden="true" />
                      {location.name}
                    </span>
                  )}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function PrintDialog({
  document: doc,
  calendarId,
  month,
  admin,
  canEdit,
  pending,
  onClose,
  onHeader,
}: {
  document: CalendarDocument;
  calendarId: string;
  month: string;
  admin: boolean;
  canEdit: boolean;
  pending: boolean;
  onClose: () => void;
  onHeader: (url: string) => Promise<boolean>;
}) {
  const [target, setTarget] = useState(calendarId),
    [mode, setMode] = useState(
      doc.calendars.find((c) => c.id === calendarId)?.printMode || "month",
    );
  const [image, setImage] = useState(
    doc.months[monthKey(calendarId, month)]?.headerImage || "",
  );
  const url = `/api/calendars/pdf?month=${month}&calendar=${target}&mode=${mode}${admin ? "&admin=1" : ""}`;
  const {
    data,
    error,
    mutate: recheck,
  } = useSWR<{ overflow: string[]; warnings: string[] }>(
    `${url}&check=1`,
    fetcher,
    { revalidateOnFocus: false },
  );
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-lg [&_[data-slot=dialog-close]]:min-h-11 [&_[data-slot=dialog-close]]:min-w-11">
        <DialogHeader>
          <DialogTitle>Print with confidence</DialogTitle>
          <DialogDescription>
            Server-generated landscape letter PDF. Fixed weekday headers and
            date positions never move with event text.
          </DialogDescription>
        </DialogHeader>
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="print-target">Calendar pages</FieldLabel>
            <select
              id="print-target"
              className={selectClass}
              value={target}
              onChange={(e) => setTarget(e.target.value)}
            >
              {doc.calendars
                .filter((c) => !c.archived)
                .map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              <option value="all">Each calendar on its own pages</option>
            </select>
          </Field>
          <Field>
            <FieldLabel htmlFor="print-mode">Format</FieldLabel>
            <select
              id="print-mode"
              className={selectClass}
              value={mode}
              onChange={(e) => setMode(e.target.value as typeof mode)}
            >
              <option value="month">Monthly grid · auto-fit</option>
              <option value="week">Weekly grid · one week per page</option>
              <option value="large">Large print · one day per page</option>
            </select>
          </Field>
          {canEdit && (
            <Field>
              <FieldLabel htmlFor="header-image">
                This month’s header image URL (PNG/JPEG)
              </FieldLabel>
              <Input
                id="header-image"
                className="min-h-11 text-base"
                value={image}
                onChange={(e) => setImage(e.target.value)}
              />
              <p className="text-sm text-muted-foreground">
                For PDF safety, use your Vercel Blob public URL or a local
                /images/ file.
              </p>
              <Button
                variant="outline"
                className="min-h-11"
                disabled={pending}
                onClick={async () => {
                  if (await onHeader(image)) recheck();
                }}
              >
                Save header image for selected community
              </Button>
            </Field>
          )}
        </FieldGroup>
        {!data && !error && (
          <p role="status">Checking every cell for text fit…</p>
        )}
        {error && <p role="alert">{error.message}</p>}
        {data && (
          <div className="flex flex-col gap-2 text-sm leading-relaxed">
            <p>
              {data.overflow.length
                ? "Some content does not fit. Choose weekly or large print before export."
                : "All content fits. Headers and dates are locked in position."}
            </p>
            {data.overflow.map((s) => (
              <p key={s}>{s}</p>
            ))}
            {data.warnings.length > 0 && (
              <details>
                <summary className="min-h-11 cursor-pointer py-3 font-medium">
                  {data.warnings.length} days use small text — review options
                </summary>
                <div className="flex flex-col gap-2">
                  {data.warnings.map((s) => (
                    <p key={s}>{s}</p>
                  ))}
                </div>
              </details>
            )}
          </div>
        )}
        <a
          className={cn(
            buttonVariants(),
            "min-h-11",
            (!data || data.overflow.length > 0) &&
              "pointer-events-none opacity-50",
          )}
          href={data && !data.overflow.length ? url : undefined}
          aria-disabled={!data || !!data.overflow.length}
          target="_blank"
          rel="noreferrer"
        >
          Download PDF{admin ? " (current draft)" : ""}
        </a>
      </DialogContent>
    </Dialog>
  );
}
