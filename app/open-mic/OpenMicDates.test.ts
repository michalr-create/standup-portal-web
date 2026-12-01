import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { OpenMicDate } from "../../lib/open-mics.ts";

const require = createRequire(import.meta.url);
const ts = require("typescript") as typeof import("typescript");
const React = require("react") as typeof import("react");
const { renderToStaticMarkup } = require("react-dom/server") as typeof import("react-dom/server");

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

function loadOpenMicDates(): (props: {
  dates: OpenMicDate[];
  cycles: readonly [];
  now: Date;
  filtered: boolean;
}) => React.ReactElement {
  const dir = mkdtempSync(join(tmpdir(), "open-mic-dates-"));
  const reactPath = require.resolve("react");
  const jsxPath = require.resolve("react/jsx-runtime");
  const linkPath = join(dir, "link.cjs");
  const eventsPath = join(dir, "events.cjs");
  const slugifyPath = join(dir, "slugify.cjs");
  const landingsPath = join(dir, "landings.cjs");
  const youtubePath = join(dir, "youtube.cjs");
  const uiPath = join(dir, "ui.cjs");
  const viewPath = join(dir, "dates.cjs");

  writeFileSync(
    linkPath,
    [
      `const React = require(${JSON.stringify(reactPath)});`,
      "function Link({ href, children, ...rest }) { return React.createElement('a', { href, ...rest }, children); }",
      "module.exports = Link; module.exports.default = Link; module.exports.__esModule = true;",
    ].join("\n"),
  );
  writeFileSync(
    eventsPath,
    [
      "exports.formatEventWhen = () => 'czw, 3 gru, 19:00';",
      "exports.formatRelativeWhen = () => null;",
      "exports.terminLabel = (count) => (count === 1 ? 'termin' : 'terminów');",
      "exports.trasyHref = () => '/trasy';",
    ].join("\n"),
  );
  writeFileSync(slugifyPath, compile(readFileSync(new URL("../../lib/slugify.ts", import.meta.url), "utf8"), false));
  writeFileSync(
    landingsPath,
    compile(readFileSync(new URL("../../lib/city-landings.ts", import.meta.url), "utf8"), false)
      .replaceAll('require("./events.ts")', `require(${JSON.stringify(eventsPath)})`)
      .replaceAll('require("./slugify.ts")', `require(${JSON.stringify(slugifyPath)})`),
  );
  writeFileSync(youtubePath, compile(readFileSync(new URL("../../lib/youtube.ts", import.meta.url), "utf8"), false));
  writeFileSync(
    uiPath,
    compile(readFileSync(new URL("./ui.tsx", import.meta.url), "utf8"), true)
      .replaceAll('require("@/lib/youtube")', `require(${JSON.stringify(youtubePath)})`)
      .replaceAll('require("react/jsx-runtime")', `require(${JSON.stringify(jsxPath)})`)
      .replaceAll('require("react")', `require(${JSON.stringify(reactPath)})`),
  );
  const view = compile(readFileSync(new URL("./OpenMicDates.tsx", import.meta.url), "utf8"), true)
    .replaceAll('require("next/link")', `require(${JSON.stringify(linkPath)})`)
    .replaceAll('require("@/lib/city-landings")', `require(${JSON.stringify(landingsPath)})`)
    .replaceAll('require("@/lib/events")', `require(${JSON.stringify(eventsPath)})`)
    .replaceAll('require("./ui")', `require(${JSON.stringify(uiPath)})`)
    .replaceAll('require("react/jsx-runtime")', `require(${JSON.stringify(jsxPath)})`)
    .replaceAll('require("react")', `require(${JSON.stringify(reactPath)})`);
  writeFileSync(viewPath, view);
  return require(viewPath).default;
}

const OpenMicDates = loadOpenMicDates();
const NOW = new Date("2026-12-01T12:00:00.000Z");

function date(city: string, venue: string): OpenMicDate {
  return {
    id: 1,
    open_mic_id: null,
    title: "Open mic",
    starts_at: "2026-12-03T18:00:00.000Z",
    city,
    venue,
    provider: "other",
    url: null,
    status: "on_sale",
  };
}

function renderPlace(city: string, venue: string): string {
  return renderToStaticMarkup(
    React.createElement(OpenMicDates, {
      dates: [date(city, venue)],
      cycles: [],
      now: NOW,
      filtered: false,
    }),
  );
}

test("a date city with a landing links to /trasy and a city without one stays text", () => {
  const warsaw = renderPlace("Warszawa", "Świetlica Wolności");
  assert.match(warsaw, /href="\/trasy\/warszawa"/);
  assert.match(warsaw, /href="\/trasy\/warszawa"[^>]*>Warszawa<\/a> · Świetlica Wolności/);
  assert.match(warsaw, /class="[^"]*rounded-sm[^"]*hover:text-white/);
  assert.match(warsaw, /<p class="m-0 mt-1 text-sm" style="color:var\(--paper-dim\)">/);

  const kielce = renderPlace("Kielce", "Klub");
  assert.doesNotMatch(kielce, /href="\/trasy\//);
  assert.match(kielce, /Kielce · Klub/);
  assert.doesNotMatch(kielce, /<a\b/);
});
