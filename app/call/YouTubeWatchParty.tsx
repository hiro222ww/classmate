"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { supabase } from "@/lib/supabaseClient";
import {
  buildYouTubeEmbedUrl,
  extractYouTubeId,
} from "@/lib/youtubeUrl";

type Props = {
  sessionId: string;
  deviceId: string;
};

type YoutubeState = {
  session_id: string;
  url: string;
  video_id: string;
  status: "paused";
  playhead_seconds: number;
  updated_by: string | null;
  updated_at: string;
};

type YoutubeBroadcastPayload = {
  kind: "video_change" | "sync_time";
  videoId: string;
  playheadSeconds: number;
  fromDeviceId: string;
  sentAt: number;
};

/**
 * Session-shared YouTube player for the call room.
 * Broadcasts video changes; late joiners load from session_youtube_state.
 * Sync is iframe remount at start= (no IFrame API / no next-video queue).
 */
export default function YouTubeWatchParty({ sessionId, deviceId }: Props) {
  const channelRef = useRef<ReturnType<typeof supabase.channel> | null>(null);
  const stateRef = useRef<YoutubeState | null>(null);
  const lastAppliedRef = useRef("");

  const [input, setInput] = useState("");
  const [state, setState] = useState<YoutubeState | null>(null);
  const [error, setError] = useState("");
  const [iframeKey, setIframeKey] = useState(0);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  const bumpIframe = useCallback(() => {
    setIframeKey((v) => v + 1);
  }, []);

  const saveStateToDb = useCallback(
    async (patch: Partial<YoutubeState>) => {
      if (!sessionId) return;

      const current = stateRef.current;
      const next: YoutubeState = {
        session_id: sessionId,
        url: patch.url ?? current?.url ?? "",
        video_id: patch.video_id ?? current?.video_id ?? "",
        status: "paused",
        playhead_seconds:
          typeof patch.playhead_seconds === "number"
            ? patch.playhead_seconds
            : (current?.playhead_seconds ?? 0),
        updated_by: deviceId,
        updated_at: new Date().toISOString(),
      };

      stateRef.current = next;
      setState(next);

      const { error: dbError } = await supabase
        .from("session_youtube_state")
        .upsert(next, { onConflict: "session_id" });

      if (dbError) {
        console.warn("[youtube] db save failed", dbError);
        // Broadcast still works for peers already in the room.
        setError(
          "共有は送信しましたが、保存に失敗したため後から入った人には届かない場合があります。"
        );
      }
    },
    [sessionId, deviceId]
  );

  const sendYoutubeBroadcast = useCallback(
    async (
      payload: Omit<YoutubeBroadcastPayload, "fromDeviceId" | "sentAt">
    ) => {
      await channelRef.current?.send({
        type: "broadcast",
        event: "youtube-sync",
        payload: {
          ...payload,
          fromDeviceId: deviceId,
          sentAt: Date.now(),
        },
      });
    },
    [deviceId]
  );

  const applyRemoteState = useCallback(
    (payload: YoutubeBroadcastPayload) => {
      if (!payload?.videoId) return;
      if (payload.fromDeviceId === deviceId) return;

      const key = `${payload.fromDeviceId}:${payload.sentAt}`;
      if (lastAppliedRef.current === key) return;
      lastAppliedRef.current = key;

      const next: YoutubeState = {
        session_id: sessionId,
        url: stateRef.current?.url ?? "",
        video_id: payload.videoId,
        status: "paused",
        playhead_seconds: Number(payload.playheadSeconds ?? 0),
        updated_by: payload.fromDeviceId,
        updated_at: new Date().toISOString(),
      };

      stateRef.current = next;
      setState(next);
      bumpIframe();
    },
    [deviceId, sessionId, bumpIframe]
  );

  useEffect(() => {
    if (!sessionId) return;

    let cancelled = false;

    async function load() {
      const { data, error: loadError } = await supabase
        .from("session_youtube_state")
        .select("*")
        .eq("session_id", sessionId)
        .maybeSingle();

      if (cancelled) return;

      if (loadError) {
        console.warn("[youtube] load failed", loadError);
        return;
      }

      if (data) {
        const row = data as YoutubeState;
        if (!row.video_id) return;

        const next: YoutubeState = {
          session_id: sessionId,
          url: row.url ?? "",
          video_id: row.video_id ?? "",
          status: "paused",
          playhead_seconds: Number(row.playhead_seconds ?? 0),
          updated_by: row.updated_by ?? null,
          updated_at: row.updated_at ?? new Date().toISOString(),
        };

        stateRef.current = next;
        setState(next);
        bumpIframe();
      }
    }

    void load();

    const channel = supabase
      .channel(`session-youtube-${sessionId}`)
      .on("broadcast", { event: "youtube-sync" }, ({ payload }) => {
        applyRemoteState(payload as YoutubeBroadcastPayload);
      })
      .subscribe();

    channelRef.current = channel;

    return () => {
      cancelled = true;
      channelRef.current = null;
      void supabase.removeChannel(channel);
    };
  }, [sessionId, applyRemoteState, bumpIframe]);

  async function openUrl() {
    const url = input.trim();
    const videoId = extractYouTubeId(url);

    if (!videoId) {
      setError(
        "YouTubeのURLを認識できません。Shorts / 通常の視聴URL / youtu.be を貼ってください。"
      );
      return;
    }

    setError("");
    setBusy(true);

    try {
      await saveStateToDb({
        url,
        video_id: videoId,
        playhead_seconds: 0,
      });

      bumpIframe();

      await sendYoutubeBroadcast({
        kind: "video_change",
        videoId,
        playheadSeconds: 0,
      });
    } finally {
      setBusy(false);
    }
  }

  async function syncFromSeconds(seconds: number) {
    const current = stateRef.current;
    if (!current?.video_id) return;

    const t = Math.max(0, Math.floor(seconds || 0));
    setError("");
    setBusy(true);

    try {
      await saveStateToDb({
        video_id: current.video_id,
        playhead_seconds: t,
      });

      bumpIframe();

      await sendYoutubeBroadcast({
        kind: "sync_time",
        videoId: current.video_id,
        playheadSeconds: t,
      });
    } finally {
      setBusy(false);
    }
  }

  const currentStartSeconds = Number(state?.playhead_seconds ?? 0);
  const iframeSrc = state?.video_id
    ? buildYouTubeEmbedUrl(state.video_id, currentStartSeconds)
    : "";

  return (
    <section
      className="cm-youtube-watch-party"
      style={{
        height: "100%",
        minHeight: 0,
        display: "grid",
        gridTemplateRows: "auto auto 1fr",
        gap: 10,
        padding: 12,
        overflow: "auto",
      }}
    >
      <div style={{ fontWeight: 900, fontSize: 15 }}>一緒に見る</div>

      <div
        style={{
          display: "flex",
          gap: 8,
          flexWrap: "wrap",
          alignItems: "center",
        }}
      >
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="YouTubeのURLを貼る（Shorts可）"
          aria-label="YouTubeのURL"
          style={{
            flex: 1,
            minWidth: 180,
            border: "1px solid #d1d5db",
            borderRadius: 12,
            padding: "10px 12px",
            fontSize: 14,
          }}
        />

        <button
          type="button"
          onClick={() => void openUrl()}
          disabled={!input.trim() || busy}
          style={{
            padding: "10px 14px",
            borderRadius: 12,
            border: "1px solid #111",
            background: input.trim() && !busy ? "#111" : "#9ca3af",
            color: "#fff",
            fontWeight: 900,
            cursor: input.trim() && !busy ? "pointer" : "not-allowed",
          }}
        >
          {busy ? "共有中…" : "共有"}
        </button>
      </div>

      {error ? (
        <div
          role="alert"
          style={{
            color: "#991b1b",
            fontSize: 13,
            fontWeight: 800,
          }}
        >
          {error}
        </div>
      ) : null}

      {state?.video_id ? (
        <div style={{ display: "grid", gap: 8, minHeight: 0 }}>
          <div
            style={{
              borderRadius: 14,
              overflow: "hidden",
              background: "#000",
              aspectRatio: "16 / 9",
              width: "100%",
              maxHeight: "100%",
            }}
          >
            <iframe
              key={`${state.video_id}-${currentStartSeconds}-${iframeKey}`}
              src={iframeSrc}
              title="YouTube Watch Party"
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
              allowFullScreen
              referrerPolicy="strict-origin-when-cross-origin"
              style={{
                width: "100%",
                height: "100%",
                border: 0,
                display: "block",
              }}
            />
          </div>

          <div
            style={{
              display: "flex",
              gap: 8,
              flexWrap: "wrap",
              alignItems: "center",
            }}
          >
            <button
              type="button"
              onClick={() => void syncFromSeconds(currentStartSeconds)}
              disabled={busy}
              style={syncBtnStyle}
            >
              この位置に同期
            </button>
            <button
              type="button"
              onClick={() => void syncFromSeconds(currentStartSeconds + 10)}
              disabled={busy}
              style={syncBtnStyle}
            >
              +10秒
            </button>
            <button
              type="button"
              onClick={() =>
                void syncFromSeconds(Math.max(0, currentStartSeconds - 10))
              }
              disabled={busy}
              style={syncBtnStyle}
            >
              -10秒
            </button>
            <span style={{ fontSize: 12, fontWeight: 800, color: "#6b7280" }}>
              開始位置: {Math.floor(currentStartSeconds)}秒
            </span>
          </div>
          <p style={{ margin: 0, fontSize: 12, color: "#6b7280" }}>
            各端末で再生ボタンを押してください。自動の同時再生制御はありません。
          </p>
        </div>
      ) : (
        <div
          style={{
            padding: 14,
            borderRadius: 14,
            background: "#f9fafb",
            border: "1px solid #e5e7eb",
            color: "#6b7280",
            fontWeight: 800,
            fontSize: 13,
          }}
        >
          YouTubeのURLを共有すると、同じ動画が全員に表示されます。
        </div>
      )}
    </section>
  );
}

const syncBtnStyle: CSSProperties = {
  padding: "8px 12px",
  borderRadius: 999,
  border: "1px solid #d1d5db",
  background: "#fff",
  fontWeight: 900,
  cursor: "pointer",
};
