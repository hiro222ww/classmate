import {
  isLiveCallHopJoinable,
  type LiveCallHopCandidate,
} from "@/lib/liveCallHop";
import {
  isQuickTalkClassRow,
  normalizeQuickTalkEntryMode,
  type QuickTalkEntryMode,
} from "@/lib/quickTalkMode";

export function pickQuickTalkLiveCandidates(params: {
  candidates: LiveCallHopCandidate[];
  selfDeviceId?: string | null;
  blockedDeviceIds: string[];
  excludeDeviceIds: string[];
  excludeSessionId?: string | null;
  excludeClassId?: string | null;
  relaxPartnerExcludes?: boolean;
  mode?: QuickTalkEntryMode;
}): LiveCallHopCandidate[] {
  const selfId = String(params.selfDeviceId ?? "").trim();
  const blocked = new Set(
    params.blockedDeviceIds.map((id) => String(id).trim()).filter(Boolean)
  );
  const excludedPeople = new Set(
    params.excludeDeviceIds.map((id) => String(id).trim()).filter(Boolean)
  );
  const excludeSessionId = String(params.excludeSessionId ?? "").trim();
  const excludeClassId = String(params.excludeClassId ?? "").trim();
  const mode = params.mode ? normalizeQuickTalkEntryMode(params.mode) : null;

  return params.candidates.filter((candidate) => {
    if (!isLiveCallHopJoinable(candidate, { expectedEntryMode: mode ?? "voice" })) {
      return false;
    }
    if (mode) {
      const hasClassSignals =
        candidate.topicKey != null ||
        candidate.className != null ||
        candidate.entryMode != null;
      if (
        hasClassSignals &&
        !isQuickTalkClassRow({
          topicKey: candidate.topicKey,
          className: candidate.className,
          entryMode: candidate.entryMode,
          mode,
        })
      ) {
        return false;
      }
    }
    if (excludeSessionId && candidate.sessionId === excludeSessionId) return false;
    if (excludeClassId && candidate.classId === excludeClassId) return false;
    const members = candidate.memberDeviceIds ?? [];
    if (selfId && members.includes(selfId)) return false;
    if (members.some((id) => blocked.has(id))) return false;
    if (!params.relaxPartnerExcludes && members.some((id) => excludedPeople.has(id))) {
      return false;
    }
    return true;
  });
}

export function isQuickTalkCancelledStatus(status: string | null | undefined): boolean {
  return String(status ?? "").trim().toLowerCase() === "cancelled";
}

export function shouldAutoRematchWhenAlone(params: {
  otherMemberCount: number;
  userStopped: boolean;
  graceElapsed: boolean;
}): boolean {
  if (params.userStopped) return false;
  if (!params.graceElapsed) return false;
  return params.otherMemberCount <= 0;
}

export function anonymousAvatarStyle(deviceId: string): {
  background: string;
  color: string;
} {
  const id = String(deviceId ?? "");
  let hash = 0;
  for (let i = 0; i < id.length; i += 1) {
    hash = (hash * 31 + id.charCodeAt(i)) | 0;
  }
  const hues = [12, 28, 198, 262, 152, 320, 48];
  const hue = hues[Math.abs(hash) % hues.length];
  return {
    background: `hsl(${hue} 78% 88%)`,
    color: `hsl(${hue} 38% 28%)`,
  };
}
