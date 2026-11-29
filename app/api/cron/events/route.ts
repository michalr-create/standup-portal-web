import { NextRequest, NextResponse } from "next/server";
import { authorizeCron } from "@/lib/worker/cron-auth";
import { continueCron } from "@/lib/worker/continue";
import { createWorkerClient, redact } from "@/lib/worker/admin";
import { readJobCursor, writeJobCursor } from "@/lib/worker/job-state";
import { invalidatePublicCatalog } from "@/lib/invalidate-catalog";
import { EVENTS_CATCHUP_SINCE, EVENTS_CHUNK_BUDGET_MS, runEventsChunk, type EventsCursor } from "@/lib/worker/events/events-run";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 800;

/** Vercel Cron calls GET. Open mics run before tour pages, same as the GitHub workflow. */
export async function GET(req: NextRequest) {
  if (!authorizeCron(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  try {
    const client = createWorkerClient();
    const stored = await readJobCursor<EventsCursor>(client, "events");
    const chain = req.headers.get("x-cron-chain") ?? "";
    const current = stored.cursor;
    const lockedUntil = current?.lockedUntil ? Date.parse(current.lockedUntil) : 0;
    const inProgress = current && current.phase !== "done" && lockedUntil > Date.now();
    if (inProgress && chain !== current.runStartedAt) {
      return NextResponse.json({ ok: true, skipped: "in_progress", phase: current.phase });
    }
    const continued = Boolean(inProgress || (current && current.phase !== "done"));
    const writesBefore = continued ? current?.counters.catalog_writes ?? 0 : 0;
    const result = await runEventsChunk({ client, cursor: continued ? current : null, budgetMs: EVENTS_CHUNK_BUDGET_MS });
    const write = await writeJobCursor(client, "events", result.cursor as unknown as Record<string, unknown>);
    if ((result.cursor.counters.catalog_writes ?? 0) > writesBefore) invalidatePublicCatalog();
    if (!result.done) continueCron(req, result.cursor.runStartedAt);
    const status = result.done && result.exitCode !== 0 ? 500 : 200;
    return NextResponse.json(
      {
        ok: result.exitCode === 0,
        done: result.done,
        phase: result.cursor.phase,
        exitCode: result.exitCode,
        catchupSince: EVENTS_CATCHUP_SINCE,
        gap: result.cursor.gapNote,
        openMicEventIds: result.cursor.openMicEventIds,
        urls: Object.keys(result.cursor.urls).length,
        openMics: result.cursor.omEvents.length,
        counters: result.cursor.counters,
        stateMissing: stored.missing || write.missing,
      },
      { status },
    );
  } catch (error) {
    console.error("events cron", redact(error instanceof Error ? error.message : "events_failed"));
    return NextResponse.json({ error: "events_failed" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  return GET(req);
}
