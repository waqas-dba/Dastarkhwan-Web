import { visibleRefetchInterval } from "@/lib/polling";
import { PERM } from "@/lib/permissions";
import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Download, Plus, Search, SlidersHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { Badge, SkeletonPage } from "@/components/ui/misc";
import { PageHeader, ErrorState, EmptyState, problemMessage } from "@/components/shared";
import { FulfillmentBadge, OrderStatusBadge, PaymentStatusBadge } from "@/components/shared/StatusBadge";
import { env } from "@/lib/env";
import { networkFailureProblem } from "@/lib/api/problem";
import { getTenantSession } from "@/lib/auth/session";
import { formatDateTime, pkr } from "@/lib/format";
import { cn, enumName } from "@/lib/utils";
import { ORDER_CHANNEL, ORDER_STATUS, ORDER_TYPE } from "@/lib/enums";
import { usePermissions } from "@/lib/auth/useSession";
import { useBranch } from "@/lib/branch/BranchContext";
import { getSelectedBranchId } from "@/lib/branch/branchState";
import { storeApi } from "@/features/store-admin/api";
import { ordersApi, type OrderFilters } from "./api";
import { usePlanGate } from "@/features/subscription/gate";
import { dateRangeWindow } from "./model";

const TABS = [
  { label: "All", status: "" },
  { label: "New", status: "0" },
  { label: "Accepted", status: "1" },
  { label: "Preparing", status: "2" },
  { label: "Ready", status: "3" },
  { label: "Completed", status: "4" },
  { label: "Refused", status: "5" },
  { label: "Cancelled", status: "6" },
] as const;

/** URL parameters behind the "Filters" button. The status tabs and the search
 *  box are always visible, so they are not counted as hidden filters. */
const EXTRA_FILTER_KEYS = ["branchId", "channel", "orderType", "paymentStatus", "from", "to"] as const;
/** Every URL parameter that narrows the list (used for the empty state). */
const ALL_FILTER_KEYS = ["status", "search", ...EXTRA_FILTER_KEYS] as const;

export default function OrdersPage() {
  const { can } = usePermissions();
  const branchCtx = useBranch();
  const gate = usePlanGate();
  const planBlocked = gate.state !== "loading" && gate.state !== "entitled";
  const [params, setParams] = useSearchParams();
  const [search, setSearch] = useState(params.get("search") ?? "");
  const [exportErr, setExportErr] = useState<string | null>(null);
  const extraFilterCount = EXTRA_FILTER_KEYS.filter((key) => !!params.get(key)).length;
  const hasAnyFilter = ALL_FILTER_KEYS.some((key) => !!params.get(key));
  // A link that already carries filters opens with them showing, so a shared
  // or bookmarked view never hides what is narrowing the list.
  const [filtersOpen, setFiltersOpen] = useState(extraFilterCount > 0);
  const branches = useQuery({
    queryKey: ["store", "branches"],
    queryFn: storeApi.listBranches,
    enabled: can(PERM.storeView) && branchCtx.hasTenantWideAccess,
  });

  const range = dateRangeWindow(params.get("from") ?? "", params.get("to") ?? "");
  // Branch-only staff work in their selected authorized branch; "all
  // branches" is only for whole-business access.
  const paramBranch = params.get("branchId") ?? "";
  const effectiveBranchId = branchCtx.isBranchOnly
    ? branchCtx.branches.some((b) => b.branchId === paramBranch)
      ? paramBranch
      : (branchCtx.selectedBranchId ?? "")
    : paramBranch;
  const branchOptions = branchCtx.isBranchOnly
    ? branchCtx.branches.map((b) => ({ id: b.branchId, name: b.name }))
    : (branches.data?.items ?? []);
  const filters: OrderFilters = {
    status: params.get("status") ?? undefined,
    channel: params.get("channel") ?? undefined,
    orderType: params.get("orderType") ?? undefined,
    paymentStatus: params.get("paymentStatus") ?? undefined,
    branchId: effectiveBranchId || undefined,
    search: params.get("search") ?? undefined,
    fromUtc: range.fromUtc,
    toUtc: range.toUtc,
    page: Number(params.get("page") ?? 1),
  };
  const orders = useQuery({
    queryKey: ["orders", "list", JSON.stringify(filters)],
    queryFn: () => ordersApi.list(filters),
    refetchInterval: visibleRefetchInterval(20_000),
  });

  const setParam = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    if (key !== "page") next.delete("page");
    setParams(next, { replace: true });
  };

  const clearFilters = () => {
    setSearch("");
    setParams(new URLSearchParams(), { replace: true });
  };

  const exportCsv = async () => {
    setExportErr(null);
    const token = getTenantSession()?.accessToken;
    let res: Response;
    try {
      // Export exactly what is on screen: same filters, same date range.
      const qs = new URLSearchParams();
      if (filters.status) qs.set("status", filters.status);
      if (filters.channel) qs.set("channel", filters.channel);
      if (filters.orderType) qs.set("orderType", filters.orderType);
      if (filters.paymentStatus) qs.set("paymentStatus", filters.paymentStatus);
      if (filters.branchId) qs.set("branchId", filters.branchId);
      if (filters.search) qs.set("search", filters.search);
      if (filters.fromUtc) qs.set("fromUtc", filters.fromUtc);
      if (filters.toUtc) qs.set("toUtc", filters.toUtc);
      res = await fetch(`${env.apiBaseUrl}/orders/export.csv${qs.toString() ? `?${qs.toString()}` : ""}`, {
        headers: {
          "X-Requested-With": "DastarkhwanWeb",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...(getSelectedBranchId() ? { "X-Branch-Id": getSelectedBranchId() as string } : {}),
        },
        credentials: "include",
      });
    } catch {
      setExportErr(problemMessage(networkFailureProblem()));
      return;
    }
    if (!res.ok) {
      // Surface the backend's own problem (e.g. the 10,000-row cap,
      // orders.export_limit_exceeded) instead of guessing from the status.
      const problem = (await res.json().catch(() => null)) as
        | { code?: string; detail?: string; title?: string }
        | null;
      setExportErr(
        problem?.code === "orders.export_limit_exceeded"
          ? "Too many orders to download at once (over 10,000). Choose a smaller time period or tighter filters, then try again."
          : problem?.detail || problem?.title || "Could not download the file.",
      );
      return;
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "orders.csv";
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div>
      <PageHeader
        title="Orders"
        subtitle="Tap an order to see it and take action."
        action={
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" className="min-h-touchlg" onClick={() => void exportCsv()}>
              <Download className="h-5 w-5" aria-hidden /> Save a copy (CSV)
            </Button>
            {can(PERM.ordersCreate) ? (
              <span className="hidden sm:inline-flex">
                {planBlocked ? (
                  <Button size="lg" className="min-h-touchxl" disabled aria-describedby="new-order-plan-note">
                    <Plus className="h-5 w-5" aria-hidden /> New order
                  </Button>
                ) : (
                  <Link to="/app/orders/new">
                    <Button size="lg" className="min-h-touchxl">
                      <Plus className="h-5 w-5" aria-hidden /> New order
                    </Button>
                  </Link>
                )}
              </span>
            ) : null}
          </div>
        }
      />
      {planBlocked && can(PERM.ordersCreate) ? (
        <p id="new-order-plan-note" className="mb-3 text-sm font-medium text-warning" role="note">
          Taking new orders is paused until the shop has an active plan. You can still look at existing orders.
        </p>
      ) : null}
      <div className="mb-3 flex gap-2 overflow-x-auto pb-1" role="tablist" aria-label="Order status">
        {TABS.map((t) => {
          const active = (params.get("status") ?? "") === t.status;
          return (
            <button
              key={t.label}
              role="tab"
              aria-selected={active}
              aria-label={t.label}
              onClick={() => setParam("status", t.status)}
              className={cn(
                "flex shrink-0 items-center whitespace-nowrap px-3 text-base font-semibold min-h-touchlg rounded-control",
                active
                  ? "border-2 border-brand bg-brand-soft text-brand-deep"
                  : "border border-line bg-surface text-ink",
              )}
            >
              {t.status === "" ? "All orders" : <OrderStatusBadge status={Number(t.status)} />}
            </button>
          );
        })}
      </div>
      <div className="mb-3 flex gap-2">
        <div className="relative min-w-0 flex-1">
          <Search className="absolute start-3 top-3.5 h-5 w-5 text-muted" aria-hidden />
          <Input
            aria-label="Search by order number or phone"
            placeholder="Order number or phone…"
            inputMode="search"
            autoComplete="off"
            value={search}
            className="ps-10 min-h-touchlg"
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") setParam("search", search);
            }}
            onBlur={() => setParam("search", search)}
          />
        </div>
        <Button
          variant="outline"
          className="min-h-touchlg"
          aria-expanded={filtersOpen}
          aria-controls="order-filters"
          onClick={() => setFiltersOpen((open) => !open)}
        >
          <SlidersHorizontal className="h-5 w-5" aria-hidden /> Filters
          {extraFilterCount > 0 ? <Badge tone="brand">{extraFilterCount}</Badge> : null}
        </Button>
      </div>
      {filtersOpen ? (
        <div id="order-filters" className="mb-4 border border-line bg-surface p-3 rounded-card">
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {branchOptions.length > (branchCtx.isBranchOnly ? 1 : 0) ? (
              <Select aria-label="Branch" value={effectiveBranchId} onChange={(e) => setParam("branchId", e.target.value)} className="w-full min-h-touchlg">
                {branchCtx.hasTenantWideAccess ? <option value="">All branches</option> : null}
                {branchOptions.map((b) => (
                  <option key={b.id} value={b.id}>{b.name}</option>
                ))}
              </Select>
            ) : null}
            <Select aria-label="How it came" value={params.get("channel") ?? ""} onChange={(e) => setParam("channel", e.target.value)} className="w-full min-h-touchlg">
              <option value="">All ways in</option>
              <option value="0">Website</option>
              <option value="1">Counter / phone</option>
              <option value="2">WhatsApp</option>
            </Select>
            <Select aria-label="Order kind" value={params.get("orderType") ?? ""} onChange={(e) => setParam("orderType", e.target.value)} className="w-full min-h-touchlg">
              <option value="">All kinds</option>
              <option value="0">Takeaway</option>
              <option value="1">Walk-in</option>
              <option value="2">Delivery</option>
              <option value="3">Dine-in</option>
            </Select>
            <Select aria-label="Payment" value={params.get("paymentStatus") ?? ""} onChange={(e) => setParam("paymentStatus", e.target.value)} className="w-full min-h-touchlg">
              <option value="">Any payment</option>
              <option value="0">Unpaid</option>
              <option value="1">Payment pending</option>
              <option value="2">Paid</option>
              <option value="3">Payment failed</option>
              <option value="4">Refunded</option>
            </Select>
            <label className="flex items-center gap-2 text-base text-muted">
              From
              <Input type="date" aria-label="From date" value={params.get("from") ?? ""} onChange={(e) => setParam("from", e.target.value)} className="w-full min-h-touchlg" />
            </label>
            <label className="flex items-center gap-2 text-base text-muted">
              To
              <Input type="date" aria-label="To date" value={params.get("to") ?? ""} onChange={(e) => setParam("to", e.target.value)} className="w-full min-h-touchlg" />
            </label>
          </div>
          {hasAnyFilter ? (
            <div className="mt-3">
              <Button variant="ghost" className="min-h-touchlg" onClick={clearFilters}>Clear filters</Button>
            </div>
          ) : null}
        </div>
      ) : null}
      {params.get("from") && params.get("to") && params.get("from")! > params.get("to")! ? (
        <div className="mb-4"><ErrorState message="The From date is after the To date, so no orders can match. Please swap the dates." /></div>
      ) : null}
      {branches.isError ? <div className="mb-4"><ErrorState message={problemMessage(branches.error)} onRetry={() => void branches.refetch()} /></div> : null}
      {exportErr ? <div className="mb-4"><ErrorState message={exportErr} /></div> : null}
      {orders.isLoading ? <SkeletonPage /> : null}
      {orders.isError ? <ErrorState message={problemMessage(orders.error)} onRetry={() => void orders.refetch()} /> : null}
      {orders.data && orders.data.items.length === 0 ? (
        hasAnyFilter ? (
          <EmptyState
            title="No orders match"
            body="Try a different tab, or clear the filters to see every order."
            action={<Button variant="outline" onClick={clearFilters}>Show all orders</Button>}
          />
        ) : (
          <EmptyState title="No orders here" body="When customers order, they will appear here." />
        )
      ) : null}
      <ul className="space-y-3">
        {(orders.data?.items ?? []).map((o) => (
          <li key={o.id}>
            <Link
              to={`/app/orders/${o.id}`}
              className="block min-h-[72px] border border-line bg-surface p-4 hover:border-brand rounded-card"
            >
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-lg font-bold">
                  Order <bdi>{o.orderNumber}</bdi>
                </span>
                <span className="ms-auto font-extrabold text-price">{pkr(o.total)}</span>
              </div>
              <p className="mt-1 text-base text-muted">
                {o.customerName} · {enumName(o.orderType, ORDER_TYPE)} · {enumName(o.channel, ORDER_CHANNEL)} · {formatDateTime(o.createdAtUtc)}
              </p>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <OrderStatusBadge status={o.status} />
                <PaymentStatusBadge status={o.paymentStatus} />
                <FulfillmentBadge status={o.fulfillmentStatus} />
                {o.amountPaid > 0 && o.amountPaid < o.total ? (
                  <span className="text-base font-medium text-warning">{pkr(o.amountPaid)} paid so far</span>
                ) : null}
              </div>
            </Link>
          </li>
        ))}
      </ul>
      {orders.data && orders.data.totalCount > 30 ? (
        <div className="mt-4 flex items-center justify-between">
          <Button variant="outline" className="min-h-touchlg" disabled={filters.page! <= 1} onClick={() => setParam("page", String(filters.page! - 1))}>Previous</Button>
          <span className="text-base text-muted">Page {filters.page}</span>
          <Button variant="outline" className="min-h-touchlg" disabled={filters.page! * 30 >= orders.data.totalCount} onClick={() => setParam("page", String(filters.page! + 1))}>Next</Button>
        </div>
      ) : null}
      {can(PERM.ordersCreate) ? (
        <div className="sticky bottom-20 z-10 mt-4 sm:hidden">
          {planBlocked ? (
            <Button size="lg" className="w-full text-lg shadow-pop min-h-touchxl" disabled aria-describedby="new-order-plan-note">
              <Plus className="h-6 w-6" aria-hidden /> New order
            </Button>
          ) : (
            <Link to="/app/orders/new" className="block">
              <Button size="lg" className="w-full text-lg shadow-pop min-h-touchxl">
                <Plus className="h-6 w-6" aria-hidden /> New order
              </Button>
            </Link>
          )}
        </div>
      ) : null}
      <span className="sr-only">{ORDER_STATUS.length} statuses</span>
    </div>
  );
}
