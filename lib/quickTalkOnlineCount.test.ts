import { describe, expect, it } from "vitest";
import { normalizeQuickTalkEntryMode } from "@/lib/quickTalkMode";
import { onlineCountIdentityKey } from "@/lib/quickTalkOnlineCount";

describe("quick talk online count helpers", () => {
  it("defaults unknown modes to voice", () => {
    expect(normalizeQuickTalkEntryMode(undefined)).toBe("voice");
    expect(normalizeQuickTalkEntryMode("chat")).toBe("chat");
    expect(normalizeQuickTalkEntryMode("CHAT")).toBe("chat");
  });

  it("prefers user_id identity over device_id", () => {
    expect(
      onlineCountIdentityKey({ deviceId: "dev-a", userId: "user-1" })
    ).toBe("user:user-1");
    expect(
      onlineCountIdentityKey({ deviceId: "dev-b", userId: "user-1" })
    ).toBe("user:user-1");
    expect(onlineCountIdentityKey({ deviceId: "dev-c", userId: null })).toBe(
      "device:dev-c"
    );
    expect(onlineCountIdentityKey({ deviceId: "", userId: "" })).toBe("");
  });

  it("dedupes multi-device users when counting identities", () => {
    const keys = [
      onlineCountIdentityKey({ deviceId: "phone", userId: "u1" }),
      onlineCountIdentityKey({ deviceId: "tablet", userId: "u1" }),
      onlineCountIdentityKey({ deviceId: "anon", userId: null }),
    ];
    expect(new Set(keys).size).toBe(2);
  });
});
