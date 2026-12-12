export const LIVE_CALL_MAX_CAPACITY = 5;

export type LiveCallHopCandidate = {
  sessionId: string;
  classId: string;
  worldKey: string | null;
  topicKey: string | null;
  capacity: number;
  memberCount: number;
  inCallCount: number;
  membersLockedAt: string | null;
  status: string;
  entryMode: string | null;
  memberDeviceIds?: string[];
};

function normalizeKey(value: string | null | undefined): string {
  const raw = String(value ?? "").trim().toLowerCase();
  if (!raw || raw === "free" || raw === "default") return "";
  return raw;
}

export function isLiveCallHopJoinable(candidate: LiveCallHopCandidate): boolean {
  const status = String(candidate.status ?? "").trim().toLowerCase();
  const entryMode = String(candidate.entryMode ?? "voice").trim().toLowerCase();
  const capacity = Math.max(
    1,
    Math.min(LIVE_CALL_MAX_CAPACITY, Math.floor(Number(candidate.capacity) || LIVE_CALL_MAX_CAPACITY))
  );
  if (entryMode === "chat") return false;
  if (status === "closed" || status === "expired" || status === "cancelled") {
    return false;
  }
  if (candidate.membersLockedAt) return false;
  if (candidate.inCallCount < 1) return false;
  if (candidate.memberCount >= capacity) return false;
  if (candidate.inCallCount >= capacity) return false;
  return true;
}

function themeScore(
  candidate: LiveCallHopCandidate,
  preferredWorldKey: string | null,
  preferredTopicKey: string | null
): number {
  let score = 0;
  if (
    normalizeKey(candidate.worldKey) &&
    normalizeKey(candidate.worldKey) === normalizeKey(preferredWorldKey)
  ) {
    score += 2;
  }
  if (
    normalizeKey(candidate.topicKey) === normalizeKey(preferredTopicKey)
  ) {
    score += 3;
  }
  return score;
}

export function rankLiveCallHopCandidates(params: {
  candidates: LiveCallHopCandidate[];
  fromSessionId: string;
  fromClassId: string;
  preferredWorldKey?: string | null;
  preferredTopicKey?: string | null;
}): LiveCallHopCandidate[] {
  const fromSessionId = String(params.fromSessionId ?? "").trim();
  const fromClassId = String(params.fromClassId ?? "").trim();
  return params.candidates
    .filter((candidate) => {
      if (String(candidate.sessionId ?? "").trim() === fromSessionId) return false;
      if (String(candidate.classId ?? "").trim() === fromClassId) return false;
      return isLiveCallHopJoinable(candidate);
    })
    .sort((a, b) => {
      const themeA = themeScore(
        a,
        params.preferredWorldKey ?? null,
        params.preferredTopicKey ?? null
      );
      const themeB = themeScore(
        b,
        params.preferredWorldKey ?? null,
        params.preferredTopicKey ?? null
      );
      if (themeA !== themeB) return themeB - themeA;
      if (a.inCallCount !== b.inCallCount) return b.inCallCount - a.inCallCount;
      return a.memberCount - b.memberCount;
    });
}

export function shouldOfferNextLiveCall(params: {
  selfInCall: boolean;
  inCallOtherCount: number;
  everHadRemoteInCall: boolean;
}): boolean {
  return (
    params.selfInCall &&
    params.everHadRemoteInCall &&
    params.inCallOtherCount <= 0
  );
}
