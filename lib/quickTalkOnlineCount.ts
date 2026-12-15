import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { PRESENCE_FRESH_MS_HOME } from "@/lib/memberPresenceStatus";
import {
  isQuickTalkClassRow,
  normalizeQuickTalkEntryMode,
  quickTalkTopicKey,
  QUICK_TALK_CLASS_LABEL,
  QUICK_TALK_QUEUE_FRESH_MS,
  type QuickTalkEntryMode,
} from "@/lib/quickTalkMode";

export type QuickTalkOnlineCountResult =
  | { ok: true; count: number }
  | { ok: false; error: string };

/**
 * Identity key for online counting:
 * prefer authenticated user_id so multi-device / multi-tab users count once.
 * Anonymous devices fall back to device_id.
 */
export function onlineCountIdentityKey(params: {
  deviceId: string;
  userId?: string | null;
}): string {
  const userId = String(params.userId ?? "").trim();
  if (userId) return `user:${userId}`;
  const deviceId = String(params.deviceId ?? "").trim();
  return deviceId ? `device:${deviceId}` : "";
}

async function mapDevicesToUserIds(
  deviceIds: string[]
): Promise<Map<string, string>> {
  const unique = [...new Set(deviceIds.map((id) => id.trim()).filter(Boolean))];
  const out = new Map<string, string>();
  if (unique.length === 0) return out;

  const [{ data: deviceLinks, error: deviceError }, { data: profiles, error: profileError }] =
    await Promise.all([
      supabaseAdmin
        .from("user_devices")
        .select("device_id,user_id")
        .in("device_id", unique),
      supabaseAdmin
        .from("user_profiles")
        .select("device_id,user_id")
        .in("device_id", unique),
    ]);

  if (deviceError) {
    console.warn(
      "[quick-talk] online-count user_devices failed",
      deviceError.message
    );
  }
  if (profileError) {
    console.warn(
      "[quick-talk] online-count user_profiles failed",
      profileError.message
    );
  }

  for (const row of deviceLinks ?? []) {
    const deviceId = String(row.device_id ?? "").trim();
    const userId = String(row.user_id ?? "").trim();
    if (deviceId && userId) out.set(deviceId, userId);
  }
  for (const row of profiles ?? []) {
    const deviceId = String(row.device_id ?? "").trim();
    const userId = String(row.user_id ?? "").trim();
    if (deviceId && userId && !out.has(deviceId)) out.set(deviceId, userId);
  }
  return out;
}

/**
 * Distinct people currently in the Quick Talk/Chat pool for a mode:
 * waiting/claimed queue (fresh) or fresh presence in a matching QT session.
 * Dedupes by user_id when available, else device_id.
 * Does not invent counts on lookup failure.
 */
export async function getQuickTalkOnlineCount(
  entryMode: QuickTalkEntryMode | string | null | undefined
): Promise<QuickTalkOnlineCountResult> {
  const mode = normalizeQuickTalkEntryMode(entryMode ?? "voice");
  const topicKey = quickTalkTopicKey(mode);
  const queueFreshSince = new Date(
    Date.now() - QUICK_TALK_QUEUE_FRESH_MS
  ).toISOString();
  const presenceFreshSince = new Date(
    Date.now() - PRESENCE_FRESH_MS_HOME
  ).toISOString();

  const deviceIds = new Set<string>();

  const { data: queueRows, error: queueError } = await supabaseAdmin
    .from("quick_talk_queue")
    .select("device_id,status,entry_mode,last_seen_at")
    .eq("entry_mode", mode)
    .in("status", ["waiting", "claimed"])
    .gte("last_seen_at", queueFreshSince);

  if (queueError) {
    console.warn("[quick-talk] online-count queue failed", queueError.message);
    return { ok: false, error: "queue_lookup_failed" };
  }

  for (const row of queueRows ?? []) {
    const deviceId = String(row.device_id ?? "").trim();
    if (deviceId) deviceIds.add(deviceId);
  }

  // Prefer topic_key lookup so random-class sessions are never scanned.
  const { data: qtClasses, error: classesError } = await supabaseAdmin
    .from("classes")
    .select("id,name,topic_key")
    .eq("topic_key", topicKey)
    .limit(100);

  if (classesError) {
    console.warn(
      "[quick-talk] online-count classes failed",
      classesError.message
    );
    return { ok: false, error: "classes_lookup_failed" };
  }

  const classIds = new Set(
    (qtClasses ?? [])
      .map((row) => String(row.id ?? "").trim())
      .filter(Boolean)
  );

  // Legacy voice Quick Talk rows may lack topic_key; include by name prefix only.
  if (mode === "voice") {
    const { data: legacyClasses, error: legacyError } = await supabaseAdmin
      .from("classes")
      .select("id,name,topic_key")
      .is("topic_key", null)
      .ilike("name", `${QUICK_TALK_CLASS_LABEL}%`)
      .limit(50);
    if (legacyError) {
      console.warn(
        "[quick-talk] online-count legacy classes failed",
        legacyError.message
      );
      return { ok: false, error: "classes_lookup_failed" };
    }
    for (const row of legacyClasses ?? []) {
      if (
        !isQuickTalkClassRow({
          topicKey: row.topic_key,
          className: row.name,
          entryMode: "voice",
          mode: "voice",
        })
      ) {
        continue;
      }
      const id = String(row.id ?? "").trim();
      if (id) classIds.add(id);
    }
  }

  const classIdList = [...classIds];

  if (classIdList.length === 0) {
    const userMap = await mapDevicesToUserIds([...deviceIds]);
    const identities = new Set<string>();
    for (const deviceId of deviceIds) {
      const key = onlineCountIdentityKey({
        deviceId,
        userId: userMap.get(deviceId),
      });
      if (key) identities.add(key);
    }
    return { ok: true, count: identities.size };
  }

  const { data: sessions, error: sessionsError } = await supabaseAdmin
    .from("sessions")
    .select("id,class_id,status,entry_mode")
    .in("class_id", classIdList)
    .eq("entry_mode", mode)
    .limit(200);

  if (sessionsError) {
    console.warn(
      "[quick-talk] online-count sessions failed",
      sessionsError.message
    );
    return { ok: false, error: "sessions_lookup_failed" };
  }

  const matchingSessionIds: string[] = [];
  const matchingClassIds = new Set<string>();
  for (const session of sessions ?? []) {
    const status = String(session.status ?? "").trim().toLowerCase();
    if (status === "closed" || status === "expired" || status === "cancelled") {
      continue;
    }
    const sessionId = String(session.id ?? "").trim();
    const classId = String(session.class_id ?? "").trim();
    if (!sessionId || !classId) continue;
    matchingSessionIds.push(sessionId);
    matchingClassIds.add(classId);
  }

  if (matchingSessionIds.length === 0) {
    const userMap = await mapDevicesToUserIds([...deviceIds]);
    const identities = new Set<string>();
    for (const deviceId of deviceIds) {
      const key = onlineCountIdentityKey({
        deviceId,
        userId: userMap.get(deviceId),
      });
      if (key) identities.add(key);
    }
    return { ok: true, count: identities.size };
  }

  const { data: presenceRows, error: presenceError } = await supabaseAdmin
    .from("class_presence")
    .select("class_id,device_id,session_id,last_seen_at")
    .in("class_id", [...matchingClassIds])
    .gte("last_seen_at", presenceFreshSince);

  if (presenceError) {
    console.warn(
      "[quick-talk] online-count presence failed",
      presenceError.message
    );
    return { ok: false, error: "presence_lookup_failed" };
  }

  const matchingSessionSet = new Set(matchingSessionIds);
  for (const row of presenceRows ?? []) {
    const deviceId = String(row.device_id ?? "").trim();
    const sessionId = String(row.session_id ?? "").trim();
    if (!deviceId) continue;
    // Require fresh presence tied to a live QT session — excludes disconnects
    // that still have stale session_members.is_in_call = true.
    if (sessionId && matchingSessionSet.has(sessionId)) {
      deviceIds.add(deviceId);
    }
  }

  const userMap = await mapDevicesToUserIds([...deviceIds]);
  const identities = new Set<string>();
  for (const deviceId of deviceIds) {
    const key = onlineCountIdentityKey({
      deviceId,
      userId: userMap.get(deviceId),
    });
    if (key) identities.add(key);
  }

  return { ok: true, count: identities.size };
}
