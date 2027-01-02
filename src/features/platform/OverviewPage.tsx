import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { PageHeader, ErrorState, SectionCard } from "@/components/shared";
import { Link } from "react-router-dom";
import {
  Activity, ArrowRight, Building2, Clock, CreditCard, Globe, RefreshCw,
  ShieldAlert, Trash2, Wallet, LayoutDashboard } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge, Skeleton } from "@/components/ui/misc";
import { formatDate, formatDateTime } from "@/lib/format";
import { money } from "@/features/subscription/model";
import { pendingPurposeBreakdown, stuckDomains } from "./attention";
import { duesTotalsByCurrency } from "./dues";
import {
  acknowledgePlanPrices, currencyTotalsLine, getCommissionQueueCounts,
  getLaunchReadiness, getOperationsHealth,
  listAllPlatformDomains, getPlatformAttention, getPlatformOverview,
  getServerBuild, listDeletionRequests, listDues, listPendingPayments, listTenants,
} from "./api";
import { mergeLaunchReadiness } from "./launchReadiness";
import { SUPPORT_CONTACT } from "@/lib/siteConfig";
import { operationsSummary } from "./contract";
import { FRONTEND_BUILD_SHA, releaseLine } from "@/lib/buildInfo";
import { P, usePlatformAccess } from "./platformAccess";
import { commissionHealth, karachiDateTime, lastCheckedLine } from "./shared";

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
  const canCommission = can(P.commissionManage);
  // Commission queue counts read open with EITHER money key
  // (queue-counts), so that leg follows either — but only that leg:
  // overview/attention/payments/dues are subscriptions-key-only, so a
  // commission-only role must never fire them (403), and commission
  // counts never come from overview/attention (they read 0 for a
  // subscriptions-only caller).
  const canCommissionRead = canMoney || canCommission;
  const canTenants = can(P.tenantsPlatform);
  const canHealth = can(P.supportRead);
  const canUsers = can(P.usersRead);

  const pending = useQuery({ queryKey: ["platform", "payments", "pending"], queryFn: listPendingPayments, enabled: canMoney });
  const dues = useQuery({ queryKey: ["platform", "payments", "due"], queryFn: listDues, enabled: canMoney });
  const subscriptions = useQuery({ queryKey: ["platform", "attention"], queryFn: getPlatformAttention, enabled: canMoney });
  const overview = useQuery({ queryKey: ["platform", "overview"], queryFn: () => getPlatformOverview(30), enabled: canMoney });
  const deletions = useQuery({ queryKey: ["platform", "users", "deletion-requests"], queryFn: listDeletionRequests, enabled: canUsers });
  const domains = useQuery({ queryKey: ["platform", "domains"], queryFn: () => listAllPlatformDomains(), enabled: canHealth });
  const tenants = useQuery({ queryKey: ["platform", "tenants", "count"], queryFn: () => listTenants({ pageSize: 1 }), enabled: canTenants });
  const suspended = useQuery({
    queryKey: ["platform", "tenants", "suspended-count"],
    queryFn: () => listTenants({ status: "Suspended", pageSize: 1 }),
    enabled: canTenants,
  });
  const health = useQuery({ queryKey: ["platform", "operations", "health"], queryFn: getOperationsHealth, enabled: canHealth });
  // MVP-01 release pair: public /version, no permission needed; a
  // failure reads honestly as "server unknown", never invented.
  const serverBuild = useQuery({
    queryKey: ["platform", "server-build"], queryFn: getServerBuild,
    retry: false, staleTime: Infinity,
  });
  // MVP-01 / OB-13: launch-data checker (backend catalogue + support contacts).
  const launch = useQuery({ queryKey: ["platform", "launch-readiness"], queryFn: getLaunchReadiness, enabled: canMoney });
  // Commission queue counts (open exceptions + final bills waiting)
  // from queue-counts only — either money key, neither key no call.
  const commissionQueues = useQuery({
    queryKey: ["platform", "commission", "queue-counts"],
    queryFn: getCommissionQueueCounts,
    enabled: canCommissionRead,
  });
  const launchMerged = launch.data ? mergeLaunchReadiness(launch.data, SUPPORT_CONTACT) : null;
  const queryClient = useQueryClient();
  // MVP-01: confirm placeholder-seed prices are the real prices.
  const acknowledgePrices = useMutation({
    mutationFn: (planCode: string) => acknowledgePlanPrices(planCode),
    onSuccess: (data) => queryClient.setQueryData(["platform", "launch-readiness"], data),
  });

  const legs = [pending, dues, subscriptions, overview, deletions, domains, tenants, suspended, health, launch, commissionQueues]
    .filter((q) => q.fetchStatus !== "idle" || q.dataUpdatedAt > 0);
  const freshest = Math.max(0, ...legs.map((q) => q.dataUpdatedAt));
  const anyFetching = legs.some((q) => q.isFetching);
  const refreshAll = () => { for (const q of legs) void q.refetch(); };

  const duesTotal = duesTotalsByCurrency(dues.data?.items ?? []).map((t) => money(t.total, t.currency)).join(" + ") || money(0, "PKR");
  const summary = operationsSummary(health.data);
  // Overdue (incl. commission bills) derived from the dues list
  // already loaded — never an attention field (false-zero rule).
  const overdueCount = (dues.data?.items ?? []).filter((d) => d.isOverdue).length;
  const stuck = stuckDomains(domains.data?.items ?? []);
  const expiringCount = subscriptions.data?.trialOrGraceEndingSoon ?? 0;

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
    if (pending.isError) attention.push(loadFailed("Payments waiting for review", "/platform/money"));
    else if ((pending.data?.totalCount ?? 0) > 0) {
      const split = subscriptions.data
        ? pendingPurposeBreakdown(
            subscriptions.data.pendingPlanPayments,
            subscriptions.data.pendingCommissionPayments,
            pending.data!.totalCount,
          )
        : null;
      attention.push({
        key: "payments", icon: CreditCard, tone: "danger", to: "/platform/money",
        title: `${pending.data!.totalCount} payment submission${pending.data!.totalCount === 1 ? "" : "s"} need a decision`,
        detail: `${split ? `Of these: ${split}. ` : ""}Review these first — verifying a plan payment starts the paid period. Check the reference and proof before marking any payment as received.`,
      });
    }
    if (dues.isError) attention.push(loadFailed("Dues", "/platform/money?view=dues"));
    else if (overdueCount > 0) attention.push({
      key: "dues", icon: Wallet, tone: "warning", to: "/platform/money?view=dues",
      title: `${overdueCount} invoice${overdueCount === 1 ? "" : "s"} overdue`,
      detail: "Chase the owners on WhatsApp from the dues screen.",
    });
    if (subscriptions.isError) attention.push(loadFailed("Trials and grace periods", "/platform/money?view=subscriptions"));
    else if (expiringCount > 0) attention.push({
      key: "expiring", icon: Clock, tone: "warning", to: "/platform/money?view=subscriptions",
      title: `${expiringCount} trial/grace period${expiringCount === 1 ? "" : "s"} ending within 7 days`,
      detail: "Open Subscriptions to see which businesses end soonest.",
    });
    if ((subscriptions.data?.activeRenewalsDueSoon ?? 0) > 0) attention.push({
      key: "renewals", icon: RefreshCw, tone: "neutral", to: "/platform/money?view=subscriptions",
      title: `${subscriptions.data!.activeRenewalsDueSoon} active plan(s) renew within 7 days`,
      detail: "Renewal bills will be issued automatically; watch for payment submissions.",
    });
    if ((subscriptions.data?.ageingPendingPayments ?? 0) > 0) {
      const ageingSplit = pendingPurposeBreakdown(
        subscriptions.data!.ageingPendingPlanPayments,
        subscriptions.data!.ageingPendingCommissionPayments,
        subscriptions.data!.ageingPendingPayments,
      );
      attention.push({
        key: "ageing-payments", icon: Clock, tone: "danger", to: "/platform/money",
        title: `${subscriptions.data!.ageingPendingPayments} payment submission(s) waiting over 3 days`,
        detail: `${ageingSplit ? `Of these: ${ageingSplit}. ` : ""}Ageing review work — decide these before they expire.`,
      });
    }
    if (launch.isError) attention.push(loadFailed("Launch readiness", "/platform/plans"));
    else if (launchMerged && !launchMerged.ready) attention.push({
      key: "launch-readiness", icon: ShieldAlert, tone: "warning", to: "/platform/plans",
      title: `Launch data not ready — ${launchMerged.failing.length} check${launchMerged.failing.length === 1 ? "" : "s"} failing`,
      detail: `See the Launch readiness list below: ${launchMerged.failing.slice(0, 3).map((c) => c.title).join("; ")}${launchMerged.failing.length > 3 ? "; …" : ""}.`,
    });
  }
  if (canCommissionRead) {
    if (commissionQueues.isError)
      attention.push(loadFailed("Commission queues", "/platform/money?view=commission"));
    else if ((commissionQueues.data?.openExceptions ?? 0) > 0) attention.push({
      key: "commission-exceptions", icon: Wallet, tone: "warning", to: "/platform/money?view=commission",
      title: `${commissionQueues.data!.openExceptions} order${commissionQueues.data!.openExceptions === 1 ? "" : "s"} waiting for a commission rate`,
      detail: "No commission is charged for these until each one is fixed or waived in Money → Commission.",
    });
    if (!commissionQueues.isError && (commissionQueues.data?.pendingFinalStatements ?? 0) > 0) attention.push({
      key: "commission-pending-finals", icon: Wallet, tone: "warning", to: "/platform/money?view=commission",
      title: `${commissionQueues.data!.pendingFinalStatements} final commission bill${commissionQueues.data!.pendingFinalStatements === 1 ? "" : "s"} waiting to be made`,
      detail: "Each one shows on that shop's Subscription tab preview, with what it is waiting for.",
    });
    // Health snapshot rows (BILL-11): only nonzero/actionable items,
    // plus the unknown (not-run) and old-information states — a fresh
    // all-clear scan adds no attention row. Error already pushed the
    // load-failed row above; loading adds nothing (never a zero).
    if (!commissionQueues.isError && commissionQueues.data) {
      const health = commissionHealth(commissionQueues.data);
      if (health.state === "not-run") attention.push({
        key: "commission-health-not-run", icon: ShieldAlert, tone: "neutral",
        to: "/platform/money?view=commission",
        title: "Commission health check has not run yet",
        detail: "Health problems, if any, are not known yet — this is not proof that all is well. Open Money → Commission to see the live counts.",
      });
      else if (health.rows.length === 0 && health.stale) attention.push({
        key: "commission-health-stale", icon: ShieldAlert, tone: "neutral",
        to: "/platform/money?view=commission",
        title: "Commission health check information is old",
        detail: `Last checked ${karachiDateTime(health.scannedAtUtc)} (Pakistan time) and found no problems then, but that was over a day ago — things may have changed since.`,
      });
      else for (const row of health.rows) attention.push({
        key: row.key, icon: Wallet, tone: row.tone ?? "warning",
        to: "/platform/money?view=commission",
        title: row.title,
        detail: `${row.detail} ${lastCheckedLine(health)}`,
      });
    }
  }
  if (canUsers) {
    if (deletions.isError) attention.push(loadFailed("Account deletion requests", "/platform/access?view=users"));
    else if ((deletions.data?.length ?? 0) > 0) attention.push({
      key: "deletions", icon: Trash2, tone: "danger", to: "/platform/access?view=users",
      title: `${deletions.data!.length} account deletion request${deletions.data!.length === 1 ? "" : "s"} waiting`,
      detail: "A person asked for their account to be deleted. Review and carry it out from Users.",
    });
  }
  if (canHealth) {
    if (domains.isError) attention.push(loadFailed("Custom domains", "/platform/tenants?view=domains"));
    else if (stuck.length > 0) attention.push({
      key: "domains", icon: Globe, tone: "warning", to: "/platform/tenants?view=domains",
      title: `${stuck.length} custom domain${stuck.length === 1 ? "" : "s"} stuck waiting for DNS proof`,
      detail: `Waiting over 7 days — oldest: ${stuck[0]!.host} (${stuck[0]!.storeSlug}), added ${formatDate(stuck[0]!.createdAtUtc)}.`,
    });
  }
  if (canTenants) {
    if (suspended.isError) attention.push(loadFailed("Suspended businesses", "/platform/tenants?status=Suspended"));
    else if ((suspended.data?.totalCount ?? 0) > 0) attention.push({
      key: "suspended", icon: Building2, tone: "warning", to: "/platform/tenants?status=Suspended",
      title: `${suspended.data!.totalCount} suspended business${suspended.data!.totalCount === 1 ? "" : "es"} (business account)`,
      detail: "Suspended shops cannot trade. This counts suspended business accounts; suspended subscriptions are counted separately below. Open the list to review why.",
    });
  }

  const attentionLoading = [pending, dues, subscriptions, deletions, domains, suspended, commissionQueues]
    .some((q) => q.isLoading);
  const hasAttentionScope = canMoney || canCommission || canUsers || canHealth || canTenants;

  const stats = [
    canMoney && { label: "Total dues outstanding", hint: dues.isError ? "Could not load — open Dues to chase to try again." : overdueCount > 0 ? `${overdueCount} invoice(s) overdue — chase on WhatsApp.` : "No overdue invoices.", value: dues.isLoading ? null : dues.isError ? "—" : duesTotal, icon: Wallet, to: "/platform/money?view=dues" },
    canTenants && { label: "Businesses (tenants)", hint: tenants.isError ? "Could not load — open Tenants to try again." : "Open one for support detail and actions.", value: tenants.isLoading ? null : tenants.isError ? "—" : String(tenants.data?.totalCount ?? 0), icon: Building2, to: "/platform/tenants" },
  ].filter(Boolean) as { label: string; hint: string; value: string | null; icon: typeof CreditCard; to: string }[];

  return (
    <div className="platform-overview">
      <PageHeader icon={<LayoutDashboard />}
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
            payments, commission, tenants, users or health permissions yet. Ask a platform
            administrator to give your role the permissions for your work.
          </p>
        </div>
      ) : (
        <div className="mb-4">
          <SectionCard title="Needs attention">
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
          </SectionCard>
        </div>
      )}
      {canMoney ? (
        <div className="mb-4" id="launch-readiness">
          <SectionCard title="Launch readiness">
            {launch.isLoading ? (
              <div className="space-y-2" role="status" aria-label="Loading launch readiness">
                <Skeleton className="h-10 w-full" /><Skeleton className="h-10 w-full" />
              </div>
            ) : launch.isError || !launchMerged ? (
              <ErrorState message="Launch readiness could not be loaded — this is not a pass." onRetry={() => void launch.refetch()} />
            ) : (
              <>
                <p className="mb-2 flex flex-wrap items-center gap-2 text-sm text-ink">
                  <Badge tone={launchMerged.ready ? "success" : "warning"}>
                    {launchMerged.ready ? "Ready to launch" : "Not ready yet"}
                  </Badge>
                  <span className="text-muted">
                    {launchMerged.checks.length - launchMerged.failing.length - launchMerged.warnings.length} of {launchMerged.checks.length} checks pass
                    {launchMerged.warnings.length > 0
                      ? `, ${launchMerged.warnings.length} warning${launchMerged.warnings.length === 1 ? "" : "s"} (not blocking)`
                      : ""}
                    {launch.data ? ` — checked ${formatDateTime(launch.data.checkedAtUtc)}` : ""}. Fix each failing line below; nothing here is filled in for you.
                  </span>
                </p>
                {acknowledgePrices.isError ? (
                  <p role="alert" className="mb-2 text-sm text-danger">
                    The prices could not be confirmed — nothing was changed. Try again.
                  </p>
                ) : null}
                <ul className="divide-y divide-line/60">
                  {launchMerged.checks.map((check) => (
                    <li key={check.code} className="flex items-start gap-3 py-2.5">
                      <Badge tone={check.passed ? "success" : check.warning ? "warning" : "danger"}>
                        {check.passed ? "Pass" : check.warning ? "Warning" : "Fail"}
                      </Badge>
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm font-medium text-ink">{check.title}</span>
                        <span className="block text-sm text-muted">{check.detail}</span>
                        {check.acknowledgePlanCode ? (
                          <Button
                            size="sm" variant="outline" className="mt-1.5"
                            disabled={acknowledgePrices.isPending}
                            onClick={() => acknowledgePrices.mutate(check.acknowledgePlanCode!)}
                          >
                            {acknowledgePrices.isPending ? "Confirming…" : "These prices are correct"}
                          </Button>
                        ) : null}
                      </span>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </SectionCard>
        </div>
      ) : null}
      {canMoney ? (
        <div className="mb-4">
          <SectionCard title="Business totals">
            {overview.isLoading ? (
              <div className="space-y-2" role="status" aria-label="Loading business totals">
                <Skeleton className="h-10 w-full" /><Skeleton className="h-10 w-full" />
              </div>
            ) : overview.isError || !overview.data ? (
              <ErrorState message="Business totals could not be loaded — this is not a zero." onRetry={() => void overview.refetch()} />
            ) : (
              <>
                <dl className="grid grid-cols-1 gap-3 sm:grid-cols-3 lg:grid-cols-6">
                  {[
                    ["Active plans", overview.data.activeSubscriptions],
                    ["Paying", overview.data.payingSubscriptions],
                    ["On trial", overview.data.trialSubscriptions],
                    ["In grace (past due)", overview.data.pastDueSubscriptions],
                    ["Suspended subscriptions", overview.data.suspendedSubscriptions],
                    ["Waiting to start", overview.data.pendingSubscriptions],
                  ].map(([label, value]) => (
                    <div key={label as string} className="rounded-control border border-line/70 p-3">
                      <dt className="text-sm text-muted">{label}</dt>
                      <dd className="text-xl font-semibold text-ink">{value}</dd>
                    </div>
                  ))}
                </dl>
                <ul className="mt-3 space-y-1 text-sm text-ink">
                  <li>Invoiced (last {overview.data.periodDays} days): <strong>{currencyTotalsLine(overview.data.invoicedByCurrency, money)}</strong></li>
                  <li>Collected (last {overview.data.periodDays} days): <strong>{currencyTotalsLine(overview.data.collectedByCurrency, money)}</strong></li>
                  <li>Still outstanding: <strong>{currencyTotalsLine(overview.data.outstandingByCurrency, money)}</strong></li>
                </ul>
                <p className="mt-2 text-sm text-muted">
                  Paying counts active and in-grace plans with a price above zero. Suspended
                  subscriptions are counted here; suspended business accounts are counted in
                  Needs attention above — they are different counts. Money in different
                  currencies is shown side by side, never added together.
                </p>
              </>
            )}
          </SectionCard>
        </div>
      ) : null}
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
        <SectionCard title="System health" action={<Activity className="h-5 w-5 text-muted" aria-hidden />}>
          {health.isLoading ? (
            <Skeleton className="h-6 w-40" />
          ) : health.isError ? (
            <ErrorState inCard message="Health check could not be loaded." onRetry={() => void health.refetch()} />
          ) : (
            <p className="flex flex-wrap items-center gap-2 text-base text-ink">
              <Badge tone={summary.tone}>{summary.label}</Badge>
              <span className="text-sm text-muted">{summary.pending} waiting · {summary.failed} failed background message(s)</span>
              <Link to="/platform?view=operations" className="text-sm font-medium text-brand underline">Details</Link>
            </p>
          )}
        </SectionCard>
      </div>
      ) : null}
      <p className="mt-4 text-xs text-muted">
        {releaseLine(FRONTEND_BUILD_SHA, serverBuild.data?.commit ?? health.data?.build?.commit)}
      </p>
    </div>
  );
}
