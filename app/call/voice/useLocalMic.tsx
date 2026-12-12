"use client";

import { debugConsoleLog, debugConsoleInfo } from "@/lib/debugVoiceLog";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  hasCallMicEverUnmuted,
  markCallMicEverUnmuted,
  readCallMutePreference,
  resolveSessionMountMicAction,
  shouldReleaseMicOnMute,
} from "@/lib/callLifecycle";
import { applyUserMutedToTrack } from "@/lib/localMicMuteState";
import {
  classifyMicError,
  formatMicErrorLog,
  queryMicrophonePermissionState,
} from "@/lib/micPermissionUi";
import { formatVoiceModeSuffix, getVoiceModePolicy } from "@/lib/voiceClientEnv";

type UseLocalMicArgs = {
  sessionId: string;
  deviceId: string;
  userMuted: boolean;
  userMutedRef: React.MutableRefObject<boolean>;
  /** When false, skip automatic getUserMedia on session mount. */
  autoAcquireOnMount?: boolean;
  onMicReadyChange?: (ready: boolean) => void;
  onMicLevelChange?: (level: number) => void;
  onStatusChange?: (text: string) => void;
  onLocalTrackMutedApplied?: (params: {
    userMuted: boolean;
    trackEnabled: boolean;
    reason: string;
  }) => void;
  onLocalMicTrackChange?: (
    track: MediaStreamTrack | null,
    reason: string
  ) => void;
};

type MicSessionCache = {
  sessionId: string;
  stream: MediaStream;
  track: MediaStreamTrack;
  acquiredAt: number;
  selectedMicId: string | null;
};

let activeMicCache: MicSessionCache | null = null;
/** Shared in-flight acquire so concurrent callers do not double getUserMedia. */
let acquirePromise: Promise<MicAcquireSharedResult> | null = null;
/** Bumped when the session mic is released; stale getUserMedia results must discard. */
let micVoiceEpoch = 0;

type MicAcquireSharedResult = {
  ok: boolean;
  sessionId: string;
  voiceEpoch: number;
  requestId: string;
  trackId: string;
};

function nextMicRequestId(): string {
  return Math.random().toString(16).slice(2, 10);
}

function bumpMicVoiceEpoch(reason: string): number {
  micVoiceEpoch += 1;
  debugConsoleLog(
    `[local-mic] voice-epoch-bump epoch=${micVoiceEpoch} reason=${reason}`
  );
  return micVoiceEpoch;
}

function logMicAcquireEvent(
  event:
    | "mic-request-start"
    | "mic-request-reuse-stream"
    | "mic-request-reuse-promise"
    | "mic-request-success"
    | "mic-request-stale-result-discarded"
    | "mic-request-failed",
  params: {
    sessionId: string;
    voiceEpoch: number;
    requestId: string;
    trackId?: string | null;
    reason?: string;
    detail?: string;
  }
) {
  const trackId = String(params.trackId ?? "").trim() || "-";
  const reason = String(params.reason ?? "").trim();
  const detail = String(params.detail ?? "").trim();
  console.log(
    `[mic] ${event} sessionId=${compactSessionId(params.sessionId)} ` +
      `voiceEpoch=${params.voiceEpoch} requestId=${params.requestId} ` +
      `trackId=${compactMediaId(trackId)}` +
      (reason ? ` reason=${reason}` : "") +
      (detail ? ` detail=${detail}` : "")
  );
}

async function queryMicrophonePermissionStateLocal(): Promise<string> {
  return queryMicrophonePermissionState();
}

function getMicErrorMessage(error: unknown): string {
  const guidance = classifyMicError(error);
  return `${guidance.title}。${guidance.body}`;
}

function getNavigationType(): string {
  if (typeof performance === "undefined") return "unknown";
  const entry = performance.getEntriesByType("navigation")[0] as
    | PerformanceNavigationTiming
    | undefined;
  return entry?.type ?? "unknown";
}

function getCurrentPath(): string {
  if (typeof window === "undefined") return "";
  return window.location.pathname + window.location.search;
}

function captureCallerStack(): string | null {
  const err = new Error("releaseSessionMic caller");
  const lines = err.stack?.split("\n").slice(2, 8) ?? [];
  return lines.length > 0 ? lines.join("\n") : null;
}

function normalizeMicDeviceId(value?: string | null): string {
  return String(value ?? "").trim();
}

function micDeviceIdsMatch(
  trackDeviceId?: string | null,
  selectedMicId?: string | null
): boolean {
  const trackId = normalizeMicDeviceId(trackDeviceId);
  const selectedId = normalizeMicDeviceId(selectedMicId);
  if (!selectedId) return true;
  if (!trackId) return true;
  return trackId === selectedId;
}

function isAudioTrackUsable(track: MediaStreamTrack | null | undefined): boolean {
  if (!track) return false;
  return track.readyState === "live";
}

function isMicPermissionError(error: unknown): boolean {
  const name = error instanceof DOMException ? error.name : "";
  return name === "NotAllowedError" || name === "PermissionDeniedError";
}

const MIC_RETRY_FAILURE_MESSAGE =
  "マイクが許可されていません。ブラウザの設定からマイクを許可してから、もう一度お試しください。";

const gateStreamRef = { current: null as MediaStream | null };
const gateTrackRef = { current: null as MediaStreamTrack | null };

export function resetMicSessionForRejoin(reason: string) {
  setMicPermissionDeniedLatch(false);
  gateStreamRef.current = null;
  gateTrackRef.current = null;
  releaseSessionMic(`rejoin_${reason}`);
  console.log(`[voice-cleanup] reason=${reason}`);
}

export function isCallMicSessionActive(sessionId: string): boolean {
  const normalizedSessionId = String(sessionId ?? "").trim();
  if (!normalizedSessionId || !activeMicCache) return false;
  if (activeMicCache.sessionId !== normalizedSessionId) return false;
  return isAudioTrackUsable(activeMicCache.track);
}

export function isMicAcquireInFlight(): boolean {
  return acquirePromise != null;
}

export const PENDING_CALL_MIC_SESSION = "__pending_call_join__";

/** Retag a live mic track for a new session without stopping capture. */
export function adoptMicCacheForSession(nextSessionId: string): boolean {
  const next = String(nextSessionId ?? "").trim();
  if (!next || !activeMicCache) return false;
  if (!isAudioTrackUsable(activeMicCache.track)) {
    releaseSessionMic("adopt_dead_track");
    return false;
  }
  if (activeMicCache.sessionId !== next) {
    debugConsoleLog(
      `[local-mic] adopt-session from=${activeMicCache.sessionId} to=${next}`
    );
    activeMicCache = { ...activeMicCache, sessionId: next };
  }
  return true;
}

export async function requestCallMicrophone(params: {
  sessionId: string;
  deviceId: string;
  userMuted: boolean;
  reason?: string;
}): Promise<{
  ok: boolean;
  permissionDenied: boolean;
  title: string;
  message: string;
  showInAppBrowserHint: boolean;
  lastError?: unknown;
}> {
  const reason = params.reason ?? "user_request";
  setMicPermissionDeniedLatch(false);

  const permissionState = await queryMicrophonePermissionStateLocal();
  console.log(`[mic] permission-state ${permissionState}`);

  let lastError: unknown = null;
  const ok = await ensureLocalMicStream({
    reason,
    sessionId: params.sessionId,
    deviceId: params.deviceId,
    getUserMuted: () => params.userMuted,
    streamRef: gateStreamRef,
    trackRef: gateTrackRef,
    showInitialPermissionHint: true,
    onMicPermissionDenied: (denied) => {
      setMicPermissionDeniedLatch(denied);
    },
    onAcquireError: (error) => {
      lastError = error;
    },
  });

  if (ok) {
    return {
      ok: true,
      permissionDenied: false,
      title: "",
      message: "",
      showInAppBrowserHint: false,
    };
  }

  const guidance = classifyMicError(lastError);
  return {
    ok: false,
    permissionDenied: guidance.permissionDenied,
    title: guidance.title,
    message: guidance.body,
    showInAppBrowserHint: guidance.showInAppBrowserHint,
    lastError,
  };
}

let micPermissionDeniedLatch = false;
let micPermissionDeniedLogged = false;

function isMicPermissionDeniedLatchActive(): boolean {
  return micPermissionDeniedLatch;
}

function setMicPermissionDeniedLatch(active: boolean) {
  micPermissionDeniedLatch = active;
  if (!active) {
    micPermissionDeniedLogged = false;
  }
}

function logMicPermissionDeniedDeduped(error: unknown) {
  if (micPermissionDeniedLogged) return;
  micPermissionDeniedLogged = true;
  const errName =
    error instanceof DOMException ? error.name : "PermissionDeniedError";
  console.log(`[mic] permission-denied error=${errName}`);
}

function compactSessionId(id: string | null | undefined): string {
  const value = String(id ?? "").trim();
  if (!value) return "-";
  if (value.length <= 8) return value;
  return value.slice(-8);
}

function formatGetUserMediaAttemptLine(params: {
  reason: string;
  sessionId: string;
  previousCachedSessionId: string | null;
  selectedMicId?: string;
  userPickedMic: boolean;
  cacheHit: boolean;
  cacheMissReason: string | null;
  willCallGetUserMedia: boolean;
  navigationType: string;
}): string {
  return (
    `[local-mic] attempt reason=${params.reason} ` +
    `willCall=${compactBool(params.willCallGetUserMedia)} ` +
    `cacheHit=${compactBool(params.cacheHit)} ` +
    `cacheMiss=${params.cacheMissReason ?? "-"} ` +
    `nav=${params.navigationType} ` +
    `session=${compactSessionId(params.sessionId)} ` +
    `prev=${compactSessionId(params.previousCachedSessionId)} ` +
    `selected=${String(params.selectedMicId ?? "").trim() || "-"} ` +
    `userPicked=${compactBool(params.userPickedMic)} ` +
    formatVoiceModeSuffix()
  );
}

function compactBool(value: boolean): string {
  return value ? "true" : "false";
}

function compactMediaId(id: string | null | undefined): string {
  const value = String(id ?? "").trim();
  if (!value) return "-";
  if (value.length <= 6) return value;
  return value.slice(-6);
}

function logLocalMicReady(stream: MediaStream, track: MediaStreamTrack) {
  debugConsoleLog(
    `[local-mic] ready streamId=${compactMediaId(stream.id)} trackId=${compactMediaId(track.id)} ` +
      `trackReady=${track.readyState} enabled=${track.enabled} muted=${track.muted} ${formatVoiceModeSuffix()}`
  );
}

async function logLocalMicFailed(error: unknown) {
  const err = error instanceof DOMException ? error : null;
  let permissionState = "-";

  try {
    if (navigator.permissions?.query) {
      const status = await navigator.permissions.query({
        name: "microphone" as PermissionName,
      });
      permissionState = status.state;
    }
  } catch {
    // permissions API may be unavailable
  }

  debugConsoleLog(
    `[local-mic] failed errName=${err?.name ?? "unknown"} ` +
      `errMessage=${String(err?.message ?? error).slice(0, 120)} permissionState=${permissionState}`
  );
}

function logGetUserMediaAttempt(params: {
  reason: string;
  sessionId: string;
  previousCachedSessionId: string | null;
  deviceId: string;
  selectedMicId?: string;
  userPickedMic: boolean;
  hasExistingStream: boolean;
  existingAudioTrackReadyState: MediaStreamTrackState | null;
  cacheHit: boolean;
  cacheMissReason: string | null;
  willCallGetUserMedia: boolean;
}) {
  const navigationType = getNavigationType();

  debugConsoleLog(
    formatGetUserMediaAttemptLine({
      reason: params.reason,
      sessionId: params.sessionId,
      previousCachedSessionId: params.previousCachedSessionId,
      selectedMicId: params.selectedMicId,
      userPickedMic: params.userPickedMic,
      cacheHit: params.cacheHit,
      cacheMissReason: params.cacheMissReason,
      willCallGetUserMedia: params.willCallGetUserMedia,
      navigationType,
    })
  );

  debugConsoleLog("[local-mic] getUserMedia attempt", {
    reason: params.reason,
    cacheHit: params.cacheHit,
    cacheMissReason: params.cacheMissReason,
    navigationType,
    sessionId: params.sessionId,
    previousCachedSessionId: params.previousCachedSessionId,
    selectedMicId: params.selectedMicId ?? "",
    userPickedMic: params.userPickedMic,
    deviceId: params.deviceId,
    hasExistingStream: params.hasExistingStream,
    existingAudioTrackReadyState: params.existingAudioTrackReadyState,
    willCallGetUserMedia: params.willCallGetUserMedia,
    currentPath: getCurrentPath(),
    timestamp: Date.now(),
  });
}

function logGetUserMediaResult(params: {
  ok: boolean;
  reason: string;
  sessionId: string;
  deviceId: string;
  error?: unknown;
  trackLabel?: string | null;
  reused?: boolean;
  cacheHit?: boolean;
}) {
  if (params.ok) {
    debugConsoleLog("[local-mic] getUserMedia success", {
      reason: params.reason,
      sessionId: params.sessionId,
      deviceId: params.deviceId,
      reused: params.reused === true,
      cacheHit: params.cacheHit === true,
      trackLabel: params.trackLabel ?? null,
      navigationType: getNavigationType(),
      timestamp: Date.now(),
    });
    return;
  }

  console.error("[local-mic] getUserMedia failed", {
    reason: params.reason,
    sessionId: params.sessionId,
    deviceId: params.deviceId,
    error:
      params.error instanceof DOMException
        ? { name: params.error.name, message: params.error.message }
        : params.error,
    navigationType: getNavigationType(),
    timestamp: Date.now(),
  });
}

function logEffectRun(params: {
  effect: string;
  sessionId: string;
  deviceId: string;
  selectedMicId: string;
  depsChanged: string[];
  hasCache: boolean;
  trackReadyState: MediaStreamTrackState | null;
}) {
  debugConsoleLog("[local-mic] effect", {
    ...params,
    navigationType: getNavigationType(),
    cachedSessionId: activeMicCache?.sessionId ?? null,
    timestamp: Date.now(),
  });
}

export function releaseLocalMicCapture(params: {
  sessionId: string;
  streamRef: React.MutableRefObject<MediaStream | null>;
  trackRef: React.MutableRefObject<MediaStreamTrack | null>;
  reason: string;
}) {
  const track = params.trackRef.current;
  const policy = getVoiceModePolicy();

  if (track) {
    track.enabled = false;
    track.stop();
  }

  params.streamRef.current?.getTracks().forEach((t) => t.stop());
  params.streamRef.current = null;
  params.trackRef.current = null;
  releaseSessionMic(`release_capture_${params.reason}`, params.sessionId);

  if (policy.releaseMicOnMute) {
    debugConsoleLog(
      `[local-mic] ios-release-mic-on-mute reason=${params.reason} ${formatVoiceModeSuffix()}`
    );
  }
}

export function releaseSessionMic(reason: string, sessionId?: string) {
  const cachedSessionId = activeMicCache?.sessionId ?? null;
  const trackReadyState = activeMicCache?.track.readyState ?? null;

  if (!activeMicCache) {
    debugConsoleLog("[local-mic] release skipped (no cache)", {
      reason,
      sessionId: sessionId ?? null,
      cachedSessionId,
      currentPath: getCurrentPath(),
      caller: captureCallerStack(),
      trackReadyState,
      timestamp: Date.now(),
    });
    return;
  }

  if (sessionId && activeMicCache.sessionId !== sessionId) {
    debugConsoleLog("[local-mic] release skipped (session mismatch)", {
      reason,
      sessionId,
      cachedSessionId,
      currentPath: getCurrentPath(),
      caller: captureCallerStack(),
      trackReadyState,
      timestamp: Date.now(),
    });
    return;
  }

  debugConsoleLog("[local-mic] release", {
    reason,
    sessionId: cachedSessionId,
    cachedSessionId,
    currentPath: getCurrentPath(),
    caller: captureCallerStack(),
    trackReadyState,
    timestamp: Date.now(),
  });

  activeMicCache.stream.getTracks().forEach((track) => track.stop());
  activeMicCache = null;
  bumpMicVoiceEpoch(reason);
}

function getCachedMic(
  sessionId: string,
  selectedMicId?: string
): { cache: MicSessionCache | null; missReason: string | null } {
  if (!activeMicCache) {
    return { cache: null, missReason: "no_active_cache" };
  }

  if (activeMicCache.sessionId !== sessionId) {
    return {
      cache: null,
      missReason: `session_mismatch:${activeMicCache.sessionId}->${sessionId}`,
    };
  }

  if (!isAudioTrackUsable(activeMicCache.track)) {
    releaseSessionMic("cached_track_not_live", sessionId);
    return { cache: null, missReason: "cached_track_not_live" };
  }

  if (
    selectedMicId &&
    activeMicCache.selectedMicId &&
    !micDeviceIdsMatch(activeMicCache.selectedMicId, selectedMicId)
  ) {
    return { cache: null, missReason: "selected_mic_changed" };
  }

  return { cache: activeMicCache, missReason: null };
}

function setMicCache(
  sessionId: string,
  stream: MediaStream,
  track: MediaStreamTrack,
  selectedMicId?: string
) {
  if (activeMicCache && activeMicCache.sessionId !== sessionId) {
    releaseSessionMic("session_changed", activeMicCache.sessionId);
  }

  activeMicCache = {
    sessionId,
    stream,
    track,
    acquiredAt: Date.now(),
    selectedMicId: normalizeMicDeviceId(selectedMicId || track.getSettings().deviceId) || null,
  };
}

function bindCallerMicRefs(params: {
  sessionId: string;
  reason: string;
  selectedMicId?: string;
  getUserMuted: () => boolean;
  onLocalTrackMutedApplied?: UseLocalMicArgs["onLocalTrackMutedApplied"];
  onMicReadyChange?: (ready: boolean) => void;
  onStatusChange?: (text: string) => void;
  onMicPermissionDenied?: (denied: boolean) => void;
  streamRef: React.MutableRefObject<MediaStream | null>;
  trackRef: React.MutableRefObject<MediaStreamTrack | null>;
  stream: MediaStream;
  track: MediaStreamTrack;
}) {
  const applyMuted = (track: MediaStreamTrack, applyReason: string) => {
    const muted = params.getUserMuted();
    applyUserMutedToTrack(track, muted, applyReason, "ensureLocalMicStream");
    params.onLocalTrackMutedApplied?.({
      userMuted: muted,
      trackEnabled: track.enabled,
      reason: applyReason,
    });
  };

  // Reuse the live stream/track; do not replace sender tracks unnecessarily.
  params.streamRef.current = params.stream;
  params.trackRef.current = params.track;
  applyMuted(params.track, params.reason);
  params.onMicReadyChange?.(true);
  params.onStatusChange?.("");
  params.onMicPermissionDenied?.(false);
}

async function ensureLocalMicStream(params: {
  reason: string;
  sessionId: string;
  deviceId: string;
  getUserMuted: () => boolean;
  onLocalTrackMutedApplied?: UseLocalMicArgs["onLocalTrackMutedApplied"];
  selectedMicId?: string;
  userPickedMic?: boolean;
  onMicReadyChange?: (ready: boolean) => void;
  onStatusChange?: (text: string) => void;
  streamRef: React.MutableRefObject<MediaStream | null>;
  trackRef: React.MutableRefObject<MediaStreamTrack | null>;
  showInitialPermissionHint?: boolean;
  onMicPermissionDenied?: (denied: boolean) => void;
  onAcquireError?: (error: unknown) => void;
}): Promise<boolean> {
  const requestId = nextMicRequestId();
  const voiceEpochAtEntry = micVoiceEpoch;
  const bypassPermissionLatch = new Set([
    "user_retry",
    "user_request",
    "auto_granted",
    "gate_request",
    "prejoin_granted",
    "prejoin_prompt",
  ]);
  if (
    isMicPermissionDeniedLatchActive() &&
    !bypassPermissionLatch.has(params.reason)
  ) {
    debugConsoleLog(
      `[local-mic] acquire-blocked reason=${params.reason} blockedBy=mic_permission_denied ${formatVoiceModeSuffix()}`
    );
    return false;
  }

  const {
    reason,
    sessionId,
    deviceId,
    selectedMicId,
    onMicReadyChange,
    onStatusChange,
    streamRef,
    trackRef,
    showInitialPermissionHint = false,
    userPickedMic = false,
    getUserMuted,
    onLocalTrackMutedApplied,
    onMicPermissionDenied,
    onAcquireError,
  } = params;

  const previousCachedSessionId = activeMicCache?.sessionId ?? null;
  const { cache: cached, missReason } = getCachedMic(sessionId, selectedMicId);

  if (cached) {
    logMicAcquireEvent("mic-request-reuse-stream", {
      sessionId,
      voiceEpoch: voiceEpochAtEntry,
      requestId,
      trackId: cached.track.id,
      reason,
      detail: "active_cache",
    });
    bindCallerMicRefs({
      sessionId,
      reason,
      selectedMicId,
      getUserMuted,
      onLocalTrackMutedApplied,
      onMicReadyChange,
      onStatusChange,
      onMicPermissionDenied,
      streamRef,
      trackRef,
      stream: cached.stream,
      track: cached.track,
    });
    logLocalMicReady(cached.stream, cached.track);
    logGetUserMediaAttempt({
      reason,
      sessionId,
      previousCachedSessionId,
      deviceId,
      selectedMicId,
      userPickedMic,
      hasExistingStream: true,
      existingAudioTrackReadyState: cached.track.readyState,
      cacheHit: true,
      cacheMissReason: null,
      willCallGetUserMedia: false,
    });
    logGetUserMediaResult({
      ok: true,
      reason,
      sessionId,
      deviceId,
      reused: true,
      cacheHit: true,
      trackLabel: cached.track.label,
    });
    return true;
  }

  const existingStream = streamRef.current;
  const existingTrack = trackRef.current;

  if (
    isAudioTrackUsable(existingTrack) &&
    existingStream &&
    micDeviceIdsMatch(existingTrack!.getSettings().deviceId, selectedMicId)
  ) {
    setMicCache(sessionId, existingStream, existingTrack!, selectedMicId);
    logMicAcquireEvent("mic-request-reuse-stream", {
      sessionId,
      voiceEpoch: voiceEpochAtEntry,
      requestId,
      trackId: existingTrack!.id,
      reason,
      detail: "ref_reuse",
    });
    bindCallerMicRefs({
      sessionId,
      reason,
      selectedMicId,
      getUserMuted,
      onLocalTrackMutedApplied,
      onMicReadyChange,
      onStatusChange,
      onMicPermissionDenied,
      streamRef,
      trackRef,
      stream: existingStream,
      track: existingTrack!,
    });
    logLocalMicReady(existingStream, existingTrack!);
    logGetUserMediaAttempt({
      reason,
      sessionId,
      previousCachedSessionId,
      deviceId,
      selectedMicId,
      userPickedMic,
      hasExistingStream: true,
      existingAudioTrackReadyState: existingTrack!.readyState,
      cacheHit: false,
      cacheMissReason: missReason ?? "ref_reuse",
      willCallGetUserMedia: false,
    });
    logGetUserMediaResult({
      ok: true,
      reason,
      sessionId,
      deviceId,
      reused: true,
      cacheHit: false,
      trackLabel: existingTrack!.label,
    });
    return true;
  }

  if (!acquirePromise) {
    const ownerRequestId = requestId;
    const epochAtStart = micVoiceEpoch;
    const ownedPromise = (async (): Promise<MicAcquireSharedResult> => {
      const navigationType = getNavigationType();
      const permissionBefore = await queryMicrophonePermissionStateLocal();

      // Another caller may have filled the cache while we awaited permission.
      const racedCache = getCachedMic(sessionId, selectedMicId).cache;
      if (racedCache) {
        logMicAcquireEvent("mic-request-reuse-stream", {
          sessionId,
          voiceEpoch: epochAtStart,
          requestId: ownerRequestId,
          trackId: racedCache.track.id,
          reason,
          detail: "cache_after_permission",
        });
        return {
          ok: true,
          sessionId,
          voiceEpoch: epochAtStart,
          requestId: ownerRequestId,
          trackId: racedCache.track.id,
        };
      }

      logGetUserMediaAttempt({
        reason,
        sessionId,
        previousCachedSessionId,
        deviceId,
        selectedMicId,
        userPickedMic,
        hasExistingStream: !!existingStream,
        existingAudioTrackReadyState: existingTrack?.readyState ?? null,
        cacheHit: false,
        cacheMissReason: missReason,
        willCallGetUserMedia: true,
      });

      debugConsoleLog("[local-mic] permission-before-getUserMedia", {
        reason,
        navigationType,
        permissionState: permissionBefore,
        sessionId,
        deviceId,
        cacheMissReason: missReason,
        timestamp: Date.now(),
      });

      if (showInitialPermissionHint && permissionBefore !== "granted") {
        onStatusChange?.("マイクを許可してください");
      }

      try {
        logMicAcquireEvent("mic-request-start", {
          sessionId,
          voiceEpoch: epochAtStart,
          requestId: ownerRequestId,
          trackId: "-",
          reason,
        });
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: selectedMicId
            ? {
                deviceId: { exact: selectedMicId },
                echoCancellation: true,
                noiseSuppression: true,
                autoGainControl: true,
              }
            : {
                echoCancellation: true,
                noiseSuppression: true,
                autoGainControl: true,
              },
          video: false,
        });

        const track = stream.getAudioTracks()[0] ?? null;
        if (!track) {
          stream.getTracks().forEach((t) => t.stop());
          throw new Error("no_audio_track");
        }

        if (epochAtStart !== micVoiceEpoch) {
          stream.getTracks().forEach((t) => t.stop());
          logMicAcquireEvent("mic-request-stale-result-discarded", {
            sessionId,
            voiceEpoch: epochAtStart,
            requestId: ownerRequestId,
            trackId: track.id,
            reason,
            detail: `epoch_mismatch current=${micVoiceEpoch}`,
          });
          return {
            ok: false,
            sessionId,
            voiceEpoch: epochAtStart,
            requestId: ownerRequestId,
            trackId: track.id,
          };
        }

        // Prefer keeping an already-live cached track if one appeared.
        const cacheNow = getCachedMic(sessionId, selectedMicId).cache;
        if (cacheNow) {
          stream.getTracks().forEach((t) => t.stop());
          logMicAcquireEvent("mic-request-reuse-stream", {
            sessionId,
            voiceEpoch: epochAtStart,
            requestId: ownerRequestId,
            trackId: cacheNow.track.id,
            reason,
            detail: "cache_won_race",
          });
          return {
            ok: true,
            sessionId,
            voiceEpoch: epochAtStart,
            requestId: ownerRequestId,
            trackId: cacheNow.track.id,
          };
        }

        setMicCache(sessionId, stream, track, selectedMicId);
        logLocalMicReady(stream, track);
        logGetUserMediaResult({
          ok: true,
          reason,
          sessionId,
          deviceId,
          trackLabel: track.label,
        });
        logMicAcquireEvent("mic-request-success", {
          sessionId,
          voiceEpoch: epochAtStart,
          requestId: ownerRequestId,
          trackId: track.id,
          reason,
        });

        return {
          ok: true,
          sessionId,
          voiceEpoch: epochAtStart,
          requestId: ownerRequestId,
          trackId: track.id,
        };
      } catch (error) {
        onAcquireError?.(error);
        const guidance = classifyMicError(error);
        const failLog = formatMicErrorLog(error);
        logMicAcquireEvent("mic-request-failed", {
          sessionId,
          voiceEpoch: epochAtStart,
          requestId: ownerRequestId,
          trackId: "-",
          reason,
          detail: `${failLog.name}:${failLog.message}`,
        });
        const permissionDenied = guidance.permissionDenied;
        if (permissionDenied) {
          setMicPermissionDeniedLatch(true);
          logMicPermissionDeniedDeduped(error);
        }
        if (reason === "user_retry" && permissionDenied) {
          onStatusChange?.(MIC_RETRY_FAILURE_MESSAGE);
        } else {
          onStatusChange?.(`${guidance.title}。${guidance.body}`);
        }
        onMicPermissionDenied?.(permissionDenied);
        void logLocalMicFailed(error);
        logGetUserMediaResult({
          ok: false,
          reason,
          sessionId,
          deviceId,
          error,
        });
        return {
          ok: false,
          sessionId,
          voiceEpoch: epochAtStart,
          requestId: ownerRequestId,
          trackId: "-",
        };
      }
    })();

    const sharedPromise = ownedPromise.finally(() => {
      if (acquirePromise === sharedPromise) {
        acquirePromise = null;
      }
    });
    acquirePromise = sharedPromise;
  } else {
    logMicAcquireEvent("mic-request-reuse-promise", {
      sessionId,
      voiceEpoch: voiceEpochAtEntry,
      requestId,
      trackId: "-",
      reason,
    });
  }

  const result = await acquirePromise!;

  if (voiceEpochAtEntry !== micVoiceEpoch) {
    logMicAcquireEvent("mic-request-stale-result-discarded", {
      sessionId,
      voiceEpoch: voiceEpochAtEntry,
      requestId,
      trackId: result.trackId,
      reason,
      detail: `caller_epoch_mismatch current=${micVoiceEpoch}`,
    });
    return false;
  }

  if (!result.ok) {
    onMicReadyChange?.(false);
    return false;
  }

  const readyCache = getCachedMic(sessionId, selectedMicId).cache;
  if (!readyCache) {
    onMicReadyChange?.(false);
    return false;
  }

  bindCallerMicRefs({
    sessionId,
    reason,
    selectedMicId,
    getUserMuted,
    onLocalTrackMutedApplied,
    onMicReadyChange,
    onStatusChange,
    onMicPermissionDenied,
    streamRef,
    trackRef,
    stream: readyCache.stream,
    track: readyCache.track,
  });
  return true;
}

export function useLocalMic({
  sessionId,
  deviceId,
  userMuted,
  userMutedRef,
  autoAcquireOnMount = true,
  onMicReadyChange,
  onMicLevelChange,
  onStatusChange,
  onLocalTrackMutedApplied,
  onLocalMicTrackChange,
}: UseLocalMicArgs) {
  const localStreamRef = useRef<MediaStream | null>(null);
  const localAudioTrackRef = useRef<MediaStreamTrack | null>(null);
  const onMicReadyChangeRef = useRef(onMicReadyChange);
  const onMicLevelChangeRef = useRef(onMicLevelChange);
  const onStatusChangeRef = useRef(onStatusChange);
  const selectedMicIdRef = useRef("");
  const initialHintShownRef = useRef(false);
  const userPickedMicRef = useRef(false);
  const prevSessionMountDepsRef = useRef<{ sessionId: string }>({
    sessionId: "",
  });
  const prevMicSelectDepsRef = useRef<{
    sessionId: string;
    selectedMicId: string;
  }>({ sessionId: "", selectedMicId: "" });

  const [micReady, setMicReady] = useState(false);
  const [micPermissionDenied, setMicPermissionDenied] = useState(false);
  const micPermissionDeniedRef = useRef(false);
  const [micMutedWithoutTrack, setMicMutedWithoutTrack] = useState(false);
  const releaseMicOnMutePolicy = getVoiceModePolicy().releaseMicOnMute;
  const effectiveReleaseMicOnMute =
    releaseMicOnMutePolicy && !hasCallMicEverUnmuted(sessionId, deviceId);
  const [audioInputs, setAudioInputs] = useState<MediaDeviceInfo[]>([]);
  const [selectedMicId, setSelectedMicIdState] = useState("");

  const syncSelectedMicFromTrack = useCallback((track?: MediaStreamTrack | null) => {
    const resolved = normalizeMicDeviceId(track?.getSettings().deviceId);
    if (!resolved) return;
    selectedMicIdRef.current = resolved;
    setSelectedMicIdState((prev) => (prev === resolved ? prev : resolved));
  }, []);

  const setSelectedMicId = useCallback((next: string) => {
    userPickedMicRef.current = true;
    const normalized = normalizeMicDeviceId(next);
    selectedMicIdRef.current = normalized;
    setSelectedMicIdState(normalized);
  }, []);

  useEffect(() => {
    onMicReadyChangeRef.current = onMicReadyChange;
  }, [onMicReadyChange]);

  useEffect(() => {
    onMicLevelChangeRef.current = onMicLevelChange;
  }, [onMicLevelChange]);

  useEffect(() => {
    onStatusChangeRef.current = onStatusChange;
  }, [onStatusChange]);

  useEffect(() => {
    selectedMicIdRef.current = selectedMicId;
  }, [selectedMicId]);

  useEffect(() => {
    async function loadDevices() {
      try {
        const devices = await navigator.mediaDevices.enumerateDevices();
        const inputs = devices.filter((d) => d.kind === "audioinput");
        setAudioInputs(inputs);
      } catch (e) {
        console.warn("[local-mic] enumerateDevices failed", e);
      }
    }

    void loadDevices();
  }, []);

  const onLocalMicTrackChangeRef = useRef(onLocalMicTrackChange);
  useEffect(() => {
    onLocalMicTrackChangeRef.current = onLocalMicTrackChange;
  }, [onLocalMicTrackChange]);

  const notifyLocalMicTrackChange = useCallback(
    (track: MediaStreamTrack | null, reason: string) => {
      onLocalMicTrackChangeRef.current?.(track, reason);
    },
    []
  );

  const syncMicPermissionDenied = useCallback((denied: boolean) => {
    micPermissionDeniedRef.current = denied;
    setMicPermissionDenied(denied);
    setMicPermissionDeniedLatch(denied);
  }, []);

  const bindMicCaptureState = useCallback(
    (params: { hasTrack: boolean; mutedWithoutTrack?: boolean }) => {
      const mutedWithoutTrack = params.mutedWithoutTrack === true;
      setMicReady(params.hasTrack);
      setMicMutedWithoutTrack(mutedWithoutTrack);
      const interactionReady = effectiveReleaseMicOnMute
        ? mutedWithoutTrack || params.hasTrack
        : params.hasTrack;
      onMicReadyChangeRef.current?.(interactionReady);
    },
    [effectiveReleaseMicOnMute]
  );

  const getUserMuted = useCallback(() => userMutedRef.current, [userMutedRef]);

  const onLocalTrackMutedAppliedRef = useRef(onLocalTrackMutedApplied);
  useEffect(() => {
    onLocalTrackMutedAppliedRef.current = onLocalTrackMutedApplied;
  }, [onLocalTrackMutedApplied]);

  useEffect(() => {
    if (!sessionId) return;

    if (
      prevSessionMountDepsRef.current.sessionId &&
      prevSessionMountDepsRef.current.sessionId !== sessionId
    ) {
      setMicPermissionDeniedLatch(false);
      syncMicPermissionDenied(false);
    }

    if (gateStreamRef.current && gateTrackRef.current) {
      localStreamRef.current = gateStreamRef.current;
      localAudioTrackRef.current = gateTrackRef.current;
    }

    const depsChanged: string[] = [];
    if (prevSessionMountDepsRef.current.sessionId !== sessionId) {
      depsChanged.push("sessionId");
    }

    logEffectRun({
      effect: "session_mount",
      sessionId,
      deviceId,
      selectedMicId: selectedMicIdRef.current,
      depsChanged,
      hasCache: !!getCachedMic(sessionId).cache,
      trackReadyState: localAudioTrackRef.current?.readyState ?? null,
    });

    prevSessionMountDepsRef.current = { sessionId };

    let mounted = true;

    void (async () => {
      const navigationType = getNavigationType();
      const storedMute = readCallMutePreference(sessionId, deviceId);
      const everUnmuted = hasCallMicEverUnmuted(sessionId, deviceId);
      const releaseOnMute = shouldReleaseMicOnMute({
        policyReleaseMicOnMute: releaseMicOnMutePolicy,
        sessionId,
        deviceId,
        userMuted: getUserMuted(),
      });

      if (!autoAcquireOnMount) {
        if (getCachedMic(sessionId).cache || localAudioTrackRef.current) {
          bindMicCaptureState({ hasTrack: true });
          notifyLocalMicTrackChange(localAudioTrackRef.current, "gate_cache");
        }
        return;
      }

      if (isMicPermissionDeniedLatchActive()) {
        bindMicCaptureState({ hasTrack: false, mutedWithoutTrack: false });
        syncMicPermissionDenied(true);
        return;
      }

      debugConsoleLog("[local-mic] session_mount context", {
        navigationType,
        storedMute,
        releaseMicOnMutePolicy,
        effectiveReleaseMicOnMute,
        everUnmuted,
        userMuted: getUserMuted(),
        releaseOnMute,
        timestamp: Date.now(),
      });

      if (releaseOnMute && getUserMuted()) {
        if (!mounted) return;

        const cached = getCachedMic(sessionId).cache;
        if (cached) {
          localStreamRef.current = cached.stream;
          localAudioTrackRef.current = cached.track;
        }
        const liveTrack = localAudioTrackRef.current;
        const liveStream = localStreamRef.current;
        const hasLiveSessionMic =
          !!liveStream && isAudioTrackUsable(liveTrack);
        const mountAction = resolveSessionMountMicAction({
          releaseOnMute,
          userMuted: true,
          hasLiveSessionMic,
        });

        if (mountAction === "reuse_live" && liveTrack && liveStream) {
          // Gate already acquired a live mic; keep it for voice bootstrap.
          // Mute via enabled=false — do not stop/release before offer path.
          applyUserMutedToTrack(
            liveTrack,
            true,
            "session_mount_reuse_muted",
            "useLocalMic"
          );
          bindMicCaptureState({ hasTrack: true, mutedWithoutTrack: false });
          onLocalTrackMutedAppliedRef.current?.({
            userMuted: true,
            trackEnabled: liveTrack.enabled,
            reason: "session_mount_reuse_muted",
          });
          syncSelectedMicFromTrack(liveTrack);
          notifyLocalMicTrackChange(liveTrack, "session_mount_reuse_muted");
          console.log(
            `[local-mic] session_mount reuse_live trackId=${liveTrack.id.slice(-6)} ` +
              `readyState=${liveTrack.readyState} enabled=${liveTrack.enabled ? 1 : 0} ` +
              `${formatVoiceModeSuffix()}`
          );
          return;
        }

        releaseLocalMicCapture({
          sessionId,
          streamRef: localStreamRef,
          trackRef: localAudioTrackRef,
          reason: "session_mount_muted",
        });
        bindMicCaptureState({ hasTrack: false, mutedWithoutTrack: true });
        onStatusChangeRef.current?.("");
        debugConsoleLog(
          `[local-mic] session_mount skipped getUserMedia reason=release_mic_on_mute_muted ${formatVoiceModeSuffix()}`
        );
        return;
      }

      const isReloadLike =
        navigationType === "reload" || navigationType === "back_forward";
      const mountReason =
        isReloadLike && !getUserMuted()
          ? "reload_restore_unmuted"
          : "session_mount";

      if (mountReason === "reload_restore_unmuted") {
        markCallMicEverUnmuted(sessionId, deviceId);
        debugConsoleLog(
          `[local-mic] session_mount acquire reason=reload_restore_unmuted ` +
            `stored=${storedMute ?? "-"} releaseMicOnMute=${releaseMicOnMutePolicy} ` +
            `effectiveReleaseMicOnMute=${effectiveReleaseMicOnMute} everUnmuted=${everUnmuted} ` +
            `${formatVoiceModeSuffix()}`
        );
      }

      const showHint =
        !initialHintShownRef.current && !getCachedMic(sessionId).cache;
      if (showHint) {
        initialHintShownRef.current = true;
      }

      const ok = await ensureLocalMicStream({
        reason: mountReason,
        sessionId,
        deviceId,
        getUserMuted,
        onLocalTrackMutedApplied: (params) =>
          onLocalTrackMutedAppliedRef.current?.(params),
        userPickedMic: false,
        selectedMicId: selectedMicIdRef.current || undefined,
        onMicReadyChange: (ready) => {
          if (!mounted) return;
          bindMicCaptureState({
            hasTrack: ready,
            mutedWithoutTrack:
              !ready && effectiveReleaseMicOnMute && getUserMuted(),
          });
          if (ready) {
            notifyLocalMicTrackChange(localAudioTrackRef.current, mountReason);
          }
        },
        onStatusChange: (text) => {
          if (!mounted) return;
          onStatusChangeRef.current?.(text);
        },
        onMicPermissionDenied: syncMicPermissionDenied,
        streamRef: localStreamRef,
        trackRef: localAudioTrackRef,
        showInitialPermissionHint:
          showHint && mountReason !== "reload_restore_unmuted",
      });

      if (!mounted || !ok) return;

      syncSelectedMicFromTrack(localAudioTrackRef.current);

      try {
        const devices = await navigator.mediaDevices.enumerateDevices();
        const inputs = devices.filter((d) => d.kind === "audioinput");
        setAudioInputs(inputs);
      } catch (e) {
        console.warn("[local-mic] enumerateDevices after grant failed", e);
      }
    })();

    return () => {
      mounted = false;
    };
  }, [
    sessionId,
    bindMicCaptureState,
    deviceId,
    getUserMuted,
    syncSelectedMicFromTrack,
    effectiveReleaseMicOnMute,
    releaseMicOnMutePolicy,
    notifyLocalMicTrackChange,
    syncMicPermissionDenied,
    autoAcquireOnMount,
  ]);

  useEffect(() => {
    if (!sessionId || !selectedMicId) return;
    if (!userPickedMicRef.current) return;
    if (micPermissionDeniedRef.current) return;
    if (
      shouldReleaseMicOnMute({
        policyReleaseMicOnMute: releaseMicOnMutePolicy,
        sessionId,
        deviceId,
        userMuted: getUserMuted(),
      })
    ) {
      return;
    }

    const depsChanged: string[] = [];
    if (prevMicSelectDepsRef.current.sessionId !== sessionId) {
      depsChanged.push("sessionId");
    }
    if (prevMicSelectDepsRef.current.selectedMicId !== selectedMicId) {
      depsChanged.push("selectedMicId");
    }

    logEffectRun({
      effect: "mic_device_selected",
      sessionId,
      deviceId,
      selectedMicId,
      depsChanged,
      hasCache: !!getCachedMic(sessionId, selectedMicId).cache,
      trackReadyState: localAudioTrackRef.current?.readyState ?? null,
    });

    prevMicSelectDepsRef.current = { sessionId, selectedMicId };

    const track = localAudioTrackRef.current;
    if (
      track &&
      isAudioTrackUsable(track) &&
      micDeviceIdsMatch(track.getSettings().deviceId, selectedMicId)
    ) {
      userPickedMicRef.current = false;
      return;
    }

    userPickedMicRef.current = false;

    void ensureLocalMicStream({
      reason: "mic_device_selected",
      sessionId,
      deviceId,
      getUserMuted,
      onLocalTrackMutedApplied: (params) =>
        onLocalTrackMutedAppliedRef.current?.(params),
      userPickedMic: true,
      selectedMicId,
      onMicReadyChange: (ready) =>
        bindMicCaptureState({
          hasTrack: ready,
          mutedWithoutTrack:
            !ready &&
            shouldReleaseMicOnMute({
              policyReleaseMicOnMute: releaseMicOnMutePolicy,
              sessionId,
              deviceId,
              userMuted: getUserMuted(),
            }),
        }),
      onStatusChange: (text) => onStatusChangeRef.current?.(text),
      onMicPermissionDenied: syncMicPermissionDenied,
      streamRef: localStreamRef,
      trackRef: localAudioTrackRef,
    }).then((ok) => {
      if (ok) {
        syncSelectedMicFromTrack(localAudioTrackRef.current);
        notifyLocalMicTrackChange(localAudioTrackRef.current, "mic_device_selected");
      }
    });
  }, [
    selectedMicId,
    sessionId,
    deviceId,
    bindMicCaptureState,
    getUserMuted,
    syncMicPermissionDenied,
    syncSelectedMicFromTrack,
    releaseMicOnMutePolicy,
    notifyLocalMicTrackChange,
  ]);

  useEffect(() => {
    if (!micReady || !localStreamRef.current) return;

    let raf = 0;
    let closed = false;
    let ctx: AudioContext | null = null;

    async function run() {
      try {
        const Ctx = window.AudioContext || (window as any).webkitAudioContext;
        if (!Ctx) return;

        ctx = new Ctx();

        if (ctx.state === "suspended") {
          await ctx.resume().catch(() => {});
        }

        const source = ctx.createMediaStreamSource(localStreamRef.current!);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        source.connect(analyser);

        const data = new Uint8Array(analyser.frequencyBinCount);

        const tick = async () => {
          if (closed) return;

          if (ctx?.state === "suspended") {
            await ctx.resume().catch(() => {});
          }

          analyser.getByteTimeDomainData(data);

          let sum = 0;
          for (let i = 0; i < data.length; i++) {
            const v = (data[i] - 128) / 128;
            sum += v * v;
          }

          const rms = Math.sqrt(sum / data.length);
          const level = Math.min(1, Math.max(0, (rms - 0.005) * 12));

          onMicLevelChangeRef.current?.(level);

          raf = requestAnimationFrame(tick);
        };

        tick();
      } catch (e) {
        console.error("[local-mic] meter error", e);
      }
    }

    void run();

    return () => {
      closed = true;
      if (raf) cancelAnimationFrame(raf);
      if (ctx) void ctx.close().catch(() => {});
    };
  }, [micReady]);

  useEffect(() => {
    const track = localAudioTrackRef.current;
    if (!track || !micReady) return;

    const onEnded = () => {
      if (localAudioTrackRef.current !== track) return;
      if (micPermissionDeniedRef.current) return;

      debugConsoleLog(
        `[local-mic] track-ended trackId=${compactMediaId(track.id)} ${formatVoiceModeSuffix()}`
      );
      bindMicCaptureState({ hasTrack: false, mutedWithoutTrack: false });
      notifyLocalMicTrackChange(null, "track_ended");
      onStatusChangeRef.current?.("マイクを許可してください");
      localStreamRef.current = null;
      localAudioTrackRef.current = null;
      releaseSessionMic("local_track_ended", sessionId);

      if (
        shouldReleaseMicOnMute({
          policyReleaseMicOnMute: releaseMicOnMutePolicy,
          sessionId,
          deviceId,
          userMuted: getUserMuted(),
        })
      ) {
        bindMicCaptureState({ hasTrack: false, mutedWithoutTrack: true });
        onStatusChangeRef.current?.("");
        return;
      }

      void ensureLocalMicStream({
        reason: "track_ended",
        sessionId,
        deviceId,
        getUserMuted,
        onLocalTrackMutedApplied: (params) =>
          onLocalTrackMutedAppliedRef.current?.(params),
        selectedMicId: selectedMicIdRef.current || undefined,
        onMicReadyChange: (ready) =>
          bindMicCaptureState({
            hasTrack: ready,
            mutedWithoutTrack: false,
          }),
        onStatusChange: (text) => onStatusChangeRef.current?.(text),
        onMicPermissionDenied: syncMicPermissionDenied,
        streamRef: localStreamRef,
        trackRef: localAudioTrackRef,
        showInitialPermissionHint: true,
      }).then((ok) => {
        if (ok) {
          syncSelectedMicFromTrack(localAudioTrackRef.current);
          notifyLocalMicTrackChange(localAudioTrackRef.current, "track_ended_reacquire");
        }
      });
    };

    track.addEventListener("ended", onEnded);
    return () => track.removeEventListener("ended", onEnded);
  }, [
    bindMicCaptureState,
    deviceId,
    micReady,
    sessionId,
    syncSelectedMicFromTrack,
    syncMicPermissionDenied,
    getUserMuted,
    releaseMicOnMutePolicy,
    notifyLocalMicTrackChange,
  ]);

  const prevUserMutedEffectRef = useRef<boolean | null>(null);

  useEffect(() => {
    if (!sessionId) return;

    const muted = userMutedRef.current;
    const prevMuted = prevUserMutedEffectRef.current;
    prevUserMutedEffectRef.current = muted;
    if (prevMuted === null) return;

    if (!muted) {
      markCallMicEverUnmuted(sessionId, deviceId);
    }

    const releaseOnMute = shouldReleaseMicOnMute({
      policyReleaseMicOnMute: releaseMicOnMutePolicy,
      sessionId,
      deviceId,
      userMuted: muted,
    });

    if (releaseOnMute) {
      if (muted) {
        releaseLocalMicCapture({
          sessionId,
          streamRef: localStreamRef,
          trackRef: localAudioTrackRef,
          reason: "user_mute",
        });
        bindMicCaptureState({ hasTrack: false, mutedWithoutTrack: true });
        notifyLocalMicTrackChange(null, "user_mute");
        return;
      }

      debugConsoleLog(
        `[local-mic] ios-acquire-mic-on-unmute reason=user_unmute ${formatVoiceModeSuffix()}`
      );

      if (micPermissionDeniedRef.current) return;

      void ensureLocalMicStream({
        reason: "user_unmute",
        sessionId,
        deviceId,
        getUserMuted,
        onLocalTrackMutedApplied: (params) =>
          onLocalTrackMutedAppliedRef.current?.(params),
        selectedMicId: selectedMicIdRef.current || undefined,
        onMicReadyChange: (ready) =>
          bindMicCaptureState({
            hasTrack: ready,
            mutedWithoutTrack: !ready,
          }),
        onStatusChange: (text) => onStatusChangeRef.current?.(text),
        onMicPermissionDenied: syncMicPermissionDenied,
        streamRef: localStreamRef,
        trackRef: localAudioTrackRef,
        showInitialPermissionHint: true,
      }).then((ok) => {
        if (!ok) return;
        const track = localAudioTrackRef.current;
        if (!track) return;
        applyUserMutedToTrack(track, false, "user_unmute", "useLocalMic");
        onLocalTrackMutedAppliedRef.current?.({
          userMuted: false,
          trackEnabled: track.enabled,
          reason: "user_unmute",
        });
        syncSelectedMicFromTrack(track);
        notifyLocalMicTrackChange(track, "user_unmute");
      });
      return;
    }

    const track = localAudioTrackRef.current;
    if (!track) return;

    applyUserMutedToTrack(track, muted, "userMuted_changed", "useLocalMic");
    onLocalTrackMutedAppliedRef.current?.({
      userMuted: muted,
      trackEnabled: track.enabled,
      reason: "userMuted_changed",
    });
  }, [
    userMuted,
    userMutedRef,
    sessionId,
    deviceId,
    bindMicCaptureState,
    getUserMuted,
    releaseMicOnMutePolicy,
    notifyLocalMicTrackChange,
    syncSelectedMicFromTrack,
    syncMicPermissionDenied,
  ]);

  const retryMicPermission = useCallback(async () => {
    console.log("[mic] retry-start");

    const ok = await ensureLocalMicStream({
      reason: "user_retry",
      sessionId,
      deviceId,
      getUserMuted,
      onLocalTrackMutedApplied: (params) =>
        onLocalTrackMutedAppliedRef.current?.(params),
      userPickedMic: userPickedMicRef.current,
      selectedMicId: selectedMicIdRef.current || undefined,
      onMicReadyChange: (ready) => {
        bindMicCaptureState({
          hasTrack: ready,
          mutedWithoutTrack:
            !ready && effectiveReleaseMicOnMute && getUserMuted(),
        });
        if (ready) {
          notifyLocalMicTrackChange(localAudioTrackRef.current, "user_retry");
        }
      },
      onStatusChange: (text) => {
        onStatusChangeRef.current?.(text);
      },
      onMicPermissionDenied: syncMicPermissionDenied,
      streamRef: localStreamRef,
      trackRef: localAudioTrackRef,
    });

    if (ok) {
      console.log("[mic] ready retry_success");
      syncMicPermissionDenied(false);
      syncSelectedMicFromTrack(localAudioTrackRef.current);
      return true;
    }

    syncMicPermissionDenied(true);
    onStatusChangeRef.current?.(MIC_RETRY_FAILURE_MESSAGE);
    return false;
  }, [
    bindMicCaptureState,
    deviceId,
    effectiveReleaseMicOnMute,
    getUserMuted,
    notifyLocalMicTrackChange,
    sessionId,
    syncMicPermissionDenied,
    syncSelectedMicFromTrack,
  ]);

  const micInteractionReady = effectiveReleaseMicOnMute
    ? micMutedWithoutTrack || micReady
    : micReady;

  return {
    micReady,
    micPermissionDenied,
    micPermissionDeniedRef,
    retryMicPermission,
    micInteractionReady,
    micMutedWithoutTrack,
    audioInputs,
    selectedMicId,
    setSelectedMicId,
    localStreamRef,
    localAudioTrackRef,
  };
}
