export const LIVE_CALL_MAX_CAPACITY = 5;

export type LiveCallHopCandidate = {
  sessionId: string;
  classId: string;
  worldKey: string | null;
  topicKey: string | null;
  className?: string | null;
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

export function isLiveCallHopJoinable(
  candidate: LiveCallHopCandidate,
  options?: { expectedEntryMode?: string | null }
): boolean {
  const status = String(candidate.status ?? "").trim().toLowerCase();
  const entryMode = String(candidate.entryMode ?? "voice").trim().toLowerCase() || "voice";
  const expected =
    String(options?.expectedEntryMode ?? "voice").trim().toLowerCase() || "voice";
  const capacity = Math.max(
    1,
    Math.min(LIVE_CALL_MAX_CAPACITY, Math.floor(Number(candidate.capacity) || LIVE_CALL_MAX_CAPACITY))
  );
  if (entryMode !== expected) return false;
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
  expectedEntryMode?: string | null;
}): LiveCallHopCandidate[] {
  const fromSessionId = String(params.fromSessionId ?? "").trim();
  const fromClassId = String(params.fromClassId ?? "").trim();
  const expectedEntryMode = params.expectedEntryMode ?? "voice";
  return params.candidates
    .filter((candidate) => {
      if (String(candidate.sessionId ?? "").trim() === fromSessionId) return false;
      if (String(candidate.classId ?? "").trim() === fromClassId) return false;
      return isLiveCallHopJoinable(candidate, { expectedEntryMode });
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

/** After a concurrent join, evict the newest members past capacity. */
export function shouldEvictJoinerForCapacity(params: {
  members: Array<{ deviceId: string; joinedAt?: string | null }>;
  selfDeviceId: string;
  capacity: number;
}): boolean {
  const selfId = String(params.selfDeviceId ?? "").trim();
  const capacity = Math.max(
    1,
    Math.min(
      LIVE_CALL_MAX_CAPACITY,
      Math.floor(Number(params.capacity) || LIVE_CALL_MAX_CAPACITY)
    )
  );
  const unique = new Map<string, string>();
  for (const row of params.members) {
    const id = String(row.deviceId ?? "").trim();
    if (!id) continue;
    const joinedAt = String(row.joinedAt ?? "").trim();
    const prev = unique.get(id);
    if (!prev || joinedAt < prev) unique.set(id, joinedAt);
  }
  if (!unique.has(selfId)) return false;
  if (unique.size <= capacity) return false;
  const ordered = [...unique.entries()].sort((a, b) => {
    if (a[1] !== b[1]) return a[1].localeCompare(b[1]);
    return a[0].localeCompare(b[0]);
  });
  const index = ordered.findIndex(([id]) => id === selfId);
  return index >= capacity;
}
