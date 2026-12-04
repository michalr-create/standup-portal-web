/**
 * One cheap snapshot of the public catalog. Content uses approved_at, which
 * is stamped when a row becomes public, plus the newest featured_at among
 * approved, unmerged, featured rows (Polecane). Events and people have no
 * update timestamp, so a new or removed row shows up as count + max id
 * (and, for events, max created_at).
 */
export type CatalogStamp = {
  items: { count: number; approvedAt: string | null };
  events: { count: number; maxId: number | null; createdAt: string | null };
  people: { count: number; maxId: number | null };
  /** Max featured_at over approved rows with merged_into_id null and is_featured true. */
  featuredAt: string | null;
};

export function catalogFingerprint(stamp: CatalogStamp): string {
  return [
    `items:${stamp.items.count}:${stamp.items.approvedAt ?? ""}`,
    `events:${stamp.events.count}:${stamp.events.maxId ?? ""}:${stamp.events.createdAt ?? ""}`,
    `people:${stamp.people.count}:${stamp.people.maxId ?? ""}`,
    `featured:${stamp.featuredAt ?? ""}`,
  ].join("|");
}

/** No stored row: remember the current catalog and do not invalidate. */
export function planCatalogRevalidate(previous: string | null, next: string): "seed" | "skip" | "refresh" {
  if (previous == null) return "seed";
  if (previous === next) return "skip";
  return "refresh";
}
