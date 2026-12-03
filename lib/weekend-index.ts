import { CITY_LANDINGS } from "./city-landings.ts";
import { getCityWeekendEvents } from "./data.ts";
import { weekendQueryBounds, weekendSitemapPages, type WeekendSitemapPage } from "./weekend.ts";

/** Indexable /trasy/{slug}/weekend rows for the sitemap. Empty horizons stay out. */
export async function listIndexableWeekendPages(now = new Date()): Promise<WeekendSitemapPage[]> {
  const bounds = weekendQueryBounds(now);
  const startIso = bounds.start.toISOString();
  const endIso = bounds.endExclusive.toISOString();
  const cities = await Promise.all(
    CITY_LANDINGS.map(async (city) => {
      const listing = await getCityWeekendEvents(city.name, startIso, endIso);
      return { slug: city.slug, ok: listing.ok, events: listing.events };
    }),
  );
  return weekendSitemapPages(now, cities);
}
