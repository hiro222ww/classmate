"use client";

type QuickOnlineCountProps = {
  /** null = fetch failed / hide; number = live count */
  count: number | null;
};

export function QuickOnlineCount({ count }: QuickOnlineCountProps) {
  if (count == null || !Number.isFinite(count) || count < 0) {
    return null;
  }
  const n = Math.floor(count);
  return (
    <p className="cm-quick-online-count" aria-live="polite">
      <span className="cm-quick-online-dot" aria-hidden />
      {n === 0 ? "最初の参加者になろう！" : `${n}人オンライン`}
    </p>
  );
}
