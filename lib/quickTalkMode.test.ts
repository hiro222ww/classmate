import { describe, expect, it } from "vitest";
import {
  isQuickTalkClassRow,
  normalizeQuickTalkEntryMode,
  quickTalkTopicKey,
} from "@/lib/quickTalkMode";

describe("quickTalkMode", () => {
  it("maps topic keys per mode", () => {
    expect(quickTalkTopicKey("voice")).toBe("quick_talk");
    expect(quickTalkTopicKey("chat")).toBe("quick_chat");
  });

  it("recognizes quick talk/chat class rows and rejects random class", () => {
    expect(
      isQuickTalkClassRow({
        mode: "chat",
        topicKey: "quick_chat",
        entryMode: "chat",
      })
    ).toBe(true);
    expect(
      isQuickTalkClassRow({
        mode: "voice",
        topicKey: null,
        className: "サクッと通話 ab12",
        sessionTopic: "サクッと通話",
        entryMode: "voice",
      })
    ).toBe(true);
    expect(
      isQuickTalkClassRow({
        mode: "chat",
        topicKey: null,
        entryMode: "chat",
        className: "フリークラス",
      })
    ).toBe(false);
    expect(normalizeQuickTalkEntryMode("chat")).toBe("chat");
  });
});
