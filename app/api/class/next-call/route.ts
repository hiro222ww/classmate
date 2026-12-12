import { NextResponse } from "next/server";
import { isJoinAllowedDeviceId } from "@/lib/deviceIdValidation";
import { hopToNextLiveCall } from "@/lib/nextLiveCallHop";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const sessionId = String(body.sessionId ?? "").trim();
  const classId = String(body.classId ?? "").trim();
  const deviceId = String(body.deviceId ?? "").trim();

  if (!sessionId || !classId || !isJoinAllowedDeviceId(deviceId)) {
    return NextResponse.json(
      { ok: false, error: "invalid_params" },
      { status: 400 }
    );
  }

  const result = await hopToNextLiveCall({ sessionId, classId, deviceId });
  if (!result.ok) {
    const status = result.error === "invalid_params" ? 400 : 409;
    return NextResponse.json(
      {
        ok: false,
        error: result.error,
        message:
          result.error === "no_destination"
            ? "今すぐ入れる通話が見つかりませんでした。このクラスで待てます。"
            : result.error === "not_session_member"
              ? "この通話のメンバーとして確認できませんでした。"
              : "移動できませんでした。このクラスに残ります。",
      },
      { status }
    );
  }

  return NextResponse.json({
    ok: true,
    classId: result.classId,
    sessionId: result.sessionId,
  });
}
