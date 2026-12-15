import { describe, expect, it } from "vitest";
import {
  assignableVersion, diffOverrides, domainStatusView, invoiceStatusName,
  isPayableInvoice, operationsSummary, shortId, subscriptionActions,
  subscriptionStatusName, tenantLifecycleActions,
} from "./contract";
import type { PlanVersionDto } from "./planContract";

const version = (n: number, status: number, eff: string | null): PlanVersionDto => ({
  id: `v${n}`, versionNumber: n, name: "P", status, monthlyPrice: 100, annualPrice: 1000,
  currency: "PKR", trialDays: 14, gracePeriodDays: 7, effectiveAtUtc: eff, entitlements: [],
});

describe("platform contract helpers (audit 06)", () => {
  it("renders enum numbers as names, never digits (P-7)", () => {
    expect(subscriptionStatusName(2)).toBe("Active");
    expect(subscriptionStatusName(3)).toBe("PastDue");
    expect(invoiceStatusName(3)).toBe("Overdue");
    expect(subscriptionStatusName("Trialing")).toBe("Trialing");
  });

  it("shortId is honest identity when no tenantName exists (P-7)", () => {
    expect(shortId("12345678-1234-1234-1234-123456789abc")).toBe("12345678…9abc");
    expect(shortId(null)).toBe("—");
  });

  it("domain numeric status maps 0/1/2, not always Waiting (P-14)", () => {
    expect(domainStatusView(0).label).toMatch(/Waiting/);
    // Verified is not live: serving needs primary + entitlement + active shop.
    expect(domainStatusView(1).label).toMatch(/Verified — not main yet/);
    expect(domainStatusView(2).label).toMatch(/Main address/);
  });

  it("only newest published+effective version is assignable (P-5)", () => {
    const now = new Date("2026-12-10T00:00:00Z");
    const vs = [
      version(1, 1, "2026-01-01T00:00:00Z"),
      version(2, 1, "2026-06-01T00:00:00Z"),
      version(3, 0, null), // draft
      version(4, 1, "2027-01-01T00:00:00Z"), // future-effective
    ];
    expect(assignableVersion(vs, now)?.id).toBe("v2");
    expect(assignableVersion([version(1, 0, null)], now)).toBeNull();
  });

  it("lifecycle + subscription actions are gated by status (P-18/P-19)", () => {
    expect(tenantLifecycleActions("Active")).toEqual(["suspend", "archive"]);
    expect(tenantLifecycleActions("Archived")).toEqual(["restore", "delete"]);
    expect(subscriptionActions(1)).toEqual({ suspend: true, reactivate: false, extendTrial: true, grace: false });
    expect(subscriptionActions(4).reactivate).toBe(true);
    expect(subscriptionActions(2).grace).toBe(true);
  });

  it("cash only against Issued/Overdue with outstanding > 0 (P-10)", () => {
    expect(isPayableInvoice({ status: 1, outstanding: 500 })).toBe(true);
    expect(isPayableInvoice({ status: 3, outstanding: 500 })).toBe(true);
    expect(isPayableInvoice({ status: 2, outstanding: 0 })).toBe(false); // Paid
    expect(isPayableInvoice({ status: 4, outstanding: 500 })).toBe(false); // Void
    expect(isPayableInvoice({ status: 1, outstanding: 0 })).toBe(false);
  });

  it("overrides are the diff of effective vs plan values (P-9)", () => {
    const plan = [
      { featureKey: "a", booleanValue: true, unlimited: false },
      { featureKey: "b", numericValue: 3, unlimited: false },
    ];
    const effective = [
      { featureKey: "a", booleanValue: true, unlimited: false },
      { featureKey: "b", numericValue: 10, unlimited: false },
      { featureKey: "c", booleanValue: false, unlimited: false },
    ];
    expect(diffOverrides(effective, plan).map((e) => e.featureKey)).toEqual(["b", "c"]);
  });

  it("operations summary derives from outboxes + sweep (P-13)", () => {
    const ok = { outboxes: [{ module: "identity", pendingCount: 0, failedCount: 0 }],
      subscriptionLifecycle: { lastSweepSucceeded: true } };
    expect(operationsSummary(ok).label).toBe("Healthy");
    expect(operationsSummary({ ...ok, outboxes: [{ module: "tenant", pendingCount: 2, failedCount: 1 }] }).tone).toBe("danger");
    expect(operationsSummary({ outboxes: [], subscriptionLifecycle: { lastSweepSucceeded: null } }).label).toMatch(/No sweep/);
  });
});
