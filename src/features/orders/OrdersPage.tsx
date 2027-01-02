import { visibleRefetchInterval } from "@/lib/polling";
import { useT } from "@/lib/messages/messages";
import { workflowMessages } from "@/lib/messages/workflows";
import { PERM } from "@/lib/permissions";
import { useEffect, useState, type MouseEvent as ReactMouseEvent } from "react";
import { Link, useLocation, useSearchParams } from "react-router-dom";
import { originState } from "@/lib/navigation/origin";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Bike, Clock, Download, Ellipsis, Search, SlidersHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { TabPanel, Tabs } from "@/components/ui/tabs";
import { Badge, SkeletonPage } from "@/components/ui/misc";
import { PageHeader, ErrorState, EmptyState, StaleDataBanner, problemMessage, FilterBar, FilterField, Pager, SectionCard, SuccessNote } from "@/components/shared";
import { NowLine, OpsDashboardHeader, OrderStepper, orderStage } from "@/components/shared/OpsDashboard";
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
import { canDownloadOrdersCsv, dateRangeWindow, dineInTableLabel, mergeQueuePage, needsCheckCount, orderChannelLabel, orderStatusCount, orderTypeLabel, queueGroupCount } from "./model";
import { ROLE_ACCESS_ROWS, STAGE_DEFS, STAGE_TABS, canTapStage, currentStage, orderOnStageTab, stageKeysFor, stageTab, stageTabForLegacyGroup, typeNameOf, type StageTab } from "./onePageWorkflow";
import { OnePageOrderPanel } from "./OnePageOrderPanel";
import { suspiciousReasonLabel, suspiciousReasonsOf } from "./suspicious";
import { ageLabel, isEscalated, unacceptedThresholdMinutes } from "./urgency";

/** Exact statuses live in Filters; the queue itself is the one-page
 *  stage tabs (onePageWorkflow.STAGE_TABS). Legacy ?status= and
 *  ?group= links stay exact / land on the same-work stage. */
const EXACT_STATUSES = [
  { label: "All statuses", status: "" },
  { label: "New — waiting for answer", status: "0" },
  { label: "Accepted", status: "1" },
  { label: "Preparing", status: "2" },
  { label: "Ready", status: "3" },
  { label: "Completed", status: "4" },
  { label: "Refused", status: "5" },
  { label: "Cancelled", status: "6" },
] as const;

/** URL parameters behind the "Filters" button. The status tabs and the search
 *  box are always visible, so they are not counted as hidden filters. */
const EXTRA_FILTER_KEYS = ["branchId", "channel", "orderType", "paymentStatus", "from", "to", "status"] as const;
/** Every URL parameter that narrows the list (used for the empty state). */
const ALL_FILTER_KEYS = ["search", "needsCheck", ...EXTRA_FILTER_KEYS] as const;

export default function OrdersPage() {
  const t = useT(workflowMessages);
  const { can, canInBranch } = usePermissions();
  const queryClient = useQueryClient();
  const branchCtx = useBranch();
  const gate = usePlanGate();
  const planBlocked = gate.state !== "loading" && gate.state !== "entitled";
  const [params, setParams] = useSearchParams();
  const location = useLocation();
  const here = `${location.pathname}${location.search}`;
  const [search, setSearch] = useState(params.get("search") ?? "");
  const [exportErr, setExportErr] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionMsg, setActionMsg] = useState<string | null>(null);
  const [actionErr, setActionErr] = useState<string | null>(null);
  const extraFilterCount = EXTRA_FILTER_KEYS.filter((key) => !!params.get(key)).length;
  const hasAnyFilter = ALL_FILTER_KEYS.some((key) => !!params.get(key));
  // A link that already carries filters opens with them showing, so a shared
  // or bookmarked view never hides what is narrowing the list.
  const [filtersOpen, setFiltersOpen] = useState(extraFilterCount > 0);
  const [optionsOpen, setOptionsOpen] = useState(false);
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
  // One-page stage tabs (owner-approved prototype): All / New —
  // accept / Cooking / Ready — give out / Assign rider / Cash /
  // Done. Exact ?status= wins (legacy links, Filters); a search /
  // Needs-check with no stage chosen searches every status;
  // otherwise the chosen stage, defaulting to New — accept
  // (action-first). Legacy ?group= links land on the same-work
  // stage tab. A hand-edited ?status=99 / ?stage=bogus is not a
  // real filter: ignored and stripped, never sent to the backend
  // and never named in copy as if it were a status.
  const rawStatus = params.get("status") ?? "";
  const exactStatus = EXACT_STATUSES.some((x) => x.status === rawStatus && rawStatus !== "")
    ? rawStatus
    : "";
  const invalidStatus = rawStatus !== "" && exactStatus === "";
  const rawStage = params.get("stage");
  const stageParam = STAGE_TABS.some((t) => t.value === rawStage)
    ? (rawStage as StageTab)
    : stageTabForLegacyGroup(params.get("group"));
  const invalidStage = rawStage !== null && !STAGE_TABS.some((t) => t.value === rawStage);
  useEffect(() => {
    if (!invalidStatus && !invalidStage) return;
    const next = new URLSearchParams(params);
    if (invalidStatus) next.delete("status");
    if (invalidStage) next.delete("stage");
    setParams(next, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [invalidStatus, invalidStage]);
  const searchingAll = !exactStatus && !stageParam && (!!params.get("search") || params.get("needsCheck") === "1");
  const tabForStatus = (status: string): StageTab =>
    status === "0" ? "accept" : status === "1" || status === "2" ? "cooking" : status === "3" ? "ready" : "done";
  const activeTab: StageTab = exactStatus ? tabForStatus(exactStatus) : (stageParam ?? "accept");
  const groupStatuses: readonly string[] = exactStatus
    ? [exactStatus]
    : searchingAll
      ? []
      : stageTab(activeTab).statuses;
  const multiStatusGroup = groupStatuses.length > 1;
  const filters: OrderFilters = {
    status: exactStatus || undefined,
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
  // Live work reads oldest-first FROM THE SERVER (oldestFirst): the
  // page itself holds the longest-waiting orders. Re-sorting a
  // newest-first page in the client hid them past 30 in a status.
  // History and cross-status search stay newest-first; a bare
  // Needs-check queue is live work, so it is oldest-first too.
  const liveQueue =
    !searchingAll && activeTab !== "done" && activeTab !== "all"
      ? true
      : searchingAll && params.get("needsCheck") === "1" && !params.get("search");
  const orders = useQuery({
    queryKey: ["orders", "list", JSON.stringify(filters), groupStatuses.join(","), liveQueue],
    queryFn: async () => {
      if (!multiStatusGroup) {
        // Single-status group (New/Ready) filters by that status;
        // exact/search-all keep their own filter shape.
        const page = await ordersApi.list({
          ...(groupStatuses.length === 1 ? { ...filters, status: groupStatuses[0] } : filters),
          oldestFirst: liveQueue || undefined,
        });
        return { ...page, truncated: false };
      }
      // Backend filter is single-status: the oldest (live) or newest
      // (history) bounded page per status, merged and cut to one
      // page of 30. Any order in the merged top 30 is inside its own
      // status's top 30, so "oldest/newest 30 of N" is exact — and
      // the note below says when more are waiting behind it. No
      // pager over merged pages.
      const pages = await Promise.all(
        groupStatuses.map((status) =>
          ordersApi.list({ ...filters, status, page: 1, oldestFirst: liveQueue || undefined }),
        ),
      );
      const totalCount = pages.reduce((n, pg) => n + pg.totalCount, 0);
      const items = mergeQueuePage(pages.map((pg) => pg.items), activeTab);
      return { items, totalCount, truncated: totalCount > items.length };
    },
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
    const n = status ? orderStatusCount(counts.data, status) : null;
    return n === null ? label : `${label} (${n})`;
  };
  // Stage-tab counts only from the real grouped counts read.
  // Assign rider / Cash narrow the Ready read by rider/fulfilment,
  // which the counts endpoint does not split — those tabs show no
  // count rather than a fake one.
  const tabCount = (value: StageTab): number | null => {
    switch (value) {
      case "all": return orderStatusCount(counts.data, "");
      case "accept": return queueGroupCount(counts.data, "new");
      case "cooking": return queueGroupCount(counts.data, "preparing");
      case "ready": return queueGroupCount(counts.data, "ready");
      case "done": return queueGroupCount(counts.data, "history");
      default: return null;
    }
  };
  const groupLabel = (value: StageTab, label: string) => {
    const n = tabCount(value);
    return n === null ? label : `${label} (${n})`;
  };
  // VIS: the count area is reserved from first paint (invisible
  // placeholder, tabular numbers) so tabs do not widen when counts
  // land or change digit count.
  const groupTabLabel = (value: StageTab, label: string) => {
    const n = tabCount(value);
    return (
      <span className="inline-flex items-baseline gap-1">
        {label}
        <span aria-hidden className={`min-w-[6ch] text-start tabular-nums ${n === null ? "invisible" : ""}`}>
          ({n ?? 0})
        </span>
      </span>
    );
  };
  const setGroup = (value: string) => {
    const next = new URLSearchParams(params);
    next.set("stage", value);
    next.delete("group");
    next.delete("status");
    next.delete("page");
    setParams(next, { replace: true });
  };
  const needsCheckN = needsCheckCount(counts.data);

  // Ops dashboard header (prototype): Next + guide + KPIs from the
  // real counts read above. Unknown counts show "—", never fake 0.
  const newN = queueGroupCount(counts.data, "new");
  const preparingN = queueGroupCount(counts.data, "preparing");
  const readyN = queueGroupCount(counts.data, "ready");
  const opsNext =
    newN === null
      ? counts.isError
        ? "Order counts could not be checked — work the New queue below, oldest first."
        : "Checking orders…"
      : newN > 0
        ? `Answer ${newN} new order${newN === 1 ? "" : "s"} — oldest first.${needsCheckN ? ` ${needsCheckN} need${needsCheckN === 1 ? "s" : ""} a check.` : ""}`
        : readyN
          ? `Give out ${readyN} ready order${readyN === 1 ? "" : "s"} — food is waiting.`
          : needsCheckN
            ? `Check ${needsCheckN} order${needsCheckN === 1 ? "" : "s"} that need${needsCheckN === 1 ? "s" : ""} a look.`
            : preparingN
              ? `${preparingN} order${preparingN === 1 ? " is" : "s are"} being prepared — nothing waiting for your answer.`
              : "No orders waiting. New orders will appear here by themselves.";

  // One small green next-step button per card (compact tracking):
  // Accept / Start preparing / Food is ready run here; Ready opens
  // the order, where give-out + cash finish in one checklist.
  const advance = async (o: { id: string; orderNumber: string; branchId: string; status: string | number; concurrencyStamp?: string | null }) => {
    const stage = orderStage(o.status);
    if (busyId !== null || stage === null || stage > 2) return;
    const target = stage + 1;
    setBusyId(o.id);
    setActionMsg(null);
    setActionErr(null);
    try {
      if (!canInBranch(PERM.ordersUpdate, o.branchId) && canInBranch(PERM.kitchenUpdate, o.branchId)) {
        await ordersApi.kitchenTransition(o.id, target, null);
      } else {
        await ordersApi.transition(o.id, target, null, o.concurrencyStamp ?? undefined);
      }
      setActionMsg(
        target === 1
          ? `Order ${o.orderNumber} accepted. Next: kitchen starts cooking.`
          : target === 2
            ? `Order ${o.orderNumber} — cooking started.`
            : `Order ${o.orderNumber} — food is ready. Give it out now.`,
      );
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["orders", "list"] }),
        queryClient.invalidateQueries({ queryKey: ["orders", "counts"] }),
        queryClient.invalidateQueries({ queryKey: ["orders", "kitchen"] }),
        queryClient.invalidateQueries({ queryKey: ["orders", o.id] }),
        queryClient.invalidateQueries({ queryKey: ["delivery", "board"] }),
        queryClient.invalidateQueries({ queryKey: ["orders", "table-sessions"] }),
      ]);
    } catch (e) {
      setActionErr(problemMessage(e));
    } finally {
      setBusyId(null);
    }
  };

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
  // Assign rider / Cash tabs narrow the Ready read by stage (the
  // list filter carries no rider/fulfilment split). The bounded
  // note below says when more Ready orders sit behind this page.
  const displayedItems = (orders.data?.items ?? []).filter((o) =>
    orderOnStageTab(o, activeTab),
  );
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
    const exportStatus = filters.status ?? (groupStatuses.length === 1 ? groupStatuses[0] : undefined);
    if (exportStatus) qs.set("status", exportStatus);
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
            {canDownloadOrdersCsv(can) && multiStatusGroup ? (
              <p className="self-center text-sm text-muted">To download, pick an exact status in Filters.</p>
            ) : canDownloadOrdersCsv(can) ? (
              <Button variant="ghost" size="sm" onClick={() => void exportCsv()}>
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
      <OpsDashboardHeader
        next={opsNext}
        guide={["Accept", "Cook", "Assign rider", "Give out → Cash"]}
        kpis={[
          { label: "New — answer", value: newN ?? "—", urgent: (newN ?? 0) > 0, hint: "oldest first" },
          { label: "Preparing", value: preparingN ?? "—", hint: "accepted + cooking" },
          { label: "Ready — give out", value: readyN ?? "—", hint: "food waiting" },
          { label: "Needs check", value: needsCheckN ?? "—", urgent: (needsCheckN ?? 0) > 0, hint: "look before you accept" },
        ]}
      />
      {actionMsg ? <div className="mb-3" aria-live="polite"><SuccessNote>{actionMsg}</SuccessNote></div> : null}
      {actionErr ? <div className="mb-3"><ErrorState message={actionErr} /></div> : null}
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
        <FilterField label="Work queue" htmlFor="ordersStatusSelect" className="min-w-0 flex-1 basis-40 md:hidden">
          <Select
            id="ordersStatusSelect"
            className="min-h-touch w-full"
            value={activeTab}
            onChange={(e) => setGroup(e.target.value)}
          >
            {STAGE_TABS.map((g) => (
              <option key={g.value} value={g.value}>
                {groupLabel(g.value, g.label)}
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
        <Button
          variant="outline"
          className="min-h-touch lg:min-h-control"
          aria-expanded={optionsOpen}
          onClick={() => setOptionsOpen((open) => !open)}
        >
          <Ellipsis className="h-5 w-5" aria-hidden /> Options
        </Button>
      </FilterBar>
      {optionsOpen ? (
        <section aria-label="Options — Orders" className="mb-3 rounded-card border border-line bg-surface p-3">
          <h2 className="text-sm font-bold">Options — Orders</h2>
          <p className="mt-0.5 text-xs text-muted">Useful actions for this job, kept out of the order cards until needed.</p>
          <div className="mt-3 grid gap-2 sm:grid-cols-2">
            {canDownloadOrdersCsv(can) && !multiStatusGroup ? (
              <button type="button" onClick={() => void exportCsv()} className="rounded-control border border-line p-3 text-start hover:bg-brand-soft/50">
                <b className="block text-sm">Download orders</b>
                <span className="text-xs text-muted">CSV with the same filters. Owner/manager only.</span>
              </button>
            ) : null}
            <Link to="/app/settings?section=preferences" className="rounded-control border border-line p-3 hover:bg-brand-soft/50">
              <b className="block text-sm">Order alerts</b>
              <span className="text-xs text-muted">Sound and phone alerts for new orders.</span>
            </Link>
            <Link to="/app/kitchen" className="rounded-control border border-line p-3 hover:bg-brand-soft/50">
              <b className="block text-sm">Kitchen</b>
              <span className="text-xs text-muted">Cook only — accepted orders waiting to cook.</span>
            </Link>
            <Link to="/app/delivery" className="rounded-control border border-line p-3 hover:bg-brand-soft/50">
              <b className="block text-sm">Delivery</b>
              <span className="text-xs text-muted">Rider + cash for delivery orders.</span>
            </Link>
          </div>
        </section>
      ) : null}
      <div className="mb-2 min-h-5">
      {counts.data ? (
        <p className="text-sm text-muted" role="status">
          Counts cover every order{" "}
          {effectiveBranchId
            ? `at ${branchOptions.find((b) => b.id === effectiveBranchId)?.name ?? "the chosen branch"}`
            : "at all branches"}
          {" "}— search and the other filters do not change them.
        </p>
      ) : null}
      </div>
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
          label="Work queue"
          variant="underline"
          className="mb-1"
          items={STAGE_TABS.map((g) => ({
            value: g.value,
            label: groupTabLabel(g.value, g.label),
            ariaLabel: groupLabel(g.value, g.label),
            textLabel: groupLabel(g.value, g.label),
          }))}
          value={activeTab}
          onChange={setGroup}
        />
      </div>
      <p className="mb-3 text-sm text-muted">
        {invalidStatus || invalidStage
          ? "That link had a queue or status that does not exist, so it was ignored. "
          : ""}
        {exactStatus
          ? `Showing only: ${EXACT_STATUSES.find((x) => x.status === exactStatus)?.label ?? exactStatus}${liveQueue ? " — oldest first" : " — newest first"}. Clear it in Filters to see the whole ${stageTab(activeTab).label} queue.`
          : searchingAll
            ? params.get("search")
              ? "Searching every status, newest first. Pick a queue above to narrow it."
              : "Needs check across every live status — oldest first. Pick a queue above to narrow it."
            : params.get("search") || params.get("needsCheck") === "1"
              ? `${params.get("search") ? "Search" : "Needs check"} is inside the ${stageTab(activeTab).label} queue only (${activeTab === "done" ? "newest" : "oldest"} first) — it does not look in other queues.`
              : stageTab(activeTab).hint}
        {!exactStatus && !searchingAll && (params.get("search") || params.get("needsCheck") === "1") ? (
          <>
            {" "}
            <button
              type="button"
              className="min-h-touch font-semibold text-brand underline lg:min-h-control"
              onClick={() => {
                const next = new URLSearchParams(params);
                next.delete("group");
                next.delete("stage");
                next.delete("status");
                next.delete("page");
                setParams(next, { replace: true });
              }}
            >
              Search every status instead
            </button>
          </>
        ) : null}
      </p>
      {filtersOpen ? (
        <SectionCard id="order-filters" variant="stat" className="mb-4">
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            <FilterField label="Exact status" htmlFor="ordersExactStatus">
              <Select id="ordersExactStatus" value={exactStatus} onChange={(e) => setParam("status", e.target.value)} className="w-full min-h-touch lg:min-h-control">
                {EXACT_STATUSES.map((x) => (
                  <option key={x.status || "all"} value={x.status}>{statusLabel(x.label, x.status)}</option>
                ))}
              </Select>
            </FilterField>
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
      <TabPanel idPrefix="orders" value={activeTab}>
      {orders.isLoading ? <SkeletonPage /> : null}
      <StaleDataBanner show={orders.isError && !!orders.data} />
      {orders.isError && !orders.data ? <ErrorState message={problemMessage(orders.error)} onRetry={() => void orders.refetch()} /> : null}
      {orders.data && orders.data.items.length === 0 ? (
        hasAnyFilter ? (
          <EmptyState
            kind="filtered" title="No orders match"
            body="Try a different queue, or clear the filters to see every order."
            action={<Button variant="outline" onClick={clearFilters}>Show all orders</Button>}
          />
        ) : (
          <EmptyState kind="waiting" title="No orders here" body="When customers order, they will appear here." />
        )
      ) : null}
      <MasterDetail
        pane={
          selectedOrder ? (
            <OnePageOrderPanel
              summary={selectedOrder}
              planBlocked={planBlocked}
              here={here}
              onClose={() => selectOrder(null)}
            />
          ) : selectedOrderId ? (
            <DetailPane title="Order" onClose={() => selectOrder(null)}>
              <p className="text-sm text-muted">This order is not on the current page of the list.</p>
              <Link
                to={`/app/orders/${selectedOrderId}`}
                state={originState(here, "Orders")}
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
        {displayedItems.map((o) => {
          const stage = orderStage(o.status);
          const late = isEscalated(o);
          const canUpdate = canInBranch(PERM.ordersUpdate, o.branchId);
          const canKitchen = canInBranch(PERM.kitchenUpdate, o.branchId);
          const journeyStage = currentStage(o);
          const journeyKeys = stageKeysFor(typeNameOf(o));
          const myStep =
            !planBlocked &&
            canTapStage(o, {
              ordersUpdate: canUpdate,
              kitchenUpdate: canKitchen,
              paymentsConfirm: canInBranch(PERM.paymentsConfirm, o.branchId),
            });
          const nextLabel =
            stage === 0 ? "Accept order" : stage === 1 ? "Start preparing" : stage === 2 ? "Food is ready" : stage === 3 ? "Give food + cash" : null;
          const canAdvance =
            !planBlocked && stage !== null && stage <= 2 && !o.needsSuspiciousCheck &&
            (canUpdate || (canKitchen && stage >= 1));
          // One page: tapping a card opens its journey HERE on every
          // width (pane beside the list wide, above it on phone).
          // Cmd/Ctrl-click still opens the full order route.
          const openOrder = (e: ReactMouseEvent) => {
            if (!e.metaKey && !e.ctrlKey) {
              e.preventDefault();
              selectOrder(o.id);
            }
          };
          return (
          <li key={o.id}>
            {/* Compact tracking row (~103px, Dashboard pattern):
                stepper + Now: on every card, one small 44px green
                next-step button, many orders visible at once. */}
            <article
              aria-current={o.id === selectedOrderId ? "true" : undefined}
              className={cn(
                "grid grid-cols-[minmax(0,1fr)_112px] gap-2.5 rounded-card border bg-surface p-2.5 shadow-none max-[420px]:grid-cols-[minmax(0,1fr)_94px]",
                late ? "border-line border-s-4 border-s-danger" : "border-line",
                o.id === selectedOrderId && "border-brand ring-1 ring-brand",
              )}
            >
              <Link
                to={`/app/orders/${o.id}`}
                state={originState(here, "Orders")}
                onClick={openOrder}
                aria-label={`Open order ${o.orderNumber}`}
                className="min-w-0 rounded-control"
              >
                <span className="flex min-w-0 flex-wrap items-center gap-1.5">
                  <span className="text-sm font-bold">
                    Order <bdi>{o.orderNumber}</bdi>
                  </span>
                  <span className="rounded-badge bg-brand-soft px-1.5 py-0.5 text-[11px] font-bold text-brand-deep">
                    {dineInTableLabel(o) ?? orderTypeLabel(o.orderType)}
                  </span>
                  {late ? (
                    <span className="rounded-badge bg-danger-soft px-1.5 py-0.5 text-[11px] font-bold text-danger">Late</span>
                  ) : null}
                  {o.needsSuspiciousCheck ? (
                    <span className="rounded-badge bg-warning-soft px-1.5 py-0.5 text-[11px] font-bold text-warning">Needs check</span>
                  ) : null}
                  {o.assignedRiderUserId ? (
                    <span className="inline-flex items-center gap-1 rounded-badge bg-brand-soft px-1.5 py-0.5 text-[11px] font-bold text-brand-deep">
                      <Bike className="h-3.5 w-3.5" aria-hidden /> Rider assigned
                    </span>
                  ) : null}
                  {journeyStage && journeyStage !== "done" ? (
                    myStep ? (
                      <span className="rounded-badge bg-warning-soft px-1.5 py-0.5 text-[11px] font-bold text-warning">Your step</span>
                    ) : (
                      <span className="rounded-badge bg-surface px-1.5 py-0.5 text-[11px] font-semibold text-muted">
                        With {STAGE_DEFS[journeyStage].ownerWords}
                      </span>
                    )
                  ) : null}
                </span>
                <span className="mt-0.5 block truncate text-[12.5px] leading-[18px] text-muted">
                  {o.customerName} · {orderChannelLabel(o.channel)} · {formatDateTime(o.createdAtUtc)}
                  {o.branchName ? ` · ${o.branchName}` : ""}
                </span>
                {stage !== null ? (
                  <>
                    <OrderStepper stage={stage} className="mt-1" />
                    <NowLine stage={stage} className="mt-0.5" />
                    {journeyStage ? (
                      <span className="block text-[12.5px] leading-[18px] text-muted">
                        Step {journeyKeys.indexOf(journeyStage) + 1} of {journeyKeys.length} ·{" "}
                        {STAGE_DEFS[journeyStage].label}
                      </span>
                    ) : null}
                  </>
                ) : (
                  <span className="mt-1 flex flex-wrap items-center gap-1.5">
                    <OrderStatusBadge status={o.status} />
                    <PaymentStatusBadge status={o.paymentStatus} />
                    <FulfillmentBadge status={o.fulfillmentStatus} />
                  </span>
                )}
                {late ? (
                  <span className="block text-[12.5px] font-bold leading-[18px] text-danger" role="alert">
                    Waiting too long — not accepted for over {unacceptedThresholdMinutes()} minutes
                  </span>
                ) : null}
                {o.needsSuspiciousCheck ? (
                  <span className="block text-[12.5px] font-semibold leading-[18px] text-warning">
                    Needs check — {suspiciousReasonsOf(o).map(suspiciousReasonLabel).join("; ")}
                    {o.suspiciousMatchedOrderNumber ? ` (earlier order ${o.suspiciousMatchedOrderNumber})` : ""}
                  </span>
                ) : null}
                {o.amountPaid > 0 && o.amountPaid < o.total ? (
                  <span className="block text-[12.5px] font-medium leading-[18px] text-warning">{pkr(o.amountPaid)} paid so far</span>
                ) : null}
              </Link>
              <div className="flex min-w-0 flex-col items-stretch gap-1">
                <span className="text-end text-[15px] font-extrabold leading-5 text-price">{pkr(o.total)}</span>
                <span className={cn("flex items-center justify-end gap-1 text-end text-xs leading-4", late ? "font-extrabold text-danger" : "text-muted")}>
                  <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden /> {ageLabel(o.createdAtUtc)}
                </span>
                <span className="flex justify-end">
                  <PaymentStatusBadge status={o.paymentStatus} />
                </span>
                {nextLabel && canAdvance ? (
                  <Button
                    className="mt-auto min-h-touch w-full px-1.5 text-[13px] leading-4"
                    disabled={busyId !== null}
                    aria-label={`${nextLabel} ${o.orderNumber}`}
                    onClick={() => void advance(o)}
                  >
                    {busyId === o.id ? "Please wait…" : nextLabel}
                  </Button>
                ) : nextLabel && (stage === 3 || o.needsSuspiciousCheck || planBlocked) && (canUpdate || canKitchen) ? (
                  <Link
                    to={`/app/orders/${o.id}`}
                    state={originState(here, "Orders")}
                    onClick={openOrder}
                    aria-label={`${o.needsSuspiciousCheck ? "Check order" : nextLabel} ${o.orderNumber} — opens here`}
                    className="mt-auto inline-flex min-h-touch w-full items-center justify-center rounded-control bg-brand px-1.5 text-center text-[13px] font-semibold leading-4 text-on-brand"
                  >
                    {o.needsSuspiciousCheck
                      ? "Check order"
                      : journeyStage === "assign"
                        ? "Assign rider"
                        : journeyStage === "give"
                          ? "Give out"
                          : journeyStage === "cash"
                            ? "Cash — finish"
                            : nextLabel}
                  </Link>
                ) : null}
              </div>
            </article>
          </li>
          );
        })}
      </ul>
      {orders.data && displayedItems.length === 0 && orders.data.items.length > 0 ? (
        <EmptyState
          kind="waiting"
          title={activeTab === "assign" ? "No orders waiting for a rider" : "No cash waiting"}
          body={
            activeTab === "assign"
              ? "Ready delivery orders with no rider appear here. Assign early from an order while it cooks."
              : "Orders with food out and cash still to take appear here."
          }
        />
      ) : null}
      {orders.data?.truncated ? (
        <p className="mt-3 text-sm text-muted" role="note">
          Showing the {activeTab === "done" ? "newest" : "oldest"} {orders.data.items.length} of {orders.data.totalCount} orders in this queue.{" "}
          {activeTab === "done"
            ? "Use search or Filters (exact status, dates) to find older ones."
            : "Finish some and the next oldest will appear here — or use search or Filters (exact status, dates) to find a particular order."}
        </p>
      ) : null}
      {(activeTab === "assign" || activeTab === "cash") &&
      orders.data &&
      orders.data.totalCount > orders.data.items.length ? (
        <p className="mt-3 text-sm text-muted" role="note">
          This tab is picked from the oldest {orders.data.items.length} ready orders of{" "}
          {orders.data.totalCount}. Finish some ready orders and more will appear here.
        </p>
      ) : null}
      {orders.data && !multiStatusGroup ? (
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
      {/* Role access — who taps what (one-page prototype). Manager
          supervises exceptions; manager does not do every stage tap. */}
      <details className="mt-4 rounded-card border border-line bg-surface p-3">
        <summary className="min-h-touch cursor-pointer text-sm font-bold lg:min-h-control">
          Role access — who taps what
        </summary>
        <p className="mt-1 text-xs text-muted">
          One order travels Accept → Cook → Ready → Assign rider (delivery only) → Give out →
          Cash → Done. You only tap stages your role owns; other stages say who is doing them.
          Dashboard, Kitchen, Delivery and Tables are shortcuts to the same orders — processing
          also happens here, on one page.
        </p>
        <ul className="mt-2 space-y-1.5">
          {ROLE_ACCESS_ROWS.map((row) => (
            <li key={row.stage} className="flex min-w-0 flex-wrap gap-x-2 text-sm">
              <b className="shrink-0">{row.stage}:</b>
              <span className="font-semibold text-brand-deep">{row.who}</span>
              <span className="min-w-0 text-muted">{row.note}</span>
            </li>
          ))}
        </ul>
      </details>
    </div>
  );
}
