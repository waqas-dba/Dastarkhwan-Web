import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Download, Plus, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { SkeletonPage } from "@/components/ui/misc";
import { PageHeader, ErrorState, EmptyState, problemMessage } from "@/components/shared";
import { FulfillmentBadge, OrderStatusBadge, PaymentStatusBadge } from "@/components/shared/StatusBadge";
import { env } from "@/lib/env";
import { networkFailureProblem } from "@/lib/api/problem";
import { getTenantSession } from "@/lib/auth/session";
import { formatDateTime, pkr } from "@/lib/format";
import { enumName } from "@/lib/utils";
import { ORDER_CHANNEL, ORDER_STATUS, ORDER_TYPE } from "@/lib/enums";
import { usePermissions } from "@/lib/auth/useSession";
import { storeApi } from "@/features/store-admin/api";
import { ordersApi, type OrderFilters } from "./api";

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

export default function OrdersPage() {
  const { can } = usePermissions();
  const [params, setParams] = useSearchParams();
  const [search, setSearch] = useState(params.get("search") ?? "");
  const [exportErr, setExportErr] = useState<string | null>(null);
  const branches = useQuery({ queryKey: ["store", "branches"], queryFn: storeApi.listBranches });

  const filters: OrderFilters = {
    status: params.get("status") ?? undefined,
    branchId: params.get("branchId") ?? undefined,
    search: params.get("search") ?? undefined,
    page: Number(params.get("page") ?? 1),
  };
  const orders = useQuery({
    queryKey: ["orders", "list", JSON.stringify(filters)],
    queryFn: () => ordersApi.list(filters),
    refetchInterval: 20_000,
  });

  const setParam = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    if (key !== "page") next.delete("page");
    setParams(next, { replace: true });
  };

  const exportCsv = async () => {
    setExportErr(null);
    const token = getTenantSession()?.accessToken;
    let res: Response;
    try {
      res = await fetch(`${env.apiBaseUrl}/orders/export.csv`, {
        headers: { "X-Requested-With": "DastarkhwanWeb", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        credentials: "include",
      });
    } catch {
      setExportErr(problemMessage(networkFailureProblem()));
      return;
    }
    if (!res.ok) {
      setExportErr(res.status === 400 ? "Too many orders to download at once. Choose a smaller time period." : "Could not download the file.");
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
            <Button variant="outline" onClick={() => void exportCsv()}>
              <Download className="h-5 w-5" aria-hidden /> Save a copy (CSV)
            </Button>
            {can("orders.create") || can("sales.create") ? (
              <Link to="/app/orders/new">
                <Button>
                  <Plus className="h-5 w-5" aria-hidden /> New order
                </Button>
              </Link>
            ) : null}
          </div>
        }
      />
      <div className="mb-3 flex gap-1 overflow-x-auto" role="tablist" aria-label="Order status">
        {TABS.map((t) => {
          const active = (params.get("status") ?? "") === t.status;
          return (
            <button
              key={t.label}
              role="tab"
              aria-selected={active}
              onClick={() => setParam("status", t.status)}
              className={`min-h-touch whitespace-nowrap rounded-lg px-3 font-medium ${active ? "bg-brand text-white" : "border border-line bg-surface"}`}
            >
              {t.label}
            </button>
          );
        })}
      </div>
      <div className="mb-4 flex flex-wrap gap-2">
        <div className="relative min-w-[200px] flex-1">
          <Search className="absolute start-3 top-3 h-5 w-5 text-muted" aria-hidden />
          <Input
            aria-label="Search by order number or phone"
            placeholder="Order number or phone…"
            value={search}
            className="ps-10"
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") setParam("search", search);
            }}
            onBlur={() => setParam("search", search)}
          />
        </div>
        <Select aria-label="Branch" value={params.get("branchId") ?? ""} onChange={(e) => setParam("branchId", e.target.value)} className="max-w-[220px]">
          <option value="">All branches</option>
          {(branches.data?.items ?? []).map((b) => (
            <option key={b.id} value={b.id}>{b.name}</option>
          ))}
        </Select>
      </div>
      {exportErr ? <div className="mb-4"><ErrorState message={exportErr} /></div> : null}
      {orders.isLoading ? <SkeletonPage /> : null}
      {orders.isError ? <ErrorState message={problemMessage(orders.error)} onRetry={() => void orders.refetch()} /> : null}
      {orders.data && orders.data.items.length === 0 ? (
        <EmptyState title="No orders here" body="When customers order, they will appear here." />
      ) : null}
      <ul className="space-y-3">
        {(orders.data?.items ?? []).map((o) => (
          <li key={o.id}>
            <Link to={`/app/orders/${o.id}`} className="block rounded-xl border border-line bg-surface p-4">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-lg font-bold">
                  Order <bdi>{o.orderNumber}</bdi>
                </span>
                <OrderStatusBadge status={o.status} />
                <PaymentStatusBadge status={o.paymentStatus} />
                <FulfillmentBadge status={o.fulfillmentStatus} />
                {o.isPossibleDuplicate ? <span className="text-sm font-medium text-warning">Maybe a repeat order — please check</span> : null}
              </div>
              <p className="mt-1 text-sm text-muted">
                {o.customerName} · {enumName(o.orderType, ORDER_TYPE)} · {enumName(o.channel, ORDER_CHANNEL)} · {formatDateTime(o.createdAtUtc)}
              </p>
              <p className="mt-1 font-semibold">
                {pkr(o.total)}
                {o.amountPaid > 0 && o.amountPaid < o.total ? <span className="text-sm font-normal text-warning"> · {pkr(o.amountPaid)} paid so far</span> : null}
              </p>
            </Link>
          </li>
        ))}
      </ul>
      {orders.data && orders.data.totalCount > 30 ? (
        <div className="mt-4 flex items-center justify-between">
          <Button variant="outline" disabled={filters.page! <= 1} onClick={() => setParam("page", String(filters.page! - 1))}>Previous</Button>
          <span className="text-sm text-muted">Page {filters.page}</span>
          <Button variant="outline" disabled={filters.page! * 30 >= orders.data.totalCount} onClick={() => setParam("page", String(filters.page! + 1))}>Next</Button>
        </div>
      ) : null}
      <span className="sr-only">{ORDER_STATUS.length} statuses</span>
    </div>
  );
}
