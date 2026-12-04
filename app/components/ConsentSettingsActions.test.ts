import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const require = createRequire(import.meta.url);
const ts = require("typescript") as typeof import("typescript");
const React = require("react") as typeof import("react");
const { renderToStaticMarkup } = require("react-dom/server") as typeof import("react-dom/server");

function loadActions() {
  const jsxPath = require.resolve("react/jsx-runtime");
  const dir = mkdtempSync(join(tmpdir(), "consent-actions-"));
  const viewPath = join(dir, "actions.cjs");
  const compiled = ts
    .transpileModule(readFileSync(new URL("./ConsentSettingsActions.tsx", import.meta.url), "utf8"), {
      compilerOptions: {
        jsx: ts.JsxEmit.ReactJSX,
        module: ts.ModuleKind.CommonJS,
        esModuleInterop: true,
        target: ts.ScriptTarget.ES2022,
      },
    })
    .outputText.replaceAll('require("react/jsx-runtime")', `require(${JSON.stringify(jsxPath)})`);
  writeFileSync(viewPath, compiled);
  return require(viewPath).default as (props: {
    showWatchLaterGrant: boolean;
    onSave: () => void;
    onGrant: () => void;
  }) => React.ReactElement;
}

const ConsentSettingsActions = loadActions();

function buttons(showWatchLaterGrant: boolean): string {
  return renderToStaticMarkup(
    React.createElement(ConsentSettingsActions, {
      showWatchLaterGrant,
      onSave: () => {},
      onGrant: () => {},
    }),
  );
}

function buttonTags(html: string): string[] {
  return html.match(/<button\b[^>]*>[\s\S]*?<\/button>/g) ?? [];
}

test("settings opened normally render Zapisz wybór and no watch-later grant button", () => {
  const html = buttons(false);
  assert.match(html, /Zapisz wybór/);
  assert.doesNotMatch(html, /Włącz i dodaj do listy/);
  assert.equal(buttonTags(html).length, 1);
});

test("a pending watch-later open adds the grant button with the same consent button style", () => {
  const html = buttons(true);
  const tags = buttonTags(html);
  assert.equal(tags.length, 2);
  assert.match(tags[0], /Włącz i dodaj do listy/);
  assert.match(tags[1], /Zapisz wybór/);
  assert.equal(tags[0].match(/class="([^"]*)"/)?.[1], tags[1].match(/class="([^"]*)"/)?.[1]);
  assert.equal(tags[0].match(/style="([^"]*)"/)?.[1], tags[1].match(/style="([^"]*)"/)?.[1]);
});
