import { describe, expect, it } from "vitest";
import {
  mergeLaunchReadiness,
  supportContactChecks,
  type LaunchReadinessDto,
} from "./launchReadiness";

const backendReady: LaunchReadinessDto = {
  ready: true,
  checkedAtUtc: "2026-12-17T12:00:00Z",
  checks: [
    { code: "features.catalogue", title: "All 10 plan features created", passed: true, detail: "ok" },
    { code: "plans.published", title: "Plans a new business can choose", passed: true, detail: "ok" },
  ],
};

describe("supportContactChecks", () => {
  it("passes only contacts that are actually set, naming the missing ones", () => {
    const checks = supportContactChecks({
      email: "support@dastarkhwan.pk",
      phone: "",
      whatsApp: "",
    });
    expect(checks.map((c) => [c.code, c.passed])).toEqual([
      ["support.email", true],
      ["support.phone", false],
      ["support.whatsapp", false],
    ]);
    expect(checks[1]?.detail).toContain("siteConfig");
  });

  it("rejects a blank or malformed email and whitespace-only numbers", () => {
    const checks = supportContactChecks({ email: "not-an-email", phone: "  ", whatsApp: "923001234567" });
    expect(checks.map((c) => c.passed)).toEqual([false, false, true]);
  });
});

describe("mergeLaunchReadiness", () => {
  it("is not ready while support contacts are missing, even if the backend passes", () => {
    const merged = mergeLaunchReadiness(backendReady, {
      email: "support@dastarkhwan.pk",
      phone: "",
      whatsApp: "",
    });
    expect(merged.ready).toBe(false);
    expect(merged.failing.map((c) => c.code)).toEqual(["support.phone", "support.whatsapp"]);
    expect(merged.checks).toHaveLength(5);
  });

  it("is ready only when backend and support legs all pass", () => {
    const merged = mergeLaunchReadiness(backendReady, {
      email: "support@dastarkhwan.pk",
      phone: "0300 1234567",
      whatsApp: "923001234567",
    });
    expect(merged.ready).toBe(true);
    expect(merged.failing).toEqual([]);
  });

  it("warnings (extra payment method off) never block readiness", () => {
    const merged = mergeLaunchReadiness(
      {
        ...backendReady,
        checks: [
          { code: "payment-instructions.BankTransfer", title: "Bank", passed: true, detail: "ok" },
          {
            code: "payment-instructions.JazzCash", title: "JazzCash", passed: false,
            detail: "switched off", warning: true,
          },
        ],
      },
      { email: "support@dastarkhwan.pk", phone: "0300", whatsApp: "92300" },
    );
    expect(merged.ready).toBe(true);
    expect(merged.failing).toEqual([]);
    expect(merged.warnings.map((c) => c.code)).toEqual(["payment-instructions.JazzCash"]);
  });

  it("keeps backend failures in the merged failing list", () => {
    const merged = mergeLaunchReadiness(
      {
        ...backendReady,
        ready: false,
        checks: [
          { code: "plan.STARTER.price", title: "Plan price", passed: false, detail: "placeholder" },
        ],
      },
      { email: "support@dastarkhwan.pk", phone: "0300", whatsApp: "92300" },
    );
    expect(merged.ready).toBe(false);
    expect(merged.failing.map((c) => c.code)).toEqual(["plan.STARTER.price"]);
  });
});
