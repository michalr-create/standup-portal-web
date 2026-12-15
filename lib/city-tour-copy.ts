import { PUBLIC_LISTING_PAGE_SIZE } from "./category-browse.ts";
import { eventSchemaName, joinPerformerNames } from "./event-seo.ts";
import { formatEventDate } from "./events.ts";
import { clipDescription } from "./seo.ts";

/**
 * Meta description for /trasy/{miasto}.
 * Facts come from the unfiltered upcoming calendar (page 1), not from URL filters.
 * The visible lead stays the approved paragraphs. This text is only for meta tags.
 *
 * The show count is local on purpose. `listingCountLabel` still treats 21/31/41
 * like 1, and the visible counters on the page must keep that. This snippet uses
 * 1 występ, 2–4/22–24 występy, and 21/25/11 występów.
 */

const DESCRIPTION_MAX = 160;
const WARSAW_TZ = "Europe/Warsaw";

export type CityCopyPerson = {
  name: string;
  slug?: string | null;
};

export type CityCopyEvent = {
  id: number;
  title?: string | null;
  starts_at: string;
  city?: string | null;
  people?: readonly CityCopyPerson[] | null;
};

export type CityCopyLanding = {
  name: string;
  /** Full prepositional phrase ("w Warszawie", "we Wroc\u0142awiu"). Do not prepend another "w". */
  inCity: string;
};

type BilledName = {
  key: string;
  name: string;
};

function clean(value: string | null | undefined): string {
  return (value ?? "").trim().replace(/\s+/g, " ");
}

function foldName(value: string): string {
  return clean(value).toLocaleLowerCase("pl");
}

/** 1 występ, 2–4 and 22–24 występy, otherwise występów (including 21, 31, 11). */
function showNoun(count: number): string {
  const abs = Math.abs(Math.trunc(Number.isFinite(count) ? count : 0));
  if (abs === 1) return "wyst\u0119p";
  const mod10 = abs % 10;
  const mod100 = abs % 100;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return "wyst\u0119py";
  return "wyst\u0119p\u00f3w";
}

function showCount(total: number): string {
  return `${total} ${showNoun(total)}`;
}

/** Calendar year of an event instant in Europe/Warsaw. Not the server's local year. */
function warsawYear(iso: string): number | null {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  const year = Number(new Intl.DateTimeFormat("en-US", { timeZone: WARSAW_TZ, year: "numeric" }).format(date));
  return Number.isInteger(year) ? year : null;
}

function billedNames(event: CityCopyEvent): BilledName[] {
  const out: BilledName[] = [];
  const seen = new Set<string>();
  for (const person of event.people ?? []) {
    const name = clean(person.name);
    if (!name) continue;
    const slug = person.slug?.trim().toLowerCase() ?? "";
    const key = slug ? `slug:${slug}` : `name:${foldName(name)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ key, name });
  }
  return out;
}

function isTourTitle(name: string): boolean {
  return /\sx\s/i.test(name) || /\btour\b/i.test(name) || name.includes("//");
}

/** Person-shaped title when the bill is empty. A tour headline stays out of the snippet. */
function titleFallback(event: CityCopyEvent): string | null {
  const raw = clean(event.title).replace(/\s+stand-up$/i, "").trim();
  if (!raw) return null;
  const named = eventSchemaName(raw, clean(event.city));
  if (!named || isTourTitle(named)) return null;
  return named;
}

function byDate(events: readonly CityCopyEvent[]): CityCopyEvent[] {
  return [...events].sort((left, right) => {
    const delta = new Date(left.starts_at).getTime() - new Date(right.starts_at).getTime();
    if (Number.isFinite(delta) && delta !== 0) return delta;
    return left.id - right.id;
  });
}

function emptyCalendar(city: CityCopyLanding): string {
  return clipDescription(
    `Na razie brak og\u0142oszonych wyst\u0119p\u00f3w stand-up ${city.inCity}. Kalendarz uzupe\u0142niamy na bie\u017c\u0105co \u2014 warto wr\u00f3ci\u0107 po nowe terminy i bilety.`,
    "",
  );
}

function coreSentence(cityPhrase: string, count: string, date: string, label: string): string {
  const first = `Stand-up ${cityPhrase}: ${count}, bilety.`;
  const second = label ? `Najbli\u017cszy: ${date}, ${label}.` : `Najbli\u017cszy: ${date}.`;
  return `${first} ${second}`;
}

function alsoSentence(names: readonly string[]): string {
  if (names.length <= 1) return `Graj\u0105 te\u017c ${names[0] ?? ""} i inni.`;
  return `Graj\u0105 te\u017c ${names[0]}, ${names[1]} i inni.`;
}

function nearestLabelOptions(names: readonly string[], fallback: string | null): string[] {
  const options: string[] = [];
  if (names.length > 0) {
    options.push(joinPerformerNames(names));
    if (names.length > 2) options.push(joinPerformerNames(names.slice(0, 2)));
    if (names.length > 1) options.push(names[0] ?? "");
  } else if (fallback) {
    options.push(fallback);
  }
  options.push("");
  return [...new Set(options)];
}

function pickCore(cityPhrase: string, count: string, date: string, labels: readonly string[]): string {
  for (const label of labels) {
    if (!label) continue;
    const text = coreSentence(cityPhrase, count, date, label);
    if (text.length <= DESCRIPTION_MAX) return text;
  }
  return coreSentence(cityPhrase, count, date, "");
}

function withAlsoPlaying(core: string, extras: readonly string[]): string {
  if (core.length > DESCRIPTION_MAX || extras.length === 0) return core;
  const attempts = extras.length >= 2 ? [extras.slice(0, 2), extras.slice(0, 1)] : [extras.slice(0, 1)];
  for (const names of attempts) {
    const text = `${core} ${alsoSentence(names)}`;
    if (text.length <= DESCRIPTION_MAX) return text;
  }
  return core;
}

/**
 * Swap in "bilety i terminy" only when the "bilety" sentences already fit with those words.
 * A name or "Graj\u0105 te\u017c \u2026" is shortened only to keep the "bilety" text within 160,
 * never to make room for "i terminy".
 */
function withTicketDates(description: string): string {
  const marker = ", bilety.";
  const at = description.indexOf(marker);
  if (at < 0) return description;
  const expanded = `${description.slice(0, at)}, bilety i terminy.${description.slice(at + marker.length)}`;
  return expanded.length <= DESCRIPTION_MAX ? expanded : description;
}

function upcomingEvents(events: readonly CityCopyEvent[]): CityCopyEvent[] {
  return byDate(events).filter((event) => formatEventDate(event.starts_at));
}

/**
 * Document title without the " \u2014 parska." suffix.
 * Years are the Europe/Warsaw calendar years of the upcoming events passed in,
 * the same list the description uses. Nothing here reads the current date:
 * one cached render must not flip the year by itself.
 * One distinct year is "2026". Two or more are "min\u2013max" with an en dash.
 * An empty list omits the year.
 */
export function cityTourDocumentTitle(city: CityCopyLanding, events: readonly CityCopyEvent[]): string {
  const base = `Stand-up ${city.inCity} \u2014 bilety i terminy`;
  const years = new Set<number>();
  for (const event of upcomingEvents(events)) {
    const year = warsawYear(event.starts_at);
    if (year != null) years.add(year);
  }
  const sorted = [...years].sort((left, right) => left - right);
  const first = sorted[0];
  const last = sorted[sorted.length - 1];
  if (first == null || last == null) return base;
  if (first === last) return `${base} ${first}`;
  return `${base} ${first}\u2013${last}`;
}

/**
 * Closed description of at most 160 characters.
 * Sentence one is the locative city, the count, and tickets.
 * Sentence two is the next date and bill.
 * "Graj\u0105 te\u017c \u2026" is added only while unique later names still fit.
 * An empty calendar keeps the locative sentence and does not add a year.
 */
export function cityTourDescription(
  city: CityCopyLanding,
  events: readonly CityCopyEvent[],
  total: number,
): string {
  const upcoming = upcomingEvents(events);
  const count = Number.isFinite(total) && total > 0 ? Math.floor(total) : upcoming.length;
  const nearest = upcoming[0];
  if (count <= 0 || !nearest) return emptyCalendar(city);

  const date = formatEventDate(nearest.starts_at);
  const people = billedNames(nearest);
  const names = people.map((person) => person.name);
  const fallback = names.length > 0 ? null : titleFallback(nearest);
  const core = pickCore(city.inCity, showCount(count), date, nearestLabelOptions(names, fallback));

  const usedKeys = new Set(people.map((person) => person.key));
  const usedNames = new Set(names.map((name) => foldName(name)));
  if (fallback) usedNames.add(foldName(fallback));
  const extras: string[] = [];
  for (const event of upcoming.slice(1)) {
    for (const person of billedNames(event)) {
      const folded = foldName(person.name);
      if (usedKeys.has(person.key) || usedNames.has(folded)) continue;
      usedKeys.add(person.key);
      usedNames.add(folded);
      extras.push(person.name);
      if (extras.length === 2) break;
    }
    if (extras.length === 2) break;
  }

  return withTicketDates(clipDescription(withAlsoPlaying(core, extras), "", DESCRIPTION_MAX));
}

/** Readable bill, or the SEO-27 title when the row has no people. */
export function cityEventListName(event: CityCopyEvent): string {
  const names = billedNames(event).map((person) => person.name);
  if (names.length > 0) return joinPerformerNames(names);
  const raw = clean(event.title).replace(/\s+stand-up$/i, "").trim();
  return eventSchemaName(raw, clean(event.city)) || "Wyst\u0119p";
}

/** Up to one page of shows, in the order the calendar already uses. */
export function cityTourListItems(events: readonly CityCopyEvent[]): { id: number; name: string }[] {
  const items: { id: number; name: string }[] = [];
  for (const event of events) {
    if (!Number.isInteger(event.id) || event.id <= 0) continue;
    const name = cityEventListName(event).trim();
    if (!name) continue;
    items.push({ id: event.id, name });
    if (items.length >= PUBLIC_LISTING_PAGE_SIZE) break;
  }
  return items;
}
