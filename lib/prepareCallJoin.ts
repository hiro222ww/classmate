"use client";

import {
  PENDING_CALL_MIC_SESSION,
  requestCallMicrophone,
} from "@/app/call/voice/useLocalMic";
import {
  markCallJoinButtonClicked,
  type CallJoinLatencySource,
} from "@/lib/callJoinLatency";
import { queryMicrophonePermissionState } from "@/lib/micPermissionUi";
import { prefetchTurnIceServers } from "@/lib/sessionVoiceCache";

export async function prepareImmediateCallJoin(params: {
  source: CallJoinLatencySource;
  deviceId: string;
  sessionId?: string;
  userMuted?: boolean;
}) {
  const micPermission = (await queryMicrophonePermissionState()) as
    | "granted"
    | "prompt"
    | "denied"
    | "unknown";
  markCallJoinButtonClicked({
    source: params.source,
    micPermission,
  });
  prefetchTurnIceServers();

  const sessionKey =
    String(params.sessionId ?? "").trim() || PENDING_CALL_MIC_SESSION;
  const micResult = await requestCallMicrophone({
    sessionId: sessionKey,
    deviceId: params.deviceId,
    userMuted: params.userMuted ?? true,
    reason:
      micPermission === "granted" ? "prejoin_granted" : "prejoin_prompt",
  });

  return { micPermission, micResult };
}
