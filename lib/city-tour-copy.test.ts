import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  cityEventListName,
  cityTourDescription,
  cityTourDocumentTitle,
  cityTourListItems,
  type CityCopyEvent,
} from "./city-tour-copy.ts";
import { contentMetadata } from "./seo.ts";

const WARSZAWA = { name: "Warszawa", inCity: "w Warszawie" };
const KRAKOW = { name: "Krak\u00f3w", inCity: "w Krakowie" };
const WROCLAW = { name: "Wroc\u0142aw", inCity: "we Wroc\u0142awiu" };

function show(
  id: number,
  startsAt: string,
  people: readonly { name: string; slug?: string }[],
  title: string | null = null,
  city = "Warszawa",
): CityCopyEvent {
  return { id, starts_at: startsAt, people, title, city };
}

test("city snippets name the next show and two later performers", () => {
  const warsaw = cityTourDescription(
    WARSZAWA,
    [
      show(3, "2026-12-02T18:00:00.000Z", [{ name: "Karol Kopiec", slug: "karol-kopiec" }]),
      show(1, "2026-11-30T18:00:00.000Z", [{ name: "Wiktor Sumli\u0144ski", slug: "wiktor-sumlinski" }], "Pacze\u015b x Lotek Tour 2 - Warszawa // II Termin"),
      show(2, "2026-12-01T18:00:00.000Z", [{ name: "Mieszko Minkiewicz", slug: "mieszko-minkiewicz" }]),
    ],
    46,
  );
  assert.equal(
    warsaw,
    "Stand-up w Warszawie: 46 wyst\u0119p\u00f3w, bilety i terminy. Najbli\u017cszy: 30 listopada 2026, Wiktor Sumli\u0144ski. Graj\u0105 te\u017c Mieszko Minkiewicz, Karol Kopiec i inni.",
  );
  assert.ok(warsaw.length >= 140 && warsaw.length <= 160);
  assert.equal(warsaw.includes("Tour"), false);
  assert.equal(warsaw.includes("19:00"), false);

  const krakow = cityTourDescription(
    KRAKOW,
    [
      show(10, "2026-12-01T16:30:00.000Z", [{ name: "Olka Szcz\u0119\u015bniak" }], null, "Krak\u00f3w"),
      show(11, "2026-12-02T18:00:00.000Z", [{ name: "Adam Van Bendler" }], null, "Krak\u00f3w"),
      show(12, "2026-12-03T18:00:00.000Z", [{ name: "\u0141ukasz Kowalski" }], null, "Krak\u00f3w"),
    ],
    32,
  );
  assert.equal(
    krakow,
    "Stand-up w Krakowie: 32 wyst\u0119py, bilety i terminy. Najbli\u017cszy: 1 grudnia 2026, Olka Szcz\u0119\u015bniak. Graj\u0105 te\u017c Adam Van Bendler, \u0141ukasz Kowalski i inni.",
  );
  assert.ok(krakow.length >= 140 && krakow.length <= 160);

  const wroclaw = cityTourDescription(
    WROCLAW,
    [
      show(20, "2026-12-04T19:00:00.000Z", [{ name: "Daniel Midas" }], null, "Wroc\u0142aw"),
      show(21, "2026-12-05T18:00:00.000Z", [{ name: "Ryszard Mazur" }], null, "Wroc\u0142aw"),
      show(22, "2026-12-06T18:00:00.000Z", [{ name: "\u0141ukasz Kowalski" }], null, "Wroc\u0142aw"),
    ],
    29,
  );
  assert.equal(
    wroclaw,
    "Stand-up we Wroc\u0142awiu: 29 wyst\u0119p\u00f3w, bilety i terminy. Najbli\u017cszy: 4 grudnia 2026, Daniel Midas. Graj\u0105 te\u017c Ryszard Mazur, \u0141ukasz Kowalski i inni.",
  );
  assert.ok(wroclaw.length >= 140 && wroclaw.length <= 160);

  const poznan = cityTourDescription(
    { name: "Pozna\u0144", inCity: "w Poznaniu" },
    [
      show(30, "2026-12-03T18:00:00.000Z", [{ name: "\u0141ukasz Kowalski" }], null, "Pozna\u0144"),
      show(31, "2026-12-04T18:00:00.000Z", [{ name: "Mieszko Minkiewicz" }], null, "Pozna\u0144"),
      show(32, "2026-12-05T18:00:00.000Z", [{ name: "Micha\u0142 Pa\u0142ubski" }], null, "Pozna\u0144"),
    ],
    23,
  );
  assert.equal(
    poznan,
    "Stand-up w Poznaniu: 23 wyst\u0119py, bilety i terminy. Najbli\u017cszy: 3 grudnia 2026, \u0141ukasz Kowalski. Graj\u0105 te\u017c Mieszko Minkiewicz, Micha\u0142 Pa\u0142ubski i inni.",
  );
  assert.ok(poznan.length >= 140 && poznan.length <= 160);

  const gdansk = cityTourDescription(
    { name: "Gda\u0144sk", inCity: "w Gda\u0144sku" },
    [
      show(40, "2026-12-03T18:00:00.000Z", [{ name: "Adam Van Bendler" }], null, "Gda\u0144sk"),
      show(41, "2026-12-04T18:00:00.000Z", [{ name: "Bartek Zajda" }], null, "Gda\u0144sk"),
      show(42, "2026-12-05T18:00:00.000Z", [{ name: "\u0141ukasz Kowalski" }], null, "Gda\u0144sk"),
    ],
    24,
  );
  assert.equal(
    gdansk,
    "Stand-up w Gda\u0144sku: 24 wyst\u0119py, bilety i terminy. Najbli\u017cszy: 3 grudnia 2026, Adam Van Bendler. Graj\u0105 te\u017c Bartek Zajda, \u0141ukasz Kowalski i inni.",
  );
  assert.ok(gdansk.length >= 140 && gdansk.length <= 160);

  const bialystok = cityTourDescription(
    { name: "Bia\u0142ystok", inCity: "w Bia\u0142ymstoku" },
    [
      show(50, "2026-11-30T18:00:00.000Z", [{ name: "Tomasz Boras" }], null, "Bia\u0142ystok"),
      show(51, "2026-12-01T18:00:00.000Z", [{ name: "Jacek Stramik" }], null, "Bia\u0142ystok"),
      show(52, "2026-12-02T18:00:00.000Z", [{ name: "Damian Sk\u00f3ra" }], null, "Bia\u0142ystok"),
    ],
    19,
  );
  assert.equal(
    bialystok,
    "Stand-up w Bia\u0142ymstoku: 19 wyst\u0119p\u00f3w, bilety i terminy. Najbli\u017cszy: 30 listopada 2026, Tomasz Boras. Graj\u0105 te\u017c Jacek Stramik, Damian Sk\u00f3ra i inni.",
  );
  assert.ok(bialystok.length >= 140 && bialystok.length <= 160);
});

test("an empty calendar and a single show stay closed without Grają też", () => {
  const empty = cityTourDescription({ name: "Zielona G\u00f3ra", inCity: "w Zielonej G\u00f3rze" }, [], 0);
  assert.equal(
    empty,
    "Na razie brak og\u0142oszonych wyst\u0119p\u00f3w stand-up w Zielonej G\u00f3rze. Kalendarz uzupe\u0142niamy na bie\u017c\u0105co \u2014 warto wr\u00f3ci\u0107 po nowe terminy i bilety.",
  );
  assert.equal(empty.length, 135);
  assert.equal(empty.includes("w w "), false);

  const one = cityTourDescription(
    { name: "Bia\u0142ystok", inCity: "w Bia\u0142ymstoku" },
    [show(50, "2026-11-30T18:00:00.000Z", [{ name: "Tomasz Boras" }])],
    1,
  );
  assert.equal(one, "Stand-up w Bia\u0142ymstoku: 1 wyst\u0119p, bilety i terminy. Najbli\u017cszy: 30 listopada 2026, Tomasz Boras.");
  assert.equal(one.includes("Graj\u0105 te\u017c"), false);
  assert.equal(one.includes("podlinkowanych"), false);

  const samePerson = cityTourDescription(
    WARSZAWA,
    [
      show(1, "2026-11-30T18:00:00.000Z", [{ name: "Wiktor Sumli\u0144ski", slug: "wiktor" }]),
      show(2, "2026-12-01T18:00:00.000Z", [{ name: "Wiktor Sumli\u0144ski", slug: "wiktor" }]),
    ],
    2,
  );
  assert.equal(samePerson.includes("Graj\u0105 te\u017c"), false);
  assert.match(samePerson, /Stand-up w Warszawie: 2 wyst\u0119py, bilety i terminy/);

  const oneMore = cityTourDescription(
    WARSZAWA,
    [
      show(1, "2026-11-30T18:00:00.000Z", [{ name: "Wiktor Sumli\u0144ski", slug: "wiktor" }]),
      show(2, "2026-12-01T18:00:00.000Z", [{ name: "Karol Kopiec", slug: "karol" }]),
    ],
    5,
  );
  assert.match(oneMore, /5 wyst\u0119p\u00f3w, bilety i terminy\. Najbli\u017cszy: 30 listopada 2026, Wiktor Sumli\u0144ski\. Graj\u0105 te\u017c Karol Kopiec i inni\./);

  const duo = cityTourDescription(
    WARSZAWA,
    [
      show(1, "2026-11-30T18:00:00.000Z", [
        { name: "Rafa\u0142 Pacze\u015b", slug: "rafal-paczes" },
        { name: "\u0141ukasz Lotek Lodkowski", slug: "lotek" },
      ]),
      show(2, "2026-12-01T18:00:00.000Z", [{ name: "Rafa\u0142 Pacze\u015b", slug: "rafal-paczes" }]),
      show(3, "2026-12-02T18:00:00.000Z", [{ name: "Karol Kopiec", slug: "karol" }]),
    ],
    12,
  );
  assert.match(duo, /12 wyst\u0119p\u00f3w, bilety i terminy\. Najbli\u017cszy: 30 listopada 2026, Rafa\u0142 Pacze\u015b i \u0141ukasz Lotek Lodkowski\. Graj\u0105 te\u017c Karol Kopiec i inni\./);

  const twentyTwo = cityTourDescription(
    WARSZAWA,
    [show(1, "2026-11-30T18:00:00.000Z", [{ name: "Wiktor Sumli\u0144ski" }])],
    22,
  );
  assert.match(twentyTwo, /^Stand-up w Warszawie: 22 wyst\u0119py, bilety i terminy\./);
});

test("a missing bill uses a cleaned title and skips a tour headline", () => {
  const prefixed = cityTourDescription(
    WARSZAWA,
    [show(1, "2026-11-30T18:00:00.000Z", [], "Stand-up: Daniel Midas stand-up")],
    4,
  );
  assert.match(prefixed, /4 wyst\u0119py, bilety i terminy\. Najbli\u017cszy: 30 listopada 2026, Daniel Midas\./);
  assert.equal(prefixed.includes("Stand-up:"), false);

  const tour = cityTourDescription(
    WARSZAWA,
    [
      show(1, "2026-11-30T18:00:00.000Z", [], "Pacze\u015b x Lotek Tour 2 - Warszawa // II Termin"),
      show(2, "2026-12-01T18:00:00.000Z", [{ name: "Mieszko Minkiewicz", slug: "mieszko" }]),
    ],
    8,
  );
  assert.equal(tour.includes("Tour"), false);
  assert.equal(tour.includes("Pacze"), false);
  assert.match(tour, /Najbli\u017cszy: 30 listopada 2026\. Graj\u0105 te\u017c Mieszko Minkiewicz i inni\./);

  assert.equal(
    cityEventListName(show(9, "2026-11-30T18:00:00.000Z", [], "Pacze\u015b x Lotek Tour 2 - Warszawa // II Termin")),
    "Pacze\u015b x Lotek Tour 2 // II Termin",
  );
  assert.equal(
    cityEventListName(show(9, "2026-11-30T18:00:00.000Z", [{ name: "Wiktor Sumli\u0144ski" }], "Pacze\u015b x Lotek Tour 2 - Warszawa // II Termin")),
    "Wiktor Sumli\u0144ski",
  );
  assert.equal(cityEventListName(show(9, "2026-11-30T18:00:00.000Z", [], "Daniel Midas stand-up")), "Daniel Midas");
});

test("a description that cannot fit still keeps two sentences inside 160 characters", () => {
  const huge = "A".repeat(180);
  const dropped = cityTourDescription(WARSZAWA, [show(1, "2026-11-30T18:00:00.000Z", [{ name: huge }])], 1);
  assert.ok(dropped.length <= 160);
  assert.match(dropped, /bilety i terminy\./);
  assert.match(dropped, /Najbli\u017cszy: 30 listopada 2026\./);
  assert.equal(dropped.includes(huge), false);

  const left = "A".repeat(70);
  const right = "B".repeat(70);
  const shortened = cityTourDescription(
    WARSZAWA,
    [show(1, "2026-11-30T18:00:00.000Z", [{ name: left }, { name: right }])],
    2,
  );
  assert.ok(shortened.length <= 160);
  assert.match(shortened, /Najbli\u017cszy: 30 listopada 2026/);
  assert.equal(shortened.includes(`${left} i ${right}`), false);
  assert.equal(shortened.includes(left), true);
});

test("open graph and twitter reuse the city description", () => {
  const events = [
    show(1, "2026-11-30T18:00:00.000Z", [{ name: "Wiktor Sumli\u0144ski" }]),
    show(2, "2026-12-01T18:00:00.000Z", [{ name: "Mieszko Minkiewicz" }]),
    show(3, "2026-12-02T18:00:00.000Z", [{ name: "Karol Kopiec" }]),
  ];
  const description = cityTourDescription(WARSZAWA, events, 46);
  const title = cityTourDocumentTitle(WARSZAWA, events);
  const meta = contentMetadata({
    title,
    description,
    fallbackDescription: "Nadchodz\u0105ce wyst\u0119py stand-up: Warszawa. Terminy i linki do bilet\u00f3w.",
    pathname: "/trasy/warszawa",
    page: 2,
  });
  const documentTitle = "Stand-up w Warszawie \u2014 bilety i terminy 2026 \u2014 parska.";
  assert.equal(meta.description, description);
  assert.equal(meta.openGraph?.description, description);
  assert.equal(meta.twitter?.description, description);
  assert.deepEqual(meta.title, { absolute: documentTitle });
  assert.equal(meta.openGraph?.title, documentTitle);
  assert.equal(meta.twitter?.title, documentTitle);
  assert.equal(meta.alternates?.canonical, "https://parska.pl/trasy/warszawa?page=2");
  assert.equal("robots" in meta, false);
});

test("the city title uses inCity and the years of the upcoming events", () => {
  const warsaw2026 = [
    show(1, "2026-12-08T18:00:00.000Z", [{ name: "\u0141ukasz Kowalski" }]),
    show(2, "2026-12-20T18:00:00.000Z", [{ name: "Kuba Wu" }]),
  ];
  assert.equal(cityTourDocumentTitle(WARSZAWA, warsaw2026), "Stand-up w Warszawie \u2014 bilety i terminy 2026");
  assert.equal(
    cityTourDocumentTitle(WROCLAW, [show(1, "2026-12-04T19:00:00.000Z", [{ name: "Daniel Midas" }], null, "Wroc\u0142aw")]),
    "Stand-up we Wroc\u0142awiu \u2014 bilety i terminy 2026",
  );
  assert.equal(cityTourDocumentTitle(WARSZAWA, []), "Stand-up w Warszawie \u2014 bilety i terminy");
  assert.equal(
    cityTourDocumentTitle(WARSZAWA, [show(1, "not-a-date", [{ name: "Nikt" }])]),
    "Stand-up w Warszawie \u2014 bilety i terminy",
  );

  const zielona = { name: "Zielona G\u00f3ra", inCity: "w Zielonej G\u00f3rze" };
  const spanning = [
    show(2, "2027-02-02T18:00:00.000Z", [{ name: "P\u00f3\u017aniej" }]),
    show(1, "2026-12-01T18:00:00.000Z", [{ name: "Wcze\u015bniej" }]),
    show(3, "2027-06-01T16:00:00.000Z", [{ name: "Latem" }]),
  ];
  assert.equal(cityTourDocumentTitle(zielona, spanning), "Stand-up w Zielonej G\u00f3rze \u2014 bilety i terminy 2026\u20132027");
  assert.equal(
    cityTourDocumentTitle(WARSZAWA, [
      show(1, "2026-01-10T18:00:00.000Z", [{ name: "A" }]),
      show(2, "2028-03-01T18:00:00.000Z", [{ name: "B" }]),
    ]),
    "Stand-up w Warszawie \u2014 bilety i terminy 2026\u20132028",
  );

  // 23:30 UTC on 31 Dec is already 1 Jan in Europe/Warsaw. The year is not UTC and not "now".
  assert.equal(
    cityTourDocumentTitle(WARSZAWA, [show(1, "2026-12-31T23:30:00.000Z", [{ name: "Nowy Rok" }])]),
    "Stand-up w Warszawie \u2014 bilety i terminy 2027",
  );
  assert.equal(
    cityTourDocumentTitle(WARSZAWA, [show(1, "2026-12-31T22:00:00.000Z", [{ name: "Sylwester" }])]),
    "Stand-up w Warszawie \u2014 bilety i terminy 2026",
  );
  assert.equal(
    cityTourDocumentTitle(WARSZAWA, [
      show(1, "2026-12-31T22:00:00.000Z", [{ name: "Sylwester" }]),
      show(2, "2026-12-31T23:30:00.000Z", [{ name: "Nowy Rok" }]),
    ]),
    "Stand-up w Warszawie \u2014 bilety i terminy 2026\u20132027",
  );
  assert.equal(
    cityTourDocumentTitle(WARSZAWA, [show(1, "2031-05-01T18:00:00.000Z", [{ name: "Przysz\u0142o\u015b\u0107" }])]),
    "Stand-up w Warszawie \u2014 bilety i terminy 2031",
  );

  const copy = readFileSync(new URL("./city-tour-copy.ts", import.meta.url), "utf8");
  assert.match(copy, /Stand-up \$\{city\.inCity\} \\u2014 bilety i terminy/);
  assert.match(copy, /Europe\/Warsaw/);
  assert.doesNotMatch(copy, /getFullYear/);
  assert.doesNotMatch(copy, /listingCountLabel\(/);
});

test("the city description uses inCity, 21 występów, and at most 160 characters", () => {
  const warsawEvents = [
    show(2, "2026-12-10T18:00:00.000Z", [{ name: "Bartosz Zalewski" }]),
    show(1, "2026-12-08T18:00:00.000Z", [{ name: "\u0141ukasz Kowalski" }]),
    show(3, "2026-12-12T18:00:00.000Z", [{ name: "Kuba Wu" }]),
  ];
  const warsaw = cityTourDescription(WARSZAWA, warsawEvents, 39);
  assert.equal(
    warsaw,
    "Stand-up w Warszawie: 39 wyst\u0119p\u00f3w, bilety i terminy. Najbli\u017cszy: 8 grudnia 2026, \u0141ukasz Kowalski. Graj\u0105 te\u017c Bartosz Zalewski, Kuba Wu i inni.",
  );
  assert.equal(warsaw.length, 141);

  const poznan = cityTourDescription(
    { name: "Pozna\u0144", inCity: "w Poznaniu" },
    [
      show(2, "2026-12-11T18:00:00.000Z", [{ name: "Kuba Rafalski" }], null, "Pozna\u0144"),
      show(1, "2026-12-08T18:00:00.000Z", [{ name: "Maciek Brudzewski" }], null, "Pozna\u0144"),
      show(3, "2026-12-15T18:00:00.000Z", [{ name: "Daniel Midas" }], null, "Pozna\u0144"),
    ],
    21,
  );
  assert.equal(
    poznan,
    "Stand-up w Poznaniu: 21 wyst\u0119p\u00f3w, bilety i terminy. Najbli\u017cszy: 8 grudnia 2026, Maciek Brudzewski. Graj\u0105 te\u017c Kuba Rafalski, Daniel Midas i inni.",
  );
  assert.equal(poznan.includes("21 wyst\u0119p,"), false);
  assert.equal(poznan.includes("21 wyst\u0119p\u00f3w"), true);
  assert.equal(poznan.length, 144);

  const lodz = cityTourDescription(
    { name: "\u0141\u00f3d\u017a", inCity: "w \u0141odzi" },
    [
      show(2, "2026-12-16T18:00:00.000Z", [{ name: "Zbychu Grabowski" }], null, "\u0141\u00f3d\u017a"),
      show(1, "2026-12-09T18:00:00.000Z", [{ name: "Mariusz Ka\u0142amaga" }], null, "\u0141\u00f3d\u017a"),
      show(3, "2026-12-18T18:00:00.000Z", [{ name: "Patryk Gosi\u0144ski" }], null, "\u0141\u00f3d\u017a"),
    ],
    16,
  );
  assert.equal(
    lodz,
    "Stand-up w \u0141odzi: 16 wyst\u0119p\u00f3w, bilety i terminy. Najbli\u017cszy: 9 grudnia 2026, Mariusz Ka\u0142amaga. Graj\u0105 te\u017c Zbychu Grabowski, Patryk Gosi\u0144ski i inni.",
  );
  assert.equal(lodz.length, 146);

  const noun = (total: number) => {
    const text = cityTourDescription(WARSZAWA, [show(1, "2026-12-08T18:00:00.000Z", [{ name: "A" }])], total);
    const match = text.match(/^Stand-up w Warszawie: (\d+ \S+),/);
    return match?.[1] ?? text;
  };
  assert.equal(noun(1), "1 wyst\u0119p");
  assert.equal(noun(2), "2 wyst\u0119py");
  assert.equal(noun(4), "4 wyst\u0119py");
  assert.equal(noun(5), "5 wyst\u0119p\u00f3w");
  assert.equal(noun(11), "11 wyst\u0119p\u00f3w");
  assert.equal(noun(12), "12 wyst\u0119p\u00f3w");
  assert.equal(noun(14), "14 wyst\u0119p\u00f3w");
  assert.equal(noun(21), "21 wyst\u0119p\u00f3w");
  assert.equal(noun(22), "22 wyst\u0119py");
  assert.equal(noun(24), "24 wyst\u0119py");
  assert.equal(noun(25), "25 wyst\u0119p\u00f3w");
  assert.equal(noun(31), "31 wyst\u0119p\u00f3w");
  assert.equal(noun(41), "41 wyst\u0119p\u00f3w");

  const olsztyn = cityTourDescription(
    { name: "Olsztyn", inCity: "w Olsztynie" },
    [
      show(1, "2026-12-08T18:00:00.000Z", [{ name: "Anna Maria Kowalska z Olsztyna" }], null, "Olsztyn"),
      show(2, "2026-12-09T18:00:00.000Z", [{ name: "Bartosz Zalewski" }], null, "Olsztyn"),
      show(3, "2026-12-10T18:00:00.000Z", [{ name: "Patryk Gosi\u0144ski" }], null, "Olsztyn"),
    ],
    5,
  );
  assert.ok(olsztyn.length <= 160);
  assert.match(olsztyn, /^Stand-up w Olsztynie: 5 wyst\u0119p\u00f3w, bilety\. /);
  assert.equal(olsztyn.includes("i terminy"), false);
  assert.match(olsztyn, /Graj\u0105 te\u017c Bartosz Zalewski, Patryk Gosi\u0144ski i inni\./);

  for (const text of [warsaw, poznan, lodz, olsztyn]) {
    assert.ok(text.length <= 160, text);
    assert.match(text, /^Stand-up w/);
  }
});

test("the list names the first page of shows and the landing reuses one calendar read", () => {
  const items = cityTourListItems([
    show(0, "2026-11-30T18:00:00.000Z", [{ name: "Pomin" }]),
    ...Array.from({ length: 30 }, (_, index) => show(index + 1, "2026-12-01T18:00:00.000Z", [{ name: `Osoba ${index + 1}` }])),
  ]);
  assert.equal(items.length, 24);
  assert.equal(items[0]?.id, 1);
  assert.equal(items[0]?.name, "Osoba 1");

  const page = readFileSync(new URL("../app/trasy/[miasto]/screen.tsx", import.meta.url), "utf8");
  const data = readFileSync(new URL("./data.ts", import.meta.url), "utf8");
  const metaStart = page.indexOf("export async function cityTourMetadata");
  const metaEnd = page.indexOf("export async function generateMetadata");
  const meta = page.slice(metaStart, metaEnd);
  assert.match(meta, /getCityCalendarListing\(city\.name, trasyListingBucket\(new Date\(\)\)\)/);
  assert.match(meta, /listing\.ok \? cityTourDescription\(city, listing\.events, listing\.total\) : null/);
  assert.match(meta, /cityTourDocumentTitle\(city, listing\.events\)/);
  assert.doesNotMatch(meta, /getTrasyListing\(/);
  assert.doesNotMatch(meta, /preserveDescription/);
  assert.doesNotMatch(meta, /terminy i bilety/);
  assert.doesNotMatch(meta, /getFullYear|Date\.now/);

  assert.match(page, /revalidate = 1800/);
  assert.doesNotMatch(page, /force-dynamic/);
  assert.match(page, /fullCalendar\s*\?\s*getCityCalendarListing\(city\.name, trasyListingBucket\(now\)\)/);
  assert.match(page, /fullCalendar && listing\.ok && listing\.total > 0/);
  assert.match(page, /cityPageGraph\(city\.name, pageUrl, itemList\)/);
  assert.match(page, /Stand-up \$\{city\.inCity\}/);
  assert.match(page, /cityLeadParagraphs\(city\.description\)/);

  const helper = data.slice(data.indexOf("export const getCityCalendarListing"));
  assert.match(helper, /cache\(async \(cityName: string, bucket: number\)/);
  assert.match(helper, /osoba: "", miasto: cityName, od: "", doDnia: "", bilety: ""/);
  assert.match(helper, /PUBLIC_LISTING_PAGE_SIZE/);
  assert.match(helper, /nationalCatalog: false/);
  assert.match(data, /export function trasyListingBucket/);
});
