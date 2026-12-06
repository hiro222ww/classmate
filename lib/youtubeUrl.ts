/** YouTube video id is typically 11 chars from [A-Za-z0-9_-]. */
const YOUTUBE_ID_RE = /^[\w-]{11}$/;

function firstPathSegment(pathname: string, prefix: string): string {
  if (!pathname.startsWith(prefix)) return "";
  const rest = pathname.slice(prefix.length);
  return rest.split("/").filter(Boolean)[0] ?? "";
}

function normalizeHost(hostname: string): string {
  return hostname.replace(/^www\./i, "").toLowerCase();
}

/**
 * Extract an 11-char YouTube video id from common share URLs.
 * Supports watch / shorts / embed / live / youtu.be and ignores `si=` etc.
 */
export function extractYouTubeId(input: string): string | null {
  const raw = String(input ?? "").trim();
  if (!raw) return null;

  if (YOUTUBE_ID_RE.test(raw)) return raw;

  try {
    const withScheme = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
    const u = new URL(withScheme);
    const host = normalizeHost(u.hostname);

    if (host === "youtu.be") {
      const id = firstPathSegment(u.pathname, "/") || u.pathname.replace(/^\//, "");
      return YOUTUBE_ID_RE.test(id) ? id : null;
    }

    const isYouTubeHost =
      host === "youtube.com" ||
      host === "m.youtube.com" ||
      host === "music.youtube.com" ||
      host === "youtube-nocookie.com";

    if (!isYouTubeHost) return null;

    const fromV = u.searchParams.get("v");
    if (fromV && YOUTUBE_ID_RE.test(fromV)) return fromV;

    for (const prefix of ["/shorts/", "/embed/", "/live/", "/v/"]) {
      const id = firstPathSegment(u.pathname, prefix);
      if (YOUTUBE_ID_RE.test(id)) return id;
    }

    return null;
  } catch {
    return null;
  }
}

export function buildYouTubeEmbedUrl(
  videoId: string,
  startSeconds = 0
): string {
  const start = Math.max(0, Math.floor(startSeconds || 0));
  const params = new URLSearchParams({
    start: String(start),
    autoplay: "0",
    playsinline: "1",
    rel: "0",
    modestbranding: "1",
    iv_load_policy: "3",
  });
  return `https://www.youtube.com/embed/${videoId}?${params.toString()}`;
}

export function isLikelyYouTubeVideoId(value: string): boolean {
  return YOUTUBE_ID_RE.test(String(value ?? "").trim());
}
