import { providerBase } from "./external-ids.ts";
import { MATCH_WINDOW_MS } from "./plan.ts";
import { norm } from "./text-norm.ts";

export type DuplicateMerge = {
  provider: string;
  keepId: number;
  dropIds: number[];
  personIds: number[];
  externalId: string;
  ticketUrl: string;
};

export type LinkChange = { linkId: number; eventId: number; externalId: string; isPrimary: boolean };
export type LinkInsert = { eventId: number; ticketUrl: string; ticketProvider: string; externalId: string; isPrimary: boolean };
export type LinkRepair = { deleteIds: number[]; changes: LinkChange[]; inserts: LinkInsert[] };

function parseStart(value: unknown): Date | null {
  if (value instanceof Date) return value;
  const text = String(value || "").trim();
  if (!text) return null;
  const parsed = new Date(text.replace("Z", "+00:00"));
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function sameOccurrence(group: Record<string, unknown>[]): boolean {
  const urls = new Set(group.map((row) => String(row.ticket_url || "").trim()));
  if (urls.size !== 1 || ![...urls][0]) return false;
  const cities = new Set(group.map((row) => norm(String(row.city || ""))));
  if (cities.size !== 1) return false;
  const starts = group.map((row) => parseStart(row.starts_at));
  if (starts.some((item) => !item)) return false;
  const earliest = Math.min(...starts.map((item) => item!.getTime()));
  return starts.every((item) => Math.abs(item!.getTime() - earliest) <= MATCH_WINDOW_MS);
}

function targetTaken(rows: Record<string, unknown>[], provider: string, externalId: string, groupIds: Set<number>): boolean {
  return rows.some(
    (row) =>
      row.ticket_provider === provider &&
      String(row.external_id || "") === externalId &&
      !groupIds.has(Number(row.id)),
  );
}

function mergeGroup(group: Record<string, unknown>[], memberships: Record<number, number[]>): DuplicateMerge | null {
  const provider = String(group[0]?.ticket_provider);
  const bases = new Set(group.map((row) => providerBase(provider, String(row.external_id || ""))));
  const lowest = [...group].sort((a, b) => Number(a.id) - Number(b.id))[0]!;
  let externalId = providerBase(provider, String(lowest.external_id || ""));
  if (bases.size === 1) externalId = [...bases][0]!;
  const bare = group.filter((row) => String(row.external_id || "") === externalId);
  const keep = [...(bare.length ? bare : group)].sort((a, b) => Number(a.id) - Number(b.id))[0]!;
  const keepId = Number(keep.id);
  const people: number[] = [];
  const ordered = [...group].sort((a, b) => Number(Number(a.id) !== keepId) - Number(Number(b.id) !== keepId) || Number(a.id) - Number(b.id));
  for (const row of ordered) {
    const candidates = [Number(row.person_id), ...(memberships[Number(row.id)] ?? [])];
    for (const personId of candidates) if (!people.includes(personId)) people.push(personId);
  }
  const dropIds = group.map((row) => Number(row.id)).filter((id) => id !== keepId);
  if (!dropIds.length) return null;
  return { provider, keepId, dropIds, personIds: people, externalId, ticketUrl: String(keep.ticket_url || "").trim() };
}

export function planDuplicateMerges(
  rows: Record<string, unknown>[],
  memberships: Record<number, number[]> = {},
): DuplicateMerge[] {
  const merges: DuplicateMerge[] = [];
  const used = new Set<number>();
  const byBase = new Map<string, Record<string, unknown>[]>();
  for (const row of rows) {
    if (row.id == null || !row.ticket_provider || !row.external_id) continue;
    const provider = String(row.ticket_provider);
    const base = providerBase(provider, String(row.external_id));
    const key = `${provider}\0${base}`;
    const bucket = byBase.get(key) ?? [];
    bucket.push(row);
    byBase.set(key, bucket);
  }
  for (const group of byBase.values()) {
    if (group.length < 2 || !sameOccurrence(group)) continue;
    const provider = String(group[0]?.ticket_provider);
    const base = providerBase(provider, String(group[0]?.external_id));
    const groupIds = new Set(group.map((row) => Number(row.id)));
    if (targetTaken(rows, provider, base, groupIds)) continue;
    const merge = mergeGroup(group, memberships);
    if (!merge) continue;
    merges.push(merge);
    for (const id of groupIds) used.add(id);
  }
  const byUrl = new Map<string, Record<string, unknown>[]>();
  for (const row of rows) {
    if (row.id == null || used.has(Number(row.id))) continue;
    const url = String(row.ticket_url || "").trim();
    if (!url || !row.ticket_provider) continue;
    const start = parseStart(row.starts_at);
    if (!start) continue;
    const minute = start.toISOString().slice(0, 16);
    const key = `${row.ticket_provider}\0${url}\0${norm(String(row.city || ""))}|${minute}`;
    const bucket = byUrl.get(key) ?? [];
    bucket.push(row);
    byUrl.set(key, bucket);
  }
  for (const group of byUrl.values()) {
    if (group.length < 2 || !sameOccurrence(group)) continue;
    const merge = mergeGroup(group, memberships);
    if (!merge) continue;
    const groupIds = new Set([merge.keepId, ...merge.dropIds]);
    if (targetTaken(rows, merge.provider, merge.externalId, groupIds)) continue;
    merges.push(merge);
    for (const id of groupIds) used.add(id);
  }
  return merges;
}

export function planLinkRepairs(links: Record<string, unknown>[], merge: DuplicateMerge): LinkRepair {
  const involved = new Set([merge.keepId, ...merge.dropIds]);
  const grouped = new Map<string, Record<string, unknown>[]>();
  for (const link of links) {
    if (link.event_id == null || !involved.has(Number(link.event_id))) continue;
    if (link.id == null || !link.ticket_provider || !link.external_id) continue;
    const provider = String(link.ticket_provider);
    const base = providerBase(provider, String(link.external_id));
    const key = `${provider}\0${base}`;
    const bucket = grouped.get(key) ?? [];
    bucket.push(link);
    grouped.set(key, bucket);
  }
  const deleteIds: number[] = [];
  const changes: LinkChange[] = [];
  const covered = new Set<string>();
  for (const [key, group] of grouped) {
    const [provider, base] = key.split("\0");
    const bare = group.filter((link) => String(link.external_id) === base);
    const survivor = [...(bare.length ? bare : group)].sort((a, b) => Number(a.id) - Number(b.id))[0]!;
    for (const link of group) if (Number(link.id) !== Number(survivor.id)) deleteIds.push(Number(link.id));
    const isPrimary = provider === merge.provider && base === merge.externalId;
    covered.add(key);
    if (Number(survivor.event_id) !== merge.keepId || String(survivor.external_id) !== base || Boolean(survivor.is_primary) !== isPrimary) {
      changes.push({ linkId: Number(survivor.id), eventId: merge.keepId, externalId: base ?? "", isPrimary });
    }
  }
  const inserts: LinkInsert[] = [];
  if (!covered.has(`${merge.provider}\0${merge.externalId}`) && merge.ticketUrl) {
    inserts.push({
      eventId: merge.keepId,
      ticketUrl: merge.ticketUrl,
      ticketProvider: merge.provider,
      externalId: merge.externalId,
      isPrimary: true,
    });
  }
  return { deleteIds, changes, inserts };
}
