/** アイコン。用意した絵と色から選ぶ（写真は、本人や他人の顔が出てしまうので受け付けない）。 */
const HAIR = [
  ["ふわふわの茶色い髪", "黒いマッシュ", "明るい金髪", "紫の髪とほくろ", "赤い髪", "青緑の髪", "銀髪", "丸めがね", "ピンクの髪の笑顔", "茶髪とそばかす", "青い髪のウインク", "緑の髪とばんそうこう"],
  ["ふわふわの茶色い髪", "黒いボブ", "金髪のふたつ結び", "紫の髪とほくろ", "赤い髪", "青緑の髪", "銀髪", "丸めがねとおだんご", "ピンクのおだんご", "三つ編みとそばかす", "青いポニーテール", "緑の髪とばんそうこう"],
];
const ANIMALS = { cat: "ねこ", dog: "いぬ", bear: "くま", rabbit: "うさぎ", chick: "ひよこ", penguin: "ペンギン" };
export type Animal = keyof typeof ANIMALS;
/** 絵の番号。boy1〜12 と girl1〜12 は public/faces の画像、動物はその場で描く。 */
export const GROUPS: { name: string; icons: { id: string; label: string }[] }[] = [
  { name: "男性", icons: HAIR[0].map((label, i) => ({ id: `boy${i + 1}`, label })) },
  { name: "女性", icons: HAIR[1].map((label, i) => ({ id: `girl${i + 1}`, label })) },
  { name: "どうぶつ", icons: Object.entries(ANIMALS).map(([id, label]) => ({ id, label })) },
];
const ALL = new Set(GROUPS.flatMap((g) => g.icons.map((i) => i.id)));
export const isAnimal = (id: string): id is Animal => id in ANIMALS;
/** 服の色 */
export const COLORS = ["#17407f", "#c8453b", "#c98f10", "#2e7d6b", "#7a5ea8", "#4b5870"] as const;
export const COLOR_LABEL = ["紺", "赤", "黄", "緑", "紫", "灰"] as const;
export type Look = { icon: string; color: number };

export function parseLook(v: unknown): Look | null {
  const m = typeof v === "string" ? /^([a-z0-9]+)-(\d)$/.exec(v) : null;
  const icon = m?.[1] ?? "";
  const color = Number(m?.[2]);
  return ALL.has(icon) && color < COLORS.length ? { icon, color } : null;
}

export const lookText = (l: Look) => `${l.icon}-${l.color}`;

/** 選んでいない人は、人ごとに決まった動物になる。 */
export function lookOf(id: string, saved?: string | null): Look {
  const l = parseLook(saved);
  if (l) return l;
  let n = 0;
  for (const c of id) n = (n * 31 + c.charCodeAt(0)) >>> 0;
  return { icon: GROUPS[2].icons[n % 6].id, color: Math.floor(n / 6) % COLORS.length };
}
