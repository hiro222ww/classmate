/** Pure age-policy rules — safe to import from Client Components (no Supabase). */

/**
 * Service-wide eligibility floor (満15歳以上).
 * Distinct from ADULT_AGE_THRESHOLD (18) used for guardian consent / sensitive themes.
 */
export const SERVICE_MIN_AGE = 15;

/** Adult threshold: under this age requires guardian consent; sensitive themes stay 18+. */
export const ADULT_AGE_THRESHOLD = 18;

/** ON 時の年齢スライダー範囲（OFF 時の 130 とは別） */
export const MATCH_PREFS_SLIDER_MIN = 0;
export const MATCH_PREFS_SLIDER_MAX = 120;

export type AgeMode =
  | "post_high_school_only"
  | "minor_separated_test"
  | "open_16_plus";

const AGE_MODE_VALUES = new Set<AgeMode>([
  "post_high_school_only",
  "minor_separated_test",
  "open_16_plus",
]);

export function isMinorsExperimentAllowedEnv(): boolean {
  return process.env.ALLOW_MINORS_EXPERIMENT === "true";
}

/** 本番での管理画面からの未成年設定変更をブロック（読み取りは DB を尊重） */
export function isProductionAgeLocked(): boolean {
  return (
    process.env.NODE_ENV === "production" && !isMinorsExperimentAllowedEnv()
  );
}

export function parseAgeModeValue(value: unknown): AgeMode | null {
  if (typeof value === "string" && AGE_MODE_VALUES.has(value as AgeMode)) {
    return value as AgeMode;
  }

  if (typeof value === "object" && value !== null) {
    const obj = value as Record<string, unknown>;
    const nested = obj.age_mode ?? obj.mode;
    if (typeof nested === "string" && AGE_MODE_VALUES.has(nested as AgeMode)) {
      return nested as AgeMode;
    }
  }

  return null;
}

export function parseMinorsEnabledValue(value: unknown): boolean {
  if (value === true) return true;
  if (value === false || value == null) return false;

  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase();
    if (normalized === "true" || normalized === "1") return true;
    if (normalized === "false" || normalized === "0" || normalized === "") {
      return false;
    }
    try {
      return parseMinorsEnabledValue(JSON.parse(value));
    } catch {
      return false;
    }
  }

  if (typeof value === "number") {
    return value === 1;
  }

  if (typeof value === "object") {
    const obj = value as Record<string, unknown>;
    if (obj.enabled === true) return true;
    if (obj.minors_enabled === true) return true;
    if ("value" in obj) {
      return parseMinorsEnabledValue(obj.value);
    }
  }

  return false;
}

export function resolveMinorsEnabledFromSettings(
  settingsJson: unknown
): boolean {
  if (!settingsJson || typeof settingsJson !== "object") return false;
  const row = settingsJson as Record<string, unknown>;
  if (parseMinorsEnabledValue(row.minors_enabled)) return true;
  const nested = row.settings;
  if (nested && typeof nested === "object") {
    return parseMinorsEnabledValue(
      (nested as Record<string, unknown>).minors_enabled
    );
  }
  return false;
}

export function ageModeFromLegacyMinors(minorsEnabled: boolean): AgeMode {
  return minorsEnabled ? "minor_separated_test" : "post_high_school_only";
}

export function resolveAgeModeFromSettings(settingsJson: unknown): AgeMode {
  if (!settingsJson || typeof settingsJson !== "object") {
    return "post_high_school_only";
  }
  const row = settingsJson as Record<string, unknown>;
  const direct = parseAgeModeValue(row.age_mode);
  if (direct) return direct;
  return ageModeFromLegacyMinors(resolveMinorsEnabledFromSettings(settingsJson));
}

/** Client UI: production lock always uses adult-only match slider bounds. */
export function resolveClientAgeMode(settingsJson: unknown): AgeMode {
  if (!settingsJson || typeof settingsJson !== "object") {
    return "post_high_school_only";
  }
  const row = settingsJson as Record<string, unknown>;
  if (row.production_age_locked === true) {
    return "post_high_school_only";
  }
  return resolveAgeModeFromSettings(settingsJson);
}

export function serviceMinAgeUserMessage() {
  return `本サービスは満${SERVICE_MIN_AGE}歳以上の方がご利用いただけます。`;
}

/** @deprecated Prefer serviceMinAgeUserMessage for eligibility; kept for API error aliases. */
export function adultOnlyUserMessage() {
  return serviceMinAgeUserMessage();
}

export function guardianConsentRequiredMessage() {
  return "18歳未満の方は、親権者等の法定代理人の同意を得たうえでご利用ください。";
}

export type AgeFilterBounds = {
  sliderMin: number;
  sliderMax: number;
  defaultMin: number;
  defaultMax: number;
};

/** UI/API shared bounds for match-prefs age sliders. */
export function getAgeFilterBounds(
  _mode?: AgeMode,
  _selfAge?: number | null
): AgeFilterBounds {
  return {
    sliderMin: MATCH_PREFS_SLIDER_MIN,
    sliderMax: MATCH_PREFS_SLIDER_MAX,
    defaultMin: 18,
    defaultMax: 25,
  };
}

export function getDefaultMatchPrefsForMode(
  mode: AgeMode,
  selfAge: number | null
): { min_age: number; max_age: number } {
  const bounds = getAgeFilterBounds(mode, selfAge);
  return { min_age: bounds.defaultMin, max_age: bounds.defaultMax };
}

export type AgePolicyErrorCode =
  | "profile_age_required"
  | "adult_only"
  | "minors_disabled"
  | "guardian_consent_required"
  | "sensitive_topic_adult_only"
  | "topic_min_age";

export type AgePolicyResult =
  | { ok: true }
  | { ok: false; error: AgePolicyErrorCode; message: string };

export function checkSelfAgeForJoin(
  age: number | null,
  mode: AgeMode
): AgePolicyResult {
  if (age === null || !Number.isFinite(age)) {
    return {
      ok: false,
      error: "profile_age_required",
      message: "プロフィールの生年月日を登録してください。",
    };
  }

  // Default service eligibility: 満15歳以上（高校生含む）。
  if (mode === "post_high_school_only" && age < SERVICE_MIN_AGE) {
    return {
      ok: false,
      error: "adult_only",
      message: serviceMinAgeUserMessage(),
    };
  }

  // Experiment mode floor (unchanged): keep 16+ when that mode is explicitly on.
  if (mode === "open_16_plus" && age < 16) {
    return {
      ok: false,
      error: "adult_only",
      message: "16歳未満の方はご利用いただけません。",
    };
  }

  // minor_separated_test still uses SERVICE_MIN_AGE as the absolute floor.
  if (mode === "minor_separated_test" && age < SERVICE_MIN_AGE) {
    return {
      ok: false,
      error: "adult_only",
      message: serviceMinAgeUserMessage(),
    };
  }

  return { ok: true };
}

export function checkProfileRegistrationAge(params: {
  age: number;
  mode: AgeMode;
  guardianConsent?: boolean;
}): AgePolicyResult {
  const joinCheck = checkSelfAgeForJoin(params.age, params.mode);
  if (!joinCheck.ok) {
    return joinCheck;
  }

  // 18歳未満は全モードで親権者等の同意が必要（規約と画面を一致）。
  if (params.age < ADULT_AGE_THRESHOLD && !params.guardianConsent) {
    return {
      ok: false,
      error: "guardian_consent_required",
      message: guardianConsentRequiredMessage(),
    };
  }

  return { ok: true };
}

export function applyAgeModeToMatchRange(
  mode: AgeMode,
  minAge: number,
  maxAge: number,
  selfAge?: number | null
): { minAge: number; maxAge: number } {
  let fixedMin = Math.min(minAge, maxAge);
  let fixedMax = Math.max(minAge, maxAge);

  if (mode === "post_high_school_only") {
    fixedMin = Math.max(fixedMin, ADULT_AGE_THRESHOLD);
    fixedMax = Math.max(fixedMax, ADULT_AGE_THRESHOLD);
  } else if (mode === "open_16_plus") {
    fixedMin = Math.max(fixedMin, 16);
    fixedMax = Math.max(fixedMax, 16);
  } else if (
    mode === "minor_separated_test" &&
    selfAge !== null &&
    selfAge !== undefined
  ) {
    if (selfAge >= ADULT_AGE_THRESHOLD) {
      fixedMin = Math.max(fixedMin, ADULT_AGE_THRESHOLD);
    } else {
      fixedMax = Math.min(fixedMax, ADULT_AGE_THRESHOLD - 1);
      fixedMin = Math.min(fixedMin, fixedMax);
    }
  }

  return { minAge: fixedMin, maxAge: fixedMax };
}

export function checkTopicAgeAccess(params: {
  mode: AgeMode;
  selfAge: number | null;
  isSensitive?: boolean;
  topicMinAge?: number;
}): AgePolicyResult {
  const minAge = Math.max(0, Number(params.topicMinAge ?? 0));
  const selfAge = params.selfAge;

  if (params.isSensitive || minAge >= ADULT_AGE_THRESHOLD) {
    if (selfAge === null || !Number.isFinite(selfAge)) {
      return {
        ok: false,
        error: "profile_age_required",
        message: "プロフィールの生年月日を登録してください。",
      };
    }
    if (selfAge < ADULT_AGE_THRESHOLD) {
      return {
        ok: false,
        error: "sensitive_topic_adult_only",
        message: "このテーマは18歳以上の方のみ利用できます。",
      };
    }
  }

  if (minAge > 0 && selfAge !== null && selfAge < minAge) {
    return {
      ok: false,
      error: "topic_min_age",
      message: `このテーマは${minAge}歳以上の方のみ利用できます。`,
    };
  }

  if (
    params.mode === "post_high_school_only" &&
    minAge > 0 &&
    minAge < ADULT_AGE_THRESHOLD
  ) {
    return {
      ok: false,
      error: "sensitive_topic_adult_only",
      message: adultOnlyUserMessage(),
    };
  }

  return { ok: true };
}

export function canPersistMinorsOrAgeModeChange(params: {
  nextMinorsEnabled: boolean;
  nextAgeMode: AgeMode;
}): { allowed: boolean; reason?: string } {
  if (isProductionAgeLocked()) {
    if (params.nextMinorsEnabled) {
      return {
        allowed: false,
        reason:
          "本番環境では ALLOW_MINORS_EXPERIMENT=true がない限り、未成年許可は保存できません。",
      };
    }
    if (params.nextAgeMode !== "post_high_school_only") {
      return {
        allowed: false,
        reason:
          "本番環境では ALLOW_MINORS_EXPERIMENT=true がない限り、age_mode は post_high_school_only のみです。",
      };
    }
  }
  return { allowed: true };
}

export function normalizePrefsAge(value: unknown, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}
