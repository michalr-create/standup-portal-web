import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { warsawLocalToUtc } from "./events.ts";
import { formatWeekendRange, selectWeekend, warsawWeekendWindow, type WeekendWindow } from "./weekend.ts";
import {
  weekendContentMetadata,
  weekendCrumb,
  weekendDocumentTitle,
  weekendH1,
  type WeekendCopyEvent,
} from "./weekend-copy.ts";

const require = createRequire(import.meta.url);
const ts = require("typescript") as typeof import("typescript");
const React = require("react") as typeof import("react");
const { renderToStaticMarkup } = require("react-dom/server") as typeof import("react-dom/server");

const NOW = warsawLocalToUtc(2026, 12, 2, 12, 0, 0);
const WARSZAWA = { slug: "warszawa", name: "Warszawa", inCity: "w Warszawie" };
const KRAKOW = { slug: "krakow", name: "Krak\u00f3w", inCity: "w Krakowie" };
const ZIELONA = { slug: "zielona-gora", name: "Zielona G\u00f3ra", inCity: "w Zielonej G\u00f3rze" };

function compile(source: string): string {
  return ts.transpileModule(source, {
    compilerOptions: {
      jsx: ts.JsxEmit.ReactJSX,
      module: ts.ModuleKind.CommonJS,
      esModuleInterop: true,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText;
}

function load(source: string, stubs: Record<string, unknown> = {}): Record<string, unknown> {
  const reactPath = require.resolve("react");
  const jsxPath = require.resolve("react/jsx-runtime");
  const localRequire = (id: string) => {
    if (id === "react" || id === "react.js") return require(reactPath);
    if (id === "react/jsx-runtime" || id === "react/jsx-runtime.js") return require(jsxPath);
    if (id in stubs) return stubs[id];
    return require(id);
  };
  const compiled = { exports: {} as Record<string, unknown> };
  new Function("require", "exports", "module", compile(source))(localRequire, compiled.exports, compiled);
  return compiled.exports;
}

function loadHeading(): (props: { text: string; range: string | null }) => React.ReactNode {
  const file = readFileSync(new URL("../app/trasy/[miasto]/weekend/WeekendH1Text.tsx", import.meta.url), "utf8");
  return load(file).default as (props: { text: string; range: string | null }) => React.ReactNode;
}

function loadCrumbs(): (props: {
  crumbs: readonly { label: string; href?: string }[];
  lastItemClassName?: string;
}) => React.ReactElement {
  const file = readFileSync(new URL("../app/components/Breadcrumbs.tsx", import.meta.url), "utf8");
  const Link = ({ href, className, children }: { href: string; className?: string; children?: React.ReactNode }) =>
    React.createElement("a", { href, className }, children);
  return load(file, {
    "next/link": { __esModule: true, default: Link },
    "next/link.js": { __esModule: true, default: Link },
  }).default as (props: {
    crumbs: readonly { label: string; href?: string }[];
    lastItemClassName?: string;
  }) => React.ReactElement;
}

const WeekendH1Text = loadHeading();
const Breadcrumbs = loadCrumbs();

function renderH1(text: string, range: string | null): string {
  return renderToStaticMarkup(
    React.createElement(
      "h1",
      null,
      React.createElement(WeekendH1Text, { text, range }),
      React.createElement("span", { className: "dot-accent" }, "."),
    ),
  );
}

function visible(html: string): string {
  return html.replace(/<[^>]+>/g, "");
}

function withoutNowrap(html: string): string {
  return html.replace(' class="whitespace-nowrap"', "").replace(" whitespace-nowrap", "");
}

test("the H1 renders the date range in a nowrap span and keeps the dot after it", () => {
  const sameMonth = warsawWeekendWindow(NOW, 1);
  assert.equal(formatWeekendRange(sameMonth, false), "11\u201313 grudnia");
  const later = { kind: "later" as const, window: sameMonth, events: [] as WeekendCopyEvent[] };
  const text = weekendH1(WARSZAWA, later);
  assert.equal(text, "Stand-up w weekend 11\u201313 grudnia w Warszawie");
  assert.equal(weekendDocumentTitle(WARSZAWA, later), `${text} \u2014 terminy i bilety`);
  assert.equal(weekendCrumb(later), "Weekend 11\u201313 grudnia");

  const html = renderH1(text, formatWeekendRange(sameMonth, false));
  assert.equal(
    html,
    '<h1>Stand-up w weekend <span class="whitespace-nowrap">11\u201313 grudnia</span> w Warszawie<span class="dot-accent">.</span></h1>',
  );
  assert.equal(visible(html), `${text}.`);
  assert.equal(html.indexOf("whitespace-nowrap") < html.indexOf("dot-accent"), true);

  const early = formatWeekendRange(warsawWeekendWindow(NOW, 0), false);
  assert.equal(early, "4\u20136 grudnia");
  const earlyText = `Stand-up w weekend ${early} w Warszawie`;
  assert.match(renderH1(earlyText, early), /<span class="whitespace-nowrap">4\u20136 grudnia<\/span>/);

  const crossMonth = warsawWeekendWindow(warsawLocalToUtc(2026, 10, 26, 0, 0, 0));
  const crossRange = formatWeekendRange(crossMonth, false);
  assert.equal(crossRange, "30 pa\u017adziernika\u20131 listopada");
  const crossText = weekendH1(KRAKOW, { kind: "later", window: crossMonth, events: [] });
  const crossHtml = renderH1(crossText, crossRange);
  assert.match(crossHtml, /<span class="whitespace-nowrap">30 pa\u017adziernika\u20131 listopada<\/span> w Krakowie/);
  assert.equal(visible(crossHtml), `${crossText}.`);

  const crossYear: WeekendWindow = {
    index: 1,
    friday: "2026-12-31",
    sunday: "2027-01-02",
    start: new Date(0),
    end: new Date(0),
  };
  const yearRange = formatWeekendRange(crossYear, false);
  assert.equal(yearRange, "31 grudnia 2026\u20132 stycznia 2027");
  const yearText = `Stand-up w weekend ${yearRange} ${WARSZAWA.inCity}`;
  const yearHtml = renderH1(yearText, yearRange);
  assert.match(yearHtml, /<span class="whitespace-nowrap">31 grudnia 2026\u20132 stycznia 2027<\/span>/);
  assert.equal(visible(yearHtml), `${yearText}.`);

  const current = weekendH1(ZIELONA, { kind: "this", window: warsawWeekendWindow(NOW), events: [] });
  const currentHtml = renderH1(current, null);
  assert.equal(currentHtml, `<h1>${current}<span class="dot-accent">.</span></h1>`);
  assert.doesNotMatch(currentHtml, /whitespace-nowrap/);
  assert.equal(renderH1(current, "11\u201313 grudnia"), currentHtml);
});

test("the last breadcrumb stays on one line only when the weekend page asks", () => {
  const crumbs = [
    { href: "/", label: "Start" },
    { href: "/trasy", label: "Trasy" },
    { href: "/trasy/zielona-gora", label: "Zielona G\u00f3ra" },
    { label: "Ten weekend" },
  ];
  const plain = renderToStaticMarkup(React.createElement(Breadcrumbs, { crumbs }));
  const wrapped = renderToStaticMarkup(
    React.createElement(Breadcrumbs, { crumbs, lastItemClassName: "whitespace-nowrap" }),
  );
  assert.doesNotMatch(plain, /whitespace-nowrap/);
  assert.match(plain, /<span aria-current="page" style="color:var\(--paper-dim\)">Ten weekend<\/span>/);
  assert.match(
    wrapped,
    /<span aria-current="page" style="color:var\(--paper-dim\)" class="whitespace-nowrap">Ten weekend<\/span>/,
  );
  assert.equal(withoutNowrap(wrapped), plain);

  const dated = renderToStaticMarkup(
    React.createElement(Breadcrumbs, {
      crumbs: [...crumbs.slice(0, 3), { label: "Weekend 11\u201313 grudnia" }],
      lastItemClassName: "whitespace-nowrap",
    }),
  );
  assert.match(
    dated,
    /<span aria-current="page" style="color:var\(--paper-dim\)" class="whitespace-nowrap">Weekend 11\u201313 grudnia<\/span>/,
  );

  const other = renderToStaticMarkup(
    React.createElement(Breadcrumbs, {
      crumbs: [
        { href: "/", label: "Start" },
        { label: "Standuperzy" },
      ],
    }),
  );
  assert.doesNotMatch(other, /whitespace-nowrap|class=""/);
  assert.match(other, /<span aria-current="page" style="color:var\(--paper-dim\)">Standuperzy<\/span>/);

  for (const path of [
    "../app/standuperzy/page.tsx",
    "../app/components/CollectionChrome.tsx",
    "../app/components/CategoryListing.tsx",
    "../app/trasy/screen.tsx",
  ]) {
    assert.doesNotMatch(readFileSync(new URL(path, import.meta.url), "utf8"), /lastItemClassName/);
  }
});

test("a noindex city (empty horizon) has no weekend link on the city page", () => {
  assert.equal(selectWeekend(NOW, []), null);
  const thursday = warsawLocalToUtc(2026, 12, 3, 19, 0, 0).toISOString();
  assert.equal(selectWeekend(NOW, [{ id: 1, starts_at: thursday }]), null);
  const meta = weekendContentMetadata(ZIELONA, { kind: "empty" }, NOW);
  assert.deepEqual(meta.robots, { index: false, follow: true });
  assert.equal(JSON.stringify(meta).includes("whitespace-nowrap"), false);
  assert.equal(JSON.stringify(meta).includes("<span"), false);

  const city = readFileSync(new URL("../app/trasy/[miasto]/screen.tsx", import.meta.url), "utf8");
  assert.match(city, /const weekendLink = weekendPick \? weekendCityLinkLine\(city, weekendPick\) : null/);
  const h1Close = city.indexOf("</h1>");
  const linkAt = city.indexOf("{weekendLink ? (");
  const leadAt = city.indexOf("{leadLinked.map");
  assert.ok(h1Close !== -1 && linkAt > h1Close && leadAt > linkAt);
  assert.equal(city.match(/\{weekendLink \? \(/g)?.length, 1);
  assert.equal(city.match(/<Link href=\{weekendLink\.href\}/g)?.length, 1);
  const anchor = city.slice(linkAt, city.indexOf(") : null}", linkAt));
  assert.match(anchor, /m-0 mt-4 max-w-2xl text-\[15px\] md:text-\[17px\]/);
  assert.match(anchor, /weekendLink\.prefix/);
  assert.match(anchor, /weekendLink\.label/);
  assert.doesNotMatch(anchor, /whitespace-nowrap/);
});
