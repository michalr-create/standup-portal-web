import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { DETAIL_FETCHES_PER_CHUNK, EVENTS_CHUNK_BUDGET_MS, finalizeEventsExit, kupbilecikDetailBudget, orderDetailIds, promoteMissingPosters } from "./events-run.ts";
import { planPosterBackfill, POSTER_BACKFILL_PER_CHUNK } from "./posters.ts";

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
  assert.equal(DETAIL_FETCHES_PER_CHUNK, 25);
  assert.ok(DETAIL_FETCHES_PER_CHUNK <= 40);
  assert.ok(POSTER_BACKFILL_PER_CHUNK > 0);
  assert.ok(POSTER_BACKFILL_PER_CHUNK <= 8);
  assert.ok(POSTER_BACKFILL_PER_CHUNK <= DETAIL_FETCHES_PER_CHUNK);
  assert.equal(kupbilecikDetailBudget(0), DETAIL_FETCHES_PER_CHUNK);
  assert.equal(kupbilecikDetailBudget(4), DETAIL_FETCHES_PER_CHUNK - 4);
  assert.equal(kupbilecikDetailBudget(DETAIL_FETCHES_PER_CHUNK), 0);
  assert.equal(kupbilecikDetailBudget(40), 0);
  const route = readFileSync(new URL("../../../app/api/cron/events/route.ts", import.meta.url), "utf8");
  assert.match(route, /EVENTS_CHUNK_BUDGET_MS/);
  assert.doesNotMatch(route, /budgetMs:\s*600_000/);
});

const NOW = Date.parse("2026-11-30T12:00:00Z");

test("Kupbilecik rows with an empty poster jump ahead of the discovery queue", () => {
  const discovered = {
    "100": "https://www.kupbilecik.pl/pl/event/100/a",
    "224663": "https://www.kupbilecik.pl/pl/event/224663/choszczno/igor-kwiatkowski",
  };
  const events = [
    {
      ticket_provider: "kupbilecik",
      external_id: "100",
      ticket_url: discovered["100"],
      starts_at: "2026-12-01T18:00:00.000Z",
      status: "on_sale",
      image_url: "https://assets.kupbilecik.pl/img/baza/1/a_600x400.jpg",
    },
    {
      ticket_provider: "kupbilecik",
      external_id: "224663",
      ticket_url: discovered["224663"],
      starts_at: "2027-01-23T18:00:00.000Z",
      status: "on_sale",
      image_url: null,
    },
    {
      ticket_provider: "bilety24",
      external_id: "9",
      ticket_url: "https://bilety24.pl/x",
      starts_at: "2026-12-02T18:00:00.000Z",
      status: "on_sale",
      image_url: null,
    },
  ];
  const ids = orderDetailIds({ ...discovered }, events, NOW);
  assert.equal(ids[0], "224663");
  assert.equal(ids[1], "100");
  assert.equal(ids.includes("9"), false);
});

test("an in-progress detail cursor fetches empty posters before the rest of the catalog", () => {
  const urls: Record<string, string> = {};
  const detailIds = Array.from({ length: 2414 }, (_, index) => String(index + 1));
  urls["224663"] = "https://www.kupbilecik.pl/pl/event/224663/choszczno/igor-kwiatkowski";
  detailIds[2343] = "224663";
  const events = [
    {
      ticket_provider: "kupbilecik",
      external_id: "224663",
      ticket_url: urls["224663"],
      starts_at: "2027-01-23T18:00:00.000Z",
      status: "on_sale",
      image_url: "http://assets.kupbilecik.pl/img/not-https.jpg",
    },
  ];
  const next = promoteMissingPosters(detailIds, 150, urls, events, NOW);
  assert.equal(next[150], "224663");
  assert.equal(next.filter((id) => id === "224663").length, 1);
  assert.equal(next.length, detailIds.length);
});

test("poster backfill takes a few future Going, eBilet and Kupbilecik rows and leaves a stored poster alone", () => {
  const poster = "https://assets.kupbilecik.pl/img/baza/1/a_600x400.jpg";
  const events = [
    { ticket_provider: "going", external_id: "paczes:2026-12-01:19:00", ticket_url: "https://goingapp.pl/wydarzenie/paczes/a", starts_at: "2026-12-01T18:00:00.000Z", status: "on_sale", image_url: null },
    { ticket_provider: "going", external_id: "paczes:2026-12-02:19:00", ticket_url: "https://goingapp.pl/wydarzenie/paczes/b", starts_at: "2026-12-02T18:00:00.000Z", status: "on_sale", image_url: "" },
    { ticket_provider: "ebilet", external_id: "kalamaga:2026-12-19:1900", ticket_url: "https://www.ebilet.pl/widowiska/stand-up/mariusz-kalamaga", starts_at: "2026-12-19T18:00:00.000Z", status: "on_sale", image_url: null },
    { ticket_provider: "ebilet", external_id: "kalamaga:2026-12-21:1800", ticket_url: "https://www.ebilet.pl/widowiska/stand-up/mariusz-kalamaga", starts_at: "2026-12-21T17:00:00.000Z", status: "sold_out", image_url: null },
    { ticket_provider: "ebilet", external_id: "kalamaga:2200-01-01:1500", ticket_url: "https://www.ebilet.pl/widowiska/stand-up/mariusz-kalamaga", starts_at: "2200-01-01T14:00:00.000Z", status: "on_sale", image_url: null },
    { ticket_provider: "kupbilecik", external_id: "224663", ticket_url: "https://www.kupbilecik.pl/pl/event/224663/choszczno/igor-kwiatkowski", starts_at: "2027-01-23T18:00:00.000Z", status: "on_sale", image_url: null },
    { ticket_provider: "kupbilecik", external_id: "224667", ticket_url: "https://www.kupbilecik.pl/pl/event/224667/police/igor-kwiatkowski", starts_at: "2027-01-24T17:00:00.000Z", status: "on_sale", image_url: "https://parska.pl/og-default.png" },
    { ticket_provider: "kupbilecik", external_id: "50", ticket_url: "https://www.kupbilecik.pl/pl/event/50/done", starts_at: "2026-12-03T18:00:00.000Z", status: "on_sale", image_url: poster },
    { ticket_provider: "bilety24", external_id: "1613", ticket_url: "https://bilety24.pl/x", starts_at: "2026-12-04T18:00:00.000Z", status: "on_sale", image_url: null },
    { ticket_provider: "kupbilecik", external_id: "past", ticket_url: "https://www.kupbilecik.pl/pl/event/1/past", starts_at: "2020-01-01T18:00:00.000Z", status: "on_sale", image_url: null },
  ];
  const tasks = planPosterBackfill(events, new Date(NOW));
  assert.deepEqual(tasks.map((task) => task.kind), ["going", "ebilet", "kupbilecik", "kupbilecik"]);
  assert.equal(tasks.filter((task) => task.kind === "going").length, 1);
  assert.equal(tasks.filter((task) => task.kind === "ebilet").length, 1);
  const again = planPosterBackfill(events, new Date(NOW), 8, new Set(["https://www.kupbilecik.pl/pl/event/224663/choszczno/igor-kwiatkowski"]), true);
  assert.deepEqual(again.map((task) => task.kind), ["ebilet", "kupbilecik"]);
});
