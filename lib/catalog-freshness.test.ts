import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { catalogFingerprint, planCatalogRevalidate, type CatalogStamp } from "./catalog-freshness.ts";

const STAMP: CatalogStamp = {
  items: { count: 10, approvedAt: "2026-11-29T12:00:00.000Z" },
  events: { count: 4, maxId: 80, createdAt: "2026-11-20T00:00:00.000Z" },
  people: { count: 3, maxId: 9 },
  featuredAt: "2026-11-29T15:00:00.000Z",
};

test("the fingerprint changes when an approval, event, or person row changes", () => {
  const base = catalogFingerprint(STAMP);
  assert.equal(catalogFingerprint(STAMP), base);
  assert.notEqual(
    catalogFingerprint({ ...STAMP, items: { count: 11, approvedAt: "2026-11-29T12:05:00.000Z" } }),
    base,
  );
  assert.notEqual(
    catalogFingerprint({ ...STAMP, items: { count: 9, approvedAt: STAMP.items.approvedAt } }),
    base,
  );
  assert.notEqual(
    catalogFingerprint({ ...STAMP, events: { ...STAMP.events, maxId: 81 } }),
    base,
  );
  assert.notEqual(
    catalogFingerprint({ ...STAMP, people: { count: 4, maxId: 10 } }),
    base,
  );
});

test("the fingerprint changes when featured_at changes and stays the same when nothing changes", () => {
  const base = catalogFingerprint(STAMP);
  assert.equal(catalogFingerprint({ ...STAMP, featuredAt: STAMP.featuredAt }), base);
  assert.notEqual(
    catalogFingerprint({ ...STAMP, featuredAt: "2026-12-04T18:00:00.000Z" }),
    base,
  );
  assert.notEqual(catalogFingerprint({ ...STAMP, featuredAt: null }), base);
});

test("a missing cursor is seeded and an unchanged catalog is skipped", () => {
  const next = catalogFingerprint(STAMP);
  assert.equal(planCatalogRevalidate(null, next), "seed");
  assert.equal(planCatalogRevalidate(next, next), "skip");
  assert.equal(planCatalogRevalidate("items:0:", next), "refresh");
});

test("toggleFeatured invalidates the public catalog and still refreshes admin", () => {
  const actions = readFileSync(new URL("../app/admin/actions.ts", import.meta.url), "utf8");
  const start = actions.indexOf("export async function toggleFeatured");
  assert.notEqual(start, -1);
  const nextExport = actions.indexOf("\nexport async function ", start + 1);
  const body = actions.slice(start, nextExport === -1 ? undefined : nextExport);
  assert.match(body, /\.update\(\{ is_featured:[\s\S]*invalidatePublicCatalog\(\)/);
  assert.match(body, /invalidatePublicCatalog\(\);\s*revalidatePath\("\/admin"\)/);
});

test("the catalog cron is authorized like the avatar cron and skips work when nothing changed", () => {
  const route = readFileSync(new URL("../app/api/cron/revalidate-catalog/route.ts", import.meta.url), "utf8");
  const cron = readFileSync(new URL("../vercel.json", import.meta.url), "utf8");
  const invalidate = readFileSync(new URL("./invalidate-catalog.ts", import.meta.url), "utf8");
  assert.match(route, /CRON_SECRET/);
  assert.match(route, /secretsMatch/);
  assert.match(route, /planCatalogRevalidate/);
  assert.match(route, /invalidatePublicCatalog/);
  assert.match(route, /changed: false/);
  assert.match(
    route,
    /\.select\("featured_at"\)\s*\.eq\("status", "approved"\)\s*\.is\("merged_into_id", null\)\s*\.eq\("is_featured", true\)\s*\.order\("featured_at", \{ ascending: false, nullsFirst: false \}\)/,
  );
  assert.match(route, /featuredAt: featuredRow\?\.featured_at/);
  assert.match(invalidate, /revalidateTag\(CATALOG_CACHE_TAG\)/);
  assert.match(invalidate, /revalidatePath\("\/", "layout"\)/);
  assert.match(invalidate, /revalidatePath\("\/sitemap\.xml"\)/);
  assert.match(invalidate, /revalidatePath\("\/sitemap-video\.xml"\)/);
  assert.match(cron, /\/api\/cron\/youtube-avatars/);
  assert.match(cron, /0 4 1,15 \* \*/);
  assert.match(cron, /\/api\/cron\/revalidate-catalog/);
  assert.match(cron, /\*\/10 \* \* \* \*/);
});
