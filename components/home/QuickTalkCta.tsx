"use client";

import { MatchEntryButton } from "@/components/MatchEntryButton";
import type { AdmissionStatusNotice } from "@/lib/admissionJoinGate";
import { QuickOnlineCount } from "@/components/home/QuickOnlineCount";

type QuickTalkCtaProps = {
  busy?: boolean;
  disabled?: boolean;
  admissionStatusNotice?: AdmissionStatusNotice | null;
  onAdmissionRefresh?: () => void;
  onStart: () => void;
  onlineCount?: number | null;
};

export function QuickTalkCta({
  busy = false,
  disabled = false,
  admissionStatusNotice = null,
  onAdmissionRefresh,
  onStart,
  onlineCount = null,
}: QuickTalkCtaProps) {
  return (
    <section
      id="cm-home-quick-talk"
      className="cm-quick-talk"
      aria-label="サクッと通話"
    >
      <div className="cm-quick-talk-top">
        <div className="cm-quick-talk-banner">
          <span className="cm-quick-talk-glyph" aria-hidden>
            <svg
              width="28"
              height="28"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M12 3a4 4 0 0 1 4 4v2a4 4 0 0 1-8 0V7a4 4 0 0 1 4-4z" />
              <path d="M5 11a7 7 0 0 0 14 0" />
              <path d="M12 18v3" />
              <path d="M8 21h8" />
            </svg>
          </span>
          <div className="cm-quick-talk-copy">
            <h2 className="cm-quick-talk-heading">サクッと通話</h2>
            <p className="cm-quick-talk-desc">知らない誰かと、今すぐ話そう。</p>
            <p className="cm-quick-talk-meta">匿名・最大5人・いつでも次へ</p>
          </div>
        </div>
        <QuickOnlineCount count={onlineCount} />
      </div>

      {admissionStatusNotice ? (
        <div className="cm-quick-talk-status" role="status">
          <p>{admissionStatusNotice.text}</p>
          {admissionStatusNotice.kind === "error" && onAdmissionRefresh ? (
            <button type="button" className="cm-text-btn" onClick={onAdmissionRefresh}>
              更新
            </button>
          ) : null}
        </div>
      ) : null}

      <MatchEntryButton
        mode="voice"
        className="cm-quick-talk-cta"
        onClick={onStart}
        disabled={disabled || busy}
      >
        {busy ? "接続中…" : "今すぐ通話する"}
      </MatchEntryButton>
    </section>
  );
}
