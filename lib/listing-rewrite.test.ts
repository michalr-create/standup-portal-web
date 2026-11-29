import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { listingRewritePathname, publicPathFromQueryRoute } from "./listing-rewrite.ts";

test("clean listing URLs stay on the static page", () => {
  const empty = new URLSearchParams();
  assert.equal(listingRewritePathname("/standup", empty), null);
  assert.equal(listingRewritePathname("/trasy/krakow", empty), null);
  assert.equal(listingRewritePathname("/format/wahanie", empty), null);
  assert.equal(listingRewritePathname("/rankingi", new URLSearchParams("utm_source=newsletter")), null);
  assert.equal(listingRewritePathname("/standup", new URLSearchParams("fbclid=1")), null);
});

test("listing queries rewrite to the internal dynamic route", () => {
  assert.equal(listingRewritePathname("/standup", new URLSearchParams("page=2")), "/q/standup");
  assert.equal(listingRewritePathname("/specjale", new URLSearchParams("osoba=ada")), "/q/specjale");
  assert.equal(listingRewritePathname("/rankingi", new URLSearchParams("ranking=klasyki")), "/q/rankingi");
  assert.equal(listingRewritePathname("/open-mic", new URLSearchParams("dzien=5")), "/q/open-mic");
  assert.equal(listingRewritePathname("/trasy", new URLSearchParams("miasto=Krak%C3%B3w")), "/q/trasy");
  assert.equal(
    listingRewritePathname("/trasy/krakow", new URLSearchParams("page=2")),
    "/q/trasy/krakow",
  );
  assert.equal(listingRewritePathname("/format/wahanie", new URLSearchParams("page=3")), "/q/format/wahanie");
  assert.equal(listingRewritePathname("/standuper/ada", new URLSearchParams("page=2")), null);
});

test("a direct internal URL maps back to the public path", () => {
  assert.equal(publicPathFromQueryRoute("/q/standup"), "/standup");
  assert.equal(publicPathFromQueryRoute("/q/trasy/krakow"), "/trasy/krakow");
  assert.equal(publicPathFromQueryRoute("/q"), "/");
  assert.equal(publicPathFromQueryRoute("/standup"), null);
});

test("middleware rewrites listing queries and does not refresh sessions for them", () => {
  const source = readFileSync(new URL("../middleware.ts", import.meta.url), "utf8");
  assert.match(source, /listingRewritePathname/);
  assert.match(source, /publicPathFromQueryRoute/);
  assert.match(source, /NextResponse\.rewrite/);
  assert.doesNotMatch(source, /matcher:\s*\[\s*"\/:path\*"/);
  assert.match(source, /"\/standup"/);
  assert.match(source, /"\/q\/:path\*"/);
});
