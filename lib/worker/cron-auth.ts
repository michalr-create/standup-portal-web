import { NextRequest } from "next/server";
import { secretsMatch } from "@/lib/revalidate-secret";

/** Same check as /api/cron/youtube-avatars: Bearer or x-cron-secret, timing-safe. */
export function authorizeCron(req: NextRequest): boolean {
  const expected = process.env.CRON_SECRET ?? "";
  const header = req.headers.get("authorization") ?? "";
  const bearer = header.slice(0, 7).toLowerCase() === "bearer " ? header.slice(7).trim() : "";
  const alternate = req.headers.get("x-cron-secret") ?? "";
  if (!expected) return false;
  return secretsMatch(bearer, expected) || secretsMatch(alternate, expected);
}
