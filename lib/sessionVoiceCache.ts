"use client";

import {
  normalizeVoiceTransportSettings,
  type VoiceTransportSettings,
} from "@/lib/voiceTransportMode";

export type CachedVoiceTransport = ReturnType<
  typeof normalizeVoiceTransportSettings
>;

type VoiceSettingsCacheEntry = {
  transport: CachedVoiceTransport;
  voiceEnabled: boolean;
  emergencyMessage: string | null;
};

let activeSessionId = "";
let voiceSettingsCache: VoiceSettingsCacheEntry | null = null;
type CachedIceServer = {
  urls: string | string[];
  username?: string;
  credential?: string;
};

let turnIceServersCache: CachedIceServer[] | null = null;
let turnProviderCache: string | null = null;

export function resetSessionVoiceCache(sessionId: string) {
  const next = String(sessionId ?? "").trim();
  if (!next) return;
  if (next === activeSessionId) return;
  activeSessionId = next;
  voiceSettingsCache = null;
  // TURN credentials are not session-specific; keep them across class hops.
}

export function prefetchTurnIceServers() {
  if (typeof window === "undefined") return;
  if (turnIceServersCache && turnIceServersCache.length > 0) return;
  void fetch("/api/turn", { method: "GET", cache: "no-store" })
    .then(async (res) => {
      if (!res.ok) return;
      const data = await res.json().catch(() => null);
      const iceServers = Array.isArray(data?.ice_servers)
        ? data.ice_servers
        : Array.isArray(data?.iceServers)
          ? data.iceServers
          : null;
      if (!iceServers || iceServers.length === 0) return;
      turnIceServersCache = iceServers;
      turnProviderCache =
        typeof data?.provider === "string" ? data.provider : "unknown";
    })
    .catch(() => {});
}

export function getCachedVoiceTransport(sessionId: string) {
  if (String(sessionId ?? "").trim() !== activeSessionId) return null;
  return voiceSettingsCache;
}

export function setCachedVoiceTransport(
  sessionId: string,
  raw: VoiceTransportSettings & {
    voice_enabled?: boolean;
    emergency_message?: string | null;
  }
) {
  const key = String(sessionId ?? "").trim();
  if (!key) return;
  activeSessionId = key;
  const transport = normalizeVoiceTransportSettings(raw);
  voiceSettingsCache = {
    transport,
    voiceEnabled: raw.voice_enabled !== false,
    emergencyMessage:
      typeof raw.emergency_message === "string"
        ? raw.emergency_message
        : null,
  };
}

export function getCachedTurnIceServers(_sessionId?: string) {
  return turnIceServersCache;
}

export function getCachedTurnProvider(_sessionId?: string) {
  return turnProviderCache;
}

export function setCachedTurnIceServers(
  sessionId: string,
  iceServers: CachedIceServer[],
  provider: string
) {
  const key = String(sessionId ?? "").trim();
  if (!key || iceServers.length === 0) return;
  activeSessionId = key;
  turnIceServersCache = iceServers;
  turnProviderCache = provider;
}
