import { describe, expect, it } from "vitest";
import {
  emailSchema,
  isValidLoginIdentifier,
  isValidPakistaniMobile,
  loginSchema,
  registerSchema,
  resetSchema,
} from "./schemas";

// Contract mirrors: PasswordPolicy.MinLength=10, MobileValidator.Normalize,
// EmailValidator (trim, ≤320, host contains a dot).
describe("isValidPakistaniMobile (mirrors backend MobileValidator)", () => {
  it("accepts the three spellings, with formatting characters", () => {
    for (const ok of [
      "0300 1234567",
      "03001234567",
      "923001234567",
      "+923001234567",
      "+92 300 1234567",
      "(0300) 1234567",
      "0300.1234567",
      "(+92) 300 1234567",
      " 0300-1234567 ",
    ]) {
      expect(isValidPakistaniMobile(ok), ok).toBe(true);
    }
  });

  it("rejects landlines, foreign numbers and wrong lengths", () => {
    for (const bad of [
      "1234567890",
      "02134567890", // landline
      "+14155552671", // foreign
      "0300 123456", // 10 digits
      "030012345678", // 12 digits, local spelling
      "04001234567", // national part must start with 3
      "+9203001234567",
      "03+001234567", // misplaced plus
      "call me",
      "",
    ]) {
      expect(isValidPakistaniMobile(bad), bad).toBe(false);
    }
  });
});

describe("password policy (min 10 everywhere)", () => {
  const base = {
    displayName: "Ahmed Khan",
    email: "ahmed@example.com",
    mobile: "0300 1234567",
  };

  it("register rejects 8–9 character passwords, accepts 10", () => {
    expect(registerSchema.safeParse({ ...base, password: "12345678" }).success).toBe(false);
    expect(registerSchema.safeParse({ ...base, password: "123456789" }).success).toBe(false);
    expect(registerSchema.safeParse({ ...base, password: "1234567890" }).success).toBe(true);
  });

  it("register rejects a password equal to the email and >256 characters", () => {
    expect(
      registerSchema.safeParse({ ...base, password: "ahmed@example.com" }).success,
    ).toBe(false);
    expect(registerSchema.safeParse({ ...base, password: "x".repeat(257) }).success).toBe(false);
  });

  it("reset rejects under 10 and mismatched confirmation", () => {
    expect(resetSchema.safeParse({ newPassword: "123456789", confirm: "123456789" }).success).toBe(false);
    expect(resetSchema.safeParse({ newPassword: "1234567890", confirm: "1234567891" }).success).toBe(false);
    expect(resetSchema.safeParse({ newPassword: "1234567890", confirm: "1234567890" }).success).toBe(true);
  });
});

describe("register/email field rules", () => {
  it("trims name and email, rejects whitespace-only name and dot-less host", () => {
    const parsed = registerSchema.safeParse({
      displayName: "  Ahmed Khan  ",
      email: "  ahmed@example.com  ",
      mobile: "0300 1234567",
      password: "1234567890",
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.displayName).toBe("Ahmed Khan");
      expect(parsed.data.email).toBe("ahmed@example.com");
    }
    expect(
      registerSchema.safeParse({
        displayName: "   ",
        email: "ahmed@example.com",
        mobile: "0300 1234567",
        password: "1234567890",
      }).success,
    ).toBe(false);
    expect(emailSchema.safeParse({ email: "a@localhost" }).success).toBe(false);
    expect(emailSchema.safeParse({ email: " a@example.com " }).success).toBe(true);
  });
});

describe("login identifier (email or Pakistani mobile)", () => {
  it("accepts a dotted-host email and all mobile spellings", () => {
    for (const ok of ["ahmed@example.com", "0300 1234567", "+923001234567", "923001234567"]) {
      expect(isValidLoginIdentifier(ok), ok).toBe(true);
    }
  });
  it("rejects dot-less hosts, landlines and plain words at the field", () => {
    for (const bad of ["a@localhost", "02134567890", "ahmed", "0300 123", ""]) {
      expect(isValidLoginIdentifier(bad), bad).toBe(false);
    }
  });
  it("login schema keeps rememberMe and caps the password at 256", () => {
    expect(
      loginSchema.safeParse({ identifier: "0300 1234567", password: "x", rememberMe: true }).success,
    ).toBe(true);
    expect(
      loginSchema.safeParse({
        identifier: "ahmed@example.com",
        password: "x".repeat(257),
        rememberMe: false,
      }).success,
    ).toBe(false);
  });
});
