import { formatEventDate } from "./events.ts";
import {
  cyklLabel,
  listedOpenMicDates,
  type OpenMicCycle,
  type OpenMicDate,
} from "./open-mics.ts";
import { clipDescription } from "./seo.ts";

/**
 * Meta description for /open-mic and /open-mic/{miasto}.
 * Facts come from the same catalog view as the page (cycle count under the H1,
 * first approved row of "Najbliższe terminy"). The visible lead stays as written.
 * Venue text is the short `venue` field: no street, no parenthetical note,
 * and no invented locative. A to_verify cycle is not a confirmed evening.
 */

const META_TARGET = 155;
const ORGANIZER = "Bilety i zapisy u organizatora.";

export type OpenMicCopyCity = {
  name: string;
};

function clean(value: string | null | undefined): string {
  return (value ?? "").replace(/\s+/g, " ").trim();
}

/** Drop notes such as "(107 Ogarna)" or "(22.11: Klub OCZKI)". */
function shortVenue(value: string | null | undefined): string {
  return clean((value ?? "").replace(/\s*\([^)]*\)/g, " "));
}

/**
 * Names written only inside a cycle note, e.g. "City24 (22.11: Klub OCZKI)" → "Klub OCZKI".
 * A date that uses just that name is a temporary room, not a second standing venue.
 */
function parentheticalNames(value: string | null | undefined): string[] {
  const names: string[] = [];
  for (const match of (value ?? "").matchAll(/\(([^)]*)\)/g)) {
    const inner = clean(match[1] ?? "");
    if (!inner) continue;
    const named = inner.includes(":") ? clean(inner.slice(inner.lastIndexOf(":") + 1)) : inner;
    if (named) names.push(fold(named));
  }
  return names;
}

function fold(value: string): string {
  return clean(value).toLocaleLowerCase("pl");
}

function hasConjunctionI(name: string): boolean {
  return /(?:^|\s)i(?:\s|$)/iu.test(name);
}

function joinTwo(left: string, right: string): string {
  return `${left} ${hasConjunctionI(right) ? "oraz" : "i"} ${right}`;
}

type ApprovedSlot = {
  date: OpenMicDate;
  cycle: OpenMicCycle;
};

function approvedSlots(
  cycles: readonly OpenMicCycle[],
  dates: readonly OpenMicDate[],
  now: Date,
): ApprovedSlot[] {
  const active = new Map(
    cycles.filter((cycle) => cycle.status === "active").map((cycle) => [cycle.id, cycle]),
  );
  return listedOpenMicDates([...active.values()], dates, now).flatMap((date) => {
    const cycle = date.open_mic_id == null ? undefined : active.get(date.open_mic_id);
    return cycle ? [{ date, cycle }] : [];
  });
}

function venueOf(slot: ApprovedSlot): string {
  return shortVenue(slot.date.venue) || shortVenue(slot.cycle.venue);
}

function cityOf(slot: ApprovedSlot): string {
  return clean(slot.date.city) || clean(slot.cycle.city);
}

function isTemporaryRoom(slot: ApprovedSlot): boolean {
  const dateVenue = fold(shortVenue(slot.date.venue));
  if (!dateVenue) return false;
  return parentheticalNames(slot.cycle.venue).includes(dateVenue);
}

function laterVenues(slots: readonly ApprovedSlot[]): string[] {
  const nearest = slots[0] ? venueOf(slots[0]) : "";
  const seen = new Set<string>();
  if (nearest) seen.add(fold(nearest));
  const out: string[] = [];
  for (const slot of slots.slice(1)) {
    if (isTemporaryRoom(slot)) continue;
    const venue = venueOf(slot);
    if (!venue) continue;
    const key = fold(venue);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(venue);
  }
  return out;
}

function activeVenues(cycles: readonly OpenMicCycle[], used: ReadonlySet<string>): string[] {
  const seen = new Set(used);
  const out: string[] = [];
  for (const cycle of cycles) {
    if (cycle.status !== "active") continue;
    const venue = shortVenue(cycle.venue);
    if (!venue) continue;
    const key = fold(venue);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(venue);
  }
  return out;
}

function alsoSentence(names: readonly string[], more: boolean): string {
  const first = names[0] ?? "";
  const second = names[1];
  if (!second) return more ? `Są też ${first} i inne.` : `Są też ${first}.`;
  if (more) {
    if (hasConjunctionI(second)) return `Są też ${first} oraz ${second} i inne.`;
    return `Są też ${first}, ${second} i inne.`;
  }
  if (hasConjunctionI(second)) return `Są też ${first} oraz ${second}.`;
  return `Są też ${first} i ${second}.`;
}

function alsoTails(venues: readonly string[]): string[] {
  const first = venues[0];
  if (!first) return [];
  const second = venues[1];
  const tails: string[] = [];
  if (second && !(venues.length > 2 && hasConjunctionI(second))) {
    tails.push(alsoSentence([first, second], venues.length > 2));
  }
  tails.push(alsoSentence([first], venues.length > 1));
  return tails;
}

function serviceTails(venues: readonly string[]): string[] {
  const first = venues[0];
  if (!first) return [];
  const second = venues[1];
  const tails: string[] = [];
  if (second) {
    const joined = joinTwo(first, second);
    tails.push(
      venues.length > 2
        ? `W serwisie są też cykle m.in. w ${joined}.`
        : `W serwisie są też cykle w ${joined}.`,
    );
  }
  tails.push(`W serwisie jest też cykl w ${first}.`);
  return tails;
}

function eveningTails(venues: readonly string[]): string[] {
  const first = venues[0];
  if (!first) return [];
  const second = venues[1];
  const tails: string[] = [];
  if (second) tails.push(`W serwisie są wieczory m.in. w ${joinTwo(first, second)}.`);
  tails.push(`W serwisie są wieczory m.in. w ${first}.`);
  return tails;
}

function fit(core: string, tails: readonly string[]): string {
  for (const tail of tails) {
    const text = `${core} ${tail}`;
    if (text.length <= META_TARGET) return text;
  }
  return core;
}

function finish(text: string): string {
  return clipDescription(text, "");
}

function countPhrase(count: number): string {
  return `${count} ${cyklLabel(count)}`;
}

function nearestCore(head: string, date: string, venue: string): string {
  const dated = `${head} Najbliższy: ${date}.`;
  if (!venue) return dated;
  const withVenue = `${head} Najbliższy: ${date}, ${venue}.`;
  return withVenue.length <= 160 ? withVenue : dated;
}

/** Closed city description, usually ≤155 characters. Empty catalog does not say "0 cykli". */
export function openMicCityDescription(
  city: OpenMicCopyCity,
  cycles: readonly OpenMicCycle[],
  dates: readonly OpenMicDate[],
  now: Date,
): string {
  if (cycles.length <= 0) {
    return finish(`Open mic ${city.name}: sceny, zapisy i najbliższe terminy.`);
  }
  const head = `Open mic ${city.name}: ${countPhrase(cycles.length)}, zapisy.`;
  const slots = approvedSlots(cycles, dates, now);
  const nearest = slots[0];
  if (!nearest) return finish(fit(head, eveningTails(activeVenues(cycles, new Set()))));

  const date = formatEventDate(nearest.date.starts_at);
  const venue = venueOf(nearest);
  const core = nearestCore(head, date, venue);
  const extras = laterVenues(slots);
  if (extras.length > 0) return finish(fit(core, alsoTails(extras)));

  const used = new Set<string>();
  if (venue) used.add(fold(venue));
  const others = activeVenues(cycles, used);
  if (others.length > 0) return finish(fit(core, serviceTails(others)));
  return finish(fit(core, [ORGANIZER]));
}

/** National list. The nearest evening is the first approved date in the unfiltered view. */
export function openMicListDescription(
  cycles: readonly OpenMicCycle[],
  dates: readonly OpenMicDate[],
  now: Date,
): string {
  const head =
    cycles.length > 0
      ? `Open mic w Polsce: ${countPhrase(cycles.length)}, terminy i zapisy.`
      : "Open mic w Polsce: terminy i zapisy.";
  const closing = "Listę zawężysz po mieście.";
  const nearest = approvedSlots(cycles, dates, now)[0];
  if (!nearest) return finish(`${head} ${closing}`);

  const date = formatEventDate(nearest.date.starts_at);
  const venue = venueOf(nearest);
  const city = cityOf(nearest);
  const place = [city, venue].filter(Boolean).join(", ");
  const candidates = [
    place ? `${head} Najbliższy: ${date}, ${place}. ${closing}` : "",
    city ? `${head} Najbliższy: ${date}, ${city}. ${closing}` : "",
    venue ? `${head} Najbliższy: ${date}, ${venue}. ${closing}` : "",
    `${head} Najbliższy: ${date}. ${closing}`,
    `${head} ${closing}`,
  ].filter((text) => text.length > 0);

  let underHard: string | null = null;
  for (const text of candidates) {
    if (text.length <= META_TARGET) return finish(text);
    if (text.length <= 160 && underHard == null) underHard = text;
  }
  return finish(underHard ?? candidates[0] ?? `${head} ${closing}`);
}

/** Used only when the catalog cannot be read. No invented count, date, or venue. */
export function openMicCityFallbackDescription(city: OpenMicCopyCity): string {
  return `Open mic ${city.name}: sceny, zapisy i najbliższe terminy.`;
}
