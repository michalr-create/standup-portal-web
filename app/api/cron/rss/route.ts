import { NextRequest, NextResponse } from "next/server";
import { authorizeCron } from "@/lib/worker/cron-auth";
import { continueCron } from "@/lib/worker/continue";
import { createWorkerClient, redact } from "@/lib/worker/admin";
import { readJobCursor, writeJobCursor } from "@/lib/worker/job-state";
import { invalidatePublicCatalog } from "@/lib/invalidate-catalog";
import { CATCHUP_SINCE, emptyRssCursor, runRssChunk, type RssCursor } from "@/lib/worker/rss-run";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** Vercel Cron calls GET. A manual catch-up can POST the same secret. */
export async function GET(req: NextRequest) {
  if (!authorizeCron(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  try {
    const client = createWorkerClient();
    const stored = await readJobCursor<RssCursor & { lockedUntil?: string }>(client, "rss");
    const chain = req.headers.get("x-cron-chain") ?? "";
    const lockedUntil = stored.cursor?.lockedUntil ? Date.parse(stored.cursor.lockedUntil) : 0;
    if (stored.cursor && lockedUntil > Date.now() && chain !== "rss") {
      return NextResponse.json({ ok: true, skipped: "in_progress" });
    }
    const cursor = stored.cursor ?? emptyRssCursor();
    const result = await runRssChunk({
      client,
      cursor: { sourceIndex: cursor.sourceIndex ?? 0, etags: cursor.etags ?? {}, catchupCompletedAt: cursor.catchupCompletedAt ?? null, gaps: cursor.gaps ?? [] },
      budgetMs: 240_000,
    });
    const next = {
      ...result.cursor,
      lockedUntil: result.done ? new Date(0).toISOString() : new Date(Date.now() + 4 * 60_000).toISOString(),
    };
    const write = await writeJobCursor(client, "rss", next);
    if (result.approved > 0) invalidatePublicCatalog();
    if (!result.done) continueCron(req, "rss");
    return NextResponse.json({
      ok: true,
      done: result.done,
      checked: result.checked,
      inserted: result.inserted,
      approved: result.approved,
      notModified: result.notModified,
      catchupSince: CATCHUP_SINCE,
      catchupCompletedAt: result.cursor.catchupCompletedAt,
      gaps: result.gaps,
      stateMissing: stored.missing || write.missing,
    });
  } catch (error) {
    console.error("rss cron", redact(error instanceof Error ? error.message : "rss_failed"));
    return NextResponse.json({ error: "rss_failed" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  return GET(req);
}
