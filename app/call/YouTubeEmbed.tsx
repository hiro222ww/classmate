"use client";

import { buildYouTubeEmbedUrl, extractYouTubeId } from "@/lib/youtubeUrl";

export default function YouTubeEmbed({ url }: { url: string }) {
  const videoId = extractYouTubeId(url);

  if (!videoId) {
    return (
      <div style={{ marginTop: 16, color: "#991b1b", fontWeight: 700 }}>
        YouTubeのURLを認識できません。
      </div>
    );
  }

  return (
    <div style={{ marginTop: 16 }}>
      <iframe
        src={buildYouTubeEmbedUrl(videoId)}
        title="YouTube"
        allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
        allowFullScreen
        referrerPolicy="strict-origin-when-cross-origin"
        style={{
          width: "100%",
          height: 300,
          border: "none",
          borderRadius: 12,
        }}
      />
    </div>
  );
}
