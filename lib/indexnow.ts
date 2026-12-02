/**
 * IndexNow for parska.pl.
 *
 * The cron compares a hash snapshot of events, people, and specials with the
 * previous run. The first run only stores that snapshot. Later runs refresh
 * the changed paths and, when production and INDEXNOW_ENABLED allow it, POST
 * those URLs to https://api.indexnow.org/indexnow. Otherwise the run logs the
 * same list and does not call the network. The key stays in the environment.
 */

import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { cityLandingPath } from "./city-landings.ts";
import { LISTED_EVENT_STATUSES, wystepHref } from "./events.ts";
import { standuperPath } from "./revalidate-content.ts";
import { absoluteUrl, specialPath } from "./seo.ts";
import { EXCLUDED_SPECIAL_ITEM_ID } from "./slugify.ts";

export const INDEXNOW_HOST = "parska.pl";
export const INDEXNOW_ENDPOINT = "https://api.indexnow.org/indexnow";
export const INDEXNOW_BATCH_LIMIT = 10_000;
export const INDEXNOW_RESUBMIT_WINDOW_MS = 10 * 60 * 1000;
export const INDEXNOW_SAMPLE_LIMIT = 50;
export const INDEXNOW_STATE_ID = "indexnow";

const KEY_PATTERN = /^[A-Za-z0-9-]{8,128}$/;
const LISTED = new Set<string>(LISTED_EVENT_STATUSES);
const PAGE = 1000;
const SUBMISSION_KEEP_MS = 7 * 24 * 60 * 60 * 1000;
const WARM_BUDGET_MS = 45_000;
const WARM_TIMEOUT_MS = 4_000;
const WARM_CONCURRENCY = 8;
const POST_TIMEOUT_MS = 15_000;

export type IndexNowUrlType = "event" | "profile" | "city" | "special";

export type IndexNowChange = {
  url: string;
  path: string;
  type: IndexNowUrlType;
};

export type IndexNowCounts = Record<IndexNowUrlType, number>;

export type IndexNowSummary = {
  mode: "dry-run" | "live";
  firstRun: boolean;
  counts: IndexNowCounts;
  sample: string[];
  submitted: number;
  skippedRecent: number;
  httpStatus: number | null;
  deferred: boolean;
};

export type IndexNowEnv = {
  VERCEL_ENV?: string;
  INDEXNOW_ENABLED?: string;
  INDEXNOW_KEY?: string;
};

export type IndexNowEventRow = {
  id: number;
  status: string;
  starts_at: string;
  city: string;
  title: string | null;
  person_id: number | null;
  image_url: string | null;
  price_from?: number | string | null;
  venue_address?: string | null;
};

export type IndexNowPersonRow = {
  id: number;
  slug: string | null;
  name: string | null;
  bio: string | null;
  photo_url: string | null;
  is_active?: boolean | null;
};

export type IndexNowSpecialRow = {
  slug: string;
  published_at: string | null;
  approved_at: string | null;
};

export type IndexNowRows = {
  events: IndexNowEventRow[];
  people: IndexNowPersonRow[];
  specials: IndexNowSpecialRow[];
};

export type EventSnap = {
  h: string;
  city: string;
  personId: number | null;
  listed: boolean;
  gone?: boolean;
};

export type PersonSnap = {
  h: string;
  slug: string;
  gone?: boolean;
};

export type SpecialSnap = {
  h: string;
  gone?: boolean;
};

export type StoredSnapshot = {
  v: 1;
  events: Record<string, EventSnap>;
  people: Record<string, PersonSnap>;
  specials: Record<string, SpecialSnap>;
};

export type IndexNowSubmitResult = {
  ok: boolean;
  mode: "dry-run" | "live";
  status: number | null;
  retryAfter: string | null;
  sentUrls: string[];
};

type RecentSubmission = { url: string; submittedAt: string };

type LogFn = (line: string) => void;

const TYPE_ORDER: Record<IndexNowUrlType, number> = {
  event: 0,
  profile: 1,
  city: 2,
  special: 3,
};

export function emptyIndexNowCounts(): IndexNowCounts {
  return { event: 0, profile: 0, city: 0, special: 0 };
}

export function isValidIndexNowKey(key: string | undefined | null): key is string {
  return typeof key === "string" && KEY_PATTERN.test(key);
}

/** Public key file. The body is the key itself, and only when the name matches. */
export function indexNowKeyFileResponse(
  segment: string,
  key: string | undefined | null,
): { status: 200 | 404; body: string; contentType: "text/plain; charset=utf-8" } {
  const contentType = "text/plain; charset=utf-8" as const;
  const miss = { status: 404 as const, body: "", contentType };
  if (!isValidIndexNowKey(key)) return miss;
  if (segment.includes("/") || segment.includes("\\") || segment.includes("..")) return miss;
  const filename = segment.endsWith(".txt") ? segment : `${segment}.txt`;
  if (filename !== `${key}.txt`) return miss;
  return { status: 200, body: key, contentType };
}

export function indexNowWillSend(env: IndexNowEnv, forceDry = false): boolean {
  if (forceDry) return false;
  const flag = env.INDEXNOW_ENABLED;
  const enabled = flag === "1" || flag === "true";
  return env.VERCEL_ENV === "production" && enabled && isValidIndexNowKey(env.INDEXNOW_KEY);
}

/** Apex host only. www and any *.vercel.app host are rejected. */
export function isIndexNowHost(hostname: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/\.$/, "");
  if (host.startsWith("www.")) return false;
  if (host === "vercel.app" || host.endsWith(".vercel.app")) return false;
  return host === INDEXNOW_HOST;
}

export function indexNowPathBlocked(pathname: string): boolean {
  const path = pathname.split("?")[0]?.split("#")[0] ?? pathname;
  if (path === "/admin" || path.startsWith("/admin/")) return true;
  if (path === "/ulubione" || path.startsWith("/ulubione/")) return true;
  if (path === "/api" || path.startsWith("/api/")) return true;
  if (path === "/q" || path.startsWith("/q/")) return true;
  if (path === "/sitemap.xml") return true;
  return false;
}

export function isIndexNowUrl(value: string): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.protocol !== "https:") return false;
  if (url.username || url.password || url.search || url.hash) return false;
  if (url.port !== "" && url.port !== "443") return false;
  if (!isIndexNowHost(url.hostname)) return false;
  if (indexNowPathBlocked(url.pathname)) return false;
  return true;
}

export function indexNowLocation(pathname: string): { path: string; url: string } | null {
  if (!pathname.startsWith("/") || pathname.startsWith("//")) return null;
  if (indexNowPathBlocked(pathname)) return null;
  const url = absoluteUrl(pathname);
  if (!isIndexNowUrl(url)) return null;
  const path = new URL(url).pathname;
  if (indexNowPathBlocked(path)) return null;
  return { path, url };
}

export function chunkIndexNowUrls(urls: readonly string[], size = INDEXNOW_BATCH_LIMIT): string[][] {
  const limit = Math.min(INDEXNOW_BATCH_LIMIT, Math.max(1, Math.floor(size)));
  const chunks: string[][] = [];
  for (let index = 0; index < urls.length; index += limit) {
    chunks.push(urls.slice(index, index + limit));
  }
  return chunks;
}

export function indexNowHash(parts: readonly string[]): string {
  return createHash("sha256").update(parts.join("\u001f")).digest("hex");
}

function text(value: unknown): string {
  if (typeof value !== "string") return "";
  return value.trim();
}

function cityName(value: string): string {
  return value.trim().replace(/\s+/g, " ");
}

function stablePrice(value: unknown): string {
  if (typeof value === "number" && Number.isFinite(value)) return stablePrice(String(value));
  const raw = text(value);
  if (!raw || !/^-?\d+(\.\d+)?$/.test(raw)) return raw;
  const negative = raw.startsWith("-");
  const unsigned = negative ? raw.slice(1) : raw;
  const [whole, frac = ""] = unsigned.split(".");
  const trimmed = frac.replace(/0+$/, "");
  const body = trimmed ? `${whole || "0"}.${trimmed}` : whole || "0";
  return negative ? `-${body}` : body;
}

export function eventSnapshotHash(row: IndexNowEventRow): string {
  return indexNowHash([
    String(row.id),
    text(row.status),
    text(row.starts_at),
    cityName(row.city),
    text(row.title),
    row.person_id == null ? "" : String(row.person_id),
    text(row.image_url),
    stablePrice(row.price_from),
    text(row.venue_address),
  ]);
}

export function personSnapshotHash(row: IndexNowPersonRow): string {
  return indexNowHash([
    String(row.id),
    text(row.slug).toLowerCase(),
    text(row.bio),
    text(row.name),
    text(row.photo_url),
    row.is_active === false ? "0" : "1",
  ]);
}

export function specialSnapshotHash(row: IndexNowSpecialRow): string {
  return indexNowHash([text(row.slug).toLowerCase(), text(row.approved_at), text(row.published_at)]);
}

function listedStatus(status: string): boolean {
  return LISTED.has(status);
}

export function snapshotFromRows(rows: IndexNowRows): StoredSnapshot {
  const events: Record<string, EventSnap> = {};
  for (const row of rows.events) {
    if (!Number.isSafeInteger(row.id) || row.id <= 0) continue;
    const id = String(row.id);
    if (events[id]) continue;
    events[id] = {
      h: eventSnapshotHash(row),
      city: cityName(row.city),
      personId: row.person_id != null && Number.isSafeInteger(row.person_id) ? row.person_id : null,
      listed: listedStatus(text(row.status)),
    };
  }

  const people: Record<string, PersonSnap> = {};
  for (const row of rows.people) {
    if (!Number.isSafeInteger(row.id) || row.id <= 0) continue;
    const id = String(row.id);
    if (people[id]) continue;
    const path = standuperPath(row.slug);
    people[id] = {
      h: personSnapshotHash(row),
      slug: path ? path.slice("/standuper/".length) : "",
    };
  }

  const specials: Record<string, SpecialSnap> = {};
  for (const row of rows.specials) {
    const slug = text(row.slug).toLowerCase();
    if (!slug || specials[slug] || !specialPath(slug)) continue;
    specials[slug] = { h: specialSnapshotHash({ ...row, slug }) };
  }

  return { v: 1, events, people, specials };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function parseEventSnap(value: unknown): EventSnap | null {
  if (!isRecord(value) || typeof value.h !== "string" || value.h.length === 0) return null;
  const personId = value.personId;
  return {
    h: value.h,
    city: typeof value.city === "string" ? value.city : "",
    personId: typeof personId === "number" && Number.isSafeInteger(personId) ? personId : null,
    listed: value.listed === true,
    gone: value.gone === true ? true : undefined,
  };
}

function parsePersonSnap(value: unknown): PersonSnap | null {
  if (!isRecord(value) || typeof value.h !== "string" || value.h.length === 0) return null;
  return {
    h: value.h,
    slug: typeof value.slug === "string" ? value.slug : "",
    gone: value.gone === true ? true : undefined,
  };
}

function parseSpecialSnap(value: unknown): SpecialSnap | null {
  if (!isRecord(value) || typeof value.h !== "string" || value.h.length === 0) return null;
  return { h: value.h, gone: value.gone === true ? true : undefined };
}

export function parseStoredSnapshot(value: unknown): StoredSnapshot | null {
  if (!isRecord(value) || value.v !== 1) return null;
  if (!isRecord(value.events) || !isRecord(value.people) || !isRecord(value.specials)) return null;
  const events: Record<string, EventSnap> = {};
  for (const [id, snap] of Object.entries(value.events)) {
    if (!/^[1-9]\d{0,18}$/.test(id)) continue;
    const parsed = parseEventSnap(snap);
    if (parsed) events[id] = parsed;
  }
  const people: Record<string, PersonSnap> = {};
  for (const [id, snap] of Object.entries(value.people)) {
    if (!/^[1-9]\d{0,18}$/.test(id)) continue;
    const parsed = parsePersonSnap(snap);
    if (parsed) people[id] = parsed;
  }
  const specials: Record<string, SpecialSnap> = {};
  for (const [slug, snap] of Object.entries(value.specials)) {
    if (!specialPath(slug)) continue;
    const parsed = parseSpecialSnap(snap);
    if (parsed) specials[slug] = parsed;
  }
  return { v: 1, events, people, specials };
}

function eventLocation(id: string): { path: string; url: string } | null {
  const numeric = Number(id);
  if (!Number.isSafeInteger(numeric) || numeric <= 0) return null;
  return indexNowLocation(wystepHref(numeric));
}

function profileLocation(slug: string): { path: string; url: string } | null {
  const path = standuperPath(slug);
  if (!path) return null;
  return indexNowLocation(path);
}

function cityLocation(city: string): { path: string; url: string } | null {
  const path = cityLandingPath(city);
  if (!path) return null;
  return indexNowLocation(path);
}

function specialLocation(slug: string): { path: string; url: string } | null {
  const path = specialPath(slug);
  if (!path) return null;
  return indexNowLocation(path);
}

function addChange(
  map: Map<string, IndexNowChange>,
  type: IndexNowUrlType,
  location: { path: string; url: string } | null,
) {
  if (!location || map.has(location.url)) return;
  map.set(location.url, { url: location.url, path: location.path, type });
}

function slugByPerson(previous: StoredSnapshot | null, current: StoredSnapshot): Map<number, string> {
  const slugs = new Map<number, string>();
  const remember = (id: string, snap: PersonSnap) => {
    if (snap.gone || !snap.slug) return;
    const numeric = Number(id);
    if (Number.isSafeInteger(numeric)) slugs.set(numeric, snap.slug);
  };
  if (previous) {
    for (const [id, snap] of Object.entries(previous.people)) remember(id, snap);
  }
  for (const [id, snap] of Object.entries(current.people)) remember(id, snap);
  return slugs;
}

function withTombstones(previous: StoredSnapshot, current: StoredSnapshot): StoredSnapshot {
  const events = { ...current.events };
  for (const [id, prev] of Object.entries(previous.events)) {
    if (events[id]) continue;
    events[id] = { h: prev.h, city: prev.city, personId: prev.personId, listed: false, gone: true };
  }
  const people = { ...current.people };
  for (const [id, prev] of Object.entries(previous.people)) {
    if (people[id]) continue;
    people[id] = { h: prev.h, slug: prev.slug, gone: true };
  }
  const specials = { ...current.specials };
  for (const [slug, prev] of Object.entries(previous.specials)) {
    if (specials[slug]) continue;
    specials[slug] = { h: prev.h, gone: true };
  }
  return { v: 1, events, people, specials };
}

/**
 * Diff two snapshots. A missing previous snapshot is the baseline: store it
 * and submit nothing, including URLs that already exist.
 */
export function planIndexNowChanges(
  previous: StoredSnapshot | null,
  current: StoredSnapshot,
): { firstRun: boolean; changes: IndexNowChange[]; next: StoredSnapshot } {
  if (!previous) return { firstRun: true, changes: [], next: current };
  const next = withTombstones(previous, current);
  const slugs = slugByPerson(previous, current);
  const map = new Map<string, IndexNowChange>();

  const eventIds = new Set([...Object.keys(previous.events), ...Object.keys(current.events)]);
  for (const id of [...eventIds].sort((a, b) => Number(a) - Number(b))) {
    const prev = previous.events[id];
    const row = current.events[id];
    if (prev?.gone) {
      if (row?.listed) addChange(map, "event", eventLocation(id));
      else continue;
    }
    const becameListed = !!row?.listed && (!prev || !prev.listed);
    const withdrew = !!prev?.listed && !prev.gone && (!row || !row.listed);
    const edited = !!row?.listed && !!prev?.listed && !prev.gone && prev.h !== row.h;
    if (!becameListed && !withdrew && !edited) continue;
    addChange(map, "event", eventLocation(id));
    for (const city of [prev?.city, row?.city]) {
      if (city) addChange(map, "city", cityLocation(city));
    }
    for (const personId of [prev?.personId, row?.personId]) {
      if (personId == null) continue;
      const slug = slugs.get(personId);
      if (slug) addChange(map, "profile", profileLocation(slug));
    }
  }

  const personIds = new Set([...Object.keys(previous.people), ...Object.keys(current.people)]);
  for (const id of [...personIds].sort((a, b) => Number(a) - Number(b))) {
    const prev = previous.people[id];
    const row = current.people[id];
    if (!prev || prev.gone) {
      if (row && !row.gone) addChange(map, "profile", profileLocation(row.slug));
      continue;
    }
    if (!row || row.gone) {
      addChange(map, "profile", profileLocation(prev.slug));
      continue;
    }
    if (prev.slug !== row.slug) {
      addChange(map, "profile", profileLocation(prev.slug));
      addChange(map, "profile", profileLocation(row.slug));
    } else if (prev.h !== row.h) {
      addChange(map, "profile", profileLocation(row.slug));
    }
  }

  const slugsToCheck = new Set([...Object.keys(previous.specials), ...Object.keys(current.specials)]);
  for (const slug of [...slugsToCheck].sort((a, b) => a.localeCompare(b))) {
    const prev = previous.specials[slug];
    const row = current.specials[slug];
    if (!prev || prev.gone) {
      if (row && !row.gone) addChange(map, "special", specialLocation(slug));
      continue;
    }
    if (!row || row.gone) {
      addChange(map, "special", specialLocation(slug));
      continue;
    }
    if (prev.h !== row.h) addChange(map, "special", specialLocation(slug));
  }

  const changes = [...map.values()].sort((a, b) => {
    const byType = TYPE_ORDER[a.type] - TYPE_ORDER[b.type];
    if (byType !== 0) return byType;
    return a.url.localeCompare(b.url);
  });
  return { firstRun: false, changes, next };
}

export function countIndexNowChanges(changes: readonly IndexNowChange[]): IndexNowCounts {
  const counts = emptyIndexNowCounts();
  for (const change of changes) counts[change.type] += 1;
  return counts;
}

export function skipRecentlySubmitted(
  changes: readonly IndexNowChange[],
  recent: readonly RecentSubmission[],
  now: Date,
  windowMs = INDEXNOW_RESUBMIT_WINDOW_MS,
): { send: IndexNowChange[]; skipped: number } {
  const cutoff = now.getTime() - windowMs;
  const recentUrls = new Set<string>();
  for (const row of recent) {
    const time = Date.parse(row.submittedAt);
    if (Number.isNaN(time) || time < cutoff) continue;
    recentUrls.add(row.url);
  }
  const send = changes.filter((change) => !recentUrls.has(change.url));
  return { send, skipped: changes.length - send.length };
}

export function retryAfterUntil(header: string | null, now: Date): string {
  const minimum = now.getTime() + INDEXNOW_RESUBMIT_WINDOW_MS;
  let until = minimum;
  if (header) {
    const trimmed = header.trim();
    if (/^[0-9]+$/.test(trimmed)) until = Math.max(until, now.getTime() + Number(trimmed) * 1000);
    else {
      const parsed = Date.parse(trimmed);
      if (!Number.isNaN(parsed)) until = Math.max(until, parsed);
    }
  }
  return new Date(until).toISOString();
}

export function redactIndexNowKey(text: string, key: string | undefined | null): string {
  if (!isValidIndexNowKey(key) || !text.includes(key)) return text;
  return text.split(key).join("[redacted]");
}

function emitLog(
  level: "log" | "error",
  entry: Record<string, unknown>,
  key: string | undefined,
  log?: LogFn,
) {
  const line = redactIndexNowKey(JSON.stringify(entry), key);
  if (log) {
    log(line);
    return;
  }
  if (level === "error") console.error(line);
  else console.log(line);
}

function typeOfUrl(url: string): IndexNowUrlType | "other" {
  try {
    const path = new URL(url).pathname;
    if (path.startsWith("/wystep/")) return "event";
    if (path.startsWith("/standuper/")) return "profile";
    if (path.startsWith("/trasy/")) return "city";
    if (path.startsWith("/specjale/")) return "special";
  } catch {
    return "other";
  }
  return "other";
}

function countsForUrls(urls: readonly string[]): IndexNowCounts {
  const counts = emptyIndexNowCounts();
  for (const url of urls) {
    const type = typeOfUrl(url);
    if (type !== "other") counts[type] += 1;
  }
  return counts;
}

export async function submitIndexNow(
  urls: readonly string[],
  options: {
    env: IndexNowEnv;
    forceDry?: boolean;
    fetchImpl?: typeof fetch;
    batchSize?: number;
    log?: LogFn;
    now?: Date;
  },
): Promise<IndexNowSubmitResult> {
  const key = options.env.INDEXNOW_KEY;
  const allowed = [...new Set(urls.filter(isIndexNowUrl))];
  const live = indexNowWillSend(options.env, options.forceDry === true);
  if (!live) {
    emitLog(
      "log",
      { indexnow: "dry-run", counts: countsForUrls(allowed), urls: allowed },
      key,
      options.log,
    );
    return { ok: true, mode: "dry-run", status: null, retryAfter: null, sentUrls: [] };
  }

  const fetchImpl = options.fetchImpl ?? fetch;
  const chunks = chunkIndexNowUrls(allowed, options.batchSize ?? INDEXNOW_BATCH_LIMIT);
  const sentUrls: string[] = [];
  let status: number | null = null;
  for (const chunk of chunks) {
    if (chunk.length === 0) continue;
    let response: Response;
    try {
      response = await fetchImpl(INDEXNOW_ENDPOINT, {
        method: "POST",
        headers: { "content-type": "application/json; charset=utf-8" },
        body: JSON.stringify({ host: INDEXNOW_HOST, key, urlList: chunk }),
        signal: AbortSignal.timeout(POST_TIMEOUT_MS),
      });
    } catch {
      emitLog("error", { indexnow: "unreachable", count: chunk.length }, key, options.log);
      return { ok: false, mode: "live", status, retryAfter: null, sentUrls };
    }
    status = response.status;
    await response.arrayBuffer().catch(() => undefined);
    if (status === 200 || status === 202) {
      sentUrls.push(...chunk);
      emitLog("log", { indexnow: "accepted", status, count: chunk.length }, key, options.log);
      continue;
    }
    if (status === 429) {
      const retryAfter = response.headers.get("retry-after");
      emitLog(
        "error",
        { indexnow: "rate_limited", status, count: chunk.length, retryAfter },
        key,
        options.log,
      );
      return { ok: false, mode: "live", status, retryAfter, sentUrls };
    }
    if (status === 400 || status === 403 || status === 422) {
      emitLog("error", { indexnow: "rejected", status, count: chunk.length }, key, options.log);
      return { ok: false, mode: "live", status, retryAfter: null, sentUrls };
    }
    emitLog("error", { indexnow: "unexpected", status, count: chunk.length }, key, options.log);
    return { ok: false, mode: "live", status, retryAfter: null, sentUrls };
  }
  return { ok: true, mode: "live", status, retryAfter: null, sentUrls };
}

export async function warmIndexNowUrls(urls: readonly string[], fetchImpl: typeof fetch = fetch): Promise<void> {
  const unique = [...new Set(urls)].filter(isIndexNowUrl);
  if (unique.length === 0) return;
  const deadline = Date.now() + WARM_BUDGET_MS;
  let cursor = 0;
  const workers = Array.from({ length: Math.min(WARM_CONCURRENCY, unique.length) }, async () => {
    while (Date.now() < deadline) {
      const url = unique[cursor];
      cursor += 1;
      if (!url) return;
      try {
        await fetchImpl(url, { method: "GET", redirect: "follow", signal: AbortSignal.timeout(WARM_TIMEOUT_MS) });
      } catch {
        // A warm GET only refreshes ISR. The submission still lists the URL.
      }
    }
  });
  await Promise.all(workers);
}

export type RunIndexNowResult = {
  summary: IndexNowSummary;
  nextSnapshot: StoredSnapshot;
  persistSnapshot: boolean;
  retryAfterUntil: string | null;
  submittedUrls: string[];
};

function summaryFor(
  mode: "dry-run" | "live",
  firstRun: boolean,
  changes: readonly IndexNowChange[],
  submitted: number,
  skippedRecent: number,
  httpStatus: number | null,
  deferred: boolean,
  key: string | undefined,
): IndexNowSummary {
  const counts = countIndexNowChanges(changes);
  const sample = changes.slice(0, INDEXNOW_SAMPLE_LIMIT).map((change) => redactIndexNowKey(change.url, key));
  return { mode, firstRun, counts, sample, submitted, skippedRecent, httpStatus, deferred };
}

/**
 * Plan one cron pass. The caller loads and stores the snapshot. Revalidation
 * and the optional warm GET run only for the URLs this pass would submit.
 */
export async function runIndexNow(input: {
  previous: StoredSnapshot | null;
  rows: IndexNowRows;
  recent?: readonly RecentSubmission[];
  now?: Date;
  env?: IndexNowEnv;
  forceDry?: boolean;
  retryAfterUntil?: string | null;
  fetchImpl?: typeof fetch;
  revalidate?: (path: string) => void;
  warm?: boolean | ((urls: readonly string[]) => Promise<void>);
  log?: LogFn;
}): Promise<RunIndexNowResult> {
  const now = input.now ?? new Date();
  const env = input.env ?? {
    VERCEL_ENV: process.env.VERCEL_ENV,
    INDEXNOW_ENABLED: process.env.INDEXNOW_ENABLED,
    INDEXNOW_KEY: process.env.INDEXNOW_KEY,
  };
  const key = env.INDEXNOW_KEY;
  const current = snapshotFromRows(input.rows);
  const plan = planIndexNowChanges(input.previous, current);
  if (plan.firstRun) {
    emitLog("log", { indexnow: "baseline", firstRun: true, mode: "dry-run" }, key, input.log);
    return {
      summary: summaryFor("dry-run", true, [], 0, 0, null, false, key),
      nextSnapshot: plan.next,
      persistSnapshot: true,
      retryAfterUntil: null,
      submittedUrls: [],
    };
  }

  const filtered = skipRecentlySubmitted(plan.changes, input.recent ?? [], now);
  const willSend = indexNowWillSend(env, input.forceDry === true);
  const retryUntil = input.retryAfterUntil ? Date.parse(input.retryAfterUntil) : Number.NaN;
  const deferred = willSend && !Number.isNaN(retryUntil) && retryUntil > now.getTime();
  const mode: "dry-run" | "live" = willSend ? "live" : "dry-run";

  if (filtered.send.length > 0 && input.revalidate) {
    for (const change of filtered.send) input.revalidate(change.path);
  }
  if (filtered.send.length > 0 && input.warm) {
    const urls = filtered.send.map((change) => change.url);
    if (input.warm === true) await warmIndexNowUrls(urls, input.fetchImpl ?? fetch);
    else await input.warm(urls);
  }

  if (deferred) {
    emitLog(
      "log",
      {
        indexnow: "deferred",
        counts: countIndexNowChanges(filtered.send),
        urls: filtered.send.map((change) => change.url),
        retryAfterUntil: input.retryAfterUntil,
      },
      key,
      input.log,
    );
    return {
      summary: summaryFor("live", false, filtered.send, 0, filtered.skipped, null, true, key),
      nextSnapshot: plan.next,
      persistSnapshot: false,
      retryAfterUntil: null,
      submittedUrls: [],
    };
  }

  if (mode === "dry-run") {
    if (filtered.send.length > 0) {
      emitLog(
        "log",
        {
          indexnow: "dry-run",
          counts: countIndexNowChanges(filtered.send),
          urls: filtered.send.map((change) => change.url),
        },
        key,
        input.log,
      );
    }
    return {
      summary: summaryFor("dry-run", false, filtered.send, 0, filtered.skipped, null, false, key),
      nextSnapshot: plan.next,
      persistSnapshot: false,
      retryAfterUntil: null,
      submittedUrls: [],
    };
  }

  const submit = await submitIndexNow(
    filtered.send.map((change) => change.url),
    { env, fetchImpl: input.fetchImpl, log: input.log, now },
  );
  const persistSnapshot = submit.ok && filtered.skipped === 0 && filtered.send.length > 0;
  return {
    summary: summaryFor(
      "live",
      false,
      filtered.send,
      submit.sentUrls.length,
      filtered.skipped,
      submit.status,
      false,
      key,
    ),
    nextSnapshot: plan.next,
    persistSnapshot,
    retryAfterUntil: submit.status === 429 ? retryAfterUntil(submit.retryAfter, now) : null,
    submittedUrls: submit.sentUrls,
  };
}

type LooseResult = { data: unknown; error: { message?: string } | null };

function rowsOf(value: unknown): Record<string, unknown>[] {
  if (!Array.isArray(value)) return [];
  return value.filter((row): row is Record<string, unknown> => isRecord(row));
}

async function readPages(
  read: (from: number, to: number) => Promise<LooseResult>,
): Promise<Record<string, unknown>[]> {
  const rows: Record<string, unknown>[] = [];
  for (let from = 0; from < 200_000; from += PAGE) {
    const { data, error } = await read(from, from + PAGE - 1);
    if (error) throw new Error("indexnow_read");
    const batch = rowsOf(data);
    rows.push(...batch);
    if (batch.length < PAGE) break;
  }
  return rows;
}

function asEvent(row: Record<string, unknown>): IndexNowEventRow | null {
  const id = typeof row.id === "number" ? row.id : Number(row.id);
  if (!Number.isSafeInteger(id) || id <= 0) return null;
  if (typeof row.status !== "string" || typeof row.starts_at !== "string" || typeof row.city !== "string") return null;
  const personId = row.person_id == null || row.person_id === "" ? null : Number(row.person_id);
  return {
    id,
    status: row.status,
    starts_at: row.starts_at,
    city: row.city,
    title: typeof row.title === "string" ? row.title : null,
    person_id: personId != null && Number.isSafeInteger(personId) && personId > 0 ? personId : null,
    image_url: typeof row.image_url === "string" ? row.image_url : null,
    price_from: typeof row.price_from === "number" || typeof row.price_from === "string" ? row.price_from : null,
    venue_address: typeof row.venue_address === "string" ? row.venue_address : null,
  };
}

function asPerson(row: Record<string, unknown>): IndexNowPersonRow | null {
  const id = typeof row.id === "number" ? row.id : Number(row.id);
  if (!Number.isSafeInteger(id) || id <= 0) return null;
  return {
    id,
    slug: typeof row.slug === "string" ? row.slug : null,
    name: typeof row.name === "string" ? row.name : null,
    bio: typeof row.bio === "string" ? row.bio : null,
    photo_url: typeof row.photo_url === "string" ? row.photo_url : null,
    is_active: row.is_active !== false,
  };
}

function asSpecial(row: Record<string, unknown>): IndexNowSpecialRow | null {
  const id = typeof row.id === "number" ? row.id : Number(row.id);
  if (id === EXCLUDED_SPECIAL_ITEM_ID) return null;
  if (typeof row.slug !== "string") return null;
  const slug = row.slug.trim().toLowerCase();
  if (!specialPath(slug)) return null;
  return {
    slug,
    published_at: typeof row.published_at === "string" ? row.published_at : null,
    approved_at: typeof row.approved_at === "string" ? row.approved_at : null,
  };
}

export async function loadIndexNowRows(client: SupabaseClient): Promise<IndexNowRows> {
  const [eventRows, personRows, specialRows] = await Promise.all([
    readPages(
      (from, to) =>
        client
          .from("events")
          .select("id, status, starts_at, city, title, person_id, image_url, price_from, venue_address")
          .order("id", { ascending: true })
          .range(from, to) as unknown as Promise<LooseResult>,
    ),
    readPages(
      (from, to) =>
        client
          .from("people")
          .select("id, slug, name, bio, photo_url, is_active")
          .order("id", { ascending: true })
          .range(from, to) as unknown as Promise<LooseResult>,
    ),
    loadSpecialRows(client),
  ]);
  return {
    events: eventRows.flatMap((row) => {
      const event = asEvent(row);
      return event ? [event] : [];
    }),
    people: personRows.flatMap((row) => {
      const person = asPerson(row);
      return person ? [person] : [];
    }),
    specials: specialRows,
  };
}

async function loadSpecialRows(client: SupabaseClient): Promise<IndexNowSpecialRow[]> {
  const tagResult = (await client
    .from("tags")
    .select("id")
    .eq("slug", "special")
    .eq("tag_type", "topic")
    .maybeSingle()) as LooseResult;
  if (tagResult.error) throw new Error("indexnow_read");
  const tagId = isRecord(tagResult.data) && typeof tagResult.data.id === "number" ? tagResult.data.id : null;
  if (tagId == null) return [];
  const rows = await readPages(
    (from, to) =>
      client
        .from("content_items")
        .select("id, slug, published_at, approved_at, content_tags!inner(tag_id)")
        .eq("content_tags.tag_id", tagId)
        .eq("status", "approved")
        .is("merged_into_id", null)
        .not("slug", "is", null)
        .neq("id", EXCLUDED_SPECIAL_ITEM_ID)
        .order("id", { ascending: true })
        .range(from, to) as unknown as Promise<LooseResult>,
  );
  const specials: IndexNowSpecialRow[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    const special = asSpecial(row);
    if (!special || seen.has(special.slug)) continue;
    seen.add(special.slug);
    specials.push(special);
  }
  return specials;
}

export async function loadIndexNowState(client: SupabaseClient): Promise<{
  snapshot: StoredSnapshot | null;
  retryAfterUntil: string | null;
}> {
  const result = (await client
    .from("indexnow_state")
    .select("snapshot, retry_after_until")
    .eq("id", INDEXNOW_STATE_ID)
    .maybeSingle()) as LooseResult;
  if (result.error) throw new Error("indexnow_read");
  if (!isRecord(result.data)) return { snapshot: null, retryAfterUntil: null };
  const retry = result.data.retry_after_until;
  return {
    snapshot: parseStoredSnapshot(result.data.snapshot),
    retryAfterUntil: typeof retry === "string" ? retry : null,
  };
}

export async function loadRecentSubmissions(
  client: SupabaseClient,
  now: Date,
): Promise<RecentSubmission[]> {
  const since = new Date(now.getTime() - INDEXNOW_RESUBMIT_WINDOW_MS).toISOString();
  const result = (await client
    .from("indexnow_submissions")
    .select("url, submitted_at")
    .gte("submitted_at", since)) as LooseResult;
  if (result.error) throw new Error("indexnow_read");
  const recent: RecentSubmission[] = [];
  for (const row of rowsOf(result.data)) {
    if (typeof row.url === "string" && typeof row.submitted_at === "string") {
      recent.push({ url: row.url, submittedAt: row.submitted_at });
    }
  }
  return recent;
}

export async function saveIndexNowState(
  client: SupabaseClient,
  snapshot: StoredSnapshot,
  retryAfterUntil: string | null,
): Promise<void> {
  const result = (await client.from("indexnow_state").upsert(
    {
      id: INDEXNOW_STATE_ID,
      snapshot,
      retry_after_until: retryAfterUntil,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "id" },
  )) as LooseResult;
  if (result.error) throw new Error("indexnow_write");
}

export async function saveIndexNowRetryAfter(client: SupabaseClient, retryAfterUntil: string): Promise<void> {
  const result = (await client
    .from("indexnow_state")
    .update({ retry_after_until: retryAfterUntil, updated_at: new Date().toISOString() })
    .eq("id", INDEXNOW_STATE_ID)) as LooseResult;
  if (result.error) throw new Error("indexnow_write");
}

export async function recordIndexNowSubmissions(
  client: SupabaseClient,
  urls: readonly string[],
  now: Date,
): Promise<void> {
  const submittedAt = now.toISOString();
  const rows = [...new Set(urls)].filter(isIndexNowUrl).map((url) => ({ url, submitted_at: submittedAt }));
  for (let index = 0; index < rows.length; index += 500) {
    const result = (await client
      .from("indexnow_submissions")
      .upsert(rows.slice(index, index + 500), { onConflict: "url" })) as LooseResult;
    if (result.error) throw new Error("indexnow_write");
  }
}

export async function pruneIndexNowSubmissions(client: SupabaseClient, now: Date): Promise<void> {
  const cutoff = new Date(now.getTime() - SUBMISSION_KEEP_MS).toISOString();
  const result = (await client.from("indexnow_submissions").delete().lt("submitted_at", cutoff)) as LooseResult;
  if (result.error) throw new Error("indexnow_write");
}
