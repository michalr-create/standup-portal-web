/**
 * Public HTML and catalog data.
 * Two minutes was rewriting the same pages all day (ISR writes) and
 * capping longer pages, because a layout revalidate is the floor for
 * every route under it. An hour matches a hand-moderated catalog.
 * Tours and open mics move during the day, so they use the shorter window.
 */
export const PUBLIC_REVALIDATE_SECONDS = 3600;
export const SCHEDULE_REVALIDATE_SECONDS = 1800;
/** The sitemap scans people, shows, specials and every upcoming date. */
export const SITEMAP_REVALIDATE_SECONDS = 21600;
/** Repeated identical searches. The page stays dynamic and noindex. */
export const SEARCH_REVALIDATE_SECONDS = 300;

/** Dropped by on-demand revalidate and admin writes that change public rows. */
export const CATALOG_CACHE_TAG = "catalog";
