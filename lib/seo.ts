import type { Metadata, MetadataRoute } from "next";
import { CITY_LANDINGS, cityLandingBySlug } from "./city-landings.ts";
import { OPEN_MIC_CITIES } from "./open-mic-cities.ts";
import { isPublicContentSlug, PUBLIC_SLUG } from "./slugify.ts";
import { odcinekLabel } from "./view-count.ts";
import { youtubePlayerUrl } from "./youtube.ts";

/** Canonical origin. Public URLs stay on the apex host, never www. */
export const SITE_ORIGIN = "https://parska.pl";
export const SITE_NAME = "parska.";
export const SITE_LOCALE = "pl_PL";

export const HOME_TITLE = "parska. \u2014 polski stand-up w jednym miejscu";
export const HOME_DESCRIPTION =
  "Wyst\u0119py, nagrania i open miki polskiego stand-upu w jednym miejscu.";
export const TITLE_TEMPLATE = "%s \u2014 parska.";

/** Brand card when a page has no portrait, thumbnail, or poster of its own. */
export const OG_DEFAULT_IMAGE = {
  url: "/og-default.png",
  width: 1200,
  height: 630,
  alt: "parska. \u2014 ca\u0142y polski stand-up w jednym miejscu",
} as const;

const META_DESCRIPTION_MAX = 160;

/** ASCII leftovers in category descriptions stored without Polish diacritics. */
const BROKEN_DIACRITICS: Record<string, string> = {
  Krotkie: "Kr\u00f3tkie",
  krotkie: "kr\u00f3tkie",
  wystepow: "wyst\u0119p\u00f3w",
  materialy: "materia\u0142y",
};

export const ROBOTS_DISALLOW = [
  "/admin",
  "/admin/",
  "/zaloguj",
  "/auth/",
  "/ulubione",
  "/ulubione/",
  "/konto/",
  "/api/",
  "/debug",
  "/szukaj",
  "/zglos",
  "/open-mic/dodaj",
  "/q",
  "/q/",
] as const;

export const SITEMAP_STATIC_PATHS = [
  "/",
  "/standup",
  "/specjale",
  "/specjale/2026",
  "/specjale/najlepsze",
  "/formaty",
  "/wywiady",
  "/shorts",
  "/kulisy",
  "/roast",
  "/standuperzy",
  "/standuperki",
  "/trasy",
  "/rankingi",
  "/nostalgia",
  "/open-mic",
  "/polityka-prywatnosci",
  "/regulamin",
  "/cookies",
] as const;

const SITEMAP_BLOCKED = new Set<string>([
  "/ulubione",
  "/open-mic/dodaj",
  "/szukaj",
  "/zaloguj",
  "/admin",
  "/zglos",
  "/debug",
  "/q",
]);

export const NOINDEX_ROBOTS = {
  index: false,
  follow: false,
  googleBot: { index: false, follow: false },
} as const;

export type SitemapChangeFrequency = "daily" | "weekly";

export type SitemapEntry = {
  url: string;
  changeFrequency: SitemapChangeFrequency;
  priority: number;
  lastModified?: string;
};

export type SitemapSpecial = {
  slug: string;
  lastModified?: string | null;
};

/** One indexable /trasy/{slug}/weekend URL. Empty horizons are omitted by the caller. */
export type SitemapWeekendPage = {
  slug: string;
  lastModified?: string | null;
};

export function fixBrokenDiacritics(text: string): string {
  return text.replace(/\b(Krotkie|krotkie|wystepow|materialy)\b/g, (word) => BROKEN_DIACRITICS[word] ?? word);
}

const TRAILING_CLIP_PUNCT = /[\s,;:.!?…—–-]+$/u;

/**
 * Cut `text` so the result is at most `max` characters.
 * Uses the last space that still leaves room for `…`, then drops a trailing
 * comma, dash, or other punctuation. Words stay whole, including hyphenated
 * ones such as `40-latka`. Returns null when no such space exists: the caller
 * slices a token that has no boundary, or keeps finished sentences instead.
 */
function clipOnWordBoundary(text: string, max: number): string | null {
  const ellipsis = "…";
  const budget = max - ellipsis.length;
  let boundary = -1;
  for (let index = Math.min(budget, text.length - 1); index >= 0; index -= 1) {
    if (/\s/.test(text[index] ?? "")) {
      boundary = index;
      break;
    }
  }
  if (boundary <= 0) return null;
  const head = text.slice(0, boundary).replace(TRAILING_CLIP_PUNCT, "");
  if (!head || head.length + ellipsis.length > max) return null;
  return head + ellipsis;
}

/**
 * Meta description of at most `max` characters.
 * Text that already fits is returned with whitespace collapsed and trimmed.
 * Longer text keeps every sentence end (`.`, `!`, `?`, or `…` followed by
 * a space or the end of the string) that still fits, including that mark.
 * When more text follows and the next sentence does not fit whole, as much
 * of it as fits is appended on the same word boundary, with `…`.
 * A token with no space inside the budget is sliced to `max` only when no
 * finished sentence fits. Otherwise those sentences stay and the token is left off.
 */
export function clipDescription(
  text: string | null | undefined,
  fallback: string,
  max = META_DESCRIPTION_MAX,
): string {
  const normalized = fixBrokenDiacritics((text ?? "").replace(/\s+/g, " ").trim());
  const chosen = normalized || fixBrokenDiacritics(fallback.replace(/\s+/g, " ").trim());
  if (chosen.length <= max) return chosen;

  const sentenceEnd = /[.!?…](?=\s|$)/g;
  let sentenceCut = -1;
  for (const match of chosen.matchAll(sentenceEnd)) {
    const index = match.index ?? -1;
    if (index < 0 || index >= max) break;
    sentenceCut = index;
  }
  if (sentenceCut < 0) return clipOnWordBoundary(chosen, max) ?? chosen.slice(0, max).trimEnd();

  const complete = chosen.slice(0, sentenceCut + 1);
  const rest = chosen.slice(complete.length);
  if (!rest.trim()) return complete;
  const partial = clipOnWordBoundary(rest, max - complete.length);
  if (!partial) return complete;
  return complete + partial;
}

export type SeoCopyOverride = {
  /** Document title without the " — parska." suffix. Omit to keep the generated title. */
  title?: string;
  description: string;
};

/**
 * Placeholder in two format descriptions. `formatMetadata` replaces it with
 * the listing total (`episodes.total` from `getShowEpisodesPage`).
 */
export const FORMAT_EPISODE_COUNT_TOKEN = "{count}";

/**
 * Hand-written meta copy for a few URLs. Titles omit the layout suffix;
 * `withSiteTitle` adds it for the document title and the social tags.
 * Descriptions are the Google wording and are not clipped.
 * Zero Presji and Masz minutę keep `{count}` until the format page fills it.
 */
export const SEO_COPY_OVERRIDES: Readonly<Record<string, SeoCopyOverride>> = {
  "/format/zero-presji": {
    title: "Zero Presji Show — odcinki stand-up, goście",
    description:
      "Wszystkie odcinki Zero Presji Show: stand-up z gośćmi na żywo. Prowadzą Kacper Ruciński, Czarek Sikora i Wojciech Tremiszewski. {count} z lat 2025–2026.",
  },
  "/format/masz-minute": {
    title: "Masz minutę — odcinki stand-up, goście",
    description:
      "Masz minutę: wszystkie odcinki stand-up z gośćmi, także sezon 4. Adam Sobaniec, Łukasz Kowalski, Mieszko Minkiewicz i Sebastian Rejent. {count} (2023–2026).",
  },
  "/format/litosci": {
    title: "Litości — improwizowany stand-up, odcinki",
    description:
      "„Litości” — improwizowany stand-up na żywo, z publicznością. Regularnie grają Łukasz Wolski, Krzysztof Kasparek i Tomek Machnicki. Odcinki z lat 2023–2026.",
  },
  "/standuper/adam-gajda": {
    title: "Adam Gajda — stand-up, Nadzieja polskiej wsi",
    description:
      "Adam Gajda z Łaska, autor programu „Nadzieja polskiej wsi”. Na parska.pl są m.in. „Żółwik” z festiwalu SZPAK oraz występy w „Litości” i podcaście BITy.",
  },
  "/standuper/bartosz-gajda": {
    title: "Bartosz Gajda — stand-up, programy i występy",
    description:
      "Bartosz Gajda — programy „Nie jestem frajerem” (2020), „Stand up dla 40-latka” (2024) i „Cienka czerwona linia” (2026). Nagrania i terminy występów na parska.",
  },
  "/standuper/sebastian-rejent": {
    title: "Sebastian Rejent — stand-up, Ku lepszej Polsce",
    description:
      "Sebastian Rejent jeździ z programem „Ku lepszej Polsce”. Na parska.pl nagrania „Voilà” (2022), „Optima Forma” (2023) i terminy, też z Kowalskim i Zalewskim.",
  },
};

/** Generated title and description, replaced when this pathname has hand-written copy. */
export function withSeoCopyOverride(
  pathname: string,
  generatedTitle: string,
  generatedDescription: string | null | undefined,
): { title: string; description: string | null | undefined; preserveDescription: boolean } {
  const override = SEO_COPY_OVERRIDES[pathname];
  if (!override) {
    return { title: generatedTitle, description: generatedDescription, preserveDescription: false };
  }
  return {
    title: override.title ?? generatedTitle,
    description: override.description,
    preserveDescription: true,
  };
}

/**
 * Polish noun for a format listing total.
 * 1 odcinek, 43 odcinki, 31 odcinków. Only exactly 1 is singular.
 */
function episodeCountPhrase(total: number | null | undefined): string | null {
  if (typeof total !== "number" || !Number.isInteger(total) || total < 1) return null;
  return `${total} ${odcinekLabel(total)}`;
}

/** Years stay; the episode number is left off. */
function descriptionWithoutEpisodeCount(description: string): string {
  const token = FORMAT_EPISODE_COUNT_TOKEN;
  const without = description
    .replaceAll(`${token} z lat `, "Lata ")
    .replaceAll(`${token} (`, "Lata ")
    .replace(/(\d{4})\)\./g, "$1.");
  if (!without.includes(token)) return without;
  return without.replaceAll(token, "").replace(/[ \t]{2,}/g, " ").trim();
}

/**
 * Fill `{count}` from the format page's episode total.
 * The number is that listing total. The noun is 31 odcinków / 43 odcinki.
 * A missing total, or a phrase longer than 160 characters, drops the number
 * and keeps the years.
 */
export function applyFormatEpisodeCount(
  description: string,
  episodeTotal: number | null | undefined,
): string {
  const token = FORMAT_EPISODE_COUNT_TOKEN;
  if (!description.includes(token)) return description;
  const phrase = episodeCountPhrase(episodeTotal);
  if (phrase) {
    const filled = description.replaceAll(token, phrase);
    if (filled.length <= META_DESCRIPTION_MAX) return filled;
  }
  return descriptionWithoutEpisodeCount(description);
}

/** Positive listing page. Missing, `1`, and invalid values stay on page 1. */
export function pageFromSearch(raw: string | string[] | undefined): number {
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (value == null || !/^[1-9]\d{0,4}$/.test(value)) return 1;
  const page = Number(value);
  return page > 1 ? page : 1;
}

export function absoluteUrl(pathname: string): string {
  if (pathname === "/" || pathname === "") return `${SITE_ORIGIN}/`;
  const path = pathname.startsWith("/") ? pathname : `/${pathname}`;
  const [bare] = path.split("?");
  return `${SITE_ORIGIN}${bare.replace(/\/+$/, "")}`;
}

/**
 * Self-referencing pagination canonical.
 * Page 1 is the clean path. Page N is the same path plus `?page=N`.
 * Facet params are omitted, so filtered views share that page's canonical.
 */
export function listingCanonical(pathname: string, page = 1): string {
  const url = absoluteUrl(pathname);
  if (!Number.isFinite(page) || page <= 1) return url;
  return `${url}?page=${Math.floor(page)}`;
}

/** Document titles use the layout template. Open Graph and Twitter titles do not, so they get the suffix here. */
export function withSiteTitle(title: string): string {
  return TITLE_TEMPLATE.replace("%s", title);
}

type ContentMetadataInput = {
  title: string;
  description?: string | null;
  fallbackDescription: string;
  pathname: string;
  page?: number;
  openGraphType?: "website" | "profile" | "video.other";
  image?: string | null;
  /**
   * Free YouTube special only. Adds og:video for that embed player.
   * Paid pages and every other route leave this unset.
   */
  videoId?: string | null;
  /**
   * Keep an approved description that is already final.
   * Hand-written SEO overrides are the wording Google should see.
   * Clipping them would cut a sentence. Every other page stays clipped.
   */
  preserveDescription?: boolean;
  /** When set, overrides the default index,follow. Unset leaves robots off the tag. */
  robots?: Metadata["robots"];
};

function absoluteImage(image: string | null | undefined): string | null {
  const value = image?.trim() ?? "";
  if (!value) return null;
  if (/^https?:\/\//i.test(value)) return value;
  if (value.startsWith("/")) return absoluteUrl(value);
  return null;
}

export function contentMetadata(input: ContentMetadataInput): Metadata {
  const preserved = fixBrokenDiacritics((input.description ?? "").replace(/\s+/g, " ").trim());
  const description = input.preserveDescription
    ? preserved || clipDescription(null, input.fallbackDescription)
    : clipDescription(input.description, input.fallbackDescription);
  const url = listingCanonical(input.pathname, input.page ?? 1);
  const socialTitle = withSiteTitle(input.title);
  const image = absoluteImage(input.image);
  const images = image ? [{ url: image }] : [OG_DEFAULT_IMAGE];
  const openGraphType = input.openGraphType ?? "website";
  const player =
    openGraphType === "video.other" && input.videoId ? youtubePlayerUrl(input.videoId) : null;
  return {
    // Absolute so the layout template cannot append a second " — parska.".
    title: { absolute: socialTitle },
    description,
    ...(input.robots != null ? { robots: input.robots } : {}),
    alternates: { canonical: url },
    openGraph: {
      type: openGraphType,
      locale: SITE_LOCALE,
      url,
      siteName: SITE_NAME,
      title: socialTitle,
      description,
      images,
      ...(player
        ? {
            videos: [
              {
                url: player,
                secureUrl: player,
                type: "text/html",
                width: OG_VIDEO_WIDTH,
                height: OG_VIDEO_HEIGHT,
              },
            ],
          }
        : {}),
    },
    twitter: {
      card: "summary_large_image",
      title: socialTitle,
      description,
      images,
    },
  };
}

export function specialPath(slug: string): string | null {
  if (!isPublicContentSlug(slug)) return null;
  return `/specjale/${slug}`;
}

/** Later of publication and approval, when either date parses. */
export function specialLastModified(
  publishedAt: string | null | undefined,
  approvedAt: string | null | undefined,
): string | undefined {
  const times = [publishedAt, approvedAt]
    .map((value) => (value ? Date.parse(value) : Number.NaN))
    .filter((value) => !Number.isNaN(value));
  if (times.length === 0) return undefined;
  return new Date(Math.max(...times)).toISOString();
}

function personLabel(people: readonly { name: string }[]): string | null {
  const names = people.map((person) => person.name.trim()).filter(Boolean);
  if (names.length === 0) return null;
  if (names.length === 1) return names[0] ?? null;
  if (names.length === 2) return `${names[0]}, ${names[1]}`;
  return `${names[0]} i inni`;
}

function titleMentionsPerson(title: string, name: string): boolean {
  const person = name.trim().toLowerCase();
  if (!person) return false;
  return title.toLowerCase().includes(person);
}

/**
 * Profile document title without the layout's " — parska." suffix.
 * `upcomingCount` is the same figure as the profile tour: `countUpcomingEventsForPerson`
 * (cancelled dates omitted, only dates from now). A positive count says terminy;
 * zero does not. The generic template names no year and no program — those stay
 * in `SEO_COPY_OVERRIDES`, which replace this title when a pathname sets one.
 */
export function personDocumentTitle(name: string, upcomingCount: number): string {
  const tail = upcomingCount > 0 ? "stand-up, nagrania i terminy" : "stand-up i nagrania";
  return `${name} \u2014 ${tail}`;
}

/** Document title without the layout's " — parska." suffix. */
export function specialDocumentTitle(title: string, people: readonly { name: string }[]): string {
  const clean = title.trim();
  const first = people[0]?.name.trim() ?? "";
  if (first && titleMentionsPerson(clean, first)) return `${clean} — specjal stand-up`;
  const label = personLabel(people);
  if (!label) return `${clean} — specjal stand-up`;
  return `${clean} — ${label} — specjal stand-up`;
}

export function specialFallbackDescription(people: readonly { name: string }[], isPaid: boolean): string {
  const label = personLabel(people);
  const who = label ? `Pełny program stand-up: ${label}.` : "Pełny program stand-up.";
  if (isPaid) return `${who} Płatny VOD — link do zakupu na parska.`;
  return `${who} Oglądaj na parska.`;
}

/** VideoObject.description: the trimmed blurb, or the same fallback the page already uses. */
export function specialSchemaDescription(
  description: string | null | undefined,
  people: readonly { name: string }[],
  isPaid: boolean,
): string {
  const trimmed = (description ?? "").trim();
  if (trimmed) return trimmed;
  return specialFallbackDescription(people, isPaid);
}

/** 16:9 player frame. The catalog does not store pixel size, so this pair is fixed. */
export const OG_VIDEO_WIDTH = 1280;
export const OG_VIDEO_HEIGHT = 720;

export function noindexMetadata(title: string, pathname: string, description?: string): Metadata {
  const url = absoluteUrl(pathname);
  const socialTitle = withSiteTitle(title);
  return {
    title: { absolute: socialTitle },
    description,
    robots: NOINDEX_ROBOTS,
    alternates: { canonical: url },
    openGraph: {
      title: socialTitle,
      description,
      url,
      siteName: SITE_NAME,
      locale: SITE_LOCALE,
      type: "website",
    },
    twitter: {
      card: "summary_large_image",
      title: socialTitle,
      description,
    },
  };
}

export function robotsPolicy(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: "*",
        allow: "/",
        disallow: [...ROBOTS_DISALLOW],
      },
    ],
    sitemap: [`${SITE_ORIGIN}/sitemap.xml`, `${SITE_ORIGIN}/sitemap-video.xml`],
    host: SITE_ORIGIN,
  };
}

export function publicSlugs(slugs: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const slug of slugs) {
    const value = slug.trim();
    if (!PUBLIC_SLUG.test(value) || seen.has(value)) continue;
    seen.add(value);
    out.push(value);
  }
  out.sort();
  return out;
}

export function isBlockedSitemapPath(pathname: string): boolean {
  if (pathname.includes("?")) return true;
  if (SITEMAP_BLOCKED.has(pathname)) return true;
  return (
    pathname.startsWith("/ulubione/") ||
    pathname.startsWith("/admin/") ||
    pathname.startsWith("/auth/") ||
    pathname.startsWith("/konto/") ||
    pathname.startsWith("/api/") ||
    pathname.startsWith("/open-mic/dodaj") ||
    pathname === "/q" ||
    pathname.startsWith("/q/")
  );
}

function sitemapPriority(pathname: string): { changeFrequency: SitemapChangeFrequency; priority: number } {
  if (pathname === "/") return { changeFrequency: "daily", priority: 1 };
  if (pathname === "/open-mic") return { changeFrequency: "daily", priority: 0.8 };
  if (pathname.startsWith("/open-mic/")) return { changeFrequency: "weekly", priority: 0.7 };
  if (pathname === "/trasy") return { changeFrequency: "daily", priority: 0.6 };
  if (pathname.startsWith("/trasy/")) return { changeFrequency: "weekly", priority: 0.7 };
  if (pathname.startsWith("/wystep/")) return { changeFrequency: "daily", priority: 0.5 };
  if (pathname.startsWith("/specjale/")) return { changeFrequency: "weekly", priority: 0.7 };
  return { changeFrequency: "weekly", priority: 0.6 };
}

function specialSitemapRows(specials: readonly (string | SitemapSpecial)[]): { pathname: string; lastModified?: string }[] {
  const seen = new Set<string>();
  const rows: { pathname: string; lastModified?: string }[] = [];
  for (const entry of specials) {
    const slug = typeof entry === "string" ? entry : entry.slug;
    const pathname = specialPath(typeof slug === "string" ? slug.trim() : "");
    if (!pathname || seen.has(pathname)) continue;
    seen.add(pathname);
    const lastModified = typeof entry === "string" ? undefined : specialLastModified(entry.lastModified, null);
    rows.push(lastModified ? { pathname, lastModified } : { pathname });
  }
  rows.sort((a, b) => a.pathname.localeCompare(b.pathname));
  return rows;
}

function validSitemapLastModified(value: string | null | undefined): string | undefined {
  const trimmed = value?.trim() ?? "";
  if (!trimmed || Number.isNaN(Date.parse(trimmed))) return undefined;
  return new Date(trimmed).toISOString();
}

function weekendSitemapRows(
  pages: readonly SitemapWeekendPage[],
): { pathname: string; lastModified?: string }[] {
  const seen = new Set<string>();
  const rows: { pathname: string; lastModified?: string }[] = [];
  for (const page of pages) {
    const slug = page.slug.trim().toLowerCase();
    const city = cityLandingBySlug(slug);
    if (!city || seen.has(city.slug)) continue;
    seen.add(city.slug);
    const pathname = `/trasy/${city.slug}/weekend`;
    const lastModified = validSitemapLastModified(page.lastModified);
    rows.push(lastModified ? { pathname, lastModified } : { pathname });
  }
  rows.sort((left, right) => left.pathname.localeCompare(right.pathname));
  return rows;
}

function eventSitemapPaths(ids: readonly number[]): string[] {
  const seen = new Set<number>();
  const paths: string[] = [];
  for (const id of ids) {
    if (!Number.isSafeInteger(id) || id <= 0 || seen.has(id)) continue;
    seen.add(id);
    paths.push(`/wystep/${id}`);
  }
  paths.sort((a, b) => Number(a.slice("/wystep/".length)) - Number(b.slice("/wystep/".length)));
  return paths;
}

function citySitemapPaths(): string[] {
  return CITY_LANDINGS.map((city) => `/trasy/${city.slug}`).sort((a, b) => a.localeCompare(b));
}

function openMicCitySitemapPaths(): string[] {
  return OPEN_MIC_CITIES.map((city) => `/open-mic/${city.slug}`).sort((a, b) => a.localeCompare(b));
}

export function buildSitemap(
  peopleSlugs: readonly string[],
  showSlugs: readonly string[],
  specials: readonly (string | SitemapSpecial)[] = [],
  eventIds: readonly number[] = [],
  weekendPages: readonly SitemapWeekendPage[] = [],
): SitemapEntry[] {
  const paths = [
    ...SITEMAP_STATIC_PATHS,
    ...publicSlugs(peopleSlugs).map((slug) => `/standuper/${slug}`),
    ...publicSlugs(showSlugs).map((slug) => `/format/${slug}`),
  ];
  const seen = new Set<string>();
  const entries: SitemapEntry[] = [];
  for (const pathname of paths) {
    if (isBlockedSitemapPath(pathname) || seen.has(pathname)) continue;
    seen.add(pathname);
    const cadence = sitemapPriority(pathname);
    entries.push({
      url: absoluteUrl(pathname),
      changeFrequency: cadence.changeFrequency,
      priority: cadence.priority,
    });
  }
  for (const row of specialSitemapRows(specials)) {
    if (isBlockedSitemapPath(row.pathname) || seen.has(row.pathname)) continue;
    seen.add(row.pathname);
    const cadence = sitemapPriority(row.pathname);
    entries.push({
      url: absoluteUrl(row.pathname),
      changeFrequency: cadence.changeFrequency,
      priority: cadence.priority,
      ...(row.lastModified ? { lastModified: row.lastModified } : {}),
    });
  }
  for (const pathname of [...citySitemapPaths(), ...openMicCitySitemapPaths(), ...eventSitemapPaths(eventIds)]) {
    if (isBlockedSitemapPath(pathname) || seen.has(pathname)) continue;
    seen.add(pathname);
    const cadence = sitemapPriority(pathname);
    entries.push({
      url: absoluteUrl(pathname),
      changeFrequency: cadence.changeFrequency,
      priority: cadence.priority,
    });
  }
  for (const row of weekendSitemapRows(weekendPages)) {
    if (isBlockedSitemapPath(row.pathname) || seen.has(row.pathname)) continue;
    seen.add(row.pathname);
    const cadence = sitemapPriority(row.pathname);
    entries.push({
      url: absoluteUrl(row.pathname),
      changeFrequency: cadence.changeFrequency,
      priority: cadence.priority,
      ...(row.lastModified ? { lastModified: row.lastModified } : {}),
    });
  }
  return entries;
}
