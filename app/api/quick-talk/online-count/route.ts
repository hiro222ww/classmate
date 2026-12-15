import { NextResponse } from "next/server";
import { getQuickTalkOnlineCount } from "@/lib/quickTalkOnlineCount";
import { normalizeQuickTalkEntryMode } from "@/lib/quickTalkMode";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const entryMode = normalizeQuickTalkEntryMode(
    url.searchParams.get("entryMode")
  );

  const result = await getQuickTalkOnlineCount(entryMode);
  if (!result.ok) {
    return NextResponse.json(
      { ok: false, error: result.error },
      { status: 500 }
    );
  }
  return NextResponse.json({ ok: true, count: result.count });
}
