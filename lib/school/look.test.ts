import { describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import { GROUPS, isAnimal, lookOf, lookText, parseLook } from "./look";

describe("アイコン", () => {
  it("並べた顔は、番号が重ならず、画像がある", () => {
    const ids = GROUPS.flatMap((g) => g.icons.map((i) => i.id));
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) {
      expect(`${id}-0`).toMatch(/^[a-z0-9]{1,12}-[0-9]$/);
      if (!isAnimal(id)) expect(existsSync(`public/faces/${id}.webp`), id).toBe(true);
    }
  });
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
