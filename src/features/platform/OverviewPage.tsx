import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import {
  Activity, ArrowRight, Building2, Clock, CreditCard, Globe, RefreshCw,
  ShieldAlert, Trash2, Wallet,
} from "lucide-react";
import { PageHeader, ErrorState } from "@/components/shared";
import { Button } from "@/components/ui/button";
import { Badge, Skeleton } from "@/components/ui/misc";
import { formatDate, formatDateTime } from "@/lib/format";
import { money } from "@/features/subscription/model";
import { expiringSubscriptions, stuckDomains } from "./attention";
import { duesTotalsByCurrency } from "./dues";
import {
  getOperationsHealth, listAllPlatformDomains, listDeletionRequests, listDues,
  listPendingPayments, listTenantSubscriptions, listTenants,
} from "./api";
import { operationsSummary } from "./contract";
import { P, usePlatformAccess } from "./platformAccess";
import { Card } from "./shared";

/**
 * Platform overview, ordered as the admin's day (B9 / UX-047/062): one
 * "Needs attention" list — payments waiting, overdue dues, account
 * deletion requests, domains stuck on DNS proof, trials/grace ending
 * soon, suspended businesses — then dues/business totals, then health.
 * Each row (and its request) exists only when the role holds the
 * permission that screen's API enforces — a limited role never sees a
 * misleading zero from a refused request, and a failed load says so
 * instead of reading as zero. Payments appear once (the old banner +
 * stat card duplicated the same count). Freshness is stated and a
 * Refresh re-runs every visible leg.
 */
export default function OverviewPage() {
  const { can } = usePlatformAccess();
  const canMoney = can(P.subscriptionsManage);
  const canTenants = can(P.tenantsPlatform);
  const canHealth = can(P.supportRead);
  const canUsers = can(P.usersRead);

  const pending = useQuery({ queryKey: ["platform", "payments", "pending"], queryFn: listPendingPayments, enabled: canMoney });
  const dues = useQuery({ queryKey: ["platform", "payments", "due"], queryFn: listDues, enabled: canMoney });
  const subscriptions = useQuery({ queryKey: ["platform", "subscriptions"], queryFn: listTenantSubscriptions, enabled: canMoney });
  const deletions = useQuery({ queryKey: ["platform", "users", "deletion-requests"], queryFn: listDeletionRequests, enabled: canUsers });
  const domains = useQuery({ queryKey: ["platform", "domains"], queryFn: listAllPlatformDomains, enabled: canHealth });
  const tenants = useQuery({ queryKey: ["platform", "tenants", "count"], queryFn: () => listTenants({ pageSize: 1 }), enabled: canTenants });
  const suspended = useQuery({
    queryKey: ["platform", "tenants", "suspended-count"],
    queryFn: () => listTenants({ status: "Suspended", pageSize: 1 }),
    enabled: canTenants,
  });
  const health = useQuery({ queryKey: ["platform", "operations", "health"], queryFn: getOperationsHealth, enabled: canHealth });

  const legs = [pending, dues, subscriptions, deletions, domains, tenants, suspended, health]
    .filter((q) => q.fetchStatus !== "idle" || q.dataUpdatedAt > 0);
  const freshest = Math.max(0, ...legs.map((q) => q.dataUpdatedAt));
  const anyFetching = legs.some((q) => q.isFetching);
  const refreshAll = () => { for (const q of legs) void q.refetch(); };

  const duesTotal = duesTotalsByCurrency(dues.data?.items ?? []).map((t) => money(t.total, t.currency)).join(" + ") || money(0, "PKR");
  const summary = operationsSummary(health.data);
  const overdueCount = (dues.data?.items ?? []).filter((d) => d.isOverdue).length;
  const stuck = stuckDomains(domains.data?.items ?? []);
  const expiring = expiringSubscriptions(subscriptions.data?.items ?? []);
  const firstExpiring = expiring[0];

  type Row = {
    key: string; icon: typeof CreditCard; title: string; detail: string; to: string;
    tone: "danger" | "warning" | "neutral";
  };
  const attention: Row[] = [];
  const loadFailed = (label: string, to: string): Row => ({
    key: `err-${label}`, icon: ShieldAlert, tone: "neutral", to,
    title: `${label} could not be loaded`,
    detail: "Open the screen to try again — this is not a zero.",
  });
  if (canMoney) {
    if (pending.isError) attention.push(loadFailed("Payments waiting for review", "/platform/payments"));
    else if ((pending.data?.totalCount ?? 0) > 0) attention.push({
      key: "payments", icon: CreditCard, tone: "danger", to: "/platform/payments",
      title: `${pending.data!.totalCount} payment submission${pending.data!.totalCount === 1 ? "" : "s"} need a decision`,
      detail: "Review these first — verifying starts the paid period. Check the reference and proof before marking any payment as received.",
    });
    if (dues.isError) attention.push(loadFailed("Dues", "/platform/dues"));
    else if (overdueCount > 0) attention.push({
      key: "dues", icon: Wallet, tone: "warning", to: "/platform/dues",
      title: `${overdueCount} invoice${overdueCount === 1 ? "" : "s"} overdue`,
      detail: "Chase the owners on WhatsApp from the dues screen.",
    });
    if (subscriptions.isError) attention.push(loadFailed("Trials and grace periods", "/platform/subscriptions"));
    else if (expiring.length > 0 && firstExpiring) attention.push({
      key: "expiring", icon: Clock, tone: "warning", to: "/platform/subscriptions",
      title: `${expiring.length} trial/grace period${expiring.length === 1 ? "" : "s"} ending within 7 days`,
      detail: `Soonest: ${firstExpiring.subscription.tenantName ?? "a business"} — ${firstExpiring.kind} ends ${formatDate(firstExpiring.endsAtUtc)}.`,
    });
  }
  if (canUsers) {
    if (deletions.isError) attention.push(loadFailed("Account deletion requests", "/platform/users"));
    else if ((deletions.data?.length ?? 0) > 0) attention.push({
      key: "deletions", icon: Trash2, tone: "danger", to: "/platform/users",
      title: `${deletions.data!.length} account deletion request${deletions.data!.length === 1 ? "" : "s"} waiting`,
      detail: "A person asked for their account to be deleted. Review and carry it out from Users.",
    });
  }
  if (canHealth) {
    if (domains.isError) attention.push(loadFailed("Custom domains", "/platform/domains"));
    else if (stuck.length > 0) attention.push({
      key: "domains", icon: Globe, tone: "warning", to: "/platform/domains",
      title: `${stuck.length} custom domain${stuck.length === 1 ? "" : "s"} stuck waiting for DNS proof`,
      detail: `Waiting over 7 days — oldest: ${stuck[0]!.host} (${stuck[0]!.storeSlug}), added ${formatDate(stuck[0]!.createdAtUtc)}.`,
    });
  }
  if (canTenants) {
    if (suspended.isError) attention.push(loadFailed("Suspended businesses", "/platform/tenants?status=Suspended"));
    else if ((suspended.data?.totalCount ?? 0) > 0) attention.push({
      key: "suspended", icon: Building2, tone: "warning", to: "/platform/tenants?status=Suspended",
      title: `${suspended.data!.totalCount} suspended business${suspended.data!.totalCount === 1 ? "" : "es"}`,
      detail: "Suspended shops cannot trade. Open the list to review why.",
    });
  }

  const attentionLoading = [pending, dues, subscriptions, deletions, domains, suspended]
    .some((q) => q.isLoading);
  const hasAttentionScope = canMoney || canUsers || canHealth || canTenants;

  const stats = [
    canMoney && { label: "Total dues outstanding", hint: dues.isError ? "Could not load — open Dues to chase to try again." : overdueCount > 0 ? `${overdueCount} invoice(s) overdue — chase on WhatsApp.` : "No overdue invoices.", value: dues.isLoading ? null : dues.isError ? "—" : duesTotal, icon: Wallet, to: "/platform/dues" },
    canTenants && { label: "Businesses (tenants)", hint: tenants.isError ? "Could not load — open Tenants to try again." : "Open one for support detail and actions.", value: tenants.isLoading ? null : tenants.isError ? "—" : String(tenants.data?.totalCount ?? 0), icon: Building2, to: "/platform/tenants" },
  ].filter(Boolean) as { label: string; hint: string; value: string | null; icon: typeof CreditCard; to: string }[];

  return (
    <div className="platform-overview">
      <PageHeader
        title="Platform overview"
        subtitle="The work that needs attention across Dastarkhwan."
        action={hasAttentionScope || canHealth ? (
          <span className="flex items-center gap-2">
            {freshest > 0 ? (
              <span className="text-xs text-muted">
                Updated {formatDateTime(new Date(freshest).toISOString())}
              </span>
            ) : null}
            <Button size="sm" variant="outline" onClick={refreshAll} disabled={anyFetching}>
              <RefreshCw className="h-4 w-4" aria-hidden /> {anyFetching ? "Refreshing…" : "Refresh"}
            </Button>
          </span>
        ) : undefined}
      />
      {!hasAttentionScope ? (
        <div className="mb-4 rounded-card border border-dashed border-strong/50 bg-surface p-4 text-center">
          <p className="text-base text-ink">Your role has no daily screens yet.</p>
          <p className="mt-1 text-sm text-muted">
            Nothing here is hidden from you by mistake — your role simply has no
            payments, tenants, users or health permissions yet. Ask a platform
            administrator to give your role the permissions for your work.
          </p>
        </div>
      ) : (
        <div className="mb-4">
          <Card title="Needs attention">
            {attentionLoading && attention.length === 0 ? (
              <div className="space-y-2" role="status" aria-label="Loading attention list">
                <Skeleton className="h-10 w-full" /><Skeleton className="h-10 w-full" />
              </div>
            ) : attention.length === 0 ? (
              <p className="text-sm text-muted">
                Nothing needs attention right now
                {freshest > 0 ? ` — checked ${formatDateTime(new Date(freshest).toISOString())}` : ""}.
              </p>
            ) : (
              <ul className="divide-y divide-line/60">
                {attention.map((row) => (
                  <li key={row.key}>
                    <Link to={row.to} className="flex items-center gap-3 py-2.5 hover:bg-brand-soft/40">
                      <row.icon className="h-5 w-5 shrink-0 text-muted" aria-hidden />
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm font-medium text-ink">{row.title}</span>
                        <span className="block text-sm text-muted">{row.detail}</span>
                      </span>
                      <Badge tone={row.tone}>{row.tone === "danger" ? "Act now" : row.tone === "warning" ? "Soon" : "Check"}</Badge>
                      <ArrowRight className="h-4 w-4 shrink-0 text-muted" aria-hidden />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      )}
      {stats.length > 0 ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {stats.map(({ label, hint, value, icon: Icon, to }) => (
            <Link key={label} to={to} className="rounded-card border border-line bg-surface p-4 hover:bg-brand-soft/40">
              <div className="mb-2 flex items-center gap-2 text-muted">
                <Icon className="h-5 w-5" aria-hidden /><span className="text-sm font-medium">{label}</span>
              </div>
              {value === null ? <Skeleton className="h-8 w-20" /> : <p className="text-2xl font-semibold text-ink">{value}</p>}
              <p className="mt-1 text-sm text-muted">{hint}</p>
            </Link>
          ))}
        </div>
      ) : null}
      {canHealth ? (
      <div className="mt-4">
        <Card title="System health" action={<Activity className="h-5 w-5 text-muted" aria-hidden />}>
          {health.isLoading ? (
            <Skeleton className="h-6 w-40" />
          ) : health.isError ? (
            <ErrorState message="Health check could not be loaded." onRetry={() => void health.refetch()} />
          ) : (
            <p className="flex flex-wrap items-center gap-2 text-base text-ink">
              <Badge tone={summary.tone}>{summary.label}</Badge>
              <span className="text-sm text-muted">{summary.pending} waiting · {summary.failed} failed background message(s)</span>
              <Link to="/platform/operations" className="text-sm font-medium text-brand underline">Details</Link>
            </p>
          )}
        </Card>
      </div>
      ) : null}
    </div>
  );
}
