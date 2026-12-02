import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { PROFILE_TOUR_COUNT_CAP } from "./events.ts";

test("profile tour count reads one person's dates and does not scan the catalog", () => {
  assert.ok(PROFILE_TOUR_COUNT_CAP >= 50);
  const data = readFileSync(new URL("./data.ts", import.meta.url), "utf8");
  const start = data.indexOf("export async function countUpcomingEventsForPerson(");
  assert.ok(start > 0);
  const next = data.indexOf("\nexport async function ", start + 10);
  const fn = data.slice(start, next === -1 ? undefined : next);
  const helperStart = data.indexOf("const BILLED_EVENT_STAMPS");
  assert.ok(helperStart > 0 && helperStart < start);
  const helper = data.slice(helperStart, start);

  assert.match(fn, /listedRowsForPersonMatch\(now, PROFILE_TOUR_COUNT_CAP, \{ personId \}\)/);
  assert.match(fn, /mergeTourEvents\(rowsToTourEvents\(rows\)\)/);
  assert.doesNotMatch(fn, /withCoPerformers|getTrasyListing|listUpcomingFacets|FACET_/);
  assert.doesNotMatch(fn, /SERVICE/);
  assert.match(helper, /\.eq\("person_id", personId\)/);
  assert.match(helper, /\.eq\("event_people\.person_id", personId\)/);
  assert.match(helper, /event_people!inner\(person_id\)/);
  assert.match(helper, /\.gte\("starts_at", now\.toISOString\(\)\)/);
  assert.match(helper, /\.in\("status", \[\.\.\.LISTED_EVENT_STATUSES\]\)/);
  assert.match(helper, /\.order\("starts_at", \{ ascending: true \}\)/);
  assert.match(helper, /\.order\("id", \{ ascending: true \}\)/);
  assert.match(helper, /\.limit\(limit\)/);
  assert.doesNotMatch(helper, /SERVICE/);
  assert.match(data, /from "@\/lib\/supabase"/);
  assert.doesNotMatch(data, /export async function getUpcomingEventsForPerson\(/);
});

test("standuper profile links to filtered trasy and scrolls one row per category", () => {
  const page = readFileSync(new URL("../app/standuper/[slug]/page.tsx", import.meta.url), "utf8");
  const section = readFileSync(new URL("../app/standuper/[slug]/ProfileTour.tsx", import.meta.url), "utf8");

  assert.match(page, /countUpcomingEventsForPerson\(person\.id, now\)/);
  // 23.11 the profile was only the Trasy button. SEO-27 (UX note 30.11, point 1)
  // adds the compact date list under that button; this task is the acceptance.
  const tourAt = page.indexOf("<ProfileTour");
  const tourEnd = page.indexOf("/>", tourAt);
  const tour = page.slice(tourAt, tourEnd);
  assert.match(tour, /slug=\{person\.slug\}/);
  assert.match(tour, /name=\{personName\}/);
  assert.match(tour, /count=\{tourCount\}/);
  assert.match(tour, /dates=\{tourDates\.map\(upcomingDateFromTourEvent\)\}/);
  assert.match(page, /listUpcomingDatesForPerson\(person\.id, now, PROFILE_TOUR_COUNT_CAP\)/);
  assert.match(page, /personPageGraph/);
  assert.doesNotMatch(page, /eventPageGraph|eventNode/);
  const rowsAt = page.indexOf("blocks.map");
  const standuperkiAt = page.indexOf("Zobacz też inne standuperki");
  assert.ok(tourAt > 0 && standuperkiAt > tourAt && rowsAt > tourAt);
  assert.match(page, /profileCountLabel\(videoCount, formatCount\)/);
  assert.match(page, /profileVideoCount\(blocks\)/);
  assert.match(page, /buildProfileBlocks\(/);
  assert.match(page, /const personPromise = getPersonBySlug\(slug\)/);
  assert.match(page, /const itemsPromise = getItemsByPersonSlug\(slug, 999\)/);
  assert.equal(page.match(/getItemsByPersonSlug\(/g)?.length, 1);
  assert.match(page, /Promise\.all\(\[/);
  assert.doesNotMatch(page, /getTrasyListing|getUpcomingEventsForPerson|ProgramCatalog/);
  assert.match(page, /<SectionHead/);
  assert.match(page, /Poka\\u017c wszystkie \\u2192/);
  assert.match(page, /categoryBrowseHref\(block\.listingPath, \{ osoba: person\.slug \}\)/);
  assert.match(page, /<ScrollRow items=\{block\.items\} \/>/);
  assert.doesNotMatch(page, /showCategoryBadge/);
  assert.match(page, /<FormatCard/);
  assert.match(page, /snap-x snap-mandatory/);

  assert.match(section, /profileTourLabel\(count\)/);
  assert.match(section, /if \(!label\) return null/);
  assert.match(section, /trasyHref\(\{ osoba: slug \}\)/);
  assert.match(section, /\{label\}/);
  const buttonAt = section.indexOf("<Link");
  const listAt = section.indexOf("<UpcomingDatesList");
  assert.ok(buttonAt > 0 && listAt > buttonAt);
  assert.match(section, /profileUpcomingDates\(dates, count\)/);
  assert.match(section, /label="Najbliższe terminy"/);
  assert.match(section, /profileCityLinks\(dates\)/);
  assert.match(section, /Gra w miastach:/);
  const citiesAt = section.indexOf("Gra w miastach:");
  assert.ok(citiesAt > listAt);
  assert.doesNotMatch(section, /formatEventWhen|formatRelativeWhen|Bilety|bilety|TourRow|events\.map|Wszystkie terminy/);
});
