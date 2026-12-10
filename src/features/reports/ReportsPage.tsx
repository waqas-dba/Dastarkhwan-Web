import { lazy, Suspense, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { SkeletonPage } from "@/components/ui/misc";
import { Field, PageHeader, ErrorState, problemMessage } from "@/components/shared";
import { formatDate, pkr } from "@/lib/format";
import { usePermissions } from "@/lib/auth/useSession";
import { downloadCsv, storeApi } from "@/features/store-admin/api";
import { ordersApi } from "@/features/orders/api";

const Charts = lazy(() => import("./ReportCharts"));

function rangeFor(preset: string): { from: string; to: string } {
  const now = new Date();
  const to = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1)).toISOString();
  const days = preset === "today" ? 1 : preset === "week" ? 7 : 30;
  const from = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - (days - 1))).toISOString();
  return { from, to };
}

interface DailyRow {
  date: string;
  totalOrders: number;
  completedOrders: number;
  salesTotal: number;
  collectedAmount: number;
  outstandingAmount: number;
}

export default function ReportsPage() {
  const { can } = usePermissions();
  const [downloadErr, setDownloadErr] = useState<string | null>(null);
  const [preset, setPreset] = useState("week");
  const [branchId, setBranchId] = useState("");
  const { from, to } = useMemo(() => rangeFor(preset), [preset]);
  const branches = useQuery({ queryKey: ["store", "branches"], queryFn: storeApi.listBranches });
  const branch = branchId || undefined;
  const summary = useQuery({
    queryKey: ["orders", "reports", "summary", from, to, branch ?? ""],
    queryFn: () => ordersApi.summary(from, to, branch),
  });
  const daily = useQuery({
    queryKey: ["orders", "reports", "daily", from, to, branch ?? ""],
    queryFn: () => ordersApi.report("daily", from, to, branch) as Promise<DailyRow[]>,
  });
  const branchReport = useQuery({
    queryKey: ["orders", "reports", "branches", from, to],
    queryFn: () => ordersApi.report("branches", from, to) as Promise<Record<string, unknown>[]>,
    enabled: !branch,
  });
  const payMethods = useQuery({
    queryKey: ["orders", "reports", "payment-methods", from, to, branch ?? ""],
    queryFn: () => ordersApi.report("payment-methods", from, to, branch) as Promise<Record<string, unknown>[]>,
  });
  const topProducts = useQuery({
    queryKey: ["orders", "reports", "top-products", from, to, branch ?? ""],
    queryFn: () => ordersApi.report("top-products", from, to, branch) as Promise<Record<string, unknown>[]>,
  });
  const staff = useQuery({
    queryKey: ["orders", "reports", "staff-activity", from, to, branch ?? ""],
    queryFn: () => ordersApi.report("staff-activity", from, to, branch) as Promise<Record<string, unknown>[]>,
  });

  const s = (summary.data ?? {}) as Record<string, unknown>;
  const dailyRows = useMemo(() => {
    // The API returns sparse days; zero-fill so the chart reads honestly.
    const rows = Array.isArray(daily.data) ? daily.data : [];
    const byDate = new Map(rows.map((r) => [String(r.date).slice(0, 10), r]));
    const out: DailyRow[] = [];
    const start = new Date(from);
    const end = new Date(to);
    for (let d = new Date(start); d < end; d.setUTCDate(d.getUTCDate() + 1)) {
      const key = d.toISOString().slice(0, 10);
      out.push(
        byDate.get(key) ?? { date: key, totalOrders: 0, completedOrders: 0, salesTotal: 0, collectedAmount: 0, outstandingAmount: 0 },
      );
    }
    return out;
  }, [daily.data, from, to]);

  return (
    <div>
      <PageHeader
        title="Reports"
        subtitle="How your shop is doing. All numbers come from your real orders."
        action={
          can("orders.view") ? (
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
            </Select>
          </Field>
        </div>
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
      </div>
      {summary.isLoading ? <SkeletonPage /> : null}
      {summary.isError ? <ErrorState message={problemMessage(summary.error)} onRetry={() => void summary.refetch()} /> : null}
      {summary.data ? (
        <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Stat label="Orders" value={String(s.totalOrders ?? 0)} />
          <Stat label="Sales" value={pkr(Number(s.salesTotal ?? 0))} />
          <Stat label="Money collected" value={pkr(Number(s.collectedAmount ?? s.collected ?? 0))} />
          <Stat label="Still to collect" value={pkr(Number(s.outstandingAmount ?? s.outstanding ?? 0))} />
        </div>
      ) : null}

      <section className="mb-6 rounded-xl border border-line bg-surface p-5" aria-label="Daily sales">
        <h2 className="mb-3 text-lg font-semibold">Sales each day</h2>
        <Suspense fallback={<p className="text-muted">Loading chart…</p>}>
          <Charts daily={dailyRows} />
        </Suspense>
        <div className="mt-3 max-h-56 overflow-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-start text-muted">
                <th className="p-1.5 text-start">Day</th>
                <th className="p-1.5 text-start">Orders</th>
                <th className="p-1.5 text-start">Finished</th>
                <th className="p-1.5 text-start">Sales</th>
                <th className="p-1.5 text-start">Collected</th>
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
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <div className="grid gap-4 lg:grid-cols-2">
        <section className="rounded-xl border border-line bg-surface p-5" aria-label="Best selling items">
          <h2 className="mb-3 text-lg font-semibold">Best-selling food</h2>
          <ol className="space-y-1.5">
            {(topProducts.data ?? []).map((p, i) => (
              <li key={i} className="flex justify-between gap-2">
                <span>
                  {i + 1}. {String(p.productName ?? "")}
                  {p.variantName ? ` (${String(p.variantName)})` : ""}{" "}
                  <span className="text-sm text-muted">× {String(p.quantitySold ?? 0)}</span>
                </span>
                <bdi className="font-semibold">{pkr(Number(p.revenue ?? 0))}</bdi>
              </li>
            ))}
          </ol>
          {(topProducts.data ?? []).length === 0 ? <p className="text-sm text-muted">No sales in this period.</p> : null}
        </section>
        <section className="rounded-xl border border-line bg-surface p-5" aria-label="How customers paid">
          <h2 className="mb-3 text-lg font-semibold">How customers paid</h2>
          <ul className="space-y-1.5">
            {(payMethods.data ?? []).map((p, i) => (
              <li key={i} className="flex justify-between gap-2">
                <span>{String(p.method ?? p.paymentMethod ?? "—")}</span>
                <bdi className="font-semibold">{pkr(Number(p.collectedAmount ?? p.total ?? p.amount ?? 0))}</bdi>
              </li>
            ))}
          </ul>
          {(payMethods.data ?? []).length === 0 ? <p className="text-sm text-muted">No payments in this period.</p> : null}
        </section>
        {!branch ? (
          <section className="rounded-xl border border-line bg-surface p-5" aria-label="Branches compared">
            <h2 className="mb-3 text-lg font-semibold">Branches compared</h2>
            <ul className="space-y-1.5">
              {(branchReport.data ?? []).map((b, i) => (
                <li key={i} className="flex justify-between gap-2">
                  <span>{String(b.branchName ?? b.name ?? "Branch")}</span>
                  <span>
                    {String(b.totalOrders ?? 0)} orders · <bdi className="font-semibold">{pkr(Number(b.salesTotal ?? 0))}</bdi>
                  </span>
                </li>
              ))}
            </ul>
            {(branchReport.data ?? []).length === 0 ? <p className="text-sm text-muted">No sales in this period.</p> : null}
          </section>
        ) : null}
        <section className="rounded-xl border border-line bg-surface p-5" aria-label="Team activity">
          <h2 className="mb-3 text-lg font-semibold">Team activity</h2>
          <ul className="space-y-1.5 text-sm">
            {(staff.data ?? []).map((p, i) => (
              <li key={i}>
                Team member <bdi>{String(p.userId ?? "").slice(0, 8)}…</bdi>: {String(p.ordersCreated ?? 0)} orders made,{" "}
                {String(p.ordersCompleted ?? 0)} finished, {pkr(Number(p.paymentsCollectedAmount ?? 0))} collected
              </li>
            ))}
          </ul>
          {(staff.data ?? []).length === 0 ? <p className="text-sm text-muted">No activity in this period.</p> : null}
        </section>
      </div>
      <span className="sr-only">
        <Input type="hidden" aria-hidden tabIndex={-1} />
      </span>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-line bg-surface p-4">
      <p className="text-sm text-muted">{label}</p>
      <p className="text-2xl font-bold">{value}</p>
    </div>
  );
}
