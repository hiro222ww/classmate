import { describe, expect, it } from "vitest";
import { validateMinProfileForm } from "@/components/onboarding/MinProfileOnboardingForm";
import { DECLARED_AGE_MIN } from "@/lib/profileClient";
import {
  guardianConsentRequiredMessage,
  serviceMinAgeUserMessage,
} from "@/lib/agePolicyRules";

describe("validateMinProfileForm", () => {
  it("accepts valid adult profile without guardian consent", () => {
    const result = validateMinProfileForm({
      displayName: " 太郎 ",
      age: "22",
      legalAgreed: true,
      guardianConsent: false,
    });
    expect(result).toEqual({
      ok: true,
      values: {
        displayName: "太郎",
        declaredAge: 22,
        guardianConsent: false,
      },
    });
  });

  it("accepts 18-year-old (including high-school age) without guardian consent", () => {
    const result = validateMinProfileForm({
      displayName: "花子",
      age: "18",
      legalAgreed: true,
      guardianConsent: false,
    });
    expect(result.ok).toBe(true);
  });

  it("accepts 15-17 with guardian consent", () => {
    const result = validateMinProfileForm({
      displayName: "次郎",
      age: "15",
      legalAgreed: true,
      guardianConsent: true,
    });
    expect(result).toEqual({
      ok: true,
      values: {
        displayName: "次郎",
        declaredAge: 15,
        guardianConsent: true,
      },
    });
  });

  it("rejects 15-17 without guardian consent", () => {
    const result = validateMinProfileForm({
      displayName: "次郎",
      age: "17",
      legalAgreed: true,
      guardianConsent: false,
    });
    expect(result).toEqual({
      ok: false,
      error: guardianConsentRequiredMessage(),
    });
  });

  it("rejects empty display name", () => {
    const result = validateMinProfileForm({
      displayName: "   ",
      age: "22",
      legalAgreed: true,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain("表示名");
  });

  it("rejects under service minimum age", () => {
    const result = validateMinProfileForm({
      displayName: "未成年",
      age: String(DECLARED_AGE_MIN - 1),
      legalAgreed: true,
      guardianConsent: true,
    });
    expect(result).toEqual({ ok: false, error: serviceMinAgeUserMessage() });
  });

  it("rejects missing legal consent", () => {
    const result = validateMinProfileForm({
      displayName: "太郎",
      age: "22",
      legalAgreed: false,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain("同意");
  });
});
