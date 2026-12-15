"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { getDeviceId } from "@/lib/device";
import { isValidDeviceUuid } from "@/lib/deviceIdValidation";
import {
  logDeviceEnsureFailed,
  logDeviceEnsureStart,
  logDeviceEnsureSuccess,
  logHomeEntryStart,
  logProfileExists,
} from "@/lib/entryFlowLog";
import { DevPanel } from "@/components/DevPanel";
import { buildThemeSelectPath } from "@/lib/joinMode";
import { HomeHeader } from "@/components/home/HomeHeader";
import { HomePromoBanner } from "@/components/home/HomePromoBanner";
import { HomeThemeGrid } from "@/components/home/HomeThemeGrid";
import { MyClassCard } from "@/components/home/MyClassCard";
import { MyClassEmpty } from "@/components/home/MyClassEmpty";
import { RandomTalkCta } from "@/components/home/RandomTalkCta";
import { QuickTalkCta } from "@/components/home/QuickTalkCta";
import { QuickChatCta } from "@/components/home/QuickChatCta";
import { ExperienceSessionCard } from "@/components/home/ExperienceSessionCard";
import type { ExperiencePhase } from "@/lib/experience/types";
import HomeMenuSheet from "@/components/HomeMenuSheet";
import {
  buildShellAwareLoginUrl,
  buildShellAwareSettingsUrl,
} from "@/lib/appShellNavigation";
import type { JoinedClassRow } from "@/hooks/useJoinedClasses";
import {
  canStartMatchJoin,
  guardMatchJoinAdmission,
  resolveAdmissionStatusNotice,
  type AdmissionLoadState,
} from "@/lib/admissionJoinGate";
import { trackFunnelEvent } from "@/lib/funnelEvents";
import { useCurrentClass } from "@/components/dashboard/useCurrentClass";
import {
  HOME_DASHBOARD_LAYOUT_CSS,
} from "@/components/dashboard/dashboardStyles";
import MemberProfileModal from "@/components/MemberProfileModal";
import { withDev } from "@/lib/withDev";
import { getClassStatusLabel, isSessionEligibleForNormalJoin } from "@/lib/recruitment";
import { buildMatchJoinRequestBody } from "@/lib/matchJoinRequest";
import {
  DISPLAY_NAME_FALLBACK,
  formatMemberDisplayName,
  logMemberDisplayNamesFromApi,
} from "@/lib/resolveDisplayName";
import {
  consumeJoinedClassesRefresh,
  peekJoinedClassesRefresh,
} from "@/lib/joinedClassesRefresh";
import {
  getMemberAvatarUrl,
  normalizeMemberDeviceId,
  type MemberProfileTarget,
} from "@/lib/memberProfileView";
import NotificationPermissionPrompt from "@/components/NotificationPermissionPrompt";
import InAppToastStack, {
  type InAppToastItem,
} from "@/components/InAppToastStack";
import { IosWebPushInstallGuide } from "@/components/IosWebPushInstallGuide";
import { useAuth } from "@/components/AuthProvider";
import { isAppShellContext } from "@/lib/appShellContext";
import { buildProfileEditPath } from "@/lib/profileNavigation";
import { CmAvatar } from "@/components/ui/CmAvatar";
import { useDashboardAccountStatus } from "@/hooks/useDashboardAccountStatus";
import { useWebPushNotifications } from "@/hooks/useWebPushNotifications";
import {
  shouldShowAccountUnreadDot,
  sumClassUnreadCounts,
} from "@/lib/accountUnreadBadge";
import type { MeetingPlanPublic } from "@/lib/meetingPlanClient";
import type { CallRequestPublic } from "@/lib/callRequest";
import { hasLocalLeftCall } from "@/lib/localCallExit";
import { buildDeviceAuthHeaders, fetchSelfProfile } from "@/lib/fetchCurrentClass";
import { useSelfProfilePhoto } from "@/hooks/useSelfProfilePhoto";
import {
  deviceIdsFromMembers,
  mergeHomeRosterWithStatusMembers,
} from "@/lib/homeMembersMerge";
import {
  clearSessionMembersSnapshot,
  writeSessionMembersSnapshot,
} from "@/lib/sessionMembersSnapshot";
import { planHomeMembersRequests } from "@/lib/homeLoadMetrics";
import { hasCreateClassEntitlement } from "@/lib/classCreateGuards";
import { supabaseAuthClient } from "@/lib/authClient";
import { supabase } from "@/lib/supabaseClient";
import {
  buildMatchedRoomPath,
  prepareMatchedCallEntry,
  resolveMatchJoinSessionIds,
} from "@/lib/enterMatchedCallClient";
import { adoptMicCacheForSession } from "@/app/call/voice/useLocalMic";
import { prepareImmediateCallJoin } from "@/lib/prepareCallJoin";
import CallConnectingOverlay from "@/components/CallConnectingOverlay";
import { CLASS_LEAVE_CONFIRMED_SOURCE } from "@/lib/classLeaveSource";
import {
  clearLocallyHiddenClass,
  isLocallyHiddenClass,
} from "@/lib/localHiddenClasses";
import {
  clearClassLeftLocally,
  isClassLeftLocally,
  logHomeOpenClassBlocked,
  markClassLeftLocally,
} from "@/lib/leftClassMembership";
import {
  clearHomeClassSessionHint,
  readHomeClassSessionHint,
  storeHomeClassSessionHint,
} from "@/lib/homeClassSessionHint";
import { hasMinimumProfile } from "@/lib/profileClient";
import {
  logParticipationStatusDecision,
  mapPresenceApiRow,
  participationStatusLabel,
  participationStatusStyle,
  PRESENCE_FRESH_MS_HOME,
  resolveParticipationDisplay,
  resolveParticipationStatus,
  type ParticipationSource,
  type UiParticipationStatus,
} from "@/lib/memberPresenceStatus";
import {
  mergePresenceSources,
  pickLatestPresenceByDeviceId,
} from "@/lib/memberPresenceBucket";
import {
  countPresenceStates,
  getPresenceFreshMsForContext,
  logMemberSource,
} from "@/lib/sessionMemberListMerge";
import {
  logHomeFirstPaint,
  logHomeJoinedClasses,
  logHomeMembersPerf,
  logHomeOpenClassPerf,
  logHomePerf,
} from "@/lib/homePerf";

const HOME_CTA_OVERRIDES_CSS = `
.cm-home-body .cm-cta-primary:hover:not(:disabled) {
  box-shadow:
    0 1px 0 rgba(255, 255, 255, 0.35) inset,
    0 12px 26px rgba(52, 120, 246, 0.34) !important;
}
`;

type Profile = {
  device_id: string;
  display_name: string;
  birth_date?: string | null;
  gender?: string | null;
  declared_age?: number | null;
  declared_age_as_of?: string | null;
  age?: number | null;
  photo_path?: string | null;
  minimum_profile?: boolean;
  profile_complete?: boolean;
};

type MineClass = {
  class_id: string;
  join_ok?: boolean;
  id: string;
  name: string;
  display_name?: string | null;
  cover_path?: string | null;
  description: string;
  world_key: string | null;
  topic_key: string | null;
  topic_title?: string | null;
  topic_description?: string | null;
  min_age: number;
  is_sensitive: boolean;
  is_user_created: boolean;
  created_at: string | null;

  match_deadline_at?: string | null;
  has_active_session?: boolean;
  session_id?: string | null;
  session_status?: string | null;
  session_created_at?: string | null;
  status_label?: string | null;
  is_recruiting?: boolean;
  next_meeting_plan?: MeetingPlanPublic | null;
  active_call_request?: CallRequestPublic | null;
  unread_count?: number;
};

function toJoinedClassRow(c: MineClass & {
  display_name?: string | null;
  cover_path?: string | null;
}): JoinedClassRow {
  return {
    classId: String(c.id ?? c.class_id ?? "").trim(),
    name: String(c.name ?? "").trim() || "所属クラス",
    displayName: String(c.display_name ?? "").trim() || null,
    coverPath: String(c.cover_path ?? "").trim() || null,
    topicKey: c.topic_key ?? null,
    worldKey: c.world_key ?? null,
    topicTitle: c.topic_title ?? null,
    statusLabel: String(c.status_label ?? "").trim() || "所属中",
    sessionId: String(c.session_id ?? "").trim() || null,
  };
}

type ClassMember = {
  device_id: string;
  display_name: string;
  display_name_source?: string | null;
  photo_path?: string | null;
  avatar_url?: string | null;
  joined_at?: string | null;
  is_in_call?: boolean;
  screen?: string | null;
  last_seen_at?: string | null;
  presence_session_id?: string | null;
};

type PresenceRow = ParticipationSource & {
  device_id: string;
};

type ClassMessage = {
  id: number;
  class_id: string;
  device_id: string;
  message: string;
  msg_type?: string | null;
  created_at?: string | null;
};

function formatClassLabel(c: MineClass): string {
  const raw = String(c.name || "").trim();
  if (!raw) return "クラス";

  const match = raw.match(/クラス\d+[A-Z]/);
  return match ? match[0] : raw;
}

async function readJsonSafe(res: Response) {
  const raw = await res.text().catch(() => "");
  try {
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function mergeMemberPresenceSource(
  member: ClassMember,
  presence?: PresenceRow
): ParticipationSource {
  return mergePresenceSources(
    {
      is_in_call: member.is_in_call,
      screen: member.screen,
      last_seen_at: member.last_seen_at,
      presence_session_id: member.presence_session_id,
    },
    presence
  );
}

function resolveHomeMemberParticipation(
  member: ClassMember,
  presence: PresenceRow | undefined,
  sessionId: string | null | undefined,
  previous: UiParticipationStatus | null,
  fetchFailed = false,
  lastInSessionAt?: number | null,
  inSessionMembers = false,
  previousInternal?: import("@/lib/memberStatus").InternalMemberStatus | null
): UiParticipationStatus {
  const deviceId = String(member.device_id ?? "").trim();
  const localExitedCall = hasLocalLeftCall(sessionId, deviceId);

  return resolveParticipationStatus({
    source: mergeMemberPresenceSource(member, presence),
    currentSessionId: sessionId,
    freshMs: PRESENCE_FRESH_MS_HOME,
    previous,
    previousInternal,
    fetchFailed,
    localExitedCall,
    context: "home",
    deviceId,
    inSessionMembers,
    inClassMembership: true,
    lastInSessionAt,
  });
}

function deriveClassParticipationLabel(
  sessionId: string | null | undefined,
  members: ClassMember[],
  presenceMap: Record<string, PresenceRow>,
  prevStatuses: Record<string, UiParticipationStatus>,
  lastInSessionAtMap: Record<string, number> = {},
  sessionMemberIds: Set<string> = new Set()
): string | null {
  if (!String(sessionId ?? "").trim()) return null;

  let inCall = 0;
  let waiting = 0;

  for (const member of members) {
    const deviceId = String(member.device_id ?? "").trim();
    if (!deviceId) continue;

    const display = resolveParticipationDisplay({
      source: mergeMemberPresenceSource(member, presenceMap[deviceId]),
      currentSessionId: sessionId,
      freshMs: PRESENCE_FRESH_MS_HOME,
      previous: prevStatuses[deviceId] ?? null,
      context: "home",
      deviceId,
      inSessionMembers: sessionMemberIds.has(deviceId),
      inClassMembership: true,
      lastInSessionAt: lastInSessionAtMap[deviceId],
    });

    if (display.internal === "in_voice") inCall += 1;
    else if (display.internal === "in_room") waiting += 1;
  }

  if (inCall > 0) return "通話中";
  if (waiting > 0) return "待機中";
  return null;
}

function summarizeMemberParticipation(
  members: ClassMember[],
  presenceMap: Record<string, PresenceRow>,
  sessionId: string | null | undefined,
  prevStatuses: Record<string, UiParticipationStatus>,
  lastInSessionAtMap: Record<string, number> = {},
  sessionMemberIds: Set<string> = new Set()
) {
  let inCall = 0;
  let waiting = 0;

  for (const member of members) {
    const deviceId = String(member.device_id ?? "").trim();
    if (!deviceId) continue;

    const display = resolveParticipationDisplay({
      source: mergeMemberPresenceSource(member, presenceMap[deviceId]),
      currentSessionId: sessionId,
      freshMs: PRESENCE_FRESH_MS_HOME,
      previous: prevStatuses[deviceId] ?? null,
      context: "home",
      deviceId,
      inSessionMembers: sessionMemberIds.has(deviceId),
      inClassMembership: true,
      lastInSessionAt: lastInSessionAtMap[deviceId],
    });

    if (display.internal === "in_voice") inCall += 1;
    else if (display.internal === "in_room") waiting += 1;
  }

  return { inCall, waiting };
}

function getClassStatusStyle(label: string) {
  if (label === "通話中") {
    return {
      background: "rgba(76, 107, 87, 0.14)",
      color: "var(--cm-board, #166534)",
      border: "1px solid rgba(76, 107, 87, 0.35)",
    };
  }

  if (label === "募集中") {
    return {
      background: "rgba(47, 109, 181, 0.12)",
      color: "var(--cm-blue, #1d4ed8)",
      border: "1px solid rgba(47, 109, 181, 0.35)",
    };
  }

  if (label === "募集締切" || label === "募集停止" || label === "募集終了") {
    return {
      background: "var(--cm-beige, #f3f4f6)",
      color: "var(--cm-muted, #6b7280)",
      border: "1px solid var(--cm-border, #d1d5db)",
    };
  }

  if (label === "待機中" || label === "待機ルーム内" || label === "オンライン") {
    return {
      background: "rgba(212, 165, 116, 0.2)",
      color: "#8a5a28",
      border: "1px solid var(--cm-gold, #fcd34d)",
    };
  }

  if (label === "入室中" || label === "所属中") {
    return {
      background: "rgba(47, 109, 181, 0.1)",
      color: "var(--cm-blue, #3730a3)",
      border: "1px solid rgba(47, 109, 181, 0.28)",
    };
  }

  return {
    background: "var(--cm-beige, #f9fafb)",
    color: "var(--cm-muted, #6b7280)",
    border: "1px solid var(--cm-border, #e5e7eb)",
  };
}

function pushBrowserNotification(
  enabled: boolean,
  title: string,
  body: string
) {
  if (!enabled) return;
  if (typeof window === "undefined") return;
  if (!("Notification" in window)) return;
  if (Notification.permission !== "granted") return;

  new Notification(title, { body });
}

export default function HomeClient() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { status: authStatus } = useAuth();

  const dev = (searchParams.get("dev") ?? "").trim();

  function seedRoomMembersFromHome(
    classId: string,
    sessionId: string,
    overrideMembers?: ClassMember[]
  ) {
    const sid = String(sessionId ?? "").trim();
    const cid = String(classId ?? "").trim();
    if (!sid || !cid) return;
    const members =
      overrideMembers && overrideMembers.length > 0
        ? overrideMembers
        : membersByClass[cid] ?? [];
    if (members.length === 0) return;
    writeSessionMembersSnapshot(sid, cid, members);
    console.log(
      `[home-perf] seed-room-snapshot class=${cid.slice(-6)} ` +
        `session=${sid.slice(-6)} members=${members.length}`
    );
  }

  function buildRoomUrl(
    classId: string,
    sessionId: string,
    opts?: { openJoinedClass?: boolean }
  ) {
    return buildMatchedRoomPath(classId, sessionId, {
      openJoinedClass: opts?.openJoinedClass,
    });
  }

  function buildCallUrl(classId: string, sessionId: string) {
    return withDev(
      `/call?sessionId=${encodeURIComponent(sessionId)}&classId=${encodeURIComponent(classId)}`
    );
  }

  const [deviceId, setDeviceId] = useState("");
  const {
    adminAuthenticated,
    opsTestFlags,
    loggedIn,
    accountLabel,
  } = useDashboardAccountStatus(deviceId);
  const [menuOpen, setMenuOpen] = useState(false);
  const {
    enabled: notificationsEnabled,
    toggle: toggleNotifications,
    busy: notificationsBusy,
    feedback: notificationsFeedback,
    markEnabled: markNotificationsEnabled,
    iosInstallGuideOpen,
    dismissIosInstallGuide,
  } = useWebPushNotifications(deviceId, "home");
  const {
    loading: currentClassLoading,
    current: currentClass,
    refresh: refreshCurrentClass,
  } = useCurrentClass(deviceId);
  const [loading, setLoading] = useState(true);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [profileChecked, setProfileChecked] = useState(false);
  // Same self-photo SoT as /call (useSelfProfilePhoto). Home header previously
  // relied only on refreshSelfProfile state, which could lag or miss photo_path.
  const { photoPath: selfProfilePhotoPath } = useSelfProfilePhoto(deviceId);
  /** null = still loading; avoid flashing ＋作成 before entitlements resolve */
  const [canCreateClasses, setCanCreateClasses] = useState<boolean | null>(
    null
  );
  const [classes, setClasses] = useState<MineClass[]>([]);
  /** True after a successful non-lite /api/class/mine (unread_count is real). */
  const [unreadCountsReliable, setUnreadCountsReliable] = useState(false);
  const [recruitmentSessionTtlMinutes, setRecruitmentSessionTtlMinutes] =
    useState<number | null>(5);
  const [recruitmentSessionTtlUnlimited, setRecruitmentSessionTtlUnlimited] =
    useState(false);
  const [error, setError] = useState("");
  const [quickBusy, setQuickBusy] = useState(false);
  const [quickBusyMode, setQuickBusyMode] = useState<"voice" | "chat" | null>(
    null
  );
  const [quickTalkBusy, setQuickTalkBusy] = useState(false);
  const [quickChatBusy, setQuickChatBusy] = useState(false);
  const [quickTalkOnlineCount, setQuickTalkOnlineCount] = useState<
    number | null
  >(null);
  const [quickChatOnlineCount, setQuickChatOnlineCount] = useState<
    number | null
  >(null);
  const [experienceBusy, setExperienceBusy] = useState(false);
  const [experiencePhase, setExperiencePhase] =
    useState<ExperiencePhase>("hidden");
  const [experienceEvent, setExperienceEvent] = useState<{
    id: string;
    title: string;
    startsAtLabelJst: string;
    endsAtLabelJst: string;
    memberCount: number;
    maxMembers: number;
  } | null>(null);
  const [joinWindowOpen, setJoinWindowOpen] = useState(false);
  const [joinWindowLoadState, setJoinWindowLoadState] =
    useState<AdmissionLoadState>("loading");
  const [joinWindowText, setJoinWindowText] = useState("");

  function formatAdmissionRange(startRaw?: string, endRaw?: string) {
    const start = String(startRaw ?? "").trim();
    const end = String(endRaw ?? "").trim();
    if (!start || !end) return "";
    const mStart = /^(\d{1,2}):(\d{2})$/.exec(start);
    const mEnd = /^(\d{1,2}):(\d{2})$/.exec(end);
    if (!mStart || !mEnd) return `${start}〜${end}`;
    const sh = Number(mStart[1]);
    const sm = mStart[2];
    const eh = Number(mEnd[1]);
    const em = mEnd[2];
    const crossDay = eh < sh || (eh === sh && Number(em) <= Number(sm));
    const left = `${String(sh).padStart(2, "0")}:${sm}`;
    const right = crossDay
      ? `翌${eh}:${em}`
      : `${String(eh).padStart(2, "0")}:${em}`;
    return `${left}〜${right}`;
  }
  const adminCanBypassAdmission =
    adminAuthenticated &&
    opsTestFlags.ignoreAdmission &&
    joinWindowLoadState === "ready" &&
    !joinWindowOpen;
  const matchJoinAdmissionGate = {
    loadState: joinWindowLoadState,
    joinWindowOpen,
    ignoreAdmission: opsTestFlags.ignoreAdmission,
  };
  const matchJoinBlocked =
    !canStartMatchJoin(matchJoinAdmissionGate) || authStatus === "loading";
  const admissionStatusNotice = resolveAdmissionStatusNotice({
    loadState: joinWindowLoadState,
    joinWindowOpen,
    admissionText: joinWindowText,
  });
  const [openingClassId, setOpeningClassId] = useState<string | null>(null);
  const [leavingClassId, setLeavingClassId] = useState<string | null>(null);

  const [membersByClass, setMembersByClass] = useState<Record<string, ClassMember[]>>({});
  const [membersLoadingByClass, setMembersLoadingByClass] = useState<
    Record<string, boolean>
  >({});
  const membersInitialLoadedRef = useRef<Set<string>>(new Set());
  const [presenceByClass, setPresenceByClass] = useState<
    Record<string, Record<string, PresenceRow>>
  >({});
  const [profileTarget, setProfileTarget] = useState<MemberProfileTarget | null>(
    null
  );

  const prevPresenceRef = useRef<Record<string, Record<string, PresenceRow>>>({});
  const prevMembersRef = useRef<Record<string, ClassMember[]>>({});
  const prevMemberStatusRef = useRef<
    Record<string, Record<string, UiParticipationStatus>>
  >({});
  const lastInSessionAtByClassRef = useRef<
    Record<string, Record<string, number>>
  >({});
  const sessionMemberIdsByClassRef = useRef<Record<string, Set<string>>>({});
  const prevMemberInternalRef = useRef<
    Record<string, Record<string, import("@/lib/memberStatus").InternalMemberStatus>>
  >({});
  const prevMessageIdsRef = useRef<Record<string, number>>({});
  const inviteRetryTimerRef = useRef<number | null>(null);
  const lastNotificationSinceRef = useRef<string | null>(null);
  const seenNotificationIdsRef = useRef<Set<string>>(new Set());
  const toastTimersRef = useRef<Map<string, number>>(new Map());
  const openClassRef = useRef<(target: MineClass) => Promise<void>>(async () => {});
  const handledPushOpenClassIdRef = useRef<string | null>(null);
  const leavingClassIdsRef = useRef<Set<string>>(new Set());
  const fetchJoinedClassesGenRef = useRef(0);
  const profileFetchGenRef = useRef(0);
  const leftSucceededClassIdsRef = useRef<Set<string>>(new Set());
  const homeMountStartMsRef = useRef<number | null>(null);
  const homeEnrichStartedRef = useRef(false);
  /** True while mount lite mine is waiting for full enrich (skip members until then). */
  const homeEnrichPendingRef = useRef(false);
  const membersLoadGenRef = useRef(0);
  const [membersLoadGate, setMembersLoadGate] = useState(0);

  const [mounted, setMounted] = useState(false);
  const [inAppToasts, setInAppToasts] = useState<InAppToastItem[]>([]);

  const fetchJoinedClasses = useCallback(
    async (
      reason: string,
      opts?: {
        deviceId?: string;
        throwOnError?: boolean;
        expectedClassId?: string | null;
        lite?: boolean;
      }
    ) => {
      const fetchGen = fetchJoinedClassesGenRef.current;
      const lite = opts?.lite === true;
      console.log(
        `[home-fetch] start gen=${fetchGen} reason=${reason} lite=${lite ? 1 : 0}`
      );

      const id = String(
        opts?.deviceId ?? deviceId ?? getDeviceId() ?? ""
      ).trim();

      if (!id) {
        console.warn("[home] fetchJoinedClasses skip: deviceId missing", {
          reason,
        });
        return;
      }

      try {
        const fetchStartMs = Date.now();
        const mineQs = new URLSearchParams({ deviceId: id });
        if (lite) {
          mineQs.set("lite", "1");
        }
        const classesRes = await fetch(
          `/api/class/mine?${mineQs.toString()}`,
          {
            cache: "no-store",
            headers: await buildDeviceAuthHeaders(id),
          }
        );
        const classesJson = await readJsonSafe(classesRes);
        const fetchMs = Date.now() - fetchStartMs;
        if (reason === "mount" || reason === "enrich") {
          logHomePerf({
            totalMs: fetchMs,
            path: lite ? "client_mine_lite" : "client_mine_full",
          });
        }

        if (!classesRes.ok || !classesJson?.ok) {
          console.warn("[home] fetchJoinedClasses failed", {
            reason,
            error: classesJson?.error,
          });
          if (!lite) {
            // Full fetch failed — do not keep a speculative unread badge.
            setUnreadCountsReliable(false);
          }
          if (opts?.throwOnError) {
            throw new Error(classesJson?.error || "class_mine_failed");
          }
          return;
        }

        const currentGen = fetchJoinedClassesGenRef.current;
        if (fetchGen !== currentGen) {
          console.log(
            `[home-fetch] ignored reason=stale_after_leave gen=${fetchGen} currentGen=${currentGen}`
          );
          return;
        }

        if (reason === "enrich" || (reason === "mount" && !lite)) {
          homeEnrichPendingRef.current = false;
        }

        const rawClasses = Array.isArray(classesJson.classes)
          ? (classesJson.classes as MineClass[])
          : [];

        const nextClasses: MineClass[] = [];
        let localHiddenDetected = false;
        for (const rawClass of rawClasses) {
          let c = rawClass;
          const classId = String(c.id ?? "").trim();
          if (!classId) continue;

          if (leftSucceededClassIdsRef.current.has(classId)) {
            console.log(
              `[home-leave] rollback reason=server_still_active class=${classId.slice(-6)}`
            );
            leftSucceededClassIdsRef.current.delete(classId);
            clearClassLeftLocally(classId);
            clearLocallyHiddenClass(classId);
          } else {
            if (leavingClassIdsRef.current.has(classId)) {
              continue;
            }

            if (isLocallyHiddenClass(classId)) {
              localHiddenDetected = true;
              console.log(
                `[home] localHiddenDetected class=${classId.slice(-6)} action=clear reason=server_active_membership`
              );
              clearLocallyHiddenClass(classId);
            }

            if (isClassLeftLocally(classId)) {
              console.log(
                `[home] clear-local-left reason=server_active_membership class=${classId.slice(-6)}`
              );
              clearClassLeftLocally(classId);
            }
          }

          let sessionId = String(c.session_id ?? "").trim();
          if (!sessionId && lite) {
            const hintSessionId = readHomeClassSessionHint(classId);
            if (hintSessionId) {
              sessionId = hintSessionId;
              c = {
                ...c,
                session_id: hintSessionId,
              };
            }
          }
          if (sessionId) {
            storeHomeClassSessionHint(classId, sessionId, c.session_status);
          }

          nextClasses.push(c);
        }

        const classIds = nextClasses.map((c: MineClass) =>
          String(c.id ?? "").trim()
        );

        const slotCount = Number(classesJson.membership_count_billable ?? 0);
        const visibleClassIdsFromApi = Array.isArray(
          classesJson.debug?.visibility?.visibleClassIds
        )
          ? (classesJson.debug.visibility.visibleClassIds as string[])
          : classIds;
        const slotCountClassIds = Array.isArray(
          classesJson.debug?.visibility?.slotCountClassIds
        )
          ? (classesJson.debug.visibility.slotCountClassIds as string[])
          : visibleClassIdsFromApi;

        if (localHiddenDetected) {
          console.log("[home] localHiddenDetected=1 action=cleared_for_server_membership");
        }

        const visibleEqualsSlot =
          visibleClassIdsFromApi.length === slotCountClassIds.length &&
          visibleClassIdsFromApi.every(
            (cid, index) => cid === slotCountClassIds[index]
          );
        console.log(
          `[class-slots] device=${id.slice(-6)} limit=${String(classesJson.class_slots ?? "-")} ` +
            `count=${slotCount} slotCountClassIds=${slotCountClassIds.map((cid) => cid.slice(-6)).join(",") || "-"} ` +
            `visibleClassIds=${visibleClassIdsFromApi.map((cid) => cid.slice(-6)).join(",") || "-"} source=home_client`
        );
        console.log(
          visibleEqualsSlot
            ? `[class-slots] invariant-ok visibleEqualsSlot=1`
            : `[class-slots] invariant-violation visibleEqualsSlot=0`
        );

        if (slotCount > 0 && nextClasses.length === 0) {
          console.warn(
            `[home] joined-classes mismatch slotCount=${slotCount} visible=0 ` +
              `slotCountClassIds=${slotCountClassIds.map((cid) => cid.slice(-6)).join(",") || "-"}`
          );
        }

        if (classesJson.recruitment_session_ttl_unlimited === true) {
          setRecruitmentSessionTtlUnlimited(true);
          setRecruitmentSessionTtlMinutes(null);
        } else if (Number(classesJson.recruitment_session_ttl_minutes) > 0) {
          setRecruitmentSessionTtlUnlimited(false);
          setRecruitmentSessionTtlMinutes(
            Number(classesJson.recruitment_session_ttl_minutes)
          );
        }

        console.log(
          `[home] joined-classes source=class_memberships count=${nextClasses.length} ` +
            `classIds=${classIds.map((id) => id.slice(-6)).join(",") || "-"} reason=${reason}`
        );

        const applyClasses = nextClasses.filter((c) => {
          const classId = String(c.id ?? "").trim();
          if (!classId) return false;
          if (leftSucceededClassIdsRef.current.has(classId)) {
            console.log(`[home-leave] suppress class=${classId.slice(-6)}`);
            return false;
          }
          return true;
        });

        for (const suppressedId of [...leftSucceededClassIdsRef.current]) {
          const stillInRaw = rawClasses.some(
            (row) => String(row.id ?? "").trim() === suppressedId
          );
          if (!stillInRaw) {
            leftSucceededClassIdsRef.current.delete(suppressedId);
          }
        }

        setClasses((prev) => {
          const forceApply =
            reason === "invite_success" ||
            reason === "focus" ||
            reason === "visibility" ||
            reason === "manual";

          if (reason === "enrich" && prev.length > 0) {
            const byId = new Map(
              prev.map((row) => [String(row.id ?? "").trim(), row])
            );
            for (const row of applyClasses) {
              const classId = String(row.id ?? "").trim();
              if (!classId) continue;
              const existing = byId.get(classId);
              byId.set(
                classId,
                existing
                  ? {
                      ...existing,
                      ...row,
                      session_id:
                        row.session_id ?? existing.session_id ?? null,
                      status_label:
                        row.status_label ?? existing.status_label ?? "所属中",
                    }
                  : row
              );
            }
            return Array.from(byId.values()).sort((a, b) => {
              const at = a.created_at ? new Date(a.created_at).getTime() : 0;
              const bt = b.created_at ? new Date(b.created_at).getTime() : 0;
              return bt - at;
            });
          }

          if (
            !forceApply &&
            prev.length > 0 &&
            applyClasses.length === 0 &&
            slotCount <= 0
          ) {
            console.warn("[home] ignore empty classes snapshot once");
            return prev.filter(
              (c) =>
                !leftSucceededClassIdsRef.current.has(String(c.id ?? "").trim())
            );
          }

          return applyClasses;
        });

        // lite responses zero out unread_count — only trust full mine payloads.
        if (!lite) {
          setUnreadCountsReliable(true);
        }

        const expectedClassId = String(opts?.expectedClassId ?? "").trim();
        if (
          expectedClassId &&
          reason === "invite_success" &&
          !classIds.includes(expectedClassId)
        ) {
          if (inviteRetryTimerRef.current) {
            window.clearTimeout(inviteRetryTimerRef.current);
          }

          console.log("[home] fetchJoinedClasses retry scheduled", {
            expectedClassId,
          });

          inviteRetryTimerRef.current = window.setTimeout(() => {
            inviteRetryTimerRef.current = null;
            void fetchJoinedClasses("invite_success", {
              deviceId: id,
            });
          }, 800);
        }
      } catch (e) {
        console.error("[home] fetchJoinedClasses error", { reason, e });
        if (opts?.throwOnError) throw e;
      }
    },
    [deviceId]
  );

  const refreshSelfProfile = useCallback(async (id: string) => {
    const gen = ++profileFetchGenRef.current;
    const result = await fetchSelfProfile(id);
    if (gen !== profileFetchGenRef.current) return;

    if (result.ok) {
      setProfile((prev) => {
        const next = result.profile as Profile | null;
        if (!next || typeof next !== "object") return next;
        const nextPhoto = String(next.photo_path ?? "").trim();
        const prevPhoto = String(prev?.photo_path ?? "").trim();
        // Do not let a successful payload with empty photo_path wipe a
        // known-good home avatar (device/user row race).
        if (!nextPhoto && prevPhoto) {
          return { ...next, photo_path: prevPhoto };
        }
        return next;
      });
      setProfileChecked(true);
      logProfileExists(
        id,
        Boolean(
          result.profile &&
            typeof result.profile === "object" &&
            String(
              (result.profile as { display_name?: string }).display_name ?? ""
            ).trim()
        )
      );
      return;
    }

    // Keep last-good profile on transient failure so the avatar does not
    // flash back to the default while a concurrent/auth-raced fetch loses.
    setProfileChecked(true);
    logProfileExists(id, false);
  }, []);

  useEffect(() => {
    const id = String(deviceId ?? "").trim();
    if (!id) return;

    const {
      data: { subscription },
    } = supabaseAuthClient.auth.onAuthStateChange((event) => {
      if (event === "SIGNED_OUT") {
        // Drop prior account photo immediately so it cannot linger after logout.
        setProfile(null);
        void refreshSelfProfile(id);
        void fetchJoinedClasses("auth_sync", { deviceId: id });
        return;
      }
      if (
        event === "SIGNED_IN" ||
        event === "TOKEN_REFRESHED" ||
        event === "INITIAL_SESSION"
      ) {
        void refreshSelfProfile(id);
        void fetchJoinedClasses("auth_sync", { deviceId: id });
      }
    });

    return () => subscription.unsubscribe();
  }, [deviceId, fetchJoinedClasses, refreshSelfProfile]);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function loadOnlineCounts() {
      if (
        typeof document !== "undefined" &&
        document.visibilityState !== "visible"
      ) {
        return;
      }
      try {
        const [voiceRes, chatRes] = await Promise.all([
          fetch("/api/quick-talk/online-count?entryMode=voice", {
            cache: "no-store",
          }),
          fetch("/api/quick-talk/online-count?entryMode=chat", {
            cache: "no-store",
          }),
        ]);
        const voiceJson = await voiceRes.json().catch(() => null);
        const chatJson = await chatRes.json().catch(() => null);
        if (cancelled) return;
        setQuickTalkOnlineCount(
          voiceRes.ok && voiceJson?.ok === true && typeof voiceJson.count === "number"
            ? voiceJson.count
            : null
        );
        setQuickChatOnlineCount(
          chatRes.ok && chatJson?.ok === true && typeof chatJson.count === "number"
            ? chatJson.count
            : null
        );
      } catch {
        if (cancelled) return;
        setQuickTalkOnlineCount(null);
        setQuickChatOnlineCount(null);
      }
    }
    void loadOnlineCounts();
    const timer = window.setInterval(() => {
      void loadOnlineCounts();
    }, 15_000);
    function onVisibility() {
      if (document.visibilityState === "visible") {
        void loadOnlineCounts();
      }
    }
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  useEffect(() => {
    const id = String(deviceId ?? "").trim();
    if (!id) {
      setCanCreateClasses(null);
      return;
    }

    let alive = true;
    setCanCreateClasses(null);

    void (async () => {
      try {
        const er = await fetch("/api/user/entitlements", {
          method: "GET",
          headers: await buildDeviceAuthHeaders(id),
          cache: "no-store",
        });
        const ej = await er.json().catch(() => null);
        if (!alive) return;
        setCanCreateClasses(hasCreateClassEntitlement(ej));
      } catch {
        if (!alive) return;
        setCanCreateClasses(false);
      }
    })();

    return () => {
      alive = false;
    };
  }, [deviceId]);

  useEffect(() => {
    if (!mounted || authStatus === "loading" || !profileChecked) return;
    if (!hasMinimumProfile(profile)) {
      router.replace("/onboarding");
    }
  }, [mounted, authStatus, profileChecked, profile, router]);

  const reloadJoinWindow = useCallback(async () => {
    setJoinWindowLoadState("loading");
    try {
      const res = await fetch("/api/admission/status", { cache: "no-store" });
      const json = await readJsonSafe(res);

      console.log("[home] admission status =", json);

      if (!res.ok || !json?.ok) {
        setJoinWindowOpen(false);
        setJoinWindowText("");
        setJoinWindowLoadState("error");
        return;
      }

      setJoinWindowOpen(Boolean(json.open));
      setJoinWindowText(String(json.text ?? "").trim());
      setJoinWindowLoadState("ready");
    } catch (e) {
      console.warn("[home] admission status load failed", e);
      setJoinWindowOpen(false);
      setJoinWindowText("");
      setJoinWindowLoadState("error");
    }
  }, []);

  useEffect(() => {
    let cancelled = false;

    async function loadJoinWindow() {
      await reloadJoinWindow();
      if (cancelled) return;
    }

    void loadJoinWindow();

    const onVisible = () => {
      if (document.visibilityState === "visible") {
        void reloadJoinWindow();
      }
    };

    document.addEventListener("visibilitychange", onVisible);
    const timer = window.setInterval(() => {
      void reloadJoinWindow();
    }, 60_000);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [reloadJoinWindow]);

  const reloadExperienceStatus = useCallback(async () => {
    try {
      const res = await fetch("/api/experience/status", { cache: "no-store" });
      const json = await readJsonSafe(res);
      if (!json?.ok) {
        setExperiencePhase("hidden");
        setExperienceEvent(null);
        return;
      }
      const phase = String(json.phase ?? "hidden") as ExperiencePhase;
      setExperiencePhase(
        phase === "upcoming" || phase === "live" || phase === "full"
          ? phase
          : "hidden"
      );
      const ev = json.event;
      if (ev && typeof ev === "object") {
        setExperienceEvent({
          id: String(ev.id ?? ""),
          title: String(ev.title ?? "期間限定の体験会"),
          startsAtLabelJst: String(ev.startsAtLabelJst ?? ""),
          endsAtLabelJst: String(ev.endsAtLabelJst ?? ""),
          memberCount: Number(ev.memberCount ?? 0),
          maxMembers: Number(ev.maxMembers ?? 5),
        });
      } else {
        setExperienceEvent(null);
      }
    } catch {
      setExperiencePhase("hidden");
      setExperienceEvent(null);
    }
  }, []);

  useEffect(() => {
    void reloadExperienceStatus();
    const timer = window.setInterval(() => {
      void reloadExperienceStatus();
    }, 60_000);
    return () => window.clearInterval(timer);
  }, [reloadExperienceStatus]);

  useEffect(() => {
    let cancelled = false;
    homeMountStartMsRef.current = Date.now();
    homeEnrichStartedRef.current = false;

    (async () => {
      try {
        setLoading(true);
        setError("");
        // Do not clear profile here — a remount/searchParams refresh must not
        // drop a known-good photo to the default while the next fetch is in flight.
        setClasses([]);
        setMembersByClass({});
        setMembersLoadingByClass({});
        membersInitialLoadedRef.current = new Set();
        setPresenceByClass({});

        const id = String(getDeviceId() ?? "").trim();

        if (!cancelled) setDeviceId(id);

        if (!id) {
          console.warn("[home] deviceId missing on init");
          setProfile(null);
          setClasses([]);
          setError("device_id_missing");
          return;
        }

        logHomeEntryStart(id);
        if (!isValidDeviceUuid(id)) {
          logDeviceEnsureFailed(id, "invalid_uuid_format");
        } else {
          logDeviceEnsureStart(id);
          logDeviceEnsureSuccess(id, "home_mount");
        }

        const refreshFromQuery =
          (searchParams.get("refreshClasses") ?? "").trim() === "1";
        const refreshFromStorage = consumeJoinedClassesRefresh();
        const fetchReason =
          refreshFromQuery || refreshFromStorage.pending
            ? "invite_success"
            : "mount";

        const profilePromise = refreshSelfProfile(id);

        if (fetchReason === "mount") {
          homeEnrichPendingRef.current = true;
          await fetchJoinedClasses("mount", {
            deviceId: id,
            throwOnError: true,
            lite: true,
          });
        } else {
          homeEnrichPendingRef.current = false;
          await fetchJoinedClasses(fetchReason, {
            deviceId: id,
            throwOnError: true,
            expectedClassId: refreshFromStorage.classId,
          });
        }

        if (!cancelled) {
          const mountMs =
            homeMountStartMsRef.current != null
              ? Date.now() - homeMountStartMsRef.current
              : 0;
          logHomeJoinedClasses(mountMs);
          logHomeFirstPaint(mountMs);
          setLoading(false);

          if (!homeEnrichStartedRef.current && fetchReason === "mount") {
            homeEnrichStartedRef.current = true;
            window.setTimeout(() => {
              void fetchJoinedClasses("enrich", { deviceId: id }).finally(
                () => {
                  if (!homeEnrichPendingRef.current) return;
                  homeEnrichPendingRef.current = false;
                  setMembersLoadGate((n) => n + 1);
                }
              );
            }, 0);
          }
        }

        await profilePromise;
      } catch (e: any) {
        console.error("[home] load error", e);
        if (!cancelled) {
          setError(e?.message || "読み込みに失敗しました");
          setClasses([]);
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
      if (inviteRetryTimerRef.current) {
        window.clearTimeout(inviteRetryTimerRef.current);
        inviteRetryTimerRef.current = null;
      }
    };
  }, [dev, fetchJoinedClasses, refreshSelfProfile, searchParams]);

  useEffect(() => {
    function runRefresh(reason: "focus" | "visibility") {
      void refreshCurrentClass();
      const pending = peekJoinedClassesRefresh();
      if (pending.pending) {
        const consumed = consumeJoinedClassesRefresh();
        void fetchJoinedClasses("invite_success", {
          expectedClassId: consumed.classId,
        });
        return;
      }

      void fetchJoinedClasses(reason);
    }

    const onVisible = () => {
      if (document.visibilityState === "visible") {
        runRefresh("visibility");
      }
    };

    const onFocus = () => {
      runRefresh("focus");
    };

    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) {
        void refreshCurrentClass();
        const pending = consumeJoinedClassesRefresh();
        void fetchJoinedClasses(
          pending.pending ? "invite_success" : "focus",
          { expectedClassId: pending.classId }
        );
      }
    };

    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onFocus);
    window.addEventListener("pageshow", onPageShow);

    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("pageshow", onPageShow);
    };
  }, [fetchJoinedClasses, refreshCurrentClass]);

  useEffect(() => {
    if (!deviceId) return;
    if (!classes.length) return;

    const timer = window.setInterval(() => {
  if (typeof document !== "undefined" && document.visibilityState !== "visible") {
    return;
  }

  classes.forEach((c) => {
        fetch("/api/class/presence", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            classId: c.id,
            deviceId,
            screen: "home",
            sessionId: null,
          }),
          cache: "no-store",
        }).catch((e) => {
          console.warn("[home] presence heartbeat failed", c.id, e);
        });
      });
    }, 15000);

    classes.forEach((c) => {
      fetch("/api/class/presence", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          classId: c.id,
          deviceId,
          screen: "home",
          sessionId: null,
        }),
        cache: "no-store",
      }).catch((e) => {
        console.warn("[home] initial presence heartbeat failed", c.id, e);
      });
    });

    return () => {
      window.clearInterval(timer);
    };
  }, [deviceId, classes]);

  
  useEffect(() => {
    if (!classes.length) return;
    if (homeEnrichPendingRef.current) {
      console.log("[home-perf] members defer reason=enrich_pending");
      return;
    }

    let cancelled = false;
    const membersDeferMs = 150;

async function loadMembersAndPresence() {
  if (typeof document !== "undefined" && document.visibilityState !== "visible") {
    return;
  }
  if (homeEnrichPendingRef.current) {
    return;
  }

  const classIds = classes.map((c) => c.id).filter(Boolean);
  const viewerId = String(deviceId ?? "").trim();
  let shouldRefreshJoinedClasses = false;
  const loadGen = ++membersLoadGenRef.current;
  const loadStartMs = Date.now();
  let membersFirstPaintMs: number | null = null;
  let statusPresenceDoneMs: number | null = null;

  const pendingInitialLoadIds = classIds.filter(
    (classId) => !membersInitialLoadedRef.current.has(classId)
  );
  if (pendingInitialLoadIds.length > 0) {
    setMembersLoadingByClass((prev) => {
      const next = { ...prev };
      for (const classId of pendingInitialLoadIds) {
        next[classId] = true;
      }
      return next;
    });
  }

  const isStale = () =>
    cancelled || loadGen !== membersLoadGenRef.current;

  function paintMembersEarly(classId: string, members: ClassMember[], sessionId: string) {
    if (isStale()) return;
    if (membersFirstPaintMs == null) {
      membersFirstPaintMs = Date.now() - loadStartMs;
    }
    setMembersByClass((prev) => ({ ...prev, [classId]: members }));
    prevMembersRef.current = {
      ...prevMembersRef.current,
      [classId]: members,
    };
    membersInitialLoadedRef.current.add(classId);
    setMembersLoadingByClass((prev) => ({ ...prev, [classId]: false }));
    if (sessionId) {
      sessionMemberIdsByClassRef.current[classId] =
        deviceIdsFromMembers(members);
    }
  }

  async function fetchPresenceRows(
    classId: string,
    sessionId: string,
    sessionMemberIds: Set<string>
  ): Promise<PresenceRow[]> {
    try {
      const presenceRes = await fetch(
        `/api/class/presence?classId=${encodeURIComponent(classId)}`,
        { cache: "no-store" }
      );
      const presenceJson = await readJsonSafe(presenceRes);
      const presenceItems = Array.isArray(presenceJson?.items)
        ? presenceJson.items
        : Array.isArray(presenceJson?.presence)
          ? presenceJson.presence
          : [];

      const presenceMap: Record<string, PresenceRow> = {};
      let ignoredNonMember = 0;
      let ignoredStale = 0;
      const mappedRows: PresenceRow[] = [];
      for (const raw of presenceItems) {
        const mapped = mapPresenceApiRow(
          raw as Record<string, unknown>,
          sessionId
        );
        if (!mapped) continue;
        const did = String(mapped.device_id ?? "").trim();
        if (!did) continue;
        if (sessionMemberIds.size > 0 && !sessionMemberIds.has(did)) {
          ignoredNonMember += 1;
          continue;
        }
        mappedRows.push(mapped as PresenceRow);
      }
      for (const mapped of pickLatestPresenceByDeviceId(mappedRows)) {
        const did = String(mapped.device_id ?? "").trim();
        if (!did) continue;
        const seen = mapped.last_seen_at;
        const t = seen ? new Date(seen).getTime() : NaN;
        const fresh =
          Number.isFinite(t) && Date.now() - t <= PRESENCE_FRESH_MS_HOME;
        if (!fresh) {
          ignoredStale += 1;
          continue;
        }
        presenceMap[did] = mapped;
      }
      if (ignoredNonMember > 0 || ignoredStale > 0) {
        console.log(
          `[home] presence filtered class=${classId.slice(-6)} ` +
            `ignoredNonMember=${ignoredNonMember} ignoredStale=${ignoredStale} ` +
            `kept=${Object.keys(presenceMap).length}`
        );
      }
      return Object.values(presenceMap);
    } catch (e) {
      console.warn("[home] presence load failed", classId, e);
      return [];
    }
  }

  try {
    const results = await Promise.all(
      classIds.map(async (classId) => {
        try {
          let members: ClassMember[] = [];
          let presence: PresenceRow[] = [];
          let membersFetchFailed = false;

          const classRow = classes.find((c) => c.id === classId);
          const sessionId = String(classRow?.session_id ?? "").trim();

          try {
            const membersUrl = sessionId
              ? `/api/class/members?classId=${encodeURIComponent(classId)}&sessionId=${encodeURIComponent(sessionId)}`
              : `/api/class/members?classId=${encodeURIComponent(classId)}`;
            const membersRes = await fetch(membersUrl, { cache: "no-store" });
            const membersJson = await readJsonSafe(membersRes);
            if (!membersRes.ok || membersJson?.ok === false) {
              membersFetchFailed = true;
              console.warn(
                "[home] members load failed",
                classId,
                membersJson?.error || membersRes.status
              );
            } else {
              members = Array.isArray(membersJson?.members)
                ? membersJson.members
                : [];
            }
          } catch (e) {
            membersFetchFailed = true;
            console.warn("[home] members load failed", classId, e);
          }

          if (membersFetchFailed) {
            return {
              classId,
              members: null,
              presence: null,
              fetchFailed: true,
              sessionMemberIds: new Set<string>(),
            };
          }

          // Paint roster as soon as members return; call/presence follow.
          paintMembersEarly(classId, members, sessionId);

          let sessionMemberIds = sessionId
            ? deviceIdsFromMembers(members)
            : new Set<string>();

          if (sessionId) {
            // lite=1 skips audit N+1; do NOT use fast=1 (hardcodes is_in_call).
            const statusPromise = (async () => {
              try {
                const statusQs = new URLSearchParams({
                  sessionId,
                  classId,
                  lite: "1",
                });
                const statusRes = await fetch(
                  `/api/session/status?${statusQs.toString()}`,
                  { cache: "no-store" }
                );
                const statusJson = await readJsonSafe(statusRes);
                if (statusJson?.ok && Array.isArray(statusJson.members)) {
                  return statusJson.members as ClassMember[];
                }
                console.warn(
                  "[home] session/status load failed",
                  classId,
                  statusJson?.error
                );
                return null;
              } catch (e) {
                console.warn("[home] session/status load failed", classId, e);
                return null;
              }
            })();

            const presencePromise = fetchPresenceRows(
              classId,
              sessionId,
              sessionMemberIds
            );

            const [statusMembers, presenceRows] = await Promise.all([
              statusPromise,
              presencePromise,
            ]);
            presence = presenceRows;

            if (statusMembers) {
              const merged = mergeHomeRosterWithStatusMembers(
                members,
                statusMembers
              );
              members = merged.members;
              sessionMemberIds = merged.sessionMemberIds;
            }
          } else {
            presence = await fetchPresenceRows(
              classId,
              sessionId,
              sessionMemberIds
            );
          }

          if (statusPresenceDoneMs == null) {
            statusPresenceDoneMs = Date.now() - loadStartMs;
          }

          if (
            viewerId &&
            sessionMemberIds.has(viewerId) &&
            isLocallyHiddenClass(classId) &&
            !isClassLeftLocally(classId)
          ) {
            console.log(
              `[home] clear-local-hidden reason=session_members_exists class=${classId.slice(-6)}`
            );
            clearLocallyHiddenClass(classId);
            shouldRefreshJoinedClasses = true;
          }

          if (isStale()) {
            return {
              classId,
              members: null,
              presence: null,
              fetchFailed: true,
              sessionMemberIds: new Set<string>(),
            };
          }

          return {
            classId,
            members,
            presence,
            fetchFailed: false,
            sessionMemberIds,
          };
        } catch (e) {
          console.warn(
            "[home] partial members/presence load failed",
            classId,
            e
          );

          return {
            classId,
            members: null,
            presence: null,
            fetchFailed: true,
            sessionMemberIds: new Set<string>(),
          };
        }
      })
    );

    if (!isStale()) {
      const sessionIdByClass = new Map(
        classIds.map((classId) => {
          const row = classes.find((c) => c.id === classId);
          return [classId, String(row?.session_id ?? "").trim() || null] as const;
        })
      );
      const requestPlan = planHomeMembersRequests({
        classIds,
        sessionIdByClass,
      });
      logHomeMembersPerf({
        gen: loadGen,
        classCount: classIds.length,
        membersFirstPaintMs,
        statusPresenceMs: statusPresenceDoneMs,
        totalMs: Date.now() - loadStartMs,
        requestCount: requestPlan.totalRequests,
        path: "early_members_parallel_status",
      });
    }

        if (shouldRefreshJoinedClasses && !isStale()) {
          void fetchJoinedClasses("session_members_exists", { deviceId });
        }

        if (isStale()) return;

        const nextMembersByClass: Record<string, ClassMember[]> = {};
        const nextPresenceByClass: Record<string, Record<string, PresenceRow>> = {};
        const nextMemberStatusByClass: Record<
          string,
          Record<string, UiParticipationStatus>
        > = {};
        const nextMemberInternalByClass: Record<
          string,
          Record<string, import("@/lib/memberStatus").InternalMemberStatus>
        > = {};

        for (const row of results) {
          const sessionMemberIds =
            row.sessionMemberIds ?? new Set<string>();
          sessionMemberIdsByClassRef.current[row.classId] = sessionMemberIds;

          if (row.fetchFailed || row.members == null) {
            nextMembersByClass[row.classId] =
              prevMembersRef.current[row.classId] ??
              membersByClass[row.classId] ??
              [];
            nextPresenceByClass[row.classId] =
              prevPresenceRef.current[row.classId] ??
              presenceByClass[row.classId] ??
              {};
            nextMemberStatusByClass[row.classId] =
              prevMemberStatusRef.current[row.classId] ?? {};
            continue;
          }

          const rowPresence = Array.isArray(row.presence) ? row.presence : [];

          nextMembersByClass[row.classId] = row.members;
          logMemberDisplayNamesFromApi(
            `home:${row.classId.slice(0, 8)}`,
            row.members
          );

          const presenceMap: Record<string, PresenceRow> = {};
          for (const p of rowPresence) {
            const key = String(p.device_id ?? "").trim();
            if (!key) continue;
            presenceMap[key] = p;
          }
          nextPresenceByClass[row.classId] = presenceMap;

          const classRow = classes.find((c) => c.id === row.classId);
          const sessionId = String(classRow?.session_id ?? "").trim();
          const prevStatuses =
            prevMemberStatusRef.current[row.classId] ?? {};
          const statusMap: Record<string, UiParticipationStatus> = {};
          const lastInSessionMap: Record<string, number> = {
            ...(lastInSessionAtByClassRef.current[row.classId] ?? {}),
          };
          const nowMs = Date.now();

          for (const member of row.members) {
            const memberId = String(member.device_id ?? "").trim();
            if (!memberId) continue;

            const inSession = sessionMemberIds.has(memberId);
            if (inSession) {
              lastInSessionMap[memberId] = nowMs;
            }

            const display = resolveParticipationDisplay({
              source: mergeMemberPresenceSource(
                member,
                presenceMap[memberId]
              ),
              currentSessionId: sessionId || null,
              freshMs: PRESENCE_FRESH_MS_HOME,
              previous: prevStatuses[memberId] ?? null,
              previousInternal:
                prevMemberInternalRef.current[row.classId]?.[memberId] ?? null,
              fetchFailed: row.fetchFailed,
              localExitedCall: hasLocalLeftCall(sessionId, memberId),
              context: "home",
              deviceId: memberId,
              inSessionMembers: inSession,
              inClassMembership: true,
              lastInSessionAt: inSession
                ? lastInSessionMap[memberId]
                : undefined,
            });
            const status = display.participation;
            statusMap[memberId] = status;
            if (!nextMemberInternalByClass[row.classId]) {
              nextMemberInternalByClass[row.classId] = {};
            }
            nextMemberInternalByClass[row.classId][memberId] =
              display.internal;

            const prevStatus = prevStatuses[memberId] ?? null;
            if (prevStatus !== status) {
              logParticipationStatusDecision({
                context: "home",
                deviceId: memberId,
                label: display.label,
                status,
                used: member.is_in_call
                  ? "is_in_call"
                  : presenceMap[memberId]
                    ? "presence"
                    : "member_fields",
                sources: {
                  is_in_call: member.is_in_call ?? null,
                  screen: member.screen ?? presenceMap[memberId]?.screen ?? null,
                  last_seen_at:
                    member.last_seen_at ??
                    presenceMap[memberId]?.last_seen_at ??
                    null,
                  presence_session_id:
                    member.presence_session_id ??
                    presenceMap[memberId]?.presence_session_id ??
                    null,
                  sessionId: sessionId || null,
                  fetchFailed: row.fetchFailed,
                },
              });
            }
          }

          nextMemberStatusByClass[row.classId] = statusMap;
          prevMemberInternalRef.current[row.classId] =
            nextMemberInternalByClass[row.classId] ?? {};
          lastInSessionAtByClassRef.current[row.classId] = lastInSessionMap;
        }

        const prev = prevPresenceRef.current;
        const prevStatusesAll = prevMemberStatusRef.current;

        for (const c of classes) {
          const classId = c.id;
          const classTitle = formatClassLabel(c);
          const sessionId = String(c.session_id ?? "").trim();
          const members = nextMembersByClass[classId] ?? [];
          const presenceMap = nextPresenceByClass[classId] ?? {};
          const prevPresenceMap = prev[classId] ?? {};
          const prevStatusMap = prevStatusesAll[classId] ?? {};
          const lastInSessionAtMap =
            lastInSessionAtByClassRef.current[classId] ?? {};
          const sessionMemberIds =
            sessionMemberIdsByClassRef.current[classId] ?? new Set<string>();
          const freshMs = getPresenceFreshMsForContext("home");
          const presenceCounts = countPresenceStates(members, freshMs);
          logMemberSource({
            context: "home",
            sessionId: sessionId || undefined,
            sessionMembers: sessionMemberIds.size || members.length,
            presenceActive: presenceCounts.presenceActive,
            presenceStale: presenceCounts.presenceStale,
            displayMembers: members.length,
            extra: `class=${classId.slice(-6)}`,
          });

          for (const member of members) {
            const memberId = String(member.device_id ?? "").trim();
            if (!memberId || memberId === deviceId) continue;

            const inSession = sessionMemberIds.has(memberId);
            const prevDisplay =
              prevStatusMap[memberId] != null
                ? {
                    participation: prevStatusMap[memberId]!,
                    internal:
                      prevMemberInternalRef.current[classId]?.[memberId] ??
                      null,
                  }
                : null;
            const prevStatus = prevDisplay?.participation ?? null;
            const nextDisplay =
              nextMemberStatusByClass[classId]?.[memberId] != null
                ? {
                    participation:
                      nextMemberStatusByClass[classId]![memberId]!,
                    internal:
                      prevMemberInternalRef.current[classId]?.[memberId] ??
                      null,
                  }
                : resolveParticipationDisplay({
                    source: mergeMemberPresenceSource(
                      member,
                      presenceMap[memberId]
                    ),
                    currentSessionId: sessionId || null,
                    freshMs: PRESENCE_FRESH_MS_HOME,
                    previous: prevStatus,
                    previousInternal: prevDisplay?.internal ?? null,
                    context: "home",
                    deviceId: memberId,
                    inSessionMembers: inSession,
                    inClassMembership: true,
                    lastInSessionAt: inSession
                      ? lastInSessionAtMap[memberId]
                      : undefined,
                  });
            const nextStatus = nextDisplay.participation;

            if (
              prevStatus !== "in_call" &&
              nextStatus === "in_call" &&
              nextDisplay.internal === "in_voice"
            ) {
              pushBrowserNotification(
                notificationsEnabled,
                "通話が始まりました",
                `${formatMemberDisplayName(member)}さんが「${classTitle}」で通話中です`
              );
            }

            if (
              prevStatus === "offline" &&
              (nextStatus === "waiting" || nextStatus === "in_call")
            ) {
              pushBrowserNotification(
                notificationsEnabled,
                "クラスメートがオンラインになりました",
                `${formatMemberDisplayName(member)}さんが「${classTitle}」に来ています`
              );
            }
          }
        }

        prevPresenceRef.current = nextPresenceByClass;
        prevMembersRef.current = nextMembersByClass;
        prevMemberStatusRef.current = nextMemberStatusByClass;
        setMembersByClass(nextMembersByClass);
        setPresenceByClass(nextPresenceByClass);

        for (const classId of classIds) {
          membersInitialLoadedRef.current.add(classId);
        }
        setMembersLoadingByClass((prev) => {
          const next = { ...prev };
          for (const classId of classIds) {
            next[classId] = false;
          }
          return next;
        });
      } catch (e) {
        console.error("[home] members/presence load failed", e);
        for (const classId of classIds) {
          membersInitialLoadedRef.current.add(classId);
        }
        setMembersLoadingByClass((prev) => {
          const next = { ...prev };
          for (const classId of classIds) {
            next[classId] = false;
          }
          return next;
        });
      }
    }

    const initialTimer = window.setTimeout(() => {
      void loadMembersAndPresence();
    }, membersDeferMs);

const onVisible = () => {
  if (document.visibilityState === "visible") {
    void loadMembersAndPresence();
  }
};

document.addEventListener("visibilitychange", onVisible);

const timer = window.setInterval(loadMembersAndPresence, 20000);

const watchedClassIds = classes.map((c) => c.id).filter(Boolean);
const channels = watchedClassIds
  .map((classId) => {
    if (!classId) return null;
    let debounce: number | null = null;
    return supabase
      .channel(`home-class-members-${classId}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "class_memberships",
          filter: `class_id=eq.${classId}`,
        },
        () => {
          if (debounce) window.clearTimeout(debounce);
          debounce = window.setTimeout(() => {
            void loadMembersAndPresence();
          }, 400);
        }
      )
      .subscribe();
  })
  .filter(Boolean);

return () => {
  cancelled = true;
  window.clearTimeout(initialTimer);
  window.clearInterval(timer);
  document.removeEventListener("visibilitychange", onVisible);
  for (const channel of channels) {
    if (channel) void supabase.removeChannel(channel);
  }
};
  }, [classes, deviceId, fetchJoinedClasses, membersLoadGate, notificationsEnabled]);

  useEffect(() => {
    if (!classes.length || !deviceId) return;

    let cancelled = false;

    async function pollMessages() {
  if (typeof document !== "undefined" && document.visibilityState !== "visible") {
    return;
  }

  try {
        const results = await Promise.all(
          classes.map(async (c) => {
            const res = await fetch("/api/class/messages", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({
                classId: c.id,
                deviceId,
                limit: 20,
              }),
              cache: "no-store",
            });

            const json = await readJsonSafe(res);

            return {
              classId: c.id,
              classTitle: formatClassLabel(c),
              messages: Array.isArray(json?.messages) ? json.messages : [],
            };
          })
        );

        if (cancelled) return;

        for (const row of results) {
          const messages = row.messages as ClassMessage[];
          if (!messages.length) continue;

          const latest = messages[messages.length - 1];
          const latestId = Number(latest?.id ?? 0);
          const prevId = Number(prevMessageIdsRef.current[row.classId] ?? 0);

          if (!prevId) {
            prevMessageIdsRef.current[row.classId] = latestId;
            continue;
          }

          if (latestId > prevId) {
            const newMessages = messages.filter((m) => Number(m.id) > prevId);

            for (const msg of newMessages) {
              const senderId = String(msg.device_id ?? "").trim();
              if (!senderId || senderId === deviceId) continue;

              const members = membersByClass[row.classId] ?? [];
              const senderMember = members.find((m) => m.device_id === senderId);
              const senderName = formatMemberDisplayName(senderMember ?? {});
              const sender =
                senderName === DISPLAY_NAME_FALLBACK ? "クラスメート" : senderName;

              const body =
                String(msg.message ?? "").trim() || "新しいメッセージがあります";

              pushBrowserNotification(
                notificationsEnabled,
                `新着メッセージ（${row.classTitle}）`,
                `${sender}: ${body}`
              );
            }

            prevMessageIdsRef.current[row.classId] = latestId;
          }
        }
      } catch (e) {
        console.error("[home] message polling failed", e);
      }
    }

    void pollMessages();

const onVisible = () => {
  if (document.visibilityState === "visible") {
    void pollMessages();
  }
};

document.addEventListener("visibilitychange", onVisible);

const timer = window.setInterval(pollMessages, 30000);

return () => {
  cancelled = true;
  window.clearInterval(timer);
  document.removeEventListener("visibilitychange", onVisible);
};
  }, [classes, deviceId, membersByClass, notificationsEnabled]);

  const dismissInAppToast = useCallback((id: string) => {
    setInAppToasts((prev) => prev.filter((toast) => toast.id !== id));
    const timer = toastTimersRef.current.get(id);
    if (timer) {
      window.clearTimeout(timer);
      toastTimersRef.current.delete(id);
    }
  }, []);

  const pushInAppToast = useCallback(
    (item: InAppToastItem) => {
      if (seenNotificationIdsRef.current.has(item.id)) return;
      seenNotificationIdsRef.current.add(item.id);

      setInAppToasts((prev) => {
        if (prev.some((toast) => toast.id === item.id)) return prev;
        return [...prev, item].slice(-4);
      });

      const timer = window.setTimeout(() => {
        dismissInAppToast(item.id);
      }, 5000);
      toastTimersRef.current.set(item.id, timer);
    },
    [dismissInAppToast]
  );

  useEffect(() => {
    lastNotificationSinceRef.current = null;
    seenNotificationIdsRef.current.clear();
  }, [deviceId]);

  useEffect(() => {
    if (!deviceId || classes.length === 0) return;

    let cancelled = false;

    async function pollNotificationFeed() {
      if (
        typeof document !== "undefined" &&
        document.visibilityState !== "visible"
      ) {
        return;
      }

      const bootstrapIso = new Date().toISOString();
      if (!lastNotificationSinceRef.current) {
        lastNotificationSinceRef.current = bootstrapIso;
        return;
      }

      try {
        const res = await fetch(
          `/api/class/notifications/feed?device_id=${encodeURIComponent(
            deviceId
          )}&since=${encodeURIComponent(lastNotificationSinceRef.current)}`,
          { cache: "no-store" }
        );
        const json = await readJsonSafe(res);
        if (cancelled || !res.ok || !json?.ok) return;

        const events = Array.isArray(json.events) ? json.events : [];
        let hadNew = false;

        for (const event of events) {
          const id = String(event?.id ?? "").trim();
          const classId = String(event?.class_id ?? "").trim();
          if (!id || !classId) continue;

          pushInAppToast({
            id,
            classId,
            className: String(event?.class_name ?? "").trim() || "クラス",
            message:
              String(event?.toast_message ?? "").trim() ||
              "新しいお知らせがあります",
          });
          hadNew = true;
        }

        const cursor = String(json?.cursor ?? "").trim();
        if (cursor) {
          lastNotificationSinceRef.current = cursor;
        } else if (events.length === 0) {
          lastNotificationSinceRef.current = bootstrapIso;
        }

        if (hadNew) {
          void fetchJoinedClasses("notification_toast");
        }
      } catch (e) {
        console.error("[home] notification feed polling failed", e);
      }
    }

    void pollNotificationFeed();

    const onVisible = () => {
      if (document.visibilityState === "visible") {
        void pollNotificationFeed();
      }
    };

    document.addEventListener("visibilitychange", onVisible);
    const timer = window.setInterval(pollNotificationFeed, 15000);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [deviceId, classes.length, fetchJoinedClasses, pushInAppToast]);

  useEffect(() => {
    return () => {
      for (const timer of toastTimersRef.current.values()) {
        window.clearTimeout(timer);
      }
      toastTimersRef.current.clear();
    };
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;

    const pushOpenClassId = String(
      searchParams.get("pushOpenClassId") ?? ""
    ).trim();
    if (!pushOpenClassId || !classes.length || openingClassId) return;
    if (handledPushOpenClassIdRef.current === pushOpenClassId) return;

    const target = classes.find(
      (row) => String(row.id ?? "").trim() === pushOpenClassId
    );
    if (!target) return;

    handledPushOpenClassIdRef.current = pushOpenClassId;

    try {
      const params = new URLSearchParams(searchParams.toString());
      params.delete("pushOpenClassId");
      const qs = params.toString();
      const basePath = pathname || window.location.pathname || "/";
      router.replace(qs ? `${basePath}?${qs}` : basePath);
    } catch (e) {
      console.warn("[home] pushOpenClassId url cleanup failed", e);
    }

    void openClassRef.current(target);
  }, [searchParams, classes, openingClassId, pathname, router]);

  const visible = useMemo(() => {
    const byId = new Map<string, MineClass>();

    for (const c of classes ?? []) {
      const id = String(c.id ?? "").trim();
      if (!id) continue;
      if (leavingClassIdsRef.current.has(id)) continue;

      const prev = byId.get(id);
      const prevTime = prev?.created_at ? new Date(prev.created_at).getTime() : 0;
      const nextTime = c.created_at ? new Date(c.created_at).getTime() : 0;

      if (!prev || nextTime >= prevTime) {
        byId.set(id, c);
      }
    }

    const arr = Array.from(byId.values());
    arr.sort((a, b) => {
      const at = a.created_at ? new Date(a.created_at).getTime() : 0;
      const bt = b.created_at ? new Date(b.created_at).getTime() : 0;
      return bt - at;
    });
    return arr;
  }, [classes]);

  const accountPhotoPath =
    selfProfilePhotoPath ||
    String(profile?.photo_path ?? "").trim() ||
    null;
  const profileName = String(profile?.display_name ?? "").trim();
  const authLoading = authStatus === "loading";
  const welcomeName =
    profileName ||
    (authLoading || (authStatus === "authenticated" && !profile)
      ? ""
      : "ゲスト");
  const hasJoinedClasses = visible.length > 0 || Boolean(currentClass);
  const myClassSectionId = "cm-home-my-class";

  const scrollToMyClassSection = useCallback(() => {
    if (typeof window === "undefined") return;
    const el = document.getElementById(myClassSectionId);
    if (!el) return;

    const measureSafeAreaTop = () => {
      const probe = document.createElement("div");
      probe.setAttribute("aria-hidden", "true");
      probe.style.cssText =
        "position:fixed;top:0;left:0;width:0;height:env(safe-area-inset-top,0px);visibility:hidden;pointer-events:none;";
      document.body.appendChild(probe);
      const height = probe.getBoundingClientRect().height;
      probe.remove();
      return height;
    };

    const header = document.querySelector<HTMLElement>(
      ".cm-home-header, .cm-app-header"
    );
    const headerPos = header ? getComputedStyle(header).position : "";
    const headerOverlaps =
      headerPos === "sticky" || headerPos === "fixed";
    const headerHeight =
      headerOverlaps && header ? header.getBoundingClientRect().height : 0;
    // Comfortable gap under iOS chrome even when the header scrolls away.
    const offset = measureSafeAreaTop() + headerHeight + 16;

    // Avoid history/hash writes — Next.js App Router can remount on hash changes.
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        const y =
          el.getBoundingClientRect().top +
          (window.scrollY || window.pageYOffset) -
          offset;
        window.scrollTo({ top: Math.max(0, y), behavior: "smooth" });
      });
    });
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    if (window.location.hash !== `#${myClassSectionId}`) return;
    // Wait a tick so layout (empty/list) is ready; works with 0 classes too.
    const t = window.setTimeout(() => {
      scrollToMyClassSection();
    }, 80);
    return () => window.clearTimeout(t);
  }, [scrollToMyClassSection, visible.length]);

  async function tryOpenClassWithHintSession(params: {
    target: MineClass;
    hintSessionId: string;
    currentDeviceId: string;
  }): Promise<boolean> {
    const classId = String(params.target.id ?? "").trim();
    const hintSessionId = String(params.hintSessionId ?? "").trim();
    if (!classId || !hintSessionId) return false;

    const hintStartMs = Date.now();
    try {
      const qs = new URLSearchParams({
        sessionId: hintSessionId,
        classId,
        lite: "1",
        fast: "1",
      });
      qs.set("viewerDeviceId", params.currentDeviceId);

      const res = await fetch(`/api/session/status?${qs.toString()}`, {
        cache: "no-store",
      });
      const json = await readJsonSafe(res);
      const hintSessionMs = Date.now() - hintStartMs;

      if (!res.ok || !json?.ok) {
        console.log(
          `[home openClass] hint-session-check-failed class=${classId.slice(-6)} ` +
            `session=${hintSessionId.slice(-6)} ms=${hintSessionMs}`
        );
        return false;
      }

      const members = Array.isArray(json.members) ? json.members : [];
      const selfIn =
        members.some(
          (member: ClassMember) =>
            String(member.device_id ?? "").trim() === params.currentDeviceId
        ) || json.viewerState?.inSessionMembers === true;

      if (!selfIn || members.length < 1) {
        console.log(
          `[home openClass] hint-session-not-member class=${classId.slice(-6)} ` +
            `session=${hintSessionId.slice(-6)} members=${members.length}`
        );
        return false;
      }

      const sessionStatus = String(json.session?.status ?? "")
        .trim()
        .toLowerCase();
      if (
        sessionStatus === "closed" ||
        sessionStatus === "ended" ||
        sessionStatus === "expired"
      ) {
        console.log(
          `[home openClass] hint-session-not-joinable class=${classId.slice(-6)} ` +
            `session=${hintSessionId.slice(-6)} status=${sessionStatus || "-"}`
        );
        return false;
      }

      if (isClassLeftLocally(classId)) {
        logHomeOpenClassBlocked(classId);
        return true;
      }

      clearClassLeftLocally(classId);
      storeHomeClassSessionHint(classId, hintSessionId, sessionStatus);
      {
        const homeMembers = membersByClass[classId] ?? [];
        const seedMembers =
          homeMembers.length > 0
            ? mergeHomeRosterWithStatusMembers(homeMembers, members as ClassMember[])
                .members
            : (members as ClassMember[]);
        seedRoomMembersFromHome(classId, hintSessionId, seedMembers);
      }
      console.log(
        `[home openClass] reuse-hint-session-direct session=${hintSessionId.slice(-6)} ` +
          `class=${classId.slice(-6)} members=${members.length} hintSessionMs=${hintSessionMs}`
      );

      const routeStartMs = Date.now();
      router.push(
        buildRoomUrl(classId, hintSessionId, { openJoinedClass: true })
      );
      logHomeOpenClassPerf({
        totalMs: Date.now() - hintStartMs,
        hintSessionMs,
        matchJoinMs: 0,
        routeMs: Date.now() - routeStartMs,
        path: "hint_reuse",
      });
      return true;
    } catch (e) {
      console.warn("[home openClass] hint-session-check error", e);
      return false;
    }
  }

  async function openClass(target: MineClass) {
    if (authStatus === "loading") return;
    const openStartMs = Date.now();
    let hintSessionMs = 0;
    let matchJoinMs = 0;

    try {
      setOpeningClassId(target.id);

      if (isClassLeftLocally(target.id)) {
        logHomeOpenClassBlocked(target.id);
        return;
      }

      const currentDeviceId = String(getDeviceId() ?? "").trim();
      if (!currentDeviceId) {
        alert("device_id_missing");
        return;
      }

      let hintSessionId = String(target.session_id ?? "").trim();
      const fallbackHint = readHomeClassSessionHint(target.id);
      if (!hintSessionId && fallbackHint) {
        hintSessionId = fallbackHint;
        console.log(
          `[home openClass] fallback-hint-session class=${String(target.id).slice(-6)} ` +
            `session=${fallbackHint.slice(-6)}`
        );
      }

      if (hintSessionId) {
        const hintStartMs = Date.now();
        const openedViaHint = await tryOpenClassWithHintSession({
          target,
          hintSessionId,
          currentDeviceId,
        });
        hintSessionMs = Date.now() - hintStartMs;
        if (openedViaHint) {
          return;
        }
      }

      const matchJoinStartMs = Date.now();
      const openBody = buildMatchJoinRequestBody({
        deviceId: currentDeviceId,
        openJoinedClassId: target.id,
        sessionId: hintSessionId || null,
        topicKey: target.topic_key,
        worldKey: target.world_key ?? "default",
        capacity: 5,
      });

      console.log(
        `[home openClass] resolve-joinable-session class=${String(target.id).slice(-6)} ` +
          `hintSession=${hintSessionId.slice(-6) || "-"} fallback=match-join-v2`
      );

      console.log("[home openClass] match-join-v2 request body =", openBody);

      const res = await fetch("/api/class/match-join-v2", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(await buildDeviceAuthHeaders(currentDeviceId)),
        },
        body: JSON.stringify(openBody),
        cache: "no-store",
      });

      const json = await readJsonSafe(res);
      console.log("[home openClass] match-join response =", json);

      if (!res.ok || !json?.ok) {
        if (json?.error === "class_slots_limit") {
          alert(
            `クラス参加上限に達しています。現在のプランでは最大 ${
              json?.classSlots ?? "指定"
            } クラスまで参加できます。不要なクラスを抜けるか、プランを変更してください。`
          );
          return;
        }

        if (
          json?.error === "match_deadline_passed" ||
          json?.error === "recruitment_closed" ||
          json?.error === "session_closed"
        ) {
          alert(
            json?.message ??
              (json?.error === "match_deadline_passed"
                ? "このクラスへの参加受付は締め切られました"
                : json?.error === "session_closed"
                  ? "このセッションは終了しています"
                  : "このクラスは現在募集していません")
          );
          return;
        }

        if (json?.error === "admission_closed") {
          alert(
            json?.message ??
              "現在は入学受付時間外です。受付時間になったら、もう一度お試しください。"
          );
          return;
        }

        if (json?.error === "membership_left") {
          logHomeOpenClassBlocked(target.id);
          return;
        }

        if (
          json?.error === "topic_not_active" ||
          json?.error === "topic_not_available" ||
          json?.error === "topic_recruitment_closed"
        ) {
          alert(json?.message ?? "このテーマは現在利用できません");
          return;
        }

        alert(json?.error || "open_class_failed");
        return;
      }

      const row = Array.isArray(json?.data) ? json.data[0] : json;

const classId = String(
  json?.classId ??
    json?.class_id ??
    row?.classId ??
    row?.class_id ??
    ""
).trim();

const sessionId = String(
  json?.sessionId ??
    json?.session_id ??
    row?.sessionId ??
    row?.session_id ??
    ""
).trim();

console.log("[home] resolved ids", { classId, sessionId, json });

      if (!classId || !sessionId) {
        alert("open_class_missing_ids");
        return;
      }

      const resolvedStatus = String(
        json?.sessionStatus ?? json?.session_status ?? ""
      )
        .trim()
        .toLowerCase();
      if (
        resolvedStatus === "closed" ||
        resolvedStatus === "expired" ||
        resolvedStatus === "ended"
      ) {
        console.warn("[home openClass] reject non-joinable session", {
          classId: classId.slice(-6),
          sessionId: sessionId.slice(-6),
          sessionStatus: resolvedStatus,
        });
        alert("このセッションは終了しています。もう一度お試しください。");
        return;
      }

      const selectionReason = String(
        json?.selectionReason ?? json?.selection_reason ?? ""
      ).trim();
      if (hintSessionId && hintSessionId !== sessionId) {
        console.log(
          `[home openClass] discard-stale-session oldSession=${hintSessionId.slice(-6)} ` +
            `newSession=${sessionId.slice(-6)} reason=${selectionReason || "api_resolved"}`
        );
        if (
          selectionReason.includes("create_new") ||
          selectionReason.includes("no_valid_active")
        ) {
          console.warn(
            `[home openClass] hint-rejected-detail class=${classId.slice(-6)} ` +
              `hintSession=${hintSessionId.slice(-6)} resolvedSession=${sessionId.slice(-6)} ` +
              `reason=${selectionReason} status=${resolvedStatus || "-"} ` +
              `memberCount=${String(json?.memberCount ?? json?.member_count ?? "-")} ` +
              `(see server [class-session] reject-hint-session)`
          );
        }
        if (
          selectionReason.includes("stale") &&
          !selectionReason.includes("ignore_recruitment_ttl_stale") &&
          !selectionReason.includes("hint_joinable_empty")
        ) {
          console.warn(
            "[home openClass] unexpected session switch — stale-only reason without member reuse"
          );
        }
      } else if (hintSessionId && hintSessionId === sessionId) {
        console.log(
          `[home openClass] reuse-hint-session session=${sessionId.slice(-6)} ` +
            `reason=${selectionReason || "hint_reused"}`
        );
      }

      if (isClassLeftLocally(classId)) {
        logHomeOpenClassBlocked(classId);
        return;
      }

      clearClassLeftLocally(classId);
      storeHomeClassSessionHint(classId, sessionId, resolvedStatus);
      seedRoomMembersFromHome(classId, sessionId);
      matchJoinMs = Date.now() - matchJoinStartMs;
      const routeStartMs = Date.now();
      router.push(buildRoomUrl(classId, sessionId, { openJoinedClass: true }));
      logHomeOpenClassPerf({
        totalMs: Date.now() - openStartMs,
        hintSessionMs,
        matchJoinMs,
        routeMs: Date.now() - routeStartMs,
        path: "match_join",
      });
    } catch (e: any) {
      console.error("[home openClass] error =", e);
      alert(e?.message || "open_class_failed");
    } finally {
      setOpeningClassId(null);
    }
  }
  openClassRef.current = openClass;

  async function joinExperienceSession() {
    if (!experienceEvent?.id || experienceBusy) return;
    if (!hasMinimumProfile(profile)) {
      router.push("/onboarding");
      return;
    }
    setExperienceBusy(true);
    try {
      const deviceId = getDeviceId();
      const res = await fetch("/api/experience/join", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(await buildDeviceAuthHeaders(deviceId)),
        },
        body: JSON.stringify({
          eventId: experienceEvent.id,
          deviceId,
        }),
      });
      const json = await readJsonSafe(res);
      if (!json?.ok) {
        if (json?.error === "event_full") {
          alert("体験会は満員です。ランダム通話をご利用ください。");
          void reloadExperienceStatus();
          return;
        }
        alert(
          json?.error === "event_not_started"
            ? "まだ開始前です。"
            : json?.error === "event_ended"
              ? "体験会は終了しました。"
              : json?.error === "feature_disabled"
                ? "体験会は現在ご利用いただけません。"
                : "体験会に入れませんでした。"
        );
        void reloadExperienceStatus();
        return;
      }
      const entry = prepareMatchedCallEntry({
        classId: String(json.classId ?? ""),
        sessionId: String(json.sessionId ?? ""),
        deviceId,
      });
      if (!entry.ok) {
        alert("通話画面を開けませんでした。");
        return;
      }
      const endsAt = String(json.endsAt ?? "");
      const path =
        entry.callPath +
        `&experience=1` +
        (endsAt ? `&experienceEndsAt=${encodeURIComponent(endsAt)}` : "");
      void trackFunnelEvent({
        eventName: "call_started",
        deviceId,
        sessionId: String(json.sessionId ?? ""),
        classId: String(json.classId ?? ""),
        meta: { source: "experience_session", eventId: experienceEvent.id },
      });
      router.push(path);
    } catch (e: unknown) {
      console.error("[home experience join]", e);
      alert("体験会への参加に失敗しました。");
    } finally {
      setExperienceBusy(false);
      void reloadExperienceStatus();
    }
  }

  async function quickJoinFreeMatch(entryMode: "voice" | "chat") {
    try {
      if (
        !guardMatchJoinAdmission({
          loadState: joinWindowLoadState,
          joinWindowOpen,
          ignoreAdmission: opsTestFlags.ignoreAdmission,
        })
      ) {
        return;
      }

      setQuickBusy(true);
      setQuickBusyMode(entryMode);

      const currentDeviceId = String(getDeviceId() ?? "").trim();
      if (!currentDeviceId) {
        alert("device_id_missing");
        return;
      }

      if (!hasMinimumProfile(profile)) {
        router.push("/onboarding");
        return;
      }

      const quickBody = buildMatchJoinRequestBody({
        deviceId: currentDeviceId,
        topicKey: null,
        worldKey: "default",
        capacity: 5,
        entryMode,
      });

      console.log(
        `[match-join] click device=${currentDeviceId.slice(-6)} topic=free prefs=default`
      );

      const prepPromise =
        entryMode === "voice"
          ? prepareImmediateCallJoin({
              source: "home_voice",
              deviceId: currentDeviceId,
            })
          : Promise.resolve(null);

      const res = await fetch("/api/class/match-join-v2", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(await buildDeviceAuthHeaders(currentDeviceId)),
        },
        body: JSON.stringify(quickBody),
        cache: "no-store",
      });

      const json = await readJsonSafe(res);
      console.log(
        `[match-join] response class=${String(json?.classId ?? "").slice(-6)} ` +
          `session=${String(json?.sessionId ?? "").slice(-6)} ` +
          `createdNew=${Boolean(json?.createdNewClass)} joinedExisting=${Boolean(json?.reused) || Boolean(json?.raceMerged)} ` +
          `requestId=${String(json?.requestId ?? "").slice(0, 8)}`
      );

      if (!res.ok || !json?.ok) {
        if (json?.error === "class_slots_limit") {
          alert(
            `クラス参加上限に達しています。現在のプランでは最大 ${
              json?.classSlots ?? "指定"
            } クラスまで参加できます。不要なクラスを抜けるか、プランを変更してください。`
          );
          return;
        }

        if (
          json?.error === "admission_closed" ||
          json?.error === "match_deadline_passed" ||
          json?.error === "recruitment_closed"
        ) {
          if (json?.error === "admission_closed") {
            alert("現在入学受付時間外です。");
            return;
          }

          alert(
            json?.message ??
              (json?.error === "match_deadline_passed"
                ? "このクラスへの参加受付は締め切られました"
                : "このクラスは現在募集していません")
          );
          return;
        }

        alert(json?.error || "quick_join_failed");
        return;
      }

      const { classId, sessionId } = resolveMatchJoinSessionIds(
        json as Record<string, unknown>
      );

      console.log("[home quick] resolved ids", { classId, sessionId, json });

      if (!classId || !sessionId) {
        alert("quick_join_missing_ids");
        return;
      }

      clearClassLeftLocally(classId);

      if (entryMode === "chat") {
        const roomPath = buildMatchedRoomPath(classId, sessionId);
        void trackFunnelEvent({
          eventName: "talk_cta_clicked",
          deviceId: currentDeviceId,
          sessionId,
          classId,
          meta: { source: "home_free_chat", entryMode: "chat" },
        });
        router.push(roomPath);
        return;
      }

      const entry = prepareMatchedCallEntry({
        classId,
        sessionId,
        deviceId: currentDeviceId,
      });
      if (!entry.ok) {
        alert(entry.error);
        return;
      }
      await prepPromise;
      adoptMicCacheForSession(sessionId);
      void trackFunnelEvent({
        eventName: "call_started",
        deviceId: currentDeviceId,
        sessionId,
        classId,
        meta: { source: "quick_join_immediate" },
      });
      router.push(entry.callPath);
    } catch (e: any) {
      console.error("[home quick free] error =", e);
      alert(e?.message || "quick_join_failed");
    } finally {
      setQuickBusy(false);
      setQuickBusyMode(null);
    }
  }

  function recordLeaveSuccess(classId: string) {
    fetchJoinedClassesGenRef.current += 1;
    leftSucceededClassIdsRef.current.add(classId);
    console.log(`[home-leave] suppress class=${classId.slice(-6)}`);
    removeClassFromHomeState(classId);
    console.log(`[home-leave] success class=${classId.slice(-6)}`);
  }

  function removeClassFromHomeState(classId: string) {
    const sessionId = String(
      classes.find((c) => String(c.id ?? "").trim() === classId)?.session_id ??
        readHomeClassSessionHint(classId) ??
        ""
    ).trim();
    if (sessionId) {
      clearSessionMembersSnapshot(sessionId, classId);
    }
    markClassLeftLocally(classId);
    clearHomeClassSessionHint(classId);
    setClasses((prev) => prev.filter((c) => String(c.id ?? "").trim() !== classId));
    setMembersByClass((prev) => {
      const next = { ...prev };
      delete next[classId];
      return next;
    });
    setPresenceByClass((prev) => {
      const next = { ...prev };
      delete next[classId];
      return next;
    });
    prevMembersRef.current = { ...prevMembersRef.current };
    delete prevMembersRef.current[classId];
    prevPresenceRef.current = { ...prevPresenceRef.current };
    delete prevPresenceRef.current[classId];
    delete prevMemberStatusRef.current[classId];
    delete sessionMemberIdsByClassRef.current[classId];
    delete prevMemberInternalRef.current[classId];
    membersInitialLoadedRef.current.delete(classId);
    setMembersLoadingByClass((prev) => {
      const next = { ...prev };
      delete next[classId];
      return next;
    });
  }

  async function leaveClass(
    target: MineClass,
    opts: { source: string }
  ) {
    const classId = String(target.id ?? "").trim();

    if (!classId) return;

    if (opts.source !== CLASS_LEAVE_CONFIRMED_SOURCE) {
      console.log("[home-leave] blocked reason=missing_confirmed_source", {
        classId: classId.slice(-6),
        source: opts.source || "-",
      });
      return;
    }

    if (leavingClassIdsRef.current.has(classId)) {
      return;
    }

    if (!confirm("このクラスから脱退しますか？")) {
      return;
    }

    const currentDeviceId = String(getDeviceId() ?? deviceId ?? "").trim();
    if (!currentDeviceId) {
      alert("device_id_missing");
      return;
    }

    leavingClassIdsRef.current.add(classId);
    setLeavingClassId(classId);

    console.log("[home-leave] request", {
      classId,
      deviceId: currentDeviceId,
      source: CLASS_LEAVE_CONFIRMED_SOURCE,
    });

    try {
      const res = await fetch("/api/class/leave", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          deviceId: currentDeviceId,
          classId,
          source: CLASS_LEAVE_CONFIRMED_SOURCE,
        }),
        cache: "no-store",
      });

      const raw = await res.text().catch(() => "");
      let json: { ok?: boolean; error?: string } = {};
      try {
        json = raw ? JSON.parse(raw) : {};
      } catch {
        json = { error: raw || "invalid_json" };
      }

      const errorCode = String(json?.error ?? "").trim();
      const alreadyLeft = errorCode === "not_member";

      if (res.ok && json?.ok) {
        recordLeaveSuccess(classId);
        return;
      }

      if (alreadyLeft) {
        recordLeaveSuccess(classId);
        console.log("[home-leave] note=already-left", {
          classId: classId.slice(-6),
        });
        return;
      }

      if (errorCode === "missing_confirmed_source") {
        console.log("[home-leave] blocked reason=missing_confirmed_source");
        alert("クラス退出は確認ボタンからのみ実行できます。");
        return;
      }

      console.warn("[home-leave] failed", {
        classId,
        deviceId: currentDeviceId,
        status: res.status,
        error: errorCode || raw,
      });

      clearClassLeftLocally(classId);
      void fetchJoinedClasses("leave_rollback", { deviceId: currentDeviceId });
      alert(errorCode || `leave_failed (${res.status})`);
    } catch (e: any) {
      console.warn("[home-leave] failed", {
        classId,
        deviceId: currentDeviceId,
        error: e?.message ?? "unknown_error",
      });
      clearClassLeftLocally(classId);
      void fetchJoinedClasses("leave_rollback", { deviceId: currentDeviceId });
      alert(e?.message || "leave_failed");
    } finally {
      leavingClassIdsRef.current.delete(classId);
      setLeavingClassId(null);
    }
  }

  const homeStateClass = [
    "cm-home-body",
    loading && classes.length === 0 && !hasJoinedClasses && !currentClassLoading
      ? "cm-home-state-loading"
      : "",
    !loading && !hasJoinedClasses ? "cm-home-state-empty" : "",
    hasJoinedClasses ? "cm-home-state-loaded" : "",
    error ? "cm-home-state-error" : "",
    authLoading && hasJoinedClasses ? "cm-home-state-refreshing" : "",
  ]
    .filter(Boolean)
    .join(" ");

  if (
    loading &&
    classes.length === 0 &&
    !hasJoinedClasses &&
    !currentClassLoading
  ) {
    return (
      <div
        className={homeStateClass}
        style={{
          display: "grid",
          gap: 16,
        }}
      >
        <style>{HOME_DASHBOARD_LAYOUT_CSS + HOME_CTA_OVERRIDES_CSS}</style>
        <p
          className="cm-home-loading-line"
          style={{ margin: 0, color: "var(--cm-muted, #6b7280)" }}
        >
          読み込み中...
        </p>
      </div>
    );
  }

  const myClassRows = visible
    .map(toJoinedClassRow)
    .filter((row) => Boolean(row.classId));

  const showAccountUnreadDot = shouldShowAccountUnreadDot({
    unreadCountsReliable,
    unreadTotal: sumClassUnreadCounts(classes),
  });

  return (
    <div
      className={homeStateClass}
      style={{
        display: "grid",
        gap: 12,
      }}
    >
      <style>{HOME_DASHBOARD_LAYOUT_CSS + HOME_CTA_OVERRIDES_CSS}</style>

      <HomePromoBanner
        className="cm-stagger-1"
        chrome={
          <HomeHeader
            variant="onHero"
            displayName={welcomeName || "ゲスト"}
            photoPath={accountPhotoPath}
            hideWebPush
            trailing={
              <button
                type="button"
                className={[
                  "cm-app-header-menu-avatar",
                  showAccountUnreadDot ? "cm-account-avatar--unread" : "",
                ]
                  .filter(Boolean)
                  .join(" ")}
                aria-label={
                  showAccountUnreadDot
                    ? "メニューを開く（未読あり）"
                    : "メニューを開く"
                }
                aria-expanded={menuOpen}
                onClick={() => setMenuOpen(true)}
              >
                <CmAvatar
                  label={welcomeName || "ゲスト"}
                  sizePx={32}
                  photoPath={accountPhotoPath}
                />
                {showAccountUnreadDot ? (
                  <span className="cm-account-unread-dot" aria-hidden />
                ) : null}
              </button>
            }
          />
        }
      />

      <HomeMenuSheet
        open={menuOpen}
        onClose={() => setMenuOpen(false)}
        notificationsEnabled={notificationsEnabled}
        notificationsBusy={notificationsBusy}
        onToggleNotifications={toggleNotifications}
        hideWebPush={isAppShellContext()}
        profileHref={withDev(buildProfileEditPath("/"))}
        myClassesHref={`${withDev("/")}#cm-home-my-class`}
        planHref={withDev("/premium")}
        billingHref={withDev("/billing")}
        accountHref={
          loggedIn
            ? withDev(buildShellAwareSettingsUrl())
            : withDev(buildShellAwareLoginUrl("/"))
        }
        accountLabel={accountLabel}
        loggedIn={loggedIn}
        aboutHref={withDev("/about")}
        legalHref={withDev("/terms")}
        discoverHref={withDev("/class/select")}
        displayName={welcomeName || "ゲスト"}
        photoPath={accountPhotoPath}
      />

      {iosInstallGuideOpen && dismissIosInstallGuide ? (
        <IosWebPushInstallGuide
          open={iosInstallGuideOpen}
          onClose={dismissIosInstallGuide}
        />
      ) : null}

      {error ? (
        <div
          className="cm-home-error cm-stagger-3"
          style={{ color: "#dc2626", fontWeight: 800, fontSize: 13 }}
        >
          {error}
        </div>
      ) : null}

      <QuickTalkCta
        busy={quickTalkBusy}
        disabled={matchJoinBlocked || quickTalkBusy || quickChatBusy || quickBusy}
        onlineCount={quickTalkOnlineCount}
        admissionStatusNotice={admissionStatusNotice}
        onAdmissionRefresh={() => {
          void reloadJoinWindow();
        }}
        onStart={() => {
          if (quickTalkBusy || quickChatBusy || quickBusy) return;
          if (!hasMinimumProfile(profile)) {
            router.push("/onboarding");
            return;
          }
          if (
            !guardMatchJoinAdmission({
              loadState: joinWindowLoadState,
              joinWindowOpen,
              ignoreAdmission: opsTestFlags.ignoreAdmission,
            })
          ) {
            return;
          }
          setQuickTalkBusy(true);
          const currentDeviceId = getDeviceId();
          void trackFunnelEvent({
            eventName: "quick_talk_cta_clicked",
            deviceId: currentDeviceId,
          });
          void prepareImmediateCallJoin({
            source: "quick_talk",
            deviceId: currentDeviceId,
            userMuted: false,
          });
          router.push(withDev("/quick-talk"));
        }}
      />

      <QuickChatCta
        busy={quickChatBusy}
        disabled={matchJoinBlocked || quickChatBusy || quickTalkBusy || quickBusy}
        onlineCount={quickChatOnlineCount}
        admissionStatusNotice={admissionStatusNotice}
        onAdmissionRefresh={() => {
          void reloadJoinWindow();
        }}
        onStart={() => {
          if (quickTalkBusy || quickChatBusy || quickBusy) return;
          if (!hasMinimumProfile(profile)) {
            router.push("/onboarding");
            return;
          }
          if (
            !guardMatchJoinAdmission({
              loadState: joinWindowLoadState,
              joinWindowOpen,
              ignoreAdmission: opsTestFlags.ignoreAdmission,
            })
          ) {
            return;
          }
          setQuickChatBusy(true);
          const currentDeviceId = getDeviceId();
          void trackFunnelEvent({
            eventName: "quick_chat_cta_clicked",
            deviceId: currentDeviceId,
          });
          router.push(withDev("/quick-chat"));
        }}
      />

      <HomeThemeGrid className="cm-stagger-3" />

      {quickBusyMode === "voice" ? (
        <CallConnectingOverlay label="接続中…" />
      ) : null}

      <div className="cm-stagger-5 cm-home-talk-hero">
        <ExperienceSessionCard
          phase={experiencePhase}
          event={experienceEvent}
          busy={experienceBusy}
          joinDisabled={
            experienceBusy || quickBusy || quickTalkBusy || quickChatBusy
          }
          onJoin={() => {
            void joinExperienceSession();
          }}
          onGoRandom={() => {
            const el = document.getElementById("cm-home-random");
            el?.scrollIntoView({ behavior: "smooth", block: "center" });
          }}
        />
        <RandomTalkCta
          voiceBusy={quickBusy && quickBusyMode === "voice"}
          chatBusy={quickBusy && quickBusyMode === "chat"}
          matchJoinDisabled={
            matchJoinBlocked || quickTalkBusy || quickChatBusy
          }
          admissionStatusNotice={admissionStatusNotice}
          onAdmissionRefresh={() => {
            void reloadJoinWindow();
          }}
          voiceLabel={adminCanBypassAdmission ? "テスト通話" : "通話"}
          chatLabel={adminCanBypassAdmission ? "テストチャット" : "チャット"}
          onVoiceJoin={() => {
            if (!hasMinimumProfile(profile)) {
              router.push("/onboarding");
              return;
            }
            if (
              !guardMatchJoinAdmission({
                loadState: joinWindowLoadState,
                joinWindowOpen,
                ignoreAdmission: opsTestFlags.ignoreAdmission,
              })
            ) {
              return;
            }
            void trackFunnelEvent({
              eventName: "talk_cta_clicked",
              deviceId: getDeviceId(),
              meta: { entryMode: "voice" },
            });
            void quickJoinFreeMatch("voice");
          }}
          onChatJoin={() => {
            if (!hasMinimumProfile(profile)) {
              router.push("/onboarding");
              return;
            }
            if (
              !guardMatchJoinAdmission({
                loadState: joinWindowLoadState,
                joinWindowOpen,
                ignoreAdmission: opsTestFlags.ignoreAdmission,
              })
            ) {
              return;
            }
            void trackFunnelEvent({
              eventName: "talk_cta_clicked",
              deviceId: getDeviceId(),
              meta: { entryMode: "chat" },
            });
            void quickJoinFreeMatch("chat");
          }}
        />
      </div>

      {/* Sole my-class section (heading + create + list/empty). */}
      <section
        id={myClassSectionId}
        className="cm-home-my-class-section cm-stagger-5"
      >
        <div className="cm-home-section-head">
          <h2 className="cm-home-section-title">マイクラス</h2>
          {canCreateClasses === true ? (
            <Link
              href={withDev("/class/create")}
              className="cm-home-section-link"
            >
              ＋ 作成
            </Link>
          ) : null}
        </div>
        {myClassRows.length > 0 ? (
          <div className="cm-my-class-list">
            {myClassRows.slice(0, 6).map((row) => {
              const members = membersByClass[row.classId] ?? [];
              return (
                <MyClassCard
                  key={row.classId}
                  row={row}
                  opening={openingClassId === row.classId}
                  leaving={leavingClassId === row.classId}
                  disabled={Boolean(openingClassId || leavingClassId)}
                  memberCount={members.length}
                  members={members.map((m) => ({
                    deviceId: String(m.device_id ?? "").trim(),
                    displayName: formatMemberDisplayName(m),
                    photoPath: m.photo_path ?? null,
                  }))}
                  onOpen={(target) => {
                    const mine = visible.find(
                      (c) => String(c.id ?? "").trim() === target.classId
                    );
                    if (mine) void openClass(mine);
                  }}
                  onLeave={(target) => {
                    const mine = visible.find(
                      (c) => String(c.id ?? "").trim() === target.classId
                    );
                    if (mine) {
                      void leaveClass(mine, {
                        source: CLASS_LEAVE_CONFIRMED_SOURCE,
                      });
                    }
                  }}
                />
              );
            })}
          </div>
        ) : (
          <MyClassEmpty canCreateClasses={canCreateClasses === true} />
        )}
      </section>
      {/* Lets the section scroll fully under the top inset on short pages. */}
      <div className="cm-home-scroll-end-pad" aria-hidden />

      {mounted ? <DevPanel deviceId={deviceId} /> : null}

      <NotificationPermissionPrompt
        deviceId={deviceId}
        enabled={notificationsEnabled}
        onEnabledChange={markNotificationsEnabled}
      />

      <InAppToastStack
        toasts={inAppToasts}
        onDismiss={dismissInAppToast}
        onOpen={(toast) => {
          dismissInAppToast(toast.id);
          const target = classes.find(
            (row) =>
              String(row.id ?? "").trim() === String(toast.classId).trim()
          );
          if (target) void openClass(target);
        }}
      />

      <MemberProfileModal
        target={profileTarget}
        onClose={() => setProfileTarget(null)}
      />
    </div>
  );
}
