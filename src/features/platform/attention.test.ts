import { describe, expect, it } from "vitest";
import type { PlatformDomainDto, TenantSubscriptionDto } from "./api";
import { expiringSubscriptions, pendingPurposeBreakdown, stuckDomains } from "./attention";
import {
  accessActionLabel,
  identityEventLabel,
  subscriptionOperationLabel,
} from "./auditLabels";

const NOW = new Date("2026-12-17T12:00:00Z");
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86400000).toISOString();
const daysAhead = (n: number) => daysAgo(-n);

function domain(partial: Partial<PlatformDomainDto>): PlatformDomainDto {
  return {
    id: "d1", tenantId: "t1", storeId: "s1", storeSlug: "shop",
    host: "shop.example.com", status: 0, isPrimary: false,
    createdAtUtc: daysAgo(30), ...partial,
  };
}

function sub(partial: Partial<TenantSubscriptionDto>): TenantSubscriptionDto {
  return {
    id: "sub1", tenantId: "t1", planId: "p1", planVersionId: "v1",
    planName: "Basic", planVersion: 1, status: 2, billingCycle: 0,
    agreedPrice: 1000, currency: "PKR", startsAtUtc: daysAgo(20),
    graceExtensionDays: 0, entitlements: [], ...partial,
  };
}

describe("stuckDomains", () => {
  it("counts only long-pending DNS waits", () => {
    const rows = [
      domain({ id: "stuck", createdAtUtc: daysAgo(8) }),
      domain({ id: "fresh", createdAtUtc: daysAgo(2) }),
      domain({ id: "verified", status: 1, createdAtUtc: daysAgo(90) }),
      domain({ id: "active", status: 2, createdAtUtc: daysAgo(90) }),
      domain({ id: "string-pending", status: "Pending", createdAtUtc: daysAgo(9) }),
    ];
    expect(stuckDomains(rows, NOW).map((d) => d.id)).toEqual(["stuck", "string-pending"]);
  });
});

describe("expiringSubscriptions", () => {
  it("flags trials ending soon or already ended, soonest first", () => {
    const rows = [
      sub({ id: "later", status: 1, trialEndsAtUtc: daysAhead(20) }),
      sub({ id: "soon", status: 1, trialEndsAtUtc: daysAhead(3) }),
      sub({ id: "ended", status: "Trialing", trialEndsAtUtc: daysAgo(1) }),
      sub({ id: "active-no-trial", status: 2, trialEndsAtUtc: daysAgo(1) }),
    ];
    const out = expiringSubscriptions(rows, NOW);
    expect(out.map((e) => e.subscription.id)).toEqual(["ended", "soon"]);
    expect(out.every((e) => e.kind === "trial")).toBe(true);
  });

  it("flags grace ending soon on live episodes only", () => {
    const rows = [
      sub({ id: "grace", status: 3, graceEndsAtUtc: daysAhead(2) }),
      sub({ id: "expired", status: 5, graceEndsAtUtc: daysAgo(2) }),
      sub({ id: "far", status: 2, graceEndsAtUtc: daysAhead(30) }),
    ];
    const out = expiringSubscriptions(rows, NOW);
    expect(out.map((e) => [e.subscription.id, e.kind])).toEqual([["grace", "grace"]]);
  });
});

describe("audit plain labels", () => {
  it("maps known codes to plain words", () => {
    expect(identityEventLabel("identity.profile_updated")).toBe("Own profile name updated");
    expect(identityEventLabel("identity.login_failed")).toBe("Sign-in failed");
    expect(accessActionLabel("access.role_permissions_changed")).toBe("Role permissions changed");
    expect(subscriptionOperationLabel("payment.submitted")).toBe("Payment submitted for review");
    expect(subscriptionOperationLabel("subscription.grace_extended")).toBe("Grace period extended");
  });

  it("humanises unknown codes instead of showing them raw", () => {
    expect(identityEventLabel("identity.some_new_event")).toBe("Some new event");
    expect(accessActionLabel("access.future_thing")).toBe("Future thing");
    expect(subscriptionOperationLabel(null)).toBe("—");
  });
});

describe("pending purpose breakdown", () => {
  it("foots to the total or says nothing", () => {
    expect(pendingPurposeBreakdown(2, 1, 3)).toBe("2 plan, 1 commission");
    expect(pendingPurposeBreakdown(undefined, 1, 3)).toBeNull();
    expect(pendingPurposeBreakdown(2, 1, 4)).toBeNull();
  });
});
