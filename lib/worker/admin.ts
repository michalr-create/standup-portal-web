import { createClient, type SupabaseClient } from "@supabase/supabase-js";

export type WorkerClient = SupabaseClient;

const SECRET_ENV = ["YOUTUBE_API_KEY", "SUPABASE_SERVICE_KEY", "SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_URL", "CRON_SECRET"] as const;

/** Portal stores the project URL as NEXT_PUBLIC_SUPABASE_URL. SUPABASE_URL is accepted when set. */
export function workerSupabaseUrl(): string {
  return (process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || "").trim();
}

export function workerServiceKey(): string {
  return (process.env.SUPABASE_SERVICE_KEY || "").trim();
}

export function createWorkerClient(): WorkerClient {
  const url = workerSupabaseUrl();
  const key = workerServiceKey();
  if (!url || !key) {
    throw new Error("Brak adresu Supabase (SUPABASE_URL albo NEXT_PUBLIC_SUPABASE_URL) lub SUPABASE_SERVICE_KEY");
  }
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export function redact(message: string): string {
  let redacted = message;
  for (const name of SECRET_ENV) {
    const secret = process.env[name] || "";
    if (secret && redacted.includes(secret)) redacted = redacted.split(secret).join("[redacted]");
  }
  return redacted;
}

export function throwIfError(error: { message: string; code?: string } | null): void {
  if (!error) return;
  const err = new Error(error.message) as Error & { code?: string };
  err.code = error.code;
  throw err;
}
