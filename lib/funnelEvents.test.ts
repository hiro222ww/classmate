import { describe, expect, it } from "vitest";
import { FUNNEL_EVENT_NAMES, isFunnelEventName } from "@/lib/funnelEvents";

describe("funnelEvents", () => {
  it("accepts quick talk analytics names alongside random-call events", () => {
    expect(isFunnelEventName("talk_cta_clicked")).toBe(true);
    expect(isFunnelEventName("quick_talk_cta_clicked")).toBe(true);
    expect(isFunnelEventName("quick_talk_match_joined_existing")).toBe(true);
    expect(isFunnelEventName("quick_talk_next_clicked")).toBe(true);
    expect(FUNNEL_EVENT_NAMES).toContain("quick_talk_audio_connected");
  });
});
