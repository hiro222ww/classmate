import { contactRiskWarningMessage, scanContactRisk } from "@/lib/contentModeration";

export const MESSAGE_MAX = 200;
export const TOPIC_MAX = 24;
export const NAME_MAX = 10;

/** 公開の一言と会話の両方で止める言葉。最小限なので、運用しながら足す。 */
const NG = /死ね|殺す|殺し(?:て|に)|自殺しろ|セックス|ちんこ|まんこ|オナニー|エロ通話|裏垢|パパ活|援交/i;

/** 「オンライン」「駅前のパン屋」など、普通の雑談まで連絡先扱いしない。 */
function withoutHarmlessWords(text: string) {
  return text.replace(/オンライン|ライン作業|ガイドライン|デッドライン|ラインナップ|駅前|マンション|アパート/g, "");
}

export function checkText(
  raw: unknown,
  max: number
): { ok: true; text: string } | { ok: false; message: string } {
  const text = String(raw ?? "").replace(/\s+/g, " ").trim();
  // 全角英数などでのすり抜けを防ぐため、判定だけ正規化した文で行う（送るのは元の文）
  const probe = text.normalize("NFKC");
  if (!text) return { ok: false, message: "文字を入力してください。" };
  if (Array.from(text).length > max) {
    return { ok: false, message: `${max}文字までにしてください。` };
  }
  if (NG.test(probe)) return { ok: false, message: "この言葉は送れません。" };
  const hits = scanContactRisk(withoutHarmlessWords(probe));
  if (hits.length > 0) return { ok: false, message: contactRiskWarningMessage(hits) };
  return { ok: true, text };
}
