"use client"

import { useMemo, useState } from "react"
import Image from "next/image"
import Link from "next/link"
import {
  ArrowRightIcon,
  CalendarDaysIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ListIcon,
  MapPinIcon,
  SearchIcon,
  StarIcon,
  UsersIcon,
} from "lucide-react"

import { EVENT_CATEGORIES, categoryLabel } from "@/lib/events/constants"
import type { PublicOccurrence } from "@/lib/events/data"
import { formatEventDate, localParts } from "@/lib/events/occurrences"
import type { ActivityItem } from "@/lib/calendars/public-activities"
import { facilityToday, timeLabel as activityTime } from "@/lib/calendars/model"
import { cn } from "@/lib/utils"

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
const EVENTS_SOURCE = "events"
/** Dot colors: SSC events use the brand wine; each activity calendar gets its own leaf color. */
const EVENT_DOT = "bg-brand-1"
const CALENDAR_DOTS = ["bg-brand-3", "bg-brand-2", "bg-brand-4"]

export type EventsCalendar = { id: string; name: string; subtitle: string; color: string }

function timeLabel(item: PublicOccurrence) {
  if (item.allDay) return "All day"
  const start = new Date(item.start)
  const format = (date: Date) => formatEventDate(date, { hour: "numeric", minute: "2-digit" })
  return item.end ? `${format(start)} to ${format(new Date(item.end))}` : format(start)
}

function dayKey(iso: string) {
  const p = localParts(new Date(iso))
  return `${p.y}-${p.m}-${p.d}`
}

/** Activity dates are already facility-local "YYYY-MM-DD". */
function activityDayKey(date: string) {
  const [y, m, d] = date.split("-").map(Number)
  return `${y}-${m}-${d}`
}

function calendarHref(calendarId: string, date: string) {
  return `/calendars?calendar=${encodeURIComponent(calendarId)}&month=${date.slice(0, 7)}#day-${date}`
}

function EventCard({ item }: { item: PublicOccurrence }) {
  const start = new Date(item.start)
  const full = item.spotsLeft === 0
  return (
    <li>
      <Link
        href={`/upcoming-events/${item.slug}`}
        className="ssc-card group flex gap-4 p-4 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring sm:gap-5 sm:p-5"
      >
        <div className="flex size-16 shrink-0 flex-col items-center justify-center rounded-xl bg-primary text-primary-foreground sm:size-20">
          <span className="font-mono text-[11px] font-semibold uppercase tracking-widest">
            {formatEventDate(start, { month: "short" })}
          </span>
          <span className="font-display text-2xl font-semibold leading-none sm:text-3xl">
            {formatEventDate(start, { day: "numeric" })}
          </span>
        </div>
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="font-mono font-semibold uppercase tracking-widest text-accent">{categoryLabel(item.category)}</span>
            {item.featured && (
              <span className="inline-flex items-center gap-1 rounded-full bg-accent px-2 py-0.5 font-semibold text-accent-foreground">
                <StarIcon className="size-3" aria-hidden="true" />
                Featured
              </span>
            )}
            {item.recurring && <span className="rounded-full border border-border px-2 py-0.5 text-muted-foreground">Repeats</span>}
          </div>
          <h3 className="text-balance font-display text-lg font-semibold leading-snug group-hover:underline">{item.title}</h3>
          <p className="text-sm text-muted-foreground">
            {formatEventDate(start, { weekday: "long" })}, {timeLabel(item)}
          </p>
          {item.location && (
            <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
              <MapPinIcon className="size-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate">{item.location}</span>
            </p>
          )}
          {item.rsvpEnabled && (
            <p className={cn("text-sm font-medium", full ? "text-destructive" : "text-foreground")}>
              {full ? "Full" : item.spotsLeft !== null ? `${item.spotsLeft} spots left` : "RSVP open"}
            </p>
          )}
        </div>
        {item.image && (
          <div className="relative hidden aspect-square w-24 shrink-0 overflow-hidden rounded-xl sm:block">
            <Image src={item.image} alt={item.imageAlt} fill sizes="96px" className="object-cover" />
          </div>
        )}
      </Link>
    </li>
  )
}

function ActivityRow({ item }: { item: ActivityItem }) {
  return (
    <li className="flex gap-3 px-4 py-3">
      <span className="w-20 shrink-0 pt-0.5 text-sm font-medium tabular-nums text-muted-foreground">
        {item.allDay ? "All day" : activityTime(item.time)}
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <p className={cn("leading-snug", item.featured && "font-semibold", item.cancelled && "text-muted-foreground line-through")}>
          {item.cancelled && <span className="sr-only">Cancelled: </span>}
          {item.title}
          {item.host ? <span className="font-normal text-muted-foreground"> with {item.host}</span> : null}
        </p>
        {(item.location || item.endTime) && (
          <p className="flex flex-wrap items-center gap-x-3 text-sm text-muted-foreground">
            {item.endTime && <span>Until {activityTime(item.endTime)}</span>}
            {item.location && (
              <span className="inline-flex items-center gap-1">
                <MapPinIcon className="size-3.5 shrink-0" aria-hidden="true" />
                {item.location}
              </span>
            )}
          </p>
        )}
        {(item.detail || item.notes) && <p className="text-sm italic text-muted-foreground">{[item.detail, item.notes].filter(Boolean).join(" · ")}</p>}
        {item.signUp && (
          <p className="inline-flex items-center gap-1 text-sm font-medium">
            <UsersIcon className="size-3.5" aria-hidden="true" />
            Sign-up required{item.contact ? `: ${item.contact}` : ""}
          </p>
        )}
      </div>
    </li>
  )
}

/** One day's activities, grouped by calendar, each linking to its full calendar. */
function ActivityGroups({ date, items, calendars, dots }: { date: string; items: ActivityItem[]; calendars: EventsCalendar[]; dots: Map<string, string> }) {
  return (
    <>
      {calendars.map((calendar) => {
        const list = items.filter((item) => item.calendarId === calendar.id)
        if (!list.length) return null
        return (
          <section key={calendar.id} aria-label={calendar.name} className="overflow-hidden rounded-2xl border border-border bg-card">
            <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-secondary/60 px-4 py-2.5">
              <h4 className="flex items-center gap-2 font-display font-semibold">
                <span className={cn("size-2.5 rounded-full", dots.get(calendar.id))} aria-hidden="true" />
                {calendar.name}
                {calendar.subtitle && <span className="text-sm font-normal text-muted-foreground">· {calendar.subtitle}</span>}
              </h4>
              <Link href={calendarHref(calendar.id, date)} className="inline-flex min-h-11 items-center gap-1 text-sm font-semibold text-primary hover:underline">
                Full calendar <ArrowRightIcon className="size-3.5" aria-hidden="true" />
              </Link>
            </header>
            <ul className="divide-y divide-border">
              {list.map((item) => (
                <ActivityRow key={item.key} item={item} />
              ))}
            </ul>
          </section>
        )
      })}
    </>
  )
}

function MonthView({
  items,
  activities,
  calendars,
  dots,
}: {
  items: PublicOccurrence[]
  activities: ActivityItem[]
  calendars: EventsCalendar[]
  dots: Map<string, string>
}) {
  const today = localParts(new Date())
  const [cursor, setCursor] = useState({ y: today.y, m: today.m })
  const [selected, setSelected] = useState<string | null>(String(today.d))

  const byDay = useMemo(() => {
    const map = new Map<string, PublicOccurrence[]>()
    for (const item of items) {
      const key = dayKey(item.start)
      map.set(key, [...(map.get(key) ?? []), item])
    }
    return map
  }, [items])
  const activitiesByDay = useMemo(() => {
    const map = new Map<string, ActivityItem[]>()
    for (const item of activities) {
      const key = activityDayKey(item.date)
      map.set(key, [...(map.get(key) ?? []), item])
    }
    return map
  }, [activities])

  const firstWeekday = new Date(Date.UTC(cursor.y, cursor.m - 1, 1)).getUTCDay()
  const daysInMonth = new Date(Date.UTC(cursor.y, cursor.m, 0)).getUTCDate()
  const cells: (number | null)[] = [
    ...Array.from({ length: firstWeekday }, () => null),
    ...Array.from({ length: daysInMonth }, (_, index) => index + 1),
  ]
  const monthName = new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" }).format(
    new Date(Date.UTC(cursor.y, cursor.m - 1, 1)),
  )

  function shift(delta: number) {
    setSelected(null)
    setCursor((current) => {
      const date = new Date(Date.UTC(current.y, current.m - 1 + delta, 1))
      return { y: date.getUTCFullYear(), m: date.getUTCMonth() + 1 }
    })
  }

  const selectedKey = selected ? `${cursor.y}-${cursor.m}-${selected}` : ""
  const selectedItems = selected ? (byDay.get(selectedKey) ?? []) : []
  const selectedActivities = selected ? (activitiesByDay.get(selectedKey) ?? []) : []
  const selectedDate = selected ? `${cursor.y}-${String(cursor.m).padStart(2, "0")}-${selected.padStart(2, "0")}` : ""
  const monthHasActivities = [...activitiesByDay.keys()].some((key) => key.startsWith(`${cursor.y}-${cursor.m}-`))

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between">
        <button
          type="button"
          onClick={() => shift(-1)}
          aria-label="Previous month"
          className="flex size-11 items-center justify-center rounded-full border border-border hover:bg-secondary"
        >
          <ChevronLeftIcon className="size-5" aria-hidden="true" />
        </button>
        <h3 className="font-display text-lg font-semibold" aria-live="polite">
          {monthName}
        </h3>
        <button
          type="button"
          onClick={() => shift(1)}
          aria-label="Next month"
          className="flex size-11 items-center justify-center rounded-full border border-border hover:bg-secondary"
        >
          <ChevronRightIcon className="size-5" aria-hidden="true" />
        </button>
      </div>
      <div className="grid grid-cols-7 gap-1 text-center">
        {WEEKDAYS.map((day) => (
          <span key={day} className="py-1 font-mono text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
            {day}
          </span>
        ))}
        {cells.map((day, index) => {
          if (day === null) return <span key={`blank-${index}`} aria-hidden="true" />
          const key = `${cursor.y}-${cursor.m}-${day}`
          const events = byDay.get(key) ?? []
          const dayActivities = activitiesByDay.get(key) ?? []
          const activityCalendars = calendars.filter((c) => dayActivities.some((a) => a.calendarId === c.id))
          const total = events.length + dayActivities.length
          const isToday = today.y === cursor.y && today.m === cursor.m && today.d === day
          const isSelected = selected === String(day)
          return (
            <button
              key={day}
              type="button"
              disabled={total === 0}
              onClick={() => setSelected(isSelected ? null : String(day))}
              aria-pressed={isSelected}
              aria-label={`${monthName.split(" ")[0]} ${day}${
                events.length ? `, ${events.length} ${events.length === 1 ? "event" : "events"}` : ""
              }${dayActivities.length ? `, ${dayActivities.length} ${dayActivities.length === 1 ? "activity" : "activities"}` : ""}`}
              className={cn(
                "relative flex aspect-square min-h-11 flex-col items-center justify-center rounded-lg text-sm",
                events.length > 0
                  ? "bg-secondary font-semibold text-foreground hover:bg-accent hover:text-accent-foreground"
                  : dayActivities.length > 0
                    ? "text-foreground hover:bg-secondary"
                    : "text-muted-foreground",
                isToday && "ring-2 ring-primary",
                isSelected && "bg-primary text-primary-foreground hover:bg-primary hover:text-primary-foreground",
              )}
            >
              {day}
              {total > 0 && (
                <span className="absolute bottom-1.5 flex gap-0.5" aria-hidden="true">
                  {events.slice(0, 3).map((event) => (
                    <span key={event.key + event.eventId} className={cn("size-1.5 rounded-full", isSelected ? "bg-primary-foreground" : EVENT_DOT)} />
                  ))}
                  {activityCalendars.map((c) => (
                    <span key={c.id} className={cn("size-1.5 rounded-full", isSelected ? "bg-primary-foreground/70" : dots.get(c.id))} />
                  ))}
                </span>
              )}
            </button>
          )
        })}
      </div>
      {calendars.length > 0 && !monthHasActivities && (
        <p className="text-center text-sm text-muted-foreground">Activity calendars for {monthName} haven&apos;t been posted yet.</p>
      )}
      {selected && (selectedItems.length > 0 || selectedActivities.length > 0) ? (
        <div className="flex flex-col gap-4">
          <h4 className="font-display text-lg font-semibold">
            {new Date(`${selectedDate}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" })}
          </h4>
          {selectedItems.length > 0 && (
            <ul className="flex flex-col gap-3">
              {selectedItems.map((item) => (
                <EventCard key={`${item.eventId}-${item.key}`} item={item} />
              ))}
            </ul>
          )}
          <ActivityGroups date={selectedDate} items={selectedActivities} calendars={calendars} dots={dots} />
        </div>
      ) : (
        <p className="text-center text-sm text-muted-foreground">Tap a highlighted day to see what&apos;s on.</p>
      )}
    </div>
  )
}

export function EventsBrowser({
  items,
  activities = [],
  calendars = [],
}: {
  items: PublicOccurrence[]
  activities?: ActivityItem[]
  calendars?: EventsCalendar[]
}) {
  const [view, setView] = useState<"list" | "month">("list")
  const [category, setCategory] = useState("all")
  const [query, setQuery] = useState("")
  const [sources, setSources] = useState<Set<string>>(() => new Set([EVENTS_SOURCE, ...calendars.map((c) => c.id)]))
  const dots = useMemo(() => new Map(calendars.map((c, i) => [c.id, CALENDAR_DOTS[i % CALENDAR_DOTS.length]])), [calendars])

  const presentCategories = useMemo(
    () => EVENT_CATEGORIES.filter((c) => items.some((item) => item.category === c.value)),
    [items],
  )

  const filtered = useMemo(() => {
    if (!sources.has(EVENTS_SOURCE)) return []
    const needle = query.trim().toLowerCase()
    return items.filter((item) => {
      if (category !== "all" && item.category !== category) return false
      if (!needle) return true
      return `${item.title} ${item.summary} ${item.location}`.toLowerCase().includes(needle)
    })
  }, [items, category, query, sources])

  // Category chips describe SSC events, so picking one hides the activity calendars.
  const filteredActivities = useMemo(() => {
    if (category !== "all") return []
    const needle = query.trim().toLowerCase()
    return activities.filter(
      (item) =>
        sources.has(item.calendarId) &&
        (!needle || `${item.title} ${item.host} ${item.location} ${item.detail} ${item.category}`.toLowerCase().includes(needle)),
    )
  }, [activities, category, query, sources])

  const groups = useMemo(() => {
    const map = new Map<string, PublicOccurrence[]>()
    for (const item of filtered) {
      const label = formatEventDate(new Date(item.start), { month: "long", year: "numeric" })
      map.set(label, [...(map.get(label) ?? []), item])
    }
    return [...map.entries()]
  }, [filtered])

  const today = facilityToday()
  const todayActivities = filteredActivities.filter((item) => item.date === today)

  function toggleSource(id: string) {
    setSources((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next.size ? next : current
    })
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-4">
        <div className="flex gap-3">
          <label className="relative flex-1">
            <span className="sr-only">Search events and activities</span>
            <SearchIcon className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={calendars.length ? "Search events and activities" : "Search events"}
              className="h-12 w-full rounded-full border border-input bg-background pl-10 pr-4 text-base"
            />
          </label>
          <div
            className="flex h-12 shrink-0 items-center gap-0.5 rounded-full border border-input bg-background p-[3px] shadow-[0_1px_2px_rgba(30,10,16,0.06)]"
            role="group"
            aria-label="View"
          >
            {(
              [
                { value: "list", label: "List view", Icon: ListIcon },
                { value: "month", label: "Month view", Icon: CalendarDaysIcon },
              ] as const
            ).map(({ value, label, Icon }) => {
              const on = view === value
              return (
                <button
                  key={value}
                  type="button"
                  onClick={() => setView(value)}
                  aria-pressed={on}
                  aria-label={label}
                  className={cn(
                    "flex size-10 items-center justify-center rounded-full outline-offset-2 transition-[background-color,color,box-shadow,transform] duration-200 ease-out focus-visible:outline-2 focus-visible:outline-primary active:scale-95 motion-reduce:transition-none",
                    on
                      ? "bg-primary text-primary-foreground shadow-[0_1px_2px_rgba(30,10,16,0.25),0_4px_10px_-4px_color-mix(in_oklab,var(--primary)_55%,transparent)]"
                      : "text-muted-foreground hover:bg-muted hover:text-foreground",
                  )}
                >
                  <Icon className="size-[18px]" aria-hidden="true" />
                </button>
              )
            })}
          </div>
        </div>
        {calendars.length > 0 && (
          <div className="-mx-6 flex gap-2 overflow-x-auto px-6 pb-1 sm:mx-0 sm:flex-wrap sm:px-0" role="group" aria-label="Show calendars">
            {[{ id: EVENTS_SOURCE, name: "SSC events", dot: EVENT_DOT }, ...calendars.map((c) => ({ id: c.id, name: c.name, dot: dots.get(c.id) ?? "" }))].map(
              (source) => {
                const on = sources.has(source.id)
                return (
                  <button
                    key={source.id}
                    type="button"
                    onClick={() => toggleSource(source.id)}
                    aria-pressed={on}
                    className={cn(
                      "inline-flex min-h-11 shrink-0 items-center gap-2 rounded-full border px-4 text-sm font-medium transition-colors",
                      on ? "border-foreground/30 bg-card" : "border-border text-muted-foreground opacity-70 hover:bg-secondary",
                    )}
                  >
                    <span className={cn("size-2.5 rounded-full", source.dot, !on && "opacity-40")} aria-hidden="true" />
                    {source.name}
                  </button>
                )
              },
            )}
          </div>
        )}
        {presentCategories.length > 1 && sources.has(EVENTS_SOURCE) && (
          <div className="-mx-6 flex gap-2 overflow-x-auto px-6 pb-1 sm:mx-0 sm:flex-wrap sm:px-0" role="group" aria-label="Filter by category">
            {[{ value: "all", label: "All" }, ...presentCategories].map((option) => (
              <button
                key={option.value}
                type="button"
                onClick={() => setCategory(option.value)}
                aria-pressed={category === option.value}
                className={cn(
                  "min-h-11 shrink-0 rounded-full border px-4 text-sm font-medium transition-colors",
                  category === option.value ? "border-primary bg-primary text-primary-foreground" : "border-border hover:bg-secondary",
                )}
              >
                {option.label}
              </button>
            ))}
          </div>
        )}
      </div>

      {view === "month" ? (
        <MonthView items={filtered} activities={filteredActivities} calendars={calendars} dots={dots} />
      ) : (
        <>
          {todayActivities.length > 0 && (
            <section aria-labelledby="today-activities" className="flex flex-col gap-3">
              <div className="flex flex-wrap items-end justify-between gap-2">
                <h3 id="today-activities" className="font-mono text-xs font-semibold uppercase tracking-widest text-muted-foreground">
                  Happening today in our communities
                </h3>
                <button type="button" onClick={() => setView("month")} className="inline-flex min-h-11 items-center gap-1 text-sm font-semibold text-primary hover:underline">
                  See the whole month <ArrowRightIcon className="size-3.5" aria-hidden="true" />
                </button>
              </div>
              <ActivityGroups date={today} items={todayActivities} calendars={calendars} dots={dots} />
            </section>
          )}
          {groups.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-border p-10 text-center">
              <p className="font-display text-lg font-semibold">No events found</p>
              <p className="mt-1 text-muted-foreground">
                {!sources.has(EVENTS_SOURCE)
                  ? "SSC events are hidden. Turn them back on above, or switch to the month view for daily activities."
                  : items.length === 0
                    ? "New events are on the way. Check back soon."
                    : "Try a different search or category."}
              </p>
            </div>
          ) : (
            groups.map(([label, group]) => (
              <section key={label} aria-label={label} className="flex flex-col gap-3">
                <h3 className="font-mono text-xs font-semibold uppercase tracking-widest text-muted-foreground">{label}</h3>
                <ul className="flex flex-col gap-3">
                  {group.map((item) => (
                    <EventCard key={`${item.eventId}-${item.key}`} item={item} />
                  ))}
                </ul>
              </section>
            ))
          )}
          {filteredActivities.length > 0 && (
            <p className="text-center text-sm text-muted-foreground">
              Daily activities from the {calendars.filter((c) => sources.has(c.id)).map((c) => c.name).join(" and ")} are in the{" "}
              <button type="button" className="font-semibold text-primary underline-offset-4 hover:underline" onClick={() => setView("month")}>
                month view
              </button>
              .
            </p>
          )}
        </>
      )}
    </div>
  )
}
