import { redact, throwIfError, type WorkerClient } from "../admin.ts";
import { readJobCursor, writeJobCursor } from "../job-state.ts";
import { planDuplicateMerges, planLinkRepairs, type DuplicateMerge } from "./dedupe.ts";
import { artistUrls, EBILET_CATEGORY_URL, parseArtistPage } from "./ebilet.ts";
import { advanceGoingPage, goingCity, goingSearchBody, hitToShow, TAG_FILTERS, ALGOLIA_APP_ID, ALGOLIA_INDEX, ALGOLIA_SEARCH_KEY } from "./going.ts";
import { FetchError, Fetcher, NotFound, TRASY_UA } from "./http.ts";
import {
  CATEGORY_URLS,
  extractDbIds,
  extractEventUrls,
  extractListingPosters,
  fillPostersByShow,
  parseEventHtml,
  parseListingEvents,
  SEARCH_QUERIES,
  searchPageUrl,
  SEED_DB_IDS,
  showSlug,
  type ListingEvent,
  type ParsedShow,
} from "./kupbilecik.ts";
import { eventRowIsOpenMic, mapTicketStatus, OPEN_MIC_DB_IDS, OPEN_MIC_SEARCH_QUERIES, assignOpenMic, isOpenMic } from "./open-mic-cycles.ts";
import { buildMatcher, type PeopleMatcher } from "./people-match.ts";
import { absorb, indexRows, INACTIVE_PROVIDERS, planShow, type EventDraft, type LinkDraft } from "./plan.ts";
import { isEventPosterUrl, planPosterBackfill, posterForStorage, type PosterBackfillTask } from "./posters.ts";

export const EVENTS_CATCHUP_SINCE = "2026-11-22";
/** One cron invocation. Well under the 800s function limit so a 2414-URL catalog resumes from the cursor. */
export const EVENTS_CHUNK_BUDGET_MS = 45_000;
/** Detail pages that actually hit the network. Skips do not count, so a chunk cannot crawl the whole catalog. */
export const DETAIL_FETCHES_PER_CHUNK = 25;

/** Kupbilecik detail fetches left in this chunk after the poster backfill. */
export function kupbilecikDetailBudget(alreadyUsed: number): number {
  const used = Number.isFinite(alreadyUsed) && alreadyUsed > 0 ? Math.floor(alreadyUsed) : 0;
  return Math.max(0, DETAIL_FETCHES_PER_CHUNK - used);
}
const PAGE = 1000;
const DB_CAP = 400;

export type EventsCursor = {
  phase: "prepare" | "open_mics" | "discover" | "details" | "secondary" | "finish" | "done";
  runStartedAt: string;
  lockedUntil: string;
  omStep: number;
  omPage: number;
  omEvents: SerializedListing[];
  omFetchErrors: number;
  omGaveUp: boolean;
  omPages: number;
  omDbSkipped: number;
  omWritten: boolean;
  urls: Record<string, string>;
  posters: Record<string, string>;
  discQuery: number;
  discPage: number;
  categoriesDone: boolean;
  dbIds: number[];
  dbIndex: number;
  detailIds: string[];
  detailIndex: number;
  detailsReady: boolean;
  gaveUp: boolean;
  successes: number;
  fetchErrors: number;
  counters: Record<string, number>;
  secondary: "ebilet-list" | "ebilet" | "going" | "done";
  ebiletUrls: string[];
  ebiletIndex: number;
  goingFilter: number;
  goingPage: number;
  openMicEventIds: number[];
  posterFetched: string[];
  posterGoingFilter: number;
  posterGoingPage: number;
  posterGoingDone: boolean;
  /** When Going/eBilet/Kupbilecik poster flags were last cleared. Absent on cursors saved before that. */
  posterBackfillResetAt?: string;
  exitCode: number;
  catchupSince: string;
  gapNote: string;
};

type SerializedListing = Omit<ListingEvent, "startsAt"> & { startsAt: string };

const GAP_NOTE =
  "Listy biletowe trzymaja aktualne terminy. Wystepy, ktore zniknely z Kupbilecika, Goingu albo eBiletu miedzy 2026-11-22 a tym przebiegiem, nie da sie dobrac z RSS-owych 15 pozycji ani ze scrapera.";

export function freshEventsCursor(now = new Date()): EventsCursor {
  return {
    phase: "prepare",
    runStartedAt: now.toISOString(),
    lockedUntil: new Date(now.getTime() + 12 * 60_000).toISOString(),
    omStep: 0,
    omPage: 1,
    omEvents: [],
    omFetchErrors: 0,
    omGaveUp: false,
    omPages: 0,
    omDbSkipped: 0,
    omWritten: false,
    urls: {},
    posters: {},
    discQuery: 0,
    discPage: 1,
    categoriesDone: false,
    dbIds: [],
    dbIndex: 0,
    detailIds: [],
    detailIndex: 0,
    detailsReady: false,
    gaveUp: false,
    successes: 0,
    fetchErrors: 0,
    counters: {},
    secondary: "ebilet-list",
    ebiletUrls: [],
    ebiletIndex: 0,
    goingFilter: 0,
    goingPage: 0,
    openMicEventIds: [],
    posterFetched: [],
    posterGoingFilter: 0,
    posterGoingPage: 0,
    posterGoingDone: false,
    posterBackfillResetAt: now.toISOString(),
    exitCode: 0,
    catchupSince: EVENTS_CATCHUP_SINCE,
    gapNote: GAP_NOTE,
  };
}

function bump(cursor: EventsCursor, key: string, amount = 1) {
  cursor.counters[key] = (cursor.counters[key] ?? 0) + amount;
}

async function paged(client: WorkerClient, table: string, columns: string, order: string[]): Promise<Record<string, unknown>[]> {
  const rows: Record<string, unknown>[] = [];
  let start = 0;
  while (true) {
    let query = client.from(table).select(columns).range(start, start + PAGE - 1);
    for (const column of order) query = query.order(column);
    const result = await query;
    throwIfError(result.error);
    const batch = (result.data ?? []) as unknown as Record<string, unknown>[];
    rows.push(...batch);
    if (batch.length < PAGE) return rows;
    start += PAGE;
  }
}

function peopleTableMissing(error: unknown): boolean {
  const message = (error instanceof Error ? error.message : String(error ?? "")).toLowerCase();
  if (!message.includes("event_people")) return false;
  if (message.includes("42703") || (message.includes("column") && message.includes("does not exist"))) return false;
  return message.includes("does not exist") || message.includes("schema cache") || message.includes("pgrst205") || message.includes("42p01") || message.includes("could not find");
}

async function loadBundle(client: WorkerClient) {
  const people = await paged(client, "people", "id,name", ["id"]);
  const events = await paged(client, "events", "id,person_id,title,starts_at,city,venue,venue_address,ticket_url,ticket_provider,external_id,status,price_from,image_url,currency", ["id"]);
  const links = await paged(client, "event_ticket_links", "id,event_id,ticket_provider,external_id,is_primary,ticket_url", ["id"]);
  let eventPeople: Record<string, unknown>[] = [];
  try {
    eventPeople = await paged(client, "event_people", "event_id,person_id", ["event_id", "person_id"]);
  } catch (error) {
    if (!peopleTableMissing(error)) throw error;
    throw new Error("brak tabeli event_people");
  }
  return { people, events, links, eventPeople };
}

function membershipsFrom(rows: Record<string, unknown>[]): Record<number, number[]> {
  const found: Record<number, number[]> = {};
  for (const row of rows) {
    if (row.event_id == null || row.person_id == null) continue;
    const eventId = Number(row.event_id);
    const personId = Number(row.person_id);
    const bucket = (found[eventId] ??= []);
    if (!bucket.includes(personId)) bucket.push(personId);
  }
  return found;
}

async function applyMerges(client: WorkerClient, events: Record<string, unknown>[], links: Record<string, unknown>[], merges: DuplicateMerge[]) {
  let working = links.map((link) => ({ ...link }));
  for (const merge of merges) {
    const repair = planLinkRepairs(working, merge);
    if (repair.deleteIds.length) {
      const deleted = await client.from("event_ticket_links").delete().in("id", repair.deleteIds);
      throwIfError(deleted.error);
    }
    for (const change of repair.changes) {
      const updated = await client.from("event_ticket_links").update({
        event_id: change.eventId,
        external_id: change.externalId,
        is_primary: change.isPrimary,
      }).eq("id", change.linkId);
      throwIfError(updated.error);
    }
    if (repair.inserts.length) {
      const inserted = await client.from("event_ticket_links").upsert(
        repair.inserts.map((insert) => ({
          event_id: insert.eventId,
          ticket_url: insert.ticketUrl,
          ticket_provider: insert.ticketProvider,
          external_id: insert.externalId,
          is_primary: insert.isPrimary,
        })),
        { onConflict: "ticket_provider,external_id", defaultToNull: false },
      );
      throwIfError(inserted.error);
    }
    const kept = events.find((row) => Number(row.id) === merge.keepId);
    if (kept && String(kept.external_id || "") !== merge.externalId) {
      const renamed = await client.from("events").update({ external_id: merge.externalId }).eq("id", merge.keepId);
      throwIfError(renamed.error);
    }
    if (merge.personIds.length) {
      const people = await client.from("event_people").upsert(
        merge.personIds.map((personId) => ({ event_id: merge.keepId, person_id: personId })),
        { onConflict: "event_id,person_id", defaultToNull: false },
      );
      throwIfError(people.error);
    }
    if (merge.dropIds.length) {
      const dropped = await client.from("events").delete().in("id", merge.dropIds);
      throwIfError(dropped.error);
    }
    working = working.filter((link) => !repair.deleteIds.includes(Number(link.id)));
  }
}

function eventPayload(draft: EventDraft, checkedAt: string): Record<string, unknown> {
  const row: Record<string, unknown> = {
    person_id: draft.personId,
    starts_at: draft.startsAt.toISOString(),
    city: draft.city,
    venue: draft.venue,
    ticket_url: draft.ticketUrl,
    ticket_provider: draft.ticketProvider,
    external_id: draft.externalId,
    currency: draft.currency || "PLN",
    status: draft.status,
    source_checked_at: checkedAt,
  };
  if (draft.title) row.title = draft.title;
  if (draft.venueAddress) row.venue_address = draft.venueAddress;
  if (draft.priceFrom != null) row.price_from = draft.priceFrom;
  const image = posterForStorage(draft.imageUrl);
  if (image) row.image_url = image;
  return row;
}

/**
 * PostgREST sets `columns` to the union of keys in one upsert. A row that omits
 * `image_url`, `venue_address`, or `price_from` is then written as NULL and
 * wipes the stored value. Identical key sets go in one call; `defaultToNull:
 * false` leaves every other column as stored.
 */
function groupRowsByKeySet(rows: Record<string, unknown>[]): Record<string, unknown>[][] {
  const groups = new Map<string, Record<string, unknown>[]>();
  for (const row of rows) {
    const key = Object.keys(row).sort().join("\0");
    const bucket = groups.get(key);
    if (bucket) bucket.push(row);
    else groups.set(key, [row]);
  }
  return [...groups.values()];
}

async function upsertEventRows(
  client: WorkerClient,
  rows: Record<string, unknown>[],
  select?: string,
): Promise<Record<string, unknown>[]> {
  const written: Record<string, unknown>[] = [];
  for (const group of groupRowsByKeySet(rows)) {
    const command = client.from("events").upsert(group, {
      onConflict: "ticket_provider,external_id",
      defaultToNull: false,
    });
    if (select) {
      const upserted = await command.select(select);
      throwIfError(upserted.error);
      written.push(...((upserted.data ?? []) as unknown as Record<string, unknown>[]));
    } else {
      const upserted = await command;
      throwIfError(upserted.error);
    }
  }
  return written;
}

const POSTER_PROVIDERS = new Set(["going", "ebilet", "kupbilecik"]);

function posterWriteKey(row: Record<string, unknown>): { provider: string; externalId: string } | null {
  const provider = String(row.ticket_provider || "");
  if (!POSTER_PROVIDERS.has(provider)) return null;
  const externalId = String(row.external_id || "");
  if (!externalId || !isEventPosterUrl(typeof row.image_url === "string" ? row.image_url : null)) return null;
  return { provider, externalId };
}

async function countPosterWriteLost(
  client: WorkerClient,
  keys: { provider: string; externalId: string }[],
): Promise<number> {
  const wanted = new Map<string, { provider: string; externalId: string }>();
  for (const key of keys) wanted.set(`${key.provider}\0${key.externalId}`, key);
  if (!wanted.size) return 0;
  const found = new Map<string, string | null>();
  const ids = [...new Set([...wanted.values()].map((key) => key.externalId))];
  for (let offset = 0; offset < ids.length; offset += 100) {
    const slice = ids.slice(offset, offset + 100);
    const result = await client.from("events").select("ticket_provider,external_id,image_url").in("external_id", slice);
    throwIfError(result.error);
    for (const row of (result.data ?? []) as Record<string, unknown>[]) {
      const id = `${row.ticket_provider}\0${row.external_id}`;
      if (!wanted.has(id)) continue;
      found.set(id, typeof row.image_url === "string" ? row.image_url : null);
    }
  }
  let lost = 0;
  for (const id of wanted.keys()) {
    if (!isEventPosterUrl(found.get(id) ?? null)) lost += 1;
  }
  return lost;
}

export async function writeDrafts(
  client: WorkerClient,
  drafts: EventDraft[],
  links: LinkDraft[],
  events: Record<string, unknown>[],
  checkedAt: string,
): Promise<{ count: number; posterKeys: { provider: string; externalId: string }[] }> {
  const activeDrafts = drafts.filter((draft) => !INACTIVE_PROVIDERS.has(draft.ticketProvider));
  const activeLinks = links.filter((link) => !INACTIVE_PROVIDERS.has(link.ticketProvider));
  const byKey = new Map<string, EventDraft>();
  for (const draft of activeDrafts) byKey.set(`${draft.ticketProvider}\0${draft.externalId}`, draft);
  const unique = [...byKey.values()];
  const renames = unique.filter((draft) => draft.eventId != null && draft.storedExternalId !== draft.externalId);
  const stable = unique.filter((draft) => !renames.includes(draft));
  const rows = stable.map((draft) => eventPayload(draft, checkedAt));
  const posterKeys: { provider: string; externalId: string }[] = [];
  for (const row of rows) {
    const key = posterWriteKey(row);
    if (key) posterKeys.push(key);
  }
  const written = rows.length ? await upsertEventRows(client, rows, "id,ticket_provider,external_id") : [];
  for (const draft of renames) {
    if (draft.eventId == null) continue;
    const payload = eventPayload(draft, checkedAt);
    const updated = await client.from("events").update(payload).eq("id", draft.eventId);
    throwIfError(updated.error);
    const key = posterWriteKey(payload);
    if (key) posterKeys.push(key);
  }
  const idByKey = new Map<string, number>();
  for (const row of written) idByKey.set(`${row.ticket_provider}\0${row.external_id}`, Number(row.id));
  for (const draft of renames) if (draft.eventId != null) idByKey.set(`${draft.ticketProvider}\0${draft.externalId}`, draft.eventId);
  for (const draft of stable) if (draft.eventId != null) idByKey.set(`${draft.ticketProvider}\0${draft.externalId}`, draft.eventId);
  for (const row of events) idByKey.set(`${row.ticket_provider}\0${row.external_id}`, Number(row.id));
  const keep = new Set(unique.map((draft) => draft.eventId).filter((id): id is number => id != null));
  const retire = unique.flatMap((draft) => draft.retireIds).filter((id) => !keep.has(id));
  const obsolete = new Map<string, [string, string]>();
  for (const draft of unique) for (const key of draft.obsoleteLinks) obsolete.set(`${key[0]}\0${key[1]}`, key);
  for (const link of activeLinks) obsolete.delete(`${link.ticketProvider}\0${link.externalId}`);
  for (const [provider, externalId] of obsolete.values()) {
    const deleted = await client.from("event_ticket_links").delete().eq("ticket_provider", provider).eq("external_id", externalId);
    throwIfError(deleted.error);
  }
  if (retire.length) {
    const deleted = await client.from("events").delete().in("id", retire);
    throwIfError(deleted.error);
  }
  const linkRows = [];
  for (const link of activeLinks) {
    const parentId = idByKey.get(`${link.parentProvider}\0${link.parentExternalId}`);
    if (parentId == null) continue;
    linkRows.push({
      event_id: parentId,
      ticket_url: link.ticketUrl,
      ticket_provider: link.ticketProvider,
      external_id: link.externalId,
      is_primary: link.isPrimary,
    });
  }
  if (linkRows.length) {
    const upserted = await client.from("event_ticket_links").upsert(linkRows, { onConflict: "ticket_provider,external_id", defaultToNull: false });
    throwIfError(upserted.error);
  }
  const peopleRows = [];
  for (const draft of unique) {
    const eventId = draft.eventId ?? idByKey.get(`${draft.ticketProvider}\0${draft.externalId}`);
    if (eventId == null) continue;
    for (const personId of draft.personIds) peopleRows.push({ event_id: eventId, person_id: personId });
  }
  if (peopleRows.length) {
    const upserted = await client.from("event_people").upsert(peopleRows, { onConflict: "event_id,person_id", defaultToNull: false });
    throwIfError(upserted.error);
  }
  return { count: rows.length + renames.length, posterKeys };
}

const POSTER_QUEUE_CAP = 250;
const POSTER_MAX_TIME = Date.UTC(2100, 0, 1);

type UpcomingKupbilecik = { starts: number; base: string; url: string; missingPoster: boolean; open: boolean };

function upcomingKupbilecik(events: Record<string, unknown>[], now: number): UpcomingKupbilecik[] {
  return events
    .filter((row) => row.ticket_provider === "kupbilecik")
    .map((row) => {
      const starts = new Date(String(row.starts_at ?? "")).getTime();
      const image = typeof row.image_url === "string" ? row.image_url : null;
      const status = String(row.status || "");
      return {
        starts,
        base: String(row.external_id || "").split(":")[0] ?? "",
        url: String(row.ticket_url || "").trim(),
        missingPoster: !isEventPosterUrl(image),
        open: status === "on_sale" || status === "sold_out",
      };
    })
    .filter((row) => row.base && row.url && Number.isFinite(row.starts) && row.starts >= now && row.starts < POSTER_MAX_TIME)
    .sort((a, b) => a.starts - b.starts || a.base.localeCompare(b.base));
}

export function orderDetailIds(discovered: Record<string, string>, events: Record<string, unknown>[], now = Date.now()): string[] {
  const ordered: string[] = [];
  const seen = new Set<string>();
  const push = (id: string) => {
    if (!id || seen.has(id)) return;
    seen.add(id);
    ordered.push(id);
  };
  const upcoming = upcomingKupbilecik(events, now);
  let priority = 0;
  for (const row of upcoming) {
    if (!row.missingPoster || !row.open || priority >= POSTER_QUEUE_CAP) continue;
    discovered[row.base] = discovered[row.base] || row.url;
    push(row.base);
    priority += 1;
  }
  for (const id of Object.keys(discovered)) push(id);
  let missing = 0;
  for (const row of upcoming) {
    if (!seen.has(row.base) && missing < POSTER_QUEUE_CAP) {
      discovered[row.base] = row.url;
      push(row.base);
      missing += 1;
    }
  }
  return ordered;
}

/** Pull not-yet-visited Kupbilecik rows with an empty poster to the cursor, ahead of the catalog walk. */
export function promoteMissingPosters(
  detailIds: string[],
  detailIndex: number,
  urls: Record<string, string>,
  events: Record<string, unknown>[],
  now = Date.now(),
): string[] {
  const index = Math.max(0, Math.min(detailIndex, detailIds.length));
  const done = new Set(detailIds.slice(0, index));
  const front: string[] = [];
  for (const row of upcomingKupbilecik(events, now)) {
    if (!row.missingPoster || !row.open || done.has(row.base) || front.includes(row.base)) continue;
    if (!urls[row.base]) urls[row.base] = row.url;
    if (!urls[row.base]) continue;
    front.push(row.base);
    if (front.length >= POSTER_QUEUE_CAP) break;
  }
  if (!front.length) return detailIds;
  const frontSet = new Set(front);
  const rest = detailIds.slice(index).filter((id) => !frontSet.has(id));
  return [...detailIds.slice(0, index), ...front, ...rest];
}

function storedPosterIds(events: Record<string, unknown>[]): Set<string> {
  const found = new Set<string>();
  for (const row of events) {
    if (row.ticket_provider !== "kupbilecik") continue;
    if (!isEventPosterUrl(typeof row.image_url === "string" ? row.image_url : null)) continue;
    const base = String(row.external_id || "").split(":")[0];
    if (base) found.add(base);
  }
  return found;
}

async function planAndWrite(client: WorkerClient, shows: ParsedShow[], label: string, cursor: EventsCursor, checkedAt: string) {
  if (!shows.length) return;
  const bundle = await loadBundle(client);
  const blocked = new Set(bundle.events.filter(eventRowIsOpenMic).map((row) => Number(row.id)));
  const events = bundle.events.filter((row) => !blocked.has(Number(row.id)));
  const catalog = indexRows(events, membershipsFrom(bundle.eventPeople));
  const drafts: EventDraft[] = [];
  const links: LinkDraft[] = [];
  const now = new Date();
  for (const show of shows) {
    const planned = planShow(show, catalog, now);
    bump(cursor, `${label}_${planned.kind}`);
    if (planned.drafts.length) {
      absorb(catalog, planned.drafts);
      drafts.push(...planned.drafts);
    }
    links.push(...planned.links);
  }
  const wrote = await writeDrafts(client, drafts, links, events, checkedAt);
  if (wrote.count > 0) bump(cursor, "catalog_writes", wrote.count);
  if (wrote.posterKeys.length) {
    const lost = await countPosterWriteLost(client, wrote.posterKeys);
    bump(cursor, "poster_write_lost", lost);
  }
}

function rememberListing(cursor: EventsCursor, event: ListingEvent) {
  if (cursor.omEvents.some((row) => row.portalId === event.portalId)) return false;
  cursor.omEvents.push({ ...event, startsAt: event.startsAt.toISOString() });
  return true;
}

async function writeOpenMics(client: WorkerClient, cursor: EventsCursor, checkedAt: string) {
  if (cursor.omWritten) return;
  const cycles = await paged(client, "open_mics", "id,name,slug,city,venue,status", ["id"]);
  const existingRows = await paged(client, "open_mic_dates", "id,open_mic_id,provider,external_id,moderation_status,status", ["id"]);
  const existing = new Set(existingRows.map((row) => `${row.provider}\0${row.external_id}`));
  const inserts: Record<string, unknown>[] = [];
  const updates: Record<string, unknown>[] = [];
  for (const stored of cursor.omEvents) {
    const event: ListingEvent = { ...stored, startsAt: new Date(stored.startsAt) };
    const base = {
      provider: "kupbilecik",
      external_id: event.portalId,
      title: event.title,
      starts_at: event.startsAt.toISOString(),
      city: event.city,
      venue: event.venue,
      url: event.ticketUrl,
      status: mapTicketStatus(event.eventStatus, event.availability, event.hint),
      source_checked_at: checkedAt,
    };
    const assigned = assignOpenMic({ title: event.title, city: event.city, venue: event.venue, url: event.ticketUrl, startsAt: event.startsAt, cycles });
    if (existing.has(`kupbilecik\0${event.portalId}`)) updates.push(base);
    else {
      const row: Record<string, unknown> = { ...base, moderation_status: assigned.moderation };
      if (assigned.openMicId != null) row.open_mic_id = assigned.openMicId;
      inserts.push(row);
    }
  }
  if (inserts.length) {
    const inserted = await client.from("open_mic_dates").insert(inserts);
    throwIfError(inserted.error);
  }
  const approvedInserts = inserts.filter((row) => row.moderation_status === "approved").length;
  if (approvedInserts > 0 || updates.length > 0) bump(cursor, "catalog_writes", approvedInserts + updates.length);
  if (updates.length) {
    const upserted = await client.from("open_mic_dates").upsert(updates, { onConflict: "provider,external_id", defaultToNull: false });
    throwIfError(upserted.error);
  }
  cursor.omWritten = true;
  bump(cursor, "open_mic_found", cursor.omEvents.length);
  if (!cursor.omFetchErrors && !cursor.omGaveUp && cursor.omEvents.length === 0) cursor.exitCode = 1;
}

async function stepOpenMics(fetcher: Fetcher, cursor: EventsCursor, deadline: number) {
  const found = new Map<string, ListingEvent>(cursor.omEvents.map((event) => [event.portalId, { ...event, startsAt: new Date(event.startsAt) }]));
  while (Date.now() < deadline && !cursor.omGaveUp) {
    if (cursor.omStep < OPEN_MIC_SEARCH_QUERIES.length) {
      const query = OPEN_MIC_SEARCH_QUERIES[cursor.omStep]!;
      const url = searchPageUrl(query, cursor.omPage);
      try {
        const html = await fetcher.get(url);
        cursor.omPages += 1;
        let added = 0;
        for (const event of parseListingEvents(html)) {
          if (found.has(event.portalId)) continue;
          rememberListing(cursor, event);
          found.set(event.portalId, event);
          added += 1;
        }
        if (added === 0) {
          cursor.omStep += 1;
          cursor.omPage = 1;
        } else cursor.omPage += 1;
      } catch (error) {
        if (error instanceof NotFound) {
          cursor.omStep += 1;
          cursor.omPage = 1;
          continue;
        }
        cursor.omFetchErrors += 1;
        cursor.omStep += 1;
        cursor.omPage = 1;
      }
      if (fetcher.gaveUp) cursor.omGaveUp = true;
      continue;
    }
    const dbOffset = cursor.omStep - OPEN_MIC_SEARCH_QUERIES.length;
    if (dbOffset >= OPEN_MIC_DB_IDS.length) return true;
    const dbId = OPEN_MIC_DB_IDS[dbOffset]!;
    try {
      const html = await fetcher.get(`https://www.kupbilecik.pl/pl/db/${dbId}/x`);
      cursor.omPages += 1;
      for (const event of parseListingEvents(html)) {
        if (found.has(event.portalId)) continue;
        if (!isOpenMic({ title: event.title, city: event.city, venue: event.venue, url: event.ticketUrl, startsAt: event.startsAt })) {
          cursor.omDbSkipped += 1;
          continue;
        }
        rememberListing(cursor, event);
        found.set(event.portalId, event);
      }
    } catch {
      cursor.omFetchErrors += 1;
    }
    cursor.omStep += 1;
    if (fetcher.gaveUp) cursor.omGaveUp = true;
  }
  return cursor.omStep >= OPEN_MIC_SEARCH_QUERIES.length + OPEN_MIC_DB_IDS.length || cursor.omGaveUp;
}

function collectDiscover(html: string, cursor: EventsCursor): number {
  let added = 0;
  for (const [eventId, poster] of Object.entries(extractListingPosters(html))) {
    if (!cursor.posters[eventId]) cursor.posters[eventId] = poster;
  }
  for (const [eventId, url] of Object.entries(extractEventUrls(html))) {
    if (!cursor.urls[eventId]) {
      cursor.urls[eventId] = url;
      added += 1;
    }
  }
  return added;
}

async function stepDiscover(fetcher: Fetcher, cursor: EventsCursor, deadline: number) {
  while (Date.now() < deadline && !fetcher.gaveUp) {
    if (cursor.discQuery < SEARCH_QUERIES.length) {
      const query = SEARCH_QUERIES[cursor.discQuery]!;
      if (cursor.discPage > 80) {
        cursor.discQuery += 1;
        cursor.discPage = 1;
        continue;
      }
      try {
        const html = await fetcher.get(searchPageUrl(query, cursor.discPage));
        const added = collectDiscover(html, cursor);
        for (const id of extractDbIds(html)) if (!cursor.dbIds.includes(id)) cursor.dbIds.push(id);
        if (added === 0) {
          cursor.discQuery += 1;
          cursor.discPage = 1;
        } else cursor.discPage += 1;
      } catch (error) {
        if (!(error instanceof NotFound)) cursor.fetchErrors += 1;
        cursor.discQuery += 1;
        cursor.discPage = 1;
      }
      continue;
    }
    if (!cursor.categoriesDone) {
      for (const url of CATEGORY_URLS) {
        if (Date.now() >= deadline) return false;
        try {
          const html = await fetcher.get(url);
          collectDiscover(html, cursor);
          for (const id of extractDbIds(html)) if (!cursor.dbIds.includes(id)) cursor.dbIds.push(id);
        } catch {
          cursor.fetchErrors += 1;
        }
      }
      for (const id of SEED_DB_IDS) if (!cursor.dbIds.includes(id)) cursor.dbIds.push(id);
      cursor.dbIds.sort((a, b) => a - b);
      cursor.categoriesDone = true;
      continue;
    }
    if (cursor.dbIndex >= cursor.dbIds.length || cursor.dbIndex >= DB_CAP) return true;
    const dbId = cursor.dbIds[cursor.dbIndex]!;
    try {
      const html = await fetcher.get(`https://www.kupbilecik.pl/pl/db/${dbId}/x`);
      collectDiscover(html, cursor);
    } catch {
      cursor.fetchErrors += 1;
    }
    cursor.dbIndex += 1;
  }
  return cursor.discQuery >= SEARCH_QUERIES.length && cursor.categoriesDone && (cursor.dbIndex >= cursor.dbIds.length || cursor.dbIndex >= DB_CAP);
}

async function stepDetails(client: WorkerClient, fetcher: Fetcher, matcher: PeopleMatcher, cursor: EventsCursor, deadline: number, checkedAt: string, detailBudget = DETAIL_FETCHES_PER_CHUNK) {
  if (!cursor.detailsReady) {
    const bundle = await loadBundle(client);
    const events = bundle.events.filter((row) => !eventRowIsOpenMic(row));
    const posterUrls = { ...cursor.urls };
    for (const row of events) {
      if (row.ticket_provider !== "kupbilecik") continue;
      const base = String(row.external_id || "").split(":")[0];
      const url = String(row.ticket_url || "");
      if (base && url && !posterUrls[base]) posterUrls[base] = url;
    }
    fillPostersByShow(cursor.posters, posterUrls);
    cursor.detailIds = orderDetailIds(cursor.urls, events);
    cursor.detailsReady = true;
    bump(cursor, "kupbilecik_urls", Object.keys(cursor.urls).length);
    bump(cursor, "kupbilecik_listing_posters", Object.keys(cursor.posters).length);
  }
  const bundle = await loadBundle(client);
  const events = bundle.events.filter((row) => !eventRowIsOpenMic(row));
  cursor.detailIds = promoteMissingPosters(cursor.detailIds, cursor.detailIndex, cursor.urls, events);
  const known = new Set(
    events.filter((row) => row.ticket_provider === "kupbilecik").map((row) => String(row.external_id || "").split(":")[0]),
  );
  const stored = storedPosterIds(events);
  const shows: ParsedShow[] = [];
  let fetches = 0;
  while (cursor.detailIndex < cursor.detailIds.length && Date.now() < deadline && !cursor.gaveUp) {
    const eventId = cursor.detailIds[cursor.detailIndex]!;
    const url = cursor.urls[eventId];
    const needsFetch = Boolean(url) && !stored.has(eventId) && !(known.has(eventId) && isEventPosterUrl(cursor.posters[eventId]));
    if (needsFetch && fetches >= detailBudget) break;
    cursor.detailIndex += 1;
    if (!url) continue;
    if (!needsFetch) {
      bump(cursor, "kupbilecik_detail_skipped");
      continue;
    }
    fetches += 1;
    try {
      const html = await fetcher.get(url);
      const show = parseEventHtml(html, url, matcher);
      if (!show) {
        bump(cursor, "kupbilecik_unparsed");
        continue;
      }
      if (!show.imageUrl) show.imageUrl = cursor.posters[eventId] ?? null;
      if (show.imageUrl) bump(cursor, "kupbilecik_posters");
      shows.push(show);
    } catch (error) {
      if (error instanceof NotFound) bump(cursor, "kupbilecik_missing");
      else {
        cursor.fetchErrors += 1;
        bump(cursor, "kupbilecik_fetch_errors");
        if (fetcher.gaveUp) cursor.gaveUp = true;
      }
    }
  }
  await planAndWrite(client, shows, "kupbilecik", cursor, checkedAt);
  return cursor.detailIndex >= cursor.detailIds.length || cursor.gaveUp;
}

async function stepSecondary(client: WorkerClient, fetcher: Fetcher, matcher: PeopleMatcher, cursor: EventsCursor, deadline: number, checkedAt: string) {
  if (cursor.secondary === "ebilet-list") {
    try {
      const html = await fetcher.get(EBILET_CATEGORY_URL);
      cursor.ebiletUrls = artistUrls(html);
    } catch {
      cursor.fetchErrors += 1;
      bump(cursor, "ebilet_failed");
      cursor.secondary = "going";
      return false;
    }
    cursor.secondary = "ebilet";
  }
  if (cursor.secondary === "ebilet") {
    const shows: ParsedShow[] = [];
    while (cursor.ebiletIndex < cursor.ebiletUrls.length && Date.now() < deadline) {
      const url = cursor.ebiletUrls[cursor.ebiletIndex]!;
      cursor.ebiletIndex += 1;
      try {
        const html = await fetcher.get(url);
        shows.push(...parseArtistPage(html, url, matcher));
      } catch {
        cursor.fetchErrors += 1;
      }
    }
    await planAndWrite(client, shows, "ebilet", cursor, checkedAt);
    if (cursor.ebiletIndex >= cursor.ebiletUrls.length) cursor.secondary = "going";
    else return false;
  }
  if (cursor.secondary === "going") {
    const shows: ParsedShow[] = [];
    while (cursor.goingFilter < TAG_FILTERS.length && Date.now() < deadline) {
      const filter = TAG_FILTERS[cursor.goingFilter]!;
      try {
        const page = await queryGoingPage(filter, cursor.goingPage, fetcher);
        for (const hit of page.hits) {
          const show = hitToShow(hit, matcher);
          if (show) shows.push(show);
        }
        const next = advanceGoingPage(cursor.goingFilter, cursor.goingPage, page.nbPages);
        cursor.goingFilter = next.filter;
        cursor.goingPage = next.page;
      } catch (error) {
        bump(cursor, "going_failed");
        cursor.secondary = "done";
        const message = redact(error instanceof Error ? error.message : "going").split(ALGOLIA_SEARCH_KEY).join("[redacted]");
        console.log(`   going blad: ${message}`);
        break;
      }
    }
    await planAndWrite(client, shows, "going", cursor, checkedAt);
    if (cursor.goingFilter >= TAG_FILTERS.length) cursor.secondary = "done";
  }
  return cursor.secondary === "done";
}

async function finishPosters(client: WorkerClient, cursor: EventsCursor) {
  const bundle = await loadBundle(client);
  const events = bundle.events.filter((row) => row.ticket_provider === "kupbilecik" && !eventRowIsOpenMic(row));
  const urls = { ...cursor.urls };
  for (const row of events) {
    const base = String(row.external_id || "").split(":")[0];
    const url = String(row.ticket_url || "");
    if (base && url) urls[base] = urls[base] || url;
  }
  fillPostersByShow(cursor.posters, urls);
  for (const [eventId, poster] of Object.entries(cursor.posters)) {
    const slug = showSlug(urls[eventId] ?? "");
    if (!slug) continue;
    for (const [otherId, otherUrl] of Object.entries(urls)) {
      if (!cursor.posters[otherId] && showSlug(otherUrl) === slug) cursor.posters[otherId] = poster;
    }
  }
  const rows: Record<string, unknown>[] = [];
  const seen = new Set<string>();
  for (const row of events) {
    const image = typeof row.image_url === "string" ? row.image_url : null;
    if (isEventPosterUrl(image)) continue;
    const externalId = String(row.external_id || "");
    const base = externalId.split(":")[0] ?? "";
    const poster = posterForStorage(cursor.posters[base]);
    if (!externalId || !poster || seen.has(externalId)) continue;
    seen.add(externalId);
    const payload: Record<string, unknown> = {
      person_id: row.person_id,
      starts_at: row.starts_at,
      city: row.city || "",
      venue: row.venue || "",
      ticket_url: row.ticket_url || "",
      ticket_provider: "kupbilecik",
      external_id: externalId,
      image_url: poster,
    };
    if (row.status) payload.status = row.status;
    if (row.title) payload.title = row.title;
    if (row.currency) payload.currency = row.currency;
    if (row.price_from != null) payload.price_from = row.price_from;
    if (row.venue_address) payload.venue_address = row.venue_address;
    rows.push(payload);
  }
  if (rows.length) {
    await upsertEventRows(client, rows);
    bump(cursor, "catalog_writes", rows.length);
  }
  bump(cursor, "kupbilecik_poster_fills", rows.length);
}

async function queryGoingPage(filter: string, page: number, fetcher: Fetcher): Promise<{ hits: Record<string, unknown>[]; nbPages: number }> {
  const response = await fetch(`https://${ALGOLIA_APP_ID}-dsn.algolia.net/1/indexes/${ALGOLIA_INDEX}/query`, {
    method: "POST",
    headers: {
      "X-Algolia-Application-Id": ALGOLIA_APP_ID,
      "X-Algolia-API-Key": ALGOLIA_SEARCH_KEY,
      "Content-Type": "application/json",
      "User-Agent": TRASY_UA,
    },
    body: JSON.stringify(goingSearchBody(filter, page)),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const payload = (await response.json()) as { hits?: Record<string, unknown>[]; nbPages?: number };
  fetcher.successes += 1;
  return { hits: payload.hits ?? [], nbPages: Number(payload.nbPages ?? 1) };
}

function hydrateEventsCursor(cursor: EventsCursor): void {
  if (!Array.isArray(cursor.posterFetched)) cursor.posterFetched = [];
  if (!Number.isFinite(cursor.posterGoingFilter) || cursor.posterGoingFilter < 0) cursor.posterGoingFilter = 0;
  if (!Number.isFinite(cursor.posterGoingPage) || cursor.posterGoingPage < 0) cursor.posterGoingPage = 0;
  if (typeof cursor.posterGoingDone !== "boolean") cursor.posterGoingDone = false;
}

/**
 * Going / eBilet / Kupbilecik poster flags must not stay set for a whole
 * multi-day run: a poster wiped after it was written would not be fetched
 * again until the run ended. Chained chunks are seconds apart and share one
 * Algolia walk, so this waits out that chain and still fires inside the 12h
 * gap between the 04:30 and 16:30 crons. Fetched page URLs are dropped then.
 * The Going page cursor restarts only after that walk has finished — clearing
 * it mid-walk would keep rereading page 0 and never reach later pages.
 */
export const POSTER_BACKFILL_RETRY_MS = 6 * 60 * 60 * 1000;

export function retryPosterBackfill(cursor: EventsCursor, now: Date): boolean {
  const stamp = typeof cursor.posterBackfillResetAt === "string" ? Date.parse(cursor.posterBackfillResetAt) : Number.NaN;
  if (Number.isFinite(stamp) && now.getTime() - stamp < POSTER_BACKFILL_RETRY_MS) return false;
  cursor.posterBackfillResetAt = now.toISOString();
  cursor.posterFetched = [];
  if (cursor.posterGoingDone) {
    cursor.posterGoingDone = false;
    cursor.posterGoingFilter = 0;
    cursor.posterGoingPage = 0;
  }
  return true;
}

function rememberPosterFetch(cursor: EventsCursor, url: string): void {
  if (!cursor.posterFetched.includes(url)) cursor.posterFetched.push(url);
}

async function backfillMissingPosters(
  client: WorkerClient,
  fetcher: Fetcher,
  matcher: PeopleMatcher,
  cursor: EventsCursor,
  deadline: number,
  checkedAt: string,
): Promise<number> {
  hydrateEventsCursor(cursor);
  const rows = await paged(client, "events", "starts_at,ticket_url,ticket_provider,external_id,status,image_url", ["starts_at"]);
  const tasks = planPosterBackfill(rows, new Date(), undefined, new Set(cursor.posterFetched), cursor.posterGoingDone);
  if (!tasks.length || Date.now() >= deadline) return 0;
  let kupbilecikFetches = 0;
  const goingShows: ParsedShow[] = [];
  const ebiletShows: ParsedShow[] = [];
  const kupShows: ParsedShow[] = [];
  const fetchedUrls: string[] = [];
  for (const task of tasks) {
    if (Date.now() >= deadline) break;
    if (task.kind === "kupbilecik" && (cursor.gaveUp || kupbilecikFetches >= DETAIL_FETCHES_PER_CHUNK)) continue;
    try {
      const shows = await fetchPosterTask(task, fetcher, matcher, cursor);
      if (task.kind === "kupbilecik") kupbilecikFetches += 1;
      if (task.kind === "going") goingShows.push(...shows);
      else if (task.kind === "ebilet") {
        ebiletShows.push(...shows);
        fetchedUrls.push(task.url);
      } else {
        kupShows.push(...shows);
        fetchedUrls.push(task.url);
      }
      bump(cursor, "poster_backfill_fetches");
    } catch (error) {
      if (task.kind === "kupbilecik") kupbilecikFetches += 1;
      if (error instanceof NotFound && task.kind !== "going") fetchedUrls.push(task.url);
      else {
        cursor.fetchErrors += 1;
        bump(cursor, "poster_backfill_errors");
      }
    }
  }
  const withPoster = (shows: ParsedShow[]) => shows.filter((show) => isEventPosterUrl(show.imageUrl));
  if (goingShows.length) await planAndWrite(client, withPoster(goingShows), "poster_going", cursor, checkedAt);
  if (ebiletShows.length) await planAndWrite(client, withPoster(ebiletShows), "poster_ebilet", cursor, checkedAt);
  if (kupShows.length) await planAndWrite(client, withPoster(kupShows), "poster_kupbilecik", cursor, checkedAt);
  for (const url of fetchedUrls) rememberPosterFetch(cursor, url);
  bump(cursor, "poster_backfill", withPoster([...goingShows, ...ebiletShows, ...kupShows]).length);
  return kupbilecikFetches;
}

async function fetchPosterTask(task: PosterBackfillTask, fetcher: Fetcher, matcher: PeopleMatcher, cursor: EventsCursor): Promise<ParsedShow[]> {
  if (task.kind === "going") {
    const filter = TAG_FILTERS[cursor.posterGoingFilter];
    if (!filter) {
      cursor.posterGoingDone = true;
      return [];
    }
    const page = await queryGoingPage(filter, cursor.posterGoingPage, fetcher);
    const next = advanceGoingPage(cursor.posterGoingFilter, cursor.posterGoingPage, page.nbPages);
    cursor.posterGoingFilter = next.filter;
    cursor.posterGoingPage = next.page;
    cursor.posterGoingDone = next.done;
    const shows: ParsedShow[] = [];
    for (const hit of page.hits) {
      const show = hitToShow(hit, matcher);
      if (show) shows.push(show);
    }
    return shows;
  }
  const html = await fetcher.get(task.url);
  if (task.kind === "ebilet") return parseArtistPage(html, task.url, matcher);
  const show = parseEventHtml(html, task.url, matcher);
  return show ? [show] : [];
}

/**
 * Python events_run_failed: a full run fails only when nothing was fetched
 * or Kupbilecik yielded no URLs. Detail-page 403s are a warning.
 * Successes from this invocation must be included before the check.
 * A database error (exitCode already 1) is kept. A chunk that is not done
 * does not fail just because discovery has not stored URLs yet.
 */
export function finalizeEventsExit(input: {
  exitCode: number;
  successes: number;
  fetcherSuccesses: number;
  kupbilecikUrls: number;
  phaseDone: boolean;
}): { successes: number; exitCode: number } {
  const successes = input.successes + input.fetcherSuccesses;
  if (!input.phaseDone || input.exitCode !== 0) return { successes, exitCode: input.exitCode };
  const failed = successes === 0 || input.kupbilecikUrls === 0;
  return { successes, exitCode: failed ? 1 : 0 };
}

export async function runEventsChunk(input: {
  client: WorkerClient;
  cursor?: EventsCursor | null;
  budgetMs?: number;
  now?: Date;
  fetcher?: Fetcher;
}): Promise<{ cursor: EventsCursor; done: boolean; exitCode: number }> {
  const now = input.now ?? new Date();
  const cursor = input.cursor && input.cursor.phase !== "done" ? input.cursor : freshEventsCursor(now);
  hydrateEventsCursor(cursor);
  retryPosterBackfill(cursor, now);
  cursor.lockedUntil = new Date(Date.now() + 12 * 60_000).toISOString();
  const deadline = Date.now() + (input.budgetMs ?? EVENTS_CHUNK_BUDGET_MS);
  const checkedAt = cursor.runStartedAt;
  const fetcher = input.fetcher ?? new Fetcher();
  let posterDetailFetches = 0;
  try {
    if (Date.now() < deadline) {
      const matcher = buildMatcher((await paged(input.client, "people", "id,name", ["id"])) as { id: number; name: string }[]);
      posterDetailFetches = await backfillMissingPosters(input.client, fetcher, matcher, cursor, deadline, checkedAt);
    }
    if (cursor.phase === "prepare") {
      const bundle = await loadBundle(input.client);
      const openMicEvents = bundle.events.filter(eventRowIsOpenMic);
      cursor.openMicEventIds = openMicEvents.map((row) => Number(row.id)).filter((id) => Number.isFinite(id)).sort((a, b) => a - b);
      const events = bundle.events.filter((row) => !cursor.openMicEventIds.includes(Number(row.id)));
      const merges = planDuplicateMerges(events, membershipsFrom(bundle.eventPeople));
      if (merges.length) await applyMerges(input.client, events, bundle.links, merges);
      cursor.phase = "open_mics";
    }
    if (cursor.phase === "open_mics" && Date.now() < deadline) {
      const finished = await stepOpenMics(fetcher, cursor, deadline);
      if (finished) {
        try {
          await writeOpenMics(input.client, cursor, checkedAt);
        } catch (error) {
          console.log(`blad zapisu open_mic_dates: ${redact(error instanceof Error ? error.message : "error")}`);
          cursor.exitCode = 1;
          cursor.omWritten = true;
        }
        cursor.phase = "discover";
      }
    }
    if (cursor.phase === "discover" && Date.now() < deadline) {
      const finished = await stepDiscover(fetcher, cursor, deadline);
      if (finished) cursor.phase = "details";
    }
    if (cursor.phase === "details" && Date.now() < deadline) {
      const matcher = buildMatcher((await paged(input.client, "people", "id,name", ["id"])) as { id: number; name: string }[]);
      const finished = await stepDetails(input.client, fetcher, matcher, cursor, deadline, checkedAt, kupbilecikDetailBudget(posterDetailFetches));
      if (finished) cursor.phase = "secondary";
    }
    if (cursor.phase === "secondary" && Date.now() < deadline) {
      const matcher = buildMatcher((await paged(input.client, "people", "id,name", ["id"])) as { id: number; name: string }[]);
      const finished = await stepSecondary(input.client, fetcher, matcher, cursor, deadline, checkedAt);
      if (finished) cursor.phase = "finish";
    }
    if (cursor.phase === "finish" && Date.now() < deadline) {
      await finishPosters(input.client, cursor);
      cursor.phase = "done";
    }
  } catch (error) {
    console.log(`blad events worker: ${redact(error instanceof Error ? error.message : "error")}`);
    cursor.exitCode = 1;
    cursor.phase = "done";
  }
  const settled = finalizeEventsExit({
    exitCode: cursor.exitCode,
    successes: cursor.successes,
    fetcherSuccesses: fetcher.successes,
    kupbilecikUrls: Object.keys(cursor.urls).length,
    phaseDone: cursor.phase === "done",
  });
  cursor.successes = settled.successes;
  cursor.exitCode = settled.exitCode;
  return { cursor, done: cursor.phase === "done", exitCode: cursor.exitCode };
}

export async function runEventsJob(client: WorkerClient, budgetMs?: number): Promise<{ cursor: EventsCursor; done: boolean; exitCode: number; stateMissing: boolean }> {
  const stored = await readJobCursor<EventsCursor>(client, "events");
  const result = await runEventsChunk({ client, cursor: stored.cursor, budgetMs });
  const write = await writeJobCursor(client, "events", result.cursor as unknown as Record<string, unknown>);
  return { ...result, stateMissing: stored.missing || write.missing };
}

export { goingCity };
