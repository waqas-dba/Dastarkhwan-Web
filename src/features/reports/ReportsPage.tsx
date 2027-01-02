import { useEffect, useMemo, useRef, useState } from "react";
import { PERM } from "@/lib/permissions";
import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router-dom";
import {
  Banknote, Bike, ChartColumn, CreditCard, Download, Lock, PersonStanding,
  ReceiptText, Search, ShoppingBag, Star, Store, Users, Utensils, Wallet,
} from "lucide-react";
import { Button, buttonClasses } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { SkeletonPage } from "@/components/ui/misc";
import { ErrorState, SectionCard, problemMessage } from "@/components/shared";
import { ApiProblem } from "@/lib/api/problem";
import { apiRequest } from "@/lib/api/client";
import { toPage } from "@/lib/utils";
import { pkr } from "@/lib/format";
import { useCurrentTenant, usePermissions } from "@/lib/auth/useSession";
import { useBranch } from "@/lib/branch/BranchContext";
import { resolveBranchIdParam, showBranchSelector } from "@/lib/branch/branchScope";
import { teamApi } from "@/features/team/api";
import { memberLabel } from "@/features/team/model";
import { downloadCsv, storeApi } from "@/features/store-admin/api";
import { ordersApi } from "@/features/orders/api";
import { usePlanEntitlements } from "@/features/store-admin/planEntitlements";
import {
  CardTitle, FullPager, HeroCard, KpiCard, ReportsCustomersHeader,
  ReportsCustomersLock, usePlanLocked,
} from "./chrome";
import {
  branchNameFor, countRows, paymentMethodLabel, periodLabel, pktCustomRange,
  pktDaysAgo, pktRange, pktToday, previousRange, vsLabel, zeroFillDaily,
  type BranchRow, type DailyRow, type PaymentMethodRow, type StaffRow,
  type SummaryDto, type TopProductRow,
} from "./model";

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

const PERIODS = [
  ["today", "Today"],
  ["week", "7 days"],
  ["month", "30 days"],
  ["custom", "Custom dates"],
] as const;

export default function ReportsPage() {
  const { can, canTenant } = usePermissions();
  const allowed = canSeeReports(can);
  const planLocked = usePlanLocked();
  // Cashier leg of the gate: billing.view without members.read. No
  // download button, no branch comparison, staff card = My work only
  // (the server narrows staff rows to the caller too).
  const cashierLike = allowed && !can(PERM.tenantsMembersRead);
  const branchCtx = useBranch();
  const [downloadErr, setDownloadErr] = useState<string | null>(null);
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
  const range = useMemo(
    () => (preset === "custom" ? pktCustomRange(customFrom, customTo) : pktRange(preset)),
    [preset, customFrom, customTo],
  );
  const from = range?.from ?? "";
  const to = range?.to ?? "";
  const rangeValid = range !== null;
  const prev = useMemo(() => (rangeValid ? previousRange(from, to) : null), [rangeValid, from, to]);

  const canSeeBranches = can(PERM.storeView);
  const branches = useQuery({
    queryKey: ["store", "branches"],
    queryFn: storeApi.listBranches,
    enabled: canSeeBranches && branchCtx.hasTenantWideAccess,
  });
  const branchOptions = branchCtx.isBranchOnly
    ? (branchCtx.branches ?? []).map((b) => ({ id: b.branchId, name: b.name }))
    : (branches.data?.items ?? []);
  const effectiveBranchId = branchCtx.isBranchOnly
    ? (branchCtx.branches ?? []).some((b) => b.branchId === branchId)
      ? branchId
      : branchOptions.length > 1
        ? ""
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

  // reports.advanced: detailed reports need the plan feature; the basic
  // summary + download never do. Pre-gate only on a positively-read
  // plan; otherwise the server's 403 shows the same plain lock card.
  const plan = usePlanEntitlements();
  const advancedKnownNotEntitled = plan.known && !plan.has("reports.advanced");
  const live = rangeValid && allowed && !planLocked;
  const summary = useQuery({
    queryKey: ["orders", "reports", "summary", from, to, branch ?? ""],
    queryFn: () => ordersApi.summary(from, to, branch) as Promise<unknown> as Promise<SummaryDto>,
    enabled: live,
  });
  const previous = useQuery({
    queryKey: ["orders", "reports", "summary-prev", prev?.from ?? "", prev?.to ?? "", branch ?? ""],
    queryFn: () =>
      ordersApi.summary(prev!.from, prev!.to, branch) as Promise<unknown> as Promise<SummaryDto>,
    enabled: live && prev !== null,
  });
  const daily = useQuery({
    queryKey: ["orders", "reports", "daily", from, to, branch ?? ""],
    queryFn: () => ordersApi.report("daily", from, to, branch) as Promise<DailyRow[]>,
    enabled: live && !advancedKnownNotEntitled,
  });
  const payMethods = useQuery({
    queryKey: ["orders", "reports", "payment-methods", from, to, branch ?? ""],
    queryFn: () => ordersApi.report("payment-methods", from, to, branch) as Promise<PaymentMethodRow[]>,
    enabled: live && !advancedKnownNotEntitled,
  });

  // Paged detailed cards (server-side search/sort/pagination).
  const [foodQ, setFoodQ] = useState("");
  const [foodSort, setFoodSort] = useState("sold");
  const [foodPage, setFoodPage] = useState(1);
  const [foodPer, setFoodPer] = useState(5);
  const [branchQ, setBranchQ] = useState("");
  const [branchPage, setBranchPage] = useState(1);
  const [staffPage, setStaffPage] = useState(1);
  useEffect(() => { setFoodPage(1); setBranchPage(1); setStaffPage(1); }, [from, to, branch]);
  const paged = <T,>(path: string) => apiRequest(path).then(toPage<T>);
  const qs = (extra: Record<string, string>) =>
    new URLSearchParams({ fromUtc: from, toUtc: to, ...(branch ? { branchId: branch } : {}), ...extra }).toString();
  const topProducts = useQuery({
    queryKey: ["orders", "reports", "top-products-page", from, to, branch ?? "", foodQ, foodSort, foodPage, foodPer],
    queryFn: () => paged<TopProductRow>(`/orders/reports/top-products-page?${qs({ search: foodQ, sort: foodSort, page: String(foodPage), pageSize: String(foodPer) })}`),
    enabled: live && !advancedKnownNotEntitled,
  });
  const branchReport = useQuery({
    queryKey: ["orders", "reports", "branches-page", from, to, branchQ, branchPage],
    queryFn: () =>
      paged<BranchRow>(`/orders/reports/branches-page?${new URLSearchParams({ fromUtc: from, toUtc: to, search: branchQ, page: String(branchPage), pageSize: "5" }).toString()}`),
    enabled: live && !branch && branchCount > 1 && !cashierLike && !advancedKnownNotEntitled,
  });
  const staff = useQuery({
    queryKey: ["orders", "reports", "staff-page", from, to, branch ?? "", staffPage],
    queryFn: () => paged<StaffRow>(`/orders/reports/staff-activity-page?${qs({ page: String(staffPage), pageSize: "5" })}`),
    enabled: live && !advancedKnownNotEntitled,
  });

  const detailedQueries = [daily, payMethods, topProducts, branchReport, staff];
  const advancedRefused = detailedQueries.some(
    (q) => q.error instanceof ApiProblem && q.error.code === "orders.reports_not_entitled",
  );
  const advancedNotEntitled = advancedKnownNotEntitled || advancedRefused;
  const advancedAttempt = params.get("advanced") === "1" || advancedRefused;
  const advancedVerdictKnown =
    plan.known || advancedRefused || detailedQueries.some((q) => q.isSuccess);
  const advancedFocusDone = useRef(false);
  const summaryLoading = summary.isLoading;
  useEffect(() => {
    if (params.get("advanced") !== "1") { advancedFocusDone.current = false; return; }
    if (advancedFocusDone.current || !advancedVerdictKnown || summaryLoading) return;
    const el = document.getElementById("advanced-reports");
    if (!el) return;
    advancedFocusDone.current = true;
    el.scrollIntoView?.({ block: "start" });
    el.focus({ preventScroll: true });
  }, [params, advancedVerdictKnown, summaryLoading]);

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

  if (!allowed || planLocked) {
    return (
      <div>
        <ReportsCustomersHeader active="reports" />
        <ReportsCustomersLock allowed={allowed} />
      </div>
    );
  }

  const s = summary.data;
  const vs = s && previous.data
    ? vsLabel(preset, Number(s.salesTotal ?? 0), Number(previous.data.salesTotal ?? 0))
    : null;
  const statusRows = countRows(s?.countByStatus, "status");
  const finished = statusRows.find((r) => r.label === "Finished")?.count ?? 0;
  const refusedCancelled = statusRows
    .filter((r) => r.label === "Refused" || r.label === "Cancelled")
    .reduce((a, r) => a + r.count, 0);
  const typeRows = countRows(s?.countByType, "type");
  const totalOrders = Number(s?.totalOrders ?? 0);
  const whatsApp = countRows(s?.countByChannel, "channel")
    .find((r) => r.label.startsWith("WhatsApp"))?.count ?? 0;
  const payRows = (payMethods.data ?? []).filter(
    (p) => Number(p.collectedAmount) !== 0 || Number(p.netAmount) !== 0,
  );
  const dailyRows = rangeValid ? zeroFillDaily(Array.isArray(daily.data) ? daily.data : [], from, to) : [];
  const bestDay = dailyRows.reduce<DailyRow | null>(
    (best, r) => (best === null || r.salesTotal > best.salesTotal ? r : best), null,
  );
  const breakout = s
    ? [
        { label: "Food & drink", amount: Number(s.subtotalTotal ?? 0) },
        { label: "Discounts given", amount: -Number(s.discountAmountTotal ?? 0) },
        { label: "Tax", amount: Number(s.taxAmountTotal ?? 0) },
        { label: "Delivery charges", amount: Number(s.deliveryChargeTotal ?? 0) },
        { label: "Service charges", amount: Number(s.serviceChargeAmountTotal ?? 0) },
      ]
    : [];
  const typeIcon = (label: string) =>
    label === "Delivery" ? Bike
    : label.startsWith("Dine-in") ? Utensils
    : label === "Walk-in" ? PersonStanding
    : ShoppingBag;

  return (
    <div>
      <ReportsCustomersHeader active="reports" />
      {downloadErr ? <div className="mb-3"><ErrorState message={downloadErr} /></div> : null}

      <div className="mb-3 flex flex-wrap items-center gap-2" role="group" aria-label="Report filters">
        <div className="inline-flex flex-wrap overflow-hidden rounded-control border border-line bg-surface" role="group" aria-label="Time period">
          {PERIODS.map(([value, label]) => (
            <button
              key={value} type="button" aria-pressed={preset === value}
              onClick={() => setParam("preset", value === "week" ? "" : value)}
              className={`min-h-touch border-e border-line px-3.5 font-semibold last:border-e-0 lg:min-h-[44px] ${
                preset === value ? "bg-brand text-on-brand" : "text-muted hover:bg-brand-soft"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        {preset === "custom" ? (
          <>
            <label className="inline-flex items-center gap-1.5 text-sm text-muted">
              From
              <Input type="date" aria-label="From date" value={customFrom} max={customTo}
                onChange={(e) => setParam("from", e.target.value)} className="w-auto" />
            </label>
            <label className="inline-flex items-center gap-1.5 text-sm text-muted">
              To
              <Input type="date" aria-label="To date" value={customTo} min={customFrom}
                onChange={(e) => setParam("to", e.target.value)} className="w-auto" />
            </label>
          </>
        ) : null}
        {showBranchSelector(branchOptions.length) && !cashierLike ? (
          <div className="w-full min-w-0 sm:w-52">
            <Select id="rbranch" aria-label="Show branch" value={effectiveBranchId}
              onChange={(e) => setParam("branchId", e.target.value)}>
              <option value="">
                {branchCtx.hasTenantWideAccess
                  ? `All ${branchOptions.length} branches`
                  : `My ${branchOptions.length} assigned branches`}
              </option>
              {branchOptions.map((b) => (
                <option key={b.id} value={b.id}>{b.name}</option>
              ))}
            </Select>
          </div>
        ) : (
          <span className="inline-flex min-h-touch items-center gap-1.5 rounded-control border border-line bg-surface px-2.5 text-sm font-semibold text-muted lg:min-h-[44px]">
            <Store className="h-4 w-4" aria-hidden />
            {branchOptions.length === 1
              ? `${branchOptions[0]!.name} branch only`
              : branchCtx.selectedBranch
                ? `${branchCtx.selectedBranch.name} branch only`
                : "All branches"}
          </span>
        )}
        {!cashierLike && rangeValid ? (
          <Button
            variant="outline" className="ms-auto"
            onClick={() => {
              setDownloadErr(null);
              const p = new URLSearchParams({ fromUtc: from, toUtc: to });
              if (branch) p.set("branchId", branch);
              void downloadCsv(`/orders/export.csv?${p.toString()}`, "dastarkhwan-orders.csv").catch(
                (e: unknown) =>
                  setDownloadErr(
                    e instanceof ApiProblem && e.code === "orders.export_limit_exceeded"
                      ? "Too many orders to download at once (over 10,000). Choose a smaller time period, then try again."
                      : problemMessage(e),
                  ),
              );
            }}
          >
            <Download className="h-5 w-5" aria-hidden /> Download orders
          </Button>
        ) : null}
      </div>

      {!rangeValid ? (
        <div className="mb-3">
          <ErrorState message="Please choose a valid date range — up to one year, with the first date before the second." />
        </div>
      ) : null}
      {canSeeBranches && branches.isError ? (
        <div className="mb-3">
          <ErrorState message="The branch list could not load, so branch names may be missing below." onRetry={() => void branches.refetch()} />
        </div>
      ) : null}
      {summary.isLoading ? <SkeletonPage /> : null}
      {summary.isError ? (
        <ErrorState message={problemMessage(summary.error)} onRetry={() => void summary.refetch()} />
      ) : null}

      {s ? (
        <>
          <div className="mb-3 grid gap-3 md:grid-cols-2 lg:grid-cols-[5fr_3fr_3fr]">
            <HeroCard
              icon={ChartColumn}
              title={`Sales — ${periodLabel(preset, customFrom, customTo)}`}
              value={pkr(Number(s.salesTotal ?? 0))}
              className="md:col-span-2 lg:col-span-1"
            >
              <p className="text-sm opacity-90">
                Finished orders only
                {vs ? (
                  <>
                    {" · "}
                    <span className={`font-bold ${vs.startsWith("+") ? "text-emerald-200" : "text-red-200"}`}>
                      {vs}
                    </span>
                  </>
                ) : null}
              </p>
            </HeroCard>
            <KpiCard icon={ReceiptText} title="Orders" value={totalOrders.toLocaleString("en-PK")}>
              <p className="text-[13px] text-muted">
                Finished {finished} · refused/cancelled {refusedCancelled}
              </p>
            </KpiCard>
            <KpiCard icon={Wallet} title="Still to collect" value={pkr(Number(s.outstandingAmount ?? 0))} amber>
              <p className="text-[13px] text-muted">
                Collected {pkr(Number(s.collectedAmount ?? 0))}
                {Number(s.refundedAmount ?? 0) !== 0
                  ? ` · refunded ${pkr(Number(s.refundedAmount))}` : ""}
                {Number(s.heldOnCancelledAmount ?? 0) !== 0
                  ? ` · ${pkr(Number(s.heldOnCancelledAmount))} held on cancelled orders` : ""}
              </p>
              <Link
                to={`/app/orders?${new URLSearchParams({
                  paymentStatus: "0",
                  ...(branch ? { branchId: branch } : {}),
                  ...(from ? { from } : {}),
                  ...(to ? { to } : {}),
                }).toString()}`}
                className={buttonClasses({ variant: "outline", size: "sm", className: "mt-2" })}
              >
                <ReceiptText className="h-4 w-4" aria-hidden /> See who owes
              </Link>
            </KpiCard>
          </div>

          <div className="mb-3 grid gap-3 lg:grid-cols-2">
            <SectionCard ariaLabel="Where the sales money came from" className="mb-0">
              <CardTitle icon={Banknote}>Where the sales money came from</CardTitle>
              <p className="mb-2 text-[13px] text-muted">Adds up to the sales figure above.</p>
              {breakout.map((b) => (
                <div key={b.label} className="flex items-center gap-2 border-b border-line/60 py-2 last:border-b-0">
                  <span className="min-w-0 flex-1">{b.label}</span>
                  <bdi className={`font-semibold ${b.amount < 0 ? "text-danger" : ""}`}>
                    {b.amount < 0 ? "− " : ""}{pkr(Math.abs(b.amount))}
                  </bdi>
                </div>
              ))}
            </SectionCard>
            <SectionCard ariaLabel="How customers ordered" className="mb-0">
              <CardTitle icon={ShoppingBag}>How customers ordered</CardTitle>
              <p className="mb-2 text-[13px] text-muted">Share of orders in this period.</p>
              {typeRows.length === 0 ? (
                <p className="text-sm text-muted">No orders in this period.</p>
              ) : typeRows.map((r) => {
                const Icon = typeIcon(r.label);
                const share = totalOrders > 0 ? Math.round((r.count / totalOrders) * 100) : 0;
                return (
                  <div key={r.label} className="flex items-center gap-2.5 border-b border-line/60 py-2 last:border-b-0">
                    <Icon className="h-[18px] w-[18px] shrink-0 text-muted" aria-hidden />
                    <span className="min-w-0 flex-1">{r.label}</span>
                    <span className="h-2 w-[90px] shrink-0 overflow-hidden rounded bg-line/50" aria-hidden>
                      <span className="block h-full rounded bg-brand" style={{ width: `${share}%` }} />
                    </span>
                    <b className="whitespace-nowrap">{share}%</b>
                  </div>
                );
              })}
              {whatsApp > 0 || payRows.length > 0 ? (
                <p className="mt-2.5 text-[13px] text-muted">
                  {whatsApp > 0 ? `WhatsApp (staff entered) ${whatsApp} orders` : ""}
                  {whatsApp > 0 && payRows.length > 0 ? " · " : ""}
                  {payRows.map((p) =>
                    `${paymentMethodLabel(p.method)} collected ${pkr(Number(p.netAmount ?? 0))}`,
                  ).join(" · ")}
                </p>
              ) : null}
            </SectionCard>
          </div>
        </>
      ) : null}

      {advancedNotEntitled ? (
        advancedAttempt ? (
          <SectionCard ariaLabel="Detailed reports" className="mb-0">
            <span className="mb-2.5 grid h-[52px] w-[52px] place-items-center rounded-card bg-warning-soft text-warning" aria-hidden>
              <Lock className="h-[26px] w-[26px]" />
            </span>
            <h2 id="advanced-reports" tabIndex={-1} className="mb-1 scroll-mt-28 text-base font-semibold sm:scroll-mt-4">
              Detailed reports are in the Premium plan
            </h2>
            <p className="mb-3 text-sm text-muted">
              Sales each day, best-selling food, branch comparison and staff work
              need Premium. Your summary above stays in your plan.
            </p>
            {canTenant(PERM.subscriptionView) ? (
              <Link to="/app/subscription" className={buttonClasses()}>
                <CreditCard className="h-5 w-5" aria-hidden /> See plans
              </Link>
            ) : (
              <p className="text-sm text-muted">Ask the owner about Premium.</p>
            )}
          </SectionCard>
        ) : (
          <div className="text-end">
            <Button variant="ghost" size="sm" onClick={() => setParam("advanced", "1")}>
              <ChartColumn className="h-4 w-4" aria-hidden /> Detailed reports
            </Button>
          </div>
        )
      ) : (
        <>
          <h2 id="advanced-reports" tabIndex={-1} className="sr-only">Detailed reports</h2>
          <SectionCard ariaLabel="Sales each day" className="mb-3">
            <CardTitle icon={ChartColumn}>Sales each day</CardTitle>
            <p className="mb-1 text-[13px] text-muted">
              {bestDay && bestDay.salesTotal > 0
                ? `Best day ${weekday(bestDay.date)}. Tap a day to see that day's orders.`
                : "Tap a day to see that day's orders."}
            </p>
            <SectionState query={daily} empty={dailyRows.every((r) => r.salesTotal === 0)} emptyText="No sales in this period." />
            {!daily.isError && dailyRows.some((r) => r.salesTotal > 0) ? (
              <div className="flex items-end gap-1 pt-2" role="group" aria-label="Sales by day">
                {dailyRows.map((r, i) => {
                  const max = Math.max(...dailyRows.map((d) => d.salesTotal), 1);
                  const labelEvery = dailyRows.length <= 8 ? 1 : dailyRows.length <= 16 ? 2 : 5;
                  return (
                    <button
                      key={r.date} type="button"
                      aria-label={`${r.date}: sales ${pkr(r.salesTotal)}, ${r.totalOrders} orders. Show this day.`}
                      onClick={() => {
                        const next = new URLSearchParams(params);
                        next.set("preset", "custom");
                        next.set("from", r.date);
                        next.set("to", r.date);
                        setParams(next, { replace: true });
                      }}
                      className="flex min-h-touch min-w-0 flex-1 flex-col items-center justify-end gap-1 rounded-control px-0.5 hover:bg-brand-soft"
                    >
                      <span className="max-w-full truncate text-[11px] text-muted">
                        {i % labelEvery === 0 ? compactMoney(r.salesTotal) : ""}
                      </span>
                      <span
                        aria-hidden
                        className={`block w-full max-w-[34px] rounded-t ${bestDay?.date === r.date ? "bg-accent" : "bg-brand"}`}
                        style={{ height: `${Math.max(3, Math.round((r.salesTotal / max) * 86))}px` }}
                      />
                      <span className="text-[11px] text-muted">
                        {i % labelEvery === 0 ? weekdayShort(r.date) : ""}
                      </span>
                    </button>
                  );
                })}
              </div>
            ) : null}
          </SectionCard>

          <div className={`mb-3 grid gap-3 ${cashierLike ? "" : "lg:grid-cols-[7fr_5fr]"}`}>
            <SectionCard ariaLabel="Best-selling food" className="mb-0 min-w-0">
              <CardTitle icon={Star}>Best-selling food</CardTitle>
              <p className="mb-2 text-[13px] text-muted">
                {periodLabel(preset, customFrom, customTo)} · what to keep in stock and what is slow.
              </p>
              <div className="mb-2 flex flex-wrap gap-2">
                <div className="relative min-w-[180px] flex-1">
                  <Search className="absolute start-2.5 top-1/2 h-[17px] w-[17px] -translate-y-1/2 text-muted" aria-hidden />
                  <Input type="search" aria-label="Search food" placeholder="Search food…"
                    value={foodQ} onChange={(e) => { setFoodQ(e.target.value); setFoodPage(1); }}
                    className="ps-9" />
                </div>
                <div className="w-44">
                  <Select aria-label="Sort food" value={foodSort}
                    onChange={(e) => { setFoodSort(e.target.value); setFoodPage(1); }}>
                    <option value="sold">Most sold</option>
                    <option value="money">Highest money</option>
                  </Select>
                </div>
              </div>
              <SectionState query={topProducts} empty={(topProducts.data?.totalCount ?? 0) === 0}
                emptyText={foodQ ? `No food matches “${foodQ}”.` : "No sales in this period."} />
              {foodQ && (topProducts.data?.totalCount ?? 0) === 0 && !topProducts.isLoading ? (
                <Button variant="outline" size="sm" onClick={() => setFoodQ("")}>Clear search</Button>
              ) : null}
              {(topProducts.data?.items.length ?? 0) > 0 ? (
                <table className="w-full border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-line text-start text-[12.5px] text-muted">
                      <th scope="col" className="px-2 py-1.5 text-start">Food</th>
                      <th scope="col" className="px-2 py-1.5 text-end">Sold</th>
                      <th scope="col" className="hidden px-2 py-1.5 text-end sm:table-cell">Orders</th>
                      <th scope="col" className="px-2 py-1.5 text-end">Money</th>
                    </tr>
                  </thead>
                  <tbody>
                    {topProducts.data!.items.map((f, i) => (
                      <tr key={`${f.menuItemId}-${f.variantName ?? ""}-${i}`} className="border-b border-line/60 last:border-b-0">
                        <td className="break-words px-2 py-2 font-semibold">
                          {f.productName}{f.variantName ? ` (${f.variantName})` : ""}
                        </td>
                        <td className="px-2 py-2 text-end">{f.quantitySold}</td>
                        <td className="hidden px-2 py-2 text-end sm:table-cell">{f.orderCount}</td>
                        <td className="whitespace-nowrap px-2 py-2 text-end">{pkr(Number(f.revenue ?? 0))}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : null}
              {topProducts.data ? (
                <FullPager page={foodPage} pageSize={foodPer} totalCount={topProducts.data.totalCount}
                  noun="foods" onPage={setFoodPage}
                  onPageSize={(n) => { setFoodPer(n); setFoodPage(1); }}
                  pageSizeOptions={[5, 10, 20]} />
              ) : null}
            </SectionCard>

            {!cashierLike && !branch && branchCount > 1 ? (
              <SectionCard ariaLabel="By branch" className="mb-0 min-w-0">
                <CardTitle icon={Store}>By branch</CardTitle>
                <p className="mb-2 text-[13px] text-muted">
                  {branchCtx.hasTenantWideAccess ? "All branches" : "Your assigned branches"} · search works with hundreds of branches.
                </p>
                <div className="relative mb-2">
                  <Search className="absolute start-2.5 top-1/2 h-[17px] w-[17px] -translate-y-1/2 text-muted" aria-hidden />
                  <Input type="search" aria-label="Search branch" placeholder="Search branch…"
                    value={branchQ} onChange={(e) => { setBranchQ(e.target.value); setBranchPage(1); }}
                    className="ps-9" />
                </div>
                <SectionState query={branchReport} empty={(branchReport.data?.totalCount ?? 0) === 0}
                  emptyText="No branch matches." />
                {(branchReport.data?.items.length ?? 0) > 0 ? (
                  <table className="w-full border-collapse text-sm">
                    <thead>
                      <tr className="border-b border-line text-[12.5px] text-muted">
                        <th scope="col" className="px-2 py-1.5 text-start">Branch</th>
                        <th scope="col" className="px-2 py-1.5 text-end">Orders</th>
                        <th scope="col" className="px-2 py-1.5 text-end">Sales</th>
                      </tr>
                    </thead>
                    <tbody>
                      {branchReport.data!.items.map((b) => (
                        <tr key={b.branchId} className="border-b border-line/60 last:border-b-0">
                          <td className="break-words px-2 py-2 font-semibold">
                            {branchNameFor(b.branchId, branches.data?.items, b.branchName)}
                          </td>
                          <td className="px-2 py-2 text-end">{b.totalOrders}</td>
                          <td className="whitespace-nowrap px-2 py-2 text-end">{pkr(Number(b.salesTotal ?? 0))}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : null}
                {branchReport.data ? (
                  <FullPager page={branchPage} pageSize={5} totalCount={branchReport.data.totalCount}
                    noun="branches" onPage={setBranchPage} />
                ) : null}
              </SectionCard>
            ) : null}
          </div>

          <SectionCard ariaLabel={cashierLike ? "My work" : "Staff work"} className="mb-0">
            <CardTitle icon={Users}>{cashierLike ? "My work" : "Staff work"}</CardTitle>
            <p className="mb-2 text-[13px] text-muted">
              {cashierLike
                ? "Only your own work is shown."
                : "Orders entered and finished, and money collected, in this period."}
            </p>
            <SectionState query={staff} empty={(staff.data?.totalCount ?? 0) === 0}
              emptyText="No activity in this period." />
            {(staff.data?.items.length ?? 0) > 0 ? (
              <table className="w-full border-collapse text-sm">
                <thead>
                  <tr className="border-b border-line text-[12.5px] text-muted">
                    <th scope="col" className="px-2 py-1.5 text-start">Person</th>
                    <th scope="col" className="px-2 py-1.5 text-end">Entered</th>
                    <th scope="col" className="px-2 py-1.5 text-end">Finished</th>
                    <th scope="col" className="px-2 py-1.5 text-end">Collected</th>
                  </tr>
                </thead>
                <tbody>
                  {staff.data!.items.map((p) => (
                    <tr key={p.userId} className="border-b border-line/60 last:border-b-0">
                      <td className="break-words px-2 py-2 font-semibold">
                        {p.displayName?.trim() || memberName(p.userId)}
                      </td>
                      <td className="px-2 py-2 text-end">{p.ordersCreated}</td>
                      <td className="px-2 py-2 text-end">{p.ordersCompleted}</td>
                      <td className="whitespace-nowrap px-2 py-2 text-end">{pkr(Number(p.paymentsCollectedAmount ?? 0))}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : null}
            {staff.data && !cashierLike ? (
              <FullPager page={staffPage} pageSize={5} totalCount={staff.data.totalCount}
                noun="people" onPage={setStaffPage} />
            ) : null}
          </SectionCard>
        </>
      )}
    </div>
  );
}

function weekday(date: string): string {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "long", timeZone: "UTC" });
}
function weekdayShort(date: string): string {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", timeZone: "UTC" });
}
function compactMoney(n: number): string {
  return Math.round(n).toLocaleString("en-PK");
}

/** A failed section says so (with retry) instead of looking like zero;
 *  loading and true-empty are distinct states too. */
function SectionState({
  query, empty, emptyText,
}: {
  query: UseQueryResult<unknown, Error>;
  empty: boolean;
  emptyText: string;
}) {
  if (query.isError) {
    if (query.error instanceof ApiProblem && query.error.code === "orders.reports_not_entitled")
      return null;
    return (
      <div className="mb-2">
        <ErrorState message={problemMessage(query.error)} onRetry={() => void query.refetch()} />
      </div>
    );
  }
  if (query.isLoading) return <p className="text-sm text-muted">Loading…</p>;
  if (empty && emptyText) return <p className="text-sm text-muted">{emptyText}</p>;
  return null;
}
