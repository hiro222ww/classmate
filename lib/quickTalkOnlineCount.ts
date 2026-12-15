import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { PRESENCE_FRESH_MS_HOME } from "@/lib/memberPresenceStatus";
import {
  isQuickTalkClassRow,
  normalizeQuickTalkEntryMode,
  QUICK_TALK_QUEUE_FRESH_MS,
  type QuickTalkEntryMode,
} from "@/lib/quickTalkMode";

export type QuickTalkOnlineCountResult =
  | { ok: true; count: number }
  | { ok: false; error: string };

/**
 * Distinct devices currently in the Quick Talk/Chat pool for a mode:
 * waiting/claimed queue (fresh) or in a matching Quick Talk/Chat session.
 * Does not invent counts on lookup failure.
 */
export async function getQuickTalkOnlineCount(
  entryMode: QuickTalkEntryMode | string | null | undefined
): Promise<QuickTalkOnlineCountResult> {
  const mode = normalizeQuickTalkEntryMode(entryMode ?? "voice");
  const queueFreshSince = new Date(
    Date.now() - QUICK_TALK_QUEUE_FRESH_MS
  ).toISOString();
  const presenceFreshSince = new Date(
    Date.now() - PRESENCE_FRESH_MS_HOME
  ).toISOString();

  const devices = new Set<string>();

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
    if (!deviceId) continue;
    devices.add(deviceId);
  }

  const { data: sessions, error: sessionsError } = await supabaseAdmin
    .from("sessions")
    .select("id,class_id,status,entry_mode,topic")
    .eq("entry_mode", mode)
    .limit(200);

  if (sessionsError) {
    console.warn(
      "[quick-talk] online-count sessions failed",
      sessionsError.message
    );
    return { ok: false, error: "sessions_lookup_failed" };
  }

  const sessionRows = (sessions ?? []).filter((row) => {
    const status = String(row.status ?? "").trim().toLowerCase();
    return status !== "closed" && status !== "expired" && status !== "cancelled";
  });
  if (sessionRows.length === 0) {
    return { ok: true, count: devices.size };
  }

  const classIds = [
    ...new Set(
      sessionRows
        .map((row) => String(row.class_id ?? "").trim())
        .filter(Boolean)
    ),
  ];
  const { data: classes, error: classesError } = classIds.length
    ? await supabaseAdmin
        .from("classes")
        .select("id,name,topic_key")
        .in("id", classIds)
    : { data: [] as Array<{ id: string; name?: string | null; topic_key?: string | null }>, error: null };

  if (classesError) {
    console.warn(
      "[quick-talk] online-count classes failed",
      classesError.message
    );
    return { ok: false, error: "classes_lookup_failed" };
  }

  const classMeta = new Map(
    (classes ?? []).map((row) => [
      String(row.id),
      {
        name: row.name ? String(row.name) : null,
        topicKey: row.topic_key ? String(row.topic_key) : null,
      },
    ])
  );

  const matchingSessionIds: string[] = [];
  const matchingClassIds = new Set<string>();
  for (const session of sessionRows) {
    const sessionId = String(session.id ?? "").trim();
    const classId = String(session.class_id ?? "").trim();
    if (!sessionId || !classId) continue;
    const meta = classMeta.get(classId);
    if (
      !isQuickTalkClassRow({
        topicKey: meta?.topicKey ?? null,
        className: meta?.name ?? null,
        sessionTopic: session.topic,
        entryMode: session.entry_mode ?? mode,
        mode,
      })
    ) {
      continue;
    }
    matchingSessionIds.push(sessionId);
    matchingClassIds.add(classId);
  }

  if (matchingSessionIds.length === 0) {
    return { ok: true, count: devices.size };
  }

  const { data: members, error: membersError } = await supabaseAdmin
    .from("session_members")
    .select("session_id,device_id,is_in_call")
    .in("session_id", matchingSessionIds);

  if (membersError) {
    console.warn(
      "[quick-talk] online-count members failed",
      membersError.message
    );
    return { ok: false, error: "members_lookup_failed" };
  }

  const { data: presenceRows, error: presenceError } = matchingClassIds.size
    ? await supabaseAdmin
        .from("class_presence")
        .select("class_id,device_id,last_seen_at")
        .in("class_id", [...matchingClassIds])
        .gte("last_seen_at", presenceFreshSince)
    : { data: [] as Array<{ class_id?: string; device_id?: string }>, error: null };

  if (presenceError) {
    console.warn(
      "[quick-talk] online-count presence failed",
      presenceError.message
    );
    return { ok: false, error: "presence_lookup_failed" };
  }

  const freshPresenceByClass = new Map<string, Set<string>>();
  for (const row of presenceRows ?? []) {
    const classId = String(row.class_id ?? "").trim();
    const deviceId = String(row.device_id ?? "").trim();
    if (!classId || !deviceId) continue;
    const set = freshPresenceByClass.get(classId) ?? new Set<string>();
    set.add(deviceId);
    freshPresenceByClass.set(classId, set);
  }

  const sessionClass = new Map(
    matchingSessionIds.map((sessionId) => {
      const row = sessionRows.find((s) => String(s.id) === sessionId);
      return [sessionId, String(row?.class_id ?? "").trim()] as const;
    })
  );

  for (const member of members ?? []) {
    const deviceId = String(member.device_id ?? "").trim();
    const sessionId = String(member.session_id ?? "").trim();
    if (!deviceId || !sessionId) continue;
    const classId = sessionClass.get(sessionId) ?? "";
    const inCall = member.is_in_call === true;
    const freshPresence =
      classId !== "" &&
      (freshPresenceByClass.get(classId)?.has(deviceId) ?? false);
    if (inCall || freshPresence) {
      devices.add(deviceId);
    }
  }

  return { ok: true, count: devices.size };
}
