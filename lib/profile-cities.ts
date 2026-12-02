import { cityLandingByName } from "./city-landings.ts";
import { isUpcomingDateStatus, type UpcomingDate } from "./upcoming-dates.ts";

export type ProfileCityLink = {
  name: string;
  href: string;
};

function startsAtMs(iso: string): number | null {
  const ms = new Date(iso).getTime();
  return Number.isNaN(ms) ? null : ms;
}

/**
 * Landing cities for „Gra w miastach”, soonest show first.
 * A city without `/trasy/{miasto}` is omitted. The list is not truncated.
 */
export function profileCityLinks(dates: readonly UpcomingDate[]): ProfileCityLink[] {
  const sorted = [...dates].sort((a, b) => {
    const at = startsAtMs(a.startsAt) ?? Number.POSITIVE_INFINITY;
    const bt = startsAtMs(b.startsAt) ?? Number.POSITIVE_INFINITY;
    if (at !== bt) return at - bt;
    return a.id - b.id;
  });
  const seen = new Set<string>();
  const links: ProfileCityLink[] = [];
  for (const date of sorted) {
    if (!isUpcomingDateStatus(date.status)) continue;
    if (startsAtMs(date.startsAt) == null) continue;
    const landing = cityLandingByName(date.city);
    if (!landing || seen.has(landing.slug)) continue;
    seen.add(landing.slug);
    links.push({ name: landing.name, href: `/trasy/${landing.slug}` });
  }
  return links;
}
