/** A real event poster: absolute https, not the site card or a blank placeholder. */
const PLACEHOLDER_FILE = /^(?:og-default|og-image|placeholder|no-?image|noimage|spacer|pixel|1x1)(?:[._-]|$)/i;
const BLANK_FILE = /^blank\.(?:gif|png|jpe?g|webp)$/i;

export function isAbsoluteHttpsUrl(raw: string | null | undefined): boolean {
  if (raw == null) return false;
  const text = String(raw).trim();
  if (!text) return false;
  try {
    const url = new URL(text);
    return url.protocol === "https:" && Boolean(url.hostname);
  } catch {
    return false;
  }
}

export function isEventPosterUrl(raw: string | null | undefined): boolean {
  if (!isAbsoluteHttpsUrl(raw)) return false;
  const url = new URL(String(raw).trim());
  if (!url.pathname || url.pathname === "/") return false;
  const path = url.pathname.toLowerCase();
  if (path.includes("/dist/img/") || path.includes("/backgrounds/default")) return false;
  const file = decodeURIComponent(path.split("/").pop() || "");
  if (!file || PLACEHOLDER_FILE.test(file) || BLANK_FILE.test(file)) return false;
  return true;
}

/** Empty, http, and placeholder values stay unset so a later write cannot clear a poster. */
export function posterForStorage(raw: string | null | undefined): string | null {
  if (!isEventPosterUrl(raw)) return null;
  return String(raw).trim();
}

export const POSTER_BACKFILL_PER_CHUNK = 8;
const POSTER_BACKFILL_MAX_TIME = Date.UTC(2100, 0, 1);

export type PosterBackfillTask =
  | { kind: "going"; at: number }
  | { kind: "ebilet"; url: string; at: number }
  | { kind: "kupbilecik"; url: string; externalId: string; at: number };

type Candidate = { provider: string; url: string; externalId: string; at: number };

function candidateFrom(row: Record<string, unknown>, nowMs: number): Candidate | null {
  const provider = String(row.ticket_provider || "");
  if (provider !== "going" && provider !== "ebilet" && provider !== "kupbilecik") return null;
  const status = String(row.status || "");
  if (status !== "on_sale" && status !== "sold_out") return null;
  const starts = new Date(String(row.starts_at ?? "")).getTime();
  if (!Number.isFinite(starts) || starts < nowMs || starts >= POSTER_BACKFILL_MAX_TIME) return null;
  const image = typeof row.image_url === "string" ? row.image_url : null;
  if (isEventPosterUrl(image)) return null;
  const url = String(row.ticket_url || "").trim();
  const externalId = String(row.external_id || "").trim();
  if (!externalId || !isAbsoluteHttpsUrl(url)) return null;
  return { provider, url, externalId, at: starts };
}

/**
 * Soonest future Going / eBilet / Kupbilecik rows that still have no poster.
 * One Algolia page covers every Going hit on that page. One artist page covers every eBilet date.
 * Kupbilecik is one event page. URLs in `alreadyFetched` are skipped until the caller clears them.
 */
export function planPosterBackfill(
  events: Record<string, unknown>[],
  now = new Date(),
  limit = POSTER_BACKFILL_PER_CHUNK,
  alreadyFetched: ReadonlySet<string> = new Set(),
  goingDone = false,
): PosterBackfillTask[] {
  const cap = Number.isFinite(limit) && limit > 0 ? Math.floor(limit) : 0;
  if (cap === 0) return [];
  const candidates = events
    .map((row) => candidateFrom(row, now.getTime()))
    .filter((row): row is Candidate => row != null)
    .sort((a, b) => a.at - b.at || a.externalId.localeCompare(b.externalId));
  const tasks: PosterBackfillTask[] = [];
  let going = false;
  const seenUrls = new Set<string>();
  for (const row of candidates) {
    if (row.provider === "going") {
      if (going || goingDone) continue;
      going = true;
      tasks.push({ kind: "going", at: row.at });
      continue;
    }
    if (seenUrls.has(row.url) || alreadyFetched.has(row.url)) continue;
    seenUrls.add(row.url);
    if (row.provider === "ebilet") tasks.push({ kind: "ebilet", url: row.url, at: row.at });
    else {
      const externalId = row.externalId.split(":")[0] || row.externalId;
      tasks.push({ kind: "kupbilecik", url: row.url, externalId, at: row.at });
    }
  }
  tasks.sort((a, b) => a.at - b.at);
  return tasks.slice(0, cap);
}
