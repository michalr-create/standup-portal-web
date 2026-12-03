import assert from "node:assert/strict";
import { test } from "node:test";
import { warsawLocalToUtc } from "./events.ts";
import { weekendPageGraph } from "./jsonld.ts";
import { warsawWeekendWindow } from "./weekend.ts";
import {
  weekendCityLinkLine,
  weekendContentMetadata,
  weekendCrumb,
  weekendDocumentTitle,
  weekendH1,
  weekendIntroPlain,
  weekendMetaDescription,
  weekendShowClause,
  type WeekendCopyEvent,
} from "./weekend-copy.ts";

const NOW = warsawLocalToUtc(2026, 12, 2, 12, 0, 0);
const WARSZAWA = { slug: "warszawa", name: "Warszawa", inCity: "w Warszawie" };
const WROCLAW = { slug: "wroclaw", name: "Wroc\u0142aw", inCity: "we Wroc\u0142awiu" };
const ZIELONA = { slug: "zielona-gora", name: "Zielona G\u00f3ra", inCity: "w Zielonej G\u00f3rze" };

function show(
  id: number,
  year: number,
  month: number,
  day: number,
  hour: number,
  people: readonly { name: string }[],
  venue = "",
): WeekendCopyEvent {
  return {
    id,
    starts_at: warsawLocalToUtc(year, month, day, hour, 0, 0).toISOString(),
    people,
    venue,
    city: "Warszawa",
    title: people[0]?.name ?? null,
  };
}

test("this weekend uses inCity as written, in the title, H1, intro and description", () => {
  const window = warsawWeekendWindow(NOW);
  const events = [
    show(1, 2026, 12, 4, 19, [{ name: "Roman Kostelecki" }], "Resort Komedii"),
    show(2, 2026, 12, 5, 18, [{ name: "Anna Kowalska" }]),
    show(3, 2026, 12, 5, 20, [{ name: "Jan Nowak" }]),
    show(4, 2026, 12, 6, 17, [{ name: "Ewa Wi\u015bniewska" }]),
  ];
  const view = { kind: "this" as const, window, events };

  assert.equal(weekendDocumentTitle(WARSZAWA, view), "Stand-up w ten weekend w Warszawie \u2014 terminy i bilety");
  assert.equal(weekendH1(WARSZAWA, view), "Stand-up w ten weekend w Warszawie");
  assert.equal(weekendCrumb(view), "Ten weekend");
  assert.equal(
    weekendIntroPlain(WARSZAWA, view, NOW),
    "W ten weekend (4\u20136 grudnia) w Warszawie graj\u0105 cztery og\u0142oszone wyst\u0119py stand-upu. Daty, miejsca i linki do bilet\u00f3w s\u0105 poni\u017cej. Pe\u0142ny kalendarz \u2014 tak\u017ce w tygodniu \u2014 jest na stronie stand-upu w Warszawie.",
  );
  assert.equal(
    weekendMetaDescription(WARSZAWA, view, NOW),
    "Stand-up w ten weekend w Warszawie: 4 wyst\u0119py, bilety. 4 grudnia gra Roman Kostelecki w Resort Komedii. Pe\u0142ny kalendarz na parska.pl.",
  );
  assert.equal(weekendMetaDescription(WARSZAWA, view, NOW).length <= 160, true);

  assert.equal(weekendDocumentTitle(WROCLAW, view), "Stand-up w ten weekend we Wroc\u0142awiu \u2014 terminy i bilety");
  assert.equal(weekendH1(WROCLAW, view), "Stand-up w ten weekend we Wroc\u0142awiu");
  assert.match(weekendIntroPlain(WROCLAW, view, NOW), /^W ten weekend \(4\u20136 grudnia\) we Wroc\u0142awiu graj\u0105 /);
  assert.equal(weekendIntroPlain(WROCLAW, view, NOW).includes("w we "), false);
  assert.equal(weekendIntroPlain(WROCLAW, view, NOW).includes("w w "), false);

  const link = weekendCityLinkLine(WARSZAWA, view);
  assert.deepEqual(link, {
    href: "/trasy/warszawa/weekend",
    prefix: "Szukasz planu na ten weekend?",
    label: "Stand-up w ten weekend w Warszawie",
  });

  const meta = weekendContentMetadata(WARSZAWA, view, NOW);
  assert.equal(meta.alternates?.canonical, "https://parska.pl/trasy/warszawa/weekend");
  assert.deepEqual(meta.robots, { index: true, follow: true });
  assert.equal(meta.description, weekendMetaDescription(WARSZAWA, view, NOW));
});

test("a later weekend names the dates and keeps the year when January is still next year", () => {
  const later = selectLater();
  assert.equal(
    weekendDocumentTitle(WARSZAWA, later),
    "Stand-up w weekend 15\u201317 stycznia w Warszawie \u2014 terminy i bilety",
  );
  assert.equal(weekendH1(WARSZAWA, later), "Stand-up w weekend 15\u201317 stycznia w Warszawie");
  assert.equal(weekendCrumb(later), "Weekend 15\u201317 stycznia");
  assert.equal(
    weekendIntroPlain(WARSZAWA, later, NOW),
    "W najbli\u017cszy weekend nie mamy jeszcze og\u0142oszonych wyst\u0119p\u00f3w w Warszawie. Poni\u017cej jest kolejny weekend z terminami: 15\u201317 stycznia 2027. Pe\u0142ny kalendarz, tak\u017ce w tygodniu, jest na stronie stand-upu w Warszawie.",
  );
  assert.match(
    weekendMetaDescription(WARSZAWA, later, NOW),
    /^Stand-up w weekend 15\u201317 stycznia 2027 w Warszawie: 1 wyst\u0119p, bilety\. 15 stycznia 2027 gra Roman Kostelecki/,
  );
  assert.deepEqual(weekendCityLinkLine(WARSZAWA, later), {
    href: "/trasy/warszawa/weekend",
    prefix: null,
    label: "Najbli\u017cszy weekend z terminami: 15\u201317 stycznia",
  });
  const meta = weekendContentMetadata(WARSZAWA, later, NOW);
  assert.equal(meta.alternates?.canonical, "https://parska.pl/trasy/warszawa/weekend");
  assert.deepEqual(meta.robots, { index: true, follow: true });
});

test("an empty horizon is noindex, follow and keeps a self canonical", () => {
  const view = { kind: "empty" as const };
  assert.equal(
    weekendDocumentTitle(ZIELONA, view),
    "Stand-up w ten weekend w Zielonej G\u00f3rze \u2014 terminy i bilety",
  );
  assert.equal(weekendH1(ZIELONA, view), "Stand-up w ten weekend w Zielonej G\u00f3rze");
  assert.equal(weekendCrumb(view), "Ten weekend");
  assert.equal(
    weekendIntroPlain(ZIELONA, view, NOW),
    "Na ten moment nie mamy og\u0142oszonych wyst\u0119p\u00f3w weekendowych w Zielonej G\u00f3rze. W tygodniu terminy s\u0105 na stronie stand-upu w Zielonej G\u00f3rze.",
  );
  const meta = weekendContentMetadata(ZIELONA, view, NOW);
  assert.equal(meta.alternates?.canonical, "https://parska.pl/trasy/zielona-gora/weekend");
  assert.deepEqual(meta.robots, { index: false, follow: true });
  assert.equal(meta.description, weekendIntroPlain(ZIELONA, view, NOW));
  assert.equal(String(meta.alternates?.canonical).includes("?"), false);
});

test("the count clause follows Polish agreement", () => {
  assert.equal(weekendShowClause(1), "gra jeden og\u0142oszony wyst\u0119p");
  assert.equal(weekendShowClause(2), "graj\u0105 dwa og\u0142oszone wyst\u0119py");
  assert.equal(weekendShowClause(4), "graj\u0105 cztery og\u0142oszone wyst\u0119py");
  assert.equal(weekendShowClause(5), "gra 5 og\u0142oszonych wyst\u0119p\u00f3w");
  assert.equal(weekendShowClause(12), "gra 12 og\u0142oszonych wyst\u0119p\u00f3w");
  assert.equal(weekendShowClause(22), "graj\u0105 22 og\u0142oszone wyst\u0119py");
});

test("JSON-LD is the city trail plus ItemList, and never an Event node", () => {
  const window = warsawWeekendWindow(NOW);
  const filled = weekendPageGraph({
    cityName: "Warszawa",
    cityPath: "/trasy/warszawa",
    pagePath: "/trasy/warszawa/weekend",
    crumb: "Ten weekend",
    listName: "Stand-up w ten weekend w Warszawie",
    listing: {
      total: 2,
      items: [
        { id: 10, name: "Roman Kostelecki" },
        { id: 0, name: "Pomin" },
      ],
    },
  });
  const nodes = filled["@graph"] as Record<string, unknown>[];
  assert.deepEqual(nodes.map((node) => node["@type"]), ["BreadcrumbList", "ItemList"]);
  const crumbs = nodes[0]?.itemListElement as { name: string; item: string }[];
  assert.deepEqual(
    crumbs.map((item) => [item.name, item.item]),
    [
      ["Start", "https://parska.pl/"],
      ["Trasy", "https://parska.pl/trasy"],
      ["Warszawa", "https://parska.pl/trasy/warszawa"],
      ["Ten weekend", "https://parska.pl/trasy/warszawa/weekend"],
    ],
  );
  const list = nodes[1] ?? {};
  assert.equal(list.name, "Stand-up w ten weekend w Warszawie");
  assert.equal(list.numberOfItems, 2);
  const elements = list.itemListElement as { position: number; name: string; url: string; item: string }[];
  assert.deepEqual(elements.map((item) => [item.position, item.name, item.url, item.item]), [
    [1, "Roman Kostelecki", "https://parska.pl/wystep/10", "https://parska.pl/wystep/10"],
  ]);
  assert.equal(JSON.stringify(filled).includes("\"Event\""), false);

  const laterCrumb = weekendPageGraph({
    cityName: "Warszawa",
    cityPath: "/trasy/warszawa",
    pagePath: "/trasy/warszawa/weekend",
    crumb: "Weekend 15\u201317 stycznia",
    listName: "Stand-up w weekend 15\u201317 stycznia w Warszawie",
    listing: null,
  });
  const laterCrumbs = (laterCrumb["@graph"] as { itemListElement: { name: string }[] }[])[0]?.itemListElement;
  assert.equal(laterCrumbs?.[3]?.name, "Weekend 15\u201317 stycznia");
  assert.equal((laterCrumb["@graph"] as unknown[]).length, 1);
  assert.equal(JSON.stringify(laterCrumb).includes("ItemList"), false);
  assert.equal(window.friday, "2026-12-04");
});

function selectLater() {
  const january = warsawWeekendWindow(warsawLocalToUtc(2027, 1, 16, 12, 0, 0));
  return {
    kind: "later" as const,
    window: january,
    events: [show(8, 2027, 1, 15, 19, [{ name: "Roman Kostelecki" }])],
  };
}
