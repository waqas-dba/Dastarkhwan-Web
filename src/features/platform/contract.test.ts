import { describe, expect, it } from "vitest";
import {
  assignableVersion, diffOverrides, domainStatusView, formatMediaBytes,
  formatMediaPercent, invoiceStatusName, isPayableInvoice, mediaProviderLabel,
  mediaTenantStatusLabel, mediaWarningView, operationsSummary, parseMediaHealth,
  shortId, subscriptionActions, subscriptionStatusName, tenantLifecycleActions,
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

describe("centralized media health contract (BE shapes, tolerant, never fake)", () => {
  it("parses the BE payload: provider name, warningLevel int, tenant status full", () => {
    const media = parseMediaHealth({
      provider: "Local VPS Storage", totalBytes: 1000, tenantCount: 2, largestTenantBytes: 800,
      quotaBytesPerTenant: 500, diskFreeBytes: 9000, diskTotalBytes: 20000,
      globalQuotaBytes: 5000, remainingBytes: 4000, percentUsed: 20,
      warningLevel: 90, fileCount: 12, publicBytes: 700, privateBytes: 300,
      maxUploadBytes: 5242880, supportedFormats: ["jpg", "png", "webp", "pdf"],
      tenants: [
        { tenantId: "11111111-1111-1111-1111-111111111111", storeName: "Burger House",
          usedBytes: 800, quotaBytes: 500, remainingBytes: 0, percentUsed: 160, status: "full" },
        { tenantId: "22222222-2222-2222-2222-222222222222", storeName: null,
          usedBytes: null, quotaBytes: 500, remainingBytes: null, percentUsed: null, status: "ok" },
      ],
    });
    expect(media?.provider).toBe("Local VPS Storage");
    expect(mediaProviderLabel(media?.provider)).toBe("Local VPS Storage");
    expect(media?.warningLevel).toBe(90);
    expect(mediaWarningView(media?.warningLevel).label).toBe("Warning");
    expect(media?.tenants).toHaveLength(2);
    expect(mediaTenantStatusLabel(media?.tenants?.[0]?.status)).toBe("Full");
    expect(mediaTenantStatusLabel(media?.tenants?.[1]?.status)).toBe("OK");
    expect(media?.tenants?.[1]?.usedBytes).toBeNull();
  });

  it("warningLevel 0/80/90/95/100 badge labels, ints and strings alike", () => {
    expect(mediaWarningView(0).label).toBe("OK");
    expect(mediaWarningView(80).label).toBe("Approaching");
    expect(mediaWarningView(90).label).toBe("Warning");
    expect(mediaWarningView(95).label).toBe("Critical");
    expect(mediaWarningView(100).label).toBe("Limit reached");
    expect(mediaWarningView("80").label).toBe("Approaching");
    expect(mediaWarningView("95").label).toBe("Critical");
    expect(parseMediaHealth({ warningLevel: "90" })?.warningLevel).toBe(90);
    expect(mediaTenantStatusLabel("warning")).toBe("Warning");
    expect(mediaTenantStatusLabel("full")).toBe("Full");
  });

  it("null quota trio + warningLevel = Not configured, absent = could not check", () => {
    const notConfigured = parseMediaHealth({
      provider: "Local VPS Storage", globalQuotaBytes: null, remainingBytes: null,
      percentUsed: null, warningLevel: null, tenants: [],
    });
    expect(notConfigured?.globalQuotaBytes).toBeNull();
    expect(formatMediaBytes(notConfigured?.globalQuotaBytes, "Not configured"))
      .toBe("Not configured");
    expect(formatMediaBytes(notConfigured?.remainingBytes, "Not configured"))
      .toBe("Not configured");
    expect(formatMediaPercent(notConfigured?.percentUsed, "Not configured"))
      .toBe("Not configured");
    expect(mediaWarningView(notConfigured?.warningLevel).label).toBe("Not configured");
    // Reported empty tenant list = no shops yet, distinct from unknown.
    expect(notConfigured?.tenants).toEqual([]);

    // BE shape: a configured quota with null remaining/percent/
    // warning is a failed check, NOT "Not configured".
    const configuredButUnchecked = parseMediaHealth({
      provider: "Local VPS Storage", globalQuotaBytes: 5000, remainingBytes: null,
      percentUsed: null, warningLevel: null, tenants: [],
    });
    expect(configuredButUnchecked?.globalQuotaBytes).toBe(5000);
    expect(formatMediaBytes(configuredButUnchecked?.globalQuotaBytes, "Not configured"))
      .toBe("4.9 KB");
    expect(configuredButUnchecked?.remainingBytes).toBeUndefined();
    expect(formatMediaBytes(configuredButUnchecked?.remainingBytes, "Not configured"))
      .toBe("Could not check");
    expect(configuredButUnchecked?.percentUsed).toBeUndefined();
    expect(formatMediaPercent(configuredButUnchecked?.percentUsed, "Not configured"))
      .toBe("Could not check");
    expect(configuredButUnchecked?.warningLevel).toBeUndefined();
    expect(mediaWarningView(configuredButUnchecked?.warningLevel).label)
      .toBe("Could not check");

    const unknown = parseMediaHealth({ provider: "Local VPS Storage" });
    expect(unknown?.globalQuotaBytes).toBeUndefined();
    expect(formatMediaBytes(unknown?.globalQuotaBytes, "Not configured"))
      .toBe("Could not check");
    expect(formatMediaPercent(unknown?.percentUsed, "Not configured"))
      .toBe("Could not check");
    expect(mediaWarningView(unknown?.warningLevel).label).toBe("Could not check");
    expect(unknown?.tenants).toBeNull();
  });

  it("absent/malformed media is null or per-field unknown, never zero", () => {
    expect(parseMediaHealth(undefined)).toBeNull();
    expect(parseMediaHealth(null)).toBeNull();
    expect(parseMediaHealth("down")).toBeNull();
    const media = parseMediaHealth({
      provider: 42, totalBytes: "lots", diskFreeBytes: -1, percentUsed: Number.NaN,
      warningLevel: "banana",
      supportedFormats: ["jpg", 7, ""], tenants: [{ storeName: "No id" }, "junk"],
    });
    expect(media?.provider).toBeNull();
    expect(media?.totalBytes).toBeNull();
    expect(media?.diskFreeBytes).toBeNull();
    expect(media?.percentUsed).toBeUndefined();
    expect(media?.warningLevel).toBeUndefined();
    expect(media?.supportedFormats).toEqual(["jpg"]);
    // Rows were reported but none parseable: unknown, not "no shops".
    expect(media?.tenants).toBeNull();
    expect(formatMediaBytes(null)).toBe("Could not check");
    expect(formatMediaPercent(undefined)).toBe("Could not check");
    expect(mediaProviderLabel(null)).toBe("Could not check");
  });

  it("formats bytes/percent plainly, over-100% stays honest", () => {
    expect(formatMediaBytes(0)).toBe("0 B");
    expect(formatMediaBytes(1536)).toBe("1.5 KB");
    expect(formatMediaBytes(500 * 1024 * 1024)).toBe("500 MB");
    expect(formatMediaBytes(2 * 1024 * 1024 * 1024)).toBe("2 GB");
    expect(formatMediaPercent(20)).toBe("20%");
    expect(formatMediaPercent(160.4)).toBe("160%");
  });
});
