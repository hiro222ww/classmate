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
          topicKey: "quick_talk",
          memberDeviceIds: ["peer-a"],
        }),
        candidate({
          sessionId: "blocked-room",
          classId: "c-block",
          topicKey: "quick_talk",
          memberDeviceIds: ["blocked-user"],
          inCallCount: 1,
          memberCount: 1,
        }),
        candidate({
          sessionId: "full",
          classId: "c-full",
          topicKey: "quick_talk",
          memberCount: 5,
          inCallCount: 4,
          memberDeviceIds: ["a", "b", "c", "d", "e"],
        }),
        candidate({
          sessionId: "open",
          classId: "c-open",
          topicKey: "quick_talk",
          inCallCount: 2,
          memberCount: 2,
          memberDeviceIds: ["peer-x", "peer-y"],
        }),
      ],
      blockedDeviceIds: ["blocked-user"],
      excludeDeviceIds: ["peer-a"],
      excludeSessionId: "prev",
      excludeClassId: "c-prev",
      mode: "voice",
    });
    expect(picked.map((row) => row.sessionId)).toEqual(["open"]);
  });

  it("relaxes recent-partner excludes but never blocked users", () => {
    const candidates = [
      candidate({
        sessionId: "recent",
        classId: "c-recent",
        topicKey: "quick_talk",
        memberDeviceIds: ["recent-peer"],
        inCallCount: 1,
        memberCount: 1,
      }),
      candidate({
        sessionId: "blocked",
        classId: "c-block",
        topicKey: "quick_talk",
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
      mode: "voice",
    });
    expect(strict).toEqual([]);

    const relaxed = pickQuickTalkLiveCandidates({
      candidates,
      blockedDeviceIds: ["blocked-user"],
      excludeDeviceIds: ["recent-peer"],
      relaxPartnerExcludes: true,
      mode: "voice",
    });
    expect(relaxed.map((row) => row.sessionId)).toEqual(["recent"]);
  });

  it("keeps only Quick Talk/Chat classes for the requested mode", () => {
    const pickedVoice = pickQuickTalkLiveCandidates({
      candidates: [
        candidate({
          sessionId: "qt",
          classId: "c-qt",
          topicKey: "quick_talk",
          entryMode: "voice",
          inCallCount: 1,
          memberCount: 1,
          memberDeviceIds: ["a"],
        }),
        candidate({
          sessionId: "qc",
          classId: "c-qc",
          topicKey: "quick_chat",
          entryMode: "chat",
          inCallCount: 1,
          memberCount: 1,
          memberDeviceIds: ["b"],
        }),
        candidate({
          sessionId: "random",
          classId: "c-rand",
          topicKey: "music",
          entryMode: "voice",
          className: "音楽",
          inCallCount: 2,
          memberCount: 2,
          memberDeviceIds: ["c", "d"],
        }),
      ],
      blockedDeviceIds: [],
      excludeDeviceIds: [],
      mode: "voice",
    });
    expect(pickedVoice.map((row) => row.sessionId)).toEqual(["qt"]);

    const pickedChat = pickQuickTalkLiveCandidates({
      candidates: [
        candidate({
          sessionId: "qt",
          classId: "c-qt",
          topicKey: "quick_talk",
          entryMode: "voice",
          inCallCount: 1,
          memberCount: 1,
          memberDeviceIds: ["a"],
        }),
        candidate({
          sessionId: "qc",
          classId: "c-qc",
          topicKey: "quick_chat",
          entryMode: "chat",
          inCallCount: 1,
          memberCount: 1,
          memberDeviceIds: ["b"],
        }),
      ],
      blockedDeviceIds: [],
      excludeDeviceIds: [],
      mode: "chat",
    });
    expect(pickedChat.map((row) => row.sessionId)).toEqual(["qc"]);
  });

  it("accepts legacy voice Quick Talk rows without topic_key", () => {
    const picked = pickQuickTalkLiveCandidates({
      candidates: [
        candidate({
          sessionId: "legacy",
          classId: "c-legacy",
          topicKey: null,
          className: "サクッと通話 ab12",
          entryMode: "voice",
          inCallCount: 1,
          memberCount: 1,
          memberDeviceIds: ["a"],
        }),
      ],
      blockedDeviceIds: [],
      excludeDeviceIds: [],
      mode: "voice",
    });
    expect(picked.map((row) => row.sessionId)).toEqual(["legacy"]);
  });

  it("rejects voice rooms with null topic that are not Quick Talk", () => {
    const picked = pickQuickTalkLiveCandidates({
      candidates: [
        candidate({
          sessionId: "rand-null",
          classId: "c-rand-null",
          topicKey: null,
          className: "雑談ルーム",
          entryMode: "voice",
          inCallCount: 2,
          memberCount: 2,
          memberDeviceIds: ["a", "b"],
        }),
      ],
      blockedDeviceIds: [],
      excludeDeviceIds: [],
      mode: "voice",
    });
    expect(picked).toEqual([]);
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
