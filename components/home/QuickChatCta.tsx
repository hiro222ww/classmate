"use client";

import { MatchEntryButton } from "@/components/MatchEntryButton";
import type { AdmissionStatusNotice } from "@/lib/admissionJoinGate";
import { QuickOnlineCount } from "@/components/home/QuickOnlineCount";

type QuickChatCtaProps = {
  busy?: boolean;
  disabled?: boolean;
  admissionStatusNotice?: AdmissionStatusNotice | null;
  onAdmissionRefresh?: () => void;
  onStart: () => void;
  onlineCount?: number | null;
};

export function QuickChatCta({
  busy = false,
  disabled = false,
  admissionStatusNotice = null,
  onAdmissionRefresh,
  onStart,
  onlineCount = null,
}: QuickChatCtaProps) {
  return (
    <section
      id="cm-home-quick-chat"
      className="cm-quick-chat"
      aria-label="サクッとチャット"
    >
      <div className="cm-quick-chat-top">
        <div className="cm-quick-chat-banner">
          <span className="cm-quick-chat-glyph" aria-hidden>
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
              <path d="M21 11.5a8.5 8.5 0 0 1-8.5 8.5H7l-4 3V11.5A8.5 8.5 0 1 1 21 11.5z" />
            </svg>
          </span>
          <div className="cm-quick-chat-copy">
            <h2 className="cm-quick-chat-heading">サクッとチャット</h2>
            <p className="cm-quick-chat-desc">知らない誰かと、気軽にメッセージ。</p>
            <p className="cm-quick-chat-meta">匿名・最大5人・いつでも次へ</p>
          </div>
        </div>
        <QuickOnlineCount count={onlineCount} />
      </div>

      {admissionStatusNotice ? (
        <div className="cm-quick-chat-status" role="status">
          <p>{admissionStatusNotice.text}</p>
          {admissionStatusNotice.kind === "error" && onAdmissionRefresh ? (
            <button type="button" className="cm-text-btn" onClick={onAdmissionRefresh}>
              更新
            </button>
          ) : null}
        </div>
      ) : null}

      <MatchEntryButton
        mode="chat"
        className="cm-quick-chat-cta"
        onClick={onStart}
        disabled={disabled || busy}
      >
        {busy ? "接続中…" : "今すぐチャットする"}
      </MatchEntryButton>
    </section>
  );
}
