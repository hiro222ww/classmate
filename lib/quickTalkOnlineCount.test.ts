import { describe, expect, it } from "vitest";
import { normalizeQuickTalkEntryMode } from "@/lib/quickTalkMode";

describe("quick talk online count helpers", () => {
  it("defaults unknown modes to voice", () => {
    expect(normalizeQuickTalkEntryMode(undefined)).toBe("voice");
    expect(normalizeQuickTalkEntryMode("chat")).toBe("chat");
    expect(normalizeQuickTalkEntryMode("CHAT")).toBe("chat");
  });
});
