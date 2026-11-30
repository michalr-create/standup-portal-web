import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { planDuplicateMerges } from "./events/dedupe.ts";
import { artistUrls, ebiletPosterUrl, parseArtistPage } from "./events/ebilet.ts";
import { goingPosterUrl, goingSearchBody, hitToShow } from "./events/going.ts";
import { canonicalPosterUrl, extractListingPosters, extractPosterUrl, parseEventHtml, parseListingEvents } from "./events/kupbilecik.ts";
import { posterForStorage } from "./events/posters.ts";
import { assignOpenMic, isOpenMic, mapTicketStatus, phraseMatch } from "./events/open-mic-cycles.ts";
import { PeopleMatcher } from "./events/people-match.ts";
import { warsawParts } from "./events/parsing.ts";
import { INACTIVE_PROVIDERS, planShow, type EventDraft } from "./events/plan.ts";
import { providerBase } from "./events/external-ids.ts";
import { decideItem, learnPatterns, type EpisodeExample, type IngestContext, type ShowRef } from "./ingest-decisions.ts";
import { fetchFeedConditional, newFeedItems, parseYoutubeFeed, rssCatchupGap, type FeedItem } from "./rss-feed.ts";
import { fetchYoutubeInsertFields, parseIso8601Duration, parseViewCount, resetYoutubeKeyWarning } from "./youtube-fields.ts";
import { isShortRow, selectRefreshTargets, snapshotRows } from "./youtube-views.ts";

const VIDEO_A = "abcdefghijk";
const VIDEO_B = "dQw4w9WgXcQ";

test("parses YouTube ISO durations and does not invent unreadable ones", () => {
  assert.equal(parseIso8601Duration("PT1H2M3S"), 3723);
  assert.equal(parseIso8601Duration("PT5M30S"), 330);
  assert.equal(parseIso8601Duration("PT45S"), 45);
  assert.equal(parseIso8601Duration("PT1H"), 3600);
  assert.equal(parseIso8601Duration("PT2M"), 120);
  assert.equal(parseIso8601Duration("PT0S"), 0);
  assert.equal(parseIso8601Duration("P1DT2H3M4S"), 93784);
  assert.equal(parseIso8601Duration("  PT5S  "), 5);
  for (const value of ["", "PT", "P1D", "PT1.5S", "not-a-duration", null, 90, "PT600000H"]) {
    assert.equal(parseIso8601Duration(value), null, String(value));
  }
});

test("parses view counts and drops values that cannot be stored", () => {
  assert.equal(parseViewCount("0"), 0);
  assert.equal(parseViewCount("1200"), 1200);
  assert.equal(parseViewCount(" 42 "), 42);
  assert.equal(parseViewCount(42), 42);
  for (const value of ["", "nope", null, 1.5, true, false, "-1", -1, "1_000", "1,000", "9223372036854775808"]) {
    assert.equal(parseViewCount(value), null, String(value));
  }
});

test("videos.list batches contentDetails and statistics and hides the API key", async () => {
  resetYoutubeKeyWarning();
  const ids = Array.from({ length: 51 }, (_, index) => `vid${String(index).padStart(8, "0")}`);
  const calls: string[] = [];
  const logs: string[] = [];
  process.env.YOUTUBE_API_KEY = "test-youtube-key";
  const fields = await fetchYoutubeInsertFields(ids, async (url) => {
    calls.push(url);
    const batch = new URL(url).searchParams.get("id")!.split(",");
    const items = [{ id: batch[0], contentDetails: { duration: "PT1M1S" }, statistics: { viewCount: "1000" } }];
    if (batch.length > 1) {
      items.push({ id: batch[1], contentDetails: { duration: "PT0S" }, statistics: { viewCount: "15" } });
      items.push({ id: batch[batch.length - 1], contentDetails: { duration: "nope" }, statistics: { viewCount: "x" } });
    }
    return new Response(JSON.stringify({ items }), { status: 200 });
  }, (line) => logs.push(line));
  assert.equal(calls.length, 2);
  assert.equal(new URL(calls[0]!).searchParams.get("part"), "contentDetails,statistics");
  assert.equal(fields[ids[0]!]?.duration_seconds, 61);
  assert.equal(fields[ids[0]!]?.view_count, 1000);
  assert.equal(fields[ids[1]!]?.view_count, 15);
  assert.equal(fields[ids[1]!]?.duration_seconds, 0);
  assert.equal(fields[ids[49]!], undefined);
  assert.equal(logs.join("\n").includes("test-youtube-key"), false);
  delete process.env.YOUTUBE_API_KEY;
});

test("a failed second batch keeps fields from the first and a missing key does not call the API", async () => {
  resetYoutubeKeyWarning();
  const ids = Array.from({ length: 51 }, (_, index) => `vid${String(index).padStart(8, "0")}`);
  process.env.YOUTUBE_API_KEY = "test-youtube-key";
  const fields = await fetchYoutubeInsertFields(ids, async (url) => {
    const batch = new URL(url).searchParams.get("id")!.split(",");
    if (batch.length === 1) return new Response("nope", { status: 500 });
    return new Response(JSON.stringify({ items: [{ id: batch[0], contentDetails: { duration: "PT1S" }, statistics: { viewCount: "3" } }] }), { status: 200 });
  });
  assert.deepEqual(fields[ids[0]!], { duration_seconds: 1, view_count: 3 });
  assert.equal(fields[ids[50]!], undefined);
  delete process.env.YOUTUBE_API_KEY;
  let called = false;
  const logs: string[] = [];
  const first = await fetchYoutubeInsertFields([VIDEO_A], async () => {
    called = true;
    return new Response("{}", { status: 200 });
  }, (line) => logs.push(line));
  const second = await fetchYoutubeInsertFields([VIDEO_B], async () => new Response("{}", { status: 200 }), (line) => logs.push(line));
  assert.equal(called, false);
  assert.deepEqual(first, {});
  assert.deepEqual(second, {});
  assert.equal(logs.filter((line) => line.includes("Brak YOUTUBE_API_KEY")).length, 1);
});

test("new RSS rows stay pending unless a short or a known episode matches", () => {
  const context: IngestContext = {
    shortsCategoryId: 4,
    shows: [{ showId: 9, name: "Szopka", categoryId: 2 }],
    patterns: [],
    showDefaultPeople: { 9: [3] },
    people: [{ personId: 3, name: "Rafał Pacześ" }, { personId: 8, name: "Abelard Giza" }],
    shortFormShowIds: new Set([9]),
  };
  const episodes: EpisodeExample[] = [1, 2, 3, 4].map((n) => ({
    showId: 9,
    title: `Szopka #${n}`,
    categoryId: 2,
    publishedAt: `2026-01-0${n}`,
    personIds: [3],
    durationSeconds: 8 * 60,
    contentType: "video",
  }));
  context.patterns = learnPatterns(context.shows, episodes, context.people);
  const short = decideItem({ url: `https://www.youtube.com/shorts/${VIDEO_A}`, title: "klip", durationSeconds: 20, sourceShowId: null, sourcePersonIds: [3], context });
  assert.equal(short.status, "approved");
  assert.equal(short.contentType, "short");
  assert.equal(short.categoryId, 4);
  assert.equal(short.showId, null);
  const episode = decideItem({ url: "https://www.youtube.com/watch?v=abc", title: "Szopka #5", durationSeconds: 500, sourceShowId: 9, sourcePersonIds: [3], context });
  assert.equal(episode.status, "approved");
  assert.equal(episode.showId, 9);
  assert.equal(episode.reason, "show_pattern");
  const special = decideItem({ url: "https://www.youtube.com/watch?v=abc", title: "Szopka #6 kulisy", durationSeconds: 500, sourceShowId: 9, sourcePersonIds: [3], context });
  assert.equal(special.status, "pending");
  const pending = decideItem({ url: "https://www.youtube.com/watch?v=abc", title: "Nowy program", durationSeconds: 3600, sourceShowId: null, sourcePersonIds: [], context });
  assert.equal(pending.status, "pending");
  assert.equal(pending.reason, "pending_no_rule");
});

test("61 to 180 seconds is a short on a long-form show and can stay an episode on a short-form show", () => {
  const show: ShowRef = { showId: 9, name: "Szopka", categoryId: 2 };
  const context: IngestContext = {
    shortsCategoryId: 4,
    shows: [show],
    patterns: learnPatterns(show ? [show] : [], [1, 2, 3].map((n) => ({
      showId: 9,
      title: `Szopka #${n}`,
      categoryId: 2,
      publishedAt: `2026-02-0${n}`,
      personIds: [],
      durationSeconds: 400,
      contentType: "video",
    })), []),
    showDefaultPeople: {},
    people: [],
    shortFormShowIds: new Set([9]),
  };
  const kept = decideItem({ url: "https://youtu.be/x", title: "Szopka #9", durationSeconds: 120, sourceShowId: 9, sourcePersonIds: [], context });
  assert.equal(kept.status, "approved");
  assert.equal(kept.showId, 9);
  const longForm = { ...context, shortFormShowIds: new Set<number>() };
  const clipped = decideItem({ url: "https://youtu.be/x", title: "Szopka #9", durationSeconds: 120, sourceShowId: 9, sourcePersonIds: [], context: longForm });
  assert.equal(clipped.contentType, "short");
  assert.equal(clipped.reason, "short_up_to_3min");
});

test("YouTube RSS keeps only new ids and reports a gap when the newest 15 are all after the outage", () => {
  const xml = `<?xml version="1.0"?><feed><entry>
    <yt:videoId>${VIDEO_A}</yt:videoId><title>Bit</title>
    <link rel="alternate" href="https://www.youtube.com/watch?v=${VIDEO_A}"/>
    <published>2026-11-28T10:00:00+00:00</published>
    <media:description>opis</media:description>
  </entry><entry>
    <yt:videoId>${VIDEO_A}</yt:videoId><title>duplikat</title>
    <published>2026-11-28T10:00:00+00:00</published>
  </entry></feed>`;
  const parsed = parseYoutubeFeed(xml);
  assert.equal(parsed[0]?.externalId, VIDEO_A);
  assert.equal(parsed[0]?.description, "opis");
  assert.equal(parsed[0]?.thumbnailUrl, `https://i.ytimg.com/vi/${VIDEO_A}/hqdefault.jpg`);
  const fresh = newFeedItems(parsed, [VIDEO_A]);
  assert.equal(fresh.length, 0);
  const recent = Array.from({ length: 15 }, (_, index) => ({ publishedAt: `2026-11-${23 + (index % 5)}T00:00:00Z` })) as FeedItem[];
  assert.equal(rssCatchupGap(recent).possibleGap, true);
  const covering = [{ publishedAt: "2026-11-20T00:00:00Z" }, ...recent.slice(0, 14)] as FeedItem[];
  assert.equal(rssCatchupGap(covering).possibleGap, false);
});

test("a 304 feed response is an early exit and does not read a body", async () => {
  let bodyReads = 0;
  const result = await fetchFeedConditional("https://www.youtube.com/feeds/videos.xml?channel_id=UC", { etag: "abc" }, async (_url, init) => {
    assert.equal((init?.headers as Record<string, string>)["If-None-Match"], "abc");
    return { status: 304, headers: { get: (name: string) => (name.toLowerCase() === "etag" ? "abc" : null) }, text: async () => { throw new Error("body"); } };
  });
  assert.equal(result.notModified, true);
  if (!result.notModified) bodyReads += result.body.length;
  assert.equal(bodyReads, 0);
});

test("provider bases strip a person suffix and Bilety24 is never stored", () => {
  assert.equal(providerBase("kupbilecik", "213987"), "213987");
  assert.equal(providerBase("kupbilecik", "213987:4"), "213987");
  assert.equal(providerBase("going", "slug:2026-12-01:19:30:4"), "slug:2026-12-01:19:30");
  assert.equal(providerBase("going", "2418520:2"), "2418520");
  assert.equal(providerBase("ebilet", "artysta:2026-12-01:1930:4"), "artysta:2026-12-01:1930");
  assert.equal(INACTIVE_PROVIDERS.has("bilety24"), true);
  const skipped = planShow({
    provider: "bilety24",
    portalId: "1",
    title: "Program",
    startsAt: new Date("2026-12-01T18:00:00Z"),
    city: "Warszawa",
    venue: "Klub",
    venueAddress: null,
    priceFrom: 50,
    currency: "PLN",
    status: "on_sale",
    ticketUrl: "https://bilety24.pl/x",
    personIds: [1],
    reason: "ok",
  }, { match: () => ({ kind: "insert", gig: null }), gigs: new Map(), byCityDate: new Map(), addEvent() {}, replaceOccurrence() {} } as never, new Date("2026-11-29T00:00:00Z"));
  assert.equal(skipped.kind, "skip");
  assert.equal(skipped.drafts.length, 0);
});

test("one joint show becomes one event row with every matched person", () => {
  const planned = planShow({
    provider: "kupbilecik",
    portalId: "213987",
    title: "Wspolny program",
    startsAt: new Date("2026-12-01T18:00:00Z"),
    city: "Krakow",
    venue: "Klub",
    venueAddress: null,
    priceFrom: 70,
    currency: "PLN",
    status: "on_sale",
    ticketUrl: "https://www.kupbilecik.pl/pl/event/213987/wspolny",
    personIds: [2, 5],
    reason: "ok",
    imageUrl: "https://assets.kupbilecik.pl/img/imprezy/plakat_600x400.jpg",
  }, { match: () => ({ kind: "insert", gig: null }), gigs: new Map(), byCityDate: new Map(), addEvent() {}, replaceOccurrence() {} } as never, new Date("2026-11-29T00:00:00Z"));
  assert.equal(planned.kind, "insert");
  assert.equal(planned.drafts.length, 1);
  const draft = planned.drafts[0] as EventDraft;
  assert.deepEqual(draft.personIds, [2, 5]);
  assert.equal(draft.personId, 2);
  assert.equal(draft.externalId, "213987");
  assert.equal(draft.imageUrl, "https://assets.kupbilecik.pl/img/imprezy/plakat_600x400.jpg");
  assert.equal(planned.links.length, 1);
  assert.equal(planned.links[0]?.isPrimary, true);
});

test("an open mic title does not become a tour row, and Sumowski is not SUMO", () => {
  assert.equal(phraseMatch("Open mic w klubie"), true);
  assert.equal(isOpenMic({ title: "Rafał Sumowski", city: "Wrocław", venue: "Klub Wędrówki", url: "https://www.kupbilecik.pl/pl/event/1/sumowski" }), false);
  assert.equal(isOpenMic({ title: "SUMO stand-up", city: "Wrocław", venue: "Klub Wędrówki", url: "https://www.kupbilecik.pl/pl/event/1/sumo" }), true);
  const open = planShow({
    provider: "kupbilecik",
    portalId: "9",
    title: "Open mic Warszawa",
    startsAt: new Date("2026-12-01T18:00:00Z"),
    city: "Warszawa",
    venue: "Klub",
    venueAddress: null,
    priceFrom: null,
    currency: "PLN",
    status: "on_sale",
    ticketUrl: "https://www.kupbilecik.pl/pl/event/9/open-mic",
    personIds: [1],
    reason: "ok",
  }, { match: () => ({ kind: "insert", gig: null }) } as never, new Date("2026-11-29T00:00:00Z"));
  assert.equal(open.kind, "open_mic");
});

test("listing posters become the jpeg twin and are not fetched as a detail page", () => {
  const html = `<a href="/pl/event/213987/show"><img src="https://assets.kupbilecik.pl/img/imprezy/plakat_600x400.webp"></a>`;
  const posters = extractListingPosters(html);
  assert.equal(posters["213987"], "https://assets.kupbilecik.pl/img/imprezy/plakat_600x400.jpg");
  assert.equal(canonicalPosterUrl("https://assets.kupbilecik.pl/img/imprezy/plakat_600x400.webp"), "https://assets.kupbilecik.pl/img/imprezy/plakat_600x400.jpg");
  assert.equal(canonicalPosterUrl("https://example.com/other.jpg"), null);
});

test("Kupbilecik JSON-LD and eBilet artist links parse without a detail request", () => {
  const html = `<script type="application/ld+json">{"@type":"ItemList","itemListElement":[{"item":{"@type":"ComedyEvent","name":"Open mic","startDate":"2026-12-01T20:00:00+01:00","url":"https://www.kupbilecik.pl/pl/event/55/open-mic","location":{"name":"Klub","address":{"addressLocality":"Warszawa"}},"eventStatus":"https://schema.org/EventScheduled","offers":{"availability":"https://schema.org/InStock"}}}]}</script>`;
  const events = parseListingEvents(html);
  assert.equal(events.length, 1);
  assert.equal(events[0]?.portalId, "55");
  assert.equal(events[0]?.city, "Warszawa");
  assert.equal(mapTicketStatus(events[0]!.eventStatus, events[0]!.availability, ""), "on_sale");
  const assigned = assignOpenMic({
    title: "Rafał Sumowski",
    city: "Wrocław",
    venue: "Klub Wędrówki",
    url: "https://www.kupbilecik.pl/pl/event/1/sumowski",
    startsAt: new Date("2026-12-01T18:00:00Z"),
    cycles: [{ id: 17, city: "Wrocław", venue: "Klub Wędrówki", status: "active" }],
  });
  assert.equal(assigned.moderation, "pending");
  assert.equal(assigned.openMicId, null);
  const known = assignOpenMic({
    title: "Open mic",
    city: "Gliwice",
    venue: "Dobry Zbeer",
    url: "https://www.kupbilecik.pl/pl/event/1/open-mic",
    startsAt: new Date("2026-12-01T18:00:00Z"),
    cycles: [{ id: 34, city: "Gliwice", venue: "Dobry Zbeer", status: "active" }],
  });
  assert.equal(known.openMicId, 34);
  assert.equal(known.moderation, "approved");
  const ebilet = `<a href="/widowiska/stand-up/abelard-giza">Giza</a><a href="/miasto/warszawa">miasto</a>`;
  assert.deepEqual(artistUrls(ebilet), ["https://www.ebilet.pl/widowiska/stand-up/abelard-giza"]);
  const page = `<script type="application/ld+json">{"@type":"Event","name":"Giza","startDate":"2026-12-02T19:30:00+01:00","url":"https://www.ebilet.pl/x","location":{"name":"Klub","address":{"addressLocality":"Poznań"}},"performer":{"name":"Abelard Giza"}}</script>`;
  const matcher = new PeopleMatcher({ "abelard giza": 8 });
  const shows = parseArtistPage(page, "https://www.ebilet.pl/widowiska/stand-up/abelard-giza", matcher);
  assert.equal(shows.length, 1);
  assert.equal(shows[0]?.provider, "ebilet");
  assert.deepEqual(shows[0]?.personIds, [8]);
  const parts = warsawParts(shows[0]!.startsAt);
  assert.equal(shows[0]?.portalId, `abelard-giza:${parts.date}:${parts.compact}`);
});

test("Going hits use slug, Warsaw local time, and a numeric rundate id when one is already stored", () => {
  const matcher = new PeopleMatcher({ "kacper rucinski": 4 });
  const show = hitToShow({
    slug: "kacper-rucinski-poznan",
    name_pl: "Kacper Ruciński",
    start_date: "2026-12-03T20:00:00+01:00",
    artists_names: ["Kacper Ruciński"],
    sale_enabled: true,
    price: "80",
    caption: "Klub, Poznań",
    place_name: "Klub",
    rundate_slug: "123",
    id: 2418520,
  }, matcher);
  assert.equal(show?.provider, "going");
  assert.equal(show?.city, "Poznań");
  assert.equal(show?.status, "on_sale");
  assert.equal(show?.secondaryId, "2418520");
  assert.equal(show?.portalId.startsWith("kacper-rucinski-poznan:"), true);
  assert.deepEqual(show?.personIds, [4]);
  assert.equal(show?.imageUrl, undefined);
  assert.equal(show?.venueAddress, null);
});

test("Going thumbnails become a Cloudinary poster and placeholders are ignored", () => {
  const path = "rundate/Szuster Sp z oo/paczes-x-lotek-tour-2/lublin-styczen-2027/paczes_lotek2_810x700_anbapu";
  const poster = "https://res.cloudinary.com/dr89d8ldb/image/upload/rundate/Szuster%20Sp%20z%20oo/paczes-x-lotek-tour-2/lublin-styczen-2027/paczes_lotek2_810x700_anbapu";
  assert.equal(goingPosterUrl(path), poster);
  assert.equal(goingPosterUrl(""), null);
  assert.equal(goingPosterUrl("   "), null);
  assert.equal(goingPosterUrl("http://res.cloudinary.com/dr89d8ldb/image/upload/a.jpg"), null);
  assert.equal(goingPosterUrl("https://parska.pl/og-default.png"), null);
  assert.equal(posterForStorage(poster), poster);
  assert.equal(posterForStorage("http://assets.kupbilecik.pl/img/a.jpg"), null);
  assert.equal(posterForStorage("https://www.kupbilecik.pl/images/og-image.jpg"), null);
  assert.ok(goingSearchBody("tags_slugs:stand-up", 0).attributesToRetrieve.includes("thumbnail"));
  const matcher = new PeopleMatcher({ "rafal paczes": 4 });
  const show = hitToShow({
    slug: "paczes-x-lotek-tour-2",
    name_pl: "Pacześ x Lotek Tour 2 - Lublin",
    start_date: "2027-01-04T18:00:00Z",
    artists_names: ["Rafał Pacześ"],
    sale_enabled: true,
    price: 119,
    caption: "Hala Globus, Lublin",
    place_name: "Hala Globus",
    rundate_slug: "lublin-styczen-2027",
    id: 2410102,
    thumbnail: path,
  }, matcher);
  assert.equal(show?.imageUrl, poster);
  assert.equal(show?.venueAddress, null);
  assert.equal(show?.city, "Lublin");
});

test("eBilet uses the JSON-LD image and falls back to og:image", () => {
  const pageUrl = "https://www.ebilet.pl/widowiska/stand-up/mariusz-kalamaga";
  const jsonImage = "https://www.ebilet.pl/media/cms/media/5j2n42an/ka_amaga_656x369.webp";
  const ogImage = "https://www.ebilet.pl/media/cms/media/wnngzjs2/ka_amaga_1080x1080.webp";
  const page = `<meta property="og:image" content="${ogImage}"><script type="application/ld+json">{"@type":"Event","name":"Mariusz Kałamaga","startDate":"2026-12-19T19:00:00+01:00","url":"${pageUrl}","image":["${jsonImage}","https://www.ebilet.pl/media/other.webp"],"location":{"name":"Arka","address":{"addressLocality":"Kraków","streetAddress":"Zenona Klemensiewicza 3"}},"performer":{"name":"Mariusz Kałamaga"}}</script>`;
  const matcher = new PeopleMatcher({ "mariusz kalamaga": 3 });
  const shows = parseArtistPage(page, pageUrl, matcher);
  assert.equal(shows[0]?.imageUrl, jsonImage);
  const fallback = `<meta property="og:image" content="${ogImage}"><script type="application/ld+json">{"@type":"Event","name":"Mariusz Kałamaga","startDate":"2026-12-21T18:00:00+01:00","url":"${pageUrl}","location":{"name":"Dom Kultury","address":{"addressLocality":"Sulęcin"}},"performer":{"name":"Mariusz Kałamaga"}}</script>`;
  assert.equal(parseArtistPage(fallback, pageUrl, matcher)[0]?.imageUrl, ogImage);
  const placeholder = `<meta property="og:image" content="https://www.ebilet.pl/og-default.png"><script type="application/ld+json">{"@type":"Event","name":"Mariusz Kałamaga","startDate":"2026-12-21T18:00:00+01:00","url":"${pageUrl}","image":"https://www.ebilet.pl/images/placeholder.png","location":{"name":"Dom Kultury","address":{"addressLocality":"Sulęcin"}}}</script>`;
  assert.equal(ebiletPosterUrl(placeholder, pageUrl, { image: "https://www.ebilet.pl/images/placeholder.png" }), null);
});

test("Kupbilecik detail HTML keeps the https poster and skips a placeholder og:image", () => {
  const pageUrl = "https://www.kupbilecik.pl/pl/event/224663/choszczno/igor-kwiatkowski";
  const jpg = "https://assets.kupbilecik.pl/img/baza/7000/6782_600x400.jpg?1788767378";
  const html = `<meta property="og:image" content="https&#x3A;&#x2F;&#x2F;assets.kupbilecik.pl&#x2F;img&#x2F;baza&#x2F;7000&#x2F;6782_600x400.jpg&#x3F;1788767378"><script type="application/ld+json">{"@type":"ComedyEvent","name":"Igor Kwiatkowski","startDate":"2027-01-23T19:00:00+01:00","url":"${pageUrl}","image":"https://assets.kupbilecik.pl/img/baza/7000/6782.webp?1788767378","location":{"name":"Choszczeński Dom Kultury","address":{"addressLocality":"Choszczno"}}}</script>`;
  const show = parseEventHtml(html, pageUrl, new PeopleMatcher({}));
  assert.equal(show?.imageUrl, jpg);
  const placeholder = `<meta property="og:image" content="https://www.kupbilecik.pl/og-default.png"><script type="application/ld+json">{"@type":"ComedyEvent","name":"Igor Kwiatkowski","startDate":"2027-01-23T19:00:00+01:00","url":"${pageUrl}","image":"https://assets.kupbilecik.pl/img/baza/7000/6782_600x400.jpg","location":{"name":"Sala","address":{"addressLocality":"Choszczno"}}}</script>`;
  assert.equal(extractPosterUrl(placeholder, pageUrl), null);
  assert.equal(parseEventHtml(placeholder, pageUrl, new PeopleMatcher({}))?.imageUrl, "https://assets.kupbilecik.pl/img/baza/7000/6782_600x400.jpg");
});

test("detail HTML reads og:image and cast-split rows collapse to the bare id", () => {
  const html = `<meta property="og:image" content="https://assets.kupbilecik.pl/img/imprezy/a_600x400.jpg"><script type="application/ld+json">{"@type":"ComedyEvent","name":"Program","startDate":"2026-12-04T19:00:00+01:00","url":"https://www.kupbilecik.pl/pl/event/77/program","location":{"name":"Sala","address":{"addressLocality":"Łódź"}},"performer":[{"name":"A"},{"name":"B"}]}</script>`;
  const matcher = new PeopleMatcher({ "program": 1 });
  const show = parseEventHtml(html, "https://www.kupbilecik.pl/pl/event/77/program", matcher);
  assert.equal(show?.portalId, "77");
  assert.equal(show?.imageUrl, "https://assets.kupbilecik.pl/img/imprezy/a_600x400.jpg");
  assert.equal(show?.city, "Łódź");
  const merges = planDuplicateMerges([
    { id: 10, person_id: 1, ticket_provider: "going", external_id: "slug:2026-12-01:19:30:1", ticket_url: "https://goingapp.pl/wydarzenie/slug/1", city: "Warszawa", venue: "Klub", starts_at: "2026-12-01T18:30:00Z" },
    { id: 11, person_id: 2, ticket_provider: "going", external_id: "slug:2026-12-01:19:30:2", ticket_url: "https://goingapp.pl/wydarzenie/slug/1", city: "Warszawa", venue: "Klub", starts_at: "2026-12-01T18:30:00Z" },
  ], { 10: [1], 11: [2] });
  assert.equal(merges.length, 1);
  assert.equal(merges[0]?.keepId, 10);
  assert.deepEqual(merges[0]?.dropIds, [11]);
  assert.equal(merges[0]?.externalId, "slug:2026-12-01:19:30");
  assert.deepEqual(merges[0]?.personIds, [1, 2]);
});

test("view refresh skips Shorts and snapshots one row per item per UTC day", () => {
  const rows = [
    { id: 1, external_id: VIDEO_A, url: "https://www.youtube.com/watch?v=abcdefghijk", content_type: "video", category_id: 1, source_id: 5, status: "approved", merged_into_id: null },
    { id: 2, external_id: VIDEO_B, url: "https://www.youtube.com/shorts/dQw4w9WgXcQ", content_type: "video", category_id: 1, source_id: 5, status: "approved", merged_into_id: null },
    { id: 3, external_id: "zzzzzzzzzzz", url: "https://www.youtube.com/watch?v=zzzzzzzzzzz", content_type: "short", category_id: 4, source_id: 5, status: "approved", merged_into_id: null },
    { id: 4, external_id: "yyyyyyyyyyy", url: "https://www.youtube.com/watch?v=yyyyyyyyyyy", content_type: "video", category_id: 1, source_id: 5, status: "pending", merged_into_id: null },
  ];
  assert.equal(isShortRow(rows[1]!, 4), true);
  const selected = selectRefreshTargets(rows, [5], 4);
  assert.deepEqual(selected.selected.map((row) => row.id), [1]);
  assert.equal(selected.skippedShorts, 2);
  const snapshots = snapshotRows([[1, 10], [1, 12], [2, 3]], "2026-11-29");
  assert.deepEqual(snapshots, [
    { content_item_id: 1, captured_on: "2026-11-29", view_count: 12 },
    { content_item_id: 2, captured_on: "2026-11-29", view_count: 3 },
  ]);
});

test("catch-up titles match the show and tag the people named in them", () => {
  const shows = [
    { showId: 20, name: "Z KARTKI (Michał Leja)", categoryId: null },
    { showId: 27, name: "Daniel Midas SHOW", categoryId: 2 },
    { showId: 6, name: "Nieporozumienie (Bartosz Zalewski)", categoryId: null },
    { showId: 30, name: "10 PYTAŃ (Adam Sobaniec)", categoryId: 2 },
  ];
  const people = [
    { personId: 58, name: "Michał Leja" },
    { personId: 99, name: "Błażej Krajewski" },
    { personId: 63, name: "Daniel Midas" },
    { personId: 34, name: "Kuba Śliwka" },
    { personId: 8, name: "Bartosz Zalewski" },
    { personId: 21, name: "Mieszko Minkiewicz" },
    { personId: 87, name: "Adam Sobaniec" },
    { personId: 62, name: "Wojtek Fiedorczuk" },
    { personId: 20, name: "Cezary Ponttefski" },
    { personId: 28, name: "Karol Kopiec" },
    { personId: 11, name: "Sebastian Rejent" },
    { personId: 4, name: "Piotr Szumowski" },
  ];
  const kartki = [
    `"Z KARTKI" #60: Katarzyna Piasecka i Michał Leja | Impro Stand-up 2026`,
    `"Z KARTKI" #58: Kuba Rafalski i Michał Leja | Impro Stand-up 2026`,
    `"Z KARTKI" #54: Michał Leja i Adam Sobaniec | Impro Stand-up 2026`,
    `"Z KARTKI" #52: Michał Leja i Dawid Myśliwiec | Impro Stand-up 2026`,
    `"Z KARTKI" #51: Michał Leja i Janusz Pietruszka | Impro stand-up 2025`,
    `"Z KARTKI" #50: Michał Leja, Marcel Bieńkowski, Martyna Podwysocka | Impro stand-up 2025`,
  ].map((title, index) => ({
    showId: 20,
    title,
    categoryId: 2,
    publishedAt: `2026-08-${String(index + 1).padStart(2, "0")}`,
    personIds: [58],
    durationSeconds: 4000,
    contentType: "video",
  }));
  const midas = [
    ["2026-10-22", "MARGARETA i MOHAMED #2 | Daniel Midas | Kochaj albo wróć", 5],
    ["2026-10-17", "MARGARETA i MOHAMED #1 | Daniel Midas | Kochaj albo wróć", 5],
    ["2026-02-27", "ARESZTOWANY NA SCENIE, ale to stand-up | Daniel Midas Show #4", 2],
    ["2025-08-29", "FAME MMA, ale to STAND-UP | Daniel Midas Show #3", 2],
    ["2025-04-06", "NAJGORSZE KOMENTARZE | Daniel Midas SHOW #2", 2],
    ["2025-01-01", "Daniel Midas SHOW #1 | PRZYSZEDŁ NA RANDKĘ Z MAMĄ", 2],
  ].map(([publishedAt, title, categoryId]) => ({
    showId: 27,
    title: String(title),
    categoryId: Number(categoryId),
    publishedAt: String(publishedAt),
    personIds: [63],
    durationSeconds: 1000,
    contentType: "video",
  }));
  const nie = [
    "Nieporozumienie 109: Bartosz Młynarski feat. Bartosz Zalewski",
    "Nieporozumienie 88: Olga Drenda (Wersja Video)",
    "Nieporozumienie 108: Kuba Wu feat. Maks Rosa",
    "Nieporozumienie 87: Łukasz Kowalski (Re-up: Wersja Video)",
  ].map((title, index) => ({
    showId: 6,
    title,
    categoryId: 2,
    publishedAt: `2026-07-0${index + 1}`,
    personIds: [8],
    durationSeconds: 3000,
    contentType: "video",
  }));
  const pyt = [
    "10 PYTAŃ - Adam Sobaniec i Kacper Ruciński | Odc.10 | Stand-up 2026",
    "10 PYTAŃ - Adam Sobaniec i Ryszard Mazur | Odc.9 | Stand-up 2026",
    "10 PYTAŃ - Adam Sobaniec i Sebastian Rejent | Odc.8 | Stand-up 2026",
    "10 PYTAŃ - Adam Sobaniec i Piotr Zola Szulowski | Odc.7 | Stand-up 2026",
    "10 PYTAŃ - Adam Sobaniec i Michał Leja | Odc.6 | Stand-up 2026",
  ].map((title, index) => ({
    showId: 30,
    title,
    categoryId: 2,
    publishedAt: `2026-06-0${index + 1}`,
    personIds: [87],
    durationSeconds: 4000,
    contentType: "video",
  }));
  const patterns = learnPatterns(shows, [...kartki, ...midas, ...nie, ...pyt], people);
  const context = {
    shortsCategoryId: 4,
    shows,
    patterns,
    showDefaultPeople: {},
    people,
    shortFormShowIds: new Set<number>(),
  };
  const watch = "https://www.youtube.com/watch?v=abcdefghijk";
  const kartkiHit = decideItem({
    url: watch,
    title: '"Z KARTKI" #61: Błażej Krajewski i Michał Leja | Impro Stand-up 2026',
    durationSeconds: 4350,
    sourceShowId: null,
    sourcePersonIds: [],
    context,
  });
  assert.equal(kartkiHit.status, "approved");
  assert.equal(kartkiHit.showId, 20);
  assert.equal(kartkiHit.categoryId, 2);
  assert.deepEqual(kartkiHit.personIds, [58, 99]);

  const midasHit = decideItem({
    url: watch,
    title: "DIETY NIE DZIAŁAJĄ | Midas Show #5",
    durationSeconds: 1070,
    sourceShowId: null,
    sourcePersonIds: [],
    context,
  });
  assert.equal(midasHit.status, "approved");
  assert.equal(midasHit.reason, "show_name_tail");
  assert.equal(midasHit.showId, 27);
  assert.deepEqual(midasHit.personIds, [63]);

  const nieHit = decideItem({
    url: watch,
    title: "Nieporozumienie 89: Kuba Śliwka (Wersja Video)",
    durationSeconds: 4337,
    sourceShowId: null,
    sourcePersonIds: [8],
    context,
  });
  assert.equal(nieHit.status, "approved");
  assert.equal(nieHit.showId, 6);
  assert.deepEqual(nieHit.personIds, [8, 34]);

  const pytHit = decideItem({
    url: watch,
    title: "10 PYTAŃ - Adam Sobaniec i Mieszko Minkiewicz | Odc.11 | Stand-up 2026",
    durationSeconds: 5164,
    sourceShowId: null,
    sourcePersonIds: [],
    context,
  });
  assert.equal(pytHit.status, "approved");
  assert.equal(pytHit.showId, 30);
  assert.deepEqual(pytHit.personIds, [21, 87]);

  const shorts = [
    ["Wojciech Fiedorczuk - Służba zdrowia", 62],
    ["Cezary Ponttefski - Jazda z k******", 20],
    ["Karol Kopiec - Najlepszy seks", 28],
    ["Sebastian Rejent - Zmyłki", 11],
    ["Cezary Ponttefski - Technikum", 20],
    ["Piotrek Szumowski - Lenistwo", 4],
    ["Wojtek Fiedorczuk - Komedia bez słów", 62],
  ] as const;
  for (const [title, personId] of shorts) {
    const decision = decideItem({
      url: "https://www.youtube.com/shorts/abcdefghijk",
      title,
      durationSeconds: 50,
      sourceShowId: null,
      sourcePersonIds: [],
      context,
    });
    assert.equal(decision.status, "approved", title);
    assert.equal(decision.contentType, "short", title);
    assert.equal(decision.showId, null, title);
    assert.deepEqual(decision.personIds, [personId], title);
  }
});

test("cron routes reuse CRON_SECRET auth and keep the worker schedules", () => {
  const rss = readFileSync(new URL("../../app/api/cron/rss/route.ts", import.meta.url), "utf8");
  const events = readFileSync(new URL("../../app/api/cron/events/route.ts", import.meta.url), "utf8");
  const views = readFileSync(new URL("../../app/api/cron/youtube-views/route.ts", import.meta.url), "utf8");
  const auth = readFileSync(new URL("./cron-auth.ts", import.meta.url), "utf8");
  const cron = readFileSync(new URL("../../vercel.json", import.meta.url), "utf8");
  for (const source of [rss, events, views]) assert.match(source, /authorizeCron/);
  assert.match(rss, /invalidatePublicCatalog/);
  assert.match(events, /invalidatePublicCatalog/);
  assert.match(rss, /result\.approved > 0/);
  assert.match(auth, /CRON_SECRET/);
  assert.match(auth, /secretsMatch/);
  assert.match(auth, /x-cron-secret/);
  assert.match(cron, /\/api\/cron\/rss/);
  assert.match(cron, /\*\/15 \* \* \* \*/);
  assert.match(cron, /0 3 \* \* \*/);
  assert.match(cron, /30 4,16 \* \* \*/);
  assert.match(cron, /0 4 1,15 \* \*/);
});
