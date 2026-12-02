import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  chunkIndexNowUrls,
  countIndexNowChanges,
  INDEXNOW_ENDPOINT,
  INDEXNOW_HOST,
  INDEXNOW_SAMPLE_LIMIT,
  indexNowKeyFileResponse,
  indexNowPathBlocked,
  indexNowWillSend,
  isIndexNowHost,
  isIndexNowUrl,
  isValidIndexNowKey,
  planIndexNowChanges,
  redactIndexNowKey,
  retryAfterUntil,
  runIndexNow,
  skipRecentlySubmitted,
  snapshotFromRows,
  submitIndexNow,
  type IndexNowEnv,
  type IndexNowEventRow,
  type IndexNowPersonRow,
  type IndexNowSpecialRow,
} from "./indexnow.ts";

const KEY = "abcd1234efgh";
const LIVE: IndexNowEnv = {
  VERCEL_ENV: "production",
  INDEXNOW_ENABLED: "1",
  INDEXNOW_KEY: KEY,
};

function eventRow(overrides: Partial<IndexNowEventRow> = {}): IndexNowEventRow {
  return {
    id: 9,
    status: "on_sale",
    starts_at: "2026-12-03T18:00:00+00:00",
    city: "Kraków",
    title: "Ada",
    person_id: 1,
    image_url: null,
    price_from: 50,
    venue_address: "ul. Test 1",
    ...overrides,
  };
}

function personRow(overrides: Partial<IndexNowPersonRow> = {}): IndexNowPersonRow {
  return {
    id: 1,
    slug: "ada",
    name: "Ada",
    bio: "hello",
    photo_url: null,
    is_active: true,
    ...overrides,
  };
}

function specialRow(overrides: Partial<IndexNowSpecialRow> = {}): IndexNowSpecialRow {
  return {
    slug: "wentyl",
    published_at: "2026-01-01T00:00:00+00:00",
    approved_at: "2026-01-02T00:00:00+00:00",
    ...overrides,
  };
}

function rows(overrides: {
  events?: IndexNowEventRow[];
  people?: IndexNowPersonRow[];
  specials?: IndexNowSpecialRow[];
} = {}) {
  return {
    events: overrides.events ?? [eventRow()],
    people: overrides.people ?? [personRow()],
    specials: overrides.specials ?? [specialRow()],
  };
}

function urlsOf(changes: { url: string; type?: string }[]): string[] {
  return changes.map((change) => change.url);
}

test("host filter accepts only the apex and rejects www and vercel.app", () => {
  assert.equal(isIndexNowHost("parska.pl"), true);
  assert.equal(isIndexNowHost("parska.pl."), true);
  assert.equal(isIndexNowHost("PARSKA.pl"), true);
  assert.equal(isIndexNowHost("www.parska.pl"), false);
  assert.equal(isIndexNowHost("WWW.parska.pl"), false);
  assert.equal(isIndexNowHost("preview.vercel.app"), false);
  assert.equal(isIndexNowHost("parska-web.vercel.app"), false);
  assert.equal(isIndexNowHost("vercel.app"), false);
  assert.equal(isIndexNowHost("not-parska.pl"), false);

  assert.equal(isIndexNowUrl("https://parska.pl/wystep/9"), true);
  assert.equal(isIndexNowUrl("https://www.parska.pl/wystep/9"), false);
  assert.equal(isIndexNowUrl("https://parska-web.vercel.app/wystep/9"), false);
  assert.equal(isIndexNowUrl("http://parska.pl/wystep/9"), false);
  assert.equal(isIndexNowUrl("https://user:pass@parska.pl/wystep/9"), false);
  assert.equal(isIndexNowUrl("https://parska.pl/wystep/9?x=1"), false);
  assert.equal(isIndexNowUrl("https://example.com/wystep/9"), false);
});

test("path exclusion drops admin, favorites, api, search, and the sitemap", () => {
  for (const path of ["/admin", "/admin/zrodla", "/ulubione", "/ulubione/1", "/api", "/api/cron/indexnow", "/q", "/q/trasy/krakow", "/sitemap.xml"]) {
    assert.equal(indexNowPathBlocked(path), true, path);
    assert.equal(isIndexNowUrl(`https://parska.pl${path}`), false, path);
  }
  assert.equal(indexNowPathBlocked("/wystep/9"), false);
  assert.equal(indexNowPathBlocked("/standuper/ada"), false);
  assert.equal(indexNowPathBlocked("/trasy/krakow"), false);
  assert.equal(indexNowPathBlocked("/specjale/wentyl"), false);
  assert.equal(isIndexNowUrl("https://parska.pl/sitemap-video.xml"), true);
});

test("the first snapshot is stored and submits nothing", () => {
  const current = snapshotFromRows(rows());
  const plan = planIndexNowChanges(null, current);
  assert.equal(plan.firstRun, true);
  assert.deepEqual(plan.changes, []);
  assert.equal(plan.next.events["9"]?.listed, true);
  assert.equal(plan.next.people["1"]?.slug, "ada");
  assert.ok(plan.next.specials.wentyl);
});

test("snapshot diff lists changed events, profiles, city pages, and specials", () => {
  const base = snapshotFromRows(rows());
  const changed = snapshotFromRows(
    rows({
      events: [eventRow({ title: "Ada 2", price_from: "50.00" })],
      people: [personRow({ bio: "dłuższy opis", photo_url: "https://cdn.example/ada.jpg" })],
      specials: [specialRow({ approved_at: "2026-02-01T00:00:00+00:00" })],
    }),
  );
  const plan = planIndexNowChanges(base, changed);
  const urls = urlsOf(plan.changes);
  assert.equal(plan.firstRun, false);
  assert.equal(urls.includes("https://parska.pl/wystep/9"), true);
  assert.equal(urls.includes("https://parska.pl/standuper/ada"), true);
  assert.equal(urls.includes("https://parska.pl/trasy/krakow"), true);
  assert.equal(urls.includes("https://parska.pl/specjale/wentyl"), true);
  assert.equal(urls.some((url) => url.includes("www.")), false);
  assert.equal(urls.some((url) => url.endsWith("/sitemap.xml")), false);
  assert.equal(urls.some((url) => url.includes("/admin")), false);
  assert.equal(urls.some((url) => url.includes("/api")), false);
  assert.equal(urls.some((url) => url.includes("/ulubione")), false);
  assert.equal(urls.some((url) => url.includes("/q/") || url.endsWith("/q")), false);
  const counts = countIndexNowChanges(plan.changes);
  assert.equal(counts.event, 1);
  assert.equal(counts.profile, 1);
  assert.equal(counts.city, 1);
  assert.equal(counts.special, 1);
});

test("a price formatting change is the same snapshot and a bio change does not ping the event", () => {
  const base = snapshotFromRows(rows());
  const repriced = snapshotFromRows(rows({ events: [eventRow({ price_from: "50.00" })] }));
  assert.deepEqual(planIndexNowChanges(base, repriced).changes, []);

  const bio = snapshotFromRows(rows({ people: [personRow({ bio: "nowy opis" })] }));
  const plan = planIndexNowChanges(base, bio);
  assert.deepEqual(
    plan.changes.map((change) => change.url),
    ["https://parska.pl/standuper/ada"],
  );
  assert.equal(plan.changes[0]?.type, "profile");
});

test("withdrawn events are submitted once, including ids that now 404", () => {
  const base = snapshotFromRows(rows());
  const cancelled = snapshotFromRows(rows({ events: [eventRow({ status: "cancelled" })] }));
  const withdrawn = planIndexNowChanges(base, cancelled);
  assert.equal(
    withdrawn.changes.some((change) => change.type === "event" && change.url === "https://parska.pl/wystep/9"),
    true,
  );
  assert.equal(withdrawn.changes.some((change) => change.url === "https://parska.pl/trasy/krakow"), true);

  const deleted = snapshotFromRows(rows({ events: [] }));
  const gone = planIndexNowChanges(base, deleted);
  assert.equal(gone.changes.some((change) => change.url === "https://parska.pl/wystep/9"), true);
  const again = planIndexNowChanges(gone.next, deleted);
  assert.equal(again.changes.some((change) => change.type === "event"), false);
});

test("a city without a landing does not invent a /trasy path", () => {
  const base = snapshotFromRows(rows({ events: [eventRow({ city: "Koszalin", person_id: null })], people: [] }));
  const changed = snapshotFromRows(
    rows({ events: [eventRow({ city: "Koszalin", person_id: null, title: "Inny" })], people: [] }),
  );
  const urls = urlsOf(planIndexNowChanges(base, changed).changes);
  assert.deepEqual(urls, ["https://parska.pl/wystep/9"]);
});

test("a slug change pings both profile paths and a removed special is pinged once", () => {
  const base = snapshotFromRows(rows());
  const renamed = snapshotFromRows(rows({ people: [personRow({ slug: "ada-nowa" })] }));
  const urls = urlsOf(planIndexNowChanges(base, renamed).changes).sort();
  assert.equal(urls.includes("https://parska.pl/standuper/ada"), true);
  assert.equal(urls.includes("https://parska.pl/standuper/ada-nowa"), true);

  const dropped = snapshotFromRows(rows({ specials: [] }));
  const gone = planIndexNowChanges(base, dropped);
  assert.equal(gone.changes.some((change) => change.url === "https://parska.pl/specjale/wentyl"), true);
  const again = planIndexNowChanges(gone.next, dropped);
  assert.equal(again.changes.some((change) => change.type === "special"), false);
});

test("the same URL is skipped only inside the resubmit window", () => {
  const now = new Date("2026-12-02T18:00:00.000Z");
  const changes = planIndexNowChanges(
    snapshotFromRows(rows()),
    snapshotFromRows(rows({ events: [eventRow({ title: "Ada 2" })] })),
  ).changes;
  const recent = skipRecentlySubmitted(
    changes,
    [{ url: "https://parska.pl/wystep/9", submittedAt: "2026-12-02T17:55:00.000Z" }],
    now,
  );
  assert.equal(recent.send.some((change) => change.url === "https://parska.pl/wystep/9"), false);
  assert.equal(recent.skipped >= 1, true);
  const later = skipRecentlySubmitted(
    changes,
    [{ url: "https://parska.pl/wystep/9", submittedAt: "2026-12-02T17:40:00.000Z" }],
    now,
  );
  assert.equal(later.send.some((change) => change.url === "https://parska.pl/wystep/9"), true);
});

test("batches stay at or under 10000 urls", () => {
  const urls = Array.from({ length: 10001 }, (_, index) => `https://parska.pl/wystep/${index + 1}`);
  const chunks = chunkIndexNowUrls(urls);
  assert.equal(chunks.length, 2);
  assert.equal(chunks[0]?.length, 10000);
  assert.equal(chunks[1]?.length, 1);
  assert.equal(chunkIndexNowUrls(urls, 50_000)[0]?.length, 10000);
});

test("sending stays off without the flag, outside production, or with a bad key", async () => {
  const url = "https://parska.pl/wystep/9";
  const cases: IndexNowEnv[] = [
    { VERCEL_ENV: "preview", INDEXNOW_ENABLED: "1", INDEXNOW_KEY: KEY },
    { VERCEL_ENV: "production", INDEXNOW_ENABLED: "0", INDEXNOW_KEY: KEY },
    { VERCEL_ENV: "production", INDEXNOW_ENABLED: "TRUE", INDEXNOW_KEY: KEY },
    { VERCEL_ENV: "production", INDEXNOW_KEY: KEY },
    { VERCEL_ENV: "production", INDEXNOW_ENABLED: "1", INDEXNOW_KEY: "short" },
    { VERCEL_ENV: "production", INDEXNOW_ENABLED: "1", INDEXNOW_KEY: "bad_key_value" },
    { VERCEL_ENV: "production", INDEXNOW_ENABLED: "true", INDEXNOW_KEY: KEY },
  ];
  for (const env of cases) {
    let calls = 0;
    const lines: string[] = [];
    const result = await submitIndexNow([url, "https://www.parska.pl/wystep/9", "https://x.vercel.app/wystep/1"], {
      env,
      fetchImpl: async () => {
        calls += 1;
        throw new Error("network");
      },
      log: (line) => lines.push(line),
    });
    const expectLive = env.VERCEL_ENV === "production" && env.INDEXNOW_ENABLED === "true" && env.INDEXNOW_KEY === KEY;
    assert.equal(indexNowWillSend(env), expectLive);
    assert.equal(calls, expectLive ? 1 : 0, JSON.stringify(env));
    assert.equal(result.mode, expectLive ? "live" : "dry-run");
    if (!expectLive) {
      assert.equal(result.sentUrls.length, 0);
      const logged = lines.join("\n");
      assert.equal(logged.includes(KEY), false);
      assert.match(logged, /dry-run/);
      assert.match(logged, /wystep\/9/);
      assert.equal(logged.includes("www.parska.pl"), false);
      assert.equal(logged.includes("vercel.app"), false);
    }
  }
});

test("a live post goes only to IndexNow and 202 is not retried", async () => {
  const seen: { url: string; body: { host?: string; key?: string; urlList?: string[] }; keys: string[] }[] = [];
  const lines: string[] = [];
  const result = await submitIndexNow(
    ["https://parska.pl/wystep/9", "https://www.parska.pl/wystep/8", "https://parska.pl/sitemap.xml"],
    {
      env: LIVE,
      batchSize: 1,
      log: (line) => lines.push(line),
      fetchImpl: async (input, init) => {
        const body = JSON.parse(String(init?.body)) as { host?: string; key?: string; urlList?: string[] };
        seen.push({
          url: String(input),
          body,
          keys: Object.keys(body).sort(),
        });
        return new Response(null, { status: 202 });
      },
    },
  );
  assert.equal(result.ok, true);
  assert.equal(result.status, 202);
  assert.equal(result.mode, "live");
  assert.deepEqual(result.sentUrls, ["https://parska.pl/wystep/9"]);
  assert.equal(seen.length, 1);
  assert.equal(seen[0]?.url, INDEXNOW_ENDPOINT);
  assert.equal(seen[0]?.body.host, INDEXNOW_HOST);
  assert.deepEqual(seen[0]?.body.urlList, ["https://parska.pl/wystep/9"]);
  assert.deepEqual(seen[0]?.keys, ["host", "key", "urlList"]);
  assert.equal(lines.join("\n").includes(KEY), false);
  assert.match(lines.join("\n"), /"status":202/);
});

test("429 stops the batch and does not retry immediately", async () => {
  let calls = 0;
  const lines: string[] = [];
  const result = await submitIndexNow(["https://parska.pl/wystep/1", "https://parska.pl/wystep/2"], {
    env: LIVE,
    batchSize: 1,
    log: (line) => lines.push(line),
    fetchImpl: async () => {
      calls += 1;
      return new Response(null, { status: 429, headers: { "retry-after": "120" } });
    },
  });
  assert.equal(calls, 1);
  assert.equal(result.ok, false);
  assert.equal(result.status, 429);
  assert.equal(result.retryAfter, "120");
  assert.deepEqual(result.sentUrls, []);
  assert.equal(lines.join("\n").includes(KEY), false);
  assert.match(lines.join("\n"), /rate_limited/);

  const now = new Date("2026-12-02T18:00:00.000Z");
  assert.equal(retryAfterUntil("120", now), new Date(now.getTime() + 10 * 60 * 1000).toISOString());
  assert.equal(retryAfterUntil("3600", now), new Date(now.getTime() + 3600 * 1000).toISOString());
  assert.equal(retryAfterUntil(null, now), new Date(now.getTime() + 10 * 60 * 1000).toISOString());
});

test("400, 403, and 422 are logged once and not retried", async () => {
  for (const status of [400, 403, 422]) {
    let calls = 0;
    const lines: string[] = [];
    const result = await submitIndexNow(["https://parska.pl/wystep/1", "https://parska.pl/wystep/2"], {
      env: LIVE,
      batchSize: 1,
      log: (line) => lines.push(line),
      fetchImpl: async () => {
        calls += 1;
        return new Response("bad key echoed", { status });
      },
    });
    assert.equal(calls, 1, String(status));
    assert.equal(result.status, status);
    assert.equal(result.ok, false);
    const logged = lines.join("\n");
    assert.match(logged, new RegExp(`"status":${status}`));
    assert.equal(logged.includes("bad key echoed"), false);
    assert.equal(logged.includes(KEY), false);
  }
});

test("?dry=1 and the first run do not send, and a later dry run only revalidates changed paths", async () => {
  const now = new Date("2026-12-02T18:00:00.000Z");
  let calls = 0;
  const fetchImpl: typeof fetch = async () => {
    calls += 1;
    throw new Error("network");
  };
  const first = await runIndexNow({
    previous: null,
    rows: rows(),
    now,
    env: LIVE,
    fetchImpl,
    revalidate: () => {
      throw new Error("revalidate");
    },
  });
  assert.equal(first.summary.mode, "dry-run");
  assert.equal(first.summary.firstRun, true);
  assert.equal(first.summary.submitted, 0);
  assert.deepEqual(first.summary.sample, []);
  assert.equal(first.persistSnapshot, true);
  assert.equal(calls, 0);
  assert.equal(JSON.stringify(first.summary).includes(KEY), false);

  const paths: string[] = [];
  const lines: string[] = [];
  const second = await runIndexNow({
    previous: first.nextSnapshot,
    rows: rows({ events: [eventRow({ title: "Ada 2" })] }),
    now,
    env: LIVE,
    forceDry: true,
    fetchImpl,
    revalidate: (path) => paths.push(path),
    log: (line) => lines.push(line),
  });
  assert.equal(second.summary.mode, "dry-run");
  assert.equal(second.summary.firstRun, false);
  assert.equal(second.persistSnapshot, false);
  assert.equal(second.summary.submitted, 0);
  assert.equal(calls, 0);
  assert.equal(paths.includes("/wystep/9"), true);
  assert.equal(paths.includes("/trasy/krakow"), true);
  assert.equal(paths.includes("/"), false);
  assert.equal(paths.includes("/sitemap.xml"), false);
  assert.equal(paths.some((path) => path.startsWith("/admin")), false);
  assert.equal(lines.join("\n").includes(KEY), false);
  assert.equal(second.summary.sample.length <= INDEXNOW_SAMPLE_LIMIT, true);
});

test("a live run posts the diff and keeps the key out of the summary", async () => {
  const base = snapshotFromRows(rows());
  let calls = 0;
  const result = await runIndexNow({
    previous: base,
    rows: rows({ specials: [specialRow({ published_at: "2026-03-01T00:00:00+00:00" })] }),
    env: { ...LIVE, INDEXNOW_ENABLED: "true" },
    fetchImpl: async () => {
      calls += 1;
      return new Response(null, { status: 200 });
    },
    revalidate: () => undefined,
  });
  assert.equal(calls, 1);
  assert.equal(result.summary.mode, "live");
  assert.equal(result.summary.firstRun, false);
  assert.equal(result.summary.counts.special, 1);
  assert.equal(result.summary.submitted, 1);
  assert.equal(result.persistSnapshot, true);
  assert.deepEqual(result.submittedUrls, ["https://parska.pl/specjale/wentyl"]);
  assert.equal(JSON.stringify(result.summary).includes(KEY), false);
  assert.equal(redactIndexNowKey(`key ${KEY} stays out`, KEY).includes(KEY), false);
});

test("the key file is the key as text, and any other name is a 404", () => {
  assert.equal(isValidIndexNowKey(KEY), true);
  assert.equal(isValidIndexNowKey("short"), false);
  assert.equal(isValidIndexNowKey("has space"), false);
  assert.equal(isValidIndexNowKey(`${"a".repeat(129)}`), false);
  const match = indexNowKeyFileResponse(`${KEY}.txt`, KEY);
  assert.equal(match.status, 200);
  assert.equal(match.body, KEY);
  assert.equal(match.contentType, "text/plain; charset=utf-8");
  assert.equal(indexNowKeyFileResponse(KEY, KEY).body, KEY);
  assert.equal(indexNowKeyFileResponse("robots.txt", KEY).status, 404);
  assert.equal(indexNowKeyFileResponse("not-the-key.txt", KEY).status, 404);
  assert.equal(indexNowKeyFileResponse(`${KEY}.txt`, "short").status, 404);
  assert.equal(indexNowKeyFileResponse(`${KEY}.txt`, undefined).status, 404);
  assert.equal(indexNowKeyFileResponse(`../${KEY}.txt`, KEY).status, 404);
  assert.equal(indexNowKeyFileResponse("robots.txt", KEY).body, "");

  const route = readFileSync(new URL("../app/api/indexnow-key/[file]/route.ts", import.meta.url), "utf8");
  assert.match(route, /indexNowKeyFileResponse/);
  assert.match(route, /text\/plain; charset=utf-8/);
  assert.match(route, /new NextResponse\(decided\.body/);
  assert.match(route, /status: decided\.status/);
});

test("the rewrite, cron, middleware, and state table match the IndexNow plan", () => {
  const config = readFileSync(new URL("../next.config.js", import.meta.url), "utf8");
  assert.match(config, /\/:file\(\[A-Za-z0-9-\]\{8,128\}\)\.txt/);
  assert.match(config, /\/api\/indexnow-key\/:file/);
  const filename = /^[A-Za-z0-9-]{8,128}\.txt$/;
  assert.equal(filename.test("robots.txt"), false);
  assert.equal(filename.test("ads.txt"), false);
  assert.equal(filename.test(`${KEY}.txt`), true);

  const middleware = readFileSync(new URL("../middleware.ts", import.meta.url), "utf8");
  const matcher = middleware.slice(middleware.indexOf("matcher:"));
  assert.equal(matcher.includes(".txt"), false);
  assert.equal(matcher.includes("indexnow"), false);
  assert.doesNotMatch(matcher, /"\/:path\*"/);
  assert.doesNotMatch(matcher, /"\/\(\.\*\)"/);

  const cron = JSON.parse(readFileSync(new URL("../vercel.json", import.meta.url), "utf8")) as {
    crons: { path: string; schedule: string }[];
  };
  assert.deepEqual(
    cron.crons.map((entry) => entry.path),
    [
      "/api/cron/rss",
      "/api/cron/youtube-views",
      "/api/cron/youtube-avatars",
      "/api/cron/events",
      "/api/cron/revalidate-catalog",
      "/api/cron/indexnow",
    ],
  );
  assert.equal(cron.crons.find((entry) => entry.path === "/api/cron/indexnow")?.schedule, "0 6,18 * * *");

  const route = readFileSync(new URL("../app/api/cron/indexnow/route.ts", import.meta.url), "utf8");
  assert.match(route, /authorizeCron/);
  assert.match(route, /get\("dry"\) === "1"/);
  assert.match(route, /revalidatePath\(path\)/);
  assert.doesNotMatch(route, /revalidatePath\("\/"/);
  assert.doesNotMatch(route, /sitemap/);
  assert.doesNotMatch(route, /analytics/);

  const source = readFileSync(new URL("./indexnow.ts", import.meta.url), "utf8");
  assert.doesNotMatch(source, /analytics/);
  assert.doesNotMatch(source, /revalidatePath\("\/", "layout"\)/);

  const sql = readFileSync(
    new URL("../supabase/migrations/20261202200000_indexnow_state.sql", import.meta.url),
    "utf8",
  );
  for (const table of ["indexnow_state", "indexnow_submissions"]) {
    assert.match(sql, new RegExp(`create table if not exists public\\.${table}`));
    assert.match(sql, new RegExp(`alter table public\\.${table} enable row level security`));
    assert.match(sql, new RegExp(`revoke all on table public\\.${table} from public, anon, authenticated`));
    assert.match(sql, new RegExp(`grant all on table public\\.${table} to service_role`));
  }
  assert.match(sql, /indexnow_submissions_submitted_at_idx/);
  assert.match(sql, /retry_after_until timestamptz/);
  assert.doesNotMatch(sql, /grant [^;]* to anon/);
  assert.equal(sql.includes(KEY), false);
});
