/** アイコン。用意した絵と色から選ぶ（写真は、本人や他人の顔が出てしまうので受け付けない）。 */
export const ICONS = ["cat", "dog", "bear", "rabbit", "chick", "penguin", "short", "long"] as const;
export type Icon = (typeof ICONS)[number];
export const ICON_LABEL: Record<Icon, string> = {
  cat: "ねこ", dog: "いぬ", bear: "くま", rabbit: "うさぎ", chick: "ひよこ", penguin: "ペンギン", short: "短い髪", long: "長い髪",
};
/** 服の色 */
export const COLORS = ["#17407f", "#c8453b", "#c98f10", "#2e7d6b", "#7a5ea8", "#4b5870"] as const;
export const COLOR_LABEL = ["紺", "赤", "黄", "緑", "紫", "灰"] as const;
export type Look = { icon: Icon; color: number };

export function parseLook(v: unknown): Look | null {
  const m = typeof v === "string" ? /^([a-z]+)-(\d)$/.exec(v) : null;
  const icon = ICONS.find((i) => i === m?.[1]);
  const color = Number(m?.[2]);
  return icon && color < COLORS.length ? { icon, color } : null;
}

export const lookText = (l: Look) => `${l.icon}-${l.color}`;

/** 選んでいない人は、人ごとに決まった動物になる。 */
export function lookOf(id: string, saved?: string | null): Look {
  const l = parseLook(saved);
  if (l) return l;
  let n = 0;
  for (const c of id) n = (n * 31 + c.charCodeAt(0)) >>> 0;
  return { icon: ICONS[n % 6], color: Math.floor(n / 6) % COLORS.length };
}
