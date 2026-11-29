import { after } from "next/server";
import { NextRequest } from "next/server";

/** Start the next chunk in its own function invocation. The secret stays in the Authorization header. */
export function continueCron(req: NextRequest, chain: string): void {
  const secret = process.env.CRON_SECRET ?? "";
  if (!secret) return;
  const url = req.nextUrl.clone();
  after(() =>
    fetch(url, {
      headers: { authorization: `Bearer ${secret}`, "x-cron-chain": chain },
      cache: "no-store",
    }),
  );
}
