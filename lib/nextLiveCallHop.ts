import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { PRESENCE_FRESH_MS_HOME } from "@/lib/memberPresenceStatus";
import { ensureClassSessionMembership } from "@/lib/ensureClassSessionMembership";
import { closeEmptySessionIfNeeded } from "@/lib/sessionLifecycle";
import { upsertClassPresenceGuarded } from "@/lib/presenceRoomUpsert";
import { isJoinAllowedDeviceId } from "@/lib/deviceIdValidation";
import {
  rankLiveCallHopCandidates,
  shouldEvictJoinerForCapacity,
  type LiveCallHopCandidate,
} from "@/lib/liveCallHop";

export type LiveCallMembershipSnapshot = {
  sessionId: string;
  classId: string;
  displayName: string;
  worldKey: string | null;
  topicKey: string | null;
};

type SourceSnapshot = LiveCallMembershipSnapshot;

function tail(value: string) {
  const id = String(value ?? "").trim();
  return id ? id.slice(-6) : "-";
}

export async function loadLiveCallMembershipSnapshot(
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

export async function loadLiveCallCandidatesForHop(params: {
  fromSessionId?: string | null;
  fromClassId?: string | null;
  preferredWorldKey?: string | null;
  preferredTopicKey?: string | null;
  entryMode?: "voice" | "chat" | null;
  presenceScreen?: "call" | "room" | null;
}): Promise<LiveCallHopCandidate[]> {
  const fromSessionId = String(params.fromSessionId ?? "").trim();
  const fromClassId = String(params.fromClassId ?? "").trim();
  const preferredWorldKey = params.preferredWorldKey ?? null;
  const preferredTopicKey = params.preferredTopicKey ?? null;
  const entryMode =
    String(params.entryMode ?? "voice").trim().toLowerCase() === "chat"
      ? "chat"
      : "voice";
  const presenceScreen =
    params.presenceScreen === "call" || params.presenceScreen === "room"
      ? params.presenceScreen
      : entryMode === "chat"
        ? "room"
        : "call";
  const freshSince = new Date(Date.now() - PRESENCE_FRESH_MS_HOME).toISOString();
  let presenceQuery = supabaseAdmin
    .from("class_presence")
    .select("class_id,device_id,session_id,screen,last_seen_at")
    .eq("screen", presenceScreen)
    .gte("last_seen_at", freshSince)
    .limit(80);
  if (fromSessionId) {
    presenceQuery = presenceQuery.neq("session_id", fromSessionId);
  }
  const { data: presenceRows, error: presenceError } = await presenceQuery;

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
        .select("id,name,world_key,topic_key")
        .in("id", classIds)
    : {
        data: [] as Array<{
          id: string;
          name?: string | null;
          world_key?: string | null;
          topic_key?: string | null;
        }>,
      };

  const classMeta = new Map(
    (classes ?? []).map((row) => [
      String(row.id),
      {
        className: row.name ? String(row.name) : null,
        worldKey: row.world_key ? String(row.world_key) : null,
        topicKey: row.topic_key ? String(row.topic_key) : null,
      },
    ])
  );

  const membersBySession = new Map<string, string[]>();
  const { data: memberRows } = await supabaseAdmin
    .from("session_members")
    .select("session_id,device_id")
    .in("session_id", sessionIds);
  for (const row of memberRows ?? []) {
    const sessionId = String(row.session_id ?? "").trim();
    const memberId = String(row.device_id ?? "").trim();
    if (!sessionId || !memberId) continue;
    const list = membersBySession.get(sessionId) ?? [];
    if (!list.includes(memberId)) list.push(memberId);
    membersBySession.set(sessionId, list);
  }

  const candidates: LiveCallHopCandidate[] = [];
  for (const session of sessions ?? []) {
    const sessionId = String(session.id ?? "").trim();
    const classId = String(session.class_id ?? classBySession.get(sessionId) ?? "").trim();
    if (!sessionId || !classId) continue;
    const sessionEntryMode =
      String(session.entry_mode ?? "voice").trim().toLowerCase() === "chat"
        ? "chat"
        : "voice";
    if (sessionEntryMode !== entryMode) continue;
    const meta = classMeta.get(classId);
    candidates.push({
      sessionId,
      classId,
      worldKey: meta?.worldKey ?? null,
      topicKey: meta?.topicKey ?? null,
      className: meta?.className ?? null,
      capacity: Number(session.capacity ?? 5) || 5,
      memberCount: (membersBySession.get(sessionId) ?? []).length,
      memberDeviceIds: membersBySession.get(sessionId) ?? [],
      inCallCount: bySession.get(sessionId)?.size ?? 0,
      membersLockedAt: session.members_locked_at
        ? String(session.members_locked_at)
        : null,
      status: String(session.status ?? ""),
      entryMode: sessionEntryMode,
    });
  }

  return rankLiveCallHopCandidates({
    candidates,
    fromSessionId,
    fromClassId,
    preferredWorldKey,
    preferredTopicKey,
    expectedEntryMode: entryMode,
  });
}

export async function leaveLiveCallMembership(
  source: SourceSnapshot,
  deviceId: string
) {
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

export async function joinLiveCallDestination(params: {
  dest: LiveCallHopCandidate;
  deviceId: string;
  displayName: string;
  presenceScreen?: "call" | "room";
  presenceStatus?: string;
}): Promise<boolean> {
  const presenceScreen = params.presenceScreen === "room" ? "room" : "call";
  const presenceStatus =
    String(params.presenceStatus ?? "").trim() ||
    (presenceScreen === "room" ? "active" : "calling");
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

  const { data: afterMembers } = await supabaseAdmin
    .from("session_members")
    .select("device_id,joined_at")
    .eq("session_id", params.dest.sessionId);
  const overCapacity = shouldEvictJoinerForCapacity({
    members: (afterMembers ?? []).map((row) => ({
      deviceId: String(row.device_id ?? "").trim(),
      joinedAt: row.joined_at ? String(row.joined_at) : null,
    })),
    selfDeviceId: params.deviceId,
    capacity: params.dest.capacity,
  });
  if (overCapacity) {
    await leaveLiveCallMembership(
      {
        sessionId: params.dest.sessionId,
        classId: params.dest.classId,
        displayName: params.displayName,
        worldKey: null,
        topicKey: null,
      },
      params.deviceId
    );
    return false;
  }

  await supabaseAdmin
    .from("session_members")
    .update({ is_in_call: true })
    .eq("session_id", params.dest.sessionId)
    .eq("device_id", params.deviceId);

  await upsertClassPresenceGuarded({
    classId: params.dest.classId,
    deviceId: params.deviceId,
    sessionId: params.dest.sessionId,
    screen: presenceScreen,
    status: presenceStatus,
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

  const source = await loadLiveCallMembershipSnapshot(sessionId, classId, deviceId);
  if (!source) return { ok: false, error: "not_session_member" };

  const ranked = await loadLiveCallCandidatesForHop({
    fromSessionId: source.sessionId,
    fromClassId: source.classId,
    preferredWorldKey: source.worldKey,
    preferredTopicKey: source.topicKey,
  });
  const dest = ranked[0];
  if (!dest) return { ok: false, error: "no_destination" };

  await leaveLiveCallMembership(source, deviceId);
  const joined = await joinLiveCallDestination({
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
