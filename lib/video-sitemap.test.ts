import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { displayTitle } from "./display-title.ts";
import { specialSchemaDescription } from "./seo.ts";
import { youtubePlayerUrl } from "./youtube.ts";
import {
  VIDEO_SITEMAP_MAX_DURATION_SECONDS,
  buildVideoSitemapEntries,
  renderVideoSitemap,
  type VideoSitemapSource,
  videoSitemapThumbnail,
  xmlEscape,
} from "./video-sitemap.ts";

const PINIATA: VideoSitemapSource = {
  slug: "abelard-giza-piniata-cale-nagranie-2020",
  title: "ABELARD GIZA — Piniata",
  description: "Pełny program. Tom & Jerry <na żywo>.",
  url: "https://www.youtube.com/watch?v=abcdefghijk",
  thumbnailUrl: "https://i.ytimg.com/vi/abcdefghijk/hqdefault.jpg",
  publishedAt: "2020-04-01T16:00:32+00:00",
  durationSeconds: 3824,
  isPaid: false,
  people: [{ name: "Abelard Giza" }],
};

function source(path: string): string {
  return readFileSync(new URL(path, import.meta.url), "utf8");
}

test("a free YouTube special becomes one escaped video entry", () => {
  const [entry] = buildVideoSitemapEntries([PINIATA]);
  assert.ok(entry);
  assert.equal(entry.loc, "https://parska.pl/specjale/abelard-giza-piniata-cale-nagranie-2020");
  assert.equal(entry.thumbnailLoc, "https://i.ytimg.com/vi/abcdefghijk/hqdefault.jpg");
  assert.equal(entry.title, displayTitle(PINIATA.title));
  assert.equal(entry.description, specialSchemaDescription(PINIATA.description, PINIATA.people, false));
  assert.equal(entry.playerLoc, youtubePlayerUrl("abcdefghijk"));
  assert.equal(entry.playerLoc, "https://www.youtube.com/embed/abcdefghijk");
  assert.equal(entry.durationSeconds, 3824);
  assert.equal(entry.publicationDate, "2020-04-01T16:00:32+00:00");

  const xml = renderVideoSitemap([entry]);
  assert.match(xml, /^<\?xml version="1\.0" encoding="UTF-8"\?>/);
  assert.match(
    xml,
    /<urlset xmlns="http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9" xmlns:video="http:\/\/www\.google\.com\/schemas\/sitemap-video\/1\.1">/,
  );
  assert.match(xml, /<loc>https:\/\/parska\.pl\/specjale\/abelard-giza-piniata-cale-nagranie-2020<\/loc>/);
  assert.match(
    xml,
    /<video:thumbnail_loc>https:\/\/i\.ytimg\.com\/vi\/abcdefghijk\/hqdefault\.jpg<\/video:thumbnail_loc>/,
  );
  assert.match(xml, /<video:title>Abelard Giza — Piniata<\/video:title>/);
  assert.match(xml, /<video:description>Pełny program\. Tom &amp; Jerry &lt;na żywo&gt;\.<\/video:description>/);
  assert.match(xml, /<video:player_loc>https:\/\/www\.youtube\.com\/embed\/abcdefghijk<\/video:player_loc>/);
  assert.match(xml, /<video:duration>3824<\/video:duration>/);
  assert.match(xml, /<video:publication_date>2020-04-01T16:00:32\+00:00<\/video:publication_date>/);
  assert.equal(xml.includes("content_loc"), false);
  assert.equal(xml.includes("youtube.com/watch"), false);
  assert.equal(xml.includes("<iframe"), false);
  const playerAt = xml.indexOf("<video:player_loc>");
  const durationAt = xml.indexOf("<video:duration>");
  const publishedAt = xml.indexOf("<video:publication_date>");
  assert.equal(playerAt < durationAt && durationAt < publishedAt, true);
});

test("paid specials, shop links, listings, and duplicate slugs stay out", () => {
  const longDescription = `${"Opis programu. ".repeat(20)}Koniec.`;
  const entries = buildVideoSitemapEntries([
    PINIATA,
    { ...PINIATA, slug: "abelard-giza-piniata-cale-nagranie-2020" },
    {
      ...PINIATA,
      slug: "abelard-giza-wentyl-2026",
      url: "https://www.youtube.com/watch?v=zzzzzzzzzzz",
      isPaid: true,
      description: null,
    },
    {
      ...PINIATA,
      slug: "sklep-only",
      url: "https://sklep.example/wentyl",
      isPaid: false,
    },
    { ...PINIATA, slug: "2026", url: "https://www.youtube.com/watch?v=yyyyyyyyyyy" },
    { ...PINIATA, slug: "najlepsze", url: "https://youtu.be/xxxxxxxxxxx" },
    { ...PINIATA, slug: "specjale", url: "https://www.youtube.com/embed/wwwwwwwwwww" },
    {
      ...PINIATA,
      slug: "bez-czasu",
      url: "https://www.youtube.com/watch?v=bbbbbbbbbbb",
      title: "Bez czasu",
      description: `  ${longDescription}  `,
      thumbnailUrl: null,
      publishedAt: null,
      durationSeconds: null,
      people: [{ name: "Abelard Giza" }],
    },
    {
      ...PINIATA,
      slug: "za-dlugi",
      url: "https://www.youtube.com/shorts/ccccccccccc",
      durationSeconds: VIDEO_SITEMAP_MAX_DURATION_SECONDS + 1,
      publishedAt: "not-a-date",
    },
    {
      ...PINIATA,
      slug: "rowno-osiem-godzin",
      url: "https://youtu.be/ddddddddddd",
      durationSeconds: VIDEO_SITEMAP_MAX_DURATION_SECONDS,
      thumbnailUrl: "/plakaty/show.jpg",
    },
  ]);
  const locs = entries.map((entry) => entry.loc);
  assert.deepEqual(locs, [
    "https://parska.pl/specjale/abelard-giza-piniata-cale-nagranie-2020",
    "https://parska.pl/specjale/bez-czasu",
    "https://parska.pl/specjale/rowno-osiem-godzin",
    "https://parska.pl/specjale/specjale",
    "https://parska.pl/specjale/za-dlugi",
  ]);
  assert.equal(locs.some((loc) => loc === "https://parska.pl/specjale"), false);
  assert.equal(locs.some((loc) => loc.endsWith("/2026") || loc.endsWith("/najlepsze")), false);
  assert.equal(locs.some((loc) => loc.includes("wentyl") || loc.includes("sklep-only")), false);

  const undated = entries.find((entry) => entry.loc.endsWith("/bez-czasu"));
  assert.ok(undated);
  assert.equal(undated.durationSeconds, undefined);
  assert.equal(undated.publicationDate, undefined);
  assert.equal(undated.description, longDescription);
  assert.equal(undated.description.length > 160, true);
  assert.equal(undated.thumbnailLoc, videoSitemapThumbnail(null));
  assert.equal(undated.thumbnailLoc, "https://parska.pl/og-default.png");
  const undatedXml = renderVideoSitemap([undated]);
  assert.equal(undatedXml.includes("<video:duration>"), false);
  assert.equal(undatedXml.includes("<video:publication_date>"), false);

  const capped = entries.find((entry) => entry.loc.endsWith("/za-dlugi"));
  assert.equal(capped?.durationSeconds, undefined);
  assert.equal(capped?.publicationDate, undefined);
  assert.equal(capped?.playerLoc, "https://www.youtube.com/embed/ccccccccccc");

  const eightHours = entries.find((entry) => entry.loc.endsWith("/rowno-osiem-godzin"));
  assert.equal(eightHours?.durationSeconds, VIDEO_SITEMAP_MAX_DURATION_SECONDS);
  assert.equal(eightHours?.thumbnailLoc, "https://parska.pl/plakaty/show.jpg");
  assert.equal(eightHours?.playerLoc, "https://www.youtube.com/embed/ddddddddddd");
});

test("xml escape drops illegal controls and does not double-escape", () => {
  assert.equal(xmlEscape(`A & B <C> "D" 'E'\u0001`), "A &amp; B &lt;C&gt; &quot;D&quot; &apos;E&apos;");
  const xml = renderVideoSitemap(
    buildVideoSitemapEntries([
      {
        ...PINIATA,
        title: "Tom & Jerry",
        description: "Linia\u0001 druga",
      },
    ]),
  );
  assert.match(xml, /<video:title>Tom &amp; Jerry<\/video:title>/);
  assert.match(xml, /<video:description>Linia druga<\/video:description>/);
  assert.equal(xml.includes("\u0001"), false);
});

test("the video sitemap route is cached and robots points at it", () => {
  const route = source("../app/sitemap-video.xml/route.ts");
  assert.match(route, /export const dynamic = "force-static"/);
  assert.match(route, /export const revalidate = 3600/);
  assert.match(route, /getVideoSitemapSpecials/);
  assert.match(route, /buildVideoSitemapEntries/);
  assert.match(route, /application\/xml/);
  assert.doesNotMatch(route, /content_loc/);
  assert.doesNotMatch(route, /youtube\.com\/watch/);

  const data = source("./data.ts");
  const start = data.indexOf("async function loadVideoSitemapSpecials");
  const end = data.indexOf("const videoSitemapSpecialsCached");
  const loader = data.slice(start, end);
  assert.equal(start > 0 && end > start, true);
  assert.match(loader, /special_tag:content_tags!inner/);
  assert.match(loader, /content_tags\(tags\(name, slug, tag_type, people\(name, slug\)\)\)/);
  assert.match(loader, /\.eq\("status", "approved"\)/);
  assert.match(loader, /\.is\("merged_into_id", null\)/);
  assert.match(loader, /EXCLUDED_SPECIAL_ITEM_ID/);
  assert.match(loader, /\.range\(/);
  assert.match(
    data,
    /unstable_cache\(loadVideoSitemapSpecials, \["video-sitemap-specials-v1"\], \{\s*revalidate: PUBLIC_REVALIDATE_SECONDS,\s*tags: \[CATALOG_CACHE_TAG\],/,
  );

  const page = source("../app/specjale/[slug]/page.tsx");
  assert.match(page, /videoId,/);
  assert.match(page, /specialSchemaDescription\(/);
  assert.match(page, /YoutubeClickToLoad/);
  assert.doesNotMatch(page, /<iframe/);
  assert.doesNotMatch(page, /youtube\.com\/embed/);
  const slugger = source("./ensure-special-slug.ts");
  assert.match(slugger, /revalidatePath\("\/sitemap-video\.xml"\)/);
});
