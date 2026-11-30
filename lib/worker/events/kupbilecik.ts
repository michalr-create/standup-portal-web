import { isEventNode, iterLdNodes, locationParts, offerPriceStatus, parseDatetime, performerNames, pickPageEvent } from "./parsing.ts";
import type { PeopleMatcher } from "./people-match.ts";
import { isEventPosterUrl } from "./posters.ts";
import { norm } from "./text-norm.ts";

export const SEARCH_QUERIES = ["stand-up", "improwizacja", "impro"] as const;
export const CATEGORY_URLS = ["https://www.kupbilecik.pl/pl/standup", "https://www.kupbilecik.pl/pl/impro"] as const;
export const SEED_DB_IDS = [1129, 5667, 5329, 9358, 7353, 7118, 8380, 7270, 9622, 108] as const;

const EVENT_HREF_RE = /href="(\/pl\/event\/(\d+)\/[^"#?]+)/gi;
const DB_ID_RE = /\/pl\/db\/(\d+)\//g;
const EVENT_ID_RE = /\/pl\/event\/(\d+)\//;
const LISTING_POSTER_RE =
  /href="(\/pl\/event\/(\d+)\/[^"#?\s]+)"(?:(?!href="\/pl\/event\/).){0,900}?(?:src|data-src)="(https:\/\/assets\.kupbilecik\.pl\/img\/(?:baza|imprezy)\/[^"]+_600x400\.(?:jpe?g|webp)(?:\?[^"]*)?)"/gis;
const META_TAG_RE = /<meta\b[^>]*>/gi;
const ATTR_RE = /([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi;

export type ListingEvent = {
  portalId: string;
  title: string;
  startsAt: Date;
  city: string;
  venue: string;
  ticketUrl: string;
  eventStatus: string;
  availability: string;
  hint: string;
};

export type ParsedShow = {
  provider: string;
  portalId: string;
  title: string;
  startsAt: Date;
  city: string;
  venue: string;
  venueAddress: string | null;
  priceFrom: number | null;
  currency: string;
  status: string;
  ticketUrl: string;
  personIds: number[];
  reason: string;
  whiteLabel?: boolean;
  secondaryUrl?: string | null;
  secondaryId?: string | null;
  namesBlob?: string;
  imageUrl?: string | null;
};

export function absoluteEventUrl(path: string): string {
  const clean = path.split("?")[0]?.split("#")[0] ?? path;
  if (clean.startsWith("http")) return clean;
  return `https://www.kupbilecik.pl${clean}`;
}

export function decodeHtml(value: string): string {
  return value
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCodePoint(parseInt(code, 16)));
}

export function extractEventUrls(html: string): Record<string, string> {
  const found: Record<string, string> = {};
  for (const match of (html || "").matchAll(EVENT_HREF_RE)) {
    const eventId = match[2];
    const path = match[1];
    if (eventId && path && found[eventId] === undefined) found[eventId] = absoluteEventUrl(path);
  }
  return found;
}

export function extractDbIds(html: string): number[] {
  return [...new Set([...(html || "").matchAll(DB_ID_RE)].map((match) => Number(match[1])))];
}

export function absoluteImageUrl(raw: string | null | undefined, pageUrl: string): string | null {
  if (raw == null) return null;
  const text = decodeHtml(String(raw)).trim();
  if (!text || text.toLowerCase().startsWith("data:") || text.toLowerCase().startsWith("javascript:")) return null;
  let absolute: URL;
  try {
    absolute = new URL(text, pageUrl);
  } catch {
    return null;
  }
  if (absolute.protocol !== "http:" && absolute.protocol !== "https:") return null;
  if (!absolute.host) return null;
  return absolute.toString();
}

function metaContent(html: string, keys: Set<string>): string | null {
  for (const tag of (html || "").matchAll(META_TAG_RE)) {
    const attrs: Record<string, string> = {};
    for (const match of (tag[0] ?? "").matchAll(ATTR_RE)) {
      const name = (match[1] ?? "").toLowerCase();
      const raw = match[2] !== undefined ? match[2] : match[3];
      attrs[name] = decodeHtml(raw || "").trim();
    }
    const kind = (attrs.property || attrs.name || "").toLowerCase();
    if (keys.has(kind) && attrs.content) return attrs.content;
  }
  return null;
}

export function htmlMetaContent(html: string, key: string): string | null {
  return metaContent(html, new Set([key.toLowerCase()]));
}

export function collectImageUrls(value: unknown): string[] {
  if (typeof value === "string") return value.trim() ? [value.trim()] : [];
  if (Array.isArray(value)) return value.flatMap(collectImageUrls);
  if (value && typeof value === "object") {
    const node = value as Record<string, unknown>;
    for (const key of ["url", "contentUrl"]) {
      if (typeof node[key] === "string" && node[key].trim()) return [node[key].trim()];
    }
  }
  return [];
}

function nodeImage(node: Record<string, unknown> | null | undefined): string | null {
  if (!node) return null;
  const values = collectImageUrls(node.image);
  if (!values.length) return null;
  return values.find((value) => value.includes("_600x400")) ?? values[0] ?? null;
}

export function canonicalPosterUrl(raw: string | null | undefined): string | null {
  const absolute = absoluteImageUrl(raw, "https://www.kupbilecik.pl/");
  if (!absolute || !absolute.includes("assets.kupbilecik.pl/img/")) return null;
  if (!absolute.includes("/img/baza/") && !absolute.includes("/img/imprezy/")) return null;
  if (!absolute.includes("_600x400")) return null;
  return absolute.replace(/_600x400\.webp\b/i, "_600x400.jpg");
}

export function showSlug(url: string): string {
  const path = (url || "").split("?")[0]?.split("#")[0]?.replace(/\/+$/, "") ?? "";
  const slug = (path.split("/").pop() ?? "").trim().toLowerCase();
  if (!slug || /^\d+$/.test(slug) || slug === "x" || slug === "event") return "";
  return slug;
}

export function extractListingPosters(html: string): Record<string, string> {
  const found: Record<string, string> = {};
  for (const match of (html || "").matchAll(LISTING_POSTER_RE)) {
    const eventId = match[2];
    const poster = canonicalPosterUrl(decodeHtml(match[3] ?? ""));
    if (eventId && poster && found[eventId] === undefined) found[eventId] = poster;
  }
  return found;
}

export function fillPostersByShow(posters: Record<string, string>, urls: Record<string, string>): Record<string, string> {
  const bySlug: Record<string, string> = {};
  for (const [eventId, poster] of Object.entries(posters)) {
    const slug = showSlug(urls[eventId] ?? "");
    if (slug && bySlug[slug] === undefined) bySlug[slug] = poster;
  }
  for (const [eventId, url] of Object.entries(urls)) {
    if (posters[eventId]) continue;
    const slug = showSlug(url);
    const poster = slug ? bySlug[slug] : undefined;
    if (poster) posters[eventId] = poster;
  }
  return posters;
}

export function extractPosterUrl(html: string, pageUrl: string, node?: Record<string, unknown> | null): string | null {
  const candidates = [htmlMetaContent(html, "og:image"), htmlMetaContent(html, "twitter:image"), nodeImage(node)];
  for (const raw of candidates) {
    const absolute = absoluteImageUrl(raw, pageUrl);
    if (isEventPosterUrl(absolute)) return absolute;
  }
  return null;
}

function availabilityText(node: Record<string, unknown>): string {
  const found: string[] = [];
  const walk = (value: unknown): void => {
    if (Array.isArray(value)) {
      for (const item of value) walk(item);
      return;
    }
    if (!value || typeof value !== "object") return;
    const offer = value as Record<string, unknown>;
    if (offer.availability) found.push(String(offer.availability));
    if (offer.offers) walk(offer.offers);
  };
  walk(node.offers);
  return found.join(" ");
}

function iterListingNodes(html: string): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  const walk = (node: Record<string, unknown>): void => {
    if (isEventNode(node)) out.push(node);
    const elements = node.itemListElement;
    if (!Array.isArray(elements)) return;
    for (const element of elements) {
      if (!element || typeof element !== "object") continue;
      const item = (element as Record<string, unknown>).item;
      walk((item && typeof item === "object" ? item : element) as Record<string, unknown>);
    }
  };
  for (const node of iterLdNodes(html || "")) walk(node);
  return out;
}

function eventFromNode(node: Record<string, unknown>): ListingEvent | null {
  const url = absoluteEventUrl(String(node.url || ""));
  const match = EVENT_ID_RE.exec(url);
  if (!match?.[1]) return null;
  const startsAt = parseDatetime(typeof node.startDate === "string" ? node.startDate : null);
  if (!startsAt) return null;
  const title = decodeHtml(String(node.name || "")).trim();
  if (!title) return null;
  const place = locationParts(node);
  return {
    portalId: match[1],
    title,
    startsAt,
    city: place.city,
    venue: place.venue,
    ticketUrl: url,
    eventStatus: String(node.eventStatus || ""),
    availability: availabilityText(node),
    hint: "",
  };
}

function eventsFromCards(html: string): ListingEvent[] {
  if (!html || !html.includes("kb-search-list")) return [];
  const events: ListingEvent[] = [];
  const chunks = html.split(/class="[^"]*\bkb-search-list\b/);
  for (const chunk of chunks.slice(1)) {
    const href = /href="(\/pl\/event\/(\d+)\/[^"#?\s]+)"/i.exec(chunk);
    const titleMatch = /<h2\b[^>]*>.*?<a\b[^>]*>\s*([^<]+?)\s*<\/a>/is.exec(chunk);
    const timeMatch = /<time\b[^>]*datetime="([^"]+)"/i.exec(chunk);
    if (!href?.[2] || !titleMatch?.[1] || !timeMatch?.[1]) continue;
    const startsAt = parseDatetime(decodeHtml(timeMatch[1]));
    if (!startsAt) continue;
    const cityMatch = /href="\/pl\/city\/[^"]*"[^>]*>\s*([^<]+?)\s*<\/a>/i.exec(chunk);
    const venueMatch = /href="\/pl\/place\/[^"]*"[^>]*>\s*([^<]+?)\s*<\/a>/i.exec(chunk);
    const lowered = chunk.toLowerCase();
    let hint = "";
    if (lowered.includes("wyprzedane") || lowered.includes("brak bilet")) hint = "wyprzedane";
    else if (lowered.includes("odwoł") || lowered.includes("odwol")) hint = "odwolane";
    events.push({
      portalId: href[2],
      title: decodeHtml(titleMatch[1]).trim(),
      startsAt,
      city: cityMatch?.[1] ? decodeHtml(cityMatch[1]).trim() : "",
      venue: venueMatch?.[1] ? decodeHtml(venueMatch[1]).trim() : "",
      ticketUrl: absoluteEventUrl(href[1] ?? ""),
      eventStatus: "",
      availability: "",
      hint,
    });
  }
  return events;
}

export function parseListingEvents(html: string): ListingEvent[] {
  const found = new Map<string, ListingEvent>();
  for (const node of iterListingNodes(html)) {
    const event = eventFromNode(node);
    if (event && !found.has(event.portalId)) found.set(event.portalId, event);
  }
  for (const event of eventsFromCards(html)) {
    if (!found.has(event.portalId)) found.set(event.portalId, event);
  }
  return [...found.values()];
}

export function parseEventHtml(html: string, url: string, matcher: PeopleMatcher): ParsedShow | null {
  const match = EVENT_ID_RE.exec(url);
  const portalId = match?.[1] ?? "";
  const node = pickPageEvent(html, portalId || null);
  if (!node || !portalId) return null;
  const startsAt = parseDatetime(typeof node.startDate === "string" ? node.startDate : null);
  if (!startsAt) return null;
  const place = locationParts(node);
  const offer = offerPriceStatus(node, html);
  const title = String(node.name || "").trim();
  const names = performerNames(node);
  const slug = url.replace(/\/+$/, "").split("/").pop()?.replaceAll("-", " ") ?? "";
  const blob = [title, names.join(" "), slug].filter(Boolean).join(" ");
  const matched = matcher.match(blob);
  let ticketUrl = absoluteEventUrl(String(node.url || url));
  if (!ticketUrl.includes("/pl/event/")) ticketUrl = absoluteEventUrl(url);
  return {
    provider: "kupbilecik",
    portalId,
    title,
    startsAt,
    city: place.city,
    venue: place.venue,
    venueAddress: place.venueAddress,
    priceFrom: offer.priceFrom,
    currency: offer.currency,
    status: offer.status,
    ticketUrl,
    personIds: matched.personIds,
    reason: matched.reason,
    namesBlob: norm(blob).slice(0, 240),
    imageUrl: extractPosterUrl(html, url, node),
  };
}

export function searchPageUrl(query: string, page: number): string {
  const params = new URLSearchParams({ q: query, s: "date", page: String(page) });
  return `https://www.kupbilecik.pl/pl/search?${params.toString()}`;
}
