import { describe, expect, it } from "vitest";
import { callingUrl, talkedPost, talkedUrl } from "./share";

describe("Xへの投稿文", () => {
  it("待っている教室のリンクが付く", () => {
    const u = new URL(callingUrl("部活、何やってた？", "https://classmate-room.com/houkago?r=abc"));
    expect(u.searchParams.get("text")).toContain("「部活、何やってた？」の教室で待ってます");
    expect(u.searchParams.get("url")).toBe("https://classmate-room.com/houkago?r=abc");
  });
  it("帰るときは教室のリンクを付けない", () => {
    const u = new URL(talkedUrl({ topic: "席替えの思い出", minutes: 37 }, "https://classmate-room.com"));
    expect(u.searchParams.get("text")).toContain("「席替えの思い出」で37分話した");
    expect(u.searchParams.get("url")).toBe("https://classmate-room.com/houkago");
  });
  it("クラスの教室では、クラスの名前を出さない", () => {
    expect(talkedPost({ topic: null, minutes: 5 })).toBe("クラスメイトと5分話した。\n#放課後チャット");
  });
});
