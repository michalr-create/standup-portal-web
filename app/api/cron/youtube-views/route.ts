import { NextRequest, NextResponse } from "next/server";
import { authorizeCron } from "@/lib/worker/cron-auth";
import { continueCron } from "@/lib/worker/continue";
import { createWorkerClient, redact } from "@/lib/worker/admin";
import { readJobCursor, writeJobCursor } from "@/lib/worker/job-state";
import { refreshYoutubeViews } from "@/lib/worker/youtube-views";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 800;

type ViewsCursor = { afterId: number; capturedOn: string; lockedUntil?: string };

/** Vercel Cron calls GET. Approved YouTube videos only; Shorts stay untouched. */
export async function GET(req: NextRequest) {
  if (!authorizeCron(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  try {
    const client = createWorkerClient();
    const today = new Date().toISOString().slice(0, 10);
    const stored = await readJobCursor<ViewsCursor>(client, "youtube-views");
    const chain = req.headers.get("x-cron-chain") ?? "";
    const lockedUntil = stored.cursor?.lockedUntil ? Date.parse(stored.cursor.lockedUntil) : 0;
    if (stored.cursor && stored.cursor.capturedOn === today && lockedUntil > Date.now() && chain !== today) {
      return NextResponse.json({ ok: true, skipped: "in_progress" });
    }
    const afterId = stored.cursor?.capturedOn === today ? stored.cursor.afterId : 0;
    const result = await refreshYoutubeViews({ client, afterId, budgetMs: 600_000 });
    const write = await writeJobCursor(client, "youtube-views", {
      afterId: result.done ? 0 : result.afterId,
      capturedOn: result.capturedOn,
      lockedUntil: result.done ? new Date(0).toISOString() : new Date(Date.now() + 12 * 60_000).toISOString(),
    });
    if (!result.done) continueCron(req, today);
    const status = result.done && result.exitCode !== 0 ? 500 : 200;
    return NextResponse.json(
      {
        ok: result.exitCode === 0,
        done: result.done,
        updated: result.updated,
        missing: result.missing,
        apiFailures: result.apiFailures,
        writeErrors: result.writeErrors,
        snapshots: result.snapshots,
        snapshotErrors: result.snapshotErrors,
        skippedShorts: result.skippedShorts,
        capturedOn: result.capturedOn,
        stateMissing: stored.missing || write.missing,
      },
      { status },
    );
  } catch (error) {
    console.error("youtube views", redact(error instanceof Error ? error.message : "views_failed"));
    return NextResponse.json({ error: "views_failed" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  return GET(req);
}
