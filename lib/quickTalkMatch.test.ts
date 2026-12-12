import { describe, expect, it } from "vitest";
import {
  isQuickTalkCancelledStatus,
  pickQuickTalkLiveCandidates,
  shouldAutoRematchWhenAlone,
} from "@/lib/quickTalkPolicy";
import type { LiveCallHopCandidate } from "@/lib/liveCallHop";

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
    memberDeviceIds: ["peer-a", "peer-b"],
    ...partial,
  };
}

describe("quickTalkMatch policy", () => {
  it("skips blocked members, previous session, and full rooms", () => {
    const picked = pickQuickTalkLiveCandidates({
      candidates: [
        candidate({
          sessionId: "prev",
          classId: "c-prev",
          memberDeviceIds: ["peer-a"],
        }),
        candidate({
          sessionId: "blocked-room",
          classId: "c-block",
          memberDeviceIds: ["blocked-user"],
          inCallCount: 1,
          memberCount: 1,
        }),
        candidate({
          sessionId: "full",
          classId: "c-full",
          memberCount: 5,
          inCallCount: 4,
          memberDeviceIds: ["a", "b", "c", "d", "e"],
        }),
        candidate({
          sessionId: "open",
          classId: "c-open",
          inCallCount: 2,
          memberCount: 2,
          memberDeviceIds: ["peer-x", "peer-y"],
        }),
      ],
      blockedDeviceIds: ["blocked-user"],
      excludeDeviceIds: ["peer-a"],
      excludeSessionId: "prev",
      excludeClassId: "c-prev",
    });
    expect(picked.map((row) => row.sessionId)).toEqual(["open"]);
  });

  it("relaxes recent-partner excludes but never blocked users", () => {
    const candidates = [
      candidate({
        sessionId: "recent",
        classId: "c-recent",
        memberDeviceIds: ["recent-peer"],
        inCallCount: 1,
        memberCount: 1,
      }),
      candidate({
        sessionId: "blocked",
        classId: "c-block",
        memberDeviceIds: ["blocked-user"],
        inCallCount: 1,
        memberCount: 1,
      }),
    ];
    const strict = pickQuickTalkLiveCandidates({
      candidates,
      blockedDeviceIds: ["blocked-user"],
      excludeDeviceIds: ["recent-peer"],
      relaxPartnerExcludes: false,
    });
    expect(strict).toEqual([]);

    const relaxed = pickQuickTalkLiveCandidates({
      candidates,
      blockedDeviceIds: ["blocked-user"],
      excludeDeviceIds: ["recent-peer"],
      relaxPartnerExcludes: true,
    });
    expect(relaxed.map((row) => row.sessionId)).toEqual(["recent"]);
  });

  it("does not auto-rematch after the user stops or before grace elapses", () => {
    expect(
      shouldAutoRematchWhenAlone({
        otherMemberCount: 0,
        userStopped: false,
        graceElapsed: true,
      })
    ).toBe(true);
    expect(
      shouldAutoRematchWhenAlone({
        otherMemberCount: 0,
        userStopped: true,
        graceElapsed: true,
      })
    ).toBe(false);
    expect(
      shouldAutoRematchWhenAlone({
        otherMemberCount: 0,
        userStopped: false,
        graceElapsed: false,
      })
    ).toBe(false);
    expect(
      shouldAutoRematchWhenAlone({
        otherMemberCount: 1,
        userStopped: false,
        graceElapsed: true,
      })
    ).toBe(false);
  });

  it("treats cancelled queue rows as a stop, not a join", () => {
    expect(isQuickTalkCancelledStatus("cancelled")).toBe(true);
    expect(isQuickTalkCancelledStatus("waiting")).toBe(false);
    expect(isQuickTalkCancelledStatus("matched")).toBe(false);
  });
});
