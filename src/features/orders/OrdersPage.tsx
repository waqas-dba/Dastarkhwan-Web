import { visibleRefetchInterval } from "@/lib/polling";
import { useT } from "@/lib/messages/messages";
import { workflowMessages } from "@/lib/messages/workflows";
import { PERM } from "@/lib/permissions";
import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Download, Search, SlidersHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { TabPanel, Tabs } from "@/components/ui/tabs";
import { Badge, SkeletonPage } from "@/components/ui/misc";
import { PageHeader, ErrorState, EmptyState, StaleDataBanner, problemMessage, FilterBar, FilterField, Pager, SectionCard } from "@/components/shared";
import { DetailPane, MasterDetail, masterDetailSelection } from "@/components/shared/PageTemplates";
import { FulfillmentBadge, OrderStatusBadge, PaymentStatusBadge } from "@/components/shared/StatusBadge";
import { ApiProblem } from "@/lib/api/problem";
import { apiDownload } from "@/lib/api/client";
import { formatDateTime, pkr } from "@/lib/format";
import { cn } from "@/lib/utils";
import { usePermissions } from "@/lib/auth/useSession";
import { useBranch } from "@/lib/branch/BranchContext";
import { branchScopeLine, resolveBranchIdParam, showBranchSelector } from "@/lib/branch/branchScope";
import { storeApi } from "@/features/store-admin/api";
import { ordersApi, type OrderFilters } from "./api";
import { usePlanGate } from "@/features/subscription/gate";
import { canDownloadOrdersCsv, dateRangeWindow, dineInTableLabel, needsCheckCount, orderChannelLabel, orderStatusCount, orderTypeLabel } from "./model";
import { suspiciousReasonLabel, suspiciousReasonsOf } from "./suspicious";
import { ageLabel, isEscalated, unacceptedThresholdMinutes } from "./urgency";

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
const ALL_FILTER_KEYS = ["status", "search", "needsCheck", ...EXTRA_FILTER_KEYS] as const;

export default function OrdersPage() {
  const t = useT(workflowMessages);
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
  const branchOptions = branchCtx.isBranchOnly
    ? branchCtx.branches.map((b) => ({ id: b.branchId, name: b.name }))
    : (branches.data?.items ?? []);
  // A stale ?branchId= (deleted branch / old link) never filters to a
  // ghost while the scope line names a real branch: at one branch it
  // resolves to that branch, otherwise it is dropped. Judged only
  // against the authoritative list (authorized branches, or the
  // loaded whole-shop list) — never a not-yet-loaded guess.
  const effectiveBranchId = branchCtx.isBranchOnly
    ? branchCtx.branches.some((b) => b.branchId === paramBranch)
      ? paramBranch
      : (branchCtx.selectedBranchId ?? branchOptions[0]?.id ?? "")
    : (resolveBranchIdParam(paramBranch || null, branchOptions) ?? "");
  useEffect(() => {
    if (!paramBranch || branchOptions.length === 0) return;
    if (paramBranch === effectiveBranchId) return;
    const next = new URLSearchParams(params);
    if (effectiveBranchId) next.set("branchId", effectiveBranchId);
    else next.delete("branchId");
    setParams(next, { replace: true });
    // params identity changes each render; the stale check is the trigger.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paramBranch, effectiveBranchId, branchOptions.length]);
  const filters: OrderFilters = {
    status: params.get("status") ?? undefined,
    channel: params.get("channel") ?? undefined,
    orderType: params.get("orderType") ?? undefined,
    paymentStatus: params.get("paymentStatus") ?? undefined,
    needsCheck: params.get("needsCheck") === "1" || undefined,
    branchId: effectiveBranchId || undefined,
    search: params.get("search") ?? undefined,
    fromUtc: range.fromUtc,
    toUtc: range.toUtc,
    page: Number(params.get("page") ?? 1),
  };
  const orders = useQuery({
    queryKey: ["orders", "list", JSON.stringify(filters)],
    queryFn: () => ordersApi.list(filters),
    enabled: !(range.fromUtc && range.toUtc && range.fromUtc > range.toUtc),
    refetchInterval: visibleRefetchInterval(60_000) /* reconciler; 5s changes feed drives freshness */,
  });

  // Status counts (deep review): one grouped counts read, branch-scoped
  // like the list. Counts show only when real numbers came back —
  // loading/error shows plain status names, never fake zeros.
  const counts = useQuery({
    queryKey: ["orders", "counts", effectiveBranchId || "all"],
    queryFn: () => ordersApi.counts(effectiveBranchId || undefined),
    refetchInterval: visibleRefetchInterval(60_000),
  });
  const statusLabel = (label: string, status: string) => {
    const n = orderStatusCount(counts.data, status);
    return n === null ? label : `${label} (${n})`;
  };
  const needsCheckN = needsCheckCount(counts.data);

  const setParam = (key: string, value: string) => {
    if ((params.get(key) ?? "") === value) return;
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

  // Master–detail (wide screens): ?order= selects a pane beside the
  // list; the canonical /app/orders/:id route is unchanged and phone
  // taps still navigate straight to it. Selection pushes history with
  // scroll preserved (Back closes the pane); Close replaces, so Back
  // after Close does not reopen it (shell review F-3).
  const selectedOrderId = params.get("order");
  const selectedOrder = (orders.data?.items ?? []).find((o) => o.id === selectedOrderId) ?? null;
  const selectOrder = (id: string | null) => {
    const { next, options } = masterDetailSelection(params, "order", id);
    setParams(next, options);
  };

  const exportCsv = async () => {
    setExportErr(null);
    // Export exactly what is on screen: same filters, same date range.
    // Through apiDownload (AUTH-FE-06): bearer + X-Branch-Id +
    // X-Requested-With: XMLHttpRequest, one 401 -> refresh -> retry,
    // and the server's problem detail on failure.
    const qs = new URLSearchParams();
    if (filters.status) qs.set("status", filters.status);
    if (filters.channel) qs.set("channel", filters.channel);
    if (filters.orderType) qs.set("orderType", filters.orderType);
    if (filters.paymentStatus) qs.set("paymentStatus", filters.paymentStatus);
    if (filters.needsCheck) qs.set("needsCheck", "1");
    if (filters.branchId) qs.set("branchId", filters.branchId);
    if (filters.search) qs.set("search", filters.search);
    if (filters.fromUtc) qs.set("fromUtc", filters.fromUtc);
    if (filters.toUtc) qs.set("toUtc", filters.toUtc);
    let blob: Blob;
    try {
      blob = await apiDownload(`/orders/export.csv${qs.toString() ? `?${qs.toString()}` : ""}`);
    } catch (e) {
      // Surface the backend's own problem (e.g. the 10,000-row cap,
      // orders.export_limit_exceeded) instead of guessing.
      setExportErr(
        e instanceof ApiProblem && e.code === "orders.export_limit_exceeded"
          ? "Too many orders to download at once (over 10,000). Choose a smaller time period or tighter filters, then try again."
          : e instanceof ApiProblem && e.code === "orders.validation"
            ? "Choose dates within one year, with the To date not before the From date, then try again."
            : problemMessage(e),
      );
      return;
    }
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
        title={t("orders.title")}
        subtitle={t("orders.subtitle")}
        scope={branchScopeLine("Show branch", branchOptions.length ? branchOptions : branchCtx.branches.map((b) => ({ id: b.branchId, name: b.name })), effectiveBranchId)}
        action={
          <div className="flex flex-wrap gap-2">
            {/* MVP-06: the CSV carries customer names, phones and amounts,
                so it follows the sales-reports permission — hidden (never
                shown disabled) for waiter/kitchen jobs; the server refuses
                a direct request either way. */}
            {canDownloadOrdersCsv(can) ? (
              <Button variant="outline" className="min-h-touch lg:min-h-control" onClick={() => void exportCsv()}>
                <Download className="h-5 w-5" aria-hidden /> {t("orders.saveCopyCsv")}
              </Button>
            ) : null}
            {/* No page-level New order button (owner, 2026-12-17): the
                shell owns the one persistent action — header on desktop,
                centre of the phone bottom bar. */}
          </div>
        }
      />
      {planBlocked && can(PERM.ordersCreate) ? (
        <p id="new-order-plan-note" className="mb-3 text-sm font-medium text-warning" role="note">
          Taking new orders is paused until the shop has an active plan. You can still look at existing orders.
        </p>
      ) : null}
      {/* Deep review: search first; mobile gets a visible status
          selector (all statuses, reliable counts) plus Needs check
          and Filters — never a sideways-scrolling tab strip.
          Desktop keeps the underline status nav with counts. */}
      <FilterBar label={t("orders.find")}>
        <FilterField label="Find an order" htmlFor="ordersSearch" className="relative min-w-0 flex-1 basis-full sm:basis-52">
          <Search className="absolute start-3 top-9 h-5 w-5 text-muted" aria-hidden />
          <Input
            id="ordersSearch"
            aria-label="Search by order number, phone, customer name or table"
            placeholder="Order number or phone…"
            inputMode="search"
            autoComplete="off"
            value={search}
            className="ps-10 min-h-touch lg:min-h-control"
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") setParam("search", search);
            }}
            onBlur={() => setParam("search", search)}
          />
        </FilterField>
        <FilterField label="Order status" htmlFor="ordersStatusSelect" className="min-w-0 flex-1 basis-40 md:hidden">
          <Select
            id="ordersStatusSelect"
            className="min-h-touch w-full"
            value={params.get("status") || "all"}
            onChange={(e) => setParam("status", e.target.value === "all" ? "" : e.target.value)}
          >
            {TABS.map((tab) => (
              <option key={tab.status || "all"} value={tab.status || "all"}>
                {statusLabel(tab.label, tab.status)}
              </option>
            ))}
          </Select>
        </FilterField>
        <Button
          variant={params.get("needsCheck") === "1" ? "primary" : "outline"}
          className="min-h-touch lg:min-h-control"
          aria-pressed={params.get("needsCheck") === "1"}
          onClick={() => setParam("needsCheck", params.get("needsCheck") === "1" ? "" : "1")}
        >
          Needs check{needsCheckN === null ? "" : ` (${needsCheckN})`}
        </Button>
        <Button
          variant="outline"
          className="min-h-touch lg:min-h-control"
          aria-expanded={filtersOpen}
          aria-controls="order-filters"
          onClick={() => setFiltersOpen((open) => !open)}
        >
          <SlidersHorizontal className="h-5 w-5" aria-hidden /> Filters
          {extraFilterCount > 0 ? <Badge tone="brand">{extraFilterCount}</Badge> : null}
        </Button>
      </FilterBar>
      {counts.data ? (
        <p className="mb-2 text-sm text-muted" role="status">
          Counts cover every order{" "}
          {effectiveBranchId
            ? `at ${branchOptions.find((b) => b.id === effectiveBranchId)?.name ?? "the chosen branch"}`
            : "at all branches"}
          {" "}— search and the other filters do not change them.
        </p>
      ) : null}
      {counts.isError ? (
        <p className="mb-3 text-sm text-muted" role="status">
          Order counts could not be checked.{" "}
          <button type="button" className="min-h-touch font-semibold text-brand underline lg:min-h-control" onClick={() => void counts.refetch()}>
            Try again
          </button>
        </p>
      ) : null}
      <div className="max-md:hidden">
        <Tabs
          idPrefix="orders"
          label={t("orders.status")}
          variant="underline"
          className="mb-3"
          items={TABS.map((tab) => ({
            value: tab.status || "all",
            label: statusLabel(tab.label, tab.status),
          }))}
          value={params.get("status") || "all"}
          onChange={(v) => setParam("status", v === "all" ? "" : v)}
        />
      </div>
      {filtersOpen ? (
        <SectionCard id="order-filters" variant="stat" className="mb-4">
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {showBranchSelector(branchOptions.length) ? (
              <FilterField label="Show branch" htmlFor="ordersBranch">
              <Select id="ordersBranch" value={effectiveBranchId} onChange={(e) => setParam("branchId", e.target.value)} className="w-full min-h-touch lg:min-h-control">
                {branchCtx.hasTenantWideAccess ? <option value="">All branches</option> : null}
                {branchOptions.map((b) => (
                  <option key={b.id} value={b.id}>{b.name}</option>
                ))}
              </Select>
              </FilterField>
            ) : null}
            <FilterField label="How it came" htmlFor="ordersChannel">
            <Select id="ordersChannel" value={params.get("channel") ?? ""} onChange={(e) => setParam("channel", e.target.value)} className="w-full min-h-touch lg:min-h-control">
              <option value="">All ways in</option>
              <option value="0">Website</option>
              <option value="1">Counter / phone</option>
              <option value="2">WhatsApp</option>
            </Select>
            </FilterField>
            <FilterField label="Order kind" htmlFor="ordersKind">
            <Select id="ordersKind" value={params.get("orderType") ?? ""} onChange={(e) => setParam("orderType", e.target.value)} className="w-full min-h-touch lg:min-h-control">
              <option value="">All kinds</option>
              <option value="0">Takeaway</option>
              <option value="1">Walk-in</option>
              <option value="2">Delivery</option>
              <option value="3">Dine-in</option>
            </Select>
            </FilterField>
            <FilterField label="Payment" htmlFor="ordersPayment">
            <Select id="ordersPayment" value={params.get("paymentStatus") ?? ""} onChange={(e) => setParam("paymentStatus", e.target.value)} className="w-full min-h-touch lg:min-h-control">
              <option value="">Any payment</option>
              <option value="0">Unpaid</option>
              <option value="1">Payment pending</option>
              <option value="2">Paid</option>
              <option value="3">Payment failed</option>
              <option value="4">Refunded</option>
            </Select>
            </FilterField>
            <FilterField label="From date" htmlFor="ordersFrom">
              <Input id="ordersFrom" type="date" value={params.get("from") ?? ""} onChange={(e) => setParam("from", e.target.value)} className="w-full min-h-touch lg:min-h-control" />
            </FilterField>
            <FilterField label="To date" htmlFor="ordersTo">
              <Input id="ordersTo" type="date" value={params.get("to") ?? ""} onChange={(e) => setParam("to", e.target.value)} className="w-full min-h-touch lg:min-h-control" />
            </FilterField>
          </div>
          {hasAnyFilter ? (
            <div className="mt-3">
              <Button variant="ghost" className="min-h-touch lg:min-h-control" onClick={clearFilters}>Clear filters</Button>
            </div>
          ) : null}
        </SectionCard>
      ) : null}
      {params.get("from") && params.get("to") && params.get("from")! > params.get("to")! ? (
        <div className="mb-4"><ErrorState message="The From date is after the To date, so no orders can match. Please swap the dates." /></div>
      ) : null}
      {branches.isError ? <div className="mb-4"><ErrorState message={problemMessage(branches.error)} onRetry={() => void branches.refetch()} /></div> : null}
      {exportErr ? <div className="mb-4"><ErrorState message={exportErr} /></div> : null}
      <TabPanel idPrefix="orders" value={params.get("status") || "all"}>
      {orders.isLoading ? <SkeletonPage /> : null}
      <StaleDataBanner show={orders.isError && !!orders.data} />
      {orders.isError && !orders.data ? <ErrorState message={problemMessage(orders.error)} onRetry={() => void orders.refetch()} /> : null}
      {orders.data && orders.data.items.length === 0 ? (
        hasAnyFilter ? (
          <EmptyState
            kind="filtered" title="No orders match"
            body="Try a different tab, or clear the filters to see every order."
            action={<Button variant="outline" onClick={clearFilters}>Show all orders</Button>}
          />
        ) : (
          <EmptyState kind="waiting" title="No orders here" body="When customers order, they will appear here." />
        )
      ) : null}
      <MasterDetail
        pane={
          selectedOrder ? (
            <DetailPane title={`Order ${selectedOrder.orderNumber}`} onClose={() => selectOrder(null)}>
              <p className="text-sm text-muted">
                {selectedOrder.customerName} ·{" "}
                <span className="font-bold text-ink">
                  {dineInTableLabel(selectedOrder) ?? orderTypeLabel(selectedOrder.orderType)}
                </span>{" "}
                ·{" "}
                {orderChannelLabel(selectedOrder.channel)} · {formatDateTime(selectedOrder.createdAtUtc)}
              </p>
              <p className="mt-2 text-lg font-extrabold text-price">{pkr(selectedOrder.total)}</p>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <OrderStatusBadge status={selectedOrder.status} />
                <PaymentStatusBadge status={selectedOrder.paymentStatus} />
                <FulfillmentBadge status={selectedOrder.fulfillmentStatus} />
              </div>
              <Link
                to={`/app/orders/${selectedOrder.id}`}
                className="mt-3 inline-flex min-h-touch items-center rounded-control bg-brand px-4 text-sm font-semibold text-on-brand"
              >
                Open full order
              </Link>
            </DetailPane>
          ) : selectedOrderId ? (
            <DetailPane title="Order" onClose={() => selectOrder(null)}>
              <p className="text-sm text-muted">This order is not on the current page of the list.</p>
              <Link
                to={`/app/orders/${selectedOrderId}`}
                className="mt-3 inline-flex min-h-touch items-center rounded-control bg-brand px-4 text-sm font-semibold text-on-brand"
              >
                Open full order
              </Link>
            </DetailPane>
          ) : null
        }
        list={
          <>
      <ul className="space-y-2">
        {(orders.data?.items ?? []).map((o) => (
          <li key={o.id}>
            <Link
              to={`/app/orders/${o.id}`}
              aria-current={o.id === selectedOrderId ? "true" : undefined}
              onClick={(e) => {
                if (window.matchMedia("(min-width: 1280px)").matches && !e.metaKey && !e.ctrlKey) {
                  e.preventDefault();
                  selectOrder(o.id);
                }
              }}
              className={cn(
                "block border border-line bg-surface p-3 hover:border-brand rounded-card",
                o.id === selectedOrderId && "border-brand ring-1 ring-brand",
              )}
            >
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-base font-bold">
                  Order <bdi>{o.orderNumber}</bdi>
                </span>
                <span className="ms-auto font-extrabold text-price">{pkr(o.total)}</span>
              </div>
              <p className="mt-1 text-base text-muted">
                {o.customerName} ·{" "}
                <span className="font-bold text-ink">
                  {dineInTableLabel(o) ?? orderTypeLabel(o.orderType)}
                </span>{" "}
                · {orderChannelLabel(o.channel)} · {formatDateTime(o.createdAtUtc)} · {ageLabel(o.createdAtUtc)}
                {o.branchName ? ` · ${o.branchName}` : ""}
              </p>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <OrderStatusBadge status={o.status} />
                <PaymentStatusBadge status={o.paymentStatus} />
                <FulfillmentBadge status={o.fulfillmentStatus} />
                {isEscalated(o) ? (
                  <span className="text-base font-bold text-danger" role="alert">
                    Waiting too long — not accepted for over {unacceptedThresholdMinutes()} minutes
                  </span>
                ) : null}
                {o.needsSuspiciousCheck ? (
                  <span className="text-base font-semibold text-warning">
                    Needs check — {suspiciousReasonsOf(o).map(suspiciousReasonLabel).join("; ")}
                    {o.suspiciousMatchedOrderNumber
                      ? ` (earlier order ${o.suspiciousMatchedOrderNumber})`
                      : ""}
                  </span>
                ) : null}
                {o.amountPaid > 0 && o.amountPaid < o.total ? (
                  <span className="text-base font-medium text-warning">{pkr(o.amountPaid)} paid so far</span>
                ) : null}
              </div>
            </Link>
          </li>
        ))}
      </ul>
      {orders.data ? (
        <Pager
          page={filters.page!}
          pageSize={30}
          totalCount={orders.data.totalCount}
          shownCount={orders.data.items.length}
          noun="orders"
          onPage={(pg) => setParam("page", String(pg))}
        />
      ) : null}
          </>
        }
      />
      </TabPanel>
    </div>
  );
}
