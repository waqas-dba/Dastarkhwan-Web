import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import type { CommissionQueueCounts, Dict as ApiDict } from "./api";
import { shortId } from "./contract";
import { P, usePlatformAccess } from "./platformAccess";
import { SectionCard, SuccessNote, problemMessage } from "@/components/shared";
import { InlineAlert } from "@/features/auth/components";
import { ApiProblem } from "@/lib/api/problem";
import { Button } from "@/components/ui/button";
type Dict = ApiDict;

/** Inline success/error feedback for platform pages (plain language only). */
export function Feedback({ success, error }: { success?: string | null; error?: string | null }) {
  return (
    <div className="space-y-2">
      {success ? <SuccessNote>{success}</SuccessNote> : null}
      {error ? <InlineAlert tone="danger">{error}</InlineAlert> : null}
    </div>
  );
}

/**
 * Codes whose backend `detail` carries the actual instruction (which plans
 * block a delete, that a mandatory limit of 0 does not count, how to fix a
 * wrong-kind feature). The shared mapper replaces some of these with a
 * generic line, so platform screens surface the detail verbatim here.
 */
const DETAIL_FIRST_CODES = new Set([
  "subscription.feature_key_unknown",
  "subscription.feature_kind_mismatch",
  "subscription.feature_duplicate",
  "subscription.feature_in_use",
  "subscription.mandatory_feature_missing",
  // J-07: the detail names every plan setting with no value.
  "subscription.plan_incomplete",
  "subscription.invalid_override",
]);

export function errText(err: unknown): string {
  if (err instanceof ApiProblem && DETAIL_FIRST_CODES.has(err.code) && err.detail)
    return err.detail;
  return problemMessage(err);
}

/** Honest pager for server-paged lists: total is always shown, nothing is
 *  silently truncated. Plain words, big touch targets via Button. */
export function Pager({
  page,
  pageSize,
  totalCount,
  onPage,
  noun = "items",
}: {
  page: number;
  pageSize: number;
  totalCount: number;
  onPage: (page: number) => void;
  noun?: string;
}) {
  const pages = Math.max(1, Math.ceil(totalCount / pageSize));
  if (totalCount === 0) return null;
  const from = (page - 1) * pageSize + 1;
  const to = Math.min(totalCount, page * pageSize);
  return (
    <div className="flex flex-wrap items-center justify-between gap-2" aria-label={`${noun} pages`}>
      <p className="text-sm text-muted" role="status">
        Showing {from}–{to} of {totalCount} {noun}
        {pages > 1 ? ` · page ${page} of ${pages}` : ""}
      </p>
      {pages > 1 ? (
        <span className="flex gap-2">
          <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => onPage(page - 1)}>
            Previous
          </Button>
          <Button size="sm" variant="outline" disabled={page >= pages} onClick={() => onPage(page + 1)}>
            Next
          </Button>
        </span>
      ) : null}
    </div>
  );
}

export const thCls = "px-2 py-2 sm:px-3 text-start text-xs font-semibold uppercase tracking-wide text-muted";
export const tdCls = "break-words px-2 py-2 align-top text-sm text-ink sm:px-3";

/** Desktop table with horizontal scroll on small screens (platform-only pattern).
 *  Desktop appearance (>=1024px) is preserved identically. */
export function TableShell({
  children,
  minWidthClassName = "min-w-[400px] sm:min-w-[560px]",
  className,
}: {
  children: ReactNode;
  minWidthClassName?: string;
  className?: string;
}) {
  return (
    <div className={className ? `overflow-x-auto rounded-card border border-line bg-surface ${className}` : "overflow-x-auto rounded-card border border-line bg-surface"}>
      <table className={`w-full border-collapse ${minWidthClassName}`}>{children}</table>
    </div>
  );
}

/** Defensive scalar display: strings/numbers/booleans render, anything else becomes "—". */
export function str(value: unknown): string {
  if (value === null || value === undefined || value === "") return "—";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return "—";
}

export function num(value: unknown): number {
  const n = typeof value === "string" ? Number(value) : (value as number);
  return Number.isFinite(n) ? n : 0;
}

/** First present key wins — for DTOs whose exact field names vary. */
export function pick(obj: Dict | null | undefined, ...keys: string[]): unknown {
  if (!obj) return undefined;
  for (const k of keys) {
    if (obj[k] !== undefined && obj[k] !== null) return obj[k];
  }
  return undefined;
}

/** Platform card = the shared SectionCard (one card language across
 *  portals); kept as a named export so platform pages don't churn. */
export function Card({ title, children, action }: { title?: string; children: ReactNode; action?: ReactNode }) {
  return (
    <SectionCard title={title} action={action}>
      {children}
    </SectionCard>
  );
}

/**
 * D-146C: subscription/due/payment DTOs carry tenantName from the server;
 * if it is missing, show the honest short id. Either way the cell links
 * to the tenant.
 */
export function TenantCell({ tenantId, tenantName, tab = "billing" }: { tenantId?: string | null; tenantName?: string | null; tab?: string }) {
  // Tenant detail is a support read; the commission key opens the
  // same URL onto the commission card only (BILL-09 P1.2). Without
  // either, the name is plain text, never a link into a screen the
  // role cannot open.
  const { can } = usePlatformAccess();
  if (!tenantId) return <>—</>;
  const name = tenantName ?? undefined;
  const label = name ?? <span className="font-mono text-xs">{shortId(tenantId)}</span>;
  if (![P.supportRead, P.commissionManage].some(can))
    return <span className="font-medium">{label}</span>;
  return (
    <Link to={`/platform/tenants/${tenantId}?tab=${tab}`} className="font-medium text-brand underline">
      {label}
    </Link>
  );
}

/**
 * Commission health from queue-counts (BILL-11): the health fields are
 * a snapshot from the last reconciliation scan (about daily), NOT live
 * counts. reconciliationScannedAtUtc null = no scan yet in this
 * process = unknown — never rendered as proven zeros. Lives in this
 * existing shared lazy chunk (not a new module/chunk, and not
 * commission.ts) so Overview does not pull the commission chunk and
 * the entry chunk gains no new chunk filename. Karachi-time
 * formatters also live here (lazy chunk only; shared lib/format.ts
 * stays untouched for bundle headroom).
 */

const karachi = (
  iso: string | null | undefined,
  opts: Intl.DateTimeFormatOptions,
) => {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return new Intl.DateTimeFormat("en-PK", {
    timeZone: "Asia/Karachi",
    ...opts,
  }).format(d);
};

/** Date in Pakistan time: a 19:00Z start is already the next Karachi day. */
export const karachiDate = (iso: string | null | undefined) =>
  karachi(iso, { day: "numeric", month: "short", year: "numeric" });

export const karachiDateTime = (iso: string | null | undefined) =>
  karachi(iso, {
    day: "numeric", month: "short", year: "numeric",
    hour: "numeric", minute: "2-digit",
  });

/** Plain age, no false precision: whole hours under 48, days above. */
export function agePhrase(hours: number): string {
  if (hours < 1) return "less than an hour";
  if (hours < 48) {
    const h = Math.round(hours);
    return `about ${h} hour${h === 1 ? "" : "s"}`;
  }
  return `about ${Math.round(hours / 24)} days`;
}

export interface CommissionHealthRow {
  key: string;
  title: string;
  detail: string;
  /** Attention tone on Overview; default warning. */
  tone?: "warning" | "neutral";
}

export type CommissionHealth =
  | { state: "not-run" }
  | {
      state: "scanned";
      scannedAtUtc: string;
      /** Scan older than 25h: label as old information. */
      stale: boolean;
      /** Scan could not cover everything (truncated / missing-orders
       *  leg unknown): counts are a lower bound, all-zero is only
       *  "no problems found in the part checked". */
      partial: boolean;
      rows: CommissionHealthRow[];
    };

const finite = (v: unknown): v is number =>
  typeof v === "number" && Number.isFinite(v);
/** A real count: whole number, never negative/fractional/NaN. */
const count = (v: unknown): v is number =>
  typeof v === "number" && Number.isInteger(v) && v >= 0;
/** A real age in hours: finite and not negative, or null (none). */
const age = (v: unknown): v is number | null =>
  v === null || (finite(v) && v >= 0);
const waited = (ageHours: number | null) =>
  finite(ageHours) ? `Oldest has waited ${agePhrase(ageHours)}. ` : "";

export function commissionHealth(
  d: CommissionQueueCounts,
  now: number = Date.now(),
): CommissionHealth {
  const scannedAt = d.reconciliationScannedAtUtc;
  // Missing/malformed health fields are unknown, never zero — a
  // negative/fractional count or age must not fake an all-clear.
  if (
    !scannedAt ||
    Number.isNaN(new Date(scannedAt).getTime()) ||
    !count(d.openExceptionsOver24h) ||
    !count(d.waitingRefunds) ||
    !count(d.reconciliationIssues) ||
    !count(d.sweepFailures) ||
    !count(d.statementGenerationStale) ||
    !age(d.oldestOpenExceptionAgeHours) ||
    !age(d.oldestWaitingRefundAgeHours) ||
    !age(d.oldestUnstatementedAccrualAgeHours) ||
    (d.missingOrdersDeferred !== undefined &&
      !count(d.missingOrdersDeferred))
  )
    return { state: "not-run" };

  const rows: CommissionHealthRow[] = [];
  if (d.openExceptionsOver24h > 0)
    rows.push({
      key: "health-over24h",
      title: `${d.openExceptionsOver24h} order${d.openExceptionsOver24h === 1 ? "" : "s"} waiting for a rate for over a day`,
      detail: `${waited(d.oldestOpenExceptionAgeHours)}No commission is charged for these until each one is fixed or waived.`,
    });
  if (d.waitingRefunds > 0)
    rows.push({
      key: "health-refunds",
      title: `${d.waitingRefunds} refund${d.waitingRefunds === 1 ? "" : "s"} waiting to be counted`,
      detail: `${waited(d.oldestWaitingRefundAgeHours)}These refunds have not been taken off commission yet.`,
    });
  if (d.reconciliationIssues > 0)
    rows.push({
      key: "health-reconciliation",
      title: `${d.reconciliationIssues} commission record${d.reconciliationIssues === 1 ? " needs" : "s need"} a check`,
      // Backend count is a lower bound — say so plainly.
      detail:
        "The health check found records that do not match. This is the smallest count — there may be more.",
    });
  if (d.sweepFailures > 0)
    rows.push({
      key: "health-sweep",
      title: `${d.sweepFailures} background job failure${d.sweepFailures === 1 ? "" : "s"}`,
      detail:
        "Some automatic commission work did not finish. If this keeps showing after the next health check, it needs a developer.",
    });
  if (d.statementGenerationStale > 0)
    rows.push({
      key: "health-statement-late",
      title: `Making commission bills is late for ${d.statementGenerationStale} shop${d.statementGenerationStale === 1 ? "" : "s"}`,
      detail:
        "Some commission bills that should have been made by now have not been made yet.",
    });
  if (finite(d.oldestUnstatementedAccrualAgeHours) && d.oldestUnstatementedAccrualAgeHours > 24)
    rows.push({
      key: "health-unbilled",
      title: `Oldest commission not on a bill yet is ${agePhrase(d.oldestUnstatementedAccrualAgeHours)} old`,
      detail:
        "Commission was worked out over a day ago and is still not on any bill.",
    });
  if (finite(d.missingOrdersDeferred) && d.missingOrdersDeferred > 0)
    rows.push({
      key: "health-deferred",
      tone: "neutral",
      title: `${d.missingOrdersDeferred} order${d.missingOrdersDeferred === 1 ? "" : "s"} still being counted`,
      detail:
        "These orders are still being brought into the commission records. This is not an error — they should be counted by a later check.",
    });
  // Partial scan: never present counts as a complete total, and an
  // otherwise all-zero scan is only "no problems found in the part
  // checked". Absent flags (older BE) render normally; the issues
  // copy above already avoids completeness claims.
  const partial =
    d.reconciliationScanTruncated === true || d.missingOrdersUnknown === true;
  if (partial)
    rows.push({
      key: "health-partial",
      tone: "neutral",
      title: "The last health check could not cover everything",
      detail:
        rows.length === 0
          ? "No problems were found in the part checked. The last check could not cover everything, so there may be more to check."
          : "The last check could not cover everything, so there may be more to check than is shown here.",
    });

  return {
    state: "scanned",
    scannedAtUtc: scannedAt,
    stale: now - new Date(scannedAt).getTime() > 25 * 3_600_000,
    partial,
    rows,
  };
}

/** "Last checked … (Pakistan time)." plus the old-information label. */
export function lastCheckedLine(health: Extract<CommissionHealth, { state: "scanned" }>): string {
  return (
    `Last checked ${karachiDateTime(health.scannedAtUtc)} (Pakistan time).` +
    (health.stale
      ? " This is old information — the check ran over a day ago, so things may have changed since."
      : "")
  );
}
