import { beforeEach, describe, expect, it } from "vitest";
import {
  getCachedTurnIceServers,
  resetSessionVoiceCache,
  setCachedTurnIceServers,
} from "@/lib/sessionVoiceCache";

describe("sessionVoiceCache TURN reuse", () => {
  beforeEach(() => {
    resetSessionVoiceCache("session-a");
    setCachedTurnIceServers(
      "session-a",
      [{ urls: "turn:example.example" }],
      "test"
    );
  });

  it("keeps TURN credentials when the call session changes", () => {
    resetSessionVoiceCache("session-b");
    expect(getCachedTurnIceServers("session-b")).toEqual([
      { urls: "turn:example.example" },
    ]);
    expect(getCachedTurnIceServers("session-a")).toEqual([
      { urls: "turn:example.example" },
    ]);
  });
});
