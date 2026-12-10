import { lazy, Suspense, useMemo, useState } from "react";
import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { SkeletonPage } from "@/components/ui/misc";
import { Field, PageHeader, ErrorState, problemMessage } from "@/components/shared";
import { formatDate, pkr } from "@/lib/format";
import { usePermissions } from "@/lib/auth/useSession";
import { downloadCsv, storeApi } from "@/features/store-admin/api";
import { ordersApi } from "@/features/orders/api";
import {
  branchNameFor,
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

export default function ReportsPage() {
  const { can } = usePermissions();
  const [downloadErr, setDownloadErr] = useState<string | null>(null);
  const [preset, setPreset] = useState("week");
  const [customFrom, setCustomFrom] = useState(() => pktDaysAgo(6));
  const [customTo, setCustomTo] = useState(() => pktToday());
  const [branchId, setBranchId] = useState("");
  // R-3: ranges are Pakistan shop days converted to UTC instants.
  const range = useMemo(
    () => (preset === "custom" ? pktCustomRange(customFrom, customTo) : pktRange(preset)),
    [preset, customFrom, customTo],
  );
  const from = range?.from ?? "";
  const to = range?.to ?? "";
  const rangeValid = range !== null;
  // R-5: the branch list needs store.view — a cashier (billing.view) must not
  // fire a query that 403s and silently leave an empty picker.
  const canSeeBranches = can("store.view");
  const branches = useQuery({
    queryKey: ["store", "branches"],
    queryFn: storeApi.listBranches,
    enabled: canSeeBranches,
  });
  const branch = canSeeBranches && branchId ? branchId : undefined;
  const summary = useQuery({
    queryKey: ["orders", "reports", "summary", from, to, branch ?? ""],
    queryFn: () => ordersApi.summary(from, to, branch) as Promise<unknown> as Promise<SummaryDto>,
    enabled: rangeValid,
  });
  const daily = useQuery({
    queryKey: ["orders", "reports", "daily", from, to, branch ?? ""],
    queryFn: () => ordersApi.report("daily", from, to, branch) as Promise<DailyRow[]>,
    enabled: rangeValid,
  });
  const branchReport = useQuery({
    queryKey: ["orders", "reports", "branches", from, to],
    queryFn: () => ordersApi.report("branches", from, to) as Promise<BranchRow[]>,
    enabled: rangeValid && !branch,
  });
  const payMethods = useQuery({
    queryKey: ["orders", "reports", "payment-methods", from, to, branch ?? ""],
    queryFn: () => ordersApi.report("payment-methods", from, to, branch) as Promise<PaymentMethodRow[]>,
    enabled: rangeValid,
  });
  const topProducts = useQuery({
    queryKey: ["orders", "reports", "top-products", from, to, branch ?? ""],
    queryFn: () => ordersApi.report("top-products", from, to, branch) as Promise<TopProductRow[]>,
    enabled: rangeValid,
  });
  const staff = useQuery({
    queryKey: ["orders", "reports", "staff-activity", from, to, branch ?? ""],
    queryFn: () => ordersApi.report("staff-activity", from, to, branch) as Promise<StaffRow[]>,
    enabled: rangeValid,
  });

  const s = summary.data;
  const dailyRows = useMemo(
    () => (rangeValid ? zeroFillDaily(Array.isArray(daily.data) ? daily.data : [], from, to) : []),
    [daily.data, from, to, rangeValid],
  );
  const payRows = payMethods.data ?? [];
  const payEmpty = payRows.every((p) => Number(p.collectedAmount) === 0 && Number(p.netAmount) === 0);
  const breakout: { label: string; amount: number }[] = s
    ? [
        { label: "Food & drink", amount: Number(s.subtotalTotal ?? 0) },
        { label: "Discounts given", amount: -Number(s.discountAmountTotal ?? 0) },
        { label: "Tax", amount: Number(s.taxAmountTotal ?? 0) },
        { label: "Delivery charges", amount: Number(s.deliveryChargeTotal ?? 0) },
        { label: "Service charges", amount: Number(s.serviceChargeAmountTotal ?? 0) },
      ].filter((b) => b.amount !== 0)
    : [];

  return (
    <div>
      <PageHeader
        title="Reports"
        subtitle="How your shop is doing. All numbers come from your real orders, counted in Pakistan time."
        action={
          can("orders.view") && rangeValid ? (
            <Button
              variant="outline"
              onClick={() => {
                setDownloadErr(null);
                const params = new URLSearchParams({ fromUtc: from, toUtc: to });
                if (branch) params.set("branchId", branch);
                void downloadCsv(`/orders/export.csv?${params.toString()}`, "dastarkhwan-orders.csv").catch(
                  (e: unknown) => setDownloadErr(problemMessage(e)),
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
      <div className="mb-4 flex flex-wrap gap-3">
        <div className="w-44">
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
            <div className="w-44">
              <Field label="From" htmlFor="customFrom">
                <Input id="customFrom" type="date" value={customFrom} max={customTo} onChange={(e) => setCustomFrom(e.target.value)} />
              </Field>
            </div>
            <div className="w-44">
              <Field label="To" htmlFor="customTo">
                <Input id="customTo" type="date" value={customTo} min={customFrom} onChange={(e) => setCustomTo(e.target.value)} />
              </Field>
            </div>
          </>
        ) : null}
        {canSeeBranches ? (
          <div className="w-52">
            <Field label="Branch" htmlFor="rbranch">
              <Select id="rbranch" value={branchId} onChange={(e) => setBranchId(e.target.value)}>
                <option value="">All branches</option>
                {(branches.data?.items ?? []).map((b) => (
                  <option key={b.id} value={b.id}>{b.name}</option>
                ))}
              </Select>
            </Field>
          </div>
        ) : (
          <p className="self-end pb-2 text-sm text-muted">Showing all branches together.</p>
        )}
      </div>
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
          <div className="mb-3 grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat label="Orders" value={String(s.totalOrders ?? 0)} />
            <Stat label="Sales" value={pkr(Number(s.salesTotal ?? 0))} hint="Finished orders only" />
            <Stat label="Money collected" value={pkr(Number(s.collectedAmount ?? 0))} />
            <Stat
              label="Still to collect"
              value={pkr(Number(s.outstandingAmount ?? 0))}
              hint="Includes orders not finished yet"
            />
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

      <section className="mb-6 rounded-xl border border-line bg-surface p-5" aria-label="Daily sales">
        <h2 className="mb-1 text-lg font-semibold">Sales each day</h2>
        {/* R-3: the backend buckets this series by UTC day; say so instead of
            presenting UTC days as shop days. Totals above use Pakistan time. */}
        <p className="mb-3 text-sm text-muted">
          Days in this table are counted in UTC (Pakistan is 5 hours ahead), so an order after
          midnight may appear on the previous day here. The totals above use Pakistan time.
        </p>
        <SectionState query={daily} empty={false} emptyText="" />
        {!daily.isError ? (
          <>
            <Suspense fallback={<p className="text-muted">Loading chart…</p>}>
              <Charts daily={dailyRows} />
            </Suspense>
            <div className="mt-3 max-h-56 overflow-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-start text-muted">
                    <th className="p-1.5 text-start">Day (UTC)</th>
                    <th className="p-1.5 text-start">Orders</th>
                    <th className="p-1.5 text-start">Finished</th>
                    <th className="p-1.5 text-start">Sales</th>
                    <th className="p-1.5 text-start">Collected</th>
                    <th className="p-1.5 text-start">Still to collect</th>
                  </tr>
                </thead>
                <tbody>
                  {[...dailyRows].reverse().map((r) => (
                    <tr key={r.date} className="border-t border-line">
                      <td className="p-1.5">{formatDate(r.date)}</td>
                      <td className="p-1.5">{r.totalOrders}</td>
                      <td className="p-1.5">{r.completedOrders}</td>
                      <td className="p-1.5">{pkr(r.salesTotal)}</td>
                      <td className="p-1.5">{pkr(r.collectedAmount)}</td>
                      <td className="p-1.5">{pkr(r.outstandingAmount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        ) : null}
      </section>

      <div className="grid gap-4 lg:grid-cols-2">
        <section className="rounded-xl border border-line bg-surface p-5" aria-label="Best selling items">
          <h2 className="mb-3 text-lg font-semibold">Best-selling food</h2>
          <SectionState
            query={topProducts}
            empty={(topProducts.data ?? []).length === 0}
            emptyText="No sales in this period."
          />
          <ol className="space-y-1.5">
            {(topProducts.data ?? []).map((p, i) => (
              <li key={p.menuItemId ?? i} className="flex justify-between gap-2">
                <span>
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
        </section>
        <section className="rounded-xl border border-line bg-surface p-5" aria-label="How customers paid">
          <h2 className="mb-3 text-lg font-semibold">How customers paid</h2>
          <p className="mb-3 text-sm text-muted">For counting the cash drawer at day end.</p>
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
                  </span>
                </li>
              ))}
            </ul>
          ) : null}
        </section>
        {!branch ? (
          <section className="rounded-xl border border-line bg-surface p-5" aria-label="Branches compared">
            <h2 className="mb-3 text-lg font-semibold">Branches compared</h2>
            <SectionState
              query={branchReport}
              empty={(branchReport.data ?? []).length === 0}
              emptyText="No sales in this period."
            />
            <ul className="space-y-1.5">
              {(branchReport.data ?? []).map((b) => (
                <li key={b.branchId} className="flex flex-wrap justify-between gap-2">
                  <span>{branchNameFor(b.branchId, branches.data?.items)}</span>
                  <span>
                    {b.totalOrders} orders · <bdi className="font-semibold">{pkr(Number(b.salesTotal ?? 0))}</bdi>
                    {" · "}collected {pkr(Number(b.collectedAmount ?? 0))}
                    {Number(b.outstandingAmount ?? 0) !== 0
                      ? ` · ${pkr(Number(b.outstandingAmount))} still to collect`
                      : ""}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
        <section className="rounded-xl border border-line bg-surface p-5" aria-label="Team activity">
          <h2 className="mb-3 text-lg font-semibold">Team activity</h2>
          <SectionState
            query={staff}
            empty={(staff.data ?? []).length === 0}
            emptyText="No activity in this period."
          />
          <ul className="space-y-1.5 text-sm">
            {(staff.data ?? []).map((p) => (
              <li key={p.userId}>
                Team member <bdi>{String(p.userId ?? "").slice(0, 8)}…</bdi>: {p.ordersCreated} orders made,{" "}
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
        </section>
      </div>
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
    <div className="rounded-xl border border-line bg-surface p-4">
      <p className="text-sm text-muted">{label}</p>
      <p className="text-2xl font-bold">{value}</p>
      {hint ? <p className="text-xs text-muted">{hint}</p> : null}
    </div>
  );
}
