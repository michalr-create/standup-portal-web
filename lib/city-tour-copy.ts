import { PUBLIC_LISTING_PAGE_SIZE } from "./category-browse.ts";
import { eventSchemaName, joinPerformerNames } from "./event-seo.ts";
import { formatEventDate } from "./events.ts";
import { listingCountLabel, type CountWord } from "./listing-count.ts";
import { clipDescription } from "./seo.ts";

/**
 * Meta description for /trasy/{miasto}.
 * Facts come from the unfiltered upcoming calendar (page 1), not from URL filters.
 * The visible lead stays the approved paragraphs. This text is only for meta tags.
 */

const SHOW_WORD: CountWord = { one: "wyst\u0119p", few: "wyst\u0119py", many: "wyst\u0119p\u00f3w" };
const META_TARGET = 155;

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

function showCount(total: number): string {
  return listingCountLabel({
    catalogTotal: total,
    shown: total,
    inView: total,
    word: SHOW_WORD,
    filtered: false,
    server: true,
  });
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

function coreSentence(cityName: string, count: string, date: string, label: string): string {
  const first = `Stand-up ${cityName}: ${count}, bilety.`;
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

function pickCore(cityName: string, count: string, date: string, labels: readonly string[]): string {
  let underHard: string | null = null;
  for (const label of labels) {
    if (!label) continue;
    const text = coreSentence(cityName, count, date, label);
    if (text.length <= META_TARGET) return text;
    if (text.length <= 160 && underHard == null) underHard = text;
  }
  return underHard ?? coreSentence(cityName, count, date, "");
}

function withAlsoPlaying(core: string, extras: readonly string[]): string {
  if (core.length > META_TARGET || extras.length === 0) return core;
  const attempts = extras.length >= 2 ? [extras.slice(0, 2), extras.slice(0, 1)] : [extras.slice(0, 1)];
  for (const names of attempts) {
    const text = `${core} ${alsoSentence(names)}`;
    if (text.length <= META_TARGET) return text;
  }
  return core;
}

/**
 * Closed description, usually \u2264155 characters.
 * Sentence one is the count and "bilety"; sentence two is the next date and bill.
 * "Graj\u0105 te\u017c \u2026" is added only while unique later names still fit.
 */
export function cityTourDescription(
  city: CityCopyLanding,
  events: readonly CityCopyEvent[],
  total: number,
): string {
  const upcoming = byDate(events).filter((event) => formatEventDate(event.starts_at));
  const count = Number.isFinite(total) && total > 0 ? Math.floor(total) : upcoming.length;
  const nearest = upcoming[0];
  if (count <= 0 || !nearest) return emptyCalendar(city);

  const date = formatEventDate(nearest.starts_at);
  const people = billedNames(nearest);
  const names = people.map((person) => person.name);
  const fallback = names.length > 0 ? null : titleFallback(nearest);
  const core = pickCore(city.name, showCount(count), date, nearestLabelOptions(names, fallback));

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

  return clipDescription(withAlsoPlaying(core, extras), "");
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
