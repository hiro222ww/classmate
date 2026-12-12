import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { isJoinAllowedDeviceId } from "@/lib/deviceIdValidation";
import {
  fetchBlockedDeviceIdsForActor,
  resolveApiActor,
} from "@/lib/actorIdentity";
import { evaluateClassSlotsLimit } from "@/lib/classMembershipSlots";
import { blockNewJoinIfAdmissionClosed } from "@/lib/admissionMembership";
import { ensureClassSessionMembership } from "@/lib/ensureClassSessionMembership";
import { closeEmptySessionIfNeeded } from "@/lib/sessionLifecycle";
import { upsertClassPresenceGuarded } from "@/lib/presenceRoomUpsert";
import { resolveDisplayName } from "@/lib/resolveDisplayName";
import { LIVE_CALL_MAX_CAPACITY } from "@/lib/liveCallHop";
import {
  joinLiveCallDestination,
  leaveLiveCallMembership,
  loadLiveCallCandidatesForHop,
  loadLiveCallMembershipSnapshot,
} from "@/lib/nextLiveCallHop";
import {
  isQuickTalkCancelledStatus,
  pickQuickTalkLiveCandidates,
} from "@/lib/quickTalkPolicy";

export const QUICK_TALK_QUEUE_FRESH_MS = 45_000;
export const QUICK_TALK_CLASS_NAME = "サクッと通話";

export type QuickTalkMatchKind = "existing" | "created";

export type QuickTalkMatchOk =
  | {
      ok: true;
      status: "joined";
      classId: string;
      sessionId: string;
      matchKind: QuickTalkMatchKind;
    }
  | {
      ok: true;
      status: "waiting";
    }
  | {
      ok: true;
      status: "cancelled";
    };

export type QuickTalkMatchErr = {
  ok: false;
  error: string;
  message?: string;
  classSlots?: number;
  statusCode?: number;
};

export type QuickTalkMatchResult = QuickTalkMatchOk | QuickTalkMatchErr;

type QueueRow = {
  device_id?: string | null;
  display_name?: string | null;
  status?: string | null;
  claimed_by?: string | null;
  exclude_session_id?: string | null;
  exclude_class_id?: string | null;
  exclude_device_ids?: string[] | null;
  matched_session_id?: string | null;
  matched_class_id?: string | null;
};

function tail(value: string) {
  const id = String(value ?? "").trim();
  return id ? id.slice(-6) : "-";
}

function uniqueIds(values: unknown): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const value of Array.isArray(values) ? values : []) {
    const id = String(value ?? "").trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

async function recordQuickTalkFunnel(params: {
  eventName: string;
  deviceId: string;
  userId?: string | null;
  sessionId?: string | null;
  classId?: string | null;
  meta?: Record<string, unknown>;
}) {
  try {
    await supabaseAdmin.from("product_funnel_events").insert({
      event_name: params.eventName,
      device_id: params.deviceId,
      user_id: params.userId || null,
      session_id: params.sessionId || null,
      class_id: params.classId || null,
      meta: params.meta ?? {},
    });
  } catch (error) {
    console.warn("[quick-talk] funnel insert failed", error);
  }
}

async function loadDisplayName(deviceId: string, userId: string | null) {
  if (userId) {
    const { data } = await supabaseAdmin
      .from("user_profiles")
      .select("display_name")
      .eq("user_id", userId)
      .maybeSingle();
    const resolved = resolveDisplayName({
      profileDisplayName: data?.display_name,
    });
    if (resolved.displayName) return resolved.displayName;
  }
  const { data } = await supabaseAdmin
    .from("user_profiles")
    .select("display_name")
    .eq("device_id", deviceId)
    .maybeSingle();
  return (
    resolveDisplayName({ profileDisplayName: data?.display_name }).displayName ||
    "参加者"
  );
}

async function loadQueueRow(deviceId: string): Promise<QueueRow | null> {
  const { data } = await supabaseAdmin
    .from("quick_talk_queue")
    .select(
      "device_id,display_name,status,claimed_by,exclude_session_id,exclude_class_id,exclude_device_ids,matched_session_id,matched_class_id"
    )
    .eq("device_id", deviceId)
    .maybeSingle();
  return data ?? null;
}

async function ensureSingleInCallSession(deviceId: string, keepSessionId: string) {
  const keep = String(keepSessionId ?? "").trim();
  const { data } = await supabaseAdmin
    .from("session_members")
    .select("session_id")
    .eq("device_id", deviceId)
    .eq("is_in_call", true);
  for (const row of data ?? []) {
    const sid = String(row.session_id ?? "").trim();
    if (!sid || sid === keep) continue;
    await supabaseAdmin
      .from("session_members")
      .delete()
      .eq("session_id", sid)
      .eq("device_id", deviceId);
    await supabaseAdmin.from("call_signals").insert({
      session_id: sid,
      from_device_id: deviceId,
      to_device_id: null,
      signal_type: "leave",
      payload: { reason: "quick_talk_single_session" },
    });
    await closeEmptySessionIfNeeded(supabaseAdmin, sid);
  }
}

async function findActiveInCallSession(deviceId: string): Promise<{
  sessionId: string;
  classId: string;
} | null> {
  const { data: members } = await supabaseAdmin
    .from("session_members")
    .select("session_id")
    .eq("device_id", deviceId)
    .eq("is_in_call", true)
    .limit(1);
  const member = members?.[0];
  const sessionId = String(member?.session_id ?? "").trim();
  if (!sessionId) return null;
  const { data: session } = await supabaseAdmin
    .from("sessions")
    .select("id,class_id,status")
    .eq("id", sessionId)
    .maybeSingle();
  const classId = String(session?.class_id ?? "").trim();
  const status = String(session?.status ?? "").trim().toLowerCase();
  if (!classId || status === "closed" || status === "expired" || status === "cancelled") {
    return null;
  }
  return { sessionId, classId };
}

async function sessionStillJoinable(sessionId: string, classId: string) {
  const { data: session } = await supabaseAdmin
    .from("sessions")
    .select("id,class_id,status,capacity,members_locked_at,entry_mode")
    .eq("id", sessionId)
    .maybeSingle();
  if (!session) return false;
  const status = String(session.status ?? "").trim().toLowerCase();
  if (status === "closed" || status === "expired" || status === "cancelled") return false;
  if (String(session.class_id ?? "").trim() !== classId) return false;
  return true;
}

async function upsertWaiting(params: {
  deviceId: string;
  displayName: string;
  excludeSessionId?: string | null;
  excludeClassId?: string | null;
  excludeDeviceIds: string[];
}) {
  if (await isDeviceCancelled(params.deviceId)) return;
  const nowIso = new Date().toISOString();
  const payload = {
    display_name: params.displayName,
    status: "waiting",
    exclude_session_id: params.excludeSessionId || null,
    exclude_class_id: params.excludeClassId || null,
    exclude_device_ids: params.excludeDeviceIds,
    matched_session_id: null,
    matched_class_id: null,
    claimed_by: null,
    claimed_at: null,
    last_seen_at: nowIso,
  };
  const { data: updated, error: updateError } = await supabaseAdmin
    .from("quick_talk_queue")
    .update(payload)
    .eq("device_id", params.deviceId)
    .neq("status", "cancelled")
    .select("device_id");
  if (updateError) {
    console.warn("[quick-talk] queue update failed", updateError.message);
    return;
  }
  if (updated?.length) return;
  if (await isDeviceCancelled(params.deviceId)) return;
  const { error: insertError } = await supabaseAdmin.from("quick_talk_queue").insert({
    device_id: params.deviceId,
    ...payload,
  });
  if (insertError && insertError.code !== "23505") {
    console.warn("[quick-talk] queue insert failed", insertError.message);
  }
}

async function markMatched(params: {
  deviceIds: string[];
  sessionId: string;
  classId: string;
}) {
  const nowIso = new Date().toISOString();
  await supabaseAdmin
    .from("quick_talk_queue")
    .update({
      status: "matched",
      matched_session_id: params.sessionId,
      matched_class_id: params.classId,
      claimed_by: null,
      claimed_at: null,
      last_seen_at: nowIso,
    })
    .in("device_id", params.deviceIds)
    .neq("status", "cancelled");
}

export async function clearQuickTalkQueue(deviceId: string) {
  await supabaseAdmin.from("quick_talk_queue").delete().eq("device_id", deviceId);
}

async function isDeviceCancelled(deviceId: string) {
  const row = await loadQueueRow(deviceId);
  return isQuickTalkCancelledStatus(row?.status);
}

async function abandonJoinIfCancelled(params: {
  deviceId: string;
  sessionId: string;
  classId: string;
}) {
  if (!(await isDeviceCancelled(params.deviceId))) return false;
  const source = await loadLiveCallMembershipSnapshot(
    params.sessionId,
    params.classId,
    params.deviceId
  );
  if (source) {
    await leaveLiveCallMembership(source, params.deviceId);
    await closeEmptySessionIfNeeded(supabaseAdmin, params.sessionId);
  }
  return true;
}

async function waiterStillClaimed(claimerDeviceId: string, waiterDeviceId: string) {
  const row = await loadQueueRow(waiterDeviceId);
  if (!row || isQuickTalkCancelledStatus(row.status)) return false;
  if (String(row.status ?? "").trim() !== "claimed") return false;
  return String(row.claimed_by ?? "").trim() === claimerDeviceId;
}

export async function heartbeatQuickTalkQueue(deviceId: string): Promise<QuickTalkMatchResult> {
  const nowIso = new Date().toISOString();
  await supabaseAdmin
    .from("quick_talk_queue")
    .update({ last_seen_at: nowIso })
    .eq("device_id", deviceId)
    .eq("status", "waiting");

  const row = await loadQueueRow(deviceId);
  const status = String(row?.status ?? "").trim();
  if (isQuickTalkCancelledStatus(status)) {
    return { ok: true, status: "cancelled" };
  }
  const sessionId = String(row?.matched_session_id ?? "").trim();
  const classId = String(row?.matched_class_id ?? "").trim();
  if (status === "matched" && sessionId && classId) {
    if (await sessionStillJoinable(sessionId, classId)) {
      return {
        ok: true,
        status: "joined",
        sessionId,
        classId,
        matchKind: "created",
      };
    }
  }
  if (status === "waiting" || status === "claimed") {
    return { ok: true, status: "waiting" };
  }
  const active = await findActiveInCallSession(deviceId);
  if (active) {
    return {
      ok: true,
      status: "joined",
      sessionId: active.sessionId,
      classId: active.classId,
      matchKind: "existing",
    };
  }
  return { ok: true, status: "waiting" };
}

async function claimWaiter(
  claimerDeviceId: string,
  excludeDeviceIds: string[]
): Promise<{
  deviceId: string;
  displayName: string;
  excludeDeviceIds: string[];
} | null> {
  const { data, error } = await supabaseAdmin.rpc("quick_talk_claim_waiter", {
    p_claimer_device_id: claimerDeviceId,
    p_exclude_device_ids: excludeDeviceIds,
  });
  if (error) {
    console.warn("[quick-talk] claim rpc failed, falling back", error.message);
    return claimWaiterFallback(claimerDeviceId, excludeDeviceIds);
  }
  const row = Array.isArray(data) ? data[0] : data;
  const deviceId = String(row?.device_id ?? "").trim();
  if (!deviceId) return null;
  return {
    deviceId,
    displayName: String(row?.display_name ?? "").trim() || "参加者",
    excludeDeviceIds: uniqueIds(row?.exclude_device_ids),
  };
}

async function claimWaiterFallback(
  claimerDeviceId: string,
  excludeDeviceIds: string[]
) {
  const freshSince = new Date(Date.now() - QUICK_TALK_QUEUE_FRESH_MS).toISOString();
  const { data: waiters } = await supabaseAdmin
    .from("quick_talk_queue")
    .select("device_id,display_name,exclude_device_ids,status,last_seen_at")
    .eq("status", "waiting")
    .neq("device_id", claimerDeviceId)
    .gte("last_seen_at", freshSince)
    .order("created_at", { ascending: true })
    .limit(8);

  for (const row of waiters ?? []) {
    const deviceId = String(row.device_id ?? "").trim();
    if (!deviceId) continue;
    if (excludeDeviceIds.includes(deviceId)) continue;
    const theirExcludes = uniqueIds(row.exclude_device_ids);
    if (theirExcludes.includes(claimerDeviceId)) continue;
    const { data: claimed } = await supabaseAdmin
      .from("quick_talk_queue")
      .update({
        status: "claimed",
        claimed_by: claimerDeviceId,
        claimed_at: new Date().toISOString(),
      })
      .eq("device_id", deviceId)
      .eq("status", "waiting")
      .select("device_id,display_name,exclude_device_ids")
      .maybeSingle();
    if (!claimed?.device_id) continue;
    return {
      deviceId,
      displayName: String(claimed.display_name ?? "").trim() || "参加者",
      excludeDeviceIds: uniqueIds(claimed.exclude_device_ids),
    };
  }
  return null;
}

async function releaseClaimedWaiter(deviceId: string) {
  await supabaseAdmin
    .from("quick_talk_queue")
    .update({
      status: "waiting",
      claimed_by: null,
      claimed_at: null,
    })
    .eq("device_id", deviceId)
    .eq("status", "claimed");
}

async function addMemberToCall(params: {
  classId: string;
  sessionId: string;
  deviceId: string;
  displayName: string;
}) {
  const joined = await ensureClassSessionMembership({
    classId: params.classId,
    sessionId: params.sessionId,
    deviceId: params.deviceId,
    source: "normal_join",
    displayName: params.displayName,
  });
  if (!joined.ok) return false;
  await supabaseAdmin
    .from("session_members")
    .update({ is_in_call: true })
    .eq("session_id", params.sessionId)
    .eq("device_id", params.deviceId);
  await upsertClassPresenceGuarded({
    classId: params.classId,
    deviceId: params.deviceId,
    sessionId: params.sessionId,
    screen: "call",
    status: "calling",
    source: "quickTalkMatch.join",
    reason: "quick_talk_join",
    explicitLeave: false,
  });
  return true;
}

async function createPairedClass(params: {
  claimer: { deviceId: string; displayName: string };
  waiter: { deviceId: string; displayName: string };
}): Promise<{ classId: string; sessionId: string } | null> {
  if (await isDeviceCancelled(params.claimer.deviceId)) return null;
  if (!(await waiterStillClaimed(params.claimer.deviceId, params.waiter.deviceId))) {
    return null;
  }
  const suffix = params.claimer.deviceId.replace(/-/g, "").slice(-4);
  const { data: classRow, error: classError } = await supabaseAdmin
    .from("classes")
    .insert({
      name: `${QUICK_TALK_CLASS_NAME} ${suffix}`,
      description: "",
      world_key: "default",
      topic_key: null,
      min_age: 0,
      is_sensitive: false,
      is_user_created: false,
    })
    .select("id")
    .maybeSingle();
  if (classError || !classRow?.id) {
    console.warn("[quick-talk] class create failed", classError?.message);
    return null;
  }
  const classId = String(classRow.id);
  const { data: sessionRow, error: sessionError } = await supabaseAdmin
    .from("sessions")
    .insert({
      class_id: classId,
      topic: QUICK_TALK_CLASS_NAME,
      status: "active",
      capacity: LIVE_CALL_MAX_CAPACITY,
      entry_mode: "voice",
    })
    .select("id")
    .maybeSingle();
  if (sessionError || !sessionRow?.id) {
    console.warn("[quick-talk] session create failed", sessionError?.message);
    return null;
  }
  const sessionId = String(sessionRow.id);
  if (
    (await isDeviceCancelled(params.claimer.deviceId)) ||
    !(await waiterStillClaimed(params.claimer.deviceId, params.waiter.deviceId))
  ) {
    await closeEmptySessionIfNeeded(supabaseAdmin, sessionId);
    return null;
  }
  const waiterOk = await addMemberToCall({
    classId,
    sessionId,
    deviceId: params.waiter.deviceId,
    displayName: params.waiter.displayName,
  });
  const claimerOk = await addMemberToCall({
    classId,
    sessionId,
    deviceId: params.claimer.deviceId,
    displayName: params.claimer.displayName,
  });
  if (!waiterOk || !claimerOk) {
    await leaveLiveCallMembership(
      {
        sessionId,
        classId,
        displayName: params.claimer.displayName,
        worldKey: "default",
        topicKey: null,
      },
      params.claimer.deviceId
    );
    await leaveLiveCallMembership(
      {
        sessionId,
        classId,
        displayName: params.waiter.displayName,
        worldKey: "default",
        topicKey: null,
      },
      params.waiter.deviceId
    );
    await closeEmptySessionIfNeeded(supabaseAdmin, sessionId);
    return null;
  }
  return { classId, sessionId };
}

async function tryJoinLive(params: {
  deviceId: string;
  displayName: string;
  blockedDeviceIds: string[];
  excludeDeviceIds: string[];
  excludeSessionId?: string | null;
  excludeClassId?: string | null;
}): Promise<{ classId: string; sessionId: string } | null> {
  const ranked = await loadLiveCallCandidatesForHop({
    fromSessionId: params.excludeSessionId,
    fromClassId: params.excludeClassId,
  });
  const strict = pickQuickTalkLiveCandidates({
    candidates: ranked,
    selfDeviceId: params.deviceId,
    blockedDeviceIds: params.blockedDeviceIds,
    excludeDeviceIds: params.excludeDeviceIds,
    excludeSessionId: params.excludeSessionId,
    excludeClassId: params.excludeClassId,
    relaxPartnerExcludes: false,
  });
  const relaxed =
    strict.length > 0
      ? strict
      : pickQuickTalkLiveCandidates({
          candidates: ranked,
          selfDeviceId: params.deviceId,
          blockedDeviceIds: params.blockedDeviceIds,
          excludeDeviceIds: params.excludeDeviceIds,
          excludeSessionId: params.excludeSessionId,
          excludeClassId: params.excludeClassId,
          relaxPartnerExcludes: true,
        });

  for (const dest of relaxed.slice(0, 6)) {
    const joined = await joinLiveCallDestination({
      dest,
      deviceId: params.deviceId,
      displayName: params.displayName,
    });
    if (joined) {
      return { classId: dest.classId, sessionId: dest.sessionId };
    }
  }
  return null;
}

async function tryPairWaiter(params: {
  deviceId: string;
  displayName: string;
  blockedDeviceIds: string[];
  excludeDeviceIds: string[];
}): Promise<{ classId: string; sessionId: string } | null> {
  const exclude = uniqueIds([...params.blockedDeviceIds, ...params.excludeDeviceIds]);
  const waiter = await claimWaiter(params.deviceId, exclude);
  if (!waiter) return null;
  if (params.blockedDeviceIds.includes(waiter.deviceId)) {
    await releaseClaimedWaiter(waiter.deviceId);
    return null;
  }
  if (await isDeviceCancelled(params.deviceId)) {
    await releaseClaimedWaiter(waiter.deviceId);
    return null;
  }
  if (!(await waiterStillClaimed(params.deviceId, waiter.deviceId))) {
    await releaseClaimedWaiter(waiter.deviceId);
    return null;
  }
  const created = await createPairedClass({
    claimer: { deviceId: params.deviceId, displayName: params.displayName },
    waiter: { deviceId: waiter.deviceId, displayName: waiter.displayName },
  });
  if (!created) {
    await releaseClaimedWaiter(waiter.deviceId);
    return null;
  }
  await markMatched({
    deviceIds: [params.deviceId, waiter.deviceId],
    sessionId: created.sessionId,
    classId: created.classId,
  });
  return created;
}

export async function matchQuickTalk(params: {
  req: Request;
  deviceId: string;
  excludeSessionId?: string | null;
  excludeClassId?: string | null;
  excludeDeviceIds?: string[];
  reason?: "first" | "next" | "auto_alone";
}): Promise<QuickTalkMatchResult> {
  const deviceId = String(params.deviceId ?? "").trim();
  if (!deviceId || !isJoinAllowedDeviceId(deviceId)) {
    return { ok: false, error: "invalid_params", statusCode: 400 };
  }

  const actorResult = await resolveApiActor({ req: params.req, deviceId });
  const userId = actorResult.ok ? actorResult.actor.userId : "";
  const actor = { userId: userId || null, deviceId };

  const admission = await blockNewJoinIfAdmissionClosed({
    deviceId,
    classId: "",
    userId: userId || null,
    req: params.req,
  });
  if (admission) {
    const json = await admission.json().catch(() => ({}));
    return {
      ok: false,
      error: String(json?.error ?? "admission_closed"),
      message: String(json?.message ?? "現在は受付時間外です"),
      statusCode: admission.status,
    };
  }

  let blockedDeviceIds: string[] = [];
  try {
    blockedDeviceIds = await fetchBlockedDeviceIdsForActor(supabaseAdmin, actor);
  } catch (error) {
    console.warn("[quick-talk] block lookup failed", error);
    return { ok: false, error: "blocked_lookup_failed", statusCode: 500 };
  }

  const displayName = await loadDisplayName(deviceId, userId || null);
  const excludeSessionId = String(params.excludeSessionId ?? "").trim();
  const excludeClassId = String(params.excludeClassId ?? "").trim();
  const excludeDeviceIds = uniqueIds(params.excludeDeviceIds);

  const queueRow = await loadQueueRow(deviceId);
  if (isQuickTalkCancelledStatus(queueRow?.status)) {
    if (params.reason !== "first") {
      return { ok: true, status: "cancelled" };
    }
    await clearQuickTalkQueue(deviceId);
  }

  const freshQueueRow = isQuickTalkCancelledStatus(queueRow?.status)
    ? null
    : queueRow;
  const queuedSessionId = String(freshQueueRow?.matched_session_id ?? "").trim();
  const queuedClassId = String(freshQueueRow?.matched_class_id ?? "").trim();
  if (
    String(freshQueueRow?.status ?? "") === "matched" &&
    queuedSessionId &&
    queuedClassId &&
    queuedSessionId !== excludeSessionId
  ) {
    if (await sessionStillJoinable(queuedSessionId, queuedClassId)) {
      return {
        ok: true,
        status: "joined",
        sessionId: queuedSessionId,
        classId: queuedClassId,
        matchKind: "created",
      };
    }
  }

  const active = await findActiveInCallSession(deviceId);
  if (active && active.sessionId !== excludeSessionId) {
    return {
      ok: true,
      status: "joined",
      sessionId: active.sessionId,
      classId: active.classId,
      matchKind: "existing",
    };
  }

  const slotEval = await evaluateClassSlotsLimit(supabaseAdmin, deviceId, {
    userId: userId || null,
  });
  if (!slotEval.ok) {
    return { ok: false, error: "memberships_lookup_failed", statusCode: 500 };
  }

  if (!slotEval.allowed) {
    return {
      ok: false,
      error: "class_slots_limit",
      message:
        "クラス参加上限に達しています。不要なクラスを抜けるか、プランを変更してください。",
      classSlots: slotEval.context.slotLimit,
      statusCode: 400,
    };
  }

  const joinedLive = await tryJoinLive({
    deviceId,
    displayName,
    blockedDeviceIds,
    excludeDeviceIds,
    excludeSessionId,
    excludeClassId,
  });
  if (joinedLive) {
    await markMatched({
      deviceIds: [deviceId],
      sessionId: joinedLive.sessionId,
      classId: joinedLive.classId,
    });
    await recordQuickTalkFunnel({
      eventName: "quick_talk_match_joined_existing",
      deviceId,
      userId,
      sessionId: joinedLive.sessionId,
      classId: joinedLive.classId,
      meta: { reason: params.reason ?? "first" },
    });
    console.log(
      `[quick-talk] joined-existing session=${tail(joinedLive.sessionId)} device=${deviceId.slice(-4)}`
    );
    if (
      await abandonJoinIfCancelled({
        deviceId,
        sessionId: joinedLive.sessionId,
        classId: joinedLive.classId,
      })
    ) {
      return { ok: true, status: "cancelled" };
    }
    await ensureSingleInCallSession(deviceId, joinedLive.sessionId);
    return {
      ok: true,
      status: "joined",
      ...joinedLive,
      matchKind: "existing",
    };
  }

  const paired = await tryPairWaiter({
    deviceId,
    displayName,
    blockedDeviceIds,
    excludeDeviceIds,
  });
  if (paired) {
    await recordQuickTalkFunnel({
      eventName: "quick_talk_match_created",
      deviceId,
      userId,
      sessionId: paired.sessionId,
      classId: paired.classId,
      meta: { reason: params.reason ?? "first" },
    });
    console.log(
      `[quick-talk] created session=${tail(paired.sessionId)} device=${deviceId.slice(-4)}`
    );
    if (
      await abandonJoinIfCancelled({
        deviceId,
        sessionId: paired.sessionId,
        classId: paired.classId,
      })
    ) {
      return { ok: true, status: "cancelled" };
    }
    await ensureSingleInCallSession(deviceId, paired.sessionId);
    return {
      ok: true,
      status: "joined",
      ...paired,
      matchKind: "created",
    };
  }

  await upsertWaiting({
    deviceId,
    displayName,
    excludeSessionId,
    excludeClassId,
    excludeDeviceIds,
  });

  const pairedAfterWait = await tryPairWaiter({
    deviceId,
    displayName,
    blockedDeviceIds,
    excludeDeviceIds,
  });
  if (pairedAfterWait) {
    await recordQuickTalkFunnel({
      eventName: "quick_talk_match_created",
      deviceId,
      userId,
      sessionId: pairedAfterWait.sessionId,
      classId: pairedAfterWait.classId,
      meta: { reason: params.reason ?? "first", race: "after_enqueue" },
    });
    if (
      await abandonJoinIfCancelled({
        deviceId,
        sessionId: pairedAfterWait.sessionId,
        classId: pairedAfterWait.classId,
      })
    ) {
      return { ok: true, status: "cancelled" };
    }
    await ensureSingleInCallSession(deviceId, pairedAfterWait.sessionId);
    return {
      ok: true,
      status: "joined",
      ...pairedAfterWait,
      matchKind: "created",
    };
  }

  if (await isDeviceCancelled(deviceId)) {
    return { ok: true, status: "cancelled" };
  }

  await recordQuickTalkFunnel({
    eventName: "quick_talk_match_waiting",
    deviceId,
    userId,
    meta: { reason: params.reason ?? "first" },
  });
  return { ok: true, status: "waiting" };
}

export async function nextQuickTalk(params: {
  req: Request;
  deviceId: string;
  sessionId: string;
  classId: string;
  reason?: "next" | "auto_alone";
}): Promise<QuickTalkMatchResult> {
  const deviceId = String(params.deviceId ?? "").trim();
  const sessionId = String(params.sessionId ?? "").trim();
  const classId = String(params.classId ?? "").trim();
  if (!deviceId || !sessionId || !classId || !isJoinAllowedDeviceId(deviceId)) {
    return { ok: false, error: "invalid_params", statusCode: 400 };
  }

  const { data: members } = await supabaseAdmin
    .from("session_members")
    .select("device_id")
    .eq("session_id", sessionId);
  const excludeDeviceIds = uniqueIds(
    (members ?? []).map((row) => row.device_id).filter((id) => String(id).trim() !== deviceId)
  );

  const source = await loadLiveCallMembershipSnapshot(sessionId, classId, deviceId);
  if (source) {
    await leaveLiveCallMembership(source, deviceId);
    await closeEmptySessionIfNeeded(supabaseAdmin, sessionId);
  } else {
    await supabaseAdmin
      .from("session_members")
      .delete()
      .eq("session_id", sessionId)
      .eq("device_id", deviceId);
    await supabaseAdmin
      .from("class_presence")
      .delete()
      .eq("class_id", classId)
      .eq("device_id", deviceId);
    await closeEmptySessionIfNeeded(supabaseAdmin, sessionId);
  }

  await recordQuickTalkFunnel({
    eventName: params.reason === "auto_alone" ? "quick_talk_auto_next" : "quick_talk_next_clicked",
    deviceId,
    sessionId,
    classId,
    meta: { reason: params.reason ?? "next" },
  });

  return matchQuickTalk({
    req: params.req,
    deviceId,
    excludeSessionId: sessionId,
    excludeClassId: classId,
    excludeDeviceIds,
    reason: params.reason === "auto_alone" ? "auto_alone" : "next",
  });
}

export async function cancelQuickTalk(params: {
  deviceId: string;
  sessionId?: string | null;
  classId?: string | null;
}): Promise<{ ok: true }> {
  const deviceId = String(params.deviceId ?? "").trim();
  const sessionId = String(params.sessionId ?? "").trim();
  const classId = String(params.classId ?? "").trim();
  if (!deviceId || !isJoinAllowedDeviceId(deviceId)) {
    return { ok: true };
  }

  const nowIso = new Date().toISOString();
  await supabaseAdmin.from("quick_talk_queue").upsert(
    {
      device_id: deviceId,
      status: "cancelled",
      matched_session_id: null,
      matched_class_id: null,
      claimed_by: null,
      claimed_at: null,
      last_seen_at: nowIso,
    },
    { onConflict: "device_id" }
  );

  if (sessionId && classId) {
    const source = await loadLiveCallMembershipSnapshot(sessionId, classId, deviceId);
    if (source) {
      await leaveLiveCallMembership(source, deviceId);
      await closeEmptySessionIfNeeded(supabaseAdmin, sessionId);
    }
  } else {
    const active = await findActiveInCallSession(deviceId);
    if (active) {
      const source = await loadLiveCallMembershipSnapshot(
        active.sessionId,
        active.classId,
        deviceId
      );
      if (source) {
        await leaveLiveCallMembership(source, deviceId);
        await closeEmptySessionIfNeeded(supabaseAdmin, active.sessionId);
      }
    }
  }

  await recordQuickTalkFunnel({
    eventName: "quick_talk_ended",
    deviceId,
    sessionId: sessionId || null,
    classId: classId || null,
  });
  return { ok: true };
}

export function jsonMatchResult(result: QuickTalkMatchResult) {
  if (!result.ok) {
    return NextResponse.json(
      {
        ok: false,
        error: result.error,
        message: result.message,
        classSlots: result.classSlots,
      },
      { status: result.statusCode ?? 400 }
    );
  }
  if (result.status === "waiting" || result.status === "cancelled") {
    return NextResponse.json({ ok: true, status: result.status });
  }
  return NextResponse.json({
    ok: true,
    status: "joined",
    classId: result.classId,
    sessionId: result.sessionId,
    matchKind: result.matchKind,
  });
}
