import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const run = readFileSync(new URL("./rss-run.ts", import.meta.url), "utf8");
const migration = readFileSync(
  new URL("../../supabase/migrations/20261207230000_content_items_external_id_unique.sql", import.meta.url),
  "utf8",
);

test("RSS insert goes through the conflict-safe function and tags only inserted rows", () => {
  assert.match(run, /client\.rpc\("insert_rss_content_items", \{ p_rows: rows \}\)/);
  assert.doesNotMatch(run, /from\("content_items"\)\.insert\(rows\)/);
  // Tags are matched by external_id, because the function returns fewer rows
  // when a concurrent run already stored one of them.
  assert.match(run, /peopleByExternalId\.get\(String\(item\.external_id\)\)/);
  assert.doesNotMatch(run, /personLists\[index\] \?\? \[\]\) \{\n\s+for \(const tagId/);
  assert.match(run, /return \{ inserted: insertedItems\.length, approved: insertedApproved \}/);
});

test("RSS existence check covers every status and every source", () => {
  const start = run.indexOf("async function knownExternalIds");
  const end = run.indexOf("async function categoryIdForSlug");
  const fn = run.slice(start, end);
  assert.ok(start > 0 && end > start);
  assert.doesNotMatch(fn, /eq\("source_id"/);
  assert.doesNotMatch(fn, /\.eq\("status"/);
});

test("migration adds a partial unique index and an all-status guard in the insert function", () => {
  assert.match(
    migration,
    /create unique index if not exists content_items_external_id_not_rejected_key\s+on public\.content_items \(external_id\)\s+where \(status is distinct from 'rejected'\)/,
  );
  assert.match(migration, /on conflict \(external_id\) where \(status is distinct from 'rejected'\) do nothing/);
  assert.match(migration, /where not exists \([\s\S]*existing\.external_id = r\.external_id/);
  assert.match(migration, /grant execute on function public\.insert_rss_content_items\(jsonb\) to service_role/);
  assert.doesNotMatch(migration, /delete\s+from/i);
});
