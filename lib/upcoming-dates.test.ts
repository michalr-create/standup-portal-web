import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { formatEventCardDate, formatEventWhen, formatRelativeWhen } from "./events.ts";
import {
  PROFILE_UPCOMING_MIN,
  UPCOMING_DATES_FETCH_LIMIT,
  UPCOMING_DATES_MAX_PEOPLE,
  UPCOMING_DATES_PER_PERSON,
  nearestTermText,
  nearestUpcomingDate,
  profileUpcomingDates,
  selectUpcomingDateGroups,
  upcomingDateFromTourEvent,
  type UpcomingDate,
  type UpcomingDatePerson,
} from "./upcoming-dates.ts";

const require = createRequire(import.meta.url);
const ts = require("typescript") as typeof import("typescript");
const React = require("react") as typeof import("react");
const { renderToStaticMarkup } = require("react-dom/server") as typeof import("react-dom/server");

function person(slug: string, name = slug): UpcomingDatePerson {
  return { name, slug };
}

function show(id: number, day: number, extra: Partial<UpcomingDate> = {}): UpcomingDate {
  return {
    id,
    startsAt: new Date(Date.UTC(2026, 11, day, 17, 0, 0)).toISOString(),
    city: "Pozna\u0144",
    venue: "Stary Browar",
    status: "on_sale",
    occurrenceKey: `night-${id}`,
    ...extra,
  };
}

test("the list date is the card date without a clock or dzi\u015b/jutro", () => {
  const saturday = "2026-12-05T17:00:00.000Z";
  const card = formatEventWhen(saturday);
  const listed = formatEventCardDate(saturday);
  assert.equal(listed, "sob., 5 gru");
  assert.equal(card.startsWith(listed), true);
  assert.match(card, /18:00/);
  assert.doesNotMatch(listed, /\d{2}:\d{2}|dzi\u015b|jutro/);

  const now = new Date("2026-12-05T12:00:00.000Z");
  assert.equal(formatRelativeWhen(saturday, now), "dzi\u015b");
  assert.equal(formatRelativeWhen("2026-12-06T17:00:00.000Z", now), "jutro");
  assert.doesNotMatch(formatEventCardDate(saturday), /dzi\u015b|jutro/);
  assert.doesNotMatch(formatEventCardDate("2026-12-06T17:00:00.000Z"), /dzi\u015b|jutro/);
  assert.equal(formatEventCardDate("2026-12-05T23:30:00.000Z"), "niedz., 6 gru");
  assert.equal(formatEventCardDate("not-a-date"), "");
  assert.equal(
    nearestTermText({ startsAt: saturday, city: "Pozna\u0144" }),
    "Najbli\u017cszy termin: sob., 5 gru \u00b7 Pozna\u0144",
  );
});

test("selection drops the current show, cancelled rows, and keeps sold out", () => {
  assert.equal(UPCOMING_DATES_PER_PERSON, 3);
  assert.equal(UPCOMING_DATES_MAX_PEOPLE, 2);
  assert.equal(PROFILE_UPCOMING_MIN, 2);

  const current = show(5, 5, { occurrenceKey: "viewed-night" });
  const dates = [
    show(9, 9, { status: "cancelled" }),
    show(8, 8),
    current,
    show(6, 6, { status: "sold_out" }),
    show(4, 4, { status: "cancelled", occurrenceKey: "viewed-night" }),
    show(7, 7),
    show(10, 3, { occurrenceKey: "viewed-night" }),
  ];
  const groups = selectUpcomingDateGroups([person("anna", "Anna")], { anna: dates }, {
    excludeId: current.id,
    excludeOccurrenceKey: current.occurrenceKey,
  });
  assert.deepEqual(
    groups.map((group) => group.dates.map((date) => date.id)),
    [[6, 7, 8]],
  );
  assert.equal(groups[0]?.dates[0]?.status, "sold_out");
  assert.equal(
    nearestUpcomingDate([person("anna", "Anna")], { anna: dates }, {
      excludeId: current.id,
      excludeOccurrenceKey: current.occurrenceKey,
    })?.id,
    6,
  );
});

test("joint bills are listed once and a second name still fills three unique rows", () => {
  const shared = show(1, 1, { occurrenceKey: "together" });
  const sharedCopy = show(11, 1, { occurrenceKey: "together", city: "Pozna\u0144" });
  const anna = [shared, show(2, 2), show(3, 3), show(4, 4)];
  const bartek = [sharedCopy, show(1, 1, { occurrenceKey: "together" }), show(5, 5), show(6, 6), show(7, 7)];
  const groups = selectUpcomingDateGroups(
    [person("anna", "Anna"), person("bartek", "Bartek")],
    { anna, bartek },
  );
  assert.deepEqual(
    groups.map((group) => ({ slug: group.person.slug, ids: group.dates.map((date) => date.id) })),
    [
      { slug: "anna", ids: [1, 2, 3] },
      { slug: "bartek", ids: [5, 6, 7] },
    ],
  );

  const fromRows = [
    upcomingDateFromTourEvent({
      id: 20,
      starts_at: "2026-12-01T17:00:00.000Z",
      city: "Pozna\u0144",
      venue: "A",
      status: "on_sale",
      ticket_url: "https://kupbilecik.pl/event/9?b=1",
    }),
    upcomingDateFromTourEvent({
      id: 21,
      starts_at: "2026-12-01T17:00:00.000Z",
      city: "Pozna\u0144",
      venue: "B",
      status: "on_sale",
      ticket_url: "https://going.pl/inny",
      source_ticket_url: "https://kupbilecik.pl/event/9",
    }),
  ];
  assert.equal(fromRows[0]?.occurrenceKey, fromRows[1]?.occurrenceKey);
  const collapsed = selectUpcomingDateGroups(
    [person("anna", "Anna"), person("bartek", "Bartek")],
    { anna: [fromRows[0]!], bartek: [fromRows[1]!, show(30, 12)] },
  );
  assert.deepEqual(
    collapsed.map((group) => group.dates.map((date) => date.id)),
    [[20], [30]],
  );
});

test("an event page prints at most two people and three rows, skipping empty names", () => {
  const anna = [show(1, 10), show(2, 11), show(3, 12), show(4, 13)];
  const bartek = [show(5, 14), show(6, 15), show(7, 16), show(8, 17)];
  const cela = [show(9, 1), show(10, 2), show(11, 3)];
  const groups = selectUpcomingDateGroups(
    [
      person("pusta", "   "),
      person("anna", "Anna"),
      person("nikt", "Nikt"),
      person("bartek", "Bartek"),
      person("cela", "Cela"),
    ],
    { anna, bartek, cela, nikt: [show(5, 5, { status: "cancelled" })] },
  );
  assert.equal(groups.length, 2);
  assert.deepEqual(
    groups.map((group) => group.person.slug),
    ["anna", "bartek"],
  );
  assert.deepEqual(groups[0]?.dates.map((date) => date.id), [1, 2, 3]);
  assert.deepEqual(groups[1]?.dates.map((date) => date.id), [5, 6, 7]);
  assert.equal(nearestUpcomingDate(
    [person("anna", "Anna"), person("bartek", "Bartek"), person("cela", "Cela")],
    { anna, bartek, cela },
  )?.id, 9);

  const onlyLater = selectUpcomingDateGroups(
    [person("anna", "Anna"), person("bartek", "Bartek"), person("cela", "Cela")],
    {
      anna: [show(1, 1, { occurrenceKey: "viewed" })],
      bartek,
      cela,
    },
    { excludeId: 99, excludeOccurrenceKey: "viewed" },
  );
  assert.deepEqual(
    onlyLater.map((group) => group.person.slug),
    ["bartek", "cela"],
  );
});

test("the profile list stays hidden under two future shows and caps at three", () => {
  const dates = [show(3, 3), show(1, 1, { status: "cancelled" }), show(2, 2), show(4, 4, { status: "sold_out" }), show(5, 5)];
  assert.deepEqual(profileUpcomingDates(dates, 0), []);
  assert.deepEqual(profileUpcomingDates(dates, 1), []);
  assert.deepEqual(profileUpcomingDates(dates, 1.9), []);
  assert.deepEqual(
    profileUpcomingDates(dates, 2).map((date) => date.id),
    [2, 3, 4],
  );
  assert.equal(profileUpcomingDates(dates, 2)[2]?.status, "sold_out");
  assert.deepEqual(
    profileUpcomingDates([show(1, 1), show(2, 2, { status: "cancelled" })], 2).map((date) => date.id),
    [1],
  );
  assert.deepEqual(profileUpcomingDates([show(8, 8, { status: "cancelled" }), show(9, 9, { status: "cancelled" })], 4), []);
});

test("profile and event date reads stay on one person and do not scan the catalog", () => {
  assert.ok(UPCOMING_DATES_FETCH_LIMIT >= UPCOMING_DATES_PER_PERSON);
  assert.ok(UPCOMING_DATES_FETCH_LIMIT <= 24);
  const data = readFileSync(new URL("./data.ts", import.meta.url), "utf8");
  const start = data.indexOf("async function listUpcomingDatesForMatch(");
  assert.ok(start > 0);
  const next = data.indexOf("\nexport async function listUpcomingDatesForPerson(", start);
  const fn = data.slice(start, next);
  assert.match(fn, /listedRowsForPersonMatch\(now, upcomingDateFetchLimit\(limit\), match\)/);
  assert.match(fn, /mergeTourEvents\(rowsToTourEvents\(rows\)\)/);
  assert.doesNotMatch(fn, /getTrasyListing|withCoPerformers|listUpcomingFacets|FACET_|SERVICE/);
  assert.match(data, /export async function listUpcomingDatesForPerson\(/);
  assert.match(data, /listUpcomingDatesForMatch\(now, limit, \{ personId \}\)/);
  assert.match(data, /listUpcomingDatesForMatch\(now, limit, \{ slugs: \[trimmed\] \}\)/);
  assert.doesNotMatch(data, /export async function getUpcomingEventsForPerson\(/);

  const countStart = data.indexOf("export async function countUpcomingEventsForPerson(");
  const countEnd = data.indexOf("\nexport async function ", countStart + 10);
  const count = data.slice(countStart, countEnd);
  assert.match(count, /listedRowsForPersonMatch\(now, PROFILE_TOUR_COUNT_CAP, \{ personId \}\)/);
});

test("event and profile markup keep one anchor per row and leave metadata alone", () => {
  const list = readFileSync(new URL("../app/components/UpcomingDatesList.tsx", import.meta.url), "utf8");
  const leaf = readFileSync(new URL("../app/wystep/[id]/page.tsx", import.meta.url), "utf8");
  const poster = readFileSync(new URL("../app/components/EventPoster.tsx", import.meta.url), "utf8");

  assert.doesNotMatch(list, /next\/link|prefetch|formatRelativeWhen|formatEventWhen|bilety|Bilety/);
  assert.match(list, /<a[\s\S]*href=\{wystepHref\(date\.id\)\}/);
  assert.match(list, /min-h-11/);
  assert.match(list, /minHeight: 44/);
  assert.match(list, /hidden sm:inline/);
  assert.match(list, /dateTime=\{date\.startsAt\}/);
  assert.match(list, /aria-label=\{ariaLabel\}/);
  assert.match(list, /1px solid var\(--line\)/);
  assert.match(list, /letterSpacing: "\.16em"/);
  assert.match(list, /wyprzedane/);
  assert.match(list, /text-xs uppercase/);
  assert.match(list, /text-sm/);

  const metaStart = leaf.indexOf("export async function generateMetadata");
  const metaEnd = leaf.indexOf("function ExternalIcon");
  const meta = leaf.slice(metaStart, metaEnd);
  assert.match(meta, /contentMetadata\(/);
  assert.doesNotMatch(meta, /UpcomingDatesList|selectUpcomingDateGroups|Kolejne terminy|Najbliższy termin/);
  const graphAt = leaf.indexOf("eventPageGraph(");
  const articleAt = leaf.indexOf("<article");
  assert.ok(graphAt > 0 && articleAt > graphAt);
  assert.doesNotMatch(leaf.slice(graphAt, articleAt), /UpcomingDatesList|selectUpcomingDateGroups/);

  const pastAt = leaf.indexOf("Ten występ już się odbył.");
  const listAt = leaf.indexOf("Kolejne terminy:");
  const moreAt = leaf.indexOf("Więcej terminów:");
  assert.ok(pastAt > 0 && listAt > pastAt && moreAt > listAt);
  assert.match(leaf, /Brak zapowiedzianych terminów\./);
  assert.match(leaf, /href=\{wystepHref\(nearest\.id\)\}/);
  assert.match(leaf, /\{nearestTermText\(nearest\)\}/);
  assert.match(leaf, /Już się odbył/);
  assert.doesNotMatch(leaf, /Występ już się odbył/);
  assert.match(leaf, /<EventPoster src=\{poster\} alt=\{eventPosterAlt\(event\)\} priority \/>/);
  assert.doesNotMatch(leaf, /object-cover/);
  assert.match(poster, /object-contain/);
  assert.match(leaf, /excludeId: event\.id/);
  assert.match(leaf, /excludeOccurrenceKey: occurrenceKey\(event\)/);
});

function compile(source: string, jsx: boolean): string {
  return ts.transpileModule(source, {
    compilerOptions: {
      jsx: jsx ? ts.JsxEmit.ReactJSX : ts.JsxEmit.None,
      module: ts.ModuleKind.CommonJS,
      esModuleInterop: true,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText;
}

function loadList(): (props: {
  label: string;
  ariaLabel: string;
  dates: readonly UpcomingDate[];
}) => React.ReactElement | null {
  const dir = mkdtempSync(join(tmpdir(), "upcoming-dates-"));
  const reactPath = require.resolve("react");
  const jsxPath = require.resolve("react/jsx-runtime");
  const comboboxPath = join(dir, "combobox.cjs");
  const eventsPath = join(dir, "events.cjs");
  const datesPath = join(dir, "upcoming-dates.cjs");
  const listPath = join(dir, "list.cjs");
  writeFileSync(comboboxPath, compile(readFileSync(new URL("./combobox.ts", import.meta.url), "utf8"), false));
  writeFileSync(
    eventsPath,
    compile(readFileSync(new URL("./events.ts", import.meta.url), "utf8"), false).replaceAll(
      'require("./combobox.ts")',
      `require(${JSON.stringify(comboboxPath)})`,
    ),
  );
  writeFileSync(
    datesPath,
    compile(readFileSync(new URL("./upcoming-dates.ts", import.meta.url), "utf8"), false).replaceAll(
      'require("./events.ts")',
      `require(${JSON.stringify(eventsPath)})`,
    ),
  );
  writeFileSync(
    listPath,
    compile(readFileSync(new URL("../app/components/UpcomingDatesList.tsx", import.meta.url), "utf8"), true)
      .replaceAll('require("@/lib/events")', `require(${JSON.stringify(eventsPath)})`)
      .replaceAll('require("@/lib/upcoming-dates")', `require(${JSON.stringify(datesPath)})`)
      .replaceAll('require("react/jsx-runtime")', `require(${JSON.stringify(jsxPath)})`)
      .replaceAll('require("react")', `require(${JSON.stringify(reactPath)})`),
  );
  const loaded = require(listPath) as { default: (props: {
    label: string;
    ariaLabel: string;
    dates: readonly UpcomingDate[];
  }) => React.ReactElement | null };
  return loaded.default;
}

test("each upcoming row is one anchor to the event, with the venue only in the desktop span", () => {
  const List = loadList();
  const html = renderToStaticMarkup(
    React.createElement(List, {
      label: "Najbli\u017csze terminy",
      ariaLabel: "Najbli\u017csze terminy Anna",
      dates: [
        show(4, 6, { status: "sold_out", venue: "Stary Browar" }),
        show(8, 8, { status: "cancelled", city: "Gda\u0144sk" }),
        show(5, 7, { city: "Krak\u00f3w", venue: "" }),
      ],
    }),
  );
  assert.match(html, /aria-label="Najbliższe terminy Anna"/);
  assert.match(html, /Najbliższe terminy/);
  assert.equal((html.match(/<a /g) ?? []).length, 2);
  assert.equal((html.match(/<\/a>/g) ?? []).length, 2);
  assert.match(html, /href="\/wystep\/4"/);
  assert.match(html, /href="\/wystep\/5"/);
  assert.doesNotMatch(html, /href="\/wystep\/8"/);
  assert.doesNotMatch(html, /Gdańsk|bilety|Bilety|dziś|jutro|18:00/);
  assert.match(html, /min-height:44px/);
  assert.match(html, /date[Tt]ime="2026-12-06T17:00:00.000Z"/);
  assert.match(html, /niedz\., 6 gru/);
  assert.match(html, /Poznań/);
  assert.match(html, /wyprzedane/);
  assert.match(html, /hidden sm:inline/);
  assert.match(html, /Stary Browar/);
  assert.match(html, /Kraków/);
  const krakow = html.slice(html.indexOf('href="/wystep/5"'));
  assert.equal(krakow.includes("Stary Browar"), false);
  assert.match(html, /border-top:1px solid var\(--line\)/);
  assert.equal((html.match(/border-top:1px solid var\(--line\)/g) ?? []).length, 1);
  assert.match(html, /›/);
});
