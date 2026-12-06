import { describe, expect, it } from "vitest";
import {
  buildYouTubeEmbedUrl,
  extractYouTubeId,
} from "@/lib/youtubeUrl";

const ID = "jNQXAC9IVRw"; // known short/embed-friendly sample id shape

describe("extractYouTubeId", () => {
  it("parses watch, shorts, youtu.be, and si= share links", () => {
    expect(extractYouTubeId(`https://www.youtube.com/watch?v=${ID}`)).toBe(ID);
    expect(extractYouTubeId(`https://youtube.com/shorts/${ID}`)).toBe(ID);
    expect(
      extractYouTubeId(`https://www.youtube.com/shorts/${ID}?si=AbCdEfGhIjKlMn`)
    ).toBe(ID);
    expect(extractYouTubeId(`https://youtu.be/${ID}`)).toBe(ID);
    expect(extractYouTubeId(`https://youtu.be/${ID}?si=xyz`)).toBe(ID);
    expect(
      extractYouTubeId(`https://m.youtube.com/watch?v=${ID}&feature=share`)
    ).toBe(ID);
  });

  it("accepts bare ids and rejects junk paths", () => {
    expect(extractYouTubeId(ID)).toBe(ID);
    expect(extractYouTubeId("https://www.youtube.com/watch")).toBeNull();
    expect(extractYouTubeId("https://example.com/watch?v=abcdefghijk")).toBeNull();
    expect(extractYouTubeId("not a url")).toBeNull();
  });

  it("builds embed urls with start offset", () => {
    expect(buildYouTubeEmbedUrl(ID, 12.9)).toContain(`/embed/${ID}?`);
    expect(buildYouTubeEmbedUrl(ID, 12.9)).toContain("start=12");
    expect(buildYouTubeEmbedUrl(ID, 12.9)).toContain("playsinline=1");
  });
});
