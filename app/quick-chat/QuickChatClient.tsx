"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import CallConnectingOverlay from "@/components/CallConnectingOverlay";
import MemberModerationButtons from "@/components/MemberModerationButtons";
import SessionMessages from "@/components/SessionMessages";
import { getDeviceId } from "@/lib/device";
import { buildDeviceAuthHeaders } from "@/lib/fetchCurrentClass";
import { withDev } from "@/lib/withDev";
import { trackFunnelEvent } from "@/lib/funnelEvents";
import {
  anonymousAvatarStyle,
  shouldAutoRematchWhenAlone,
} from "@/lib/quickTalkPolicy";
import { supabase } from "@/lib/supabaseClient";

type Phase = "matching" | "in_call" | "moving";

type Member = {
  device_id: string;
  display_name: string;
  is_in_call?: boolean;
  screen?: string | null;
  last_seen_at?: string | null;
};

const WAIT_POLL_MS = 2000;
const WAIT_HEARTBEAT_MS = 12000;
const ALONE_GRACE_MS = 2500;
const MEMBERS_POLL_MS = 4000;
const ENTRY_MODE = "chat" as const;

function formatElapsed(ms: number) {
  const total = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

function phaseLabel(phase: Phase) {
  if (phase === "matching") return "マッチング中";
  if (phase === "moving") return "移動中";
  return "チャット中";
}

export default function QuickChatClient() {
  const router = useRouter();
  const [deviceId, setDeviceId] = useState("");
  const [phase, setPhase] = useState<Phase>("matching");
  const [sessionId, setSessionId] = useState("");
  const [classId, setClassId] = useState("");
  const [members, setMembers] = useState<Member[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [selectedRemote, setSelectedRemote] = useState<string | null>(null);
  const [callStartedAt, setCallStartedAt] = useState<number | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [matchCount, setMatchCount] = useState(0);
  const [busy, setBusy] = useState(false);

  const generationRef = useRef(0);
  const stoppedRef = useRef(false);
  const matchingRef = useRef(false);
  const sessionIdRef = useRef("");
  const classIdRef = useRef("");
  const waitStartedAtRef = useRef<number | null>(null);
  const lastHadOthersAtRef = useRef<number | null>(null);
  const everHadOthersRef = useRef(false);
  const matchCountRef = useRef(0);

  sessionIdRef.current = sessionId;
  classIdRef.current = classId;

  const applyJoined = useCallback(
    (nextSessionId: string, nextClassId: string, kind: string) => {
      setSessionId(nextSessionId);
      setClassId(nextClassId);
      setPhase("in_call");
      setError(null);
      setCallStartedAt(Date.now());
      lastHadOthersAtRef.current = null;
      everHadOthersRef.current = false;
      matchCountRef.current += 1;
      setMatchCount(matchCountRef.current);
      void trackFunnelEvent({
        eventName: "quick_chat_match_success",
        deviceId,
        sessionId: nextSessionId,
        classId: nextClassId,
        meta: {
          matchKind: kind,
          matchIndex: matchCountRef.current,
          waitMs: waitStartedAtRef.current
            ? Date.now() - waitStartedAtRef.current
            : 0,
        },
      });
      waitStartedAtRef.current = null;
    },
    [deviceId]
  );

  const applyWaiting = useCallback(() => {
    setSessionId("");
    setClassId("");
    setMembers([]);
    setPhase("matching");
    if (!waitStartedAtRef.current) waitStartedAtRef.current = Date.now();
  }, []);

  const startMatch = useCallback(
    async (reason: "first" | "resume") => {
      if (stoppedRef.current || matchingRef.current) return;
      const currentDeviceId = String(getDeviceId() ?? "").trim();
      if (!currentDeviceId) {
        setError("端末を確認できませんでした");
        return;
      }
      matchingRef.current = true;
      const gen = ++generationRef.current;
      setPhase("matching");
      setError(null);
      try {
        void trackFunnelEvent({
          eventName: "quick_chat_match_started",
          deviceId: currentDeviceId,
          meta: { reason },
        });
        waitStartedAtRef.current = Date.now();
        const res = await fetch("/api/quick-talk/match", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            ...(await buildDeviceAuthHeaders(currentDeviceId)),
          },
          body: JSON.stringify({
            deviceId: currentDeviceId,
            entryMode: ENTRY_MODE,
          }),
          cache: "no-store",
        });
        const json = await res.json().catch(() => ({}));
        if (stoppedRef.current || gen !== generationRef.current) return;
        if (!res.ok || !json?.ok) {
          setError(
            String(json?.message ?? "").trim() ||
              (json?.error === "class_slots_limit"
                ? "クラス参加上限に達しています。"
                : "マッチングできませんでした")
          );
          setPhase("matching");
          return;
        }
        if (json.status === "waiting") {
          applyWaiting();
          return;
        }
        applyJoined(String(json.sessionId), String(json.classId), String(json.matchKind ?? ""));
      } catch {
        if (stoppedRef.current || gen !== generationRef.current) return;
        setError("通信エラーが起きました。再試行できます。");
      } finally {
        matchingRef.current = false;
      }
    },
    [applyJoined, applyWaiting]
  );

  const goNext = useCallback(
    async (reason: "next" | "auto_alone") => {
      if (stoppedRef.current || matchingRef.current) return;
      const currentSessionId = sessionIdRef.current;
      const currentClassId = classIdRef.current;
      const currentDeviceId = deviceId || getDeviceId();
      if (!currentDeviceId) return;
      matchingRef.current = true;
      const gen = ++generationRef.current;
      setBusy(true);
      setPhase("moving");
      setSelectedRemote(null);
      try {
        if (currentSessionId) {
          setSessionId("");
          setClassId("");
          setMembers([]);
        }
        const res = await fetch("/api/quick-talk/next", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            ...(await buildDeviceAuthHeaders(currentDeviceId)),
          },
          body: JSON.stringify({
            deviceId: currentDeviceId,
            sessionId: currentSessionId,
            classId: currentClassId,
            reason,
            entryMode: ENTRY_MODE,
          }),
          cache: "no-store",
        });
        const json = await res.json().catch(() => ({}));
        if (stoppedRef.current || gen !== generationRef.current) return;
        if (!res.ok || !json?.ok) {
          applyWaiting();
          setError("次の相手を探しています…");
          return;
        }
        if (json.status === "waiting") {
          applyWaiting();
          return;
        }
        applyJoined(String(json.sessionId), String(json.classId), String(json.matchKind ?? ""));
      } catch {
        if (stoppedRef.current || gen !== generationRef.current) return;
        applyWaiting();
        setError("移動に失敗したので、相手を探し直しています");
      } finally {
        matchingRef.current = false;
        setBusy(false);
      }
    },
    [applyJoined, applyWaiting, deviceId]
  );

  const endCall = useCallback(
    async (cancelled: boolean) => {
      if (stoppedRef.current) return;
      stoppedRef.current = true;
      generationRef.current += 1;
      const currentDeviceId = deviceId || getDeviceId();
      const currentSessionId = sessionIdRef.current;
      const currentClassId = classIdRef.current;
      if (cancelled) {
        void trackFunnelEvent({
          eventName: "quick_chat_match_cancelled",
          deviceId: currentDeviceId,
          meta: {
            waitMs: waitStartedAtRef.current
              ? Date.now() - waitStartedAtRef.current
              : 0,
            matchCount: matchCountRef.current,
          },
        });
      }
      void trackFunnelEvent({
        eventName: "quick_chat_ended",
        deviceId: currentDeviceId,
        sessionId: currentSessionId || undefined,
        classId: currentClassId || undefined,
        meta: {
          durationMs: callStartedAt ? Date.now() - callStartedAt : 0,
          matchCount: matchCountRef.current,
          cancelled,
        },
      });
      try {
        await fetch("/api/quick-talk/cancel", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            deviceId: currentDeviceId,
            sessionId: currentSessionId || undefined,
            classId: currentClassId || undefined,
            entryMode: ENTRY_MODE,
          }),
          cache: "no-store",
          keepalive: true,
        });
      } catch {
        // ignore
      }
      router.replace(withDev("/"));
    },
    [callStartedAt, deviceId, router]
  );

  useEffect(() => {
    const id = String(getDeviceId() ?? "").trim();
    setDeviceId(id);
    void startMatch("first");
    // eslint-disable-next-line react-hooks/exhaustive-deps -- mount once
  }, []);

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (phase !== "matching" || stoppedRef.current) return;
    const currentDeviceId = deviceId || getDeviceId();
    if (!currentDeviceId) return;

    async function pollStatus() {
      if (stoppedRef.current || matchingRef.current || sessionIdRef.current) return;
      try {
        const qs = new URLSearchParams({
          deviceId: currentDeviceId,
          entryMode: ENTRY_MODE,
        });
        const res = await fetch(`/api/quick-talk/status?${qs.toString()}`, {
          cache: "no-store",
        });
        const json = await res.json().catch(() => ({}));
        if (stoppedRef.current || sessionIdRef.current) return;
        if (json?.ok && json.status === "joined" && json.sessionId && json.classId) {
          applyJoined(String(json.sessionId), String(json.classId), "created");
        }
      } catch {
        // keep waiting
      }
    }

    const poll = window.setInterval(() => {
      void pollStatus();
    }, WAIT_POLL_MS);
    const beat = window.setInterval(() => {
      void fetch("/api/quick-talk/heartbeat", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          deviceId: currentDeviceId,
          entryMode: ENTRY_MODE,
        }),
        cache: "no-store",
      }).catch(() => {});
    }, WAIT_HEARTBEAT_MS);
    void pollStatus();
    return () => {
      window.clearInterval(poll);
      window.clearInterval(beat);
    };
  }, [applyJoined, deviceId, phase]);

  const fetchMembers = useCallback(async () => {
    const sid = sessionIdRef.current;
    const cid = classIdRef.current;
    if (!sid || !cid) return;
    try {
      const qs = new URLSearchParams({
        sessionId: sid,
        classId: cid,
        lite: "1",
        fast: "1",
      });
      if (deviceId) qs.set("viewerDeviceId", deviceId);
      const res = await fetch(`/api/session/status?${qs.toString()}`, {
        cache: "no-store",
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.ok) return;
      const incoming = Array.isArray(json.members) ? json.members : [];
      const next: Member[] = incoming
        .map(
          (row: {
            device_id?: string;
            display_name?: string;
            is_in_call?: boolean;
            screen?: string;
            last_seen_at?: string;
          }) => ({
            device_id: String(row.device_id ?? "").trim(),
            display_name: String(row.display_name ?? "").trim() || "参加者",
            is_in_call: row.is_in_call === true,
            screen: row.screen ?? null,
            last_seen_at: row.last_seen_at ?? null,
          })
        )
        .filter((row: Member) => row.device_id);
      setMembers(next);
    } catch {
      // ignore
    }
  }, [deviceId]);

  useEffect(() => {
    if (!sessionId || !classId) return;
    void fetchMembers();
    const poll = window.setInterval(() => {
      void fetchMembers();
    }, MEMBERS_POLL_MS);
    const membersCh = supabase
      .channel(`qc-members-${sessionId}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "session_members",
          filter: `session_id=eq.${sessionId}`,
        },
        () => {
          void fetchMembers();
        }
      )
      .subscribe();
    const presenceCh = supabase
      .channel(`qc-presence-${classId}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "class_presence",
          filter: `class_id=eq.${classId}`,
        },
        () => {
          void fetchMembers();
        }
      )
      .subscribe();
    return () => {
      window.clearInterval(poll);
      void supabase.removeChannel(membersCh);
      void supabase.removeChannel(presenceCh);
    };
  }, [sessionId, classId, fetchMembers]);

  useEffect(() => {
    if (!sessionId || !classId || !deviceId) return;
    let cancelled = false;
    async function publish() {
      if (cancelled || stoppedRef.current) return;
      await fetch("/api/class/presence", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          classId,
          deviceId,
          sessionId,
          screen: "room",
        }),
        cache: "no-store",
      }).catch(() => {});
    }
    void publish();
    const timer = window.setInterval(() => {
      void publish();
    }, 8000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [sessionId, classId, deviceId]);

  const others = useMemo(
    () => members.filter((m) => m.device_id !== deviceId),
    [members, deviceId]
  );

  useEffect(() => {
    if (others.length > 0) {
      everHadOthersRef.current = true;
      lastHadOthersAtRef.current = Date.now();
    }
  }, [others.length]);

  useEffect(() => {
    if (!sessionId || phase === "matching" || phase === "moving") return;
    if (!everHadOthersRef.current) return;
    if (
      !shouldAutoRematchWhenAlone({
        otherMemberCount: others.length,
        userStopped: stoppedRef.current,
        graceElapsed:
          lastHadOthersAtRef.current != null &&
          Date.now() - lastHadOthersAtRef.current >= ALONE_GRACE_MS,
      })
    ) {
      return;
    }
    const timer = window.setTimeout(() => {
      if (stoppedRef.current) return;
      if (others.length > 0) return;
      void goNext("auto_alone");
    }, ALONE_GRACE_MS);
    return () => window.clearTimeout(timer);
  }, [goNext, others.length, phase, sessionId]);

  useEffect(() => {
    const onHide = () => {
      if (stoppedRef.current) return;
      if (sessionIdRef.current) return;
      const id = deviceId || getDeviceId();
      if (!id) return;
      try {
        navigator.sendBeacon(
          "/api/quick-talk/cancel",
          new Blob(
            [JSON.stringify({ deviceId: id, entryMode: ENTRY_MODE })],
            { type: "application/json" }
          )
        );
      } catch {
        // ignore
      }
    };
    window.addEventListener("pagehide", onHide);
    return () => window.removeEventListener("pagehide", onHide);
  }, [deviceId]);

  const overlayLabel = phase === "moving" ? "移動中…" : "";

  const stageMembers = useMemo(() => {
    if (members.length) return members;
    if (!deviceId) return [];
    return [
      {
        device_id: deviceId,
        display_name: "自分",
        is_in_call: false,
        screen: "room",
      },
    ];
  }, [deviceId, members]);

  return (
    <div className="cm-quick-talk-call">
      {overlayLabel ? <CallConnectingOverlay label={overlayLabel} /> : null}

      <header className="cm-quick-talk-call-head">
        <p className="cm-quick-talk-call-kicker">サクッとチャット</p>
        <div className="cm-quick-talk-call-status">
          <span>{phaseLabel(phase)}</span>
          <span>{Math.max(members.length, deviceId ? 1 : 0)}人</span>
          <span>{formatElapsed(callStartedAt ? nowMs - callStartedAt : 0)}</span>
        </div>
        {matchCount > 1 ? (
          <p className="cm-quick-talk-call-sub">{matchCount}回目のマッチ</p>
        ) : null}
      </header>

      <div className="cm-quick-talk-call-stage">
        {phase === "matching" ? (
          <div className="cm-quick-talk-call-wait">
            <div className="cm-quick-talk-pulse" aria-hidden />
            <p>チャット相手を探しています…</p>
            {error ? <p className="cm-quick-talk-call-error">{error}</p> : null}
            <button
              type="button"
              className="cm-quick-talk-text-btn"
              onClick={() => void startMatch("resume")}
            >
              再試行
            </button>
          </div>
        ) : (
          <>
            <ul className="cm-quick-talk-avatars">
              {stageMembers.map((member) => {
                const self = member.device_id === deviceId;
                const style = anonymousAvatarStyle(member.device_id);
                return (
                  <li key={member.device_id}>
                    <button
                      type="button"
                      className="cm-quick-talk-avatar"
                      style={style}
                      onClick={() => {
                        if (!self) setSelectedRemote(member.device_id);
                      }}
                      aria-label={self ? "自分" : "相手"}
                    >
                      <span>{self ? "自分" : "相手"}</span>
                    </button>
                  </li>
                );
              })}
            </ul>

            {sessionId && deviceId ? (
              <SessionMessages
                sessionId={sessionId}
                deviceId={deviceId}
                displayName="自分"
                title="チャット"
              />
            ) : null}
          </>
        )}

        {selectedRemote ? (
          <div className="cm-quick-talk-moderation">
            <p>この相手を通報 / ブロック</p>
            <MemberModerationButtons
              myDeviceId={deviceId}
              targetDeviceId={selectedRemote}
              targetName="相手"
              sessionId={sessionId}
              classId={classId}
            />
            <button
              type="button"
              className="cm-quick-talk-text-btn"
              onClick={() => setSelectedRemote(null)}
            >
              閉じる
            </button>
          </div>
        ) : null}
      </div>

      <footer className="cm-quick-talk-call-dock">
        <button
          type="button"
          className="cm-quick-talk-dock-btn cm-quick-talk-dock-btn--next"
          disabled={busy || !sessionId}
          onClick={() => void goNext("next")}
        >
          次へ
        </button>
        <button
          type="button"
          className="cm-quick-talk-dock-btn cm-quick-talk-dock-btn--end"
          onClick={() => void endCall(phase === "matching")}
        >
          {phase === "matching" ? "キャンセル" : "終了"}
        </button>
      </footer>
    </div>
  );
}
