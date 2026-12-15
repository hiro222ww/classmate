import { describe, expect, it } from "vitest";
import {
  isLiveCallHopJoinable,
  rankLiveCallHopCandidates,
  shouldEvictJoinerForCapacity,
  shouldOfferNextLiveCall,
  type LiveCallHopCandidate,
} from "@/lib/liveCallHop";

function candidate(
  partial: Partial<LiveCallHopCandidate> & Pick<LiveCallHopCandidate, "sessionId" | "classId">
): LiveCallHopCandidate {
  return {
    worldKey: "default",
    topicKey: null,
    capacity: 5,
    memberCount: 2,
    inCallCount: 2,
    membersLockedAt: null,
    status: "active",
    entryMode: "voice",
    ...partial,
  };
}

describe("liveCallHop", () => {
  it("offers the next-class button only after others have left", () => {
    expect(
      shouldOfferNextLiveCall({
        selfInCall: true,
        inCallOtherCount: 0,
        everHadRemoteInCall: true,
      })
    ).toBe(true);
    expect(
      shouldOfferNextLiveCall({
        selfInCall: true,
        inCallOtherCount: 0,
        everHadRemoteInCall: false,
      })
    ).toBe(false);
    expect(
      shouldOfferNextLiveCall({
        selfInCall: true,
        inCallOtherCount: 1,
        everHadRemoteInCall: true,
      })
    ).toBe(false);
  });

  it("rejects full, locked, empty, and mismatched entry modes", () => {
    expect(
      isLiveCallHopJoinable(candidate({ sessionId: "s1", classId: "c1", memberCount: 5 }))
    ).toBe(false);
    expect(
      isLiveCallHopJoinable(
        candidate({ sessionId: "s1", classId: "c1", membersLockedAt: "2026-01-01T00:00:00Z" })
      )
    ).toBe(false);
    expect(
      isLiveCallHopJoinable(candidate({ sessionId: "s1", classId: "c1", inCallCount: 0 }))
    ).toBe(false);
    expect(
      isLiveCallHopJoinable(candidate({ sessionId: "s1", classId: "c1", entryMode: "chat" }))
    ).toBe(false);
    expect(
      isLiveCallHopJoinable(
        candidate({ sessionId: "s1", classId: "c1", entryMode: "chat" }),
        { expectedEntryMode: "chat" }
      )
    ).toBe(true);
    expect(
      isLiveCallHopJoinable(
        candidate({ sessionId: "s1", classId: "c1", entryMode: "voice" }),
        { expectedEntryMode: "chat" }
      )
    ).toBe(false);
  });

  it("ranks same-theme in-call rooms first and skips the current class", () => {
    const ranked = rankLiveCallHopCandidates({
      fromSessionId: "from-s",
      fromClassId: "from-c",
      preferredWorldKey: "default",
      preferredTopicKey: "music",
      candidates: [
        candidate({
          sessionId: "from-s",
          classId: "from-c",
          inCallCount: 4,
        }),
        candidate({
          sessionId: "other-emptyish",
          classId: "c-a",
          topicKey: null,
          inCallCount: 1,
          memberCount: 1,
        }),
        candidate({
          sessionId: "music-room",
          classId: "c-b",
          topicKey: "music",
          inCallCount: 2,
          memberCount: 3,
        }),
        candidate({
          sessionId: "full",
          classId: "c-c",
          topicKey: "music",
          memberCount: 5,
          inCallCount: 4,
        }),
      ],
    });
    expect(ranked.map((row) => row.sessionId)).toEqual(["music-room", "other-emptyish"]);
  });

  it("evicts the newest joiner when concurrent joins exceed capacity", () => {
    const members = [
      { deviceId: "a", joinedAt: "2026-01-01T00:00:00.000Z" },
      { deviceId: "b", joinedAt: "2026-01-01T00:00:01.000Z" },
      { deviceId: "c", joinedAt: "2026-01-01T00:00:02.000Z" },
      { deviceId: "d", joinedAt: "2026-01-01T00:00:03.000Z" },
      { deviceId: "e", joinedAt: "2026-01-01T00:00:04.000Z" },
      { deviceId: "f", joinedAt: "2026-01-01T00:00:05.000Z" },
    ];
    expect(
      shouldEvictJoinerForCapacity({ members, selfDeviceId: "f", capacity: 5 })
    ).toBe(true);
    expect(
      shouldEvictJoinerForCapacity({ members, selfDeviceId: "a", capacity: 5 })
    ).toBe(false);
    expect(
      shouldEvictJoinerForCapacity({
        members: members.slice(0, 5),
        selfDeviceId: "e",
        capacity: 5,
      })
    ).toBe(false);
  });
});
