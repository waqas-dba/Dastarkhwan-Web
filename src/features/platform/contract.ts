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
  /** Centralized-media health; raw on the wire, parsed tolerantly by
   *  parseMediaHealth. Absent on older builds = could not check. */
  media?: unknown;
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

/** Centralized-media health (platform operations), BE contract:
 *  provider is a plain name ("Local VPS Storage"); warningLevel is
 *  int 0/80/90/95/100, or null when no global quota is configured;
 *  globalQuotaBytes null = "Not configured" (a real state, not a
 *  failed check), and only then do null remainingBytes/percentUsed/
 *  warningLevel share that meaning. A configured (non-null) quota
 *  with null remaining/percent/warning means those checks failed:
 *  "Could not check", never "Not configured". Tenant status is
 *  "ok" | "warning" | "full". Parsing is tolerant per field (ints
 *  and numeric/word strings), but explicit null is kept distinct
 *  from absent/malformed (undefined = could not check), and
 *  tenants [] (no shops yet) from absent tenants (unknown). */
export interface MediaTenantUsage {
  tenantId: string;
  storeName: string | null;
  usedBytes: number | null;
  quotaBytes: number | null;
  remainingBytes: number | null;
  percentUsed: number | null;
  status: string | null;
}

export interface MediaHealth {
  provider: string | null;
  totalBytes: number | null;
  tenantCount: number | null;
  largestTenantBytes: number | null;
  quotaBytesPerTenant: number | null;
  diskFreeBytes: number | null;
  diskTotalBytes: number | null;
  /** null = not configured; undefined = absent/malformed (unknown). */
  globalQuotaBytes: number | null | undefined;
  remainingBytes: number | null | undefined;
  percentUsed: number | null | undefined;
  /** 0/80/90/95/100; null = not configured; undefined = unknown. */
  warningLevel: number | null | undefined;
  fileCount: number | null;
  publicBytes: number | null;
  privateBytes: number | null;
  maxUploadBytes: number | null;
  supportedFormats: string[];
  /** [] = reported, no shops yet; null = not reported (unknown). */
  tenants: MediaTenantUsage[] | null;
}

function mediaNumber(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) && v >= 0 ? v : null;
  if (typeof v === "string" && v.trim() !== "") {
    const n = Number(v.trim().replace(/%$/, ""));
    return Number.isFinite(n) && n >= 0 ? n : null;
  }
  return null;
}
/** Quota trio: explicit null is the BE's "not configured"; anything
 *  absent or malformed stays undefined ("could not check"). */
function mediaQuotaNumber(
  r: Record<string, unknown>,
  key: string,
): number | null | undefined {
  if (!(key in r)) return undefined;
  if (r[key] === null) return null;
  return mediaNumber(r[key]) ?? undefined;
}
function mediaText(v: unknown): string | null {
  return typeof v === "string" && v.trim() !== "" ? v.trim() : null;
}
/** Tenant status "ok" | "warning" | "full", tolerant of case,
 *  separators, older words and int forms. */
function mediaStatus(v: unknown): string | null {
  if (typeof v === "number" && Number.isInteger(v))
    return ["ok", "warning", "full"][v] ?? null;
  if (typeof v !== "string" || v.trim() === "") return null;
  const s = v.trim().toLowerCase().replace(/[\s_-]+/g, "");
  if (["ok", "normal", "healthy", "active"].includes(s)) return "ok";
  if (["warning", "warn", "nearlimit", "approaching"].includes(s)) return "warning";
  if (["full", "critical", "danger", "over", "overquota", "exceeded", "limitreached"].includes(s))
    return "full";
  return v.trim();
}
/** Warning level int 0/80/90/95/100 (or its string/word form);
 *  explicit null = not configured, absent/malformed = undefined. */
function mediaWarningLevel(
  r: Record<string, unknown>,
): number | null | undefined {
  if (!("warningLevel" in r)) return undefined;
  const v = r.warningLevel;
  if (v === null) return null;
  const n = mediaNumber(v);
  if (n !== null && [0, 80, 90, 95, 100].includes(n)) return n;
  if (typeof v === "string") {
    const s = v.trim().toLowerCase().replace(/[\s_-]+/g, "");
    const words: Record<string, number> = {
      ok: 0, normal: 0, none: 0, healthy: 0,
      approaching: 80, warning: 90, warn: 90,
      critical: 95, full: 100, limitreached: 100,
    };
    if (s in words) return words[s];
  }
  return undefined;
}

export function parseMediaHealth(raw: unknown): MediaHealth | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const parsedTenants = Array.isArray(r.tenants)
    ? r.tenants.flatMap((entry): MediaTenantUsage[] => {
        if (!entry || typeof entry !== "object") return [];
        const t = entry as Record<string, unknown>;
        const tenantId = mediaText(t.tenantId);
        if (!tenantId) return [];
        return [{
          tenantId,
          storeName: mediaText(t.storeName),
          usedBytes: mediaNumber(t.usedBytes),
          quotaBytes: mediaNumber(t.quotaBytes),
          remainingBytes: mediaNumber(t.remainingBytes),
          percentUsed: mediaNumber(t.percentUsed),
          status: mediaStatus(t.status),
        }];
      })
    : null;
  // [] reported = no shops yet. Absent, or rows that all failed to
  // parse, = unknown — never dressed up as an empty shop list.
  const tenants =
    parsedTenants === null
    || (Array.isArray(r.tenants) && r.tenants.length > 0 && parsedTenants.length === 0)
      ? null
      : parsedTenants;
  const globalQuotaBytes = mediaQuotaNumber(r, "globalQuotaBytes");
  // "Not configured" is decided by the quota alone: only an explicit
  // null quota makes null remaining/percent/warning mean that. With
  // a configured quota (or an unknown one) a null there is a failed
  // check, so it becomes undefined = "Could not check".
  const quotaField = <T,>(value: T | null | undefined): T | null | undefined =>
    value === null && globalQuotaBytes !== null ? undefined : value;
  return {
    provider: mediaText(r.provider),
    totalBytes: mediaNumber(r.totalBytes),
    tenantCount: mediaNumber(r.tenantCount),
    largestTenantBytes: mediaNumber(r.largestTenantBytes),
    quotaBytesPerTenant: mediaNumber(r.quotaBytesPerTenant),
    diskFreeBytes: mediaNumber(r.diskFreeBytes),
    diskTotalBytes: mediaNumber(r.diskTotalBytes),
    globalQuotaBytes,
    remainingBytes: quotaField(mediaQuotaNumber(r, "remainingBytes")),
    percentUsed: quotaField(mediaQuotaNumber(r, "percentUsed")),
    warningLevel: quotaField(mediaWarningLevel(r)),
    fileCount: mediaNumber(r.fileCount),
    publicBytes: mediaNumber(r.publicBytes),
    privateBytes: mediaNumber(r.privateBytes),
    maxUploadBytes: mediaNumber(r.maxUploadBytes),
    supportedFormats: Array.isArray(r.supportedFormats)
      ? [...new Set(r.supportedFormats.flatMap((f) => {
          const text = mediaText(f);
          return text ? [text] : [];
        }))]
      : [],
    tenants,
  };
}

/** Plain provider name: local disk storage is named as what it is. */
export function mediaProviderLabel(provider: string | null | undefined): string {
  if (!provider) return "Could not check";
  return /local|disk|vps|filesystem/i.test(provider) ? "Local VPS Storage" : provider;
}

/** Warning badge for level 0/80/90/95/100 (int or string form).
 *  Explicit null = no global quota configured (parseMediaHealth
 *  only leaves it null then); absent/malformed (undefined), and a
 *  null beside a configured quota, = could not check. */
export function mediaWarningView(level: number | string | null | undefined): {
  label: string;
  tone: "success" | "warning" | "danger" | "neutral";
} {
  if (level === null) return { label: "Not configured", tone: "neutral" };
  const parsed = mediaWarningLevel({ warningLevel: level });
  switch (parsed) {
    case 0: return { label: "OK", tone: "success" };
    case 80: return { label: "Approaching", tone: "warning" };
    case 90: return { label: "Warning", tone: "warning" };
    case 95: return { label: "Critical", tone: "danger" };
    case 100: return { label: "Limit reached", tone: "danger" };
    default: return { label: "Could not check", tone: "neutral" };
  }
}

/** Tenant media status words: ok / warning / full (= Full). */
export function mediaTenantStatusLabel(
  status: string | number | null | undefined,
): string {
  switch (mediaStatus(status)) {
    case "ok": return "OK";
    case "warning": return "Warning";
    case "full": return "Full";
    default: return "Could not check";
  }
}

/** Bytes in plain units, never a fake 0. `nullLabel` names an
 *  explicit null (the quota trio's "Not configured"); absent or
 *  malformed (undefined) is always "Could not check". */
export function formatMediaBytes(
  bytes: number | null | undefined,
  nullLabel = "Could not check",
): string {
  if (bytes === null) return nullLabel;
  if (bytes === undefined || !Number.isFinite(bytes) || bytes < 0)
    return "Could not check";
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = bytes / 1024;
  let unit = units[0]!;
  for (let i = 1; i < units.length && value >= 1024; i++) {
    value /= 1024;
    unit = units[i]!;
  }
  return `${value >= 100 ? Math.round(value) : value.toFixed(1).replace(/\.0$/, "")} ${unit}`;
}

export function formatMediaPercent(
  percent: number | null | undefined,
  nullLabel = "Could not check",
): string {
  if (percent === null) return nullLabel;
  if (percent === undefined || !Number.isFinite(percent) || percent < 0)
    return "Could not check";
  return `${percent >= 100 ? Math.round(percent) : percent.toFixed(1).replace(/\.0$/, "")}%`;
}
