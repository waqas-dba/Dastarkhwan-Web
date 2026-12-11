import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import type { Dict as ApiDict } from "./api";
import { shortId } from "./contract";
import { P, usePlatformAccess } from "./platformAccess";
import { AlertTriangle } from "lucide-react";
import { SuccessNote, problemMessage } from "@/components/shared";
import { ApiProblem } from "@/lib/api/problem";
import { Button } from "@/components/ui/button";
type Dict = ApiDict;

/** Inline success/error feedback for platform pages (plain language only). */
export function Feedback({ success, error }: { success?: string | null; error?: string | null }) {
  return (
    <div className="space-y-2">
      {success ? <SuccessNote>{success}</SuccessNote> : null}
      {error ? (
        <div className="flex items-start gap-2 rounded-lg bg-danger/10 px-3 py-2 text-sm font-medium text-danger" role="alert">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <span>{error}</span>
        </div>
      ) : null}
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

/** Desktop table with horizontal scroll on small screens (platform-only pattern). */
export function TableShell({ children }: { children: ReactNode }) {
  return (
    <div className="overflow-x-auto rounded-xl border border-line bg-surface">
      <table className="w-full min-w-[400px] border-collapse sm:min-w-[560px]">{children}</table>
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

function humanize(key: string): string {
  return key
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/Utc$/, "")
    .replace(/^./, (c) => c.toUpperCase());
}

/** Renders the scalar fields of an unknown-shaped object as a definition list.
 *  Nested objects/arrays are summarized, never dumped raw. */
export function KeyValueGrid({ data, exclude = [] }: { data: Dict | null | undefined; exclude?: string[] }) {
  if (!data) return null;
  const entries = Object.entries(data).filter(([k, v]) => !exclude.includes(k) && v !== null && v !== undefined);
  if (entries.length === 0) return null;
  return (
    <dl className="grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-2">
      {entries.map(([k, v]) => (
        <div key={k} className="flex items-baseline justify-between gap-3 border-b border-line/60 pb-1">
          <dt className="text-sm text-muted">{humanize(k)}</dt>
          <dd className="text-end text-sm font-medium text-ink">
            {Array.isArray(v) ? `${v.length} item${v.length === 1 ? "" : "s"}` : typeof v === "object" ? "—" : str(v)}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function Card({ title, children, action }: { title?: string; children: ReactNode; action?: ReactNode }) {
  return (
    <section className="rounded-xl border border-line bg-surface p-4">
      {title ? (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-semibold text-ink">{title}</h2>
          {action}
        </div>
      ) : null}
      {children}
    </section>
  );
}

/**
 * D-146C: subscription/due/payment DTOs carry tenantName from the server;
 * if it is missing, show the honest short id. Either way the cell links
 * to the tenant.
 */
export function TenantCell({ tenantId, tenantName }: { tenantId?: string | null; tenantName?: string | null }) {
  // Tenant detail is a support read; without that permission the name is
  // plain text, never a link into a screen the role cannot open.
  const { can } = usePlatformAccess();
  if (!tenantId) return <>—</>;
  const name = tenantName ?? undefined;
  const label = name ?? <span className="font-mono text-xs">{shortId(tenantId)}</span>;
  if (!can(P.supportRead)) return <span className="font-medium">{label}</span>;
  return (
    <Link to={`/platform/tenants/${tenantId}`} className="font-medium text-brand underline">
      {label}
    </Link>
  );
}
