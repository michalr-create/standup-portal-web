import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { DETAIL_FETCHES_PER_CHUNK, EVENTS_CHUNK_BUDGET_MS, finalizeEventsExit } from "./events-run.ts";

test("a finished chunk counts this invocation's fetches before deciding success", () => {
  const settled = finalizeEventsExit({
    exitCode: 0,
    successes: 0,
    fetcherSuccesses: 12,
    kupbilecikUrls: 2414,
    phaseDone: true,
  });
  assert.equal(settled.successes, 12);
  assert.equal(settled.exitCode, 0);
});

test("fetches saved by an earlier chunk still count when this chunk fetched nothing", () => {
  const settled = finalizeEventsExit({
    exitCode: 0,
    successes: 40,
    fetcherSuccesses: 0,
    kupbilecikUrls: 2414,
    phaseDone: true,
  });
  assert.equal(settled.exitCode, 0);
  assert.equal(settled.successes, 40);
});

test("a full run with no fetches or no Kupbilecik URLs fails, and a database error stays a failure", () => {
  assert.equal(
    finalizeEventsExit({ exitCode: 0, successes: 0, fetcherSuccesses: 0, kupbilecikUrls: 10, phaseDone: true }).exitCode,
    1,
  );
  assert.equal(
    finalizeEventsExit({ exitCode: 0, successes: 4, fetcherSuccesses: 1, kupbilecikUrls: 0, phaseDone: true }).exitCode,
    1,
  );
  assert.equal(
    finalizeEventsExit({ exitCode: 1, successes: 0, fetcherSuccesses: 8, kupbilecikUrls: 20, phaseDone: true }).exitCode,
    1,
  );
});

test("an unfinished chunk does not fail just because URLs are not stored yet", () => {
  const settled = finalizeEventsExit({
    exitCode: 0,
    successes: 0,
    fetcherSuccesses: 3,
    kupbilecikUrls: 0,
    phaseDone: false,
  });
  assert.equal(settled.exitCode, 0);
  assert.equal(settled.successes, 3);
});

test("one events invocation is capped well under the function limit", () => {
  assert.ok(EVENTS_CHUNK_BUDGET_MS <= 60_000);
  assert.ok(EVENTS_CHUNK_BUDGET_MS < 345_000);
  assert.ok(DETAIL_FETCHES_PER_CHUNK <= 40);
  const route = readFileSync(new URL("../../../app/api/cron/events/route.ts", import.meta.url), "utf8");
  assert.match(route, /EVENTS_CHUNK_BUDGET_MS/);
  assert.doesNotMatch(route, /budgetMs:\s*600_000/);
});
