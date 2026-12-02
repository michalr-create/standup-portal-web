import { NextResponse } from "next/server";
import { indexNowKeyFileResponse } from "@/lib/indexnow";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ file: string }> };

/** `/{INDEXNOW_KEY}.txt` is rewritten here. Any other name is a 404. */
export async function GET(_request: Request, { params }: Params) {
  const { file } = await params;
  const decided = indexNowKeyFileResponse(file, process.env.INDEXNOW_KEY);
  return new NextResponse(decided.body, {
    status: decided.status,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": decided.status === 200 ? "public, max-age=300" : "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
