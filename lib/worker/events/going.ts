import type { ParsedShow } from "./kupbilecik.ts";
import { parseDatetime, priceAmount, warsawParts } from "./parsing.ts";
import type { PeopleMatcher } from "./people-match.ts";

/** Public search-only credentials embedded in goingapp.pl. Not a Parska secret. */
export const ALGOLIA_APP_ID = "FAFFKUSLK0";
export const ALGOLIA_SEARCH_KEY = "2116b4baed0596249c1f98b9a20dfc6c";
export const ALGOLIA_INDEX = "search-main";
export const TAG_FILTERS = ["tags_slugs:stand-up", "tags_slugs:improwizacja"] as const;

export function goingCity(hit: Record<string, unknown>): string {
  const caption = String(hit.caption || "").trim();
  if (caption.includes(",")) return caption.split(",").pop()?.trim() ?? "";
  return "";
}

export function hitToShow(hit: Record<string, unknown>, matcher: PeopleMatcher): ParsedShow | null {
  const slug = String(hit.slug || "").trim();
  const startsAt = parseDatetime(typeof hit.start_date === "string" ? hit.start_date : null);
  if (!slug || !startsAt) return null;
  const parts = warsawParts(startsAt);
  const artists = Array.isArray(hit.artists_names) ? hit.artists_names.filter(Boolean).map(String) : [];
  const title = String(hit.name_pl || slug).trim();
  const blob = [title, artists.join(" "), slug.replaceAll("-", " ")].filter(Boolean).join(" ");
  const matched = matcher.match(blob);
  let status = "unknown";
  if (hit.sale_enabled === false) status = "sold_out";
  else if (hit.sale_enabled === true) status = "on_sale";
  const rundate = String(hit.rundate_slug || "").trim();
  const primaryUrl = `https://goingapp.pl/wydarzenie/${slug}`;
  const secondaryUrl = rundate ? `${primaryUrl}/${rundate}` : null;
  const numericId = hit.id ?? hit.external_id;
  return {
    provider: "going",
    portalId: `${slug}:${parts.date}:${parts.hhmm}`,
    title,
    startsAt,
    city: goingCity(hit),
    venue: String(hit.place_name || "").trim(),
    venueAddress: null,
    priceFrom: priceAmount(hit.price),
    currency: String(hit.currency || "PLN"),
    status,
    ticketUrl: secondaryUrl || primaryUrl,
    personIds: matched.personIds,
    reason: matched.reason,
    secondaryUrl,
    secondaryId: numericId == null ? null : String(numericId),
    namesBlob: blob.slice(0, 240),
  };
}
