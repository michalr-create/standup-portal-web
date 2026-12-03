import { cityLandingBySlug } from "./city-landings.ts";
import { warsawLocalToUtc, warsawToday } from "./events.ts";

/**
 * "Ten weekend" in Europe/Warsaw.
 * Friday 00:00:00.000 through Sunday 23:59:59.995.
 * Monday–Thursday means the coming Friday. Friday–Sunday means the one in progress,
 * including shows that already started. A weekend with no public show moves forward
 * to the next non-empty one, at most eight weekends out.
 */

export const WEEKEND_HORIZON = 8;
const WARSAW = "Europe/Warsaw";
const WEEKEND_END_MS = 995;

const WEEKDAY_INDEX: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

export type CivilDate = {
  year: number;
  month: number;
  day: number;
};

export type WeekendWindow = {
  /** 0 is the current weekend (Fri–Sun) or the coming one (Mon–Thu). */
  index: number;
  /** Friday, `YYYY-MM-DD` in Europe/Warsaw. */
  friday: string;
  /** Sunday, `YYYY-MM-DD` in Europe/Warsaw. */
  sunday: string;
  /** Friday 00:00:00.000 Europe/Warsaw. */
  start: Date;
  /** Sunday 23:59:59.995 Europe/Warsaw. Inclusive. */
  end: Date;
};

export type WeekendQueryBounds = {
  /** Friday 00:00:00.000 of weekend 0. */
  start: Date;
  /** Monday 00:00:00.000 after the last Sunday in the horizon. Exclusive. */
  endExclusive: Date;
};

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

function civilIso(date: CivilDate): string {
  return `${date.year}-${pad(date.month)}-${pad(date.day)}`;
}

function parseIsoDate(iso: string): CivilDate {
  const [year, month, day] = iso.split("-").map(Number);
  return { year, month, day };
}

export function addCivilDays(date: CivilDate, days: number): CivilDate {
  const utc = new Date(Date.UTC(date.year, date.month - 1, date.day + days));
  return { year: utc.getUTCFullYear(), month: utc.getUTCMonth() + 1, day: utc.getUTCDate() };
}

function warsawCivil(now: Date): CivilDate & { weekday: number } {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: WARSAW,
    weekday: "short",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const read = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  const weekday = WEEKDAY_INDEX[read("weekday")] ?? 0;
  return { year: Number(read("year")), month: Number(read("month")), day: Number(read("day")), weekday };
}

/** Days from this Warsaw calendar day to the Friday of the weekend the rule names. */
function daysUntilNamedFriday(weekday: number): number {
  if (weekday === 5) return 0;
  if (weekday === 6) return -1;
  if (weekday === 0) return -2;
  return 5 - weekday;
}

function windowFromFriday(friday: CivilDate, index: number): WeekendWindow {
  const sunday = addCivilDays(friday, 2);
  const endBase = warsawLocalToUtc(sunday.year, sunday.month, sunday.day, 23, 59, 59);
  return {
    index,
    friday: civilIso(friday),
    sunday: civilIso(sunday),
    start: warsawLocalToUtc(friday.year, friday.month, friday.day, 0, 0, 0),
    end: new Date(endBase.getTime() + WEEKEND_END_MS),
  };
}

/** The weekend a visitor means by "ten weekend" at `now`, plus `index` weeks. */
export function warsawWeekendWindow(now: Date, index = 0): WeekendWindow {
  const civil = warsawCivil(now);
  const friday = addCivilDays(civil, daysUntilNamedFriday(civil.weekday) + index * 7);
  return windowFromFriday(friday, index);
}

export function warsawWeekendHorizon(now: Date, horizon = WEEKEND_HORIZON): WeekendWindow[] {
  const count = Number.isFinite(horizon) ? Math.max(0, Math.floor(horizon)) : WEEKEND_HORIZON;
  return Array.from({ length: count }, (_, index) => warsawWeekendWindow(now, index));
}

/** Inclusive start, inclusive Sunday 23:59:59.995. Invalid timestamps are outside. */
export function eventFallsInWeekend(startsAt: string, window: WeekendWindow): boolean {
  const time = Date.parse(startsAt);
  if (Number.isNaN(time)) return false;
  return time >= window.start.getTime() && time <= window.end.getTime();
}

export function weekendQueryBounds(now: Date, horizon = WEEKEND_HORIZON): WeekendQueryBounds {
  const windows = warsawWeekendHorizon(now, horizon);
  const first = windows[0] ?? warsawWeekendWindow(now, 0);
  const last = windows[windows.length - 1] ?? first;
  const monday = addCivilDays(parseIsoDate(last.sunday), 1);
  return {
    start: first.start,
    endExclusive: warsawLocalToUtc(monday.year, monday.month, monday.day, 0, 0, 0),
  };
}

function byStart<T extends { starts_at: string; id?: number }>(events: readonly T[]): T[] {
  return [...events].sort((left, right) => {
    const delta = Date.parse(left.starts_at) - Date.parse(right.starts_at);
    if (Number.isFinite(delta) && delta !== 0) return delta;
    return (left.id ?? 0) - (right.id ?? 0);
  });
}

/**
 * First horizon weekend that contains at least one show.
 * `kind: "this"` is weekend 0. `kind: "later"` skipped an empty one.
 * `null` means all eight weekends are empty.
 */
export function selectWeekend<T extends { starts_at: string; id?: number }>(
  now: Date,
  events: readonly T[],
  horizon = WEEKEND_HORIZON,
): { kind: "this" | "later"; window: WeekendWindow; events: T[] } | null {
  for (const window of warsawWeekendHorizon(now, horizon)) {
    const matched = events.filter((event) => eventFallsInWeekend(event.starts_at, window));
    if (matched.length === 0) continue;
    return { kind: window.index === 0 ? "this" : "later", window, events: byStart(matched) };
  }
  return null;
}

const MONTHS_GENITIVE = [
  "stycznia",
  "lutego",
  "marca",
  "kwietnia",
  "maja",
  "czerwca",
  "lipca",
  "sierpnia",
  "wrze\u015bnia",
  "pa\u017adziernika",
  "listopada",
  "grudnia",
] as const;

/** `4–6 grudnia`, or with the year when the caller asks. A year change keeps both years. */
export function formatWeekendRange(window: WeekendWindow, withYear = false): string {
  const friday = parseIsoDate(window.friday);
  const sunday = parseIsoDate(window.sunday);
  const fridayMonth = MONTHS_GENITIVE[friday.month - 1] ?? "";
  const sundayMonth = MONTHS_GENITIVE[sunday.month - 1] ?? "";
  const dash = "\u2013";
  if (friday.year !== sunday.year) {
    return `${friday.day} ${fridayMonth} ${friday.year}${dash}${sunday.day} ${sundayMonth} ${sunday.year}`;
  }
  const body =
    friday.month === sunday.month
      ? `${friday.day}${dash}${sunday.day} ${sundayMonth}`
      : `${friday.day} ${fridayMonth}${dash}${sunday.day} ${sundayMonth}`;
  return withYear ? `${body} ${friday.year}` : body;
}

/** December showing January, or a Friday/Sunday that are not both in the visitor's year. */
export function weekendRangeNeedsYear(now: Date, window: WeekendWindow): boolean {
  const nowYear = Number(warsawToday(now).slice(0, 4));
  const fridayYear = Number(window.friday.slice(0, 4));
  const sundayYear = Number(window.sunday.slice(0, 4));
  return fridayYear !== nowYear || sundayYear !== nowYear || fridayYear !== sundayYear;
}

export type WeekendSitemapCity = {
  slug: string;
  ok: boolean;
  events: readonly { starts_at: string; id?: number }[];
};

export type WeekendSitemapPage = {
  slug: string;
  lastModified?: string;
};

function latestStart(events: readonly { starts_at: string }[]): string | undefined {
  let max = Number.NEGATIVE_INFINITY;
  for (const event of events) {
    const time = Date.parse(event.starts_at);
    if (Number.isNaN(time) || time <= max) continue;
    max = time;
  }
  if (!Number.isFinite(max)) return undefined;
  return new Date(max).toISOString();
}

/**
 * Slugs whose weekend page is indexable.
 * A failed read stays in the list (the page fails open). An empty horizon does not.
 * `lastModified` is the latest `starts_at` on the weekend actually shown.
 */
export function weekendSitemapPages(now: Date, cities: readonly WeekendSitemapCity[]): WeekendSitemapPage[] {
  const seen = new Set<string>();
  const out: WeekendSitemapPage[] = [];
  for (const city of cities) {
    const slug = city.slug.trim().toLowerCase();
    const landing = cityLandingBySlug(slug);
    if (!landing || seen.has(landing.slug)) continue;
    seen.add(landing.slug);
    if (!city.ok) {
      out.push({ slug: landing.slug });
      continue;
    }
    const selected = selectWeekend(now, city.events);
    if (!selected) continue;
    const lastModified = latestStart(selected.events);
    out.push(lastModified ? { slug: landing.slug, lastModified } : { slug: landing.slug });
  }
  out.sort((left, right) => left.slug.localeCompare(right.slug));
  return out;
}
