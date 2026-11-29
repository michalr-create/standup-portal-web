import { throwIfError, type WorkerClient } from "./admin.ts";
import {
  fetchYoutubeViewCountBatch,
  isYoutubeVideoId,
  YOUTUBE_VIDEOS_BATCH,
  type FetchLike,
} from "./youtube-fields.ts";

export const SHOWN_STATUS = "approved";
export const SNAPSHOT_TABLE = "content_view_snapshots";
export const SNAPSHOT_CHUNK = 200;
const PAGE = 1000;
const MISSING_SNAPSHOT_CODES = ["42P01", "PGRST205"];

export type ViewRow = {
  id: number;
  external_id?: string | null;
  url?: string | null;
  content_type?: string | null;
  category_id?: number | null;
  source_id?: number | null;
  status?: string | null;
  merged_into_id?: number | null;
};

export function isShortRow(row: ViewRow, shortsCategoryId: number | null): boolean {
  if (row.content_type === "short") return true;
  const url = row.url || "";
  if (typeof url === "string" && url.toLowerCase().includes("/shorts/")) return true;
  if (shortsCategoryId != null && row.category_id === shortsCategoryId) return true;
  return false;
}

export function selectRefreshTargets(
  rows: ViewRow[],
  youtubeSourceIds: Iterable<number>,
  shortsCategoryId: number | null,
): { selected: ViewRow[]; skippedShorts: number; skippedOther: number } {
  const sourceIds = new Set(youtubeSourceIds);
  const selected: ViewRow[] = [];
  let skippedShorts = 0;
  let skippedOther = 0;
  for (const row of rows) {
    if (isShortRow(row, shortsCategoryId)) {
      skippedShorts += 1;
      continue;
    }
    if (row.content_type !== "video" || row.status !== SHOWN_STATUS || row.merged_into_id != null) {
      skippedOther += 1;
      continue;
    }
    if (row.source_id == null || !sourceIds.has(row.source_id) || !isYoutubeVideoId(row.external_id) || row.id == null) {
      skippedOther += 1;
      continue;
    }
    selected.push(row);
  }
  return { selected, skippedShorts, skippedOther };
}

export function groupTargets(targets: ViewRow[]): { order: string[]; grouped: Map<string, number[]> } {
  const grouped = new Map<string, number[]>();
  const order: string[] = [];
  for (const row of targets) {
    const videoId = row.external_id!;
    if (!grouped.has(videoId)) {
      grouped.set(videoId, []);
      order.push(videoId);
    }
    grouped.get(videoId)!.push(row.id);
  }
  return { order, grouped };
}

export function snapshotRows(pairs: [number, number][], capturedOn: string): { content_item_id: number; captured_on: string; view_count: number }[] {
  const unique = new Map<number, number>();
  for (const [contentItemId, viewCount] of pairs) {
    if (contentItemId == null || viewCount == null) continue;
    unique.set(contentItemId, viewCount);
  }
  return [...unique.entries()].map(([content_item_id, view_count]) => ({ content_item_id, captured_on: capturedOn, view_count }));
}

export function snapshotTableMissing(error: unknown): boolean {
  const code = (error as { code?: string } | null)?.code;
  if (code && MISSING_SNAPSHOT_CODES.includes(code)) return true;
  const message = error instanceof Error ? error.message : String(error ?? "");
  return MISSING_SNAPSHOT_CODES.some((token) => message.includes(token));
}

async function paged(client: WorkerClient, build: (from: number, to: number) => PromiseLike<{ data: unknown[] | null; error: { message: string; code?: string } | null }>): Promise<Record<string, unknown>[]> {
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

export async function refreshYoutubeViews(input: {
  client: WorkerClient;
  fetchImpl?: FetchLike;
  budgetMs?: number;
  afterId?: number;
  now?: Date;
  log?: (line: string) => void;
}): Promise<{
  done: boolean;
  afterId: number;
  updated: number;
  missing: number;
  apiFailures: number;
  writeErrors: number;
  snapshots: number;
  snapshotErrors: number;
  skippedShorts: number;
  exitCode: number;
  capturedOn: string;
}> {
  const log = input.log ?? console.log;
  const fetchImpl = input.fetchImpl ?? fetch;
  const now = input.now ?? new Date();
  const capturedOn = now.toISOString().slice(0, 10);
  const deadline = Date.now() + (input.budgetMs ?? 540_000);
  const shorts = await input.client.from("categories").select("id").eq("slug", "shorts").maybeSingle();
  throwIfError(shorts.error);
  const shortsCategoryId = typeof shorts.data?.id === "number" ? shorts.data.id : null;
  const sourceRows = await paged(input.client, (from, to) =>
    input.client.from("sources").select("id").eq("type", "youtube").order("id").range(from, to),
  );
  const sourceIds = sourceRows.map((row) => Number(row.id)).filter((id) => Number.isFinite(id));
  let afterId = input.afterId ?? 0;
  const totals = { updated: 0, missing: 0, apiFailures: 0, writeErrors: 0, snapshots: 0, snapshotErrors: 0, skippedShorts: 0 };
  let historyUnavailable = false;
  let exitCode = 0;
  if (!process.env.YOUTUBE_API_KEY?.trim()) {
    log("Brak YOUTUBE_API_KEY - nie odswiezam view_count");
    return { done: true, afterId, ...totals, exitCode: 1, capturedOn };
  }

  while (Date.now() < deadline) {
    const page = await input.client
      .from("content_items")
      .select("id, external_id, url, content_type, category_id, source_id, status, merged_into_id")
      .eq("content_type", "video")
      .eq("status", SHOWN_STATUS)
      .is("merged_into_id", null)
      .gt("id", afterId)
      .order("id")
      .limit(PAGE);
    throwIfError(page.error);
    const rows = (page.data ?? []) as ViewRow[];
    if (!rows.length) return { done: true, afterId, ...totals, exitCode, capturedOn };
    const pageStart = afterId;
    const { selected, skippedShorts } = selectRefreshTargets(rows, sourceIds, shortsCategoryId);
    totals.skippedShorts += skippedShorts;
    const { order, grouped } = groupTargets(selected);
    for (let offset = 0; offset < order.length; offset += YOUTUBE_VIDEOS_BATCH) {
      if (Date.now() >= deadline) return { done: false, afterId: pageStart, ...totals, exitCode, capturedOn };
      const batch = order.slice(offset, offset + YOUTUBE_VIDEOS_BATCH);
      const { counts, error } = await fetchYoutubeViewCountBatch(batch, fetchImpl);
      const rowCount = batch.reduce((sum, videoId) => sum + (grouped.get(videoId)?.length ?? 0), 0);
      if (error) {
        totals.apiFailures += rowCount;
        continue;
      }
      const updatedAt = new Date().toISOString();
      const fetched: [number, number][] = [];
      for (const videoId of batch) {
        const rowIds = grouped.get(videoId) ?? [];
        const views = counts[videoId];
        if (views == null) {
          totals.missing += rowIds.length;
          continue;
        }
        const write = await input.client.from("content_items").update({ view_count: views, views_updated_at: updatedAt }).in("id", rowIds);
        if (write.error) totals.writeErrors += rowIds.length;
        else {
          totals.updated += rowIds.length;
          for (const rowId of rowIds) fetched.push([rowId, views]);
        }
      }
      if (!historyUnavailable && fetched.length) {
        const payload = snapshotRows(fetched, capturedOn);
        for (let index = 0; index < payload.length; index += SNAPSHOT_CHUNK) {
          const chunk = payload.slice(index, index + SNAPSHOT_CHUNK);
          const snap = await input.client.from(SNAPSHOT_TABLE).upsert(chunk, {
            onConflict: "content_item_id,captured_on",
            ignoreDuplicates: false,
            defaultToNull: false,
          });
          if (snap.error) {
            if (snapshotTableMissing(snap.error)) {
              historyUnavailable = true;
              log("Ostrzezenie: brak tabeli content_view_snapshots. Historia pominieta, odswiezanie view_count idzie dalej.");
              break;
            }
            totals.snapshotErrors += chunk.length;
          } else totals.snapshots += chunk.length;
        }
      }
    }
    afterId = rows[rows.length - 1]!.id;
    if (rows.length < PAGE) return { done: true, afterId, ...totals, exitCode, capturedOn };
  }
  if (totals.updated === 0 && totals.missing === 0 && (totals.apiFailures || totals.writeErrors)) exitCode = 1;
  return { done: false, afterId, ...totals, exitCode, capturedOn };
}
