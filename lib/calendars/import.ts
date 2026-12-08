/**
 * Turns an activity-calendar PDF (or a pasted list) into draft activities and
 * day notes that staff review before anything is saved.
 *
 * Pure functions only: the PDF text is pulled out by `pdf-extract.ts` on the
 * server, and the same matching code runs in the browser for the review screen.
 *
 * How a PDF grid is read:
 *  1. Day numbers (1–31, all the same font size) mark the cells. Their x
 *     positions give the 7 columns, their y positions give the week rows.
 *     Numbers may be left- or right-aligned in the cell; whichever edge lines
 *     up across 1- and 2-digit days is the anchor.
 *  2. Every other piece of text is placed in the cell it starts in, then
 *     grouped into lines.
 *  3. Lines are read top to bottom: a line that starts with a time begins an
 *     activity; wrapped lines continue its title; italic or short follow-on
 *     lines become its details; small text becomes a day note.
 */

import {
  CATEGORIES,
  daysInMonth,
  forCalendar,
  holidayNotes,
  isMonth,
  occurrences,
  type CalendarDocument,
  type CalendarEvent,
  type Category,
} from "./model";

export type PdfTextItem = {
  str: string;
  x: number;
  y: number;
  width: number;
  height: number;
  bold: boolean;
  italic: boolean;
};
export type PdfPageText = { width: number; height: number; items: PdfTextItem[] };

export type ImportRow = {
  key: string;
  include: boolean;
  date: string;
  time: string;
  endTime: string;
  allDay: boolean;
  title: string;
  host: string;
  locationId: string;
  category: Category;
  detail: string;
  notes: string;
  featured: boolean;
  banner: boolean;
  signUp: boolean;
  contact: string;
  /** The text as it appeared in the source, for side-by-side checking. */
  source: string;
  /** Problems that need a human decision before this row can be imported. */
  issue: string;
  /** Title of an activity already on the calendar at the same date and time. */
  duplicateOf: string;
};
export type ImportNote = { key: string; include: boolean; date: string; text: string; banner: boolean; issue: string };
export type ImportMissing = { id: string; date: string; time: string; allDay: boolean; title: string; recurring: boolean };
export type ImportPage = { index: number; month: string; label: string; count: number };
export type ImportResult = {
  month: string;
  monthFromPdf: boolean;
  rows: ImportRow[];
  notes: ImportNote[];
  warnings: string[];
  pages: ImportPage[];
  page: number;
};

type Ctx = { doc: CalendarDocument; calendarId: string };

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const median = (values: number[]) => {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
};
const fold = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .toLowerCase();
const normTitle = (s: string) => fold(s).replace(/[^a-z0-9]+/g, " ").trim();
const pad = (n: number) => String(n).padStart(2, "0");

// ---------------------------------------------------------------------------
// Times
// ---------------------------------------------------------------------------

const TIME_RE =
  /^(\d{1,2})(?::(\d{2}))?(?:([ap])(?![a-z])\.?|\s*([ap])\.?m\.?(?![a-z]))?(?:\s*(?:-|–|—|to)\s*(\d{1,2})(?::(\d{2}))?(?:([ap])(?![a-z])\.?|\s*([ap])\.?m\.?(?![a-z]))?)?/i;
const TIME_WORDS: Record<string, string> = {
  morning: "Morning",
  afternoon: "Afternoon",
  evening: "Evening",
  "all day": "",
  allday: "",
  tba: "Time to be announced",
  tbd: "Time to be announced",
};

/**
 * 24-hour "HH:MM". Activity calendars rarely say AM/PM, so without one:
 * 7–11 is morning, 12 is noon and 1–6 is afternoon or evening. An end time
 * (`after` = start in minutes) is moved past the start when needed.
 */
function to24(hour: number, minute: number, meridiem: string | undefined, after?: number) {
  let h = hour;
  if (meridiem) h = (hour % 12) + (meridiem.toLowerCase() === "p" ? 12 : 0);
  else if (after !== undefined) {
    while (h < 12 && h * 60 + minute <= after) h += 12;
  } else if (hour >= 1 && hour <= 6) h = hour + 12;
  if (h > 23 || minute > 59) return "";
  return `${pad(h)}:${pad(minute)}`;
}

/** Reads a time (or time range, or a word like "afternoon") from the start of a line. */
export function leadingTime(text: string):
  | { time: string; endTime: string; allDay: boolean; note: string; rest: string }
  | null {
  const trimmed = text.trim();
  const word = /^(morning|afternoon|evening|all[\s-]?day|tba|tbd)\b[\s:,-]*/i.exec(trimmed);
  if (word) {
    const key = word[1].toLowerCase().replace(/[\s-]/g, "") === "allday" ? "all day" : word[1].toLowerCase();
    return { time: "", endTime: "", allDay: true, note: TIME_WORDS[key] ?? "", rest: trimmed.slice(word[0].length) };
  }
  const noon = /^noon\b[\s:,-]*/i.exec(trimmed);
  if (noon) return { time: "12:00", endTime: "", allDay: false, note: "", rest: trimmed.slice(noon[0].length) };
  const m = TIME_RE.exec(trimmed);
  if (!m) return null;
  const [, h1, m1, a1, b1, h2, m2, a2, b2] = m;
  const startMeridiem = a1 || b1;
  const endMeridiem = a2 || b2;
  // Need a colon or am/pm somewhere, so "1330 radio" or "2 cups" aren't read as times.
  if (!m1 && !startMeridiem && !(h2 && (m2 || endMeridiem))) return null;
  if (!h2 && !m1 && !startMeridiem) return null;
  const next = trimmed.slice(m[0].length);
  if (/^[\d.]/.test(next)) return null;
  // "10-11:30am": the start shares the end's am/pm unless that would put it after the end.
  const inherited = !startMeridiem && endMeridiem && Number(h1) % 12 <= Number(h2) % 12 ? endMeridiem : undefined;
  const time = to24(Number(h1), Number(m1 || 0), startMeridiem || inherited);
  if (!time) return null;
  let endTime = "";
  if (h2) {
    const start = Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
    endTime = to24(Number(h2), Number(m2 || 0), endMeridiem, start);
    if (endTime && endTime <= time) endTime = "";
  }
  return { time, endTime, allDay: false, note: "", rest: next.replace(/^[\s:,.–—-]+/, "") };
}

// ---------------------------------------------------------------------------
// Titles: location, host and category
// ---------------------------------------------------------------------------

const CATEGORY_WORDS: [Category, RegExp][] = [
  ["Movie", /\b(movie|film|cinema|drive[\s-]?in)\b/],
  ["Faith", /\b(mass|rosary|church|pastor|chaplain|prayer|bible|devotion|communion|communio|worship|hymn|lutheran hour|catholic|protestant|service)\b/],
  ["Exercise", /\b(exercise|stretch|yoga|tai chi|fitness|balance|walk(ing)? club|chair)\b/],
  ["Sports", /\b(bowling|golf|packers|brewers|baseball|football|basketball|bean bag|cornhole|horseshoe|olympics)\b/],
  ["Games", /\b(bingo|trivia|uno|sheepshead|skip ?bo|cards?|dominoes|cribbage|euchre|rummikub|puzzle|games?|pass the present|word)\b/],
  ["Music", /\b(music|singers?|sing[\s-]?along|concert|choir|carol(ing|ers)?|band|accordion|piano|show|performance|jukebox|duo|happy hour)\b/],
  ["Craft", /\b(craft|cookie|decorat\w*|paint\w*|gingerbread|art|knit\w*|baking|bake|card making|flower arranging)\b/],
  ["Outing", /\b(bus|outing|trip|shopping|lunch out|scenic|ride|drive)\b/],
  ["Meeting", /\b(council|meeting|committee|forum|orientation)\b/],
  ["Visitor", /\b(visit\w*|therapy dog|dogs?|dance|showcase|bookmobile|students|scouts|guest|presentation|speaker)\b/],
];

export function guessCategory(title: string, known?: Map<string, Category>): Category {
  const key = normTitle(title);
  const remembered = known?.get(key);
  if (remembered) return remembered;
  const folded = fold(title);
  return CATEGORY_WORDS.find(([, re]) => re.test(folded))?.[0] ?? "Visitor";
}

/** Past activities on this calendar, so a familiar title keeps its usual category. */
export function knownCategories(doc: CalendarDocument, calendarId: string) {
  const map = new Map<string, Category>();
  for (const e of [...doc.series, ...doc.events])
    if (e.calendarIds.includes(calendarId) && CATEGORIES.includes(e.category)) map.set(normTitle(e.title), e.category);
  return map;
}

function locationMatchers(doc: CalendarDocument, calendarId: string) {
  const allowed = new Set(doc.calendars.find((c) => c.id === calendarId)?.locationIds ?? []);
  const list = doc.locations.flatMap((l) =>
    [l.code, l.name, l.id].filter(Boolean).map((label) => ({ label: fold(label), id: l.id, code: l.code, allowed: allowed.has(l.id) })),
  );
  // Longest first so "Gallery / TOL / Hall" wins over "TOL".
  return list.sort((a, b) => b.label.length - a.label.length);
}

export type ParsedTitle = { title: string; host: string; locationId: string; locationNote: string };
type Matchers = ReturnType<typeof locationMatchers>;

/** Finds a location code or name at the end of a piece of text ("Bingo - DR", "Trivia - LR-", "(music) TOL"). */
function trailingLocation(text: string, matchers: Matchers, wholeLine = false) {
  const folded = fold(text);
  for (const m of matchers) {
    const re = new RegExp(`(?:^|[\\s(\\-–—,/]+)${m.label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\)?[\\s.,\\-–—]*$`, "i");
    const hit = re.exec(folded);
    // A bare "TOL" only counts as a location when it's a wrapped line of its own, not a whole title.
    if (hit && (hit.index > 0 || wholeLine)) return { index: hit.index, matcher: m };
  }
  return null;
}

/**
 * Splits "Exercise w/Sally - LR" into title, host and location. `segments` are
 * the printed lines of a wrapped title: the location may close an earlier line
 * ("Music & Happy Hour - TOL" / "Jim Ohlschmidt & Steve Cohen").
 */
export function parseTitle(raw: string, doc: CalendarDocument, calendarId: string, segments?: string[]): ParsedTitle {
  const matchers = locationMatchers(doc, calendarId);
  const parts = (segments?.length ? segments : [raw]).map((s) => s.replace(/\s+/g, " ").trim());
  let locationId = "",
    locationNote = "";
  for (let i = parts.length - 1; i >= 0; i--) {
    const hit = trailingLocation(parts[i], matchers, i > 0);
    if (!hit) continue;
    parts[i] = parts[i].slice(0, hit.index).replace(/[\s\-–—,:]+$/, "");
    if (hit.matcher.allowed) locationId = hit.matcher.id;
    else locationNote = `Location "${hit.matcher.code}" isn't enabled for this calendar`;
    break;
  }
  let title = parts.filter(Boolean).join(" ").replace(/[\s\-–—,:]+$/, "").trim();
  let host = "";
  const hostMatch = /\s+(?:w\/\s*|with\s+)(.+)$/i.exec(title);
  if (hostMatch && hostMatch.index > 0 && hostMatch[1].length <= 60) {
    host = hostMatch[1].replace(/[\s\-–—,]+$/, "").trim();
    title = title.slice(0, hostMatch.index).trim();
  }
  return { title: title.replace(/^[\s\-–—,:]+/, ""), host, locationId, locationNote };
}

function blankRow(date: string): ImportRow {
  return {
    key: "",
    include: true,
    date,
    time: "",
    endTime: "",
    allDay: false,
    title: "",
    host: "",
    locationId: "",
    category: "Games",
    detail: "",
    notes: "",
    featured: false,
    banner: false,
    signUp: false,
    contact: "",
    source: "",
    issue: "",
    duplicateOf: "",
  };
}

/** Applies an extra line ("Until 3:00 PM", "Sign up with Sally", a movie title…) to a row. */
function addExtra(row: ImportRow, text: string) {
  for (const part of text.split(/\s*;\s*/)) {
    const value = part.trim();
    if (!value) continue;
    const until = /^until\s+(.+)$/i.exec(value);
    if (until && !row.allDay) {
      const t = leadingTime(until[1]);
      if (t?.time && t.time > row.time) {
        row.endTime = t.time;
        continue;
      }
    }
    const signUp = /^sign[\s-]?up(?:\s+(?:with|w\/)\s+(.+?))?(?:\s+required)?\.?$/i.exec(value);
    if (signUp) {
      row.signUp = true;
      if (signUp[1]) row.contact = signUp[1].trim();
      continue;
    }
    if (!row.detail) row.detail = value.replace(/^["“]|["”]$/g, "");
    else row.notes = row.notes ? `${row.notes}; ${value}` : value;
  }
}

function finishRow(row: ImportRow, ctx: Ctx, known: Map<string, Category>, segments?: string[]) {
  const cancelled = /^cancel+ed:?\s*/i.exec(row.title);
  if (cancelled) {
    row.title = row.title.slice(cancelled[0].length);
    if (segments?.length) segments[0] = segments[0].replace(/^cancel+ed:?\s*/i, "");
    row.include = false;
    row.issue = "Marked cancelled in the PDF";
  }
  const parsed = parseTitle(row.title, ctx.doc, ctx.calendarId, segments);
  row.title = parsed.title.slice(0, 180);
  row.host = row.host || parsed.host.slice(0, 160);
  row.locationId = parsed.locationId;
  if (parsed.locationNote) row.issue = row.issue || parsed.locationNote;
  row.category = guessCategory(row.title, known);
  if (!row.title) {
    row.include = false;
    row.issue = row.issue || "No activity name next to this time";
  }
  if (row.detail.length > 250) {
    row.notes = [row.detail, row.notes].filter(Boolean).join("; ");
    row.detail = "";
  }
  row.notes = row.notes.slice(0, 800);
  return row;
}

// ---------------------------------------------------------------------------
// PDF grid
// ---------------------------------------------------------------------------

type Line = { text: string; extra: string; x: number; y: number; width: number; height: number; bold: boolean; italic: boolean };
type Cell = { day: number; lines: Line[] };
type Grid = { cells: Cell[]; firstColumn: number; weekStartsOn: 0 | 1 | null; label: string; text: string };

function cluster(values: number[], gap: number) {
  const sorted = [...values].sort((a, b) => a - b);
  const groups: number[][] = [];
  for (const v of sorted) {
    const last = groups.at(-1);
    if (last && v - last[last.length - 1] <= gap) last.push(v);
    else groups.push([v]);
  }
  return groups.map((g) => median(g));
}

function readGrid(page: PdfPageText): Grid | null {
  const items = page.items.filter((i) => i.str.trim());
  const ints = items.filter((i) => /^\d{1,2}$/.test(i.str.trim()) && Number(i.str) >= 1 && Number(i.str) <= 31);
  // Day numbers share one font size; pick the size whose integers cover the most distinct days.
  const bySize = new Map<number, PdfTextItem[]>();
  for (const i of ints) {
    const key = Math.round(i.height * 2) / 2;
    bySize.set(key, [...(bySize.get(key) ?? []), i]);
  }
  let numbers: PdfTextItem[] = [];
  let best = 0;
  for (const [size, list] of bySize) {
    const distinct = new Set(list.map((i) => Number(i.str))).size;
    if (distinct > best || (distinct === best && size > (numbers[0]?.height ?? 0))) {
      best = distinct;
      numbers = list;
    }
  }
  if (best < 5) return null;
  // One item per day: keep the highest on the page (the cell's day number, not a stray integer).
  const byDay = new Map<number, PdfTextItem>();
  for (const n of numbers) {
    const day = Number(n.str);
    const old = byDay.get(day);
    if (!old || n.y > old.y) byDay.set(day, n);
  }
  const days = [...byDay.entries()].map(([day, item]) => ({ day, item }));

  // Left or right aligned? Compare how well 1- and 2-digit numbers line up on each edge.
  const columnsLeft = cluster(days.map((d) => d.item.x), 25);
  const spread = (edge: (i: PdfTextItem) => number) => {
    let total = 0;
    for (const anchor of columnsLeft) {
      const col = days.filter((d) => Math.abs(d.item.x - anchor) <= 25).map((d) => edge(d.item));
      if (col.length > 1) total += Math.max(...col) - Math.min(...col);
    }
    return total;
  };
  const rightAligned = spread((i) => i.x + i.width) + 0.5 < spread((i) => i.x);
  const edge = (i: PdfTextItem) => (rightAligned ? i.x + i.width : i.x);
  const columns = cluster(days.map((d) => edge(d.item)), 25);
  if (columns.length < 2 || columns.length > 7) return null;
  const spacing = median(columns.slice(1).map((c, i) => c - columns[i])) || page.width / 7;
  const columnOf = (x: number) => {
    const i = columns.findIndex((c) => Math.abs(c - x) <= 25);
    return i;
  };
  const rows = cluster(days.map((d) => d.item.y), 10).sort((a, b) => b - a);
  const rowOf = (y: number) => rows.findIndex((r) => Math.abs(r - y) <= 10);
  const rowTops = rows.map((r) => {
    const inRow = days.filter((d) => Math.abs(d.item.y - r) <= 10);
    return Math.max(...inRow.map((d) => d.item.y + d.item.height)) + 4;
  });
  const rowHeight = rows.length > 1 ? median(rows.slice(1).map((r, i) => rows[i] - r)) : page.height / 6;

  const slot = new Map<string, Cell>();
  for (const d of days) slot.set(`${rowOf(d.item.y)}:${columnOf(edge(d.item))}`, { day: d.day, lines: [] });

  const dayItems = new Set(days.map((d) => d.item));
  const outside: PdfTextItem[] = [];
  const placed = new Map<Cell, PdfTextItem[]>();
  for (const item of items) {
    if (dayItems.has(item)) continue;
    if (WEEKDAYS.includes(fold(item.str.trim())) || /^(sun|mon|tue|wed|thu|fri|sat)\.?$/i.test(item.str.trim())) continue;
    const top = item.y + item.height * 0.6;
    let row = -1;
    for (let r = 0; r < rows.length; r++) {
      const bottom = r + 1 < rows.length ? rowTops[r + 1] : rowTops[r] - rowHeight;
      if (top <= rowTops[r] && top > bottom) {
        row = r;
        break;
      }
    }
    // A cell's text starts after the previous column's number (right-aligned)
    // or at/after its own number (left-aligned).
    let column = -1;
    for (let c = 0; c < columns.length; c++) {
      const [lo, hi] = rightAligned
        ? [c ? columns[c - 1] : columns[0] - spacing, columns[c] + 2]
        : [columns[c] - 4, c + 1 < columns.length ? columns[c + 1] - 4 : columns[c] + spacing - 4];
      if (item.x > lo && item.x <= hi) {
        column = c;
        break;
      }
    }
    const cell = row >= 0 && column >= 0 ? slot.get(`${row}:${column}`) : undefined;
    if (cell) placed.set(cell, [...(placed.get(cell) ?? []), item]);
    else outside.push(item);
  }

  for (const [cell, list] of placed) cell.lines = toLines(list);

  // Which column holds day 1, and which weekday the grid starts on (from the header row).
  const first = days.find((d) => d.day === 1);
  const firstColumn = first && columns.length === 7 ? columnOf(edge(first.item)) : -1;
  let weekStartsOn: 0 | 1 | null = null;
  const headers = page.items.filter((i) => WEEKDAYS.includes(fold(i.str.trim())));
  if (headers.length >= 2) {
    const leftmost = headers.reduce((a, b) => (a.x < b.x ? a : b));
    weekStartsOn = fold(leftmost.str.trim()) === "monday" ? 1 : 0;
  }
  const label = outside
    .filter((i) => i.height >= 7 && !/^\d+$/.test(i.str.trim()))
    .sort((a, b) => b.height - a.height || b.y - a.y)
    .slice(0, 3)
    .map((i) => i.str.trim())
    .join(" · ")
    .slice(0, 120);
  return {
    cells: [...slot.values()].sort((a, b) => a.day - b.day),
    firstColumn,
    weekStartsOn,
    label,
    text: items.map((i) => i.str).join(" "),
  };
}

function toLines(items: PdfTextItem[]): Line[] {
  const sorted = [...items].sort((a, b) => b.y - a.y || a.x - b.x);
  const groups: PdfTextItem[][] = [];
  for (const item of sorted) {
    const group = groups.find((g) => Math.abs(g[0].y - item.y) <= Math.max(1.5, Math.min(g[0].height, item.height) * 0.45));
    if (group) group.push(item);
    else groups.push([item]);
  }
  return groups
    .map((group) => {
      group.sort((a, b) => a.x - b.x);
      let text = "",
        extra = "",
        right = -Infinity;
      const main = group.filter((i) => !i.italic);
      const mainChars = main.reduce((n, i) => n + i.str.length, 0);
      const italicOnly = mainChars === 0;
      for (const item of group) {
        const gap = item.x - right;
        const piece = item.str;
        const target = !italicOnly && item.italic ? "extra" : "text";
        const current = target === "extra" ? extra : text;
        const joiner = current && gap > item.height * 0.15 && !/\s$/.test(current) && !/^\s/.test(piece) ? " " : "";
        if (target === "extra") extra = current + joiner + piece;
        else text = current + joiner + piece;
        right = item.x + item.width;
      }
      const boldChars = group.filter((i) => i.bold).reduce((n, i) => n + i.str.length, 0);
      const allChars = group.reduce((n, i) => n + i.str.length, 0);
      const x = Math.min(...group.map((i) => i.x));
      return {
        text: text.replace(/\s+/g, " ").trim(),
        extra: extra.replace(/\s+/g, " ").trim(),
        x,
        y: median(group.map((i) => i.y)),
        width: Math.max(...group.map((i) => i.x + i.width)) - x,
        height: Math.max(...group.map((i) => i.height)),
        bold: boldChars * 2 > allChars,
        italic: italicOnly,
      };
    })
    .filter((l) => l.text || l.extra)
    .sort((a, b) => b.y - a.y);
}

function detectMonth(text: string, grid: Grid, fallback: string): { month: string; fromPdf: boolean } {
  const folded = fold(text);
  const fallbackYear = Number(fallback.slice(0, 4));
  const monthIndex = MONTHS.findIndex((m) => new RegExp(`\\b${m}\\b`).test(folded));
  const years = [...folded.matchAll(/\b(20\d{2})\b/g)].map((m) => Number(m[1]));
  if (monthIndex < 0) return { month: fallback, fromPdf: false };
  const mm = pad(monthIndex + 1);
  // Prefer a year that makes day 1 land in the right weekday column.
  const candidates = [...new Set([...years, fallbackYear, fallbackYear + 1, fallbackYear - 1])];
  const fits = (year: number) => {
    if (grid.firstColumn < 0) return true;
    const weekday = new Date(Date.UTC(year, monthIndex, 1)).getUTCDay();
    const starts = grid.weekStartsOn === null ? [0, 1] : [grid.weekStartsOn];
    return starts.some((s) => (weekday - s + 7) % 7 === grid.firstColumn);
  };
  const year = candidates.find((y) => years.includes(y) && fits(y)) ?? candidates.find(fits) ?? years[0] ?? fallbackYear;
  return { month: `${year}-${mm}`, fromPdf: true };
}

function wrapped(prev: Line, next: Line, maxWidth: number) {
  if (prev.bold !== next.bold || prev.italic !== next.italic) return false;
  if (Math.abs(prev.height - next.height) > Math.max(prev.height, next.height) * 0.2) return false;
  if (prev.extra) return false;
  if (/(?:[-–&,/+]|\b(?:w\/|with|and|of|the|for|from|at|in|to|a))$/i.test(prev.text)) return true;
  const firstWord = next.text.split(" ")[0] ?? "";
  const charWidth = next.width / Math.max(1, next.text.length);
  return prev.width + charWidth * (firstWord.length + 1) > maxWidth * 0.97;
}

function readCell(cell: Cell, date: string, body: number, spacing: number, maxWidth: number, ctx: Ctx, known: Map<string, Category>) {
  const rows: ImportRow[] = [];
  const notes: { text: string; banner: boolean }[] = [];
  const matchers = locationMatchers(ctx.doc, ctx.calendarId);
  type Block = { row: ImportRow; timed: boolean; big: boolean; bold: boolean; last: Line; segments: string[] };
  let block: Block | null = null;
  const blocks: Block[] = [];
  let prevY = Infinity;
  for (const line of cell.lines) {
    const prevGap = prevY - line.y;
    const gapBreak = prevGap > spacing * 2.6;
    prevY = line.y;
    const small = line.height < body * 0.85;
    if (small) {
      notes.push({ text: [line.text, line.extra].filter(Boolean).join(" "), banner: false });
      continue;
    }
    const source = [line.text, line.extra].filter(Boolean).join(" ");
    const time = line.italic ? null : leadingTime(line.text);
    if (time) {
      const row = blankRow(date);
      row.time = time.allDay ? "" : time.time;
      row.endTime = time.endTime;
      row.allDay = time.allDay;
      row.title = time.rest;
      row.notes = time.note;
      row.featured = line.bold;
      row.source = source;
      if (line.extra) addExtra(row, line.extra);
      block = { row, timed: true, big: false, bold: line.bold, last: line, segments: [time.rest] };
      blocks.push(block);
      continue;
    }
    // A timed title with no location yet, followed by a same-style line that ends in one,
    // is a title that broke early: "6:30 Jukebox Diva" / "Music & Happy Hour - TOL".
    const finishesTitle =
      !!block &&
      block.timed &&
      !line.italic &&
      !block.last.extra &&
      line.bold === block.last.bold &&
      !block.segments.some((s) => trailingLocation(s, matchers)) &&
      !!trailingLocation(line.text, matchers);
    // Italic text after a gap is a day note printed at the bottom of the cell, not this activity's detail.
    const noteBreak = line.italic && !!block && prevGap > spacing * 1.6 && !/^sign[\s-]?up\b/i.test(line.text);
    if (block && line.italic && block.last.italic && !gapBreak && !noteBreak && wrapped(block.last, line, maxWidth)) {
      // A wrapped detail line: continue whichever extra text it belongs to.
      if (block.timed || block.bold || block.big) {
        if (block.row.notes) block.row.notes += ` ${line.text}`;
        else block.row.detail = `${block.row.detail} ${line.text}`.trim();
      } else block.row.title = `${block.row.title} ${line.text}`.trim();
      block.row.source += ` / ${source}`;
      block.last = line;
      continue;
    }
    if (block && !gapBreak && !noteBreak && !line.italic && (finishesTitle || wrapped(block.last, line, maxWidth))) {
      block.row.title = `${block.row.title} ${line.text}`.trim();
      block.segments.push(line.text);
      block.row.source += ` / ${source}`;
      if (line.extra) addExtra(block.row, line.extra);
      block.last = line;
      continue;
    }
    const signUp = /^sign[\s-]?up\b/i.test(line.text);
    const attach = block && !noteBreak && (line.italic || signUp || (block.timed && !line.bold && !gapBreak));
    if (block && attach) {
      addExtra(block.row, [line.text, line.extra].filter(Boolean).join("; "));
      block.row.source += ` / ${source}`;
      block.last = line;
      continue;
    }
    // Untimed text: a banner, an all-day activity, or a day note.
    const row = blankRow(date);
    row.allDay = true;
    row.title = line.text;
    row.featured = line.bold;
    row.source = source;
    if (line.extra) addExtra(row, line.extra);
    block = { row, timed: false, big: line.height > body * 1.12, bold: line.bold, last: line, segments: [line.text] };
    blocks.push(block);
  }
  for (const b of blocks) {
    if (!b.timed && !b.big && !b.bold) {
      notes.push({ text: [b.row.title, b.row.detail, b.row.notes].filter(Boolean).join(" "), banner: false });
      continue;
    }
    if (!b.timed && b.big) b.row.banner = true;
    rows.push(finishRow(b.row, ctx, known, b.segments));
  }
  return { rows, notes };
}

/** Reads the text of each PDF page and returns draft rows for one calendar month. */
export function interpretPdf(
  pages: PdfPageText[],
  ctx: Ctx & { fallbackMonth: string; month?: string; page?: number },
): ImportResult {
  const warnings: string[] = [];
  const grids = pages.map((p) => readGrid(p));
  const known = knownCategories(ctx.doc, ctx.calendarId);
  const pageInfo: ImportPage[] = [];
  const detected: { grid: Grid; month: string; fromPdf: boolean; index: number }[] = [];
  grids.forEach((grid, index) => {
    if (!pages[index].items.some((i) => i.str.trim())) {
      warnings.push(`Page ${index + 1} has no selectable text. It may be a scanned image; type those activities in with Bulk add.`);
      return;
    }
    if (!grid) {
      warnings.push(`Page ${index + 1} doesn't look like a monthly calendar grid, so it was skipped.`);
      return;
    }
    const { month, fromPdf } = detectMonth(grid.text, grid, ctx.fallbackMonth);
    detected.push({ grid, month, fromPdf, index });
    pageInfo.push({ index, month, label: grid.label, count: grid.cells.reduce((n, c) => n + c.lines.length, 0) });
  });
  if (!detected.length)
    return { month: ctx.month || ctx.fallbackMonth, monthFromPdf: false, rows: [], notes: [], warnings, pages: pageInfo, page: -1 };

  const chosen = detected.find((d) => d.index === ctx.page) ?? detected[0];
  const month = ctx.month && isMonth(ctx.month) ? ctx.month : chosen.month;
  // Weekly printouts spread one month over several pages with the same heading; read them together.
  const group = detected.filter((d) => d.index === chosen.index || (ctx.page === undefined && d.month === chosen.month && d.grid.label === chosen.grid.label));
  const allLines = group.flatMap((d) => d.grid.cells.flatMap((c) => c.lines));
  const body = median(allLines.map((l) => l.height)) || 9;
  const spacing =
    median(
      group.flatMap((d) =>
        d.grid.cells.flatMap((c) => c.lines.slice(1).map((l, i) => c.lines[i].y - l.y).filter((g) => g > 0)),
      ),
    ) || body * 1.2;
  const maxWidth = Math.max(...allLines.filter((l) => !l.extra).map((l) => l.width), 1);
  const valid = new Set(daysInMonth(month));
  const rows: ImportRow[] = [];
  const notes: ImportNote[] = [];
  for (const d of group)
    for (const cell of d.grid.cells) {
      const date = `${month}-${pad(cell.day)}`;
      if (!valid.has(date)) {
        if (cell.lines.length) warnings.push(`Day ${cell.day} doesn't exist in ${month}; its text was skipped.`);
        continue;
      }
      const read = readCell(cell, date, body, spacing, maxWidth, ctx, known);
      rows.push(...read.rows);
      notes.push(...read.notes.map((n) => ({ key: "", include: true, date, text: n.text.slice(0, 300), banner: n.banner, issue: "" })));
    }
  // The calendar may already add holiday notes on its own ("Christmas Day"); don't print them twice.
  const calendar = ctx.doc.calendars.find((c) => c.id === ctx.calendarId);
  if (calendar?.holidays) {
    const holidays = holidayNotes(month);
    for (const note of notes) {
      const auto = holidays.find((h) => h.date === note.date && sameActivity({ title: h.text }, { title: note.text }));
      if (auto) {
        note.include = false;
        note.issue = `Already added automatically as "${auto.text}"`;
      }
    }
  }
  if (!chosen.fromPdf && !ctx.month) warnings.push("Couldn't find the month name in the PDF; check the month below.");
  rows.forEach((r, i) => (r.key = `r${i}`));
  notes.forEach((n, i) => (n.key = `n${i}`));
  if (!rows.length && !notes.length) warnings.push("No activities were found on the selected page.");
  return { month, monthFromPdf: chosen.fromPdf || !!ctx.month, rows, notes, warnings, pages: pageInfo, page: chosen.index };
}

// ---------------------------------------------------------------------------
// Pasted lists ("Bulk add")
// ---------------------------------------------------------------------------

function parseDate(value: string, month: string): string {
  const v = value.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return v;
  const year = month.slice(0, 4);
  const slash = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?$/.exec(v);
  if (slash) {
    const y = slash[3] ? (slash[3].length === 2 ? `20${slash[3]}` : slash[3]) : year;
    return `${y}-${pad(Number(slash[1]))}-${pad(Number(slash[2]))}`;
  }
  const named = /^(?:[a-z]+,?\s+)?([a-z]{3,})\.?\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s+(\d{4}))?$/i.exec(v);
  if (named) {
    const index = MONTHS.findIndex((m) => m.startsWith(named[1].toLowerCase().slice(0, 3)));
    if (index >= 0) return `${named[3] || year}-${pad(index + 1)}-${pad(Number(named[2]))}`;
  }
  if (/^\d{1,2}$/.test(v)) return `${month}-${pad(Number(v))}`;
  return "";
}

/**
 * Reads one activity per line. Columns can be separated by "|" or tabs (pasted
 * from a spreadsheet): date | time | title [| location]. The time column also
 * accepts "2:00 PM", "2-3:30", "all day" or "afternoon"; the day of the month
 * on its own ("15") uses the selected month.
 */
export function interpretList(text: string, ctx: Ctx & { month: string }): ImportResult {
  const known = knownCategories(ctx.doc, ctx.calendarId);
  const warnings: string[] = [];
  const rows: ImportRow[] = [];
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  if (lines.length > 400) warnings.push("Only the first 400 lines were read.");
  lines.slice(0, 400).forEach((line, i) => {
    const parts = (line.includes("|") ? line.split("|") : line.split("\t")).map((p) => p.trim());
    const row = blankRow("");
    row.source = line.trim();
    if (parts.length < 2) {
      row.include = false;
      row.issue = `Line ${i + 1}: use date | time | title`;
      row.title = line.trim();
      rows.push(row);
      return;
    }
    row.date = parseDate(parts[0], ctx.month);
    const t = parts.length >= 3 ? leadingTime(parts[1]) : null;
    const titleText = parts.length >= 3 ? parts.slice(2).join(" - ") : parts[1];
    if (t) {
      row.time = t.time;
      row.endTime = t.endTime;
      row.allDay = t.allDay;
      row.notes = t.note;
    } else if (parts.length >= 3 && parts[1]) {
      row.issue = `Line ${i + 1}: couldn't read the time "${parts[1]}"`;
      row.include = false;
    } else row.allDay = true;
    row.title = titleText;
    finishRow(row, ctx, known);
    if (!row.date || !daysInMonth(row.date.slice(0, 7)).includes(row.date)) {
      row.include = false;
      row.issue = `Line ${i + 1}: couldn't read the date "${parts[0]}"`;
    }
    rows.push(row);
  });
  rows.forEach((r, i) => (r.key = `r${i}`));
  return { month: ctx.month, monthFromPdf: false, rows, notes: [], warnings, pages: [], page: -1 };
}

// ---------------------------------------------------------------------------
// Comparing with what's already on the calendar
// ---------------------------------------------------------------------------

function sameActivity(a: { title: string }, b: { title: string }) {
  const x = normTitle(a.title),
    y = normTitle(b.title);
  if (!x || !y) return false;
  if (x === y || x.includes(y) || y.includes(x)) return true;
  const wx = new Set(x.split(" ").filter((w) => w.length > 2));
  const wy = y.split(" ").filter((w) => w.length > 2);
  const shared = wy.filter((w) => wx.has(w)).length;
  return shared > 0 && shared >= Math.min(wx.size, wy.length) * 0.6;
}

/**
 * Marks rows that are already on the calendar, and lists activities on the
 * calendar that the import doesn't mention (so a sync can take them off).
 */
export function compareWithCalendar(
  rows: ImportRow[],
  doc: CalendarDocument,
  calendarId: string,
  month: string,
): { rows: ImportRow[]; missing: ImportMissing[] } {
  const existing = occurrences(doc, month)
    .filter((e) => e.calendarIds.includes(calendarId) && !e.cancelled)
    .map((e) => forCalendar(e, calendarId));
  const matched = new Set<string>();
  const out = rows.map((row) => {
    const hit = existing.find(
      (e) =>
        !matched.has(e.id) &&
        e.date === row.date &&
        (e.allDay ? row.allDay : !row.allDay && e.time === row.time) &&
        sameActivity(e, row),
    );
    if (!hit) return { ...row, duplicateOf: "" };
    matched.add(hit.id);
    return { ...row, duplicateOf: hit.title };
  });
  const missing = existing
    .filter((e) => !matched.has(e.id) && e.date.startsWith(month))
    .map((e) => ({ id: e.id, date: e.date, time: e.time, allDay: e.allDay, title: e.title, recurring: !!e.seriesId }));
  return { rows: out, missing };
}

/** Turns a reviewed row into an event the server will validate. */
export function rowToEvent(row: ImportRow, calendarId: string): CalendarEvent {
  return {
    id: "",
    calendarIds: [calendarId],
    title: row.title.trim(),
    date: row.date,
    time: row.allDay ? "" : row.time,
    endTime: row.allDay ? "" : row.endTime,
    allDay: row.allDay,
    locationId: row.locationId,
    host: row.host.trim(),
    notes: row.notes.trim(),
    featured: row.featured,
    signUp: row.signUp,
    contact: row.contact.trim(),
    category: row.category,
    detail: row.detail.trim(),
    banner: row.banner,
    overrides: {},
  };
}
