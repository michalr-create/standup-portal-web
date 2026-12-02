import { displayTitle } from "./display-title.ts";
import { specialPath } from "./seo.ts";

/** Same cap as „Kolejne terminy”: one line per person, two people. */
export const EVENT_SPECIAL_LINES = 2;

export type EventSpecialPerson = {
  name: string;
  slug: string;
};

export type EventSpecialItem = {
  id: number;
  slug: string;
  title: string;
  published_at: string | null;
  people: readonly { slug: string }[];
};

export type EventSpecialLine = {
  key: string;
  href: string;
  /** Program title as on the special page. Also the link `title`. */
  title: string;
  label: string;
};

function isNewer(candidate: EventSpecialItem, current: EventSpecialItem): boolean {
  const next = candidate.published_at ?? "";
  const prev = current.published_at ?? "";
  if (next !== prev) return next > prev;
  return candidate.id > current.id;
}

function newestForPerson(specials: readonly EventSpecialItem[], slug: string): EventSpecialItem | null {
  let best: EventSpecialItem | null = null;
  for (const item of specials) {
    if (!item.people.some((person) => person.slug === slug)) continue;
    if (!best || isNewer(item, best)) best = item;
  }
  return best;
}

/**
 * Newest public special for each billed person, in bill order.
 * One person: „Obejrzyj program: {tytuł}”. Several people on the poster:
 * „Obejrzyj program {Imię}: {tytuł}”, because the recording title may omit the name.
 */
export function eventSpecialLines(
  people: readonly EventSpecialPerson[],
  specials: readonly EventSpecialItem[],
  severalPeople: boolean,
): EventSpecialLine[] {
  const lines: EventSpecialLine[] = [];
  const seen = new Set<string>();
  for (const person of people) {
    if (lines.length >= EVENT_SPECIAL_LINES) break;
    const slug = person.slug.trim();
    const name = person.name.trim();
    if (!slug || !name || seen.has(slug)) continue;
    seen.add(slug);
    const special = newestForPerson(specials, slug);
    if (!special) continue;
    const href = specialPath(special.slug);
    const title = displayTitle(special.title).trim();
    if (!href || !title) continue;
    lines.push({
      key: slug,
      href,
      title,
      label: severalPeople ? `Obejrzyj program ${name}: ${title}` : `Obejrzyj program: ${title}`,
    });
  }
  return lines;
}
