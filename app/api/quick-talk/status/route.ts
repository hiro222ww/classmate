import { NextResponse } from "next/server";
import { isJoinAllowedDeviceId } from "@/lib/deviceIdValidation";
import { heartbeatQuickTalkQueue, jsonMatchResult } from "@/lib/quickTalkMatch";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const deviceId = String(url.searchParams.get("deviceId") ?? "").trim();
  if (!isJoinAllowedDeviceId(deviceId)) {
    return NextResponse.json({ ok: false, error: "invalid_params" }, { status: 400 });
  }

  const result = await heartbeatQuickTalkQueue(deviceId);
  return jsonMatchResult(result);
}
