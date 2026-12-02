import { revalidatePath } from "next/cache";
import { NextRequest, NextResponse } from "next/server";
import {
  loadIndexNowRows,
  loadIndexNowState,
  loadRecentSubmissions,
  pruneIndexNowSubmissions,
  recordIndexNowSubmissions,
  runIndexNow,
  saveIndexNowRetryAfter,
  saveIndexNowState,
} from "@/lib/indexnow";
import { createWorkerClient } from "@/lib/worker/admin";
import { authorizeCron } from "@/lib/worker/cron-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** Vercel Cron calls GET. `?dry=1` forces a dry run even when sending is enabled. */
export async function GET(req: NextRequest) {
  if (!authorizeCron(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  try {
    const client = createWorkerClient();
    const now = new Date();
    await pruneIndexNowSubmissions(client, now);
    const [rows, state, recent] = await Promise.all([
      loadIndexNowRows(client),
      loadIndexNowState(client),
      loadRecentSubmissions(client, now),
    ]);
    const result = await runIndexNow({
      previous: state.snapshot,
      rows,
      recent,
      now,
      env: {
        VERCEL_ENV: process.env.VERCEL_ENV,
        INDEXNOW_ENABLED: process.env.INDEXNOW_ENABLED,
        INDEXNOW_KEY: process.env.INDEXNOW_KEY,
      },
      forceDry: req.nextUrl.searchParams.get("dry") === "1",
      retryAfterUntil: state.retryAfterUntil,
      revalidate: (path) => {
        revalidatePath(path);
      },
      warm: true,
    });
    if (result.submittedUrls.length > 0) {
      await recordIndexNowSubmissions(client, result.submittedUrls, now);
    }
    if (result.persistSnapshot) {
      await saveIndexNowState(client, result.nextSnapshot, result.retryAfterUntil);
    } else if (result.retryAfterUntil) {
      await saveIndexNowRetryAfter(client, result.retryAfterUntil);
    }
    return NextResponse.json(result.summary);
  } catch {
    console.error("indexnow");
    return NextResponse.json({ error: "indexnow_failed" }, { status: 500 });
  }
}
