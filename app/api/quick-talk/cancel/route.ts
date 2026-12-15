import { NextResponse } from "next/server";
import { isJoinAllowedDeviceId } from "@/lib/deviceIdValidation";
import { cancelQuickTalk } from "@/lib/quickTalkMatch";
import { normalizeQuickTalkEntryMode } from "@/lib/quickTalkMode";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const deviceId = String(body.deviceId ?? "").trim();
  if (!isJoinAllowedDeviceId(deviceId)) {
    return NextResponse.json({ ok: false, error: "invalid_params" }, { status: 400 });
  }

  await cancelQuickTalk({
    deviceId,
    sessionId: body.sessionId,
    classId: body.classId,
    entryMode: normalizeQuickTalkEntryMode(body.entryMode),
  });
  return NextResponse.json({ ok: true });
}
