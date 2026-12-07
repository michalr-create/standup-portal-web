import { throwIfError, type WorkerClient } from "./admin.ts";
import { PEOPLE_ALIASES } from "./events/people-aliases.ts";
import {
  decideItem,
  expandPeople,
  formatDecisionLine,
  learnPatterns,
  needsShowPatterns,
  shortFormShowIds,
  type EpisodeExample,
  type IngestContext,
  type PersonRef,
  type ShowRef,
} from "./ingest-decisions.ts";
import {
  CATCHUP_SINCE,
  fetchFeedConditional,
  newFeedItems,
  normalizeTitleForMatching,
  parsePodcastFeed,
  parseYoutubeFeed,
  rssCatchupGap,
  sequenceRatio,
  type FeedCache,
  type FeedItem,
} from "./rss-feed.ts";
import { fetchYoutubeInsertFields, type FetchLike } from "./youtube-fields.ts";

const PAGE = 1000;

export type RssCursor = {
  sourceIndex: number;
  etags: Record<string, FeedCache>;
  catchupCompletedAt: string | null;
  gaps: { sourceId: number; name: string; oldest: string | null }[];
};

export function emptyRssCursor(): RssCursor {
  return { sourceIndex: 0, etags: {}, catchupCompletedAt: null, gaps: [] };
}

type SourceRow = {
  id: number;
  name?: string | null;
  type?: string | null;
  feed_url?: string | null;
  show_id?: number | null;
  comedian_id?: number | null;
};

async function paged(client: WorkerClient, build: (from: number, to: number) => PromiseLike<{ data: unknown[] | null; error: { message: string; code?: string } | null }>) {
  const rows: Record<string, unknown>[] = [];
  let start = 0;
  while (true) {
    const result = await build(start, start + PAGE - 1);
    throwIfError(result.error);
    const batch = (result.data ?? []) as Record<string, unknown>[];
    rows.push(...batch);
    if (batch.length < PAGE) return rows;
    start += PAGE;
  }
}

async function knownExternalIds(client: WorkerClient, externalIds: string[]): Promise<Set<string>> {
  // All statuses, including rejected, and any source. The partial unique index
  // ignores rejected rows, so this check is what stops a rejected video from
  // being inserted again.
  const wanted = [...new Set(externalIds.filter(Boolean))];
  const found = new Set<string>();
  for (let offset = 0; offset < wanted.length; offset += 100) {
    const chunk = wanted.slice(offset, offset + 100);
    const response = await client.from("content_items").select("external_id").in("external_id", chunk);
    throwIfError(response.error);
    for (const row of response.data ?? []) {
      if (row.external_id) found.add(String(row.external_id));
    }
  }
  return found;
}

async function categoryIdForSlug(client: WorkerClient, slug: string): Promise<number | null> {
  const response = await client.from("categories").select("id").eq("slug", slug).maybeSingle();
  throwIfError(response.error);
  return typeof response.data?.id === "number" ? response.data.id : null;
}

async function categoryIdForSource(client: WorkerClient, source: SourceRow): Promise<number | null> {
  if (source.show_id) {
    const show = await client.from("shows").select("category_id").eq("id", source.show_id).maybeSingle();
    throwIfError(show.error);
    if (typeof show.data?.category_id === "number") return show.data.category_id;
  }
  const slug = source.type === "youtube" ? "standup" : source.type === "podcast" ? "formaty" : null;
  if (!slug) return null;
  return categoryIdForSlug(client, slug);
}

async function loadIngestContext(client: WorkerClient, withPatterns: boolean): Promise<IngestContext> {
  const shortsCategoryId = await categoryIdForSlug(client, "shorts");
  if (!withPatterns) {
    return { shortsCategoryId, shows: [], patterns: [], showDefaultPeople: {}, people: [], shortFormShowIds: new Set() };
  }
  const showRows = await paged(client, (from, to) => client.from("shows").select("id, name, category_id, is_active").range(from, to));
  const shows: ShowRef[] = showRows
    .filter((row) => row.id != null && row.is_active !== false)
    .map((row) => ({ showId: Number(row.id), name: String(row.name || ""), categoryId: row.category_id == null ? null : Number(row.category_id) }));
  const peopleRows = await paged(client, (from, to) => client.from("people").select("id, name").range(from, to));
  const people: PersonRef[] = expandPeople(
    peopleRows
      .filter((row) => row.id != null && row.name)
      .map((row) => ({ personId: Number(row.id), name: String(row.name) })),
    PEOPLE_ALIASES,
  );
  const defaultRows = await paged(client, (from, to) => client.from("show_default_people").select("show_id, person_id").range(from, to));
  const defaults: Record<number, number[]> = {};
  for (const row of defaultRows) {
    if (row.show_id == null || row.person_id == null) continue;
    (defaults[Number(row.show_id)] ??= []).push(Number(row.person_id));
  }
  const showDefaultPeople = Object.fromEntries(Object.entries(defaults).map(([showId, ids]) => [Number(showId), [...new Set(ids)].sort((a, b) => a - b)]));
  const tagRows = await paged(client, (from, to) => client.from("tags").select("id, person_id").eq("tag_type", "person").range(from, to));
  const tagToPerson = new Map<number, number>();
  for (const row of tagRows) {
    if (row.id != null && row.person_id != null) tagToPerson.set(Number(row.id), Number(row.person_id));
  }
  const episodeQuery = () => {
    let query = client
      .from("content_items")
      .select("show_id, title, category_id, published_at, content_type, duration_seconds, content_tags(tag_id)")
      .eq("status", "approved")
      .not("show_id", "is", null);
    if (shortsCategoryId != null) query = query.or(`category_id.is.null,category_id.neq.${shortsCategoryId}`);
    return query;
  };
  const episodeRows = await paged(client, (from, to) => episodeQuery().range(from, to));
  const episodes: EpisodeExample[] = [];
  for (const row of episodeRows) {
    if (row.content_type === "short" || row.show_id == null) continue;
    if (shortsCategoryId != null && row.category_id === shortsCategoryId) continue;
    const personIds: number[] = [];
    for (const link of (row.content_tags as { tag_id?: number }[] | null) ?? []) {
      const personId = tagToPerson.get(Number(link.tag_id));
      if (personId != null && !personIds.includes(personId)) personIds.push(personId);
    }
    episodes.push({
      showId: Number(row.show_id),
      title: String(row.title || ""),
      categoryId: row.category_id == null ? null : Number(row.category_id),
      publishedAt: row.published_at == null ? null : String(row.published_at),
      personIds,
      durationSeconds: row.duration_seconds == null ? null : Number(row.duration_seconds),
      contentType: row.content_type == null ? null : String(row.content_type),
    });
  }
  return {
    shortsCategoryId,
    shows,
    patterns: learnPatterns(shows, episodes, people),
    showDefaultPeople,
    people,
    shortFormShowIds: shortFormShowIds(episodes),
  };
}

async function findPossibleDuplicate(client: WorkerClient, title: string, showId: number): Promise<number | null> {
  const cutoff = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
  const response = await client.from("content_items").select("id, title").eq("show_id", showId).gte("created_at", cutoff);
  throwIfError(response.error);
  const fresh = normalizeTitleForMatching(title);
  if (!fresh) return null;
  for (const existing of response.data ?? []) {
    const other = normalizeTitleForMatching(String(existing.title || ""));
    if (other && sequenceRatio(fresh, other) >= 0.8) return Number(existing.id);
  }
  return null;
}

export async function insertNewItems(input: {
  client: WorkerClient;
  source: SourceRow;
  items: FeedItem[];
  context?: IngestContext;
  fetchImpl?: FetchLike;
  now?: Date;
  log?: (line: string) => void;
}): Promise<{ inserted: number; approved: number }> {
  const { client, source, items } = input;
  if (!items.length) return { inserted: 0, approved: 0 };
  const log = input.log ?? console.log;
  const categoryId = await categoryIdForSource(client, source);
  const showId = source.show_id ?? null;
  const defaults = await client.from("source_default_people").select("person_id").eq("source_id", source.id);
  throwIfError(defaults.error);
  const personIds = (defaults.data ?? []).map((row) => Number(row.person_id));
  if (source.comedian_id && !personIds.includes(source.comedian_id)) personIds.push(source.comedian_id);

  const rows: Record<string, unknown>[] = [];
  for (const item of items) {
    let possibleDup: number | null = null;
    if (showId && item.contentType === "podcast_episode") possibleDup = await findPossibleDuplicate(client, item.title, showId);
    rows.push({
      source_id: source.id,
      external_id: item.externalId,
      title: item.title,
      description: item.description,
      url: item.url,
      thumbnail_url: item.thumbnailUrl,
      published_at: item.publishedAt || null,
      content_type: item.contentType,
      status: "pending",
      category_id: categoryId,
      show_id: showId,
      possible_duplicate_of: possibleDup,
    });
  }

  if (source.type === "youtube") {
    try {
      const fields = await fetchYoutubeInsertFields(rows.map((row) => row.external_id), input.fetchImpl ?? fetch, log);
      const updatedAt = (input.now ?? new Date()).toISOString();
      for (const row of rows) {
        const record = fields[String(row.external_id)];
        if (!record) continue;
        if (record.duration_seconds !== undefined) row.duration_seconds = record.duration_seconds;
        if (record.view_count !== undefined) {
          row.view_count = record.view_count;
          row.views_updated_at = updatedAt;
        }
      }
    } catch (error) {
      log(`   Nie udalo sie pobrac videos.list (${error instanceof Error ? error.name : "Error"})`);
    }
  }

  const needPatterns = rows.some((row) => needsShowPatterns(String(row.url || ""), row.duration_seconds as number | undefined));
  const context = input.context ?? (await loadIngestContext(client, needPatterns));
  const personLists: number[][] = [];
  for (const row of rows) {
    const decision = decideItem({
      url: String(row.url || ""),
      title: String(row.title || ""),
      durationSeconds: typeof row.duration_seconds === "number" ? row.duration_seconds : null,
      sourceShowId: showId,
      sourcePersonIds: personIds,
      context,
    });
    log(formatDecisionLine(row.external_id, decision, typeof row.duration_seconds === "number" ? row.duration_seconds : null));
    if (decision.status === "approved") {
      row.status = "approved";
      row.category_id = decision.categoryId ?? null;
      if (decision.contentType === "short") {
        row.content_type = "short";
        row.show_id = null;
      } else {
        row.show_id = decision.showId ?? null;
      }
    }
    const tagged = [...personIds];
    if (decision.status === "approved") {
      for (const personId of decision.personIds) if (!tagged.includes(personId)) tagged.push(personId);
    }
    personLists.push(tagged);
  }

  // ON CONFLICT DO NOTHING on the partial unique index
  // content_items_external_id_not_rejected_key. PostgREST upsert cannot send the
  // index predicate, so this goes through insert_rss_content_items. The function
  // returns only rows that were inserted; a concurrent worker that stored the
  // same external_id first makes this call return fewer rows.
  const inserted = await client.rpc("insert_rss_content_items", { p_rows: rows });
  throwIfError(inserted.error);
  const insertedItems = (inserted.data ?? []) as { id: number; external_id: string | null; status: string | null }[];
  const allPeople = [...new Set(personLists.flat())];
  if (allPeople.length && insertedItems.length) {
    const tags = await client.from("tags").select("id, person_id").eq("tag_type", "person").in("person_id", allPeople);
    throwIfError(tags.error);
    const tagMap = new Map<number, number[]>();
    for (const row of tags.data ?? []) {
      if (row.id == null || row.person_id == null) continue;
      const bucket = tagMap.get(Number(row.person_id)) ?? [];
      bucket.push(Number(row.id));
      tagMap.set(Number(row.person_id), bucket);
    }
    const contentTags: { content_item_id: number; tag_id: number }[] = [];
    const seen = new Set<string>();
    const peopleByExternalId = new Map<string, number[]>();
    rows.forEach((row, index) => {
      peopleByExternalId.set(String(row.external_id), personLists[index] ?? []);
    });
    insertedItems.forEach((item) => {
      for (const personId of peopleByExternalId.get(String(item.external_id)) ?? []) {
        for (const tagId of tagMap.get(personId) ?? []) {
          const key = `${item.id}:${tagId}`;
          if (seen.has(key)) continue;
          seen.add(key);
          contentTags.push({ content_item_id: Number(item.id), tag_id: tagId });
        }
      }
    });
    if (contentTags.length) {
      const write = await client.from("content_tags").insert(contentTags);
      throwIfError(write.error);
    }
  }
  const insertedApproved = insertedItems.filter((item) => item.status === "approved").length;
  if (insertedItems.length < rows.length) {
    log(`   Pominieto ${rows.length - insertedItems.length} wpisow juz zapisanych (rownolegly przebieg)`);
  }
  return { inserted: insertedItems.length, approved: insertedApproved };
}

export async function runRssChunk(input: {
  client: WorkerClient;
  cursor: RssCursor;
  fetchImpl?: FetchLike;
  budgetMs?: number;
  now?: Date;
  log?: (line: string) => void;
}): Promise<{ cursor: RssCursor; done: boolean; checked: number; inserted: number; approved: number; notModified: number; gaps: RssCursor["gaps"] }> {
  const log = input.log ?? console.log;
  const fetchImpl = input.fetchImpl ?? fetch;
  const deadline = Date.now() + (input.budgetMs ?? 90_000);
  const cursor: RssCursor = {
    sourceIndex: input.cursor.sourceIndex || 0,
    etags: { ...input.cursor.etags },
    catchupCompletedAt: input.cursor.catchupCompletedAt,
    gaps: [...(input.cursor.gaps ?? [])],
  };
  const sources = await input.client
    .from("sources")
    .select("*")
    .eq("is_active", true)
    .eq("is_watch_source", false)
    .neq("type", "manual")
    .not("feed_url", "is", null)
    .order("id");
  throwIfError(sources.error);
  const list = (sources.data ?? []) as SourceRow[];
  let checked = 0;
  let inserted = 0;
  let approved = 0;
  let notModified = 0;
  if (cursor.sourceIndex >= list.length) cursor.sourceIndex = 0;
  const startedAtZero = cursor.sourceIndex === 0 && !cursor.catchupCompletedAt;
  if (startedAtZero) cursor.gaps = [];

  for (let index = cursor.sourceIndex; index < list.length; index += 1) {
    if (Date.now() >= deadline) {
      cursor.sourceIndex = index;
      return { cursor, done: false, checked, inserted, approved, notModified, gaps: cursor.gaps };
    }
    const source = list[index]!;
    checked += 1;
    if (source.type !== "youtube" && source.type !== "podcast") {
      cursor.sourceIndex = index + 1;
      continue;
    }
    const cache = cursor.etags[String(source.id)];
    let fetched;
    try {
      fetched = await fetchFeedConditional(String(source.feed_url), cache, fetchImpl);
    } catch (error) {
      log(`   Blad parsowania feedu: ${error instanceof Error ? error.message : "fetch"}`);
      cursor.sourceIndex = index + 1;
      continue;
    }
    cursor.etags[String(source.id)] = { etag: fetched.etag, lastModified: fetched.lastModified };
    if (fetched.notModified) {
      notModified += 1;
      await input.client.from("sources").update({ last_checked_at: new Date().toISOString() }).eq("id", source.id);
      cursor.sourceIndex = index + 1;
      continue;
    }
    if (fetched.status >= 400) {
      log(`   Blad parsowania feedu: HTTP ${fetched.status}`);
      cursor.sourceIndex = index + 1;
      continue;
    }
    const feedItems = source.type === "youtube" ? parseYoutubeFeed(fetched.body) : parsePodcastFeed(fetched.body);
    if (source.type === "youtube") {
      const gap = rssCatchupGap(feedItems);
      if (gap.possibleGap) cursor.gaps.push({ sourceId: source.id, name: String(source.name || source.id), oldest: gap.oldest });
    }
    if (!feedItems.length) {
      await input.client.from("sources").update({ last_checked_at: new Date().toISOString() }).eq("id", source.id);
      cursor.sourceIndex = index + 1;
      continue;
    }
    const known = await knownExternalIds(input.client, feedItems.map((item) => item.externalId));
    const fresh = newFeedItems(feedItems, known);
    if (fresh.length) {
      try {
        const wrote = await insertNewItems({ client: input.client, source, items: fresh, fetchImpl, now: input.now, log });
        inserted += wrote.inserted;
        approved += wrote.approved;
      } catch (error) {
        log(`   Blad wstawiania: ${error instanceof Error ? error.message : "insert"}`);
        cursor.sourceIndex = index + 1;
        continue;
      }
    }
    await input.client.from("sources").update({ last_checked_at: new Date().toISOString() }).eq("id", source.id);
    cursor.sourceIndex = index + 1;
  }
  cursor.sourceIndex = 0;
  if (!cursor.catchupCompletedAt) cursor.catchupCompletedAt = (input.now ?? new Date()).toISOString();
  return { cursor, done: true, checked, inserted, approved, notModified, gaps: cursor.gaps };
}

export { CATCHUP_SINCE };
