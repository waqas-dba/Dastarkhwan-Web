/**
 * Platform contract helpers — pure functions mirroring backend DTOs/enums
 * exactly (audit 06, P-1..P-21). The API has no global string-enum
 * converter, so statuses arrive as numbers; render names, never digits.
 */
import { enumName } from "@/lib/utils";
import { planStatusName, type EntitlementInput, type PlanVersionDto } from "./planContract";

export const SUBSCRIPTION_STATUS = [
  "Pending", "Trialing", "Active", "PastDue", "Suspended", "Expired", "Cancelled",
] as const;
export const INVOICE_STATUS = ["Draft", "Issued", "Paid", "Overdue", "Void"] as const;
export const BILLING_CYCLE = ["Monthly", "Annual"] as const;
export const TENANT_STATUS = ["Pending", "Active", "Suspended", "Archived"] as const;
export const DOMAIN_STATUS = ["Pending", "Verified", "Active"] as const;

export const subscriptionStatusName = (v: unknown) => enumName(v, SUBSCRIPTION_STATUS) || "—";
export const invoiceStatusName = (v: unknown) => enumName(v, INVOICE_STATUS) || "—";
export const billingCycleName = (v: unknown) => enumName(v, BILLING_CYCLE) || "—";
export const tenantStatusName = (v: unknown) => enumName(v, TENANT_STATUS) || "—";

/** Backend PasswordPolicy common-password denylist, copied verbatim
 *  (CoreKit.Identity/Security/PasswordPolicy.cs) so platform forms refuse
 *  exactly what the server refuses — same trimmed, lower-cased compare. */
const COMMON_PASSWORDS = new Set([
  "password123", "password1234", "password12345", "1234567890", "12345678901",
  "123456789012", "qwerty12345", "qwertyuiop", "letmein123", "welcome123",
  "admin12345", "administrator", "iloveyou123", "football123", "baseball123",
  "sunshine123", "princess123", "dragon1234", "monkey1234", "shadow1234",
  "master1234", "superman123", "batman1234", "login12345", "passw0rd123",
  "p@ssw0rd123", "changeme123", "secret1234", "pakistan123", "karachi123",
  "lahore1234", "islamabad1", "dastarkhwan", "restaurant1", "business123",
  "computer123", "internet123", "samsung123", "iphone1234", "mobile1234",
  "cricket123", "allah12345", "muhammad123", "ahmed12345", "ali1234567",
  "qwerty123456", "1q2w3e4r5t", "qazwsx1234", "zxcvbnm123", "abcd123456",
  "aa12345678", "abc1234567", "1231231234", "1111111111", "0000000000",
  "9876543210", "0123456789", "0987654321", "password1!", "Password123",
  "P@ssword123", "starwars123", "pokemon123", "naruto1234", "lol1234567",
]);

export function isCommonPassword(password: string): boolean {
  return COMMON_PASSWORDS.has(password.trim().toLowerCase());
}

/** Honest identity when the DTO carries only an id (no tenantName exists). */
export function shortId(id: string | null | undefined): string {
  if (!id) return "—";
  return id.length > 13 ? `${id.slice(0, 8)}…${id.slice(-4)}` : id;
}

/** P-14: numeric StoreDomainStatus 0/1/2. Verified is NOT live: serving
 *  also needs primary + entitled + active/public store + active tenant,
 *  none of which this DTO carries — so never label Verified as live. */
export function domainStatusView(status: unknown): { label: string; tone: "warning" | "brand" | "success" | "neutral" } {
  const name = enumName(status, DOMAIN_STATUS);
  if (name === "Active") return { label: "Main address (active)", tone: "success" };
  if (name === "Verified") return { label: "Verified — not main yet", tone: "brand" };
  if (name === "Pending") return { label: "Waiting for DNS proof", tone: "warning" };
  return { label: name || "—", tone: "neutral" };
}

/**
 * P-5: backend accepts ONLY the newest published, already-effective version
 * of a Published plan. Returns that one version, or null.
 */
export function assignableVersion(
  versions: PlanVersionDto[],
  now: Date = new Date(),
): PlanVersionDto | null {
  const candidates = versions.filter(
    (v) =>
      planStatusName(v.status) === "Published" &&
      v.effectiveAtUtc != null &&
      new Date(v.effectiveAtUtc).getTime() <= now.getTime(),
  );
  if (candidates.length === 0) return null;
  return candidates.reduce((a, b) => (b.versionNumber > a.versionNumber ? b : a));
}

/** P-18/P-19 lifecycle gating, mirroring TenantLifecycle.CanTransition. */
export function tenantLifecycleActions(status: unknown): ("activate" | "suspend" | "archive" | "restore" | "delete")[] {
  switch (tenantStatusName(status)) {
    case "Pending": return ["activate", "archive"];
    case "Active": return ["suspend", "archive"];
    case "Suspended": return ["activate", "archive"];
    case "Archived": return ["restore", "delete"];
    default: return [];
  }
}

/** P-19: suspend only Active/PastDue/Trialing; reactivate only Suspended/Expired. */
export function subscriptionActions(status: unknown): { suspend: boolean; reactivate: boolean; extendTrial: boolean; grace: boolean } {
  const s = subscriptionStatusName(status);
  return {
    suspend: ["Active", "PastDue", "Trialing"].includes(s),
    reactivate: ["Suspended", "Expired"].includes(s),
    extendTrial: s === "Trialing",
    grace: ["Active", "PastDue", "Expired"].includes(s),
  };
}

/** P-10: cash can only settle an Issued/Overdue invoice with money outstanding. */
export function isPayableInvoice(inv: { status?: unknown; outstanding?: number | null }): boolean {
  const s = invoiceStatusName(inv.status);
  return (s === "Issued" || s === "Overdue") && (inv.outstanding ?? 0) > 0;
}

function sameEntitlement(a: EntitlementInput | undefined, b: EntitlementInput): boolean {
  if (!a) return false;
  return (
    (a.booleanValue ?? null) === (b.booleanValue ?? null) &&
    (a.numericValue ?? null) === (b.numericValue ?? null) &&
    (a.unlimited ?? false) === (b.unlimited ?? false)
  );
}

/**
 * P-9/D-146C: SubscriptionSummaryDto.entitlements is the EFFECTIVE set
 * (plan values with overrides merged in), each stamped source "Plan" |
 * "Override" by the server — overrides are exactly the Override rows,
 * including one identical to the plan value. Rows without a marker (older
 * payloads) fall back to diffing against the plan version's values.
 */
export function diffOverrides(
  effective: EntitlementInput[],
  planValues: EntitlementInput[],
): EntitlementInput[] {
  const plan = new Map(planValues.map((e) => [e.featureKey, e]));
  return effective.filter((e) =>
    e.source ? e.source === "Override" : !sameEntitlement(plan.get(e.featureKey), e));
}

export interface OutboxHealth { module: string; pendingCount: number; failedCount: number }
export interface OperationsHealth {
  outboxes: OutboxHealth[];
  /** MVP-01 backend release stamp; absent on older builds. */
  build?: { service: string; version: string; commit: string; builtAtUtc?: string | null } | null;
  subscriptionLifecycle: {
    lastSweepAtUtc?: string | null;
    lastProcessedCount?: number | null;
    lastSweepSucceeded?: boolean | null;
    lastFailureKind?: string | null;
  };
}

/** P-13: derive the overall badge from the real payload. */
export function operationsSummary(health: OperationsHealth | null | undefined): {
  label: string;
  tone: "success" | "warning" | "danger" | "neutral";
  failed: number;
  pending: number;
} {
  if (!health) return { label: "—", tone: "neutral", failed: 0, pending: 0 };
  const failed = (health.outboxes ?? []).reduce((s, o) => s + (o.failedCount ?? 0), 0);
  const pending = (health.outboxes ?? []).reduce((s, o) => s + (o.pendingCount ?? 0), 0);
  const sweep = health.subscriptionLifecycle?.lastSweepSucceeded;
  if (failed > 0 || sweep === false)
    return { label: "Needs attention", tone: "danger", failed, pending };
  if (sweep == null) return { label: "No sweep yet in this process", tone: "warning", failed, pending };
  if (pending > 0) return { label: "Working — messages waiting", tone: "warning", failed, pending };
  return { label: "Healthy", tone: "success", failed, pending };
}
