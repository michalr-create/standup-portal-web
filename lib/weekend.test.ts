import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { warsawLocalToUtc } from "./events.ts";
import { buildSitemap } from "./seo.ts";
import {
  eventFallsInWeekend,
  formatWeekendRange,
  selectWeekend,
  warsawWeekendHorizon,
  warsawWeekendWindow,
  weekendQueryBounds,
  weekendRangeNeedsYear,
  weekendSitemapPages,
  WEEKEND_HORIZON,
} from "./weekend.ts";

function at(year: number, month: number, day: number, hour = 0, minute = 0, second = 0, ms = 0): Date {
  const date = warsawLocalToUtc(year, month, day, hour, minute, second);
  if (ms) date.setTime(date.getTime() + ms);
  return date;
}

const WEDNESDAY = at(2026, 12, 2, 12, 0, 0);

test("Wednesday 2 Dec 2026 names Friday–Sunday 4–6 December, eight weekends out", () => {
  const window = warsawWeekendWindow(WEDNESDAY);
  assert.equal(window.index, 0);
  assert.equal(window.friday, "2026-12-04");
  assert.equal(window.sunday, "2026-12-06");
  assert.equal(window.start.toISOString(), "2026-12-03T23:00:00.000Z");
  assert.equal(window.end.toISOString(), "2026-12-06T22:59:59.995Z");
  assert.equal(formatWeekendRange(window), "4\u20136 grudnia");

  const horizon = warsawWeekendHorizon(WEDNESDAY);
  assert.equal(horizon.length, WEEKEND_HORIZON);
  assert.deepEqual(
    horizon.map((item) => [item.friday, item.sunday]),
    [
      ["2026-12-04", "2026-12-06"],
      ["2026-12-11", "2026-12-13"],
      ["2026-12-18", "2026-12-20"],
      ["2026-12-25", "2026-12-27"],
      ["2027-01-01", "2027-01-03"],
      ["2027-01-08", "2027-01-10"],
      ["2027-01-15", "2027-01-17"],
      ["2027-01-22", "2027-01-24"],
    ],
  );
  const bounds = weekendQueryBounds(WEDNESDAY);
  assert.equal(bounds.start.toISOString(), window.start.toISOString());
  assert.equal(bounds.endExclusive.toISOString(), "2027-01-24T23:00:00.000Z");
});

test("midnight edges: Thursday stays on the coming weekend, Friday opens it, Sunday 23:59 stays, Monday moves on", () => {
  const thursday = at(2026, 12, 3, 23, 59, 59, 995);
  assert.equal(warsawWeekendWindow(thursday).friday, "2026-12-04");

  const friday = at(2026, 12, 4, 0, 0, 0);
  const current = warsawWeekendWindow(friday);
  assert.equal(current.friday, "2026-12-04");
  assert.equal(current.start.getTime(), friday.getTime());
  assert.equal(eventFallsInWeekend(friday.toISOString(), current), true);

  const sundayEnd = at(2026, 12, 6, 23, 59, 59, 995);
  assert.equal(warsawWeekendWindow(sundayEnd).friday, "2026-12-04");
  assert.equal(eventFallsInWeekend(sundayEnd.toISOString(), current), true);

  const justAfter = at(2026, 12, 6, 23, 59, 59, 996);
  assert.equal(warsawWeekendWindow(justAfter).friday, "2026-12-04");
  assert.equal(eventFallsInWeekend(justAfter.toISOString(), current), false);

  const monday = at(2026, 12, 7, 0, 0, 0);
  const next = warsawWeekendWindow(monday);
  assert.equal(next.friday, "2026-12-11");
  assert.equal(next.sunday, "2026-12-13");
  assert.equal(eventFallsInWeekend(sundayEnd.toISOString(), next), false);
});

test("spring and autumn clock changes keep Friday 00:00 and Sunday 23:59:59.995 in Warsaw", () => {
  const springSaturday = at(2026, 3, 28, 15, 0, 0);
  const spring = warsawWeekendWindow(springSaturday);
  assert.equal(spring.friday, "2026-03-27");
  assert.equal(spring.sunday, "2026-03-29");
  assert.equal(spring.start.toISOString(), "2026-03-26T23:00:00.000Z");
  assert.equal(spring.end.toISOString(), "2026-03-29T21:59:59.995Z");

  const afterSpring = at(2026, 3, 30, 0, 0, 0);
  const april = warsawWeekendWindow(afterSpring);
  assert.equal(april.friday, "2026-04-03");
  assert.equal(april.start.toISOString(), "2026-04-02T22:00:00.000Z");
  assert.equal(april.end.toISOString(), "2026-04-05T21:59:59.995Z");

  const autumnSaturday = at(2026, 10, 24, 15, 0, 0);
  const autumn = warsawWeekendWindow(autumnSaturday);
  assert.equal(autumn.friday, "2026-10-23");
  assert.equal(autumn.sunday, "2026-10-25");
  assert.equal(autumn.start.toISOString(), "2026-10-22T22:00:00.000Z");
  assert.equal(autumn.end.toISOString(), "2026-10-25T22:59:59.995Z");

  const afterAutumn = at(2026, 10, 26, 0, 0, 0);
  const nextAutumn = warsawWeekendWindow(afterAutumn);
  assert.equal(nextAutumn.friday, "2026-10-30");
  assert.equal(nextAutumn.sunday, "2026-11-01");
  assert.equal(nextAutumn.start.toISOString(), "2026-10-29T23:00:00.000Z");
  assert.equal(nextAutumn.end.toISOString(), "2026-11-01T22:59:59.995Z");
});

test("the show's Warsaw day decides the window, not the UTC date", () => {
  const weekend = warsawWeekendWindow(WEDNESDAY);
  assert.equal(eventFallsInWeekend("2026-12-03T23:30:00.000Z", weekend), true);
  assert.equal(eventFallsInWeekend("2026-12-06T22:30:00.000Z", weekend), true);
  assert.equal(eventFallsInWeekend("2026-12-06T23:30:00.000Z", weekend), false);
  assert.equal(eventFallsInWeekend("not-a-date", weekend), false);
});

test("an empty weekend moves to the next non-empty one inside eight weeks, and stops there", () => {
  const fridayNight = at(2026, 12, 4, 20, 0, 0).toISOString();
  const thursdayNight = at(2026, 12, 3, 20, 0, 0).toISOString();
  const saturdayAfternoon = at(2026, 12, 5, 15, 0, 0);
  const kept = selectWeekend(saturdayAfternoon, [{ id: 2, starts_at: fridayNight }, { id: 1, starts_at: thursdayNight }]);
  assert.equal(kept?.kind, "this");
  assert.deepEqual(kept?.events.map((event) => event.id), [2]);

  assert.equal(selectWeekend(WEDNESDAY, [{ id: 9, starts_at: thursdayNight }]), null);

  const january = at(2027, 1, 16, 19, 0, 0).toISOString();
  const later = selectWeekend(WEDNESDAY, [{ id: 4, starts_at: january }]);
  assert.equal(later?.kind, "later");
  assert.equal(later?.window.friday, "2027-01-15");
  assert.equal(later?.window.sunday, "2027-01-17");
  assert.equal(formatWeekendRange(later!.window), "15\u201317 stycznia");
  assert.equal(weekendRangeNeedsYear(WEDNESDAY, later!.window), true);

  const ninth = at(2027, 1, 30, 19, 0, 0).toISOString();
  assert.equal(selectWeekend(WEDNESDAY, [{ id: 8, starts_at: ninth }]), null);

  const sameYear = warsawWeekendWindow(at(2027, 1, 6, 12, 0, 0));
  assert.equal(weekendRangeNeedsYear(at(2027, 1, 6, 12, 0, 0), sameYear), false);
});

test("sitemap rows keep indexable cities and drop an empty horizon", () => {
  const show = at(2026, 12, 4, 19, 0, 0).toISOString();
  const pages = weekendSitemapPages(WEDNESDAY, [
    { slug: "zielona-gora", ok: true, events: [{ starts_at: at(2026, 12, 3, 19, 0, 0).toISOString() }] },
    { slug: "warszawa", ok: true, events: [{ starts_at: show }] },
    { slug: "warszawa", ok: true, events: [{ starts_at: show }] },
    { slug: "not-a-city", ok: true, events: [{ starts_at: show }] },
    { slug: "krakow", ok: false, events: [] },
  ]);
  assert.deepEqual(
    pages.map((page) => page.slug),
    ["krakow", "warszawa"],
  );
  assert.equal(pages.find((page) => page.slug === "warszawa")?.lastModified, show);
  assert.equal(pages.find((page) => page.slug === "krakow")?.lastModified, undefined);

  const absent = buildSitemap([], []);
  assert.equal(absent.some((entry) => entry.url.includes("/weekend")), false);

  const entries = buildSitemap([], [], [], [], [
    { slug: "warszawa", lastModified: show },
    { slug: "warszawa", lastModified: show },
    { slug: "nope" },
  ]);
  const weekend = entries.filter((entry) => entry.url.includes("/weekend"));
  assert.deepEqual(weekend.map((entry) => entry.url), ["https://parska.pl/trasy/warszawa/weekend"]);
  assert.equal(weekend[0]?.changeFrequency, "weekly");
  assert.equal(weekend[0]?.priority, 0.7);
  assert.equal(weekend[0]?.lastModified, show);
  assert.equal(entries.some((entry) => entry.url.endsWith("/trasy/warszawa")), true);
  assert.equal(entries.some((entry) => entry.url.includes("zielona-gora/weekend")), false);
});

test("the route, the city line and the sitemap are wired, and the homepage is not", () => {
  const page = readFileSync(new URL("../app/trasy/[miasto]/weekend/page.tsx", import.meta.url), "utf8");
  const city = readFileSync(new URL("../app/trasy/[miasto]/screen.tsx", import.meta.url), "utf8");
  const home = readFileSync(new URL("../app/page.tsx", import.meta.url), "utf8");
  const sitemap = readFileSync(new URL("../app/sitemap.ts", import.meta.url), "utf8");
  const data = readFileSync(new URL("./data.ts", import.meta.url), "utf8");
  const scanStart = data.indexOf("async function scanListedEventsInRange");
  const scanEnd = data.indexOf("const cityWeekendEventsCached", scanStart);
  const scan = data.slice(scanStart, scanEnd);

  assert.match(page, /revalidate = 1800/);
  assert.match(page, /generateStaticParams/);
  assert.match(page, /CITY_LANDINGS/);
  assert.match(page, /<EventCard /);
  assert.match(page, /<Breadcrumbs/);
  assert.match(page, /lastItemClassName="whitespace-nowrap"/);
  assert.match(page, /weekendPageGraph/);
  assert.match(page, /listName: h1/);
  assert.match(page, /Szukasz open micu\?/);
  assert.doesNotMatch(page, /grid-cols|TrasyFilters|<Pager/);
  assert.doesNotMatch(page, /analytics|revalidatePath|revalidateTag/);
  assert.equal(page.match(/<Link /g)?.length, 2);
  const h1Start = page.indexOf("<h1");
  const h1End = page.indexOf("</h1>", h1Start);
  const h1 = page.slice(h1Start, h1End);
  assert.match(h1, /<WeekendH1Text/);
  assert.match(h1, /text=\{h1\}/);
  assert.match(h1, /view\.kind === "later" \? formatWeekendRange\(view\.window, false\) : null/);
  assert.match(h1, /<span className="dot-accent">\.<\/span>\s*$/);

  assert.match(city, /revalidate = 1800/);
  assert.match(city, /weekendPick \? weekendCityLinkLine/);
  assert.equal(city.match(/weekendCityLinkLine/g)?.length, 2);
  const h1Close = city.indexOf("</h1>");
  const linkAt = city.indexOf("{weekendLink ? (");
  const leadAt = city.indexOf("{leadLinked.map");
  assert.ok(h1Close !== -1 && linkAt > h1Close && leadAt > linkAt);
  assert.equal(city.match(/\{weekendLink \? \(/g)?.length, 1);
  assert.equal(city.match(/<Link href=\{weekendLink\.href\}/g)?.length, 1);
  assert.match(city, /const weekendLink = weekendPick \? weekendCityLinkLine\(city, weekendPick\) : null/);
  assert.equal(selectWeekend(WEDNESDAY, []), null);
  assert.doesNotMatch(home, /\/weekend/);
  assert.match(sitemap, /listIndexableWeekendPages\(now\)/);
  assert.match(sitemap, /weekendPages/);
  assert.doesNotMatch(sitemap, /revalidatePath|revalidateTag/);

  assert.match(scan, /\.eq\("city", cityName\)/);
  assert.match(scan, /\.gte\("starts_at", startIso\)/);
  assert.match(scan, /\.lt\("starts_at", endIso\)/);
  assert.match(scan, /LISTED_EVENT_STATUSES/);
  assert.doesNotMatch(scan, /upcomingBounds|new Date\(\)/);
  assert.match(data, /tags: \[CATALOG_CACHE_TAG\]/);
  assert.match(data, /revalidate: SCHEDULE_REVALIDATE_SECONDS/);
});
