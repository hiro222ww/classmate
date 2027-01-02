import { describe, expect, it } from "vitest";
import { lookOf, lookText, parseLook } from "./look";

describe("アイコン", () => {
  it("用意したものだけ通す", () => {
    expect(parseLook("cat-2")).toEqual({ icon: "cat", color: 2 });
    expect(parseLook("girl12-0")).toEqual({ icon: "girl12", color: 0 });
    for (const v of ["boy13-0", "constructor-1", "cat-6", "lion-1", "cat", "https://example.com/a.png", null, 3]) expect(parseLook(v)).toBeNull();
  });
  it("選んでいない人はいつも同じ絵になる", () => {
    expect(lookOf("abc")).toEqual(lookOf("abc", "こわれた値"));
    expect(parseLook(lookText(lookOf("abc")))).toEqual(lookOf("abc"));
  });
});
