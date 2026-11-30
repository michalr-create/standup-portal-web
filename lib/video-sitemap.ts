import { displayTitle } from "./display-title.ts";
import {
  OG_DEFAULT_IMAGE,
  absoluteUrl,
  specialPath,
  specialSchemaDescription,
} from "./seo.ts";
import { getYouTubeId, youtubePlayerUrl } from "./youtube.ts";

/**
 * Google's video sitemap accepts a duration only from 1 second through 8 hours.
 * A longer runtime is left off the entry so the rest of the video record stays valid.
 */
export const VIDEO_SITEMAP_MAX_DURATION_SECONDS = 28_800;

const ILLEGAL_XML = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g;
const SAFE_VIDEO_ID = /^[A-Za-z0-9_-]+$/;

export type VideoSitemapSource = {
  slug: string;
  title: string;
  description: string | null;
  url: string;
  thumbnailUrl: string | null;
  publishedAt: string | null;
  durationSeconds: number | null;
  isPaid: boolean;
  people: readonly { name: string }[];
};

export type VideoSitemapEntry = {
  loc: string;
  thumbnailLoc: string;
  title: string;
  description: string;
  playerLoc: string;
  durationSeconds?: number;
  publicationDate?: string;
};

/** Escape text for an XML element. Control characters XML 1.0 forbids are dropped. */
export function xmlEscape(value: string): string {
  return value
    .replace(ILLEGAL_XML, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function xmlText(value: string): string {
  return value.replace(ILLEGAL_XML, "");
}

/**
 * Same picture as og:image. An absolute thumbnail is kept as stored.
 * A site path is made absolute. Anything else uses the default card.
 */
export function videoSitemapThumbnail(thumbnailUrl: string | null | undefined): string {
  const value = thumbnailUrl?.trim() ?? "";
  if (/^https?:\/\//i.test(value)) return value;
  if (value.startsWith("/") && !value.startsWith("//")) return absoluteUrl(value);
  return absoluteUrl(OG_DEFAULT_IMAGE.url);
}

function sitemapDuration(seconds: number | null): number | undefined {
  if (seconds == null || !Number.isFinite(seconds)) return undefined;
  const whole = Math.floor(seconds);
  if (whole < 1 || whole > VIDEO_SITEMAP_MAX_DURATION_SECONDS) return undefined;
  return whole;
}

function sitemapPublicationDate(value: string | null): string | undefined {
  const trimmed = value?.trim() ?? "";
  if (!trimmed || Number.isNaN(Date.parse(trimmed))) return undefined;
  return trimmed;
}

function freeYouTubeId(row: VideoSitemapSource): string | null {
  if (row.isPaid) return null;
  const id = getYouTubeId(row.url);
  if (!id || !SAFE_VIDEO_ID.test(id)) return null;
  return id;
}

/**
 * One entry per free YouTube special page.
 * Paid rows, shop links, reserved listing slugs, and duplicate slugs stay out.
 * Title and description match VideoObject.name and VideoObject.description.
 */
export function buildVideoSitemapEntries(rows: readonly VideoSitemapSource[]): VideoSitemapEntry[] {
  const entries: VideoSitemapEntry[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    const pathname = specialPath(row.slug);
    if (!pathname) continue;
    const loc = absoluteUrl(pathname);
    if (seen.has(loc)) continue;
    const videoId = freeYouTubeId(row);
    if (!videoId) continue;
    const title = xmlText(displayTitle(row.title));
    if (!title) continue;
    const description = xmlText(specialSchemaDescription(row.description, row.people, false));
    if (!description) continue;
    seen.add(loc);
    const durationSeconds = sitemapDuration(row.durationSeconds);
    const publicationDate = sitemapPublicationDate(row.publishedAt);
    entries.push({
      loc,
      thumbnailLoc: videoSitemapThumbnail(row.thumbnailUrl),
      title,
      description,
      playerLoc: youtubePlayerUrl(videoId),
      ...(durationSeconds != null ? { durationSeconds } : {}),
      ...(publicationDate ? { publicationDate } : {}),
    });
  }
  entries.sort((a, b) => a.loc.localeCompare(b.loc));
  return entries;
}

function videoElements(entry: VideoSitemapEntry): string[] {
  const lines = [
    `      <video:thumbnail_loc>${xmlEscape(entry.thumbnailLoc)}</video:thumbnail_loc>`,
    `      <video:title>${xmlEscape(entry.title)}</video:title>`,
    `      <video:description>${xmlEscape(entry.description)}</video:description>`,
    `      <video:player_loc>${xmlEscape(entry.playerLoc)}</video:player_loc>`,
  ];
  if (entry.durationSeconds != null) {
    lines.push(`      <video:duration>${entry.durationSeconds}</video:duration>`);
  }
  if (entry.publicationDate) {
    lines.push(`      <video:publication_date>${xmlEscape(entry.publicationDate)}</video:publication_date>`);
  }
  return lines;
}

/** urlset for /sitemap-video.xml. No content_loc: we do not have a video file URL. */
export function renderVideoSitemap(entries: readonly VideoSitemapEntry[]): string {
  const lines = [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:video="http://www.google.com/schemas/sitemap-video/1.1">`,
  ];
  for (const entry of entries) {
    lines.push("  <url>");
    lines.push(`    <loc>${xmlEscape(entry.loc)}</loc>`);
    lines.push("    <video:video>");
    lines.push(...videoElements(entry));
    lines.push("    </video:video>");
    lines.push("  </url>");
  }
  lines.push("</urlset>");
  return `${lines.join("\n")}\n`;
}
