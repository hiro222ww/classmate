import { describe, expect, it } from "vitest";
import { BOARD_TOPICS, NAMES, schoolHours, topicOfDay } from "@/lib/school/config";
import { checkText, NAME_MAX, TOPIC_MAX } from "@/lib/school/moderation";

const jst = (s: string) => new Date(`${s}+09:00`);

describe("放課後の教室", () => {
  it("用意した話題と名前は、そのまま使える長さと内容", () => {
    for (const t of BOARD_TOPICS) expect(checkText(t, TOPIC_MAX).ok, t).toBe(true);
    for (const n of NAMES) expect(checkText(n, NAME_MAX).ok, n).toBe(true);
  });
  it("話題は日本時間の0時に変わる", () => {
    expect(topicOfDay(jst("2027-01-08T23:59:00"))).not.toBe(topicOfDay(jst("2027-01-09T00:00:00")));
  });
  it("開いている時間を日本時間で判定する", () => {
    expect(schoolHours("21-23", jst("2027-01-08T20:59:00"))).toEqual({ open: false, from: 21 });
    expect(schoolHours("21-23", jst("2027-01-08T21:00:00")).open).toBe(true);
    expect(schoolHours("21-23", jst("2027-01-08T23:00:00")).open).toBe(false);
    expect(schoolHours("21-2", jst("2027-01-09T01:30:00")).open).toBe(true);
    expect(schoolHours("", jst("2027-01-08T05:00:00")).open).toBe(true);
  });
  it("学校の話題でよく出る言葉は止めない", () => {
    for (const t of ["駅前のゲーセンに寄ってた", "オンライン授業の世代です", "文化祭でライン作業してた"])
      expect(checkText(t, 200).ok, t).toBe(true);
  });
  it("連絡先と待ち合わせは止める", () => {
    for (const t of ["LINE交換しよ", "インスタ教えて", "今度会おうよ", "090-1234-5678"])
      expect(checkText(t, 200).ok, t).toBe(false);
  });
});
