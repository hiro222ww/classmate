"use client";

import { debugConsoleLog } from "@/lib/debugVoiceLog";

const BUTTON_KEY = "classmate_call_join_click";

export type CallJoinLatencySource =
  | "home_voice"
  | "select_voice"
  | "room_start_call"
  | "next_class_hop"
  | "quick_talk"
  | "quick_talk_next"
  | "unknown";

type StoredClick = {
  atMs: number;
  source: CallJoinLatencySource;
  micPermission: "granted" | "prompt" | "denied" | "unknown";
};

const marks = new Map<string, number>();
let activeSource: CallJoinLatencySource = "unknown";
let micPermissionAtClick: StoredClick["micPermission"] = "unknown";

function nowMs() {
  return Date.now();
}

export function markCallJoinButtonClicked(params: {
  source: CallJoinLatencySource;
  micPermission?: StoredClick["micPermission"];
}) {
  const payload: StoredClick = {
    atMs: nowMs(),
    source: params.source,
    micPermission: params.micPermission ?? "unknown",
  };
  try {
    sessionStorage.setItem(BUTTON_KEY, JSON.stringify(payload));
  } catch {
    // ignore
  }
  activeSource = payload.source;
  micPermissionAtClick = payload.micPermission;
  marks.clear();
  marks.set("button_clicked", payload.atMs);
  debugConsoleLog(
    `[call-join-latency] event=button_clicked source=${payload.source} mic=${payload.micPermission}`
  );
}

export function consumeCallJoinButtonClicked(): StoredClick | null {
  try {
    const raw = sessionStorage.getItem(BUTTON_KEY);
    sessionStorage.removeItem(BUTTON_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredClick;
    if (!parsed?.atMs) return null;
    activeSource = parsed.source ?? "unknown";
    micPermissionAtClick = parsed.micPermission ?? "unknown";
    marks.set("button_clicked", parsed.atMs);
    return parsed;
  } catch {
    return null;
  }
}

export function markCallJoinLatency(event: string) {
  if (marks.has(event)) return;
  const at = nowMs();
  marks.set(event, at);
  const clicked = marks.get("button_clicked");
  const fromClick = clicked != null ? at - clicked : null;
  debugConsoleLog(
    `[call-join-latency] event=${event} source=${activeSource} mic=${micPermissionAtClick} ` +
      `fromClickMs=${fromClick ?? "-"}`
  );
}

export function logCallJoinLatencySummary(extra?: string) {
  const clicked = marks.get("button_clicked");
  if (!clicked) return;
  const confirmed = marks.get("join_confirmed");
  const audio = marks.get("remote_audio_started");
  debugConsoleLog(
    `[call-join-latency] summary source=${activeSource} mic=${micPermissionAtClick} ` +
      `clickToJoinMs=${confirmed != null ? confirmed - clicked : "-"} ` +
      `joinToAudioMs=${confirmed != null && audio != null ? audio - confirmed : "-"} ` +
      `clickToAudioMs=${audio != null ? audio - clicked : "-"}` +
      (extra ? ` extra=${extra}` : "")
  );
}

export function getCallJoinLatencySnapshot() {
  const clicked = marks.get("button_clicked") ?? null;
  const confirmed = marks.get("join_confirmed") ?? null;
  const audio = marks.get("remote_audio_started") ?? null;
  return {
    source: activeSource,
    micPermission: micPermissionAtClick,
    clickToJoinMs: clicked != null && confirmed != null ? confirmed - clicked : null,
    joinToAudioMs: confirmed != null && audio != null ? audio - confirmed : null,
    clickToAudioMs: clicked != null && audio != null ? audio - clicked : null,
  };
}
