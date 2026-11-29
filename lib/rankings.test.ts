import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  MIN_PERCENT_BASE,
  PENDING_RANKING_MESSAGE,
  dedupeByExternalId,
  describeViewsWindow,
  isWithinPastDays,
  parseRankingQuery,
  legacyRankingRedirect,
  percentHeading,
  qualifiesForPeopleViews,
  RANKING_CACHE_KEY,
  attachSpecialPrograms,
  rankPeopleBySpecials,
  rankPeopleByViews,
  rankShows,
  rankingHref,
  topByViewCount,
  viewsWindowPhrase,
  HOME_RANKING_CHIP_LABELS,
  RANKING_IDS,
  homeRankingLabel,
  homeRankingSeeAllHref,
  selectHomeRanking,
  weeklyHeading,
} from "./rankings.ts";

const today = "2026-11-21";

test("the weekly window shrinks to the snapshot dates that exist", () => {
  assert.deepEqual(describeViewsWindow(["2026-11-21"], today), {
    windowDays: 1,
    snapshotDays: 1,
    ready: false,
  });
  assert.deepEqual(describeViewsWindow(["2026-11-20", "2026-11-21"], today), {
    windowDays: 2,
    snapshotDays: 2,
    ready: true,
  });
  assert.deepEqual(
    describeViewsWindow(["2026-11-15", "2026-11-18", "2026-11-21"], today),
    { windowDays: 7, snapshotDays: 3, ready: true },
  );
  assert.deepEqual(describeViewsWindow(["2026-11-01", "2026-11-21"], today), {
    windowDays: 1,
    snapshotDays: 1,
    ready: false,
  });
});

test("window phrase follows the Polish day forms used on the page", () => {
  assert.equal(viewsWindowPhrase(1), "za ostatni dzie\u0144");
  assert.equal(viewsWindowPhrase(2), "za ostatnie 2 dni");
  assert.equal(viewsWindowPhrase(7), "za ostatnie 7 dni");
  assert.equal(weeklyHeading(3, true), "Hity tygodnia za ostatnie 3 dni");
  assert.equal(weeklyHeading(1, false), "Hity tygodnia");
  assert.equal(percentHeading(2, true), "Trenduj\u0105ce za ostatnie 2 dni");
  assert.equal(percentHeading(1, false), "Trenduj\u0105ce");
  assert.equal(PENDING_RANKING_MESSAGE, "Ranking ruszy jutro.");
});

test("ranking query defaults to weekly hits and keeps a valid year", () => {
  const now = new Date("2026-11-21T12:00:00.000Z");
  assert.deepEqual(parseRankingQuery({}, now), { ranking: "hity", scope: "all", year: 2026 });
  assert.deepEqual(parseRankingQuery({ ranking: "nope", zakres: "standup", rok: "2018" }, now), {
    ranking: "hity",
    scope: "standup_special",
    year: 2018,
  });
  assert.deepEqual(parseRankingQuery({ ranking: "specjale", rok: "1990" }, now).ranking, "specjale");
  assert.equal(parseRankingQuery({ rok: "1800" }, now).year, 2026);
  assert.equal(parseRankingQuery({ ranking: "zyskujace" }, now).ranking, "trendujace");
  assert.equal(parseRankingQuery({ ranking: "trendujace" }, now).ranking, "trendujace");
  assert.equal(legacyRankingRedirect({ ranking: "zyskujace" }, now), "/rankingi?ranking=trendujace");
  assert.equal(legacyRankingRedirect({ ranking: "trendujace" }, now), null);
  assert.equal(legacyRankingRedirect({}, now), null);
  assert.equal(rankingHref({ ranking: "trendujace" }, 2026), "/rankingi?ranking=trendujace");
  assert.equal(rankingHref({ ranking: "hity", scope: "all" }, 2026), "/rankingi");
  assert.equal(
    rankingHref({ ranking: "hity", scope: "standup_special" }, 2026),
    "/rankingi?zakres=standup",
  );
  assert.equal(rankingHref({ ranking: "specjale", year: 2026 }, 2026), "/rankingi?ranking=specjale");
  assert.equal(
    rankingHref({ ranking: "specjale", year: 2018 }, 2026),
    "/rankingi?ranking=specjale&rok=2018",
  );
});

test("external ids collapse to the higher view count", () => {
  const rows = topByViewCount([
    { id: 2, externalId: "abc", viewCount: 10 },
    { id: 1, externalId: "abc", viewCount: 50 },
    { id: 3, externalId: "  ", viewCount: 5 },
    { id: 4, externalId: null, viewCount: 40 },
  ], 10);
  assert.deepEqual(rows.map((row) => row.id), [1, 4, 3]);
  assert.equal(dedupeByExternalId([
    { id: 9, externalId: "same", viewCount: 3 },
    { id: 8, externalId: "same", viewCount: 3 },
  ])[0]?.id, 8);
});

test("month membership is the last 30 days and people totals do not double-count", () => {
  const now = new Date("2026-11-21T00:00:00.000Z");
  assert.equal(isWithinPastDays("2026-10-22T00:00:00.000Z", now, 30), true);
  assert.equal(isWithinPastDays("2026-10-21T00:00:00.000Z", now, 30), false);
  const person = { id: 1, name: "Ala", slug: "ala", photoUrl: null };
  const ranked = rankPeopleByViews([
    { id: 10, viewCount: 100, people: [person, person] },
    { id: 11, viewCount: 40, people: [person, { id: 2, name: "Bar", slug: "bar", photoUrl: null }] },
  ], 10);
  assert.equal(ranked[0]?.viewCount, 140);
  assert.equal(ranked[0]?.titleCount, 2);
  assert.equal(ranked[1]?.viewCount, 40);
  assert.equal(qualifiesForPeopleViews({
    contentType: "video",
    categorySlug: "wywiady",
    viewCount: 10,
    isSpecial: true,
  }), true);
  assert.equal(qualifiesForPeopleViews({
    contentType: "short",
    categorySlug: "standup",
    viewCount: 10,
    isSpecial: false,
  }), false);
  assert.equal(MIN_PERCENT_BASE, 20_000);
});

test("specials and shows sort by the public totals", () => {
  const ala = { id: 1, name: "Ala", slug: "ala", photoUrl: null };
  const bar = { id: 2, name: "Bar", slug: "bar", photoUrl: null };
  const specials = rankPeopleBySpecials([
    { id: 1, people: [ala] },
    { id: 2, people: [ala, bar] },
  ], 10);
  assert.equal(specials[0]?.specialCount, 2);
  assert.equal(specials[1]?.slug, "bar");
  const paczes = { id: 7, name: "Pacze\u015b", slug: "rafal-paczes", photoUrl: null };
  const benshi = rankPeopleBySpecials([
    { id: 18, title: "Rafa\u0142 Pacze\u015b - \"Nowa Kuchnia\" (program BENSHI 1/5)", showId: null, publishedAt: "2025-07-11T13:01:34Z", people: [paczes] },
    { id: 17, title: "Rafa\u0142 Pacze\u015b - \"Kamper\" (program BENSHI 2/5)", showId: null, publishedAt: "2025-07-11T13:02:04Z", people: [paczes] },
    { id: 19, title: "Rafa\u0142 Pacze\u015b - \"Czarna\" (program BENSHI 3/5)", showId: null, publishedAt: "2025-07-11T13:00:55Z", people: [paczes] },
    { id: 21, title: "Rafa\u0142 Pacze\u015b - \"Gortat\" (program BENSHI 4/5)", showId: null, publishedAt: "2025-07-11T13:00:11Z", people: [paczes] },
    { id: 20, title: "Rafa\u0142 Pacze\u015b - \"Restauracja, Pandemia, MC Duda\" (program BENSHI 5/5)", showId: null, publishedAt: "2025-07-11T13:00:23Z", people: [paczes] },
    { id: 946, title: "Rafa\u0142 Pacze\u015b - \"BANG\" (2018) (ca\u0142e nagranie)", showId: null, publishedAt: "2018-05-14T00:00:00Z", people: [paczes] },
  ], 10);
  assert.equal(benshi[0]?.specialCount, 2);
  assert.deepEqual(benshi[0]?.programs.find((program) => program.name === "Benshi")?.parts.map((part) => part.partNumber), [1, 2, 3, 4, 5]);
  const attached = attachSpecialPrograms(
    [{ id: paczes.id, name: paczes.name, slug: paczes.slug, specialCount: 8 }],
    benshi,
  );
  assert.equal(attached[0]?.specialCount, 8);
  assert.deepEqual(
    attached[0]?.programs?.find((program) => program.name === "Benshi")?.parts.map((part) => part.partNumber),
    [1, 2, 3, 4, 5],
  );
  assert.equal(RANKING_CACHE_KEY, "ranking-page-v2");
  const shows = rankShows(
    [
      { id: 1, showId: 7, viewCount: 10, publishedAt: "2020-01-01T00:00:00.000Z", thumbnailUrl: "old", durationSeconds: 1 },
      { id: 2, showId: 7, viewCount: null, publishedAt: "2024-01-01T00:00:00.000Z", thumbnailUrl: "new", durationSeconds: 9 },
      { id: 3, showId: 8, viewCount: 100, publishedAt: null, thumbnailUrl: null, durationSeconds: null },
    ],
    [
      { id: 7, name: "Wahanie", slug: "wahanie", isActive: true },
      { id: 8, name: "Ciche", slug: "ciche", isActive: false },
    ],
    10,
  );
  assert.equal(shows.length, 1);
  assert.equal(shows[0]?.viewCount, 10);
  assert.equal(shows[0]?.episodeCount, 2);
  assert.equal(shows[0]?.thumbnailUrl, "new");
});

test("home ranking stays on the page and falls back to classics", () => {
  assert.equal(selectHomeRanking({ pending: false, entryCount: 4 }), "hity");
  assert.equal(selectHomeRanking({ pending: true, entryCount: 0 }), "klasyki");
  assert.equal(selectHomeRanking({ pending: true, entryCount: 4 }), "klasyki");
  assert.equal(selectHomeRanking({ pending: false, entryCount: 0 }), "klasyki");
  assert.equal(homeRankingLabel("hity", "Hity tygodnia za ostatnie 7 dni"), "Hity tygodnia za ostatnie 7 dni");
  assert.equal(homeRankingLabel("klasyki", "  "), "Klasyki wszech czas\u00f3w");
  assert.equal(homeRankingLabel("klasyki", "Klasyki wszech czas\u00f3w"), "Klasyki wszech czas\u00f3w");

  assert.deepEqual(
    RANKING_IDS.map((id) => HOME_RANKING_CHIP_LABELS[id]),
    [
      "Hity tygodnia",
      "Trenduj\u0105ce",
      "Klasyki",
      "Nowo\u015bci miesi\u0105ca",
      "Top specjali roku",
      "Standuperzy",
      "Pe\u0142ne programy",
      "Top format\u00f3w",
    ],
  );
  assert.equal(homeRankingSeeAllHref("hity"), "/rankingi?ranking=hity");
  assert.equal(homeRankingSeeAllHref("klasyki"), "/rankingi?ranking=klasyki");
  assert.equal(homeRankingSeeAllHref("formaty"), "/rankingi?ranking=formaty");
  assert.equal(homeRankingSeeAllHref("trendujace"), "/rankingi?ranking=trendujace");

  const home = readFileSync(new URL("../app/page.tsx", import.meta.url), "utf8");
  const section = readFileSync(new URL("../app/components/HomeRankings.tsx", import.meta.url), "utf8");
  const board = readFileSync(new URL("../app/components/HomeRankingBoard.tsx", import.meta.url), "utf8");
  const data = readFileSync(new URL("./rankings-data.ts", import.meta.url), "utf8");
  const nostalgia = home.indexOf("<HomeNostalgia");
  const rankings = home.indexOf("<HomeRankings");
  assert.ok(nostalgia > 0 && rankings > nostalgia);
  assert.equal(rankings, home.lastIndexOf("<Home"));
  assert.doesNotMatch(home, /HomeWeeklyHits/);
  assert.match(section, /className="band"/);
  assert.match(section, /selectHomeRanking/);
  assert.match(section, /getHomeRankingBoards/);
  assert.doesNotMatch(section, /return null/);
  assert.match(board, /title="Rankingi"/);
  assert.match(board, /role="tablist"/);
  assert.match(board, /Zobacz wszystkie/);
  assert.match(board, /homeRankingSeeAllHref\(selected\)/);
  assert.match(board, /<RankingCards entries=\{board\.entries\} layout="strip" \/>/);
  assert.match(board, /RankingPeople/);
  assert.match(board, /RankingShows/);
  assert.match(data, /ranking_people_specials/);
  assert.match(data, /fallbackPeopleSpecials/);
  assert.match(data, /attachSpecialPrograms/);
  assert.match(data, /RANKING_CACHE_KEY/);
  assert.doesNotMatch(data, /\["ranking-page"\]/);
  assert.match(data, /export async function getHomeRankingBoards/);
  assert.match(data, /RANKING_IDS\.map/);
  assert.match(data, /selectHomeRanking/);
  assert.doesNotMatch(data, /getHomeWeeklyHits/);
});

test("nav and both pages link the new sections", () => {
  const layout = readFileSync(new URL("../app/layout.tsx", import.meta.url), "utf8");
  const ranking = readFileSync(new URL("../app/rankingi/screen.tsx", import.meta.url), "utf8");
  const nostalgia = readFileSync(new URL("../app/nostalgia/page.tsx", import.meta.url), "utf8");
  const cards = readFileSync(new URL("../app/components/RankingCards.tsx", import.meta.url), "utf8");
  assert.match(layout, /href: "\/rankingi", label: "Rankingi"/);
  assert.match(layout, /href: "\/nostalgia", label: "Nostalgia"/);
  assert.match(ranking, /Ranking ruszy jutro/);
  assert.match(ranking, /Standup i specjale/);
  assert.match(ranking, /legacyRankingRedirect/);
  assert.match(ranking, /trenduj/);
  assert.doesNotMatch(ranking, /zyskuj/i);
  const lists = readFileSync(new URL("../app/rankingi/RankingLists.tsx", import.meta.url), "utf8");
  const pending = readFileSync(new URL("../app/components/PendingLink.tsx", import.meta.url), "utf8");
  const loading = readFileSync(new URL("../app/standuper/[slug]/loading.tsx", import.meta.url), "utf8");
  const labels = readFileSync(new URL("./rankings.ts", import.meta.url), "utf8");
  assert.match(labels, /trendujace: "Trenduj/);
  assert.match(labels, /zyskujace: "trendujace"/);
  assert.doesNotMatch(labels, /Zyskuj/);
  assert.match(lists, /PendingLink/);
  assert.doesNotMatch(lists, /name\.slice\(0,\s*1\)/);
  assert.match(lists, /function personPhoto/);
  assert.match(lists, /data-link-pending/);
  assert.match(lists, /programy/);
  assert.match(pending, /useLinkStatus/);
  assert.match(pending, /prefetch=\{true\}/);
  assert.match(pending, /data-link-pending/);
  assert.match(loading, /aria-busy="true"/);
  assert.match(loading, /adowanie profilu/);
  assert.match(nostalgia, /Nostalgiczne hity/);
  assert.match(nostalgia, /czasu warszawskiego/);
  assert.doesNotMatch(nostalgia, /NostalgiaReroll/);
  assert.match(cards, /VideoModal/);
});
