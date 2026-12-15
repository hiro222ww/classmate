import { NextResponse } from "next/server";
import { isJoinAllowedDeviceId } from "@/lib/deviceIdValidation";
import { heartbeatQuickTalkQueue, jsonMatchResult } from "@/lib/quickTalkMatch";
import { normalizeQuickTalkEntryMode } from "@/lib/quickTalkMode";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const deviceId = String(body.deviceId ?? "").trim();
  if (!isJoinAllowedDeviceId(deviceId)) {
    return NextResponse.json({ ok: false, error: "invalid_params" }, { status: 400 });
  }

  const result = await heartbeatQuickTalkQueue(
    deviceId,
    normalizeQuickTalkEntryMode(body.entryMode)
  );
  return jsonMatchResult(result);
}
