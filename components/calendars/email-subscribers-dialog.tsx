"use client";

import { useEffect, useState } from "react";
import { CheckCircle2, Loader2, Mail, Send, TriangleAlert, Users } from "lucide-react";
import { toast } from "sonner";
import {
  previewCalendarEmailAction,
  sendCalendarEmailAction,
  sendCalendarEmailTestAction,
} from "@/app/admin/calendar-email-actions";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { monthLabel } from "@/lib/calendars/model";

/** Mirrors MAX_NOTE_LENGTH in lib/email/calendar-send.ts (that file is server-only). */
const MAX_NOTE = 1500;

type Preview = Extract<Awaited<ReturnType<typeof previewCalendarEmailAction>>, { ok: true }>;
type Sent = { sent: number; failed: number; skipped: number; failedEmails: string[] };

/**
 * Email a published calendar month to everyone subscribed to that calendar.
 * Opened from the calendar toolbar, or from the toast shown after publishing.
 */
export function EmailSubscribersDialog({
  calendarId,
  calendarName,
  month,
  onClose,
}: {
  calendarId: string;
  calendarName: string;
  month: string;
  onClose: () => void;
}) {
  const [preview, setPreview] = useState<Preview | null>(null);
  const [loadError, setLoadError] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<"" | "test" | "send">("");
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState("");
  const [sent, setSent] = useState<Sent | null>(null);

  useEffect(() => {
    let cancelled = false;
    previewCalendarEmailAction(calendarId, month).then((result) => {
      if (cancelled) return;
      if (result.ok) setPreview(result);
      else setLoadError(result.error);
    });
    return () => {
      cancelled = true;
    };
  }, [calendarId, month]);

  const recipients = preview?.preview.recipients ?? 0;
  const configured = preview?.configured ?? true;
  const canSend = !!preview && configured && recipients > 0 && !preview.preview.tooMany;

  async function sendTest() {
    setBusy("test");
    setError("");
    const result = await sendCalendarEmailTestAction(calendarId, month, note);
    setBusy("");
    if (result.ok) toast.success(`Test email sent to ${result.to}`);
    else setError(result.error);
  }

  async function sendNow() {
    if (!preview) return;
    setBusy("send");
    setError("");
    const result = await sendCalendarEmailAction(calendarId, month, note, recipients);
    setBusy("");
    setConfirming(false);
    if (result.ok) {
      setSent(result);
      toast.success(`Calendar emailed to ${result.sent} ${result.sent === 1 ? "subscriber" : "subscribers"}`);
    } else {
      setError(result.error);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-lg [&_[data-slot=dialog-close]]:min-h-11 [&_[data-slot=dialog-close]]:min-w-11">
        <DialogHeader>
          <DialogTitle>Email this calendar to subscribers</DialogTitle>
          <DialogDescription>
            {calendarName} · {monthLabel(month)}. Each subscriber gets the published activities for the month with a calendar file they can add to their
            phone or computer.
          </DialogDescription>
        </DialogHeader>

        {sent ? (
          <div className="flex flex-col gap-4">
            <div className="flex items-start gap-3 rounded-lg border border-border bg-muted/40 p-4" role="status">
              <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-emerald-600" aria-hidden="true" />
              <div className="flex flex-col gap-1">
                <p className="font-medium">
                  Sent to {sent.sent} {sent.sent === 1 ? "subscriber" : "subscribers"}.
                </p>
                {sent.skipped > 0 && (
                  <p className="text-sm text-muted-foreground">
                    {sent.skipped} {sent.skipped === 1 ? "was" : "were"} skipped because their chosen categories have nothing this month.
                  </p>
                )}
              </div>
            </div>
            {sent.failed > 0 && (
              <Alert variant="destructive">
                <TriangleAlert aria-hidden="true" />
                <AlertTitle>{sent.failed} could not be delivered</AlertTitle>
                <AlertDescription>
                  {sent.failedEmails.join(", ")}
                  {sent.failed > sent.failedEmails.length ? ", …" : ""}. Details are in the email log.
                </AlertDescription>
              </Alert>
            )}
            <DialogFooter>
              <Button className="min-h-11" onClick={onClose}>
                Done
              </Button>
            </DialogFooter>
          </div>
        ) : loadError ? (
          <div className="flex flex-col gap-4">
            <Alert variant="destructive">
              <TriangleAlert aria-hidden="true" />
              <AlertTitle>Can’t email this calendar yet</AlertTitle>
              <AlertDescription>{loadError}</AlertDescription>
            </Alert>
            <DialogFooter>
              <Button variant="outline" className="min-h-11" onClick={onClose}>
                Close
              </Button>
            </DialogFooter>
          </div>
        ) : !preview ? (
          <p className="flex items-center gap-2 py-6 text-muted-foreground" role="status">
            <Loader2 className="size-4 animate-spin" aria-hidden="true" />
            Checking subscribers…
          </p>
        ) : (
          <div className="flex flex-col gap-5">
            <dl className="grid grid-cols-2 gap-3 text-sm">
              <div className="flex flex-col gap-1 rounded-lg border border-border p-3">
                <dt className="flex items-center gap-1.5 text-muted-foreground">
                  <Users className="size-4" aria-hidden="true" />
                  Subscribers
                </dt>
                <dd className="text-2xl font-semibold tabular-nums">{recipients}</dd>
              </div>
              <div className="flex flex-col gap-1 rounded-lg border border-border p-3">
                <dt className="flex items-center gap-1.5 text-muted-foreground">
                  <Mail className="size-4" aria-hidden="true" />
                  Activities
                </dt>
                <dd className="text-2xl font-semibold tabular-nums">{preview.preview.eventCount}</dd>
              </div>
            </dl>

            {!configured && (
              <Alert variant="destructive">
                <TriangleAlert aria-hidden="true" />
                <AlertTitle>Email isn’t set up</AlertTitle>
                <AlertDescription>The email service key is missing, so nothing can be sent yet.</AlertDescription>
              </Alert>
            )}
            {configured && recipients === 0 && (
              <Alert>
                <AlertTitle>No subscribers yet</AlertTitle>
                <AlertDescription>
                  Nobody has confirmed a subscription to {calendarName}. People can sign up on the Upcoming Events page.
                </AlertDescription>
              </Alert>
            )}
            {preview.preview.tooMany && (
              <Alert variant="destructive">
                <TriangleAlert aria-hidden="true" />
                <AlertTitle>Too many subscribers to send at once</AlertTitle>
                <AlertDescription>This list is larger than can be emailed from here in one go.</AlertDescription>
              </Alert>
            )}
            {preview.preview.lastSent && (
              <Alert>
                <TriangleAlert aria-hidden="true" />
                <AlertTitle>Already emailed</AlertTitle>
                <AlertDescription>
                  This month went out on {new Date(preview.preview.lastSent.at).toLocaleString()} ({preview.preview.lastSent.total}{" "}
                  {preview.preview.lastSent.total === 1 ? "email" : "emails"}). Sending again emails everyone a second time.
                </AlertDescription>
              </Alert>
            )}

            <div className="flex flex-col gap-2">
              <Label htmlFor="calendar-email-note">Add a note (optional)</Label>
              <Textarea
                id="calendar-email-note"
                value={note}
                maxLength={MAX_NOTE}
                rows={4}
                placeholder="A short welcome, or what’s new this month…"
                onChange={(event) => {
                  setNote(event.target.value);
                  setConfirming(false);
                }}
              />
              <p className="text-sm text-muted-foreground">
                Shown above the activity list. {note.length}/{MAX_NOTE}
              </p>
            </div>

            <p className="text-sm leading-relaxed text-muted-foreground">
              Only the <strong>published</strong> version is emailed, so unpublished edits aren’t included. People who chose specific categories only receive
              those activities, and anyone who has unsubscribed is left out.
            </p>

            {error && (
              <Alert variant="destructive" role="alert">
                <TriangleAlert aria-hidden="true" />
                <AlertTitle>Couldn’t send</AlertTitle>
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            )}

            <DialogFooter className="gap-2 sm:justify-between">
              <Button variant="outline" className="min-h-11" disabled={!!busy || !configured} onClick={sendTest}>
                {busy === "test" ? <Loader2 data-icon="inline-start" className="animate-spin" /> : <Mail data-icon="inline-start" />}
                Send a test email
              </Button>
              {confirming ? (
                <div className="flex gap-2">
                  <Button variant="ghost" className="min-h-11" disabled={!!busy} onClick={() => setConfirming(false)}>
                    Back
                  </Button>
                  <Button className="min-h-11" disabled={!!busy || !canSend} onClick={sendNow}>
                    {busy === "send" ? <Loader2 data-icon="inline-start" className="animate-spin" /> : <Send data-icon="inline-start" />}
                    {busy === "send" ? "Sending…" : `Yes, email ${recipients}`}
                  </Button>
                </div>
              ) : (
                <Button className="min-h-11" disabled={!!busy || !canSend} onClick={() => setConfirming(true)}>
                  <Send data-icon="inline-start" />
                  Send to {recipients} {recipients === 1 ? "subscriber" : "subscribers"}
                </Button>
              )}
            </DialogFooter>
            {busy === "send" && (
              <p className="text-sm text-muted-foreground" role="status">
                Keep this window open. Large lists take a minute or two.
              </p>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
