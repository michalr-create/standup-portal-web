import { absoluteImageUrl, collectImageUrls, htmlMetaContent, type ParsedShow } from "./kupbilecik.ts";
import { iterLdNodes, isEventNode, locationParts, offerPriceStatus, parseDatetime, performerNames, warsawParts } from "./parsing.ts";
import type { PeopleMatcher } from "./people-match.ts";
import { posterForStorage } from "./posters.ts";

export const EBILET_CATEGORY_URL = "https://www.ebilet.pl/widowiska/stand-up";

export function artistUrls(html: string): string[] {
  const found: string[] = [];
  const seen = new Set<string>();
  for (const match of (html || "").matchAll(/href=["']([^"']+)["']/gi)) {
    const href = match[1] ?? "";
    if (!href.includes("/widowiska/stand-up/") || href.includes("/miasto/")) continue;
    const path = href.split("?")[0]?.replace(/\/+$/, "") ?? "";
    const slug = path.split("/").pop() ?? "";
    if (!slug || slug === "stand-up") continue;
    const absolute = path.startsWith("http") ? path : `https://www.ebilet.pl${path}`;
    if (seen.has(absolute)) continue;
    seen.add(absolute);
    found.push(absolute);
  }
  return found;
}

function slugOf(url: string): string {
  return url.split("?")[0]?.replace(/\/+$/, "").split("/").pop() ?? "";
}

/** Per-date JSON-LD `image` first, then the artist page og:image (same poster for the programme). */
export function ebiletPosterUrl(html: string, pageUrl: string, node: Record<string, unknown>): string | null {
  const candidates = [...collectImageUrls(node.image), htmlMetaContent(html, "og:image")];
  for (const raw of candidates) {
    const stored = posterForStorage(absoluteImageUrl(raw, pageUrl));
    if (stored) return stored;
  }
  return null;
}

export function parseArtistPage(html: string, pageUrl: string, matcher: PeopleMatcher): ParsedShow[] {
  const slug = slugOf(pageUrl);
  const shows: ParsedShow[] = [];
  const seen = new Set<string>();
  for (const node of iterLdNodes(html).filter(isEventNode)) {
    const startsAt = parseDatetime(typeof node.startDate === "string" ? node.startDate : null);
    if (!startsAt) continue;
    const parts = warsawParts(startsAt);
    const portalId = `${slug}:${parts.date}:${parts.compact}`;
    if (seen.has(portalId)) continue;
    seen.add(portalId);
    const place = locationParts(node);
    const offer = offerPriceStatus(node, html);
    const title = String(node.name || "").trim();
    const names = performerNames(node);
    const matched = matcher.match([title, names.join(" "), slug.replaceAll("-", " ")].filter(Boolean).join(" "));
    shows.push({
      provider: "ebilet",
      portalId,
      title,
      startsAt,
      city: place.city,
      venue: place.venue,
      venueAddress: place.venueAddress,
      priceFrom: offer.priceFrom,
      currency: offer.currency,
      status: offer.status,
      ticketUrl: String(node.url || pageUrl).split("?")[0] ?? pageUrl,
      personIds: matched.personIds,
      reason: matched.reason,
      namesBlob: title,
      imageUrl: ebiletPosterUrl(html, pageUrl, node),
    });
  }
  return shows;
}
