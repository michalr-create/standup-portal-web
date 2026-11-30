import { LISTED_EVENT_STATUSES, formatEventCardDate, occurrenceKey } from "./events.ts";

/** Rows shown under one name on the profile and on an event page. */
export const UPCOMING_DATES_PER_PERSON = 3;
/** Event page lists at most two billed people. The rest stay behind „Więcej terminów”. */
export const UPCOMING_DATES_MAX_PEOPLE = 2;
/** Profile keeps the Trasy button alone until there are two future shows. */
export const PROFILE_UPCOMING_MIN = 2;
/**
 * Soonest rows read per person. Wider than the three we print so a run of
 * shared bills can still leave unique dates for the second name.
 */
export const UPCOMING_DATES_FETCH_LIMIT = 12;

const SHOWABLE_STATUS = new Set<string>(LISTED_EVENT_STATUSES);

export type UpcomingDatePerson = {
  name: string;
  slug: string;
};

export type UpcomingDate = {
  id: number;
  startsAt: string;
  city: string;
  venue: string;
  status: string;
  /** Same night across two stored rows (ticket URL + start, or place + start). */
  occurrenceKey?: string;
};

export type UpcomingDateGroup = {
  person: UpcomingDatePerson;
  dates: UpcomingDate[];
};

export function isUpcomingDateStatus(status: string): boolean {
  return SHOWABLE_STATUS.has(status);
}

function startsAtMs(iso: string): number | null {
  const ms = new Date(iso).getTime();
  return Number.isNaN(ms) ? null : ms;
}

function compareUpcomingDates(a: UpcomingDate, b: UpcomingDate): number {
  const at = startsAtMs(a.startsAt) ?? Number.POSITIVE_INFINITY;
  const bt = startsAtMs(b.startsAt) ?? Number.POSITIVE_INFINITY;
  if (at !== bt) return at - bt;
  return a.id - b.id;
}

function seenKeys(date: { id: number; occurrenceKey?: string }): string[] {
  const keys = [`id:${date.id}`];
  const occurrence = date.occurrenceKey?.trim();
  if (occurrence) keys.push(`occ:${occurrence}`);
  return keys;
}

function excludeSeen(options?: { excludeId?: number; excludeOccurrenceKey?: string }): Set<string> {
  const seen = new Set<string>();
  if (options?.excludeId != null) seen.add(`id:${options.excludeId}`);
  if (options?.excludeOccurrenceKey?.trim()) seen.add(`occ:${options.excludeOccurrenceKey.trim()}`);
  return seen;
}

function takeDates(dates: readonly UpcomingDate[], seen: Set<string>, limit: number): UpcomingDate[] {
  const out: UpcomingDate[] = [];
  if (!Number.isFinite(limit) || limit <= 0) return out;
  const sorted = [...dates].sort(compareUpcomingDates);
  for (const date of sorted) {
    if (!Number.isInteger(date.id) || date.id <= 0) continue;
    if (startsAtMs(date.startsAt) == null) continue;
    if (!isUpcomingDateStatus(date.status)) continue;
    if (seenKeys(date).some((key) => seen.has(key))) continue;
    for (const key of seenKeys(date)) seen.add(key);
    out.push(date);
    if (out.length >= limit) break;
  }
  return out;
}

function datesForSlug(
  datesBySlug: Readonly<Record<string, readonly UpcomingDate[]>>,
  slug: string,
): readonly UpcomingDate[] {
  return datesBySlug[slug] ?? [];
}

/**
 * Profile list. Hidden below two future shows — the Trasy button is enough.
 * `count` is the merged total (the number on that button), not the length of
 * the short window passed in `dates`. Cancelled rows are dropped.
 */
export function profileUpcomingDates(dates: readonly UpcomingDate[], count: number): UpcomingDate[] {
  if (!Number.isFinite(count) || count < PROFILE_UPCOMING_MIN) return [];
  return takeDates(dates, new Set(), UPCOMING_DATES_PER_PERSON);
}

/**
 * „Kolejne terminy” on an event page. Skips the show being viewed, cancelled
 * rows, and a night already printed for an earlier name. At most two people,
 * three rows each. A billed person with nothing left does not use up a slot.
 */
export function selectUpcomingDateGroups(
  people: readonly UpcomingDatePerson[],
  datesBySlug: Readonly<Record<string, readonly UpcomingDate[]>>,
  options?: {
    excludeId?: number;
    excludeOccurrenceKey?: string;
    maxPeople?: number;
    maxPerPerson?: number;
  },
): UpcomingDateGroup[] {
  const maxPeople = options?.maxPeople ?? UPCOMING_DATES_MAX_PEOPLE;
  const maxPerPerson = options?.maxPerPerson ?? UPCOMING_DATES_PER_PERSON;
  const seen = excludeSeen(options);
  const groups: UpcomingDateGroup[] = [];
  const used = new Set<string>();
  for (const person of people) {
    if (groups.length >= maxPeople) break;
    const name = person.name.trim();
    const slug = person.slug.trim();
    if (!name || !slug || used.has(slug)) continue;
    used.add(slug);
    const dates = takeDates(datesForSlug(datesBySlug, slug), seen, maxPerPerson);
    if (dates.length === 0) continue;
    groups.push({ person: { name, slug }, dates });
  }
  return groups;
}

/** Soonest remaining show across the whole bill, not only the two printed lists. */
export function nearestUpcomingDate(
  people: readonly UpcomingDatePerson[],
  datesBySlug: Readonly<Record<string, readonly UpcomingDate[]>>,
  options?: { excludeId?: number; excludeOccurrenceKey?: string },
): UpcomingDate | null {
  const seen = excludeSeen(options);
  let best: UpcomingDate | null = null;
  const used = new Set<string>();
  for (const person of people) {
    const slug = person.slug.trim();
    if (!slug || used.has(slug)) continue;
    used.add(slug);
    for (const date of takeDates(datesForSlug(datesBySlug, slug), seen, Number.MAX_SAFE_INTEGER)) {
      if (!best || compareUpcomingDates(date, best) < 0) best = date;
    }
  }
  return best;
}

export function nearestTermText(date: Pick<UpcomingDate, "startsAt" | "city">): string {
  const when = formatEventCardDate(date.startsAt);
  const city = date.city.trim();
  if (when && city) return `Najbliższy termin: ${when} \u00b7 ${city}`;
  if (when) return `Najbliższy termin: ${when}`;
  if (city) return `Najbliższy termin: ${city}`;
  return "Najbliższy termin";
}

export function upcomingDateFromTourEvent(event: {
  id: number;
  starts_at: string;
  city: string;
  venue: string;
  status: string;
  ticket_url: string;
  source_ticket_url?: string;
}): UpcomingDate {
  return {
    id: event.id,
    startsAt: event.starts_at,
    city: event.city.trim(),
    venue: event.venue.trim(),
    status: event.status,
    occurrenceKey: occurrenceKey({
      ticket_url: event.ticket_url,
      source_ticket_url: event.source_ticket_url,
      starts_at: event.starts_at,
      city: event.city,
      venue: event.venue,
    }),
  };
}
