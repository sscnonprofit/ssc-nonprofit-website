"use client";

import { useMemo, useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, ChevronDown, FileUp, Loader2, Star, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { selectClass } from "./event-editor";
import {
  compareWithCalendar,
  interpretList,
  rowToEvent,
  type ImportMissing,
  type ImportNote,
  type ImportResult,
  type ImportRow,
} from "@/lib/calendars/import";
import {
  CATEGORIES,
  daysInMonth,
  isMonth,
  monthLabel,
  occurrences,
  timeLabel,
  type Calendar,
  type CalendarDocument,
  type Category,
} from "@/lib/calendars/model";
import { cn } from "@/lib/utils";

export type ImportMode = "sync" | "add" | "replace";
export type ImportPayload = {
  mode: ImportMode;
  events: ReturnType<typeof rowToEvent>[];
  notes: { date: string; text: string; banner: boolean }[];
  remove: string[];
  replaceNotes: boolean;
  source: string;
};

type Source = "pdf" | "list";
type Filter = "all" | "attention" | "new" | "existing";

const MODES: { id: ImportMode; label: string; description: string }[] = [
  {
    id: "sync",
    label: "Match the PDF",
    description: "Keep activities that are already on the calendar, add the new ones, and take off the ones the PDF doesn’t list.",
  },
  {
    id: "add",
    label: "Add new only",
    description: "Keep everything on the calendar and add only the activities it doesn’t have yet.",
  },
  {
    id: "replace",
    label: "Replace the month",
    description: "Clear this month (including the recurring schedule), then add everything below.",
  },
];

const LIST_HELP = `One activity per line: date | time | activity
Columns can also be separated by tabs (paste straight from a spreadsheet).
Dates: 2026-12-05, 12/5, Dec 5, or just 5 for the selected month.
Times: 2:00, 2:00 PM, 2-3:30, all day, afternoon. End with "- LR" (or any location code) to set the location.`;

function rowProblem(row: ImportRow, month: string) {
  if (!row.title.trim()) return "Add an activity name";
  if (!row.date || !row.date.startsWith(month) || !daysInMonth(month).includes(row.date)) return `Choose a date in ${monthLabel(month)}`;
  if (!row.allDay && !/^([01]\d|2[0-3]):[0-5]\d$/.test(row.time)) return "Add a time or tick All day";
  if (!row.allDay && row.endTime && row.endTime <= row.time) return "End time must be after the start";
  return "";
}

function defaultInclude(row: ImportRow, mode: ImportMode) {
  if (row.issue && (!row.title.trim() || /cancel/i.test(row.issue))) return false;
  if (mode !== "replace" && row.duplicateOf) return false;
  return true;
}

export function ImportDialog({
  document: doc,
  calendars,
  calendarId: initialCalendar,
  month: initialMonth,
  source: initialSource,
  pending,
  onClose,
  onImport,
}: {
  document: CalendarDocument;
  /** Calendars this person may edit. */
  calendars: Calendar[];
  calendarId: string;
  month: string;
  source: Source;
  pending: boolean;
  onClose: () => void;
  onImport: (calendarId: string, month: string, payload: ImportPayload) => Promise<boolean>;
}) {
  const [source, setSource] = useState<Source>(initialSource);
  const [calendarId, setCalendarId] = useState(
    calendars.some((c) => c.id === initialCalendar) ? initialCalendar : calendars[0]?.id ?? "",
  );
  const [file, setFile] = useState<File | null>(null);
  const [listText, setListText] = useState("");
  const [listMonth, setListMonth] = useState(initialMonth);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<ImportResult | null>(null);
  const [rows, setRows] = useState<ImportRow[]>([]);
  const [notes, setNotes] = useState<ImportNote[]>([]);
  const [missing, setMissing] = useState<(ImportMissing & { remove: boolean })[]>([]);
  const [mode, setMode] = useState<ImportMode>("sync");
  const [replaceNotes, setReplaceNotes] = useState(true);
  const [filter, setFilter] = useState<Filter>("all");
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [dragging, setDragging] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  const calendar = calendars.find((c) => c.id === calendarId);
  const month = result?.month ?? (source === "list" ? listMonth : initialMonth);
  const locations = doc.locations.filter((l) => calendar?.locationIds.includes(l.id));
  const existingCount = useMemo(
    () => (result ? occurrences(doc, result.month).filter((e) => e.calendarIds.includes(calendarId)).length : 0),
    [doc, result, calendarId],
  );
  const existingNotes = result
    ? doc.notes.filter((n) => n.date.startsWith(result.month) && n.calendarIds.includes(calendarId)).length
    : 0;

  /** Loads a fresh reading and sets every default from it. */
  function load(next: ImportResult, nextCalendar = calendarId) {
    const compared = compareWithCalendar(next.rows, doc, nextCalendar, next.month);
    const existing = occurrences(doc, next.month).filter((e) => e.calendarIds.includes(nextCalendar)).length;
    const nextMode: ImportMode = existing ? "sync" : "add";
    setResult(next);
    setMode(nextMode);
    setRows(compared.rows.map((r) => ({ ...r, include: defaultInclude(r, nextMode) })));
    setNotes(next.notes);
    setMissing(compared.missing.map((m) => ({ ...m, remove: true })));
    setReplaceNotes(nextMode !== "add");
    setFilter("all");
    setOpen(new Set());
  }

  async function readPdf(options: { month?: string; page?: number; calendar?: string } = {}) {
    if (!file) return;
    setReading(true);
    setError("");
    try {
      const body = new FormData();
      body.set("file", file);
      body.set("calendarId", options.calendar ?? calendarId);
      body.set("fallbackMonth", initialMonth);
      if (options.month) body.set("month", options.month);
      if (options.page !== undefined) body.set("page", String(options.page));
      const res = await fetch("/api/calendars/import", { method: "POST", body });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Couldn't read that PDF.");
      load(json as ImportResult, options.calendar ?? calendarId);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't read that PDF.");
    } finally {
      setReading(false);
    }
  }

  function readList(nextMonth = listMonth, nextCalendar = calendarId) {
    if (!listText.trim()) {
      setError("Paste at least one line.");
      return;
    }
    setError("");
    load(interpretList(listText, { doc, calendarId: nextCalendar, month: nextMonth }), nextCalendar);
  }

  function changeMode(next: ImportMode) {
    setMode(next);
    setRows((list) => list.map((r) => ({ ...r, include: defaultInclude(r, next) })));
    setReplaceNotes(next !== "add");
  }

  function update(key: string, patch: Partial<ImportRow>) {
    setRows((list) => list.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  }
  function updateNote(key: string, patch: Partial<ImportNote>) {
    setNotes((list) => list.map((n) => (n.key === key ? { ...n, ...patch } : n)));
  }
  function toggleOpen(key: string) {
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }
  /** Moves a row to the day notes list, or a note to the activities list. */
  function rowToNote(row: ImportRow) {
    setRows((list) => list.filter((r) => r.key !== row.key));
    setNotes((list) => [
      ...list,
      { key: `n-${row.key}`, include: true, date: row.date, text: [row.title, row.detail].filter(Boolean).join(" "), banner: row.banner, issue: "" },
    ]);
  }
  function noteToRow(note: ImportNote) {
    setNotes((list) => list.filter((n) => n.key !== note.key));
    setRows((list) =>
      [
        ...list,
        {
          key: `r-${note.key}`,
          include: true,
          date: note.date,
          time: "",
          endTime: "",
          allDay: true,
          title: note.text,
          host: "",
          locationId: "",
          category: "Visitor" as Category,
          detail: "",
          notes: "",
          featured: false,
          banner: note.banner,
          signUp: false,
          contact: "",
          source: note.text,
          issue: "",
          duplicateOf: "",
        },
      ].sort((a, b) => a.date.localeCompare(b.date) || (a.allDay ? "" : a.time).localeCompare(b.allDay ? "" : b.time)),
    );
  }

  const included = rows.filter((r) => r.include);
  const problems = included.map((r) => ({ row: r, problem: rowProblem(r, month) })).filter((p) => p.problem);
  const notesIncluded = notes.filter((n) => n.include && n.text.trim());
  const removing = mode === "sync" ? missing.filter((m) => m.remove) : [];
  const attention = rows.filter((r) => r.issue || (r.include && rowProblem(r, month)));
  const visible = rows.filter((r) =>
    filter === "attention"
      ? r.issue || (r.include && rowProblem(r, month))
      : filter === "new"
        ? !r.duplicateOf
        : filter === "existing"
          ? !!r.duplicateOf
          : true,
  );
  const byDate = new Map<string, ImportRow[]>();
  for (const r of visible) byDate.set(r.date, [...(byDate.get(r.date) ?? []), r]);
  const nothing = !included.length && !notesIncluded.length && !removing.length;

  async function submit() {
    if (!result || problems.length || nothing) return;
    const ok = await onImport(calendarId, result.month, {
      mode,
      events: included.map((r) => rowToEvent(r, calendarId)),
      notes: notesIncluded.map((n) => ({ date: n.date, text: n.text.trim(), banner: n.banner })),
      remove: removing.map((m) => m.id),
      replaceNotes: replaceNotes && mode !== "add",
      source: source === "pdf" ? file?.name ?? "PDF" : "pasted list",
    });
    if (ok) onClose();
  }

  const pickFile = (f: File | undefined | null) => {
    if (!f) return;
    if (f.type && f.type !== "application/pdf" && !f.name.toLowerCase().endsWith(".pdf")) {
      setError("Choose a PDF file.");
      return;
    }
    setFile(f);
    setError("");
  };

  return (
    <Dialog open onOpenChange={(v) => !v && !pending && onClose()}>
      <DialogContent className="flex max-h-[92dvh] flex-col gap-0 overflow-hidden p-0 sm:max-w-6xl [&_[data-slot=dialog-close]]:min-h-11 [&_[data-slot=dialog-close]]:min-w-11">
        <DialogHeader className="border-b border-border p-5">
          <DialogTitle className="text-xl">{result ? "Review before importing" : "Import activities"}</DialogTitle>
          <DialogDescription className="text-base">
            {result
              ? `${calendar?.name ?? "Calendar"} · ${monthLabel(result.month)}. Nothing is saved until you click Import, and you can undo an import from History.`
              : "Upload a calendar PDF or paste a list. You’ll check every activity before anything is saved."}
          </DialogDescription>
        </DialogHeader>

        <div className="min-h-0 flex-1 overflow-y-auto p-5">
          {!result ? (
            <div className="flex flex-col gap-5">
              <div className="flex flex-wrap gap-2" role="tablist" aria-label="Import from">
                {(["pdf", "list"] as const).map((s) => (
                  <Button
                    key={s}
                    role="tab"
                    aria-selected={source === s}
                    variant={source === s ? "default" : "outline"}
                    className="min-h-11"
                    onClick={() => {
                      setSource(s);
                      setError("");
                    }}
                  >
                    {s === "pdf" ? "PDF calendar" : "Paste a list"}
                  </Button>
                ))}
              </div>
              <FieldGroup>
                <Field>
                  <FieldLabel htmlFor="import-calendar">Import into</FieldLabel>
                  <select id="import-calendar" className={selectClass} value={calendarId} onChange={(e) => setCalendarId(e.target.value)}>
                    {calendars.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </Field>
                {source === "pdf" ? (
                  <Field>
                    <FieldLabel htmlFor="import-file">Calendar PDF</FieldLabel>
                    <label
                      htmlFor="import-file"
                      onDragOver={(e) => {
                        e.preventDefault();
                        setDragging(true);
                      }}
                      onDragLeave={() => setDragging(false)}
                      onDrop={(e) => {
                        e.preventDefault();
                        setDragging(false);
                        pickFile(e.dataTransfer.files[0]);
                      }}
                      className={cn(
                        "flex min-h-36 cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-border p-6 text-center transition-colors hover:bg-muted/50",
                        dragging && "border-primary bg-primary/5",
                      )}
                    >
                      <FileUp className="size-8 text-muted-foreground" aria-hidden="true" />
                      <span className="text-base font-medium">{file ? file.name : "Drop a PDF here, or click to choose one"}</span>
                      <span className="text-sm text-muted-foreground">
                        {file
                          ? `${(file.size / 1024).toFixed(0)} KB · click to choose a different file`
                          : "A monthly grid exported from Word, Publisher, Canva or this site. Up to 4 MB."}
                      </span>
                    </label>
                    <input
                      ref={fileInput}
                      id="import-file"
                      type="file"
                      accept="application/pdf,.pdf"
                      className="sr-only"
                      onChange={(e) => pickFile(e.target.files?.[0])}
                    />
                    <p className="text-sm text-muted-foreground">
                      The month is read from the PDF. Scanned or photographed calendars have no readable text; use Paste a list for those.
                    </p>
                  </Field>
                ) : (
                  <>
                    <Field>
                      <FieldLabel htmlFor="import-list-month">Month</FieldLabel>
                      <Input
                        id="import-list-month"
                        type="month"
                        className="min-h-11 w-48 text-base"
                        value={listMonth}
                        onChange={(e) => isMonth(e.target.value) && setListMonth(e.target.value)}
                      />
                    </Field>
                    <Field>
                      <FieldLabel htmlFor="import-list">Activities</FieldLabel>
                      <Textarea
                        id="import-list"
                        className="min-h-48 font-mono text-sm"
                        placeholder={`5 | 2:00 PM | Bingo - DR\n${listMonth}-12 | 10:30 | Wii Bowling - TOL\nDec 25 | all day | Merry Christmas!`}
                        value={listText}
                        onChange={(e) => setListText(e.target.value)}
                      />
                      <p className="whitespace-pre-line text-sm text-muted-foreground">{LIST_HELP}</p>
                    </Field>
                  </>
                )}
              </FieldGroup>
              {error && (
                <Alert variant="destructive">
                  <AlertTriangle />
                  <AlertTitle>Couldn’t read that</AlertTitle>
                  <AlertDescription>{error}</AlertDescription>
                </Alert>
              )}
            </div>
          ) : (
            <div className="flex flex-col gap-5">
              {result.warnings.length > 0 && (
                <Alert>
                  <AlertTriangle />
                  <AlertTitle>Check these</AlertTitle>
                  <AlertDescription>
                    <ul className="list-disc pl-5">
                      {result.warnings.map((w) => (
                        <li key={w}>{w}</li>
                      ))}
                    </ul>
                  </AlertDescription>
                </Alert>
              )}
              {error && (
                <Alert variant="destructive">
                  <AlertTriangle />
                  <AlertTitle>Couldn’t read that</AlertTitle>
                  <AlertDescription>{error}</AlertDescription>
                </Alert>
              )}

              <div className="grid gap-3 sm:grid-cols-[1fr_auto_auto]">
                <Field>
                  <FieldLabel htmlFor="review-calendar">Calendar</FieldLabel>
                  <select
                    id="review-calendar"
                    className={selectClass}
                    value={calendarId}
                    disabled={reading}
                    onChange={(e) => {
                      setCalendarId(e.target.value);
                      if (source === "pdf") readPdf({ month: result.month, page: result.page, calendar: e.target.value });
                      else readList(listMonth, e.target.value);
                    }}
                  >
                    {calendars.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field>
                  <FieldLabel htmlFor="review-month">Month{source === "pdf" && result.monthFromPdf ? " (from PDF)" : ""}</FieldLabel>
                  <Input
                    id="review-month"
                    type="month"
                    className="min-h-11 w-48 text-base"
                    value={result.month}
                    disabled={reading}
                    onChange={(e) => {
                      if (!isMonth(e.target.value)) return;
                      if (source === "pdf") readPdf({ month: e.target.value, page: result.page });
                      else {
                        setListMonth(e.target.value);
                        readList(e.target.value);
                      }
                    }}
                  />
                </Field>
                {result.pages.length > 1 && (
                  <Field>
                    <FieldLabel htmlFor="review-page">PDF page</FieldLabel>
                    <select
                      id="review-page"
                      className={selectClass}
                      value={result.page}
                      disabled={reading}
                      onChange={(e) => readPdf({ page: Number(e.target.value) })}
                    >
                      {result.pages.map((p) => (
                        <option key={p.index} value={p.index}>
                          Page {p.index + 1}: {p.label || monthLabel(p.month)}
                        </option>
                      ))}
                    </select>
                  </Field>
                )}
              </div>
              {reading && (
                <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
                  <Loader2 className="size-4 animate-spin" aria-hidden="true" /> Reading again…
                </p>
              )}

              {existingCount > 0 && (
                <fieldset className="flex flex-col gap-2">
                  <legend className="pb-2 text-base font-medium">
                    {calendar?.name} already has {existingCount} {existingCount === 1 ? "activity" : "activities"} in {monthLabel(result.month)}. How should this import fit in?
                  </legend>
                  <div className="grid gap-2 md:grid-cols-3">
                    {MODES.map((m) => (
                      <label
                        key={m.id}
                        className={cn(
                          "flex cursor-pointer flex-col gap-1 rounded-lg border p-3 text-sm",
                          mode === m.id ? "border-primary bg-primary/5" : "border-border",
                        )}
                      >
                        <span className="flex items-center gap-2 text-base font-medium">
                          <input type="radio" name="import-mode" className="size-4" checked={mode === m.id} onChange={() => changeMode(m.id)} />
                          {m.label}
                          {m.id === "sync" && <Badge variant="secondary">Recommended</Badge>}
                        </span>
                        <span className="text-muted-foreground">{m.description}</span>
                      </label>
                    ))}
                  </div>
                </fieldset>
              )}

              <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                <Stat label="Activities to add" value={included.length} />
                <Stat label="Already on calendar" value={rows.filter((r) => r.duplicateOf).length} muted />
                <Stat label="Day notes to add" value={notesIncluded.length} />
                {mode === "sync" ? <Stat label="To take off" value={removing.length} muted={!removing.length} /> : <Stat label="Need attention" value={attention.length} muted={!attention.length} />}
              </div>

              <section className="flex flex-col gap-3" aria-label="Activities">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-lg font-semibold">Activities</h3>
                  <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Show">
                    {(
                      [
                        ["all", `All ${rows.length}`],
                        ["attention", `Needs attention ${attention.length}`],
                        ["new", `New ${rows.filter((r) => !r.duplicateOf).length}`],
                        ["existing", `Already on calendar ${rows.filter((r) => r.duplicateOf).length}`],
                      ] as [Filter, string][]
                    ).map(([id, label]) => (
                      <Button key={id} size="sm" role="tab" aria-selected={filter === id} variant={filter === id ? "default" : "outline"} onClick={() => setFilter(id)}>
                        {label}
                      </Button>
                    ))}
                    <Button size="sm" variant="ghost" onClick={() => setRows((list) => list.map((r) => (visible.includes(r) ? { ...r, include: true } : r)))}>
                      Tick shown
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setRows((list) => list.map((r) => (visible.includes(r) ? { ...r, include: false } : r)))}>
                      Untick shown
                    </Button>
                  </div>
                </div>
                {!visible.length && <p className="rounded-lg border border-dashed border-border p-6 text-center text-muted-foreground">Nothing to show here.</p>}
                {[...byDate.entries()].map(([date, list]) => (
                  <div key={date} className="overflow-hidden rounded-lg border border-border">
                    <p className="bg-muted/60 px-3 py-1.5 text-sm font-semibold">
                      {date
                        ? new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" })
                        : "No date"}
                    </p>
                    <ul className="divide-y divide-border">
                      {list.map((r) => {
                        const problem = r.include ? rowProblem(r, month) : "";
                        const expanded = open.has(r.key);
                        return (
                          <li key={r.key} className={cn("flex flex-col gap-2 px-3 py-2", !r.include && "bg-muted/30 opacity-70", problem && "bg-destructive/5")}>
                            <div className="grid items-center gap-2 md:grid-cols-[auto_8.5rem_9rem_minmax(0,1fr)_9.5rem_8rem_auto]">
                              <input
                                type="checkbox"
                                className="size-5"
                                checked={r.include}
                                onChange={(e) => update(r.key, { include: e.target.checked })}
                                aria-label={`Import ${r.title || "this row"}`}
                              />
                              <Input type="date" aria-label="Date" className="h-9 text-sm" value={r.date} min={`${month}-01`} max={daysInMonth(month).at(-1)} onChange={(e) => update(r.key, { date: e.target.value })} />
                              <div className="flex items-center gap-1.5">
                                {r.allDay ? (
                                  <span className="flex h-9 flex-1 items-center rounded-md border border-dashed border-input px-2 text-sm text-muted-foreground">All day</span>
                                ) : (
                                  <Input type="time" aria-label="Start time" className="h-9 flex-1 text-sm" value={r.time} onChange={(e) => update(r.key, { time: e.target.value })} />
                                )}
                                <label className="flex items-center gap-1 text-xs" title="All day">
                                  <input type="checkbox" className="size-4" checked={r.allDay} onChange={(e) => update(r.key, { allDay: e.target.checked, time: e.target.checked ? "" : r.time || "14:00" })} />
                                  <span className="sr-only md:not-sr-only">All&nbsp;day</span>
                                </label>
                              </div>
                              <Input aria-label="Activity" className="h-9 text-sm" value={r.title} placeholder="Activity name" onChange={(e) => update(r.key, { title: e.target.value })} />
                              <select aria-label="Location" className="h-9 rounded-md border border-input bg-background px-2 text-sm" value={r.locationId} onChange={(e) => update(r.key, { locationId: e.target.value })}>
                                <option value="">No location</option>
                                {locations.map((l) => (
                                  <option key={l.id} value={l.id}>
                                    {l.code}
                                  </option>
                                ))}
                              </select>
                              <select aria-label="Category" className="h-9 rounded-md border border-input bg-background px-2 text-sm" value={r.category} onChange={(e) => update(r.key, { category: e.target.value as Category })}>
                                {CATEGORIES.map((c) => (
                                  <option key={c}>{c}</option>
                                ))}
                              </select>
                              <div className="flex items-center gap-1">
                                <Button
                                  type="button"
                                  size="icon"
                                  variant="ghost"
                                  className="size-9"
                                  aria-pressed={r.featured}
                                  aria-label={r.featured ? "Highlighted (bold) — click to unhighlight" : "Highlight in bold"}
                                  title="Highlight in bold"
                                  onClick={() => update(r.key, { featured: !r.featured })}
                                >
                                  <Star className={cn("size-4", r.featured && "fill-current text-primary")} />
                                </Button>
                                <Button type="button" size="icon" variant="ghost" className="size-9" aria-expanded={expanded} aria-label="More details" onClick={() => toggleOpen(r.key)}>
                                  <ChevronDown className={cn("size-4 transition-transform", expanded && "rotate-180")} />
                                </Button>
                              </div>
                            </div>
                            {(r.host || r.detail || r.notes || r.signUp || r.duplicateOf || r.issue || problem) && !expanded && (
                              <p className="flex flex-wrap items-center gap-x-3 gap-y-1 pl-7 text-xs text-muted-foreground">
                                {r.duplicateOf && <Badge variant="secondary">Already on calendar{r.duplicateOf !== r.title ? `: ${r.duplicateOf}` : ""}</Badge>}
                                {(problem || r.issue) && (
                                  <span className="flex items-center gap-1 text-destructive">
                                    <AlertTriangle className="size-3.5" aria-hidden="true" />
                                    {problem || r.issue}
                                  </span>
                                )}
                                {r.endTime && !r.allDay && <span>Until {timeLabel(r.endTime)}</span>}
                                {r.host && <span>With {r.host}</span>}
                                {r.detail && <span className="italic">{r.detail}</span>}
                                {r.notes && <span>{r.notes}</span>}
                                {r.signUp && <span>Sign-up{r.contact ? ` with ${r.contact}` : ""}</span>}
                              </p>
                            )}
                            {expanded && (
                              <div className="grid gap-2 rounded-md bg-muted/40 p-3 md:grid-cols-2">
                                <LabeledInput label="End time" type="time" value={r.endTime} disabled={r.allDay} onChange={(v) => update(r.key, { endTime: v })} />
                                <LabeledInput label="Host / leader" value={r.host} onChange={(v) => update(r.key, { host: v })} />
                                <LabeledInput label="Detail (e.g. movie title)" value={r.detail} onChange={(v) => update(r.key, { detail: v })} />
                                <LabeledInput label="Notes" value={r.notes} onChange={(v) => update(r.key, { notes: v })} />
                                <label className="flex items-center gap-2 text-sm">
                                  <input type="checkbox" className="size-4" checked={r.signUp} onChange={(e) => update(r.key, { signUp: e.target.checked })} />
                                  Sign-up required
                                </label>
                                <LabeledInput label="Sign up with" value={r.contact} disabled={!r.signUp} onChange={(v) => update(r.key, { contact: v })} />
                                <label className="flex items-center gap-2 text-sm">
                                  <input type="checkbox" className="size-4" checked={r.banner} onChange={(e) => update(r.key, { banner: e.target.checked })} />
                                  Show as a banner across the day
                                </label>
                                <div className="flex items-center justify-end">
                                  <Button type="button" size="sm" variant="outline" onClick={() => rowToNote(r)}>
                                    Make this a day note instead
                                  </Button>
                                </div>
                                {r.source && <p className="text-xs text-muted-foreground md:col-span-2">From the {source === "pdf" ? "PDF" : "list"}: “{r.source}”</p>}
                              </div>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                ))}
              </section>

              {notes.length > 0 && (
                <section className="flex flex-col gap-2" aria-label="Day notes">
                  <h3 className="text-lg font-semibold">Day notes</h3>
                  <p className="text-sm text-muted-foreground">Short text shown at the bottom of a day, like “Bookmobile Day” or “Ask for a weekend activity packet”.</p>
                  <ul className="divide-y divide-border rounded-lg border border-border">
                    {notes.map((n) => (
                      <li key={n.key} className={cn("flex flex-col gap-1 px-3 py-2", !n.include && "bg-muted/30 opacity-70")}>
                        <div className="grid items-center gap-2 md:grid-cols-[auto_8.5rem_minmax(0,1fr)_auto_auto]">
                          <input type="checkbox" className="size-5" checked={n.include} onChange={(e) => updateNote(n.key, { include: e.target.checked })} aria-label={`Import note ${n.text}`} />
                          <Input type="date" aria-label="Date" className="h-9 text-sm" value={n.date} onChange={(e) => updateNote(n.key, { date: e.target.value })} />
                          <Input aria-label="Note" className="h-9 text-sm" value={n.text} maxLength={300} onChange={(e) => updateNote(n.key, { text: e.target.value })} />
                          <label className="flex items-center gap-1.5 text-sm">
                            <input type="checkbox" className="size-4" checked={n.banner} onChange={(e) => updateNote(n.key, { banner: e.target.checked })} />
                            Bold
                          </label>
                          <Button type="button" size="sm" variant="ghost" onClick={() => noteToRow(n)}>
                            Make activity
                          </Button>
                        </div>
                        {n.issue && <p className="pl-7 text-xs text-muted-foreground">{n.issue}</p>}
                      </li>
                    ))}
                  </ul>
                </section>
              )}

              {mode === "sync" && missing.length > 0 && (
                <section className="flex flex-col gap-2" aria-label="Not in the import">
                  <h3 className="text-lg font-semibold">On the calendar but not in the {source === "pdf" ? "PDF" : "list"}</h3>
                  <p className="text-sm text-muted-foreground">
                    Ticked activities are taken off {calendar?.name} for that date only. Recurring activities stay on every other date, and other calendars aren’t changed.
                  </p>
                  <ul className="divide-y divide-border rounded-lg border border-border">
                    {missing.map((m) => (
                      <li key={m.id} className="flex items-center gap-3 px-3 py-2 text-sm">
                        <input
                          type="checkbox"
                          className="size-5"
                          checked={m.remove}
                          onChange={(e) => setMissing((list) => list.map((x) => (x.id === m.id ? { ...x, remove: e.target.checked } : x)))}
                          aria-label={`Take off ${m.title} on ${m.date}`}
                        />
                        <Trash2 className="size-4 text-muted-foreground" aria-hidden="true" />
                        <span className="w-36 shrink-0 text-muted-foreground">
                          {new Date(`${m.date}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" })}
                        </span>
                        <span className="w-20 shrink-0 tabular-nums">{m.allDay ? "All day" : timeLabel(m.time)}</span>
                        <span className="min-w-0 flex-1 truncate">{m.title}</span>
                        {m.recurring && <Badge variant="outline">Recurring</Badge>}
                      </li>
                    ))}
                  </ul>
                </section>
              )}
            </div>
          )}
        </div>

        <div className="flex flex-col gap-3 border-t border-border bg-muted/30 p-4 sm:flex-row sm:items-center sm:justify-between">
          {!result ? (
            <>
              <span className="text-sm text-muted-foreground">{calendars.length ? "" : "You don’t have permission to edit any calendar."}</span>
              <Button
                className="min-h-11"
                disabled={reading || !calendarId || (source === "pdf" ? !file : !listText.trim())}
                onClick={() => (source === "pdf" ? readPdf() : readList())}
              >
                {reading ? <Loader2 className="animate-spin" data-icon="inline-start" /> : null}
                {reading ? "Reading the PDF…" : "Read and review"}
              </Button>
            </>
          ) : (
            <>
              <div className="flex flex-col gap-1 text-sm">
                {mode !== "add" && (existingNotes > 0 || notes.length > 0) && (
                  <label className="flex items-center gap-2">
                    <input type="checkbox" className="size-4" checked={replaceNotes} onChange={(e) => setReplaceNotes(e.target.checked)} />
                    Replace this month’s existing day notes ({existingNotes}) with the ones above
                  </label>
                )}
                {problems.length > 0 ? (
                  <span className="flex items-center gap-1.5 text-destructive">
                    <AlertTriangle className="size-4" aria-hidden="true" />
                    {problems.length} ticked {problems.length === 1 ? "row needs" : "rows need"} fixing.{" "}
                    <button type="button" className="underline" onClick={() => setFilter("attention")}>
                      Show
                    </button>
                  </span>
                ) : (
                  <span className="flex items-center gap-1.5 text-muted-foreground">
                    <CheckCircle2 className="size-4" aria-hidden="true" />
                    Saved as a draft. Residents see it after an admin publishes the month.
                  </span>
                )}
              </div>
              <div className="flex gap-2">
                <Button variant="outline" className="min-h-11" disabled={pending} onClick={() => setResult(null)}>
                  Start over
                </Button>
                <Button className="min-h-11" disabled={pending || reading || problems.length > 0 || nothing} onClick={submit}>
                  {pending ? <Loader2 className="animate-spin" data-icon="inline-start" /> : null}
                  {nothing
                    ? "Nothing selected"
                    : `Import ${[
                        included.length && `${included.length} ${included.length === 1 ? "activity" : "activities"}`,
                        notesIncluded.length && `${notesIncluded.length} ${notesIncluded.length === 1 ? "note" : "notes"}`,
                        removing.length && `remove ${removing.length}`,
                      ]
                        .filter(Boolean)
                        .join(", ")}`}
                </Button>
              </div>
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function Stat({ label, value, muted }: { label: string; value: number; muted?: boolean }) {
  return (
    <div className="rounded-lg border border-border p-3">
      <p className={cn("text-2xl font-semibold tabular-nums", muted && "text-muted-foreground")}>{value}</p>
      <p className="text-sm text-muted-foreground">{label}</p>
    </div>
  );
}

function LabeledInput({
  label,
  value,
  onChange,
  type = "text",
  disabled,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  type?: string;
  disabled?: boolean;
}) {
  return (
    <label className="flex flex-col gap-1 text-xs font-medium">
      {label}
      <Input type={type} className="h-9 text-sm font-normal" value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)} />
    </label>
  );
}
