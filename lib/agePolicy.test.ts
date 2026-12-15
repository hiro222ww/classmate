import { describe, expect, it, vi, afterEach } from "vitest";
import {
  applyAgeModeToMatchRange,
  checkProfileRegistrationAge,
  checkSelfAgeForJoin,
  getAgeFilterBounds,
  canPersistMinorsOrAgeModeChange,
  isProductionAgeLocked,
  parseMinorsEnabledValue,
  resolveMinorsEnabledFromSettings,
  resolveClientAgeMode,
} from "@/lib/agePolicyRules";
import { buildLegalConsentPayload } from "@/lib/legalConsent";
import { scanContactRisk } from "@/lib/contentModeration";

describe("agePolicy production lock", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("locks production admin persist when ALLOW_MINORS_EXPERIMENT is unset", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("ALLOW_MINORS_EXPERIMENT", "");
    expect(isProductionAgeLocked()).toBe(true);
    expect(
      canPersistMinorsOrAgeModeChange({
        nextMinorsEnabled: true,
        nextAgeMode: "minor_separated_test",
      }).allowed
    ).toBe(false);
  });

  it("allows 15+ join in post_high_school_only; blocks under 15", () => {
    expect(checkSelfAgeForJoin(14, "post_high_school_only").ok).toBe(false);
    expect(checkSelfAgeForJoin(15, "post_high_school_only").ok).toBe(true);
    expect(checkSelfAgeForJoin(17, "post_high_school_only").ok).toBe(true);
    expect(checkSelfAgeForJoin(18, "post_high_school_only").ok).toBe(true);
  });

  it("requires guardian consent for 15-17 in default mode", () => {
    expect(
      checkProfileRegistrationAge({
        age: 15,
        mode: "post_high_school_only",
        guardianConsent: true,
      }).ok
    ).toBe(true);
    expect(
      checkProfileRegistrationAge({
        age: 17,
        mode: "post_high_school_only",
        guardianConsent: false,
      }).ok
    ).toBe(false);
    expect(
      checkProfileRegistrationAge({
        age: 18,
        mode: "post_high_school_only",
        guardianConsent: false,
      }).ok
    ).toBe(true);
  });

  it("allows 17-year-old profile when minor_separated_test with guardian consent", () => {
    expect(
      checkProfileRegistrationAge({
        age: 17,
        mode: "minor_separated_test",
        guardianConsent: true,
      }).ok
    ).toBe(true);
    expect(
      checkProfileRegistrationAge({
        age: 17,
        mode: "minor_separated_test",
        guardianConsent: false,
      }).ok
    ).toBe(false);
  });

  it("rejects under-15 profile in default mode", () => {
    expect(
      checkProfileRegistrationAge({
        age: 14,
        mode: "post_high_school_only",
        guardianConsent: true,
      }).ok
    ).toBe(false);
  });

  it("forces adult match range in post_high_school_only", () => {
    expect(
      applyAgeModeToMatchRange("post_high_school_only", 0, 25, 20)
    ).toEqual({ minAge: 18, maxAge: 25 });
  });

  it("uses a flat 0-120 slider range", () => {
    expect(getAgeFilterBounds("post_high_school_only", 20)).toEqual({
      sliderMin: 0,
      sliderMax: 120,
      defaultMin: 18,
      defaultMax: 25,
    });
    expect(getAgeFilterBounds("minor_separated_test", 16)).toEqual({
      sliderMin: 0,
      sliderMax: 120,
      defaultMin: 18,
      defaultMax: 25,
    });
  });

  it("parses minors_enabled from string and nested values", () => {
    expect(parseMinorsEnabledValue(true)).toBe(true);
    expect(parseMinorsEnabledValue(false)).toBe(false);
    expect(parseMinorsEnabledValue(null)).toBe(false);
    expect(parseMinorsEnabledValue(undefined)).toBe(false);
    expect(parseMinorsEnabledValue("true")).toBe(true);
    expect(parseMinorsEnabledValue("false")).toBe(false);
    expect(parseMinorsEnabledValue('"true"')).toBe(true);
    expect(resolveMinorsEnabledFromSettings({ minors_enabled: "true" })).toBe(
      true
    );
    expect(
      resolveMinorsEnabledFromSettings({ settings: { minors_enabled: true } })
    ).toBe(true);
    expect(resolveMinorsEnabledFromSettings(null)).toBe(false);
  });

  it("forces post_high_school_only on client when production age is locked", () => {
    expect(
      resolveClientAgeMode({
        production_age_locked: true,
        age_mode: "minor_separated_test",
        minors_enabled: true,
      })
    ).toBe("post_high_school_only");
  });
});

describe("legalConsent", () => {
  it("buildLegalConsentPayload sets terms_agreed_at", () => {
    const payload = buildLegalConsentPayload("2026-06-22T00:00:00.000Z");
    expect(payload.terms_agreed_at).toBe("2026-06-22T00:00:00.000Z");
    expect(payload.terms_version).toBeTruthy();
  });
});

describe("contentModeration", () => {
  it("detects contact exchange patterns", () => {
    const hits = scanContactRisk("LINEで連絡して。渋谷駅で待ち合わせ");
    expect(hits.some((h) => h.code === "line")).toBe(true);
    expect(hits.some((h) => h.code === "meetup_time")).toBe(true);
  });
});
