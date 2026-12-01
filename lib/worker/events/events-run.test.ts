import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { DETAIL_FETCHES_PER_CHUNK, EVENTS_CHUNK_BUDGET_MS, finalizeEventsExit, freshEventsCursor, kupbilecikDetailBudget, orderDetailIds, POSTER_BACKFILL_RETRY_MS, promoteMissingPosters, retryPosterBackfill, runEventsChunk, writeDrafts } from "./events-run.ts";
import { Fetcher } from "./http.ts";
import type { EventDraft } from "./plan.ts";
import { warsawParts } from "./parsing.ts";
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

const KEPT_POSTER = "https://res.cloudinary.com/dr89d8ldb/image/upload/keep.jpg";
const FRESH_POSTER = "https://res.cloudinary.com/dr89d8ldb/image/upload/fresh.jpg";
const KEPT_ADDRESS = "ul. Lazienkowska 6a, Warszawa";

function draft(overrides: Partial<EventDraft>): EventDraft {
  return {
    personId: 1,
    personIds: [],
    title: "Program",
    startsAt: new Date("2027-12-01T18:00:00.000Z"),
    city: "Warszawa",
    venue: "Torwar",
    venueAddress: null,
    priceFrom: null,
    currency: "PLN",
    status: "on_sale",
    ticketUrl: "https://goingapp.pl/wydarzenie/show",
    ticketProvider: "going",
    externalId: "show:2027-12-01:19:00",
    baseId: "show:2027-12-01:19:00",
    imageUrl: null,
    eventId: null,
    storedExternalId: null,
    retireIds: [],
    obsoleteLinks: [],
    ...overrides,
  };
}

type Row = Record<string, unknown>;

function memoryClient(initial: Row[], options?: { dropPoster?: boolean }) {
  const events = new Map<string, Row>();
  for (const row of initial) events.set(`${row.ticket_provider}\0${row.external_id}`, { ...row });
  const upserts: { table: string; rows: Row[] }[] = [];

  function mergeBatch(batch: Row[]) {
    const columns = new Set<string>();
    for (const row of batch) for (const key of Object.keys(row)) columns.add(key);
    for (const row of batch) {
      const id = `${row.ticket_provider}\0${row.external_id}`;
      const existing = events.get(id) ?? {};
      const next: Row = { ...existing };
      for (const column of columns) next[column] = Object.prototype.hasOwnProperty.call(row, column) ? row[column] : null;
      if (next.id == null) next.id = 8000 + events.size + 1;
      if (options?.dropPoster) next.image_url = null;
      events.set(id, next);
    }
  }

  function rowsOf(table: string): Row[] {
    if (table === "events") return [...events.values()].map((row) => ({ ...row }));
    if (table === "people") return [{ id: 1, name: "Rafał Pacześ" }];
    return [];
  }

  function selectChain(table: string) {
    let filtered = rowsOf(table);
    const chain = {
      range() {
        return chain;
      },
      order() {
        return chain;
      },
      eq(column: string, value: unknown) {
        filtered = filtered.filter((row) => row[column] === value);
        return chain;
      },
      in(column: string, values: unknown[]) {
        const allowed = new Set(values);
        filtered = filtered.filter((row) => allowed.has(row[column]));
        return chain;
      },
      then(onFulfilled: (value: { data: Row[]; error: null }) => unknown, onRejected?: (reason: unknown) => unknown) {
        return Promise.resolve({ data: filtered.map((row) => ({ ...row })), error: null as null }).then(onFulfilled, onRejected);
      },
    };
    return chain;
  }

  const client = {
    from(table: string) {
      return {
        select() {
          return selectChain(table);
        },
        upsert(rows: Row[]) {
          upserts.push({ table, rows: rows.map((row) => ({ ...row })) });
          if (table === "events") mergeBatch(rows);
          const echoed = rows.map((row) => {
            const stored = events.get(`${row.ticket_provider}\0${row.external_id}`);
            return { ...row, id: stored?.id ?? row.id };
          });
          const result = { data: echoed, error: null as null };
          return {
            select() {
              return Promise.resolve(result);
            },
            then(onFulfilled: (value: { data: null; error: null }) => unknown, onRejected?: (reason: unknown) => unknown) {
              return Promise.resolve({ data: null, error: null as null }).then(onFulfilled, onRejected);
            },
          };
        },
        update(payload: Row) {
          return {
            eq(column: string, value: unknown) {
              if (table === "events" && column === "id") {
                for (const [key, row] of events) {
                  if (row.id === value) events.set(key, { ...row, ...payload });
                }
              }
              return Promise.resolve({ data: null, error: null });
            },
          };
        },
        delete() {
          const chain = {
            eq() {
              return chain;
            },
            in() {
              return Promise.resolve({ data: null, error: null });
            },
            then(onFulfilled: (value: { data: null; error: null }) => unknown, onRejected?: (reason: unknown) => unknown) {
              return Promise.resolve({ data: null, error: null as null }).then(onFulfilled, onRejected);
            },
          };
          return chain;
        },
        insert(rows: Row[]) {
          return Promise.resolve({ data: rows, error: null });
        },
      };
    },
  };

  return { client: client as never, upserts, events };
}

test("a batch with a stored poster and a row without one does not mix key sets or clear the poster", async () => {
  const db = memoryClient([
    {
      id: 9001,
      person_id: 1,
      ticket_provider: "going",
      external_id: "keep:2027-12-01:19:00",
      image_url: KEPT_POSTER,
      venue_address: KEPT_ADDRESS,
      price_from: 119,
      city: "Warszawa",
      venue: "Torwar",
      status: "on_sale",
      ticket_url: "https://goingapp.pl/wydarzenie/keep",
      currency: "PLN",
      title: "Program",
    },
  ]);
  await writeDrafts(
    db.client,
    [
      draft({
        eventId: 9001,
        externalId: "keep:2027-12-01:19:00",
        baseId: "keep:2027-12-01:19:00",
        storedExternalId: "keep:2027-12-01:19:00",
        ticketUrl: "https://goingapp.pl/wydarzenie/keep",
        imageUrl: null,
        venueAddress: null,
        priceFrom: null,
      }),
      draft({
        externalId: "fresh:2027-12-02:19:00",
        baseId: "fresh:2027-12-02:19:00",
        ticketUrl: "https://goingapp.pl/wydarzenie/fresh",
        imageUrl: FRESH_POSTER,
        venueAddress: "Rynek 1, Warszawa",
        priceFrom: 80,
      }),
    ],
    [],
    [],
    "2026-12-01T16:30:00.000Z",
  );
  const eventUpserts = db.upserts.filter((call) => call.table === "events").map((call) => call.rows);
  assert.equal(eventUpserts.length, 2);
  for (const batch of eventUpserts) {
    const sets = new Set(batch.map((row) => Object.keys(row).sort().join("\0")));
    assert.equal(sets.size, 1);
  }
  const keepBatch = eventUpserts.find((batch) => batch.some((row) => row.external_id === "keep:2027-12-01:19:00"));
  const freshBatch = eventUpserts.find((batch) => batch.some((row) => row.external_id === "fresh:2027-12-02:19:00"));
  assert.ok(keepBatch);
  assert.ok(freshBatch);
  assert.notEqual(keepBatch, freshBatch);
  const keepPayload = keepBatch!.find((row) => row.external_id === "keep:2027-12-01:19:00")!;
  assert.equal("image_url" in keepPayload, false);
  assert.equal("venue_address" in keepPayload, false);
  assert.equal("price_from" in keepPayload, false);
  const kept = db.events.get("going\0keep:2027-12-01:19:00");
  assert.equal(kept?.image_url, KEPT_POSTER);
  assert.equal(kept?.venue_address, KEPT_ADDRESS);
  assert.equal(kept?.price_from, 119);
  assert.equal(kept?.source_checked_at, "2026-12-01T16:30:00.000Z");
  assert.equal(db.events.get("going\0fresh:2027-12-02:19:00")?.image_url, FRESH_POSTER);
});

test("poster backfill retries on the next cron gap and keeps an unfinished Going walk", () => {
  const now = new Date("2026-12-01T16:30:00.000Z");
  const url = "https://www.ebilet.pl/widowiska/stand-up/rafal-paczes";
  const cursor = freshEventsCursor(new Date("2026-11-29T19:17:01.000Z"));
  cursor.posterFetched = [url];
  cursor.posterGoingDone = true;
  cursor.posterGoingFilter = 2;
  cursor.posterGoingPage = 4;
  cursor.posterBackfillResetAt = undefined;
  assert.equal(retryPosterBackfill(cursor, now), true);
  assert.deepEqual(cursor.posterFetched, []);
  assert.equal(cursor.posterGoingDone, false);
  assert.equal(cursor.posterGoingFilter, 0);
  assert.equal(cursor.posterGoingPage, 0);

  cursor.posterFetched = [url];
  cursor.posterGoingDone = false;
  cursor.posterGoingFilter = 1;
  cursor.posterGoingPage = 3;
  cursor.posterBackfillResetAt = new Date(now.getTime() - 60 * 60 * 1000).toISOString();
  assert.equal(retryPosterBackfill(cursor, now), false);
  assert.deepEqual(cursor.posterFetched, [url]);
  assert.equal(cursor.posterGoingFilter, 1);
  assert.equal(cursor.posterGoingPage, 3);

  cursor.posterBackfillResetAt = new Date(now.getTime() - POSTER_BACKFILL_RETRY_MS).toISOString();
  assert.equal(retryPosterBackfill(cursor, now), true);
  assert.deepEqual(cursor.posterFetched, []);
  assert.equal(cursor.posterGoingDone, false);
  assert.equal(cursor.posterGoingFilter, 1);
  assert.equal(cursor.posterGoingPage, 3);
  assert.ok(POSTER_BACKFILL_RETRY_MS < 12 * 60 * 60 * 1000);
  assert.ok(POSTER_BACKFILL_RETRY_MS > 2 * 60 * 60 * 1000);
});

const ARTIST_URL = "https://www.ebilet.pl/widowiska/stand-up/rafal-paczes";
const ARTIST_POSTER = "https://www.ebilet.pl/media/cms/media/rafal.webp";
const SHOW_START = new Date("2027-12-01T18:00:00.000Z");

function artistHtml(): string {
  return `<script type="application/ld+json">{"@type":"Event","name":"Rafał Pacześ","startDate":"2027-12-01T19:00:00+01:00","url":"${ARTIST_URL}","image":"${ARTIST_POSTER}","location":{"name":"Klub","address":{"streetAddress":"Rynek 1","postalCode":"00-001","addressLocality":"Warszawa"}},"performer":{"name":"Rafał Pacześ"},"offers":{"price":"80","priceCurrency":"PLN","availability":"https://schema.org/InStock"}}</script>`;
}

function posterlessEvent(): Row {
  const parts = warsawParts(SHOW_START);
  return {
    id: 9002,
    person_id: 1,
    title: "Rafał Pacześ",
    starts_at: SHOW_START.toISOString(),
    city: "Warszawa",
    venue: "Klub",
    venue_address: "Rynek 1, 00-001, Warszawa",
    ticket_url: ARTIST_URL,
    ticket_provider: "ebilet",
    external_id: `rafal-paczes:${parts.date}:${parts.compact}`,
    status: "on_sale",
    image_url: null,
    price_from: 80,
    currency: "PLN",
  };
}

function quietFetcher(calls: string[]) {
  return new Fetcher({
    delayMs: 0,
    retries: 0,
    timeoutMs: 1000,
    sleep: async () => {},
    fetchImpl: async (url) => {
      calls.push(url);
      return new Response(artistHtml(), { status: 200, headers: { "Content-Type": "text/html" } });
    },
  });
}

test("a stuck poster cursor is fetched again and poster_write_lost stays 0 when the poster is stored", async () => {
  const db = memoryClient([posterlessEvent()]);
  const calls: string[] = [];
  const cursor = freshEventsCursor(new Date("2026-11-29T19:17:01.000Z"));
  cursor.phase = "finish";
  cursor.posterFetched = [ARTIST_URL];
  cursor.posterGoingDone = true;
  cursor.posterGoingFilter = 2;
  cursor.posterGoingPage = 1;
  cursor.posterBackfillResetAt = undefined;
  const result = await runEventsChunk({
    client: db.client,
    cursor,
    now: new Date("2026-12-01T16:30:00.000Z"),
    budgetMs: 5_000,
    fetcher: quietFetcher(calls),
  });
  assert.equal(calls.includes(ARTIST_URL), true);
  assert.equal(result.cursor.counters.poster_write_lost, 0);
  assert.equal([...db.events.values()][0]?.image_url, ARTIST_POSTER);
  const eventUpserts = db.upserts.filter((call) => call.table === "events");
  for (const call of eventUpserts) {
    const sets = new Set(call.rows.map((row) => Object.keys(row).sort().join("\0")));
    assert.equal(sets.size, 1);
  }
});

test("poster_write_lost counts a poster that the follow-up read does not find", async () => {
  const db = memoryClient([posterlessEvent()], { dropPoster: true });
  const calls: string[] = [];
  const cursor = freshEventsCursor(new Date("2026-11-29T19:17:01.000Z"));
  cursor.phase = "finish";
  cursor.posterBackfillResetAt = undefined;
  const result = await runEventsChunk({
    client: db.client,
    cursor,
    now: new Date("2026-12-01T16:30:00.000Z"),
    budgetMs: 5_000,
    fetcher: quietFetcher(calls),
  });
  assert.equal(calls.includes(ARTIST_URL), true);
  assert.equal(result.cursor.counters.poster_write_lost, 1);
  assert.equal([...db.events.values()][0]?.image_url, null);
});

test("a poster backfill inside the retry window does not fetch the same page again", async () => {
  const db = memoryClient([posterlessEvent()]);
  const calls: string[] = [];
  const now = new Date("2026-12-01T16:30:00.000Z");
  const cursor = freshEventsCursor(new Date("2026-11-29T19:17:01.000Z"));
  cursor.phase = "finish";
  cursor.posterFetched = [ARTIST_URL];
  cursor.posterGoingDone = true;
  cursor.posterGoingFilter = 1;
  cursor.posterGoingPage = 2;
  cursor.posterBackfillResetAt = new Date(now.getTime() - 60 * 60 * 1000).toISOString();
  const result = await runEventsChunk({
    client: db.client,
    cursor,
    now,
    budgetMs: 5_000,
    fetcher: quietFetcher(calls),
  });
  assert.deepEqual(calls, []);
  assert.equal(result.cursor.posterGoingDone, true);
  assert.equal(result.cursor.posterGoingFilter, 1);
  assert.equal(result.cursor.posterGoingPage, 2);
  assert.deepEqual(result.cursor.posterFetched, [ARTIST_URL]);
  assert.equal(result.cursor.counters.poster_write_lost, undefined);
  assert.equal([...db.events.values()][0]?.image_url, null);
});
