"use client";

import { useState } from "react";
import { Pencil, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { holidayNotes, monthLabel, type Calendar, type CalendarDocument, type DayNote } from "@/lib/calendars/model";
import type { CalendarAction } from "@/lib/calendars/service";

type Draft = { date: string; text: string; banner: boolean };

/** Lists, adds, edits and removes one calendar's day notes for a month. */
export function NotesDialog({
  document: doc,
  calendar,
  month,
  pending,
  run,
  onClose,
}: {
  document: CalendarDocument;
  calendar: Calendar;
  month: string;
  pending: boolean;
  run: (action: Omit<CalendarAction, "version">) => Promise<boolean>;
  onClose: () => void;
}) {
  const notes = doc.notes
    .filter((n) => n.date.startsWith(month) && n.calendarIds.includes(calendar.id))
    .sort((a, b) => a.date.localeCompare(b.date));
  const holidays = calendar.holidays ? holidayNotes(month) : [];
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft>({ date: `${month}-01`, text: "", banner: false });
  const base = { calendarId: calendar.id, month };

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const ok = editing
      ? await run({ action: "updateNote", ...base, id: editing, data: draft })
      : await run({ action: "note", ...base, data: draft });
    if (ok) {
      setEditing(null);
      setDraft({ date: draft.date, text: "", banner: false });
    }
  }

  function edit(note: DayNote) {
    setEditing(note.id);
    setDraft({ date: note.date, text: note.text, banner: note.banner });
  }

  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-h-[88dvh] overflow-y-auto sm:max-w-2xl [&_[data-slot=dialog-close]]:min-h-11 [&_[data-slot=dialog-close]]:min-w-11">
        <DialogHeader>
          <DialogTitle>Day notes · {monthLabel(month)}</DialogTitle>
          <DialogDescription>
            Short text shown at the bottom of a day on {calendar.name}, or in bold as a banner.
          </DialogDescription>
        </DialogHeader>

        {notes.length === 0 ? (
          <p className="rounded-lg border border-dashed border-border p-4 text-center text-muted-foreground">No day notes this month yet.</p>
        ) : (
          <ul className="divide-y divide-border rounded-lg border border-border">
            {notes.map((n) => (
              <li key={n.id} className="flex items-center gap-3 px-3 py-2">
                <span className="w-24 shrink-0 text-sm text-muted-foreground">
                  {new Date(`${n.date}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" })}
                </span>
                <span className={n.banner ? "min-w-0 flex-1 font-semibold" : "min-w-0 flex-1"}>{n.text}</span>
                <Button size="icon" variant="ghost" className="size-11" aria-label={`Edit note: ${n.text}`} disabled={pending} onClick={() => edit(n)}>
                  <Pencil className="size-4" />
                </Button>
                <Button
                  size="icon"
                  variant="ghost"
                  className="size-11"
                  aria-label={`Delete note: ${n.text}`}
                  disabled={pending}
                  onClick={() => {
                    if (window.confirm(`Delete the note “${n.text}” on ${n.date}?`)) {
                      run({ action: "deleteNote", ...base, id: n.id });
                      if (editing === n.id) setEditing(null);
                    }
                  }}
                >
                  <Trash2 className="size-4" />
                </Button>
              </li>
            ))}
          </ul>
        )}
        {holidays.length > 0 && (
          <p className="text-sm text-muted-foreground">
            Added automatically (turn off in Manage → calendar settings): {holidays.map((h) => `${h.text} (${Number(h.date.slice(8))})`).join(", ")}.
          </p>
        )}

        <form className="flex flex-col gap-4 rounded-lg border border-border p-4" onSubmit={save}>
          <p className="font-medium">{editing ? "Edit note" : "Add a note"}</p>
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="note-date">Date</FieldLabel>
              <Input
                id="note-date"
                type="date"
                className="min-h-11 w-48 text-base"
                required
                min={`${month}-01`}
                max={`${month}-31`}
                value={draft.date}
                onChange={(e) => setDraft({ ...draft, date: e.target.value })}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="note-text">Note</FieldLabel>
              <Textarea id="note-text" className="text-base" required maxLength={300} value={draft.text} onChange={(e) => setDraft({ ...draft, text: e.target.value })} />
            </Field>
            <label className="flex min-h-11 items-center gap-3">
              <input type="checkbox" className="size-5" checked={draft.banner} onChange={(e) => setDraft({ ...draft, banner: e.target.checked })} />
              Display as a banner (bold)
            </label>
          </FieldGroup>
          <div className="flex gap-2">
            <Button className="min-h-11" disabled={pending || !draft.text.trim()}>
              {editing ? "Save changes" : "Add note"}
            </Button>
            {editing && (
              <Button
                type="button"
                variant="outline"
                className="min-h-11"
                onClick={() => {
                  setEditing(null);
                  setDraft({ date: draft.date, text: "", banner: false });
                }}
              >
                Cancel
              </Button>
            )}
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
