export const YOUTUBE_VIDEOS_URL = "https://www.googleapis.com/youtube/v3/videos";
export const YOUTUBE_VIDEOS_BATCH = 50;
export const YOUTUBE_VIDEOS_TIMEOUT_MS = 15_000;
export const PG_INT_MAX = 2_147_483_647;
export const PG_BIGINT_MAX = 9_223_372_036_854_775_807;

const VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;
const ISO_DURATION_RE = /^P(?:(?<days>\d+)D)?T(?:(?<hours>\d+)H)?(?:(?<minutes>\d+)M)?(?:(?<seconds>\d+)S)?$/;

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export type YoutubeInsertFields = {
  duration_seconds?: number;
  view_count?: number;
};

let keyWarningPrinted = false;

export function resetYoutubeKeyWarning(): void {
  keyWarningPrinted = false;
}

export function youtubeApiKey(): string {
  return (process.env.YOUTUBE_API_KEY || "").trim();
}

export function parseIso8601Duration(value: unknown): number | null {
  if (typeof value !== "string") return null;
  const match = ISO_DURATION_RE.exec(value.trim());
  if (!match?.groups) return null;
  const parts = match.groups;
  if (!parts.days && !parts.hours && !parts.minutes && !parts.seconds) return null;
  const total =
    Number(parts.days || 0) * 86400 +
    Number(parts.hours || 0) * 3600 +
    Number(parts.minutes || 0) * 60 +
    Number(parts.seconds || 0);
  if (total > PG_INT_MAX) return null;
  return total;
}

const BIGINT_MAX = BigInt(PG_BIGINT_MAX);

export function parseViewCount(value: unknown): number | null {
  if (typeof value === "boolean") return null;
  if (typeof value === "number") {
    if (!Number.isSafeInteger(value) || value < 0) return null;
    return value;
  }
  if (typeof value !== "string" || !/^\d+$/.test(value.trim())) return null;
  const big = BigInt(value.trim());
  if (big > BIGINT_MAX) return null;
  const number = Number(big);
  if (!Number.isSafeInteger(number)) return null;
  return number;
}

export function isYoutubeVideoId(value: unknown): value is string {
  return typeof value === "string" && VIDEO_ID_RE.test(value);
}

export function uniqueVideoIds(videoIds: Iterable<unknown>): string[] {
  const unique: string[] = [];
  const seen = new Set<string>();
  for (const videoId of videoIds) {
    if (!isYoutubeVideoId(videoId) || seen.has(videoId)) continue;
    seen.add(videoId);
    unique.push(videoId);
  }
  return unique;
}

export function videosListUrl(videoIds: string[], part: string, key: string): string {
  const params = new URLSearchParams();
  params.set("part", part);
  params.set("id", videoIds.join(","));
  params.set("key", key);
  return `${YOUTUBE_VIDEOS_URL}?${params.toString()}`;
}

function fieldsFromVideo(video: unknown): { id: string | null; record: YoutubeInsertFields } {
  if (!video || typeof video !== "object") return { id: null, record: {} };
  const row = video as { id?: unknown; contentDetails?: unknown; statistics?: unknown };
  if (typeof row.id !== "string" || !row.id) return { id: null, record: {} };
  const record: YoutubeInsertFields = {};
  if (row.contentDetails && typeof row.contentDetails === "object") {
    const seconds = parseIso8601Duration((row.contentDetails as { duration?: unknown }).duration);
    if (seconds !== null) record.duration_seconds = seconds;
  }
  if (row.statistics && typeof row.statistics === "object") {
    const views = parseViewCount((row.statistics as { viewCount?: unknown }).viewCount);
    if (views !== null) record.view_count = views;
  }
  return { id: row.id, record };
}

export async function requestYoutubeVideos(
  videoIds: string[],
  part: string,
  fetchImpl: FetchLike = fetch,
): Promise<{ items: unknown[] | null; error: string | null }> {
  const url = videosListUrl(videoIds, part, youtubeApiKey());
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), YOUTUBE_VIDEOS_TIMEOUT_MS);
  try {
    const response = await fetchImpl(url, { headers: { Accept: "application/json" }, signal: controller.signal });
    if (!response.ok) return { items: null, error: `HTTP ${response.status}` };
    const payload = (await response.json()) as { items?: unknown };
    if (!Array.isArray(payload?.items)) return { items: null, error: "blad odpowiedzi" };
    return { items: payload.items, error: null };
  } catch {
    return { items: null, error: "blad odpowiedzi" };
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchYoutubeInsertFields(
  videoIds: Iterable<unknown>,
  fetchImpl: FetchLike = fetch,
  log: (line: string) => void = console.log,
): Promise<Record<string, YoutubeInsertFields>> {
  const uniqueIds = uniqueVideoIds(videoIds);
  if (uniqueIds.length === 0) return {};
  if (!youtubeApiKey()) {
    if (!keyWarningPrinted) {
      log("Brak YOUTUBE_API_KEY - wpisy YouTube bez duration_seconds i view_count");
      keyWarningPrinted = true;
    }
    return {};
  }
  const fields: Record<string, YoutubeInsertFields> = {};
  for (let offset = 0; offset < uniqueIds.length; offset += YOUTUBE_VIDEOS_BATCH) {
    const batch = uniqueIds.slice(offset, offset + YOUTUBE_VIDEOS_BATCH);
    const { items, error } = await requestYoutubeVideos(batch, "contentDetails,statistics", fetchImpl);
    if (error || !items) {
      log(`   Nie udalo sie pobrac videos.list (${error ?? "blad odpowiedzi"})`);
      continue;
    }
    for (const video of items) {
      const { id, record } = fieldsFromVideo(video);
      if (id && (record.duration_seconds !== undefined || record.view_count !== undefined)) fields[id] = record;
    }
  }
  return fields;
}

export async function fetchYoutubeViewCountBatch(
  videoIds: Iterable<unknown>,
  fetchImpl: FetchLike = fetch,
): Promise<{ counts: Record<string, number>; error: string | null }> {
  const uniqueIds = uniqueVideoIds(videoIds);
  if (uniqueIds.length === 0) return { counts: {}, error: null };
  if (!youtubeApiKey()) return { counts: {}, error: "brak klucza" };
  const { items, error } = await requestYoutubeVideos(uniqueIds.slice(0, YOUTUBE_VIDEOS_BATCH), "statistics", fetchImpl);
  if (error || !items) return { counts: {}, error: error ?? "blad odpowiedzi" };
  const counts: Record<string, number> = {};
  for (const video of items) {
    const { id, record } = fieldsFromVideo(video);
    if (id && record.view_count !== undefined) counts[id] = record.view_count;
  }
  return { counts, error: null };
}
