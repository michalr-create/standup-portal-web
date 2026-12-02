import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { CITY_LANDINGS, cityLandingByName } from "./city-landings.ts";
import {
  OPEN_MIC_CITIES,
  OPEN_MIC_DESCRIPTION,
  OPEN_MIC_FAQS,
  OPEN_MIC_INTRO,
  OPEN_MIC_TITLE,
  openMicCityByName,
  openMicCityBySlug,
  openMicCityCountLabel,
  openMicCityFaqs,
  openMicCityHeading,
  openMicCityIsIndexable,
  openMicCitySitemapOmissions,
  openMicCityTitle,
  openMicMiddlewareRedirect,
  openMicRedirectPath,
  publicOpenMicHref,
  resolveOpenMicCityParam,
} from "./open-mic-cities.ts";
import { buildOpenMicView, emptyOpenMicFilters, type OpenMicCycle, type OpenMicDate } from "./open-mics.ts";
import { buildSitemap, contentMetadata, withSiteTitle } from "./seo.ts";

const SLUGS = [
  "warszawa",
  "krakow",
  "wroclaw",
  "gdansk",
  "lodz",
  "poznan",
  "lublin",
  "szczecin",
  "bydgoszcz",
  "bialystok",
  "gdynia",
  "olsztyn",
  "czestochowa",
  "zielona-gora",
  "katowice",
] as const;

function words(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

test("national open-mic copy is the approved text and stays inside 160 characters", () => {
  assert.equal(OPEN_MIC_DESCRIPTION.length, 148);
  assert.ok(OPEN_MIC_DESCRIPTION.length <= 160);
  const meta = contentMetadata({
    title: OPEN_MIC_TITLE,
    description: OPEN_MIC_DESCRIPTION,
    fallbackDescription: OPEN_MIC_DESCRIPTION,
    pathname: "/open-mic",
  });
  const title = meta.title && typeof meta.title === "object" && "absolute" in meta.title ? meta.title.absolute : "";
  assert.equal(title, "Open mic stand-up w Polsce — terminy i zapisy — parska.");
  assert.equal(title, withSiteTitle(OPEN_MIC_TITLE));
  assert.equal(meta.description, OPEN_MIC_DESCRIPTION);
  assert.equal(meta.alternates?.canonical, "https://parska.pl/open-mic");
  assert.equal(meta.openGraph?.title, title);
  assert.equal(meta.openGraph?.description, OPEN_MIC_DESCRIPTION);
  assert.equal(meta.openGraph?.url, "https://parska.pl/open-mic");
  assert.equal(meta.twitter?.title, title);
  assert.equal(meta.twitter?.description, OPEN_MIC_DESCRIPTION);
  assert.equal(words(OPEN_MIC_INTRO.join(" ")), 110);
  assert.ok(words(OPEN_MIC_INTRO.join(" ")) >= 80 && words(OPEN_MIC_INTRO.join(" ")) <= 150);
  assert.match(OPEN_MIC_INTRO[0] ?? "", /^Open mic to wieczór stand-upowy/);
  assert.match(OPEN_MIC_INTRO[1] ?? "", /parska\.pl nie prowadzi własnej kasy/);
  assert.equal(OPEN_MIC_FAQS.length, 5);
  assert.equal(OPEN_MIC_FAQS[0]?.question, "Co to jest open mic?");
  assert.equal(OPEN_MIC_FAQS[3]?.question, "Jak znaleźć open mic w swoim mieście?");
});

test("every tour landing has an open-mic page, and cities without one stay off", () => {
  assert.deepEqual(
    OPEN_MIC_CITIES.map((city) => city.slug),
    [...SLUGS],
  );
  assert.deepEqual(
    [...OPEN_MIC_CITIES.map((city) => city.slug)].sort(),
    [...CITY_LANDINGS.map((city) => city.slug)].sort(),
  );
  for (const name of ["Kielce", "Kalisz", "Sopot"]) {
    assert.equal(cityLandingByName(name), null, name);
    assert.equal(openMicCityByName(name), null, name);
    assert.equal(openMicCityBySlug(name.toLocaleLowerCase("pl")), null, name);
    assert.equal(resolveOpenMicCityParam(name.toLocaleLowerCase("pl")), null, name);
  }
  assert.equal(resolveOpenMicCityParam("dodaj"), null);
  assert.equal(resolveOpenMicCityParam("krakow")?.redirect, false);
  assert.equal(resolveOpenMicCityParam("Kraków")?.city.slug, "krakow");
  assert.equal(resolveOpenMicCityParam("Kraków")?.redirect, true);
  assert.equal(resolveOpenMicCityParam("Warszawa")?.redirect, true);
  assert.equal(resolveOpenMicCityParam("Łódź")?.city.slug, "lodz");

  for (const city of OPEN_MIC_CITIES) {
    const tour = cityLandingByName(city.name);
    assert.ok(tour, city.name);
    assert.equal(city.slug, tour.slug, city.name);
    assert.equal(city.inCity, tour.inCity, city.name);
    assert.equal(openMicCityHeading(city), `Open mic ${city.inCity}`);
    assert.equal(openMicCityTitle(city), `Open mic ${city.name} — terminy i zapisy`);
    const meta = contentMetadata({
      title: openMicCityTitle(city),
      description: "Open mic test.",
      fallbackDescription: "Open mic test.",
      pathname: `/open-mic/${city.slug}`,
    });
    assert.equal(meta.description, "Open mic test.");
    assert.equal(meta.openGraph?.description, "Open mic test.");
    assert.equal(meta.twitter?.description, "Open mic test.");
    assert.equal(meta.alternates?.canonical, `https://parska.pl/open-mic/${city.slug}`);
    assert.equal(meta.robots, undefined);
    const faqs = openMicCityFaqs();
    assert.equal(faqs.length, 3);
    assert.equal(faqs[2]?.question, "Jak zapisać się do występu?");
    assert.equal(JSON.stringify(faqs).includes("Jak znaleźć open mic"), false);
  }

  assert.equal(openMicCityBySlug("wroclaw")?.inCity, "we Wrocławiu");
  assert.equal(openMicCityBySlug("lublin")?.inCity, "w Lublinie");
  assert.equal(openMicCityBySlug("szczecin")?.inCity, "w Szczecinie");
  assert.equal(cityLandingByName("Lublin")?.inCity, "w Lublinie");
  assert.equal(cityLandingByName("Szczecin")?.inCity, "w Szczecinie");

  assert.equal(openMicCityCountLabel(4, openMicCityBySlug("krakow")!), "4 w Krakowie");
  assert.equal(openMicCityCountLabel(5, openMicCityBySlug("wroclaw")!), "5 we Wrocławiu");
  assert.equal(openMicCityCountLabel(3, openMicCityBySlug("lublin")!), "3 w Lublinie");
  for (const entry of OPEN_MIC_CITIES) {
    assert.equal(openMicCityCountLabel(2, entry), `2 ${entry.inCity}`, entry.name);
  }
});

test("catalog intros do not treat to-verify cycles as date-confirmed", () => {
  const wroclaw = openMicCityBySlug("wroclaw")?.intro.join(" ") ?? "";
  assert.match(wroclaw, /Monday Open Mic/);
  assert.match(wroclaw, /zatwierdzonej daty przy nim teraz nie ma/);
  assert.match(wroclaw, /do weryfikacji/);
  assert.match(wroclaw, /nie opisujemy go jako potwierdzonego/);

  const gdansk = openMicCityBySlug("gdansk")?.intro.join(" ") ?? "";
  assert.match(gdansk, /Pubie 107/);
  assert.match(gdansk, /bez najbliższej daty/);
  assert.match(gdansk, /do weryfikacji/);
  assert.match(gdansk, /nie opisujemy tu jako potwierdzonego/);

  const lodz = openMicCityBySlug("lodz")?.intro.join(" ") ?? "";
  assert.match(lodz, /Przechowalni/);
  assert.match(lodz, /bez zatwierdzonej daty/);
  assert.doesNotMatch(lodz, /weryfikacji/);

  const poznan = openMicCityBySlug("poznan")?.intro.join(" ") ?? "";
  assert.match(poznan, /Kancelaria Stand-Upu/);
  assert.match(poznan, /do weryfikacji/);
  assert.match(poznan, /nie opisujemy go jako potwierdzonego/);

  const lublin = openMicCityBySlug("lublin")?.intro.join(" ") ?? "";
  assert.match(lublin, /Just Crafted/);
  assert.match(lublin, /dobrowolna dotacja/);
  assert.doesNotMatch(lublin, /wstęp wolny/);
  assert.doesNotMatch(lublin, /weryfikacji/);

  const krakow = openMicCityBySlug("krakow")?.intro.join(" ") ?? "";
  assert.match(krakow, /do weryfikacji/);
  assert.match(krakow, /Chicago Jazz Bar/);

  const szczecin = openMicCityBySlug("szczecin")?.intro.join(" ") ?? "";
  assert.match(szczecin, /Stand-up Ekspedycja/);
  assert.match(szczecin, /Exp Pubie/);
  assert.match(szczecin, /środowy open mic w klubie Szafa/);
  assert.match(szczecin, /do weryfikacji/);
  assert.match(szczecin, /nie opisujemy go jako potwierdzonego/);
  assert.match(szczecin, /Lista poniżej jest aktualna/);
  assert.match(szczecin, /parska\.pl nie prowadzi własnej kasy/);
  assert.doesNotMatch(szczecin, /zł|ul\.|wstęp wolny|adres/i);
  assert.equal(openMicCityBySlug("szczecin")?.intro.length, 2);

  const bydgoszcz = openMicCityBySlug("bydgoszcz")?.intro.join(" ") ?? "";
  assert.match(bydgoszcz, /Over the Under/);
  assert.match(bydgoszcz, /do weryfikacji/);
  assert.match(bydgoszcz, /października 2026/);
  assert.match(bydgoszcz, /nie opisujemy go jako potwierdzonego/);
  assert.doesNotMatch(bydgoszcz, /zł|ul\.|wstęp wolny/i);

  const bialystok = openMicCityBySlug("bialystok")?.intro.join(" ") ?? "";
  assert.match(bialystok, /Zmianie Klimatu/);
  assert.match(bialystok, /Piętro Niżej/);
  assert.doesNotMatch(bialystok, /zatwierdzona data jest/);

  const gdynia = openMicCityBySlug("gdynia")?.intro.join(" ") ?? "";
  assert.match(gdynia, /PIF PAF/);
  assert.match(gdynia, /Waber i Natan/);
  assert.match(gdynia, /Nie podajemy tu wieczoru/);
  assert.doesNotMatch(gdynia, /Desdemona|ERGO/);

  const olsztyn = openMicCityBySlug("olsztyn")?.intro.join(" ") ?? "";
  assert.match(olsztyn, /Carpenter Inn/);
  assert.match(olsztyn, /Stand-up Warmia/);
  assert.match(olsztyn, /jesień–wiosna/);

  const zielona = openMicCityBySlug("zielona-gora")?.intro.join(" ") ?? "";
  assert.match(zielona, /Raz Kozie Śmiech/);
  assert.match(zielona, /Piwnicy Teatru 4 Kąty/);
  assert.doesNotMatch(zielona, /KAWON|Cafe Noir/);

  for (const slug of ["czestochowa", "katowice"] as const) {
    const intro = openMicCityBySlug(slug)?.intro.join(" ") ?? "";
    assert.match(intro, /nie ma nazwanego cyklu/);
    assert.match(intro, /zgłoś go przez formularz/);
    assert.doesNotMatch(intro, /Jagair|Bristol|Spodek|Gliwicka|Królestwo|Pieron/);
    assert.doesNotMatch(intro, /zł|ul\.|wstęp wolny/i);
    assert.equal(openMicCityBySlug(slug)?.intro.length, 2);
  }
});

test("a city-only query 308s to the slug and other filters stay on the list", () => {
  assert.equal(publicOpenMicHref({ miasto: "Kraków" }), "/open-mic/krakow");
  assert.equal(publicOpenMicHref({ miasto: "kraków" }), "/open-mic/krakow");
  assert.equal(
    publicOpenMicHref({ miasto: "Kraków", dzien: 3, jezyk: "en" }),
    "/open-mic?miasto=Krak%C3%B3w&dzien=3&jezyk=en",
  );
  assert.equal(publicOpenMicHref({ miasto: "Szczecin" }), "/open-mic/szczecin");
  assert.equal(publicOpenMicHref({ miasto: "szczecin" }), "/open-mic/szczecin");
  assert.equal(publicOpenMicHref({ miasto: "" }, { keepBlankCity: true }), "/open-mic?miasto=");
  assert.equal(publicOpenMicHref({}), "/open-mic");

  assert.equal(openMicRedirectPath("/open-mic", new URLSearchParams("miasto=Kraków")), "/open-mic/krakow");
  assert.equal(openMicRedirectPath("/open-mic", new URLSearchParams("miasto=Warszawa")), "/open-mic/warszawa");
  assert.equal(openMicRedirectPath("/open-mic", new URLSearchParams("miasto=Łódź")), "/open-mic/lodz");
  assert.equal(openMicRedirectPath("/open-mic", new URLSearchParams("miasto=wrocław")), "/open-mic/wroclaw");
  assert.equal(openMicRedirectPath("/open-mic", new URLSearchParams("miasto=Lublin")), "/open-mic/lublin");
  assert.equal(openMicRedirectPath("/open-mic", new URLSearchParams("miasto=Kraków&dzien=3")), null);
  assert.equal(openMicRedirectPath("/open-mic", new URLSearchParams("miasto=Kraków&jezyk=en")), null);
  assert.equal(openMicRedirectPath("/open-mic", new URLSearchParams("miasto=Szczecin")), "/open-mic/szczecin");
  for (const [name, slug] of [
    ["Bydgoszcz", "bydgoszcz"],
    ["Białystok", "bialystok"],
    ["Gdynia", "gdynia"],
    ["Olsztyn", "olsztyn"],
    ["Częstochowa", "czestochowa"],
    ["Zielona Góra", "zielona-gora"],
    ["Katowice", "katowice"],
  ] as const) {
    assert.equal(publicOpenMicHref({ miasto: name }), `/open-mic/${slug}`, name);
    assert.equal(openMicRedirectPath("/open-mic", new URLSearchParams([["miasto", name]])), `/open-mic/${slug}`, name);
    assert.equal(openMicRedirectPath(`/open-mic/${slug}`, new URLSearchParams()), null, slug);
  }
  assert.equal(openMicRedirectPath("/open-mic", new URLSearchParams("miasto=Kielce")), null);
  assert.equal(openMicRedirectPath("/open-mic", new URLSearchParams("miasto=Kalisz")), null);
  assert.equal(openMicRedirectPath("/open-mic", new URLSearchParams("miasto=Sopot")), null);
  assert.equal(openMicRedirectPath("/open-mic", new URLSearchParams("miasto=")), null);
  assert.equal(openMicRedirectPath("/open-mic", new URLSearchParams()), null);

  assert.equal(openMicRedirectPath("/open-mic/Warszawa", new URLSearchParams()), "/open-mic/warszawa");
  assert.equal(openMicRedirectPath("/open-mic/Kraków", new URLSearchParams()), "/open-mic/krakow");
  assert.equal(openMicRedirectPath("/open-mic/krakow/", new URLSearchParams()), "/open-mic/krakow");
  assert.equal(openMicRedirectPath("/open-mic/krakow", new URLSearchParams()), null);
  assert.equal(
    openMicRedirectPath("/open-mic/krakow", new URLSearchParams("dzien=3")),
    "/open-mic?miasto=Krak%C3%B3w&dzien=3",
  );
  assert.equal(openMicRedirectPath("/open-mic/szczecin", new URLSearchParams()), null);
  assert.equal(openMicRedirectPath("/open-mic/Szczecin", new URLSearchParams()), "/open-mic/szczecin");
  assert.equal(openMicRedirectPath("/open-mic/kielce", new URLSearchParams()), null);
  assert.equal(openMicRedirectPath("/open-mic/kalisz", new URLSearchParams()), null);
  assert.equal(openMicRedirectPath("/open-mic/sopot", new URLSearchParams()), null);
  assert.equal(openMicRedirectPath("/open-mic/Katowice", new URLSearchParams()), "/open-mic/katowice");
  assert.equal(openMicRedirectPath("/open-mic/dodaj", new URLSearchParams()), null);
  assert.equal(openMicRedirectPath("/open-mic/dodaj/", new URLSearchParams()), null);

  const query = openMicMiddlewareRedirect(new URL("https://parska.pl/open-mic?miasto=Krak%C3%B3w"));
  assert.equal(query?.pathname, "/open-mic/krakow");
  assert.equal(query?.search, "");
  const szczecinQuery = openMicMiddlewareRedirect(new URL("https://parska.pl/open-mic?miasto=Szczecin"));
  assert.equal(szczecinQuery?.pathname, "/open-mic/szczecin");
  assert.equal(szczecinQuery?.search, "");
  const cased = openMicMiddlewareRedirect(new URL("https://parska.pl/open-mic/Warszawa"));
  assert.equal(cased?.pathname, "/open-mic/warszawa");
  assert.equal(openMicMiddlewareRedirect(new URL("https://parska.pl/open-mic/krakow")), null);
  assert.equal(openMicMiddlewareRedirect(new URL("https://parska.pl/open-mic/dodaj")), null);
  assert.equal(openMicMiddlewareRedirect(new URL("https://parska.pl/open-mic?miasto=Krak%C3%B3w&dzien=3")), null);
});

function cycle(partial: Partial<OpenMicCycle> & Pick<OpenMicCycle, "id" | "name" | "city">): OpenMicCycle {
  return {
    slug: "cykl",
    venue: null,
    address: null,
    lat: null,
    lng: null,
    recurrence_text: null,
    language: "pl",
    signup_info: null,
    signup_url: null,
    rules: null,
    audience_price_text: null,
    organizer: null,
    status: "active",
    ...partial,
  };
}

function upcomingDate(partial: Partial<OpenMicDate> & Pick<OpenMicDate, "id" | "starts_at">): OpenMicDate {
  return {
    open_mic_id: 1,
    title: null,
    city: "Częstochowa",
    venue: null,
    provider: "other",
    url: null,
    status: "on_sale",
    ...partial,
  };
}

test("openMicCityIsIndexable: empty is false, one cycle is true, a catalog error is true", () => {
  const now = new Date("2026-12-02T12:00:00.000Z");
  const empty = buildOpenMicView([], [], { ...emptyOpenMicFilters(), miasto: "Częstochowa" }, now);
  assert.equal(empty.cycles.length, 0);
  assert.equal(empty.dates.length, 0);
  assert.equal(openMicCityIsIndexable(empty), false);

  const one = buildOpenMicView(
    [cycle({ id: 1, name: "Ekspedycja", city: "Szczecin" })],
    [],
    { ...emptyOpenMicFilters(), miasto: "Szczecin" },
    now,
  );
  assert.equal(one.cycles.length, 1);
  assert.equal(one.dates.length, 0);
  assert.equal(openMicCityIsIndexable(one), true);
  assert.equal(
    openMicCityIsIndexable({
      cycles: [],
      dates: [upcomingDate({ id: 9, starts_at: "2026-12-03T18:00:00.000Z" })],
    }),
    true,
  );

  assert.equal(openMicCityIsIndexable(null), true);

  const blocked = contentMetadata({
    title: openMicCityTitle(openMicCityBySlug("czestochowa")!),
    description: "Open mic test.",
    fallbackDescription: "Open mic test.",
    pathname: "/open-mic/czestochowa",
    robots: { index: false, follow: true },
  });
  assert.deepEqual(blocked.robots, { index: false, follow: true });
  assert.equal(blocked.alternates?.canonical, "https://parska.pl/open-mic/czestochowa");
  assert.equal(blocked.description, "Open mic test.");
  const indexed = contentMetadata({
    title: openMicCityTitle(openMicCityBySlug("szczecin")!),
    description: "Open mic test.",
    fallbackDescription: "Open mic test.",
    pathname: "/open-mic/szczecin",
  });
  assert.equal(indexed.robots, undefined);
  assert.equal(indexed.alternates?.canonical, "https://parska.pl/open-mic/szczecin");
});

test("sitemap omissions follow the live city view and fail open when the catalog errors", () => {
  const now = new Date("2026-12-02T12:00:00.000Z");
  const szczecin = cycle({ id: 7, name: "Ekspedycja", city: "Szczecin" });
  const omitted = openMicCitySitemapOmissions({ ok: true, cycles: [szczecin], dates: [] }, now);
  assert.equal(omitted.includes("/open-mic/szczecin"), false);
  for (const slug of ["czestochowa", "katowice", "gdynia", "zielona-gora", "warszawa"] as const) {
    assert.equal(omitted.includes(`/open-mic/${slug}`), true, slug);
  }
  assert.equal(omitted.length, OPEN_MIC_CITIES.length - 1);

  const none = openMicCitySitemapOmissions({ ok: true, cycles: [], dates: [] }, now);
  assert.deepEqual(
    none,
    OPEN_MIC_CITIES.map((city) => `/open-mic/${city.slug}`),
  );

  const failed = openMicCitySitemapOmissions({ ok: false, cycles: [], dates: [] }, now);
  assert.deepEqual(failed, []);

  const entries = buildSitemap([], []);
  const drop = new Set(omitted);
  const urls = entries.filter((entry) => !drop.has(new URL(entry.url).pathname)).map((entry) => entry.url);
  assert.equal(urls.includes("https://parska.pl/open-mic/szczecin"), true);
  assert.equal(urls.includes("https://parska.pl/open-mic/czestochowa"), false);
  assert.equal(urls.includes("https://parska.pl/open-mic"), true);
  const failedUrls = entries
    .filter((entry) => !new Set(failed).has(new URL(entry.url).pathname))
    .map((entry) => entry.url);
  assert.equal(failedUrls.includes("https://parska.pl/open-mic/czestochowa"), true);
  assert.equal(failedUrls.includes("https://parska.pl/open-mic/katowice"), true);
});

test("sitemap lists the city URLs and still omits the form and filter queries", () => {
  const entries = buildSitemap([], []);
  const urls = entries.map((entry) => entry.url);
  for (const slug of SLUGS) {
    const url = `https://parska.pl/open-mic/${slug}`;
    assert.equal(urls.includes(url), true, slug);
    const entry = entries.find((item) => item.url === url);
    assert.equal(entry?.changeFrequency, "weekly");
    assert.equal(entry?.priority, 0.7);
  }
  assert.equal(urls.includes("https://parska.pl/open-mic"), true);
  assert.equal(urls.includes("https://parska.pl/open-mic/dodaj"), false);
  assert.equal(urls.includes("https://parska.pl/open-mic/kielce"), false);
  assert.equal(urls.includes("https://parska.pl/open-mic/kalisz"), false);
  assert.equal(urls.includes("https://parska.pl/open-mic/sopot"), false);
  assert.equal(urls.some((url) => url.includes("?") || url.includes("miasto=")), false);
  const national = entries.find((entry) => entry.url === "https://parska.pl/open-mic");
  assert.equal(national?.changeFrequency, "daily");
  assert.equal(national?.priority, 0.8);
});

test("pages keep the approved copy, crawlable city links, and the existing controls", () => {
  const page = readFileSync(new URL("../app/open-mic/screen.tsx", import.meta.url), "utf8");
  const screen = readFileSync(new URL("../app/open-mic/OpenMicScreen.tsx", import.meta.url), "utf8");
  const cityPage = readFileSync(new URL("../app/open-mic/[miasto]/page.tsx", import.meta.url), "utf8");
  const filters = readFileSync(new URL("../app/open-mic/OpenMicFilters.tsx", import.meta.url), "utf8");
  const trasy = readFileSync(new URL("../app/trasy/[miasto]/screen.tsx", import.meta.url), "utf8");
  const middleware = readFileSync(new URL("../middleware.ts", import.meta.url), "utf8");

  assert.match(page, /OPEN_MIC_TITLE/);
  assert.match(page, /OPEN_MIC_DESCRIPTION/);
  assert.match(page, /OPEN_MIC_INTRO/);
  assert.match(page, /OPEN_MIC_FAQS/);
  assert.match(page, /pathname: "\/open-mic"/);
  assert.match(page, /openMicPageGraph/);
  assert.match(screen, /Open mic stand-up w Polsce|\{h1\}/);
  assert.match(screen, /Dodaj swój open mic/);
  assert.match(screen, /Zgłoś brakujący open mic/);
  assert.match(screen, /city\s*\?\s*openMicCityCountLabel\(view\.cycles\.length, city\)/);
  assert.match(screen, /\$\{view\.cycles\.length\} z \$\{view\.catalogCount\}/);
  assert.match(screen, /\$\{view\.catalogCount\} \$\{cyklLabel\(view\.catalogCount\)\}/);
  assert.match(screen, /className="mono text-xs uppercase"/);
  assert.match(cityPage, /city=\{city\}/);
  assert.doesNotMatch(page, /openMicCityCountLabel/);
  assert.doesNotMatch(page, /\bcity=/);
  assert.doesNotMatch(page, /w Krakowie|we Wrocławiu|w Lublinie/);
  assert.match(screen, /href=\{`\/open-mic\/\$\{city\.slug\}`\}/);
  assert.match(screen, /Open miki w miastach:/);
  assert.match(screen, /<OpenMicCard/);
  assert.match(screen, /<OpenMicFilters/);
  assert.match(screen, /<OpenMicDates/);
  assert.match(screen, /aria-label="Pytania"/);
  assert.match(screen, /Nie mamy jeszcze open miców \$\{city\.inCity\}/);
  assert.match(screen, /Znasz jakiś\?/);
  assert.match(screen, /Zgłoś go/);
  assert.match(screen, /href="\/open-mic\/dodaj"/);
  assert.match(screen, /Nie ma jeszcze ogłoszonych cykli/);
  assert.match(screen, /Żaden open mic nie pasuje do tych filtrów/);
  assert.match(screen, /cityEmpty/);

  assert.match(cityPage, /contentMetadata\(/);
  assert.match(cityPage, /openMicCityDescription\(/);
  assert.doesNotMatch(cityPage, /preserveDescription/);
  assert.match(cityPage, /openMicCityFaqs/);
  assert.match(cityPage, /openMicCityFaqNote/);
  assert.match(cityPage, /name: "Open mic"/);
  assert.match(cityPage, /revalidate = 1800/);
  assert.match(cityPage, /openMicCityIsIndexable\(view\)/);
  assert.match(cityPage, /index: false, follow: true/);
  assert.doesNotMatch(cityPage, /noindex/);

  const sitemap = readFileSync(new URL("../app/sitemap.ts", import.meta.url), "utf8");
  assert.match(sitemap, /revalidate = 3600/);
  assert.match(sitemap, /getOpenMicCatalog\(now\)/);
  assert.match(sitemap, /openMicCitySitemapOmissions\(catalog, now\)/);
  assert.doesNotMatch(sitemap, /czestochowa|katowice/);

  assert.match(filters, /<CityCombobox/);
  assert.match(filters, /publicOpenMicHref/);
  assert.equal(filters.match(/<select/g)?.length, 2);
  assert.match(filters, /href="\/open-mic\?miasto="/);
  assert.match(filters, /Wyczyść filtry/);

  assert.match(trasy, /openMicCityByName\(city\.name\)/);
  assert.match(trasy, /\/open-mic\/\$\{openMicLanding\.slug\}/);
  assert.match(trasy, /openMicHref\(\{ miasto: city\.name \}\)/);
  assert.match(trasy, /linkHref=\{openMicHrefForCity\}/);
  assert.match(trasy, /href=\{openMicHrefForCity\}/);

  const body = middleware.slice(middleware.indexOf("export async function middleware"));
  assert.ok(body.indexOf("openMicMiddlewareRedirect") < body.indexOf("shouldRefreshSession"));
  assert.match(middleware, /NextResponse\.redirect\(openMicTarget, 308\)/);
  assert.match(middleware, /"\/open-mic"/);
  assert.match(middleware, /"\/open-mic\/:path\*"/);

  assert.equal(openMicCityByName("Kraków")?.slug, "krakow");
  assert.equal(openMicCityFaqs().length, 3);
});
