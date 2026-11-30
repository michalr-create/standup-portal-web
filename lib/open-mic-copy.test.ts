import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  openMicCityDescription,
  openMicCityFallbackDescription,
  openMicListDescription,
} from "./open-mic-copy.ts";
import { contentMetadata, withSiteTitle } from "./seo.ts";
import type { OpenMicCycle, OpenMicDate, OpenMicDateStatus, PublicOpenMicStatus } from "./open-mics.ts";

const NOW = new Date("2026-11-30T12:00:00.000Z");

function cycle(partial: {
  id: number;
  name?: string;
  city?: string;
  venue?: string | null;
  status?: PublicOpenMicStatus;
  address?: string | null;
}): OpenMicCycle {
  return {
    id: partial.id,
    name: partial.name ?? `Cykl ${partial.id}`,
    slug: `cykl-${partial.id}`,
    city: partial.city ?? "Warszawa",
    venue: partial.venue === undefined ? "Klub" : partial.venue,
    address: partial.address ?? "ul. Długa 1",
    lat: null,
    lng: null,
    recurrence_text: null,
    language: "pl",
    signup_info: null,
    signup_url: null,
    rules: null,
    audience_price_text: null,
    organizer: null,
    status: partial.status ?? "active",
  };
}

function show(partial: {
  id: number;
  open_mic_id: number;
  starts_at: string;
  city?: string | null;
  venue?: string | null;
  status?: OpenMicDateStatus;
  title?: string | null;
}): OpenMicDate {
  return {
    id: partial.id,
    open_mic_id: partial.open_mic_id,
    title: partial.title === undefined ? "Open mic" : partial.title,
    starts_at: partial.starts_at,
    city: partial.city === undefined ? "Warszawa" : partial.city,
    venue: partial.venue === undefined ? "Klub" : partial.venue,
    provider: "other",
    url: null,
    status: partial.status ?? "on_sale",
  };
}

test("city snippets name the cycle count, the next approved date, and two further venues", () => {
  const warsaw = openMicCityDescription(
    { name: "Warszawa" },
    [
      cycle({ id: 1, name: "Uwaga! Żarty!", venue: "New Vegas Club" }),
      cycle({ id: 2, venue: "Świetlica Wolności" }),
      cycle({ id: 3, venue: "Resort Komedii" }),
      cycle({
        id: 4,
        name: "Niedziela na wesoło",
        venue: "City24 Restaurant Grill & Bar (22.11: Klub OCZKI)",
      }),
      ...Array.from({ length: 8 }, (_, index) => cycle({ id: index + 5, venue: `Sala ${index + 1}` })),
    ],
    [
      show({
        id: 1,
        open_mic_id: 1,
        starts_at: "2026-12-01T17:30:00.000Z",
        venue: "New Vegas Club",
        title: "Uwaga! Żarty!",
      }),
      show({ id: 2, open_mic_id: 2, starts_at: "2026-12-03T18:00:00.000Z", venue: "Świetlica Wolności" }),
      show({
        id: 6,
        open_mic_id: 4,
        starts_at: "2026-12-04T17:00:00.000Z",
        venue: "Klub OCZKI",
        title: "Niedziela na wesoło",
      }),
      show({ id: 3, open_mic_id: 3, starts_at: "2026-12-05T18:00:00.000Z", venue: "Resort Komedii" }),
      show({
        id: 4,
        open_mic_id: 4,
        starts_at: "2026-12-06T17:00:00.000Z",
        venue: "Hybrydy (22.11: Klub OCZKI)",
      }),
      show({ id: 5, open_mic_id: 5, starts_at: "2026-12-07T18:00:00.000Z", venue: "Sala 1" }),
    ],
    NOW,
  );
  assert.equal(
    warsaw,
    "Open mic Warszawa: 12 cykli, zapisy. Najbliższy: 1 grudnia 2026, New Vegas Club. Są też Świetlica Wolności, Resort Komedii i inne.",
  );
  assert.equal(warsaw.length, 130);
  assert.equal(warsaw.includes("18:30"), false);
  assert.equal(warsaw.includes("Uwaga"), false);
  assert.equal(warsaw.includes("OCZKI"), false);
  assert.equal(warsaw.includes("ul. Długa"), false);

  const krakow = openMicCityDescription(
    { name: "Kraków" },
    [
      cycle({ id: 10, city: "Kraków", venue: "Pub 103,8 FM" }),
      cycle({ id: 11, city: "Kraków", venue: "Pub 103,8 FM" }),
      cycle({ id: 12, name: "Chicago Jazz Bar", city: "Kraków", venue: "Chicago Jazz Bar", status: "to_verify" }),
      cycle({ id: 13, name: "Arcade Bee", city: "Kraków", venue: "Arcade Bee", status: "to_verify" }),
    ],
    [
      show({
        id: 10,
        open_mic_id: 12,
        starts_at: "2026-12-01T18:00:00.000Z",
        city: "Kraków",
        venue: "Chicago Jazz Bar",
      }),
      show({
        id: 11,
        open_mic_id: 10,
        starts_at: "2026-12-02T18:00:00.000Z",
        city: "Kraków",
        venue: "Pub 103,8 FM",
      }),
      show({
        id: 12,
        open_mic_id: 11,
        starts_at: "2026-12-06T18:00:00.000Z",
        city: "Kraków",
        venue: "pub 103,8 fm",
      }),
    ],
    NOW,
  );
  assert.equal(
    krakow,
    "Open mic Kraków: 4 cykle, zapisy. Najbliższy: 2 grudnia 2026, Pub 103,8 FM. Bilety i zapisy u organizatora.",
  );
  assert.equal(krakow.length, 107);
  assert.equal(krakow.includes("Chicago"), false);
  assert.equal(krakow.includes("Arcade"), false);
  assert.equal(krakow.includes("Są też"), false);

  const wroclaw = openMicCityDescription(
    { name: "Wrocław" },
    [
      cycle({ id: 20, name: "Social Komedia", city: "Wrocław", venue: "Czeski Film" }),
      cycle({ id: 21, name: "SUMO", city: "Wrocław", venue: "Klub Wędrówki" }),
      cycle({ id: 22, name: "Dziadowski Open Mic", city: "Wrocław", venue: "Dziady i Koktajle" }),
      cycle({ id: 23, name: "Monday Open Mic", city: "Wrocław", venue: "Mleczarnia" }),
      cycle({ id: 24, name: "Drugi Czeski", city: "Wrocław", venue: "Czeski Film", status: "to_verify" }),
    ],
    [
      show({
        id: 20,
        open_mic_id: 20,
        starts_at: "2026-12-04T18:00:00.000Z",
        city: "Wrocław",
        venue: "Czeski Film",
        title: "Social Komedia",
      }),
      show({ id: 21, open_mic_id: 21, starts_at: "2026-12-08T18:00:00.000Z", city: "Wrocław", venue: "Klub Wędrówki" }),
      show({
        id: 22,
        open_mic_id: 22,
        starts_at: "2026-12-10T18:00:00.000Z",
        city: "Wrocław",
        venue: "Dziady i Koktajle",
      }),
    ],
    NOW,
  );
  assert.equal(
    wroclaw,
    "Open mic Wrocław: 5 cykli, zapisy. Najbliższy: 4 grudnia 2026, Czeski Film. Są też Klub Wędrówki oraz Dziady i Koktajle.",
  );
  assert.equal(wroclaw.length, 120);
  assert.equal(wroclaw.includes("Mleczarnia"), false);
  assert.equal(wroclaw.includes("i inne"), false);
});

test("an unconfirmed cycle is not the next evening, and a cycle without a date can still be named", () => {
  const gdansk = openMicCityDescription(
    { name: "Gdańsk" },
    [
      cycle({ id: 30, name: "Filip Śruba", city: "Gdańsk", venue: "Pub 107" }),
      cycle({ id: 31, name: "Stand-up Open Mic", city: "Gdańsk", venue: "Loft" }),
      cycle({ id: 32, name: "Cesky Port", city: "Gdańsk", venue: "Cesky Port", status: "to_verify" }),
    ],
    [
      show({
        id: 32,
        open_mic_id: 32,
        starts_at: "2026-12-02T18:00:00.000Z",
        city: "Gdańsk",
        venue: "Cesky Port",
        title: "Cesky Port",
      }),
      show({
        id: 30,
        open_mic_id: 30,
        starts_at: "2026-12-13T18:00:00.000Z",
        city: "Gdańsk",
        venue: "Pub 107 (107 Ogarna)",
        title: "open mic Filipa",
      }),
    ],
    NOW,
  );
  assert.equal(
    gdansk,
    "Open mic Gdańsk: 3 cykle, zapisy. Najbliższy: 13 grudnia 2026, Pub 107. W serwisie jest też cykl w Loft.",
  );
  assert.ok(gdansk.length <= 155);
  assert.equal(gdansk.includes("Cesky"), false);
  assert.equal(gdansk.includes("Ogarna"), false);
  assert.equal(gdansk.includes("Filipa"), false);

  const empty = openMicCityDescription(
    { name: "Gdańsk" },
    [
      cycle({ id: 30, city: "Gdańsk", venue: "Pub 107" }),
      cycle({ id: 31, city: "Gdańsk", venue: "Loft" }),
      cycle({ id: 32, name: "Cesky Port", city: "Gdańsk", venue: "Cesky Port", status: "to_verify" }),
    ],
    [],
    NOW,
  );
  assert.equal(
    empty,
    "Open mic Gdańsk: 3 cykle, zapisy. W serwisie są wieczory m.in. w Pub 107 i Loft.",
  );
  assert.equal(empty.includes("Cesky"), false);
});

test("one cycle, a shared venue, and an empty calendar stay closed", () => {
  const one = openMicCityDescription(
    { name: "Lublin" },
    [cycle({ id: 40, city: "Lublin", venue: "Pub Just Crafted" })],
    [show({ id: 40, open_mic_id: 40, starts_at: "2026-12-06T18:00:00.000Z", city: "Lublin", venue: "Pub Just Crafted" })],
    NOW,
  );
  assert.equal(
    one,
    "Open mic Lublin: 1 cykl, zapisy. Najbliższy: 6 grudnia 2026, Pub Just Crafted. Bilety i zapisy u organizatora.",
  );
  assert.equal(one.includes("Są też"), false);

  const shared = openMicCityDescription(
    { name: "Lublin" },
    [
      cycle({ id: 41, city: "Lublin", venue: "Pub Just Crafted" }),
      cycle({ id: 42, city: "Lublin", venue: "Pub Just Crafted" }),
    ],
    [
      show({ id: 41, open_mic_id: 41, starts_at: "2026-12-06T18:00:00.000Z", city: "Lublin", venue: "Pub Just Crafted" }),
      show({ id: 42, open_mic_id: 42, starts_at: "2026-12-13T18:00:00.000Z", city: "Lublin", venue: "Pub Just Crafted" }),
    ],
    NOW,
  );
  assert.match(shared, /2 cykle, zapisy\. Najbliższy: 6 grudnia 2026, Pub Just Crafted\. Bilety i zapisy u organizatora\./);
  assert.equal(shared.includes("Są też"), false);

  const none = openMicCityDescription({ name: "Szczecin" }, [], [], NOW);
  assert.equal(none, "Open mic Szczecin: sceny, zapisy i najbliższe terminy.");
  assert.equal(none.includes("0 "), false);

  const datedOnly = openMicCityDescription(
    { name: "Poznań" },
    [
      cycle({ id: 50, city: "Poznań", venue: null }),
      cycle({ id: 51, name: "Do potwierdzenia", city: "Poznań", venue: "Klub Miasto", status: "to_verify" }),
    ],
    [],
    NOW,
  );
  assert.equal(datedOnly, "Open mic Poznań: 2 cykle, zapisy.");
  assert.equal(datedOnly.includes("Klub Miasto"), false);

  const twentyTwo = openMicCityDescription(
    { name: "Warszawa" },
    Array.from({ length: 22 }, (_, index) => cycle({ id: index + 1, venue: index === 0 ? "Klub" : null })),
    [show({ id: 1, open_mic_id: 1, starts_at: "2026-12-01T17:30:00.000Z", venue: "Klub" })],
    NOW,
  );
  assert.match(twentyTwo, /^Open mic Warszawa: 22 cykle, zapisy\. Najbliższy: 1 grudnia 2026, Klub\./);
});

test("a later evening uses the Warsaw calendar day, and a cancelled date does not", () => {
  const nextDay = openMicCityDescription(
    { name: "Warszawa" },
    [cycle({ id: 1, venue: "Klub" })],
    [show({ id: 1, open_mic_id: 1, starts_at: "2026-12-01T23:30:00.000Z", venue: "Klub" })],
    NOW,
  );
  assert.match(nextDay, /Najbliższy: 2 grudnia 2026, Klub\./);

  const cancelled = openMicCityDescription(
    { name: "Warszawa" },
    [cycle({ id: 1, venue: "Późniejszy" })],
    [
      show({
        id: 1,
        open_mic_id: 1,
        starts_at: "2026-12-01T17:30:00.000Z",
        venue: "Wczesny",
        status: "cancelled",
      }),
      show({ id: 2, open_mic_id: 1, starts_at: "2026-12-04T18:00:00.000Z", venue: "Późniejszy" }),
    ],
    NOW,
  );
  assert.match(cancelled, /Najbliższy: 4 grudnia 2026, Późniejszy\./);
  assert.equal(cancelled.includes("Wczesny"), false);
});

test("long venue names stay inside 160 characters and keep the first two sentences", () => {
  const huge = "A".repeat(180);
  const dropped = openMicCityDescription(
    { name: "Warszawa" },
    [cycle({ id: 1, venue: huge })],
    [show({ id: 1, open_mic_id: 1, starts_at: "2026-12-01T17:30:00.000Z", venue: huge })],
    NOW,
  );
  assert.ok(dropped.length <= 155);
  assert.match(dropped, /1 cykl, zapisy\./);
  assert.match(dropped, /zapisy\./);
  assert.match(dropped, /Najbliższy: 1 grudnia 2026\./);
  assert.equal(dropped.includes(huge), false);
  assert.equal(dropped.includes("…"), false);

  const left = "A".repeat(50);
  const right = "B".repeat(50);
  const shortened = openMicCityDescription(
    { name: "Warszawa" },
    [
      cycle({ id: 1, venue: "Klub" }),
      cycle({ id: 2, venue: left }),
      cycle({ id: 3, venue: right }),
      cycle({ id: 4, venue: "C" }),
    ],
    [
      show({ id: 1, open_mic_id: 1, starts_at: "2026-12-01T17:30:00.000Z", venue: "Klub" }),
      show({ id: 2, open_mic_id: 2, starts_at: "2026-12-02T18:00:00.000Z", venue: left }),
      show({ id: 3, open_mic_id: 3, starts_at: "2026-12-03T18:00:00.000Z", venue: right }),
    ],
    NOW,
  );
  assert.ok(shortened.length <= 155);
  assert.match(shortened, /4 cykle, zapisy\. Najbliższy: 1 grudnia 2026, Klub\. Są też A{50} i inne\./);
  assert.equal(shortened.includes(right), false);

  const pair = "Dziady i Koktajle ".repeat(8).trim();
  const overflow = openMicCityDescription(
    { name: "Wrocław" },
    [
      cycle({ id: 1, city: "Wrocław", venue: "Czeski Film" }),
      cycle({ id: 2, city: "Wrocław", venue: pair }),
    ],
    [
      show({ id: 1, open_mic_id: 1, starts_at: "2026-12-04T18:00:00.000Z", city: "Wrocław", venue: "Czeski Film" }),
      show({ id: 2, open_mic_id: 2, starts_at: "2026-12-08T18:00:00.000Z", city: "Wrocław", venue: pair }),
    ],
    NOW,
  );
  assert.ok(overflow.length <= 160);
  assert.match(overflow, /Najbliższy: 4 grudnia 2026, Czeski Film\./);
  assert.equal(overflow.endsWith("."), true);
  assert.equal(overflow.includes(pair), false);
});

test("the national list names the count, the next city, and the venue", () => {
  const cycles = [
    cycle({ id: 1, city: "Warszawa", venue: "New Vegas Club", name: "Uwaga! Żarty!" }),
    ...Array.from({ length: 45 }, (_, index) =>
      cycle({ id: index + 2, city: "Kraków", venue: "Inny klub" }),
    ),
  ];
  const listed = openMicListDescription(
    cycles,
    [
      show({
        id: 1,
        open_mic_id: 1,
        starts_at: "2026-12-01T17:30:00.000Z",
        city: "Warszawa",
        venue: "New Vegas Club",
        title: "Uwaga! Żarty!",
      }),
    ],
    NOW,
  );
  assert.equal(
    listed,
    "Open mic w Polsce: 46 cykli, terminy i zapisy. Najbliższy: 1 grudnia 2026, Warszawa, New Vegas Club. Listę zawężysz po mieście.",
  );
  assert.equal(listed.length, 127);
  assert.equal(listed.includes("18:30"), false);
  assert.equal(listed.includes("Uwaga"), false);

  const quiet = openMicListDescription(cycles, [], NOW);
  assert.equal(quiet, "Open mic w Polsce: 46 cykli, terminy i zapisy. Listę zawężysz po mieście.");
  assert.equal(openMicListDescription([], [], NOW), "Open mic w Polsce: terminy i zapisy. Listę zawężysz po mieście.");

  const unconfirmed = openMicListDescription(
    [cycle({ id: 9, city: "Gdańsk", venue: "Cesky Port", status: "to_verify" })],
    [show({ id: 9, open_mic_id: 9, starts_at: "2026-12-01T17:30:00.000Z", city: "Gdańsk", venue: "Cesky Port" })],
    NOW,
  );
  assert.equal(unconfirmed.includes("Cesky"), false);
  assert.match(unconfirmed, /1 cykl, terminy i zapisy\./);
});

test("open graph and twitter reuse the open-mic description", () => {
  const description = openMicCityDescription(
    { name: "Warszawa" },
    [cycle({ id: 1, venue: "New Vegas Club" }), cycle({ id: 2, venue: "Loft" })],
    [show({ id: 1, open_mic_id: 1, starts_at: "2026-12-01T17:30:00.000Z", venue: "New Vegas Club" })],
    NOW,
  );
  const meta = contentMetadata({
    title: "Open mic Warszawa — terminy i zapisy",
    description,
    fallbackDescription: openMicCityFallbackDescription({ name: "Warszawa" }),
    pathname: "/open-mic/warszawa",
  });
  assert.equal(meta.description, description);
  assert.equal(meta.openGraph?.description, description);
  assert.equal(meta.twitter?.description, description);
  assert.equal(meta.title && typeof meta.title === "object" && "absolute" in meta.title ? meta.title.absolute : "", withSiteTitle("Open mic Warszawa — terminy i zapisy"));
  assert.equal(meta.alternates?.canonical, "https://parska.pl/open-mic/warszawa");
  assert.equal(meta.robots, undefined);
  assert.ok(description.length <= 155);

  const fallback = openMicCityFallbackDescription({ name: "Wrocław" });
  assert.equal(fallback, "Open mic Wrocław: sceny, zapisy i najbliższe terminy.");
  assert.ok(fallback.length <= 160);
  assert.equal(fallback.includes("0 "), false);
});

test("city and list metadata read one catalog and do not preserve the old description", () => {
  const cityPage = readFileSync(new URL("../app/open-mic/[miasto]/page.tsx", import.meta.url), "utf8");
  const listPage = readFileSync(new URL("../app/open-mic/page.tsx", import.meta.url), "utf8");
  const screen = readFileSync(new URL("../app/open-mic/screen.tsx", import.meta.url), "utf8");
  const queryPage = readFileSync(new URL("../app/q/open-mic/page.tsx", import.meta.url), "utf8");
  const data = readFileSync(new URL("./open-mic-data.ts", import.meta.url), "utf8");
  const jsonld = readFileSync(new URL("./open-mic-jsonld.ts", import.meta.url), "utf8");

  const metaStart = cityPage.indexOf("export async function generateMetadata");
  const metaEnd = cityPage.indexOf("export default async function OpenMicCityPage");
  const meta = cityPage.slice(metaStart, metaEnd);
  assert.match(meta, /getOpenMicCatalog\(now\)/);
  assert.match(meta, /buildOpenMicView\(catalog\.cycles, catalog\.dates,/);
  assert.match(meta, /openMicCityDescription\(city, view\.cycles, view\.dates, now\)/);
  assert.match(meta, /openMicCityTitle\(city\)/);
  assert.match(meta, /openMicCityFallbackDescription\(city\)/);
  assert.doesNotMatch(meta, /preserveDescription/);
  assert.doesNotMatch(cityPage, /preserveDescription/);
  assert.match(cityPage, /revalidate = 1800/);
  assert.doesNotMatch(cityPage, /force-dynamic/);
  assert.match(cityPage, /openMicPageGraph/);
  assert.doesNotMatch(cityPage, /ItemList/);
  assert.match(cityPage, /getOpenMicCatalog\(now\)/);

  assert.match(screen, /openMicListDescription\(view\.cycles, view\.dates, now\)/);
  assert.match(screen, /fallbackDescription: OPEN_MIC_DESCRIPTION/);
  assert.match(screen, /title: OPEN_MIC_TITLE/);
  assert.match(screen, /pathname: "\/open-mic"/);
  assert.doesNotMatch(screen, /preserveDescription/);
  assert.doesNotMatch(screen, /export const metadata/);
  assert.match(listPage, /revalidate = 1800/);
  assert.match(listPage, /openMicMetadata\(\)/);
  assert.match(queryPage, /function generateMetadata/);
  assert.match(queryPage, /openMicMetadata\(\)/);

  assert.match(data, /cache\(async \(bucket: number\)/);
  assert.match(data, /return loadCachedOpenMicCatalog\(bucket\)/);
  assert.doesNotMatch(jsonld, /ItemList/);
});
