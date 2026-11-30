"use client";

import { useState } from "react";
import { CalendarPlus, Check, ChevronDown, Copy, MapPin } from "lucide-react";
import { toast } from "sonner";

import type { Calendar, Location } from "@/lib/calendars/model";

/** Collapsible guide to location abbreviations plus .ics subscription links. */
export function CalendarGuide({
  locations,
  calendars,
}: {
  locations: Location[];
  calendars: Calendar[];
}) {
  const [copied, setCopied] = useState<string | null>(null);
  const feedPath = (id: string) => `/api/calendars/ics?calendar=${id}`;

  async function copyLink(calendar: Calendar) {
    const url = `${window.location.origin}${feedPath(calendar.id)}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(calendar.id);
      toast.success(`${calendar.name} link copied`);
      setTimeout(() => setCopied((current) => (current === calendar.id ? null : current)), 2000);
    } catch {
      toast.error("Couldn't copy automatically. Right-click the subscribe link and copy it instead.");
    }
  }

  return (
    <details className="group overflow-hidden rounded-2xl border border-border bg-card shadow-xs">
      <summary className="flex min-h-14 cursor-pointer list-none items-center gap-3 px-5 py-3 transition-colors hover:bg-muted/50 [&::-webkit-details-marker]:hidden">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
          <MapPin className="size-5" aria-hidden="true" />
        </span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="text-base font-semibold">Location guide &amp; calendar subscriptions</span>
          <span className="text-sm text-muted-foreground">
            What the room abbreviations mean, and how to add these activities to your own calendar.
          </span>
        </span>
        <ChevronDown
          className="size-5 shrink-0 text-muted-foreground transition-transform duration-200 group-open:rotate-180"
          aria-hidden="true"
        />
      </summary>

      <div className="grid gap-8 border-t border-border px-5 py-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <section aria-labelledby="calendar-guide-locations">
          <h3 id="calendar-guide-locations" className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
            Locations
          </h3>
          {locations.length ? (
            <dl className="mt-3 grid gap-2 sm:grid-cols-2">
              {locations.map((location) => {
                const sameAsCode = location.code.trim().toLowerCase() === location.name.trim().toLowerCase();
                return (
                  <div key={location.id} className="flex items-center gap-3 rounded-xl border border-border bg-background px-3 py-2.5">
                    <dt className="shrink-0">
                      <span className="inline-flex min-w-12 items-center justify-center rounded-md bg-secondary px-2 py-1 text-sm font-semibold text-secondary-foreground">
                        {location.code}
                      </span>
                    </dt>
                    <dd className="min-w-0 text-base leading-snug">
                      {sameAsCode ? <span className="sr-only">{location.name}</span> : location.name}
                    </dd>
                  </div>
                );
              })}
            </dl>
          ) : (
            <p className="mt-3 text-base text-muted-foreground">No locations are listed for this calendar yet.</p>
          )}
        </section>

        <section aria-labelledby="calendar-guide-subscribe" className="flex flex-col gap-3">
          <h3 id="calendar-guide-subscribe" className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
            Add to your calendar
          </h3>
          {calendars.length ? (
            <ul className="flex flex-col gap-2">
              {calendars.map((calendar) => (
                <li key={calendar.id} className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-background p-3">
                  <a
                    href={feedPath(calendar.id)}
                    className="flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-md text-base font-medium underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                  >
                    <CalendarPlus className="size-5 shrink-0 text-primary" aria-hidden="true" />
                    <span className="min-w-0">
                      {calendar.name}
                      <span className="ml-1.5 text-sm font-normal text-muted-foreground">(.ics)</span>
                    </span>
                  </a>
                  <button
                    type="button"
                    onClick={() => copyLink(calendar)}
                    className="inline-flex min-h-11 items-center gap-1.5 rounded-md border border-border px-3 text-sm font-medium transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                    aria-label={`Copy subscription link for ${calendar.name}`}
                  >
                    {copied === calendar.id ? (
                      <Check className="size-4 text-emerald-600" aria-hidden="true" />
                    ) : (
                      <Copy className="size-4" aria-hidden="true" />
                    )}
                    {copied === calendar.id ? "Copied" : "Copy link"}
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-base text-muted-foreground">No public calendars are available to subscribe to yet.</p>
          )}
          <p className="text-sm leading-relaxed text-muted-foreground">
            Paste a copied link into Google Calendar, Apple Calendar or Outlook (&ldquo;Add calendar from URL&rdquo;) to get
            updates automatically. All times are local to Sheboygan (Central Time).
          </p>
        </section>
      </div>
    </details>
  );
}
