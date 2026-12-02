import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { CITY_LANDINGS, cityLeadParagraphs } from "./city-landings.ts";
import { linkOpenMicCityPhrase } from "./city-open-mic-phrase.ts";
import { eventSpecialLines, titleContainsPerson } from "./event-specials.ts";
import { sectionBreadcrumbGraph } from "./jsonld.ts";
import { OPEN_MIC_CITIES, openMicCityByName } from "./open-mic-cities.ts";
import { absoluteUrl } from "./seo.ts";
import { profileCityLinks } from "./profile-cities.ts";
import type { UpcomingDate } from "./upcoming-dates.ts";

function source(path: string): string {
  return readFileSync(new URL(path, import.meta.url), "utf8");
}

function show(id: number, day: number, city: string, status = "on_sale"): UpcomingDate {
  return {
    id,
    startsAt: `2026-12-${String(day).padStart(2, "0")}T18:00:00.000Z`,
    city,
    venue: "Sala",
    status,
  };
}

test("profile city links follow the nearest date and skip cities without a landing", () => {
  const links = profileCityLinks([
    show(3, 20, "Kraków"),
    show(1, 4, "Koszalin"),
    show(2, 8, "  warszawa "),
    show(4, 9, "Warszawa"),
    show(5, 12, "Łódź"),
    show(9, 6, "Gdańsk", "cancelled"),
    show(6, 11, "Wrocław"),
  ]);
  assert.deepEqual(
    links.map((city) => city.name),
    ["Warszawa", "Wrocław", "Łódź", "Kraków"],
  );
  assert.deepEqual(
    links.map((city) => city.href),
    ["/trasy/warszawa", "/trasy/wroclaw", "/trasy/lodz", "/trasy/krakow"],
  );
  assert.equal(profileCityLinks([]).length, 0);
  assert.equal(profileCityLinks([show(1, 4, "Koszalin"), show(2, 5, "")]).length, 0);

  const all = profileCityLinks(
    CITY_LANDINGS.map((city, index) => show(index + 1, index + 1, city.name)),
  );
  assert.equal(all.length, CITY_LANDINGS.length);
  assert.deepEqual(
    all.map((city) => city.href),
    CITY_LANDINGS.map((city) => `/trasy/${city.slug}`),
  );
});

test("only the first open mic city phrase becomes a link, and only when that page exists", () => {
  const linkedSlugs: string[] = [];
  const unlinkedWithPage: string[] = [];
  for (const city of CITY_LANDINGS) {
    const landing = openMicCityByName(city.name);
    const href = landing ? `/open-mic/${landing.slug}` : null;
    const paragraphs = cityLeadParagraphs(city.description);
    const parts = linkOpenMicCityPhrase(paragraphs, city.name, href);
    parts.forEach((runs, index) => {
      assert.equal(runs.map((run) => run.text).join(""), paragraphs[index], city.slug);
    });
    const links = parts.flat().filter((run) => run.href);
    if (!href) {
      assert.equal(links.length, 0, city.slug);
      continue;
    }
    if (links.length === 0) {
      unlinkedWithPage.push(city.slug);
      continue;
    }
    assert.equal(links.length, 1, city.slug);
    assert.equal(links[0]?.href, href);
    assert.equal(links[0]?.text.toLocaleLowerCase("pl"), `open mic ${city.name}`.toLocaleLowerCase("pl"));
    linkedSlugs.push(city.slug);
  }
  assert.deepEqual(
    [...linkedSlugs].sort(),
    [
      "bialystok",
      "bydgoszcz",
      "gdansk",
      "krakow",
      "lodz",
      "lublin",
      "poznan",
      "szczecin",
      "warszawa",
      "wroclaw",
      "zielona-gora",
    ],
  );
  // These pages exist. The tour lead says "open mic w …" or never names an open mic, so the first-phrase linker stays plain text.
  assert.deepEqual([...unlinkedWithPage].sort(), ["czestochowa", "gdynia", "katowice", "olsztyn"]);
  for (const slug of unlinkedWithPage) {
    assert.equal(OPEN_MIC_CITIES.some((city) => city.slug === slug), true, slug);
  }

  const repeated = linkOpenMicCityPhrase(
    ["Najpierw open mic Kraków, potem znowu open mic Kraków."],
    "Kraków",
    "/open-mic/krakow",
  );
  const anchors = repeated.flat().filter((run) => run.href);
  assert.equal(anchors.length, 1);
  assert.equal(anchors[0]?.text, "open mic Kraków");
  assert.equal(repeated[0]?.map((run) => run.text).join(""), "Najpierw open mic Kraków, potem znowu open mic Kraków.");

  const inside = linkOpenMicCityPhrase(["To nie open mic Warszawski."], "Warszawa", "/open-mic/warszawa");
  assert.equal(inside.flat().some((run) => run.href), false);
});

test("an event links each billed person's newest special, at most two", () => {
  const specials = [
    {
      id: 1,
      slug: "stary",
      title: "STARY PROGRAM",
      published_at: "2024-01-01T00:00:00.000Z",
      people: [{ slug: "ala" }],
    },
    {
      id: 2,
      slug: "nowy",
      title: "NOWY PROGRAM",
      published_at: "2026-05-01T00:00:00.000Z",
      people: [{ slug: "ala" }],
    },
    {
      id: 4,
      slug: "remis-nowszy",
      title: "Remis nowszy",
      published_at: "2025-01-01T00:00:00.000Z",
      people: [{ slug: "bar" }],
    },
    {
      id: 3,
      slug: "remis-starszy",
      title: "Remis starszy",
      published_at: "2025-01-01T00:00:00.000Z",
      people: [{ slug: "bar" }],
    },
    {
      id: 8,
      slug: "celina-program",
      title: "Program Celiny",
      published_at: "2026-02-01T00:00:00.000Z",
      people: [{ slug: "celina" }],
    },
  ];
  const solo = eventSpecialLines([{ name: "Ala", slug: "ala" }], specials, false);
  assert.equal(solo.length, 1);
  assert.equal(solo[0]?.href, "/specjale/nowy");
  assert.equal(solo[0]?.title, "Nowy Program");
  assert.equal(solo[0]?.label, "Obejrzyj program: Nowy Program");

  const duo = eventSpecialLines(
    [
      { name: "Ala", slug: "ala" },
      { name: "Bar", slug: "bar" },
    ],
    specials,
    true,
  );
  assert.deepEqual(
    duo.map((line) => line.label),
    ["Obejrzyj program Ala: Nowy Program", "Obejrzyj program Bar: Remis nowszy"],
  );
  assert.equal(duo[1]?.href, "/specjale/remis-nowszy");

  const capped = eventSpecialLines(
    [
      { name: "Nikt", slug: "nikt" },
      { name: "Ala", slug: "ala" },
      { name: "Bar", slug: "bar" },
      { name: "Celina", slug: "celina" },
    ],
    specials,
    true,
  );
  assert.deepEqual(
    capped.map((line) => line.key),
    ["ala", "bar"],
  );
  assert.equal(eventSpecialLines([{ name: "Nikt", slug: "nikt" }], specials, false).length, 0);

  const named = {
    id: 9,
    slug: "prokuratoura",
    title: "RAFAŁ PACZEŚ - ProkuraTOUR'a (2025)",
    published_at: "2025-06-01T00:00:00.000Z",
    people: [{ slug: "rafal-paczes" }],
  };
  const bare = {
    id: 10,
    slug: "material-z-trasy",
    title: "Materiał z trasy Pacześ i Lotek Tour (2024)",
    published_at: "2024-06-01T00:00:00.000Z",
    people: [{ slug: "lotek" }],
  };
  assert.equal(titleContainsPerson(named.title, "Rafał Pacześ"), true);
  assert.equal(titleContainsPerson("Rafal Paczes - program", "Rafał Pacześ"), true);
  assert.equal(titleContainsPerson(bare.title, "Łukasz Lotek Lodkowski"), false);
  assert.equal(titleContainsPerson(bare.title, "Rafał Pacześ"), false);
  const bill = eventSpecialLines(
    [
      { name: "Rafał Pacześ", slug: "rafal-paczes" },
      { name: "Łukasz Lotek Lodkowski", slug: "lotek" },
    ],
    [named, bare],
    true,
  );
  assert.equal(bill[0]?.label, "Obejrzyj program: Rafał Pacześ - ProkuraTOUR'a (2025)");
  assert.equal(
    bill[1]?.label,
    "Obejrzyj program Łukasz Lotek Lodkowski: Materiał z trasy Pacześ i Lotek Tour (2024)",
  );
  const alone = eventSpecialLines(
    [{ name: "Łukasz Lotek Lodkowski", slug: "lotek" }],
    [bare],
    false,
  );
  assert.equal(alone[0]?.label, "Obejrzyj program: Materiał z trasy Pacześ i Lotek Tour (2024)");
});

test("section hubs get a Start breadcrumb list and the other five links stay in place", () => {
  const graph = sectionBreadcrumbGraph("Trasy", "/trasy");
  const nodes = graph["@graph"] as { "@type": string; itemListElement: { name: string; item: string }[] }[];
  assert.equal(nodes.length, 1);
  assert.equal(nodes[0]?.["@type"], "BreadcrumbList");
  assert.deepEqual(
    nodes[0]?.itemListElement.map((item) => [item.name, item.item]),
    [
      ["Start", absoluteUrl("/")],
      ["Trasy", absoluteUrl("/trasy")],
    ],
  );

  const hubs: [string, string][] = [
    ["../app/trasy/screen.tsx", "Trasy"],
    ["../app/specjale/screen.tsx", "Specjale"],
    ["../app/standuperzy/page.tsx", "Standuperzy"],
    ["../app/formaty/page.tsx", "Formaty"],
    ["../app/rankingi/screen.tsx", "Rankingi"],
  ];
  for (const [path, label] of hubs) {
    const page = source(path);
    assert.match(page, /<Breadcrumbs/);
    assert.match(page, new RegExp(`sectionBreadcrumbGraph\\("${label}"`));
    assert.match(page, /label: "Start"/);
    const crumbAt = page.indexOf("<Breadcrumbs");
    const h1At = page.indexOf("<h1");
    assert.ok(crumbAt > 0 && h1At > crumbAt, path);
    assert.doesNotMatch(page, /className="band [^"]*pt-|className="band px-/);
  }
  const kulisy = source("../app/kulisy/screen.tsx");
  assert.match(kulisy, /sectionBreadcrumbGraph\("Kulisy"/);
  assert.match(kulisy, /label: "Kulisy"/);
  const listing = source("../app/components/CategoryListing.tsx");
  const listingCrumbs = listing.indexOf("<Breadcrumbs");
  const listingHeader = listing.indexOf("<header");
  assert.ok(listingCrumbs > 0 && listingHeader > listingCrumbs);
  assert.match(listing, /crumbs && crumbs\.length > 0 \? <Breadcrumbs/);

  const openMic = source("../app/open-mic/screen.tsx");
  assert.match(openMic, /name: "Open mic"/);
  assert.match(openMic, /href: "\/open-mic", current: true/);
  assert.doesNotMatch(openMic, /Szukasz występów z biletami/);
  assert.doesNotMatch(openMic, /Występy stand-up w miastach/);

  const openMicScreen = source("../app/open-mic/OpenMicScreen.tsx");
  const calendarAt = openMicScreen.indexOf("Szukasz występów z biletami?");
  const cityLinksAt = openMicScreen.indexOf("Open miki w miastach:");
  const cardsAt = openMicScreen.indexOf("<OpenMicCard");
  assert.ok(calendarAt > 0 && cityLinksAt > calendarAt && cardsAt > calendarAt);
  assert.match(openMicScreen, /city && tour \?/);
  assert.match(openMicScreen, /Kalendarz stand-upu \$\{city\.inCity\}/);
  assert.doesNotMatch(openMicScreen.slice(calendarAt, calendarAt + 400), /→|Kalendarz stand-upu \$\{city\.inCity\} →/);

  for (const path of [
    "../app/wywiady/screen.tsx",
    "../app/shorts/screen.tsx",
    "../app/roast/screen.tsx",
    "../app/standup/screen.tsx",
  ]) {
    const page = source(path);
    assert.doesNotMatch(page, /sectionBreadcrumbGraph|<Breadcrumbs/);
  }

  const tour = source("../app/standuper/[slug]/ProfileTour.tsx");
  assert.match(tour, /inline-block py-1 underline decoration-\[var\(--line-2\)\] underline-offset-4 hover:text-white/);
  assert.match(tour, /aria-hidden="true">\{" · "\}<\/span>/);

  const leaf = source("../app/wystep/[id]/page.tsx");
  const moreAt = leaf.indexOf("Więcej terminów:");
  const cityMoreAt = leaf.indexOf("Więcej ${landing.inCity}");
  const watchAt = leaf.indexOf("specialLines.map");
  assert.ok(moreAt > 0 && cityMoreAt > moreAt && watchAt > cityMoreAt);
  assert.match(leaf, /inline-block max-w-full py-1 text-sm font-bold underline-offset-4 hover:underline \$\{focusRing\}/);
  assert.match(leaf, /<span className="line-clamp-2">\{line\.label\}<\/span>/);
  assert.doesNotMatch(leaf, /hover:underline line-clamp-2/);
  assert.match(leaf, /title=\{line\.title\}/);
  assert.match(leaf, /eventSpecialLines\(profileLinks, specials, roster\.length > 1\)/);
  assert.match(leaf, /getPublicSpecials\(\)/);
  assert.doesNotMatch(leaf.slice(0, leaf.indexOf("export default")), /Obejrzyj program/);

  const cityPage = source("../app/trasy/[miasto]/screen.tsx");
  assert.match(cityPage, /openMicPhraseHref = openMicLanding \? `\/open-mic\/\$\{openMicLanding\.slug\}` : null/);
  assert.match(cityPage, /linkOpenMicCityPhrase\(leadParagraphs, city\.name, openMicPhraseHref\)/);
  assert.match(
    cityPage,
    /underline decoration-\[var\(--line-2\)\] underline-offset-4 hover:text-white hover:decoration-current/,
  );
  assert.match(cityPage, /openMicHref\(\{ miasto: city\.name \}\)/);
});
