import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { useT } from "@/lib/messages/messages";
import { workflowMessages } from "@/lib/messages/workflows";
import { PERM } from "@/lib/permissions";
import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router-dom";
import { Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { SkeletonPage } from "@/components/ui/misc";
import { EmptyState, Field, PageHeader, ErrorState, problemMessage, SectionCard, FilterBar, TableShell, thCls, tdCls, ListCard } from "@/components/shared";
import { ApiProblem } from "@/lib/api/problem";
import { formatDate, pkr } from "@/lib/format";
import { useCurrentTenant, usePermissions } from "@/lib/auth/useSession";
import { useBranch } from "@/lib/branch/BranchContext";
import { branchScopeLine, resolveBranchIdParam, showBranchSelector } from "@/lib/branch/branchScope";
import { teamApi } from "@/features/team/api";
import { memberLabel } from "@/features/team/model";
import { downloadCsv, storeApi } from "@/features/store-admin/api";
import { ordersApi } from "@/features/orders/api";
import { usePlanEntitlements } from "@/features/store-admin/planEntitlements";
import {
  branchNameFor,
  countRows,
  paymentMethodLabel,
  pktCustomRange,
  pktDaysAgo,
  pktRange,
  pktToday,
  zeroFillDaily,
  type BranchRow,
  type DailyRow,
  type PaymentMethodRow,
  type StaffRow,
  type SummaryDto,
  type TopProductRow,
} from "./model";

const Charts = lazy(() => import("./ReportCharts"));

/**
 * Who may see reports. The server enforces this same rule: "see orders"
 * (orders.view) AND (billing.view OR tenants.members.read) — in
 * practice the owner, managers and cashiers (cashiers pass via
 * billing.view), not every waiter/kitchen job that can see orders.
 * Branch-scoped holders see only their branches' numbers. This gate
 * mirrors the server exactly.
 */
export function canSeeReports(can: (permission: string) => boolean): boolean {
  return can(PERM.ordersView) && (can(PERM.billingView) || can(PERM.tenantsMembersRead));
}

export default function ReportsPage() {
  const t = useT(workflowMessages);
  const { can, canTenant } = usePermissions();
  const allowed = canSeeReports(can);
  const branchCtx = useBranch();
  const [downloadErr, setDownloadErr] = useState<string | null>(null);
  // Report filters live in the URL (shareable, Back/refresh-safe).
  const [params, setParams] = useSearchParams();
  const preset = params.get("preset") ?? "week";
  const customFrom = params.get("from") ?? pktDaysAgo(6);
  const customTo = params.get("to") ?? pktToday();
  const branchId = params.get("branchId") ?? "";
  const setParam = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
  };
  const setPreset = (v: string) => setParam("preset", v === "week" ? "" : v);
  const setCustomFrom = (v: string) => setParam("from", v);
  const setCustomTo = (v: string) => setParam("to", v);
  const setBranchId = (v: string) => setParam("branchId", v);
  // R-3: ranges are Pakistan shop days converted to UTC instants.
  const range = useMemo(
    () => (preset === "custom" ? pktCustomRange(customFrom, customTo) : pktRange(preset)),
    [preset, customFrom, customTo],
  );
  const from = range?.from ?? "";
  const to = range?.to ?? "";
  const rangeValid = range !== null;
  // The branch list needs store.view; without it, do not fire a query
  // that 403s and silently leaves an empty picker.
  const canSeeBranches = can(PERM.storeView);
  const branches = useQuery({
    queryKey: ["store", "branches"],
    queryFn: storeApi.listBranches,
    enabled: canSeeBranches && branchCtx.hasTenantWideAccess,
  });
  const branchOptions = branchCtx.isBranchOnly
    ? (branchCtx.branches ?? []).map((b) => ({ id: b.branchId, name: b.name }))
    : (branches.data?.items ?? []);
  // Stale ?branchId= resolves like Orders: one branch → that branch,
  // unknown against the loaded list → dropped, never a ghost filter
  // under a scope line naming a real branch.
  const effectiveBranchId = branchCtx.isBranchOnly
    ? (branchCtx.branches ?? []).some((b) => b.branchId === branchId)
      ? branchId
      : (branchCtx.selectedBranchId ?? branchOptions[0]?.id ?? "")
    : (resolveBranchIdParam(branchId || null, branchOptions) ?? "");
  useEffect(() => {
    if (!branchId || branchOptions.length === 0) return;
    if (branchId === effectiveBranchId) return;
    const next = new URLSearchParams(params);
    if (effectiveBranchId) next.set("branchId", effectiveBranchId);
    else next.delete("branchId");
    setParams(next, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [branchId, effectiveBranchId, branchOptions.length]);
  const branch = effectiveBranchId ? effectiveBranchId : undefined;
  const branchCount = Math.max(branchOptions.length, (branchCtx.branches ?? []).length);
  // reports.advanced (owner 2026-12-20): the five detailed reports
  // below need the plan's advanced-reports feature. The basic summary
  // and the orders download are never gated. Pre-gate only on a
  // positively-read plan; when the plan cannot be read (e.g. a cashier
  // without billing permission) the queries run and the server's 403
  // (orders.reports_not_entitled) shows the same plain note instead.
  const plan = usePlanEntitlements();
  const advancedKnownNotEntitled = plan.known && !plan.has("reports.advanced");
  const summary = useQuery({
    queryKey: ["orders", "reports", "summary", from, to, branch ?? ""],
    queryFn: () => ordersApi.summary(from, to, branch) as Promise<unknown> as Promise<SummaryDto>,
    enabled: rangeValid && allowed,
  });
  const daily = useQuery({
    queryKey: ["orders", "reports", "daily", from, to, branch ?? ""],
    queryFn: () => ordersApi.report("daily", from, to, branch) as Promise<DailyRow[]>,
    enabled: rangeValid && allowed && !advancedKnownNotEntitled,
  });
  const branchReport = useQuery({
    queryKey: ["orders", "reports", "branches", from, to],
    queryFn: () => ordersApi.report("branches", from, to) as Promise<BranchRow[]>,
    enabled: rangeValid && allowed && !branch && branchCount > 1 && !advancedKnownNotEntitled,
  });
  const payMethods = useQuery({
    queryKey: ["orders", "reports", "payment-methods", from, to, branch ?? ""],
    queryFn: () => ordersApi.report("payment-methods", from, to, branch) as Promise<PaymentMethodRow[]>,
    enabled: rangeValid && allowed && !advancedKnownNotEntitled,
  });
  const topProducts = useQuery({
    queryKey: ["orders", "reports", "top-products", from, to, branch ?? ""],
    queryFn: () => ordersApi.report("top-products", from, to, branch, 10) as Promise<TopProductRow[]>,
    enabled: rangeValid && allowed && !advancedKnownNotEntitled,
  });
  const staff = useQuery({
    queryKey: ["orders", "reports", "staff-activity", from, to, branch ?? ""],
    queryFn: () => ordersApi.report("staff-activity", from, to, branch) as Promise<StaffRow[]>,
    enabled: rangeValid && allowed && !advancedKnownNotEntitled,
  });
  const advancedRefused = [daily, branchReport, payMethods, topProducts, staff].some(
    (query) =>
      query.error instanceof ApiProblem && query.error.code === "orders.reports_not_entitled",
  );
  const advancedNotEntitled = advancedKnownNotEntitled || advancedRefused;
  // Contextual visibility: the advanced-reports upsell is absent from
  // the ordinary page. It explains only on attempt — typed search /
  // deep link (?advanced=1) — or when the server itself refused the
  // detailed reports (plan unreadable here, verdict from the API).
  const advancedAttempt = params.get("advanced") === "1" || advancedRefused;
  // The entitlement verdict is known only once the plan has been read
  // or the server has answered a detailed report (success = included,
  // orders.reports_not_entitled = not). Before that verdict the
  // Advanced link stays absent — showing it while the plan is still
  // loading would flash a destination that then vanishes for shops
  // whose plan does not include it.
  const advancedServerIncluded = [daily, payMethods, topProducts, staff].some(
    (query) => query.isSuccess,
  );
  const advancedVerdictKnown = plan.known || advancedRefused || advancedServerIncluded;
  // Attempt deep link lands on the secondary Advanced section itself
  // (scroll + focus), not the top of the basic summary — once only,
  // after the verdict and the basic summary have settled (so the
  // heading focused is the final one and does not move under the
  // reader). Later filter changes/refetches must never steal focus
  // back; leaving the attempt re-arms it for the next attempt.
  const advancedParam = params.get("advanced");
  const advancedFocusDone = useRef(false);
  const summaryLoading = summary.isLoading;
  useEffect(() => {
    if (advancedParam !== "1") {
      advancedFocusDone.current = false;
      return;
    }
    if (advancedFocusDone.current || !advancedVerdictKnown || summaryLoading) return;
    const el = document.getElementById("advanced-reports");
    if (!el) return;
    advancedFocusDone.current = true;
    el.scrollIntoView?.({ block: "start" });
    el.focus({ preventScroll: true });
  }, [advancedParam, advancedVerdictKnown, summaryLoading]);
  // B7: staff-activity rows carry displayName from the server; the team
  // list join stays as fallback, then the short id.
  const tenant = useCurrentTenant();
  const members = useQuery({
    queryKey: ["tenants", tenant?.tenantId ?? "", "members"],
    queryFn: () => teamApi.members(tenant!.tenantId),
    enabled: !!tenant?.tenantId && canTenant(PERM.tenantsMembersRead),
    retry: false,
  });
  const memberName = (userId: string): string => {
    const m = members.data?.items.find((x) => x.userId === userId);
    return m ? memberLabel(m) : `Team member ${String(userId ?? "").slice(0, 8)}…`;
  };

  const s = summary.data;
  const dailyRows = useMemo(
    () => (rangeValid ? zeroFillDaily(Array.isArray(daily.data) ? daily.data : [], from, to) : []),
    [daily.data, from, to, rangeValid],
  );
  const payRows = payMethods.data ?? [];
  const payEmpty = payRows.every(
    (p) =>
      Number(p.collectedAmount) === 0 &&
      Number(p.netAmount) === 0 &&
      Number(p.heldOnCancelledAmount ?? 0) === 0,
  );
  const breakout: { label: string; amount: number }[] = s
    ? [
        { label: "Food & drink", amount: Number(s.subtotalTotal ?? 0) },
        { label: "Discounts given", amount: -Number(s.discountAmountTotal ?? 0) },
        { label: "Tax", amount: Number(s.taxAmountTotal ?? 0) },
        { label: "Delivery charges", amount: Number(s.deliveryChargeTotal ?? 0) },
        { label: "Service charges", amount: Number(s.serviceChargeAmountTotal ?? 0) },
      ].filter((b) => b.amount !== 0)
    : [];

  if (!allowed)
    return (
      <div>
        <PageHeader title={t("reports.title")} scope={branchScopeLine("Show branch", branchOptions.length ? branchOptions : (branchCtx.branches ?? []).map((b) => ({ id: b.branchId, name: b.name })), effectiveBranchId)} />
        <EmptyState
          kind="blocked" title="Reports are for the owner, managers and cashiers"
          body="Sales reports show the shop's money, so they are shown only to the owner, managers and cashiers. Your job can see orders, but not these totals. Ask the owner or a manager if you need a number from here."
        />
      </div>
    );

  return (
    <div>
      <PageHeader
        title="Reports"
        scope={branchScopeLine("Show branch", branchOptions.length ? branchOptions : (branchCtx.branches ?? []).map((b) => ({ id: b.branchId, name: b.name })), effectiveBranchId)}
        subtitle="How your shop is doing — shown only to the owner, managers and cashiers. All numbers come from your real orders, counted in Pakistan time."
        action={
          can(PERM.ordersView) && rangeValid ? (
            <Button
              variant="outline"
              onClick={() => {
                setDownloadErr(null);
                const params = new URLSearchParams({ fromUtc: from, toUtc: to });
                if (branch) params.set("branchId", branch);
                void downloadCsv(`/orders/export.csv?${params.toString()}`, "dastarkhwan-orders.csv").catch(
                  (e: unknown) =>
                    setDownloadErr(
                      e instanceof ApiProblem && e.code === "orders.export_limit_exceeded"
                        ? "Too many orders to download at once (over 10,000). Choose a smaller time period, then try again."
                        : problemMessage(e),
                    ),
                );
              }}
            >
              <Download className="h-5 w-5" aria-hidden /> Download orders (CSV)
            </Button>
          ) : undefined
        }
      />
      {downloadErr ? <div className="mb-4"><ErrorState message={downloadErr} /></div> : null}
      <p className="mb-4 text-sm text-muted">
        The download holds the orders in the time period and branch chosen below, as a spreadsheet file for Excel or
        Google Sheets.
      </p>
      <FilterBar label="Report filters">
        <div className="w-full min-w-0 sm:w-44">
          <Field label="Time period" htmlFor="preset">
            <Select id="preset" value={preset} onChange={(e) => setPreset(e.target.value)}>
              <option value="today">Today</option>
              <option value="week">Last 7 days</option>
              <option value="month">Last 30 days</option>
              <option value="custom">Choose dates…</option>
            </Select>
          </Field>
        </div>
        {preset === "custom" ? (
          <>
            <div className="w-full min-w-0 sm:w-44">
              <Field label="From" htmlFor="customFrom">
                <Input id="customFrom" type="date" value={customFrom} max={customTo} onChange={(e) => setCustomFrom(e.target.value)} />
              </Field>
            </div>
            <div className="w-full min-w-0 sm:w-44">
              <Field label="To" htmlFor="customTo">
                <Input id="customTo" type="date" value={customTo} min={customFrom} onChange={(e) => setCustomTo(e.target.value)} />
              </Field>
            </div>
          </>
        ) : null}
        {showBranchSelector(branchOptions.length) ? (
          <div className="w-full min-w-0 sm:w-52">
            <Field label="Show branch" htmlFor="rbranch">
              <Select id="rbranch" value={effectiveBranchId} onChange={(e) => setBranchId(e.target.value)}>
                {branchCtx.hasTenantWideAccess ? <option value="">All branches</option> : null}
                {branchOptions.map((b) => (
                  <option key={b.id} value={b.id}>{b.name}</option>
                ))}
              </Select>
            </Field>
          </div>
        ) : (
          <p className="self-end pb-2 text-sm text-muted">
            {branchOptions.length === 1
              ? `Showing ${branchOptions[0]!.name}.`
              : branchCtx.selectedBranch
                ? `Showing ${branchCtx.selectedBranch.name}.`
                : "Showing all branches together."}
          </p>
        )}
      </FilterBar>
      {!rangeValid ? (
        <div className="mb-4">
          <ErrorState message="Please choose a valid date range — up to one year, with the first date before the second." />
        </div>
      ) : null}
      {canSeeBranches && branches.isError ? (
        <div className="mb-4">
          <ErrorState message="The branch list could not load, so branch names may be missing below." onRetry={() => void branches.refetch()} />
        </div>
      ) : null}
      {summary.isLoading ? <SkeletonPage /> : null}
      {summary.isError ? <ErrorState message={problemMessage(summary.error)} onRetry={() => void summary.refetch()} /> : null}
      {s ? (
        <>
          <div className="mb-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Stat label="Orders" value={String(s.totalOrders ?? 0)} hint="Includes cancelled & refused" />
            <Stat label="Sales" value={pkr(Number(s.salesTotal ?? 0))} hint="Finished orders only" />
            <Stat label="Money collected" value={pkr(Number(s.collectedAmount ?? 0))} hint="Orders placed in this period" />
            <SectionCard variant="stat" ariaLabel="Still to collect" className="mb-0 min-w-0">
              <p className="text-sm text-muted">Still to collect</p>
              <p className="text-2xl font-bold">{pkr(Number(s.outstandingAmount ?? 0))}</p>
              <p className="text-xs text-muted">
                {pkr(Number(s.outstandingDueAmount ?? 0))} due on finished orders ·{" "}
                {pkr(Number(s.outstandingUnfinishedAmount ?? 0))} on orders not finished yet
              </p>
              <Link
                to={`/app/orders?${new URLSearchParams({
                  paymentStatus: "0",
                  ...(branch ? { branchId: branch } : {}),
                  ...(from ? { from } : {}),
                  ...(to ? { to } : {}),
                }).toString()}`}
                className="inline-flex min-h-touch items-center text-sm font-semibold text-brand underline lg:min-h-control"
              >
                See unpaid orders
              </Link>
            </SectionCard>
            {/* R-4: held cash on cancelled orders must never vanish. */}
            {Number(s.heldOnCancelledAmount ?? 0) !== 0 ? (
              <Stat
                label="Cash held on cancelled orders"
                value={pkr(Number(s.heldOnCancelledAmount))}
                hint="Taken from customers, not yet given back"
              />
            ) : null}
            {Number(s.refundedAmount ?? 0) !== 0 ? (
              <Stat label="Refunded" value={pkr(Number(s.refundedAmount))} hint="Given back to customers" />
            ) : null}
          </div>
          <SectionCard ariaLabel="Orders breakdown" className="mb-6">
            <h2 className="mb-1 text-base font-semibold">{t("reports.ordersInPeriod")}</h2>
            <p className="mb-3 text-sm text-muted">
              Every order placed in this period is counted once in each list below — including
              cancelled and refused orders — so each list adds up to the Orders total above.
              Sales and money collected count finished orders only, which is why they do not
              match the order count.
            </p>
            <div className="grid gap-4 sm:grid-cols-3">
              {(
                [
                  ["By stage", countRows(s.countByStatus, "status")],
                  ["Delivery or dine-in?", countRows(s.countByType, "type")],
                  ["How they arrived", countRows(s.countByChannel, "channel")],
                ] as const
              ).map(([title, rows]) => (
                <div key={title}>
                  <h3 className="mb-1 text-sm font-semibold text-muted">{title}</h3>
                  {rows.length === 0 ? (
                    <p className="text-sm text-muted">No orders.</p>
                  ) : (
                    <ul className="space-y-1 text-sm">
                      {rows.map((r) => (
                        <li key={r.label} className="flex justify-between gap-2">
                          <span>{r.label}</span>
                          <bdi className="font-semibold">{r.count}</bdi>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              ))}
            </div>
          </SectionCard>
          {breakout.length > 0 ? (
            <p className="mb-6 text-sm text-muted">
              Sales are made of:{" "}
              {breakout.map((b, i) => (
                <span key={b.label}>
                  {i > 0 ? " · " : ""}
                  {b.label} <bdi className="font-medium text-ink">{pkr(b.amount)}</bdi>
                </span>
              ))}
            </p>
          ) : null}
        </>
      ) : null}

      {/* P2: Advanced reports are secondary — below the basic summary
          inside Reports, never a primary Reports/Customers tab. The
          link shows only once the verdict says included (never before
          it); not included stays absent ordinarily and explains on
          attempt below. */}
      {advancedVerdictKnown && !advancedNotEntitled ? (
        <p className="mb-4">
          <a
            href="#advanced-reports"
            className="inline-flex min-h-touch items-center font-semibold text-brand underline lg:min-h-control"
          >
            Advanced reports below — sales each day, best-selling food and more
          </a>
        </p>
      ) : null}
      {advancedNotEntitled && advancedAttempt ? (
        <SectionCard ariaLabel="Advanced reports" className="mb-6">
          <h2 id="advanced-reports" tabIndex={-1} className="mb-1 scroll-mt-28 text-base font-semibold sm:scroll-mt-4">{t("reports.advanced")}</h2>
          <p className="text-sm text-muted">
            Advanced reports are not included in your plan, so the detailed reports — sales each
            day, best-selling food, how customers paid, branches compared and team activity — are
            paused. Your basic summary above and downloading your orders keep working.
            {canTenant(PERM.subscriptionView) ? (
              <>
                {" "}
                <Link className="font-semibold text-brand underline" to="/app/subscription">
                  See plans
                </Link>
              </>
            ) : (
              " Ask the owner about the plan."
            )}
          </p>
        </SectionCard>
      ) : advancedNotEntitled ? null : (
        <>
      <h2
        id="advanced-reports"
        tabIndex={-1}
        className="mb-3 scroll-mt-28 text-lg font-bold sm:scroll-mt-4"
      >
        {t("reports.advanced")}
      </h2>
      <SectionCard ariaLabel="Daily sales" className="mb-6">
        <h2 className="mb-1 text-base font-semibold">{t("reports.salesEachDay")}</h2>
        {/* D-146C: the backend buckets this series by Pakistan day. */}
        <p className="mb-3 text-sm text-muted">
          Days in this table are Pakistan days, like the totals above. “Orders” counts every
          order placed that day, including cancelled and refused; “Finished” and “Sales”
          count completed orders only. “Collected” is money taken for orders placed that
          day, whenever it was taken; “Still to collect” is what those orders still owe.
        </p>
        <SectionState query={daily} empty={false} emptyText="" />
        {!daily.isError ? (
          <>
            <Suspense fallback={<p className="text-muted">Loading chart…</p>}>
              <Charts daily={dailyRows} />
            </Suspense>
            <p className="mt-3 text-sm text-muted" role="status">
              Showing all {dailyRows.length} day{dailyRows.length === 1 ? "" : "s"} in this
              period, newest first. Scroll inside the table for older days.
            </p>
            {/* Tables→cards ≤1023px: no sideways scrolling on a phone. */}
            <ul className="mt-2 space-y-2 lg:hidden">
              {[...dailyRows].reverse().map((r) => (
                <ListCard key={r.date} as="li" divide={false} className="p-3">
                  <p className="font-semibold">{formatDate(r.date)}</p>
                  <p className="text-sm text-muted">
                    {r.totalOrders} orders · {r.completedOrders} finished
                  </p>
                  <p className="text-sm">
                    Sales <bdi className="font-semibold">{pkr(r.salesTotal)}</bdi> · Collected{" "}
                    <bdi className="font-semibold">{pkr(r.collectedAmount)}</bdi> · Still to
                    collect <bdi className="font-semibold">{pkr(r.outstandingAmount)}</bdi>
                  </p>
                </ListCard>
              ))}
            </ul>
            <div className="mt-2 hidden lg:block">
              <TableShell caption="Sales for each day in the chosen period" maxHeightClassName="max-h-56 overflow-y-auto">
                <thead>
                  <tr>
                    <th scope="col" className={thCls}>Day</th>
                    <th scope="col" className={thCls}>Orders</th>
                    <th scope="col" className={thCls}>Finished</th>
                    <th scope="col" className={thCls}>Sales</th>
                    <th scope="col" className={thCls}>Collected</th>
                    <th scope="col" className={thCls}>Still to collect</th>
                  </tr>
                </thead>
                <tbody>
                  {[...dailyRows].reverse().map((r) => (
                    <tr key={r.date} className="border-t border-line">
                      <td className={tdCls}>{formatDate(r.date)}</td>
                      <td className={tdCls}>{r.totalOrders}</td>
                      <td className={tdCls}>{r.completedOrders}</td>
                      <td className={tdCls}>{pkr(r.salesTotal)}</td>
                      <td className={tdCls}>{pkr(r.collectedAmount)}</td>
                      <td className={tdCls}>{pkr(r.outstandingAmount)}</td>
                    </tr>
                  ))}
                </tbody>
              </TableShell>
            </div>
          </>
        ) : null}
      </SectionCard>

      <div className="grid gap-4 lg:grid-cols-2">
        <SectionCard ariaLabel="Best selling items" className="mb-0">
          <h2 className="mb-1 text-base font-semibold">{t("reports.bestSelling")}</h2>
          <p className="mb-3 text-sm text-muted">Finished orders only. Money is the food total before order discounts, so it can be more than Sales. Each size counts as its own line; a deal counts as the deal, not its foods.</p>
          <SectionState
            query={topProducts}
            empty={(topProducts.data ?? []).length === 0}
            emptyText="No sales in this period."
          />
          <ol className="space-y-1.5">
            {(topProducts.data ?? []).map((p, i) => (
              <li key={p.menuItemId ?? i} className="flex justify-between gap-2">
                <span className="min-w-0 break-words">
                  {i + 1}. {p.productName}
                  {p.variantName ? ` (${p.variantName})` : ""}{" "}
                  <span className="text-sm text-muted">
                    × {p.quantitySold} in {p.orderCount} {p.orderCount === 1 ? "order" : "orders"}
                  </span>
                </span>
                <bdi className="font-semibold">{pkr(Number(p.revenue ?? 0))}</bdi>
              </li>
            ))}
          </ol>
        </SectionCard>
        <SectionCard ariaLabel="How customers paid" className="mb-0">
          <h2 className="mb-3 text-base font-semibold">{t("reports.howPaid")}</h2>
          <p className="mb-3 text-sm text-muted">
            For counting the cash drawer at day end. This counts money on the day it was taken;
            “Money collected” above counts orders placed in this period, so the two can differ
            when payment came on a different day.
          </p>
          <SectionState query={payMethods} empty={payEmpty} emptyText="No payments in this period." />
          {!payEmpty && !payMethods.isError ? (
            <ul className="space-y-2">
              {payRows.map((p, i) => (
                <li key={i} className="flex flex-wrap justify-between gap-2">
                  <span>{paymentMethodLabel(p.method)}</span>
                  <span className="text-sm">
                    Collected <bdi className="font-semibold">{pkr(Number(p.collectedAmount ?? 0))}</bdi>
                    {Number(p.refundedAmount ?? 0) !== 0 ? (
                      <>
                        {" · "}Refunded <bdi className="font-semibold">{pkr(Number(p.refundedAmount))}</bdi>
                      </>
                    ) : null}
                    {" · "}Net <bdi className="font-semibold">{pkr(Number(p.netAmount ?? 0))}</bdi>
                    {Number(p.heldOnCancelledAmount ?? 0) !== 0 ? (
                      <span className="block text-muted">
                        Includes {pkr(Number(p.heldOnCancelledAmount))} held on cancelled orders, not yet given back
                      </span>
                    ) : null}
                  </span>
                </li>
              ))}
            </ul>
          ) : null}
        </SectionCard>
        {!branch && branchCount > 1 ? (
          <SectionCard ariaLabel="Branches compared" className="mb-0">
            <h2 className="mb-1 text-base font-semibold">{t("reports.branchesCompared")}</h2>
            <p className="mb-3 text-sm text-muted">
              Orders count every order placed at the branch in this period, including
              cancelled and refused. Sales count finished orders only; collected is money
              taken for those orders. Branch sales add up to the Sales total above.
            </p>
            <SectionState
              query={branchReport}
              empty={(branchReport.data ?? []).length === 0}
              emptyText="No branches yet."
            />
            <ul className="space-y-1.5">
              {(branchReport.data ?? []).map((b) => (
                <li key={b.branchId} className="flex flex-wrap justify-between gap-2">
                  <span className="min-w-0 break-words">{branchNameFor(b.branchId, branches.data?.items, b.branchName)}</span>
                  <span>
                    {b.totalOrders} orders
                    {countRows(b.countByStatus, "status").length > 0
                      ? ` (${countRows(b.countByStatus, "status").map((r) => `${r.count} ${r.label.toLowerCase()}`).join(", ")})`
                      : " — no orders in this period"}{" "}
                    · <bdi className="font-semibold">{pkr(Number(b.salesTotal ?? 0))}</bdi>
                    {" · "}collected {pkr(Number(b.collectedAmount ?? 0))}
                    {Number(b.outstandingAmount ?? 0) !== 0
                      ? ` · ${pkr(Number(b.outstandingAmount))} still to collect`
                      : ""}
                  </span>
                </li>
              ))}
            </ul>
          </SectionCard>
        ) : null}
        <SectionCard ariaLabel="Team activity" className="mb-0">
          <h2 className="mb-1 text-base font-semibold">{t("reports.teamActivity")}</h2>
          <p className="mb-3 text-sm text-muted">
            Who did what in this period: orders each person made or finished, and money each
            person recorded taking or giving back. One order can appear under two people —
            for example made by one and finished by another — so these do not add up to the
            shop totals.
          </p>
          <SectionState
            query={staff}
            empty={(staff.data ?? []).length === 0}
            emptyText="No activity in this period."
          />
          <ul className="space-y-1.5 text-sm">
            {(staff.data ?? []).map((p) => (
              <li key={p.userId} className="min-w-0 break-words">
                <bdi>{p.displayName?.trim() || memberName(p.userId)}</bdi>: {p.ordersCreated} orders made,{" "}
                {p.ordersCompleted} finished, {pkr(Number(p.paymentsCollectedAmount ?? 0))} collected
                {p.paymentsRecorded ? ` (${p.paymentsRecorded} payments recorded)` : ""}
                {Number(p.refundsRecordedAmount ?? 0) !== 0
                  ? `, ${pkr(Number(p.refundsRecordedAmount))} refunded`
                  : ""}
                {p.deliveriesAssigned ? `, ${p.deliveriesAssigned} deliveries assigned` : ""}
                {p.sessionsServed ? `, ${p.sessionsServed} table sessions served` : ""}
              </li>
            ))}
          </ul>
        </SectionCard>
      </div>
        </>
      )}
    </div>
  );
}

/** R-5: a failed section says so (with retry) instead of looking like zero
 *  sales; loading and true-empty are distinct states too. */
function SectionState({
  query,
  empty,
  emptyText,
}: {
  query: UseQueryResult<unknown, Error>;
  empty: boolean;
  emptyText: string;
}) {
  if (query.isError)
    return (
      <div className="mb-2">
        <ErrorState message={problemMessage(query.error)} onRetry={() => void query.refetch()} />
      </div>
    );
  if (query.isLoading) return <p className="text-sm text-muted">Loading…</p>;
  if (empty && emptyText) return <p className="text-sm text-muted">{emptyText}</p>;
  return null;
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <SectionCard variant="stat" ariaLabel={label} className="mb-0 min-w-0">
      <p className="text-sm text-muted">{label}</p>
      <p className="break-words text-2xl font-bold">{value}</p>
      {hint ? <p className="text-xs text-muted">{hint}</p> : null}
    </SectionCard>
  );
}
