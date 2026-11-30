import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { catalogFingerprint, planCatalogRevalidate, type CatalogStamp } from "./catalog-freshness.ts";

const STAMP: CatalogStamp = {
  items: { count: 10, approvedAt: "2026-11-29T12:00:00.000Z" },
  events: { count: 4, maxId: 80, createdAt: "2026-11-20T00:00:00.000Z" },
  people: { count: 3, maxId: 9 },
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

test("a missing cursor is seeded and an unchanged catalog is skipped", () => {
  const next = catalogFingerprint(STAMP);
  assert.equal(planCatalogRevalidate(null, next), "seed");
  assert.equal(planCatalogRevalidate(next, next), "skip");
  assert.equal(planCatalogRevalidate("items:0:", next), "refresh");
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
  assert.match(invalidate, /revalidateTag\(CATALOG_CACHE_TAG\)/);
  assert.match(invalidate, /revalidatePath\("\/", "layout"\)/);
  assert.match(invalidate, /revalidatePath\("\/sitemap\.xml"\)/);
  assert.match(invalidate, /revalidatePath\("\/sitemap-video\.xml"\)/);
  assert.match(cron, /\/api\/cron\/youtube-avatars/);
  assert.match(cron, /0 4 1,15 \* \*/);
  assert.match(cron, /\/api\/cron\/revalidate-catalog/);
  assert.match(cron, /\*\/10 \* \* \* \*/);
});
