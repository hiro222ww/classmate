export type QuickTalkEntryMode = "voice" | "chat";

export const QUICK_TALK_TOPIC_KEY = "quick_talk";
export const QUICK_CHAT_TOPIC_KEY = "quick_chat";

export const QUICK_TALK_CLASS_LABEL = "サクッと通話";
export const QUICK_CHAT_CLASS_LABEL = "サクッとチャット";

/** Queue heartbeat / claim freshness window (ms). */
export const QUICK_TALK_QUEUE_FRESH_MS = 45_000;

export function normalizeQuickTalkEntryMode(
  value: unknown
): QuickTalkEntryMode {
  return String(value ?? "").trim().toLowerCase() === "chat" ? "chat" : "voice";
}

export function quickTalkTopicKey(mode: QuickTalkEntryMode): string {
  return mode === "chat" ? QUICK_CHAT_TOPIC_KEY : QUICK_TALK_TOPIC_KEY;
}

export function quickTalkClassLabel(mode: QuickTalkEntryMode): string {
  return mode === "chat" ? QUICK_CHAT_CLASS_LABEL : QUICK_TALK_CLASS_LABEL;
}

export function quickTalkPresenceScreen(
  mode: QuickTalkEntryMode
): "call" | "room" {
  return mode === "chat" ? "room" : "call";
}

export function quickTalkFunnelPrefix(mode: QuickTalkEntryMode): "quick_talk" | "quick_chat" {
  return mode === "chat" ? "quick_chat" : "quick_talk";
}

/** Identify Quick Talk/Chat sessions (including legacy voice rows without topic_key). */
export function isQuickTalkClassRow(params: {
  topicKey?: string | null;
  className?: string | null;
  sessionTopic?: string | null;
  entryMode?: string | null;
  mode: QuickTalkEntryMode;
}): boolean {
  const topicKey = String(params.topicKey ?? "").trim();
  const entryMode = normalizeQuickTalkEntryMode(params.entryMode ?? "voice");
  if (entryMode !== params.mode) return false;

  const expected = quickTalkTopicKey(params.mode);
  if (topicKey === expected) return true;

  // Legacy voice Quick Talk classes used topic_key null + label in name/topic.
  if (params.mode === "voice" && !topicKey) {
    const name = String(params.className ?? "");
    const sessionTopic = String(params.sessionTopic ?? "");
    return (
      name.startsWith(QUICK_TALK_CLASS_LABEL) ||
      sessionTopic === QUICK_TALK_CLASS_LABEL
    );
  }
  return false;
}
