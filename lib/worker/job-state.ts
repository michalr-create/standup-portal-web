import { throwIfError, type WorkerClient } from "./admin.ts";

export const STATE_TABLE = "worker_job_state";

export function stateTableMissing(error: unknown): boolean {
  const code = (error as { code?: string } | null)?.code;
  const message = error instanceof Error ? error.message : String(error ?? "");
  return code === "42P01" || code === "PGRST205" || message.includes("42P01") || message.includes("PGRST205");
}

export async function readJobCursor<T extends Record<string, unknown>>(
  client: WorkerClient,
  job: string,
): Promise<{ cursor: T | null; missing: boolean }> {
  const result = await client.from(STATE_TABLE).select("cursor").eq("job", job).maybeSingle();
  if (result.error) {
    if (stateTableMissing(result.error)) return { cursor: null, missing: true };
    throwIfError(result.error);
  }
  const cursor = result.data?.cursor;
  if (!cursor || typeof cursor !== "object" || Array.isArray(cursor)) return { cursor: null, missing: false };
  return { cursor: cursor as T, missing: false };
}

export async function writeJobCursor(
  client: WorkerClient,
  job: string,
  cursor: Record<string, unknown>,
): Promise<{ missing: boolean }> {
  const result = await client.from(STATE_TABLE).upsert(
    { job, cursor, updated_at: new Date().toISOString() },
    { onConflict: "job" },
  );
  if (result.error) {
    if (stateTableMissing(result.error)) return { missing: true };
    throwIfError(result.error);
  }
  return { missing: false };
}
