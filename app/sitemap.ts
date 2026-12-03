import type { MetadataRoute } from "next";
import { getAllPeople, getAllSpecialSlugs, getSitemapEventIds, getSitemapShows } from "@/lib/data";
import { getOpenMicCatalog } from "@/lib/open-mic-data";
import { openMicCitySitemapOmissions } from "@/lib/open-mic-cities";
import { buildSitemap, specialLastModified } from "@/lib/seo";
import { listIndexableWeekendPages } from "@/lib/weekend-index";

export const revalidate = 3600;

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const now = new Date();
  const [people, shows, specials, eventIds, catalog, weekendPages] = await Promise.all([
    getAllPeople(),
    getSitemapShows(),
    getAllSpecialSlugs(),
    getSitemapEventIds(),
    getOpenMicCatalog(now),
    listIndexableWeekendPages(now),
  ]);
  const entries = buildSitemap(
    people.map((person) => person.slug),
    shows.map((show) => show.slug),
    specials.map((special) => ({
      slug: special.slug,
      lastModified: specialLastModified(special.published_at, special.approved_at) ?? null,
    })),
    eventIds,
    weekendPages,
  );
  const omitted = new Set(openMicCitySitemapOmissions(catalog, now));
  if (omitted.size === 0) return entries;
  return entries.filter((entry) => !omitted.has(new URL(entry.url).pathname));
}
