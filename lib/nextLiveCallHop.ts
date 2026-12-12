import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { PRESENCE_FRESH_MS_HOME } from "@/lib/memberPresenceStatus";
import { ensureClassSessionMembership } from "@/lib/ensureClassSessionMembership";
import { closeEmptySessionIfNeeded } from "@/lib/sessionLifecycle";
import { upsertClassPresenceGuarded } from "@/lib/presenceRoomUpsert";
import { isJoinAllowedDeviceId } from "@/lib/deviceIdValidation";
import {
  rankLiveCallHopCandidates,
  type LiveCallHopCandidate,
} from "@/lib/liveCallHop";

type SourceSnapshot = {
  sessionId: string;
  classId: string;
  displayName: string;
  worldKey: string | null;
  topicKey: string | null;
};

function tail(value: string) {
  const id = String(value ?? "").trim();
  return id ? id.slice(-6) : "-";
}

async function loadSource(
  sessionId: string,
  classId: string,
  deviceId: string
): Promise<SourceSnapshot | null> {
  const { data: member } = await supabaseAdmin
    .from("session_members")
    .select("device_id,display_name,session_id")
    .eq("session_id", sessionId)
    .eq("device_id", deviceId)
    .maybeSingle();
  if (!member) return null;

  const { data: classRow } = await supabaseAdmin
    .from("classes")
    .select("id,world_key,topic_key")
    .eq("id", classId)
    .maybeSingle();

  return {
    sessionId,
    classId,
    displayName: String(member.display_name ?? "").trim() || "参加者",
    worldKey: classRow?.world_key ? String(classRow.world_key) : null,
    topicKey: classRow?.topic_key ? String(classRow.topic_key) : null,
  };
}

async function loadLiveCandidates(
  fromSessionId: string,
  fromClassId: string,
  preferredWorldKey: string | null,
  preferredTopicKey: string | null
): Promise<LiveCallHopCandidate[]> {
  const freshSince = new Date(Date.now() - PRESENCE_FRESH_MS_HOME).toISOString();
  const { data: presenceRows, error: presenceError } = await supabaseAdmin
    .from("class_presence")
    .select("class_id,device_id,session_id,screen,last_seen_at")
    .eq("screen", "call")
    .gte("last_seen_at", freshSince)
    .neq("session_id", fromSessionId)
    .limit(80);

  if (presenceError || !presenceRows?.length) return [];

  const bySession = new Map<string, Set<string>>();
  const classBySession = new Map<string, string>();
  for (const row of presenceRows) {
    const sessionId = String(row.session_id ?? "").trim();
    const classId = String(row.class_id ?? "").trim();
    const deviceId = String(row.device_id ?? "").trim();
    if (!sessionId || !classId || !deviceId) continue;
    if (classId === fromClassId) continue;
    const set = bySession.get(sessionId) ?? new Set<string>();
    set.add(deviceId);
    bySession.set(sessionId, set);
    classBySession.set(sessionId, classId);
  }

  const sessionIds = [...bySession.keys()];
  if (sessionIds.length === 0) return [];

  const { data: sessions } = await supabaseAdmin
    .from("sessions")
    .select("id,class_id,status,capacity,members_locked_at,entry_mode")
    .in("id", sessionIds);

  const classIds = [
    ...new Set((sessions ?? []).map((row) => String(row.class_id ?? "").trim()).filter(Boolean)),
  ];
  const { data: classes } = classIds.length
    ? await supabaseAdmin
        .from("classes")
        .select("id,world_key,topic_key")
        .in("id", classIds)
    : { data: [] as Array<{ id: string; world_key?: string | null; topic_key?: string | null }> };

  const classMeta = new Map(
    (classes ?? []).map((row) => [
      String(row.id),
      {
        worldKey: row.world_key ? String(row.world_key) : null,
        topicKey: row.topic_key ? String(row.topic_key) : null,
      },
    ])
  );

  const membersBySession = new Map<string, number>();
  const { data: memberRows } = await supabaseAdmin
    .from("session_members")
    .select("session_id,device_id")
    .in("session_id", sessionIds);
  for (const row of memberRows ?? []) {
    const sessionId = String(row.session_id ?? "").trim();
    if (!sessionId) continue;
    membersBySession.set(sessionId, (membersBySession.get(sessionId) ?? 0) + 1);
  }

  const candidates: LiveCallHopCandidate[] = [];
  for (const session of sessions ?? []) {
    const sessionId = String(session.id ?? "").trim();
    const classId = String(session.class_id ?? classBySession.get(sessionId) ?? "").trim();
    if (!sessionId || !classId) continue;
    const meta = classMeta.get(classId);
    candidates.push({
      sessionId,
      classId,
      worldKey: meta?.worldKey ?? null,
      topicKey: meta?.topicKey ?? null,
      capacity: Number(session.capacity ?? 5) || 5,
      memberCount: membersBySession.get(sessionId) ?? 0,
      inCallCount: bySession.get(sessionId)?.size ?? 0,
      membersLockedAt: session.members_locked_at
        ? String(session.members_locked_at)
        : null,
      status: String(session.status ?? ""),
      entryMode: session.entry_mode ? String(session.entry_mode) : "voice",
    });
  }

  return rankLiveCallHopCandidates({
    candidates,
    fromSessionId,
    fromClassId,
    preferredWorldKey,
    preferredTopicKey,
  });
}

async function leaveSource(source: SourceSnapshot, deviceId: string) {
  await supabaseAdmin
    .from("session_members")
    .delete()
    .eq("session_id", source.sessionId)
    .eq("device_id", deviceId);
  await supabaseAdmin
    .from("class_presence")
    .delete()
    .eq("class_id", source.classId)
    .eq("device_id", deviceId);
  await supabaseAdmin
    .from("class_memberships")
    .delete()
    .eq("class_id", source.classId)
    .eq("device_id", deviceId);
  const { error: leaveSignalError } = await supabaseAdmin
    .from("call_signals")
    .insert({
      session_id: source.sessionId,
      from_device_id: deviceId,
      to_device_id: null,
      signal_type: "leave",
      payload: { reason: "next_class_hop" },
    });
  if (leaveSignalError) {
    console.warn(
      `[next-call] leave-signal-failed session=${tail(source.sessionId)} err=${leaveSignalError.message}`
    );
  }
}

async function restoreSource(source: SourceSnapshot, deviceId: string) {
  const restored = await ensureClassSessionMembership({
    classId: source.classId,
    sessionId: source.sessionId,
    deviceId,
    source: "restore",
    displayName: source.displayName,
  });
  if (!restored.ok) {
    console.warn(
      `[next-call] restore-failed class=${tail(source.classId)} session=${tail(source.sessionId)} err=${restored.error}`
    );
    return false;
  }
  await supabaseAdmin
    .from("session_members")
    .update({ is_in_call: true })
    .eq("session_id", source.sessionId)
    .eq("device_id", deviceId);
  await upsertClassPresenceGuarded({
    classId: source.classId,
    deviceId,
    sessionId: source.sessionId,
    screen: "call",
    status: "calling",
    source: "nextLiveCallHop.restore",
    reason: "hop_failed_restore",
    explicitLeave: false,
  });
  return true;
}

async function joinDestination(params: {
  dest: LiveCallHopCandidate;
  deviceId: string;
  displayName: string;
}): Promise<boolean> {
  const { data: liveMembers } = await supabaseAdmin
    .from("session_members")
    .select("device_id")
    .eq("session_id", params.dest.sessionId);
  const memberCount = new Set(
    (liveMembers ?? [])
      .map((row) => String(row.device_id ?? "").trim())
      .filter(Boolean)
  ).size;
  if (memberCount >= params.dest.capacity) return false;

  const joined = await ensureClassSessionMembership({
    classId: params.dest.classId,
    sessionId: params.dest.sessionId,
    deviceId: params.deviceId,
    source: "normal_join",
    displayName: params.displayName,
  });
  if (!joined.ok) return false;

  await supabaseAdmin
    .from("session_members")
    .update({ is_in_call: true })
    .eq("session_id", params.dest.sessionId)
    .eq("device_id", params.deviceId);

  await upsertClassPresenceGuarded({
    classId: params.dest.classId,
    deviceId: params.deviceId,
    sessionId: params.dest.sessionId,
    screen: "call",
    status: "calling",
    source: "nextLiveCallHop.join",
    reason: "hop_join",
    explicitLeave: false,
  });
  return true;
}

export async function hopToNextLiveCall(params: {
  sessionId: string;
  classId: string;
  deviceId: string;
}): Promise<
  | { ok: true; classId: string; sessionId: string }
  | { ok: false; error: "no_destination" | "not_session_member" | "invalid_params" | "hop_failed" }
> {
  const sessionId = String(params.sessionId ?? "").trim();
  const classId = String(params.classId ?? "").trim();
  const deviceId = String(params.deviceId ?? "").trim();
  if (!sessionId || !classId || !isJoinAllowedDeviceId(deviceId)) {
    return { ok: false, error: "invalid_params" };
  }

  const source = await loadSource(sessionId, classId, deviceId);
  if (!source) return { ok: false, error: "not_session_member" };

  const ranked = await loadLiveCandidates(
    source.sessionId,
    source.classId,
    source.worldKey,
    source.topicKey
  );
  const dest = ranked[0];
  if (!dest) return { ok: false, error: "no_destination" };

  await leaveSource(source, deviceId);
  const joined = await joinDestination({
    dest,
    deviceId,
    displayName: source.displayName,
  });
  if (!joined) {
    await restoreSource(source, deviceId);
    return { ok: false, error: "no_destination" };
  }

  await closeEmptySessionIfNeeded(supabaseAdmin, source.sessionId);

  console.log(
    `[next-call] hopped from=${tail(source.sessionId)} to=${tail(dest.sessionId)} device=${deviceId.slice(-4)}`
  );
  return { ok: true, classId: dest.classId, sessionId: dest.sessionId };
}
