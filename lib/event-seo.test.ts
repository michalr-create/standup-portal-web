import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  eventCityPhrase,
  eventMetaDescription,
  eventMetaTitle,
  eventSchemaDescription,
  eventSchemaName,
  type EventSeoInput,
} from "./event-seo.ts";
import { eventNode } from "./jsonld.ts";
import { contentMetadata, withSiteTitle } from "./seo.ts";

const NOW = new Date("2026-11-30T12:00:00.000Z");

function show(input: EventSeoInput): EventSeoInput {
  return { now: NOW, currency: "PLN", ...input };
}

const MIDAS = show({
  title: "Stand-up: Daniel Midas",
  city: "Poznań",
  venue: "Sala Ziemi Poznań Congress Center",
  venueAddress: "ul. Głogowska 10, 60-734, Poznań",
  startsAt: "2026-12-11T18:00:00.000Z",
  priceFrom: 119,
  status: "on_sale",
  ticketProvider: "kupbilecik",
  ticketUrl: "https://www.kupbilecik.pl/pl/event/205788/poznan/stand-up-daniel-midas",
  people: [{ name: "Daniel Midas" }],
});

const LOT = show({
  title: "Pacześ x Lotek Tour 2 - Lublin",
  city: "Lublin",
  venue: "Hala Globus",
  venueAddress: "ul. Kazimierza Wielkiego 8, 20-611 Lublin",
  startsAt: "2027-01-04T18:00:00.000Z",
  priceFrom: 119,
  status: "sold_out",
  ticketProvider: "going",
  ticketUrl: "https://goingapp.pl/wydarzenie/paczes-x-lotek-tour-2/lublin-styczen-2027",
  people: [{ name: "Rafał Pacześ" }, { name: "Łukasz Lotek Lodkowski" }],
});

const WIOLKA = show({
  title: "Wiolka Walaszczyk",
  city: "Olsztyn",
  venue: "Aula im. Anny Wasilewskiej",
  venueAddress: "ul. Kościńskiego 11, 11-041, Olsztyn",
  startsAt: "2026-12-10T17:00:00.000Z",
  priceFrom: 95,
  status: "on_sale",
  ticketProvider: "kupbilecik",
  ticketUrl: "https://www.kupbilecik.pl/pl/event/202809/olsztyn/wiolka-walaszczyk",
  people: [{ name: "Wiolka Walaszczyk" }],
});

const ZABRZE = show({
  title: "Stand-up: Daniel Midas",
  city: "Zabrze",
  venue: "Dom Muzyki i Tańca",
  venueAddress: "ul. Gen. Charlesa de Gaulle'a 17, 41-800, Zabrze",
  startsAt: "2027-02-12T18:00:00.000Z",
  priceFrom: 119,
  status: "on_sale",
  ticketProvider: "kupbilecik",
  ticketUrl: "https://www.kupbilecik.pl/pl/event/205928/zabrze/stand-up-daniel-midas",
  people: [{ name: "Daniel Midas" }],
});

const NAKLO = show({
  title: "Piotr Zola Szulowski",
  city: "Nakło nad Notecią",
  venue: "Nakielski Ośrodek Kultury im. Zygmunta Kornaszewskiego",
  venueAddress: "Aleja Mickiewicza 3, 89-100, Nakło nad Notecią",
  startsAt: "2026-12-08T18:00:00.000Z",
  priceFrom: 99,
  status: "on_sale",
  ticketProvider: "kupbilecik",
  ticketUrl: "https://www.kupbilecik.pl/pl/event/219142/naklo-nad-notecia/piotr-zola-szulowski",
  people: [{ name: "Piotr Zola Szulowski" }],
});

const BIELSKO = show({
  title: "Stand-up: Daniel Midas",
  city: "Bielsko-Biała",
  venue: "Cavatina Hall",
  venueAddress: "ul. Dworkowa 2, 43-300, Bielsko-Biała",
  startsAt: "2027-09-12T14:00:00.000Z",
  priceFrom: 119,
  status: "on_sale",
  ticketProvider: "kupbilecik",
  ticketUrl: "https://www.kupbilecik.pl/pl/event/207018/bielsko-biala/stand-up-daniel-midas",
  people: [{ name: "Daniel Midas" }],
});

const PAST = show({
  title: "Rafał Rutkowski",
  city: "Szczecinek",
  venue: "SAPIK Sala Kina Wolność",
  venueAddress: "ul. Wyszyńskiego 65, 78-400, Szczecinek",
  startsAt: "2026-11-26T18:00:00.000Z",
  priceFrom: 80,
  status: "on_sale",
  ticketProvider: "kupbilecik",
  ticketUrl: "https://www.kupbilecik.pl/pl/event/186350/szczecinek/rafal-rutkowski",
  people: [{ name: "Rafał Rutkowski" }],
});

test("section 6.3 titles and descriptions come out verbatim", () => {
  const cases: { input: EventSeoInput; title: string; description: string }[] = [
    {
      input: MIDAS,
      title: "Daniel Midas \u2014 Poznań, 11.12.2026, bilety \u2014 parska.",
      description:
        "Daniel Midas, stand-up w Poznaniu, 11 grudnia 2026, godz. 19:00, Sala Ziemi Poznań Congress Center. Bilety od 119 zł na kupbilecik.pl. W sprzedaży.",
    },
    {
      input: LOT,
      title: "Pacześ i Lotek \u2014 Lublin, 4.01.2027, wyprzedane \u2014 parska.",
      description:
        "Rafał Pacześ i Łukasz Lotek Lodkowski, stand-up w Lublinie, 4 stycznia 2027, godz. 19:00, Hala Globus. Bilety od 119 zł na going.pl \u2014 wyprzedane.",
    },
    {
      input: WIOLKA,
      title: "Wiolka Walaszczyk \u2014 Olsztyn, 10.12.2026, bilety \u2014 parska.",
      description:
        "Wiolka Walaszczyk, stand-up w Olsztynie, 10 grudnia 2026, godz. 18:00, Aula im. Anny Wasilewskiej. Bilety od 95 zł na kupbilecik.pl. W sprzedaży.",
    },
    {
      input: ZABRZE,
      title: "Daniel Midas \u2014 Zabrze, 12.02.2027, bilety \u2014 parska.",
      description:
        "Daniel Midas, stand-up w Zabrzu, 12 lutego 2027, godz. 19:00, Dom Muzyki i Tańca, ul. Gen. Charlesa de Gaulle'a 17. Bilety od 119 zł na kupbilecik.pl.",
    },
    {
      input: NAKLO,
      title: "Piotr Zola Szulowski \u2014 Nakło nad Notecią, 8.12.2026 \u2014 parska.",
      description:
        "Piotr Zola Szulowski, stand-up, Nakło nad Notecią, 8 grudnia 2026, godz. 19:00, Nakielski Ośrodek Kultury. Bilety od 99 zł na kupbilecik.pl.",
    },
    {
      input: BIELSKO,
      title: "Daniel Midas \u2014 Bielsko-Biała, 12.09.2027, bilety \u2014 parska.",
      description:
        "Daniel Midas, stand-up w Bielsku-Białej, 12 września 2027, godz. 16:00, Cavatina Hall, ul. Dworkowa 2. Bilety od 119 zł na kupbilecik.pl. W sprzedaży.",
    },
  ];
  for (const entry of cases) {
    const title = withSiteTitle(eventMetaTitle(entry.input));
    const description = eventMetaDescription(entry.input);
    assert.equal(title, entry.title);
    assert.equal(description, entry.description);
    assert.equal(description.length <= 160, true, description);
    assert.equal(title.length <= 70, true, title);
    const meta = contentMetadata({
      title: eventMetaTitle(entry.input),
      description,
      fallbackDescription: description,
      pathname: "/wystep/779",
    });
    assert.equal(meta.description, description);
    assert.equal(meta.openGraph?.title, title);
    assert.equal(meta.openGraph?.description, description);
    assert.equal(meta.twitter?.title, title);
    assert.equal(meta.twitter?.description, description);
    assert.equal(meta.robots, undefined);
  }
});

test("a past show drops bilety and says the date already happened", () => {
  assert.equal(withSiteTitle(eventMetaTitle(PAST)), "Rafał Rutkowski \u2014 Szczecinek, 26.11.2026 \u2014 parska.");
  const description = eventMetaDescription(PAST);
  assert.equal(
    description,
    "Rafał Rutkowski, stand-up w Szczecinku, 26 listopada 2026, godz. 19:00, SAPIK Sala Kina Wolność, ul. Wyszyńskiego 65. Ten występ już się odbył.",
  );
  assert.equal(/bilety|W sprzedaży/i.test(description), false);
  assert.equal(description.length <= 160, true);
});

test("one comedian keeps the full name, a tour title stays on Event.name", () => {
  const wentyl = show({
    ...MIDAS,
    title: "Wentyl",
    people: [{ name: "Abelard Giza" }],
  });
  assert.equal(eventMetaTitle(wentyl).startsWith("Abelard Giza \u2014"), true);
  assert.equal(eventSchemaName("Wentyl", "Kraków"), "Wentyl");
  assert.equal(eventSchemaName("Stand-up: Daniel Midas", "Poznań"), "Daniel Midas");
  assert.equal(eventSchemaName("Pacześ x Lotek Tour 2 - Lublin", "Lublin"), "Pacześ x Lotek Tour 2");
  assert.equal(eventSchemaName("Pacześ x Lotek Tour 2 - Warszawa // II Termin", "Warszawa"), "Pacześ x Lotek Tour 2 // II Termin");
  assert.equal(eventSchemaName("Pacześ x Lotek Tour 2 - Gdańsk/Sopot", "Gdańsk"), "Pacześ x Lotek Tour 2 - Gdańsk/Sopot");
  assert.equal(eventSchemaName("   ", "Poznań"), null);
});

test("Event.description is facts without the date or the place", () => {
  assert.equal(
    eventSchemaDescription(MIDAS),
    "Występ stand-upowy. W obsadzie Daniel Midas. Bilety w sprzedaży na kupbilecik.pl, od 119 zł.",
  );
  assert.equal(
    eventSchemaDescription(LOT),
    "Występ stand-upowy. Pacześ x Lotek Tour 2. W obsadzie Rafał Pacześ i Łukasz Lotek Lodkowski. Bilety wyprzedane na going.pl, od 119 zł.",
  );
  const past = eventSchemaDescription(PAST);
  assert.equal(past.includes("Ten występ już się odbył."), true);
  assert.equal(past.includes("Szczecinek"), false);
  assert.equal(past.includes("2026"), false);
  assert.equal(past.includes("SAPIK"), false);

  const node = eventNode({
    id: 1584,
    title: LOT.title,
    startsAt: LOT.startsAt,
    city: LOT.city,
    venue: LOT.venue,
    venueAddress: LOT.venueAddress ?? null,
    priceFrom: LOT.priceFrom,
    currency: "PLN",
    status: LOT.status,
    imageUrl: null,
    offerUrl: LOT.ticketUrl ?? null,
    ticketProvider: LOT.ticketProvider,
    performers: [
      { name: "Rafał Pacześ", slug: "rafal-paczes" },
      { name: "Łukasz Lotek Lodkowski", slug: "lotek" },
    ],
    now: NOW,
  });
  assert.equal(node?.name, "Pacześ x Lotek Tour 2");
  assert.equal(node?.description, eventSchemaDescription(LOT));
  assert.equal(node?.eventStatus, "https://schema.org/EventScheduled");
  assert.equal(node?.startDate, "2027-01-04T19:00:00+01:00");
  assert.equal(node && "image" in node, false);
  assert.equal(node && "endDate" in node, false);
  assert.equal(node && "organizer" in node, false);
  assert.equal("validFrom" in (node?.offers as Record<string, unknown>), false);
});

test("city phrase uses a landing or a regular locative, and leaves the rest nominative", () => {
  assert.equal(eventCityPhrase("Poznań"), "w Poznaniu");
  assert.equal(eventCityPhrase("Lublin"), "w Lublinie");
  assert.equal(eventCityPhrase("Olsztyn"), "w Olsztynie");
  assert.equal(eventCityPhrase("Wrocław"), "we Wrocławiu");
  assert.equal(eventCityPhrase("Łódź"), "w Łodzi");
  assert.equal(eventCityPhrase("Zabrze"), "w Zabrzu");
  assert.equal(eventCityPhrase("Bielsko-Biała"), "w Bielsku-Białej");
  assert.equal(eventCityPhrase("Szczecinek"), "w Szczecinku");
  assert.equal(eventCityPhrase("Września"), "we Wrześni");
  assert.equal(eventCityPhrase("Włocławek"), "we Włocławku");
  assert.equal(eventCityPhrase("Gniezno"), "w Gnieźnie");
  assert.equal(eventCityPhrase("Krosno"), "w Krośnie");
  assert.equal(eventCityPhrase("Wschowa"), "we Wschowie");
  assert.equal(eventCityPhrase("Włoszczowa"), "we Włoszczowej");
  assert.equal(eventCityPhrase("Limanowa"), "w Limanowej");
  assert.equal(eventCityPhrase("Złotoryja"), "w Złotoryi");
  assert.equal(eventCityPhrase("Nakło nad Notecią"), null);
  assert.equal(eventCityPhrase("Nowy Targ"), null);
  assert.equal(eventCityPhrase("Gorzów Wielkopolski"), null);
  assert.equal(eventCityPhrase("Bielsk Podlaski"), null);
  assert.equal(eventCityPhrase("Biała Podlaska"), null);
  assert.equal(eventCityPhrase("Xyzqw"), null);
});

test("the event page keeps the visible heading and does not noindex past shows", () => {
  const page = readFileSync(new URL("../app/wystep/[id]/page.tsx", import.meta.url), "utf8");
  assert.match(page, /eventMetaTitle\(seo\)/);
  assert.match(page, /eventMetaDescription\(seo\)/);
  assert.match(page, /<h1[\s\S]*\{heading\}/);
  assert.doesNotMatch(page, /noindex|robots:/);
  assert.match(page, /imageUrl: poster/);
  assert.doesNotMatch(page, /og-default/);
});
