/**
 * Clean public URLs stay static/ISR. A known listing query is rewritten to
 * an internal dynamic route so pagination and filters keep working.
 * Tracking params (utm, fbclid) are ignored and hit the cached page.
 */

const CATEGORY_PATHS = new Set(["/standup", "/wywiady", "/shorts", "/kulisy", "/roast", "/specjale"]);
const CATEGORY_KEYS = ["page", "osoba", "tag", "q"] as const;
const TRASY_KEYS = ["osoba", "miasto", "od", "do", "bilety", "portal", "page"] as const;
const RANKING_KEYS = ["ranking", "zakres", "rok"] as const;
const OPEN_MIC_KEYS = ["miasto", "dzien", "jezyk"] as const;

function hasAny(params: URLSearchParams, keys: readonly string[]): boolean {
  for (const key of keys) {
    if (params.has(key)) return true;
  }
  return false;
}

/** Pathname under /q, or null when this request should use the static page. */
export function listingRewritePathname(pathname: string, params: URLSearchParams): string | null {
  if (CATEGORY_PATHS.has(pathname) && hasAny(params, CATEGORY_KEYS)) return `/q${pathname}`;
  if (pathname === "/rankingi" && hasAny(params, RANKING_KEYS)) return "/q/rankingi";
  if (pathname === "/open-mic" && hasAny(params, OPEN_MIC_KEYS)) return "/q/open-mic";
  if (pathname === "/trasy" && hasAny(params, TRASY_KEYS)) return "/q/trasy";
  if (/^\/trasy\/[^/]+$/.test(pathname) && hasAny(params, TRASY_KEYS)) return `/q${pathname}`;
  if (/^\/format\/[^/]+$/.test(pathname) && params.has("page")) return `/q${pathname}`;
  return null;
}

/** Public path for a direct hit on the internal route. Null when it is not internal. */
export function publicPathFromQueryRoute(pathname: string): string | null {
  if (pathname === "/q") return "/";
  if (!pathname.startsWith("/q/")) return null;
  const rest = pathname.slice(2);
  return rest.startsWith("/") ? rest : `/${rest}`;
}
