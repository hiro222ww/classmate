import { describe, expect, it } from "vitest";
import { getAgeFromBirthDate } from "@/lib/age";
import {
  checkProfileRegistrationAge,
  checkSelfAgeForJoin,
  SERVICE_MIN_AGE,
} from "@/lib/agePolicyRules";

describe("service eligibility birthday boundaries", () => {
  it("day before 15th birthday is not eligible; birthday is eligible", () => {
    // Born 2011-12-06 → turns 15 on 2026-12-06
    const birthDate = "2011-12-06";
    const dayBeforeBirthday = new Date(2026, 11, 5);
    const onBirthday = new Date(2026, 11, 6);

    expect(getAgeFromBirthDate(birthDate, dayBeforeBirthday)).toBe(
      SERVICE_MIN_AGE - 1
    );
    expect(getAgeFromBirthDate(birthDate, onBirthday)).toBe(SERVICE_MIN_AGE);

    expect(
      checkSelfAgeForJoin(
        getAgeFromBirthDate(birthDate, dayBeforeBirthday),
        "post_high_school_only"
      ).ok
    ).toBe(false);
    expect(
      checkSelfAgeForJoin(
        getAgeFromBirthDate(birthDate, onBirthday),
        "post_high_school_only"
      ).ok
    ).toBe(true);

    expect(
      checkProfileRegistrationAge({
        age: getAgeFromBirthDate(birthDate, onBirthday)!,
        mode: "post_high_school_only",
        guardianConsent: true,
      }).ok
    ).toBe(true);
  });

  it("15-17 need guardian consent; 18 high-school age does not", () => {
    expect(
      checkProfileRegistrationAge({
        age: 16,
        mode: "post_high_school_only",
        guardianConsent: true,
      }).ok
    ).toBe(true);
    expect(
      checkProfileRegistrationAge({
        age: 16,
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

  it("existing adult users remain eligible", () => {
    expect(checkSelfAgeForJoin(25, "post_high_school_only").ok).toBe(true);
    expect(
      checkProfileRegistrationAge({
        age: 30,
        mode: "post_high_school_only",
        guardianConsent: false,
      }).ok
    ).toBe(true);
  });
});
