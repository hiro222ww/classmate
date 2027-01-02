/** 「空いている席に座る」で誰もいなかったとき、黒板に書いておく話題。日替わり。 */
export const BOARD_TOPICS = [
  "部活、何やってた？",
  "給食で好きだったもの",
  "学生のとき、できなかったこと",
  "席替えの思い出",
  "仕事帰りの寄り道",
  "文化祭、何をやった？",
  "放課後、どこにいた？",
  "修学旅行の夜の話",
  "好きだった先生の話",
  "いまなら受けたい授業",
];

export const NAMES = [
  "はる", "みなと", "ゆう", "あき", "そら", "なお", "れん", "ひろ", "けい", "まい",
  "たく", "しお", "ことり", "さく", "のあ", "みお", "かえで", "あお", "りく", "ちか",
];

/** トップを新しい教室にするか。SCHOOL_HOME="0" のときだけ、以前のホームに戻す。 */
export const schoolHome = () => process.env.SCHOOL_HOME !== "0";

const JST = 9 * 3_600_000;

export function topicOfDay(now: Date): string {
  return BOARD_TOPICS[Math.floor((now.getTime() + JST) / 86_400_000) % BOARD_TOPICS.length];
}

/**
 * 開いている時間。人が少ないうちは時間をそろえて集まってもらう。
 * 環境変数 SCHOOL_HOURS="21-23" のように書く。空なら、いつでも開いている。
 * 残したクラスには、時間外でも入れる。
 */
export function schoolHours(value: string | undefined, now: Date): { open: boolean; from: number | null } {
  const m = /^(\d{1,2})-(\d{1,2})$/.exec((value ?? "").trim());
  if (!m) return { open: true, from: null };
  const from = Number(m[1]);
  const to = Number(m[2]);
  const hour = new Date(now.getTime() + JST).getUTCHours();
  const open = from < to ? hour >= from && hour < to : hour >= from || hour < to;
  return { open, from };
}
