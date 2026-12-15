import { NextResponse } from "next/server";
import { isJoinAllowedDeviceId } from "@/lib/deviceIdValidation";
import { jsonMatchResult, nextQuickTalk } from "@/lib/quickTalkMatch";
import { normalizeQuickTalkEntryMode } from "@/lib/quickTalkMode";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const deviceId = String(body.deviceId ?? "").trim();
  const sessionId = String(body.sessionId ?? "").trim();
  const classId = String(body.classId ?? "").trim();
  const reason = body.reason === "auto_alone" ? "auto_alone" : "next";

  if (!isJoinAllowedDeviceId(deviceId) || !sessionId || !classId) {
    return NextResponse.json({ ok: false, error: "invalid_params" }, { status: 400 });
  }

  const result = await nextQuickTalk({
    req,
    deviceId,
    sessionId,
    classId,
    reason,
    entryMode: normalizeQuickTalkEntryMode(body.entryMode),
  });
  return jsonMatchResult(result);
}
