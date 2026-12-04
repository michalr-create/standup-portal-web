import { NextRequest, NextResponse } from "next/server";
import {
  catalogFingerprint,
  planCatalogRevalidate,
  type CatalogStamp,
} from "@/lib/catalog-freshness";
import { LISTED_EVENT_STATUSES } from "@/lib/events";
import { invalidatePublicCatalog } from "@/lib/invalidate-catalog";
import { secretsMatch } from "@/lib/revalidate-secret";
import { getAdminSupabase } from "@/lib/supabase-admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const CURSOR_ID = "catalog";

function authorized(req: NextRequest): boolean {
  const expected = process.env.CRON_SECRET ?? "";
  const header = req.headers.get("authorization") ?? "";
  const bearer = header.slice(0, 7).toLowerCase() === "bearer " ? header.slice(7).trim() : "";
  const alternate = req.headers.get("x-cron-secret") ?? "";
  if (!expected) return false;
  return secretsMatch(bearer, expected) || secretsMatch(alternate, expected);
}

type CountResult = { count: number | null; error: { message?: string } | null };
type RowsResult<T> = { data: T[] | null; error: { message?: string } | null };

function requiredCount(result: CountResult): number {
  if (result.error || result.count == null) throw new Error("stamp");
  return result.count;
}

function first<T>(result: RowsResult<T>): T | null {
  if (result.error) throw new Error("stamp");
  return result.data?.[0] ?? null;
}

async function readStamp(): Promise<CatalogStamp> {
  const sb = getAdminSupabase();
  const listed = [...LISTED_EVENT_STATUSES];
  const [itemsCount, itemsMax, eventsCount, eventsId, eventsCreated, peopleCount, peopleId, featuredMax] = await Promise.all([
    sb.from("content_items").select("id", { count: "exact", head: true }).eq("status", "approved").is("merged_into_id", null),
    sb
      .from("content_items")
      .select("approved_at")
      .eq("status", "approved")
      .is("merged_into_id", null)
      .order("approved_at", { ascending: false, nullsFirst: false })
      .limit(1),
    sb.from("events").select("id", { count: "exact", head: true }).in("status", listed),
    sb.from("events").select("id").in("status", listed).order("id", { ascending: false }).limit(1),
    sb.from("events").select("created_at").in("status", listed).order("created_at", { ascending: false }).limit(1),
    sb.from("people").select("id", { count: "exact", head: true }).eq("is_active", true),
    sb.from("people").select("id").eq("is_active", true).order("id", { ascending: false }).limit(1),
    sb
      .from("content_items")
      .select("featured_at")
      .eq("status", "approved")
      .is("merged_into_id", null)
      .eq("is_featured", true)
      .order("featured_at", { ascending: false, nullsFirst: false })
      .limit(1),
  ]);

  const itemRow = first(itemsMax as RowsResult<{ approved_at: string | null }>);
  const eventId = first(eventsId as RowsResult<{ id: number }>);
  const eventCreated = first(eventsCreated as RowsResult<{ created_at: string | null }>);
  const personId = first(peopleId as RowsResult<{ id: number }>);
  const featuredRow = first(featuredMax as RowsResult<{ featured_at: string | null }>);

  return {
    items: {
      count: requiredCount(itemsCount as CountResult),
      approvedAt: itemRow?.approved_at ?? null,
    },
    events: {
      count: requiredCount(eventsCount as CountResult),
      maxId: eventId?.id ?? null,
      createdAt: eventCreated?.created_at ?? null,
    },
    people: {
      count: requiredCount(peopleCount as CountResult),
      maxId: personId?.id ?? null,
    },
    featuredAt: featuredRow?.featured_at ?? null,
  };
}

async function readFingerprint(): Promise<string | null> {
  const sb = getAdminSupabase();
  const { data, error } = await sb
    .from("catalog_revalidate_state")
    .select("fingerprint")
    .eq("id", CURSOR_ID)
    .maybeSingle();
  if (error) throw new Error("cursor");
  const value = data?.fingerprint;
  return typeof value === "string" && value.length > 0 ? value : null;
}

async function writeFingerprint(fingerprint: string): Promise<void> {
  const sb = getAdminSupabase();
  const { error } = await sb.from("catalog_revalidate_state").upsert({
    id: CURSOR_ID,
    fingerprint,
    checked_at: new Date().toISOString(),
  });
  if (error) throw new Error("cursor");
}

/** Vercel Cron calls GET. Nothing is invalidated when the catalog stamp is unchanged. */
export async function GET(req: NextRequest) {
  if (!authorized(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  try {
    const [stamp, previous] = await Promise.all([readStamp(), readFingerprint()]);
    const next = catalogFingerprint(stamp);
    const plan = planCatalogRevalidate(previous, next);
    if (plan === "skip") return NextResponse.json({ ok: true, changed: false });
    if (plan === "refresh") invalidatePublicCatalog();
    await writeFingerprint(next);
    return NextResponse.json({ ok: true, changed: plan === "refresh", seeded: plan === "seed" });
  } catch {
    console.error("catalog revalidate");
    return NextResponse.json({ error: "refresh_failed" }, { status: 500 });
  }
}
