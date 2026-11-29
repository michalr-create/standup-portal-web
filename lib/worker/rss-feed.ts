export const CATCHUP_SINCE = "2026-11-22T00:00:00.000Z";
export const YOUTUBE_FEED_CAP = 15;

export type FeedItem = {
  externalId: string;
  title: string;
  description: string;
  url: string;
  thumbnailUrl: string;
  publishedAt: string;
  contentType: "video" | "podcast_episode";
};

export type FeedCache = { etag?: string | null; lastModified?: string | null };

export type FeedFetch =
  | { notModified: true; etag: string | null; lastModified: string | null }
  | { notModified: false; body: string; etag: string | null; lastModified: string | null; status: number };

function decodeXml(value: string): string {
  return value
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCodePoint(parseInt(code, 16)));
}

function tagText(block: string, names: string[]): string {
  for (const name of names) {
    const match = new RegExp(`<${name}\\b[^>]*>([\\s\\S]*?)</${name}>`, "i").exec(block);
    if (match?.[1]) return decodeXml(match[1]).trim();
  }
  return "";
}

function attr(block: string, tag: string, attribute: string): string {
  const match = new RegExp(`<${tag}\\b[^>]*\\b${attribute}=["']([^"']+)["']`, "i").exec(block);
  return match?.[1] ? decodeXml(match[1]).trim() : "";
}

export function parseYoutubeFeed(xml: string): FeedItem[] {
  const items: FeedItem[] = [];
  for (const match of xml.matchAll(/<entry\b[^>]*>([\s\S]*?)<\/entry>/gi)) {
    const block = match[1] ?? "";
    const videoId = tagText(block, ["yt:videoId", "videoId"]);
    if (!videoId) continue;
    const link = attr(block, "link", "href") || `https://www.youtube.com/watch?v=${videoId}`;
    items.push({
      externalId: videoId,
      title: tagText(block, ["title"]),
      description: tagText(block, ["media:description", "summary", "content"]).slice(0, 2000),
      url: link,
      thumbnailUrl: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
      publishedAt: tagText(block, ["published", "updated"]),
      contentType: "video",
    });
  }
  return items;
}

export function parsePodcastFeed(xml: string): FeedItem[] {
  const feedImage = attr(xml, "itunes:image", "href") || attr(xml, "image", "href");
  const blocks = [...xml.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi)].map((match) => match[1] ?? "");
  const entries = blocks.length ? blocks : [...xml.matchAll(/<entry\b[^>]*>([\s\S]*?)<\/entry>/gi)].map((match) => match[1] ?? "");
  const items: FeedItem[] = [];
  for (const block of entries) {
    const rawId = tagText(block, ["guid", "id"]) || attr(block, "link", "href") || tagText(block, ["link"]);
    if (!rawId) continue;
    const image = attr(block, "itunes:image", "href") || attr(block, "image", "href") || feedImage;
    items.push({
      externalId: rawId.slice(0, 200),
      title: tagText(block, ["title"]),
      description: tagText(block, ["description", "itunes:summary", "summary", "content"]).slice(0, 2000),
      url: attr(block, "link", "href") || tagText(block, ["link"]),
      thumbnailUrl: image,
      publishedAt: tagText(block, ["pubDate", "published", "updated"]),
      contentType: "podcast_episode",
    });
  }
  return items;
}

export function newFeedItems(feedItems: FeedItem[], knownIds: Iterable<string>): FeedItem[] {
  const fresh: FeedItem[] = [];
  const seen = new Set<string>();
  const known = new Set(knownIds);
  for (const item of feedItems) {
    if (!item.externalId || known.has(item.externalId) || seen.has(item.externalId)) continue;
    seen.add(item.externalId);
    fresh.push(item);
  }
  return fresh;
}

export function publishedMillis(value: string): number | null {
  if (!value) return null;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? null : parsed;
}

/** YouTube RSS keeps the newest 15 entries. A full page newer than the outage start cannot see the older misses. */
export function rssCatchupGap(items: FeedItem[], cap = YOUTUBE_FEED_CAP, since = CATCHUP_SINCE): { possibleGap: boolean; oldest: string | null } {
  const dated = items
    .map((item) => ({ publishedAt: item.publishedAt, at: publishedMillis(item.publishedAt) }))
    .filter((item): item is { publishedAt: string; at: number } => item.at !== null)
    .sort((a, b) => a.at - b.at);
  const oldest = dated[0]?.publishedAt ?? null;
  const sinceMs = Date.parse(since);
  const possibleGap = items.length >= cap && dated.length > 0 && dated[0]!.at > sinceMs;
  return { possibleGap, oldest };
}

type FeedResponse = {
  status: number;
  text: () => Promise<string>;
  headers: { get(name: string): string | null };
};

export async function fetchFeedConditional(
  url: string,
  cache: FeedCache | undefined,
  fetchImpl: (input: string, init?: RequestInit) => Promise<FeedResponse> = fetch,
): Promise<FeedFetch> {
  const headers: Record<string, string> = {
    Accept: "application/atom+xml, application/rss+xml, application/xml, text/xml;q=0.9, */*;q=0.8",
    "User-Agent": "parska.pl/rss",
  };
  if (cache?.etag) headers["If-None-Match"] = cache.etag;
  if (cache?.lastModified) headers["If-Modified-Since"] = cache.lastModified;
  const response = await fetchImpl(url, { headers, redirect: "follow" });
  const etag = response.headers.get("etag");
  const lastModified = response.headers.get("last-modified");
  if (response.status === 304) return { notModified: true, etag: etag ?? cache?.etag ?? null, lastModified: lastModified ?? cache?.lastModified ?? null };
  const body = await response.text();
  return { notModified: false, body, etag, lastModified, status: response.status };
}

export function normalizeTitleForMatching(title: string | null | undefined): string {
  if (!title) return "";
  let normalized = title.toLowerCase();
  normalized = normalized.replace(/#\d+/g, "");
  normalized = normalized.replace(/\bep(isode)?\.?\s*\d+\b/g, "");
  normalized = normalized.replace(/\bodcinek\s*\d+\b/g, "");
  normalized = normalized.replace(/\bod\.\s*\d+\b/g, "");
  normalized = normalized.replace(/[^\w\s]/g, " ");
  return normalized.replace(/\s+/g, " ").trim();
}

function matchSize(left: string, right: string): number {
  if (!left || !right) return 0;
  let bestI = 0;
  let bestJ = 0;
  let best = 0;
  const last = new Map<string, number>();
  for (let i = 0; i < left.length; i += 1) {
    for (let j = 0; j < right.length; j += 1) {
      if (left[i] !== right[j]) continue;
      const key = `${i - 1}\0${j - 1}`;
      const size = (last.get(key) ?? 0) + 1;
      last.set(`${i}\0${j}`, size);
      if (size > best) {
        best = size;
        bestI = i - size + 1;
        bestJ = j - size + 1;
      }
    }
  }
  if (!best) return 0;
  return best + matchSize(left.slice(0, bestI), right.slice(0, bestJ)) + matchSize(left.slice(bestI + best), right.slice(bestJ + best));
}

/** difflib.SequenceMatcher.ratio: 2.0 * matches / total length. */
export function sequenceRatio(left: string, right: string): number {
  if (!left && !right) return 1;
  if (!left || !right) return 0;
  return (2 * matchSize(left, right)) / (left.length + right.length);
}
