import { visibleRefetchInterval } from "@/lib/polling";
import { PERM } from "@/lib/permissions";
import { useMemo, useRef, useState, useEffect } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { originState, resolveBack } from "@/lib/navigation/origin";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRightLeft, CircleCheck, CircleX, Clock, ConciergeBell, LayoutGrid, Plus, ReceiptText, UtensilsCrossed } from "lucide-react";
import { NowLine, OpsDashboardHeader, OrderStepper, orderStage, type OrderStage } from "@/components/shared/OpsDashboard";
import { Button, buttonClasses } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { Dialog } from "@/components/ui/dialog";
import { Badge, SkeletonPage } from "@/components/ui/misc";
import {
  Field,
  PageHeader,
  ErrorState,
  EmptyState,
  StaleDataBanner,
  SuccessNote,
  BackIcon, problemMessage, SectionCard } from "@/components/shared";
import { JobTools, JobFilterSelect } from "@/components/shared/JobTools";
import { elapsedLabel, formatDateTime, pkr } from "@/lib/format";
import { enumName } from "@/lib/utils";
import { FULFILLMENT_STATUS, ORDER_STATUS, ORDER_TYPE, SESSION_STATUS } from "@/lib/enums";
import { OrderStatusBadge, PaymentStatusBadge } from "@/components/shared/StatusBadge";
import { StaffLineDialog, type StaffLine } from "@/features/orders/StaffLineDialog";
import { discountProblem, isPakistaniMobile } from "@/features/orders/model";
import { ordersApi } from "@/features/orders/api";
import { NotInPlanExplain, useKnownNotInPlan } from "@/features/subscription/NotInPlan";
import {
  changeDue,
  outstandingOf,
  planTableOrder,
  settleTableOrders,
  type FinishOrderLike,
  type TableSettleResult,
} from "@/features/orders/finish";
import {
  forgetSessionGuest,
  rememberGuestOnDevice,
  rememberSessionGuest,
  rememberedGuest,
  sessionGuest,
  type GuestScope,
} from "./guest";
import type { MenuItemDto } from "@/features/catalog/api";
import { usePermissions, useTenantSession } from "@/lib/auth/useSession";
import { getSessionTenantId } from "@/lib/auth/session";
import { useBranch } from "@/lib/branch/BranchContext";
import { TeamMemberPicker } from "@/components/shared/TeamMemberPicker";
import { storeApi } from "@/features/store-admin/api";
import { catalogApi, staffMenuItems } from "@/features/catalog/api";
import { ApiProblem } from "@/lib/api/problem";
import { newIdempotencyKey } from "@/lib/idempotency";
import { tablesApi, type BranchTableDto, type TableSession } from "./api";
import {
  TABLE_STATE_LABEL,
  groupTablesBySection,
  isLiveSession,
  closeBlockers,
  sessionPath,
  tableState,
  visibleInMyTables,
  type TableState,
} from "./model";

const STATE_TONE: Record<TableState, "success" | "brand" | "warning" | "neutral"> = {
  free: "success",
  eating: "brand",
  "bill-asked": "warning",
  off: "neutral",
  closed: "neutral",
};
const STATE_CARD: Record<TableState, string> = {
  free: "border-success/50",
  eating: "border-brand/60",
  "bill-asked": "border-warning/70",
  off: "border-line opacity-70",
  closed: "border-line",
};

export function TablesPage() {
  const { can, canInBranch } = usePermissions();
  // P1 attempt surface: Tables tab absent when ordering.dine_in is
  // not included; a deep link/search landing explains, open table
  // bills below stay finishable.
  const tablesNotInPlan = useKnownNotInPlan("ordering.dine_in");
  const branchCtx = useBranch();
  const { user } = useTenantSession();
  // Device remember is scoped to this person in this business; without
  // both, nothing is prefilled or stored (shared counter device).
  const guestScope: GuestScope | null =
    user?.id && getSessionTenantId()
      ? { userId: user.id, tenantId: getSessionTenantId()! }
      : null;
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  // Backend enforcement (D-146A): branch reads need store.view; table/
  // section reads accept tables.view or store.view; table setup accepts
  // tables.manage or store.manage; sessions need orders.*. A Manager
  // (tables.manage, no store.manage) can therefore set up tables.
  const canReadStore = can(PERM.storeView);
  const canReadTables = can(PERM.tablesView) || can(PERM.storeView);
  const canManageTables = can(PERM.tablesManage) || can(PERM.storeManage);
  // Permission-true UI (owner directive 2026-12-10): visibility is driven
  // by backend-reported permissions only — never role names. Floor staff
  // are simply users without table-management permission.
  const isFloorStaff = !canManageTables; // view default only; actions gate per-branch below

  const branches = useQuery({
    queryKey: ["store", "branches"],
    queryFn: storeApi.listBranches,
    enabled: canReadStore,
  });
  const [branchId, setBranchId] = useState("");
  const branchOptions = branchCtx.isBranchOnly
    ? (branches.data?.items ?? []).filter((b) =>
        branchCtx.branches.some((x) => x.branchId === b.id),
      )
    : (branches.data?.items ?? []);
  // Without store.view the branch list cannot be read, but the branch
  // context still names this person's branches and the floor reads
  // (tables.view / orders.view) work for them — do not hard-block.
  const ctxBranchOptions = branchCtx.branches.map((b) => ({ id: b.branchId, name: b.name }));
  const floorBranchOptions = branchOptions.length > 0 ? branchOptions : ctxBranchOptions;
  const activeBranch =
    (branchId && floorBranchOptions.some((b) => b.id === branchId) ? branchId : "") ||
    (branchCtx.selectedBranchId &&
    floorBranchOptions.some((b) => b.id === branchCtx.selectedBranchId)
      ? branchCtx.selectedBranchId
      : "") ||
    floorBranchOptions[0]?.id ||
    "";
  const activeBranchName =
    floorBranchOptions.find((b) => b.id === activeBranch)?.name ??
    branchCtx.selectedBranch?.name ??
    "";
  const canManageHere =
    canInBranch(PERM.tablesManage, activeBranch) ||
    canInBranch(PERM.storeManage, activeBranch);
  const canCreateHere = canInBranch(PERM.ordersCreate, activeBranch);

  const sessions = useQuery({
    queryKey: ["orders", "table-sessions", activeBranch],
    queryFn: () => tablesApi.listLive(activeBranch),
    enabled: !!activeBranch && can(PERM.ordersView),
    refetchInterval: visibleRefetchInterval(5_000),
  });
  const tables = useQuery({
    queryKey: ["store", "tables", activeBranch],
    queryFn: () => tablesApi.listTables(activeBranch),
    enabled: !!activeBranch && canReadTables,
    refetchInterval: visibleRefetchInterval(5_000),
  });
  const sections = useQuery({
    queryKey: ["store", "sections", activeBranch],
    queryFn: () => tablesApi.listSections(activeBranch),
    enabled: !!activeBranch && canReadTables,
  });

  const [view, setView] = useState<"mine" | "all" | null>(null);
  const [jobSearch, setJobSearch] = useState("");
  const [jobState, setJobState] = useState("");
  const effectiveView = view ?? (isFloorStaff ? "mine" : "all");

  const liveByTable = useMemo(() => {
    const map = new Map<string, TableSession>();
    for (const s of sessions.data ?? []) {
      if (isLiveSession(s)) map.set(s.tableId, s);
    }
    return map;
  }, [sessions.data]);

  const visibleTables = useMemo(() => {
    const all = tables.data ?? [];
    const scoped = effectiveView === "all" ? all : all.filter((t) => visibleInMyTables(t, liveByTable.get(t.id), user?.id ?? null));
    const q = jobSearch.trim().toLowerCase();
    return scoped.filter((t) => {
      if (q && !t.name.toLowerCase().includes(q)) return false;
      const sess = liveByTable.get(t.id);
      if (jobState === "free" && sess) return false;
      if (jobState === "eating" && (!sess || sess.status === "BillRequested")) return false;
      if (jobState === "bill" && sess?.status !== "BillRequested") return false;
      return true;
    });
  }, [tables.data, effectiveView, liveByTable, user?.id, jobSearch, jobState]);

  const groups = useMemo(
    () => groupTablesBySection(visibleTables, sections.data ?? []),
    [visibleTables, sections.data],
  );
  const myCount = useMemo(
    () =>
      [...liveByTable.values()].filter((s) => user?.id && s.waiterUserId === user.id).length,
    [liveByTable, user?.id],
  );
  const dineInOff =
    branches.data?.items.find((b) => b.id === activeBranch)?.dineInEnabled === false;

  // Ops dashboard (prototype-ops-dashboards): Next strip + guide + KPIs
  // from the real floor (every table at this branch, not the filtered
  // view). The floor read carries no bill amounts, so Next names the
  // table and step only — never an invented amount. Rendered only
  // once tables AND live sessions are known; zeros before that would lie.
  const floorStates = (tables.data ?? []).map((t) => ({
    table: t,
    session: liveByTable.get(t.id),
    state: tableState(t, liveByTable.get(t.id)),
  }));
  const billAsked = floorStates
    .filter((x) => x.state === "bill-asked")
    .sort(
      (a, b) =>
        new Date(a.session?.billRequestedAtUtc ?? a.session?.openedAtUtc ?? 0).getTime() -
        new Date(b.session?.billRequestedAtUtc ?? b.session?.openedAtUtc ?? 0).getTime(),
    );
  const eating = floorStates.filter((x) => x.state === "eating");
  const freeTables = floorStates.filter((x) => x.state === "free");
  const offTables = floorStates.filter((x) => x.state === "off" || x.state === "closed");
  const opsNext = billAsked[0]
    ? `Take cash + close ${billAsked[0].table.name} — bill asked first${billAsked.length > 1 ? ` (${billAsked.length} tables waiting to pay)` : ""}.`
    : eating[0]
      ? `${eating.length} ${eating.length === 1 ? "table is" : "tables are"} eating — add food rounds to the same bill, or take the bill when guests ask.`
      : freeTables[0] && !dineInOff
        ? `Seat the next guests — ${freeTables.length} of ${floorStates.length} tables free. Open a table, or guests scan its QR code.`
        : floorStates.length === 0
          ? "Add your tables in Set up tables & QR first, then guests can sit and order."
          : dineInOff
            ? "Eating in is turned off at this branch — turn it on to open tables."
            : "No free table right now — a table frees by itself when its bill is paid and closed.";
  const opsHeader =
    activeBranch && tables.data && sessions.data ? (
      <OpsDashboardHeader
        next={opsNext}
        guide={["Open table", "Add food rounds", "Bill asked", "Take cash + close"]}
        kpis={[
          {
            label: "Bill asked",
            value: billAsked.length,
            urgent: billAsked.length > 0,
            hint: billAsked.length === 0 ? "nobody waiting to pay" : "waiting to pay — take cash first",
            icon: ConciergeBell,
          },
          {
            label: "Eating",
            value: eating.length,
            hint: eating.length === 0 ? "no guests seated" : "guests at tables now",
            icon: UtensilsCrossed,
          },
          {
            label: "Free",
            value: freeTables.length,
            hint: `of ${floorStates.length} tables`,
            icon: CircleCheck,
          },
          {
            label: "Total tables",
            value: floorStates.length,
            hint: offTables.length
              ? `${offTables.length} turned off`
              : activeBranchName
                ? `at ${activeBranchName}`
                : "at this branch",
            icon: LayoutGrid,
          },
        ]}
      />
    ) : null;

  const [openFor, setOpenFor] = useState<BranchTableDto | null>(null);
  const [waiterId, setWaiterId] = useState("");
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  // UX-020: opt-in only. Remembered details prefill as a suggestion to
  // check — never silently treated as this guest.
  const [rememberGuest, setRememberGuest] = useState(false);
  const [guestWasRemembered, setGuestWasRemembered] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [moveFor, setMoveFor] = useState<{ table: BranchTableDto; session: TableSession } | null>(null);
  const [moveBusy, setMoveBusy] = useState(false);
  const [moveMsg, setMoveMsg] = useState<string | null>(null);

  const refreshFloor = async () => {
    await queryClient.invalidateQueries({ queryKey: ["orders", "table-sessions", activeBranch] });
    await queryClient.invalidateQueries({ queryKey: ["store", "tables", activeBranch] });
    await queryClient.invalidateQueries({ queryKey: ["store", "sections", activeBranch] });
  };

  const startOpen = (table: BranchTableDto) => {
    setOpenFor(table);
    setWaiterId(isFloorStaff && user?.id ? user.id : "");
    const remembered = rememberedGuest(guestScope);
    setCustomerName(remembered?.name ?? "");
    setCustomerPhone(remembered?.phone ?? "");
    setRememberGuest(!!remembered);
    setGuestWasRemembered(!!remembered);
    setErr(null);
  };

  const submitOpen = async () => {
    if (!openFor || !activeBranch) return;
    setBusy(true);
    setErr(null);
    try {
      const session = await tablesApi.open({
        branchId: activeBranch,
        tableId: openFor.id,
        waiterUserId: waiterId || null,
        customerName: customerName.trim() || null,
        customerPhone: customerPhone.trim() || null,
      });
      // Only what staff ticked is kept, only on this device; unticking
      // forgets. Opening a table never requires guest details.
      rememberGuestOnDevice(
        guestScope,
        rememberGuest ? { name: customerName, phone: customerPhone } : null,
      );
      setOpenFor(null);
      await refreshFloor();
      navigate(sessionPath(session.id));
    } catch (e) {
      setErr(problemMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <PageHeader
        title="Tables"
        scope={
          activeBranchName
            ? `Working branch: ${activeBranchName}`
            : branches.isLoading
              ? "Working branch: finding your branch…"
              : "Working branch: none found for your access"
        }
        subtitle="Open a table when guests sit down. They can order from the table's QR code, or you can add food for them. Everything goes on one bill for the table. This floor updates by itself — no need to refresh."
      />
      {tablesNotInPlan ? (
        <NotInPlanExplain
          title="Tables are not in your plan"
          body="Your plan does not include eating in at tables, so new table orders cannot start. Table bills already open can still be finished here."
        />
      ) : null}
      {opsHeader}

      {!activeBranch && !branches.isLoading ? (
        <EmptyState
          kind="blocked" title="Your access cannot show the table floor yet"
          body="No branch could be found for your access. Ask the owner or manager to check your branch job — table bills you already have a link to still open."
        />
      ) : (
        <>
          <div className="mb-4 flex flex-wrap items-center gap-3">
            {floorBranchOptions.length > 1 ? (
              <div className="w-56">
                <label htmlFor="tablesBranch" className="mb-1 block text-label text-ink">Working branch</label>
                <Select id="tablesBranch" value={activeBranch} onChange={(e) => { setBranchId(e.target.value); branchCtx.selectBranch(e.target.value); }}>
                  {floorBranchOptions.map((b) => (
                    <option key={b.id} value={b.id}>{b.name}</option>
                  ))}
                </Select>
              </div>
            ) : null}
            <div className="ms-auto flex rounded-control border border-line bg-surface p-1" role="group" aria-label="Which tables to show">
              <Button
                size="sm"
                variant={effectiveView === "mine" ? "primary" : "ghost"}
                aria-pressed={effectiveView === "mine"}
                onClick={() => setView("mine")}
              >
                My tables{myCount > 0 ? ` (${myCount})` : ""}
              </Button>
              <Button
                size="sm"
                variant={effectiveView === "all" ? "primary" : "ghost"}
                aria-pressed={effectiveView === "all"}
                onClick={() => setView("all")}
              >
                All tables
              </Button>
            </div>
          </div>
          <JobTools
            job="Tables"
            search={jobSearch}
            onSearch={setJobSearch}
            searchLabel="Search table"
            activeFilters={[
              ...(jobState ? [{ label: jobState === "bill" ? "Bill asked" : jobState === "eating" ? "Eating" : "Free tables", onRemove: () => setJobState("") }] : []),
              ...(effectiveView === "mine" ? [{ label: "My tables + free", onRemove: () => setView("all") }] : []),
            ]}
            onClearFilters={() => { setJobState(""); setJobSearch(""); setView("all"); }}
            filterFields={<>
              <JobFilterSelect label="Table state" value={jobState} onChange={setJobState} options={[["", "All states"], ["bill", "Bill asked — take cash first"], ["eating", "Eating"], ["free", "Free"]]} />
              <JobFilterSelect label="Tables to show" value={effectiveView} onChange={(v) => setView(v as "mine" | "all")} options={[["all", "All tables"], ["mine", "My tables + free"]]} />
            </>}
            options={[
              { label: "Set up tables & QR", note: "Add tables, areas and print QR cards in Shop.", to: "/app/store?tab=tables-qr" },
              { label: "Orders", note: "Answer new orders, including table orders.", to: "/app/orders" },
            ]}
          />
          {effectiveView === "mine" ? (
            <p className="mb-3 text-sm text-muted">
              Showing tables assigned to you, plus free tables so you can seat the next guests.
            </p>
          ) : null}

          {moveMsg ? <div className="mb-4"><SuccessNote>{moveMsg}</SuccessNote></div> : null}
          {err && !openFor && !moveFor ? <div className="mb-4"><ErrorState message={err} /></div> : null}
          {branches.isError ? (
            <ErrorState message={problemMessage(branches.error)} onRetry={() => void branches.refetch()} />
          ) : null}
          {branches.data && branches.data.items.length === 0 ? (
            <EmptyState kind="first-run" title="No branch yet" body="Add a branch first, then its tables will show here." action={<Link to="/app/store?tab=branches" className={buttonClasses({ size: "compact" })}>Go to branches</Link>} />
          ) : null}
          {activeBranch && branches.data?.items.find((b) => b.id === activeBranch)?.dineInEnabled === false ? (
            <p className="mb-4 rounded-control bg-warning/10 px-3 py-2 text-sm font-medium text-warning">
              Eating in is turned off at this branch, so tables cannot be opened here.{" "}
              <Link className="font-semibold underline" to={`/app/store/branches/${activeBranch}/ordering#part-ways-to-order`}>
                Turn on dine-in for the branch
              </Link>{" "}
              to use tables.
            </p>
          ) : null}
          {branches.isLoading || tables.isLoading || sessions.isLoading ? <SkeletonPage /> : null}
          <StaleDataBanner show={(tables.isError && !!tables.data) || (sessions.isError && !!sessions.data)} />
          {tables.isError && !tables.data ? (
            <ErrorState message={problemMessage(tables.error)} onRetry={() => void tables.refetch()} />
          ) : null}
          {sessions.isError && !sessions.data ? (
            <ErrorState message={problemMessage(sessions.error)} onRetry={() => void sessions.refetch()} />
          ) : null}

          {tables.data && tables.data.length === 0 ? (
            <EmptyState
              kind="first-run" title="No tables yet"
              body={
                canManageHere
                  ? "Add your tables in table setup — it takes one minute — then print a QR code for each table."
                  : "The owner has not added any tables yet."
              }
            />
          ) : null}
          {tables.data && tables.data.length > 0 && visibleTables.length === 0 ? (
            <EmptyState
              kind="filtered" title="No tables to show"
              body="No free tables and none assigned to you right now. Switch to “All tables” to see the whole floor."
            />
          ) : null}

          {groups.map((group) => (
            <section key={group.section?.id ?? "no-area"} aria-label={group.section?.name ?? "Tables"} className="mb-6">
              {groups.length > 1 || group.section ? (
                <h2 className="mb-2 text-base font-semibold text-ink">
                  {group.section?.name ?? "Other tables"}
                  {group.section && !group.section.isActive ? (
                    <span className="ms-2"><Badge tone="neutral">Area off</Badge></span>
                  ) : null}
                </h2>
              ) : null}
              <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {group.tables.map((table) => {
                  const session = liveByTable.get(table.id);
                  const state = tableState(table, session);
                  const mine = !!session && !!user?.id && session.waiterUserId === user.id;
                  // Compact tracking on every tile, same journey as
                  // Dashboard; the Now line states the table truth.
                  const stage: OrderStage =
                    state === "bill-asked" ? 3 : state === "eating" ? 2 : state === "closed" ? 4 : 0;
                  const nowText =
                    state === "bill-asked"
                      ? "Bill asked — take cash + close to free this table."
                      : state === "eating"
                        ? "Guests are eating — add food rounds to the same bill."
                        : state === "free"
                          ? dineInOff
                            ? "Free, but eating in is turned off at this branch."
                            : canCreateHere
                              ? "Free and ready — open the table, or guests scan its QR code."
                              : "Free — your job does not include opening tables."
                          : state === "off"
                            ? "Turned off — not used for guests."
                            : "Closed.";
                  const card = (
                    <>
                      <div className="flex items-start justify-between gap-2">
                        <p className="text-base font-bold text-ink">{table.name}</p>
                        <Badge tone={STATE_TONE[state]}>
                          {state === "free" ? (
                            <CircleCheck className="h-4 w-4" aria-hidden />
                          ) : state === "eating" ? (
                            <UtensilsCrossed className="h-4 w-4" aria-hidden />
                          ) : state === "bill-asked" ? (
                            <ConciergeBell className="h-4 w-4" aria-hidden />
                          ) : state === "off" ? (
                            <CircleX className="h-4 w-4" aria-hidden />
                          ) : (
                            <Clock className="h-4 w-4" aria-hidden />
                          )}
                          {TABLE_STATE_LABEL[state]}
                        </Badge>
                      </div>
                      <p className="text-sm text-muted">
                        {[
                          table.capacity ? `${table.capacity} seats` : null,
                          table.hasActiveQr ? "QR code on" : "No QR code",
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </p>
                      {table.notes ? <p className="text-sm text-muted">{table.notes}</p> : null}
                      {session ? (
                        <p className="mt-1 text-sm text-muted">
                          {session.customerName ?? "Guests"} · {elapsedLabel(session.openedAtUtc)}
                          {mine ? " · your table" : session.waiterUserId ? " · waiter assigned" : " · no waiter yet"}
                          {session.expiresAtUtc ? ` · open until ${formatDateTime(session.expiresAtUtc)}` : ""}
                        </p>
                      ) : null}
                      <OrderStepper stage={stage} className="mt-2" />
                      <NowLine text={nowText} className="mt-1" />
                    </>
                  );
                  return (
                    <li key={table.id}>
                      {session ? (
                        <div className={`min-w-0 break-words rounded-card border-2 bg-surface p-3 shadow-none sm:p-4 ${STATE_CARD[state]}`}>
                          {card}
                          {/* One small green next-step button; the other
                              action stays a quiet outline beside it. */}
                          <div className="mt-3 grid grid-cols-1 gap-2 min-[400px]:grid-cols-2">
                            {state === "bill-asked" ? (
                              <>
                                <Link
                                  to={sessionPath(session.id)}
                                  className={buttonClasses({ size: "lg", className: "min-h-touch" })}
                                  aria-label={`Take cash and close ${table.name}`}
                                >
                                  <ReceiptText className="h-4 w-4" aria-hidden /> Take cash + close
                                </Link>
                                <Link
                                  to={sessionPath(session.id)}
                                  className={buttonClasses({ variant: "outline", size: "lg", className: "min-h-touch" })}
                                  aria-label={`Open bill for ${table.name}`}
                                >
                                  Open bill
                                </Link>
                              </>
                            ) : (
                              <>
                                <Link
                                  to={`${sessionPath(session.id)}#add-food`}
                                  className={buttonClasses({ size: "lg", className: "min-h-touch" })}
                                  aria-label={`Add food round to ${table.name}`}
                                >
                                  <Plus className="h-4 w-4" aria-hidden /> Add food round
                                </Link>
                                <Link
                                  to={sessionPath(session.id)}
                                  className={buttonClasses({ variant: "outline", size: "lg", className: "min-h-touch" })}
                                  aria-label={`Open bill for ${table.name}`}
                                >
                                  <ReceiptText className="h-4 w-4" aria-hidden /> Open bill
                                </Link>
                              </>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={() => { setMoveFor({ table, session }); setErr(null); }}
                            className="mt-1 inline-flex min-h-touch items-center gap-1.5 text-sm font-semibold text-brand underline lg:min-h-control"
                          >
                            <ArrowRightLeft className="h-4 w-4" aria-hidden />
                            Guests moved? Move bill to another table
                          </button>
                        </div>
                      ) : (
                        <div className={`min-w-0 break-words rounded-card border-2 bg-surface p-3 shadow-none sm:p-4 ${STATE_CARD[state]}`}>
                          {card}
                          {state === "free" && canCreateHere && !dineInOff ? (
                            <Button size="lg" className="mt-3 min-h-touch w-full" onClick={() => startOpen(table)}>
                              <Plus className="h-4 w-4" aria-hidden /> Start order (staff)
                            </Button>
                          ) : null}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}

          {canManageHere && activeBranch ? (
            <p className="mt-4 text-sm text-muted">
              Need to add tables or print QR codes?{" "}
              <Link className="inline-flex min-h-touch lg:min-h-control items-center font-semibold text-brand" to={`/app/store?tab=tables-qr&branchId=${activeBranch}`}>
                Set up tables &amp; QR
              </Link>
            </p>
          ) : null}
        </>
      )}

      <Dialog
        open={!!moveFor}
        onClose={() => setMoveFor(null)}
        title={moveFor ? `Move bill from ${moveFor.table.name}` : "Move bill"}
        mobileSheet
        footer={
          <Button variant="outline" size="lg" className="min-h-touch w-full" onClick={() => setMoveFor(null)}>
            Cancel
          </Button>
        }
      >
        <p className="text-sm text-muted">
          Pick a free table. Bill and guest screen move together. Kitchen does not get the
          order again.
        </p>
        {err && moveFor ? <div className="mt-3"><ErrorState message={err} /></div> : null}
        <ul className="mt-2 divide-y divide-line">
          {(tables.data ?? [])
            .filter((t) => t.id !== moveFor?.table.id && tableState(t, liveByTable.get(t.id)) === "free")
            .map((t) => (
              <li key={t.id}>
                <button
                  type="button"
                  disabled={moveBusy}
                  className="flex min-h-touch w-full items-center gap-2 py-2 text-start text-sm font-semibold"
                  onClick={() => {
                    if (!moveFor) return;
                    setMoveBusy(true);
                    setErr(null);
                    void tablesApi
                      .moveSession(moveFor.session.id, t.id, moveFor.session.concurrencyStamp)
                      .then(async () => {
                        setMoveMsg(`Bill moved to ${t.name}. Guests see the same bill there.`);
                        setMoveFor(null);
                        await refreshFloor();
                      })
                      .catch((e) => setErr(problemMessage(e)))
                      .finally(() => setMoveBusy(false));
                  }}
                >
                  <ArrowRightLeft className="h-4 w-4 text-brand" aria-hidden />
                  Move to {t.name}
                  {t.capacity ? <span className="font-normal text-muted">· {t.capacity} seats</span> : null}
                </button>
              </li>
            ))}
        </ul>
        {(tables.data ?? []).filter(
          (t) => t.id !== moveFor?.table.id && tableState(t, liveByTable.get(t.id)) === "free",
        ).length === 0 ? (
          <p className="mt-2 text-sm text-muted">No free table right now.</p>
        ) : null}
      </Dialog>

      <Dialog
        open={!!openFor}
        onClose={() => setOpenFor(null)}
        title={openFor ? `Open ${openFor.name}` : "Open table"}
        footer={
        <Button
          size="lg"
          className="min-h-touchxl w-full"
          disabled={busy || (!!customerPhone.trim() && !isPakistaniMobile(customerPhone))}
          onClick={() => void submitOpen()}
        >
          {busy ? "Opening…" : "Open table"}
        </Button>
        }
      >
        <p className="mb-4 text-sm text-muted">
          Once the table is open, guests can order from its QR code and everything
          goes on this table&apos;s bill.
        </p>
        {err ? <div className="mb-4"><ErrorState message={err} /></div> : null}
        <Field label="Waiter" htmlFor="openWaiter" optional helper="Who is looking after this table?">
          <TeamMemberPicker id="openWaiter" value={waiterId} onChange={setWaiterId} nobodyLabel="No waiter yet" />
        </Field>
        <p className="mb-3 text-sm text-muted">
          Guest name and mobile are optional. Write them once here and they are used for
          this table&apos;s bill and for food you add — you will not be asked again for
          this table.
        </p>
        {guestWasRemembered ? (
          <p className="mb-3 rounded-control bg-brand-soft px-3 py-2 text-sm font-medium text-ink" role="note">
            Remembered on this device — check this is the same guest, or clear the boxes.
          </p>
        ) : null}
        <Field label="Guest name" htmlFor="openName" optional>
          <Input id="openName" value={customerName} maxLength={160} onChange={(e) => setCustomerName(e.target.value)} />
        </Field>
        <Field
          label="Guest mobile"
          htmlFor="openPhone"
          optional
          helper={
            customerPhone.trim() && !isPakistaniMobile(customerPhone)
              ? "Write a Pakistani mobile number, like 0300 1234567."
              : "Used for the bill and for food you add for the guests. You can also add it later when adding food."
          }
        >
          <Input
            id="openPhone"
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            value={customerPhone}
            onChange={(e) => setCustomerPhone(e.target.value)}
          />
        </Field>
        <label className="mb-3 flex min-h-touch cursor-pointer items-start gap-2 text-sm text-ink">
          <input
            type="checkbox"
            className="mt-1 h-5 w-5 shrink-0"
            checked={rememberGuest && !!guestScope}
            disabled={busy || !guestScope}
            onChange={(e) => setRememberGuest(e.target.checked)}
          />
          <span>
            Remember this guest on this device for next time. Only for you, in this
            business, on this device, for 30 days — untick to forget. Nothing is
            remembered unless you tick this.
          </span>
        </label>
        {guestWasRemembered ? (
          <Button
            variant="ghost"
            className="mb-2 w-full"
            disabled={busy}
            onClick={() => {
              rememberGuestOnDevice(guestScope, null);
              setCustomerName("");
              setCustomerPhone("");
              setRememberGuest(false);
              setGuestWasRemembered(false);
            }}
          >
            Forget remembered guest
          </Button>
        ) : null}
      </Dialog>
    </div>
  );
}

export function SessionDetailPage() {
  const queryClient = useQueryClient();
  const location = useLocation();
  const back = resolveBack(location.state, location.pathname, { to: "/app/tables", label: "Tables" });
  const { can, canInBranch } = usePermissions();
  const branchCtx = useBranch();
  const { sessionId: id = "" } = useParams();
  const detail = useQuery({
    queryKey: ["orders", "table-sessions", "detail", id],
    queryFn: () => tablesApi.get(id),
    refetchInterval: visibleRefetchInterval(5_000),
  });
  const branchId = detail.data?.session.branchId ?? "";
  // Tables v2 "Add items" lands here with #add-food: scroll to the
  // add-food card once the bill has loaded.
  useEffect(() => {
    if (location.hash !== "#add-food" || !detail.data) return;
    const timer = window.setTimeout(() => {
      window.document.getElementById("add-food")?.scrollIntoView({ block: "start" });
    }, 50);
    return () => window.clearTimeout(timer);
  }, [location.hash, detail.data]);
  // Table name needs the table list (tables.view or store.view); without
  // it the bill still works and is simply titled "Table bill".
  const canReadTables = can(PERM.tablesView) || can(PERM.storeView);
  const tables = useQuery({
    queryKey: ["store", "tables", branchId],
    queryFn: () => tablesApi.listTables(branchId),
    enabled: !!branchId && canReadTables,
  });
  // B7 staff add-food reads the PUBLISHED menu for this table's branch
  // (catalog.view / orders.create / orders.update may read it).
  const canReadCatalog = can(PERM.catalogView) || can(PERM.ordersCreate) || can(PERM.ordersUpdate);
  const menu = useQuery({
    queryKey: ["catalog", "published-menu", branchId],
    queryFn: () => catalogApi.getPublishedMenu(branchId),
    enabled: canReadCatalog && !!branchId,
    retry: false,
  });
  const menuNotPublished =
    menu.error instanceof ApiProblem && menu.error.code === "catalog.menu_not_published";

  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [waiterId, setWaiterId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState("");
  // UX-020 capture once: details typed for this table are kept for this
  // table only (this tab), so rounds/reloads do not re-ask.
  const [guestName, setGuestName] = useState(() => sessionGuest(id)?.name ?? "");
  const [guestPhone, setGuestPhone] = useState(() => sessionGuest(id)?.phone ?? "");
  const [payOpen, setPayOpen] = useState(false);
  const [payCashGiven, setPayCashGiven] = useState("");
  const [settleResult, setSettleResult] = useState<TableSettleResult | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const payKeys = useRef<Map<string, string>>(new Map());
  const [discountType, setDiscountType] = useState("0");
  const [discountValue, setDiscountValue] = useState("");
  const [discountReason, setDiscountReason] = useState("");
  const [picking, setPicking] = useState<MenuItemDto | null>(null);
  const [pendingLine, setPendingLine] = useState<StaffLine | null>(null);
  const idem = useRef<string>(newIdempotencyKey());
  const failedPayload = useRef<string | null>(null);

  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: ["orders", "table-sessions", "detail", id] });
    await queryClient.invalidateQueries({ queryKey: ["orders", "table-sessions"] });
  };
  // A6 busy pattern: one guard for every session action; a second tap
  // while a request is in flight does nothing.
  const runBusy = async (fn: () => Promise<void>): Promise<boolean> => {
    if (busyRef.current) return false;
    busyRef.current = true;
    setBusy(true);
    try {
      await fn();
      return true;
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };
  const run = (fn: () => Promise<unknown>, ok: string) =>
    runBusy(async () => {
      setErr(null);
      setMsg(null);
      try {
        await fn();
        setMsg(ok);
        await refresh();
      } catch (e) {
        setErr(problemMessage(e));
        await refresh().catch(() => undefined);
      }
    });

  if (detail.isLoading) return <SkeletonPage />;
  if (detail.isError || !detail.data)
    return <ErrorState message={problemMessage(detail.error)} onRetry={() => void detail.refetch()} />;
  const { session, bill } = detail.data;
  const table = (tables.data ?? []).find((t) => t.id === session.tableId);
  const waiterValue = waiterId ?? session.waiterUserId ?? "";
  const status = enumName(session.status, SESSION_STATUS);
  const isLive = status === "Open" || status === "BillRequested";
  const blockers = closeBlockers(bill.orders);
  const needsGuestPhone = !session.customerPhone;
  const needsGuestName = !session.customerName;
  // E-02: guest name/mobile are optional at the table (a scan-opened
  // table may have neither) — staff can add food without inventing
  // them. A typed mobile must still be a real one.
  const guestPhoneOk = !guestPhone.trim() || isPakistaniMobile(guestPhone);
  const canUpdateHere = canInBranch(PERM.ordersUpdate, session.branchId);
  const canCreateHere = canInBranch(PERM.ordersCreate, session.branchId);
  const discProblem = can(PERM.ordersDiscount)
    ? discountProblem(discountType, discountValue, discountReason, pendingLine ? (pendingLine.unitPrice ?? 0) * pendingLine.quantity : Number.MAX_SAFE_INTEGER)
    : null;


  const canPayHere = canInBranch(PERM.paymentsConfirm, session.branchId);
  // Pay-whole-table plan from the bill (status + amounts). Each order is
  // re-read fresh before money moves; unfinished orders are named, never
  // paid early and never silently skipped.
  const billPlans = bill.orders.map((o) => {
    const like: FinishOrderLike = {
      id: o.orderId,
      orderNumber: o.orderNumber,
      statusName: enumName(o.status, ORDER_STATUS),
      typeName: "DineIn",
      fulfillmentName: "",
      total: o.total,
      amountPaid: o.amountPaid,
      amountRefunded: o.amountRefunded,
    };
    return { order: o, plan: planTableOrder(like), due: outstandingOf(like) };
  });
  const settleable = billPlans.filter((x) => x.plan.kind === "settle");
  const payBlocked = billPlans.filter((x) => x.plan.kind === "blocked");
  const cashToTake = settleable.reduce(
    (sum, x) => sum + (x.plan.kind === "settle" ? x.plan.cashDue : 0),
    0,
  );
  const payChange = changeDue(payCashGiven, cashToTake);
  const payDisabledReason = !canUpdateHere
    ? "Your job does not include finishing orders. Ask a team member who can update orders."
    : cashToTake > 0 && !canPayHere
      ? "Cash still needs taking, and you do not have permission to take payments. Ask a team member who can take payments."
      : payChange !== null && payChange < 0
        ? `That is ${pkr(-payChange)} short — the full ${pkr(cashToTake)} must be taken.`
        : null;

  const payWholeTable = () =>
    runBusy(async () => {
      setErr(null);
      setMsg(null);
      setSettleResult(null);
      const plain = async <T,>(fn: () => Promise<T>): Promise<T> => {
        try {
          return await fn();
        } catch (e) {
          throw new Error(problemMessage(e));
        }
      };
      // Fresh-total re-confirm: re-read every order BEFORE money moves.
      // If the cash to take changed since the dialog was confirmed
      // (another round, a payment elsewhere), take nothing — refresh
      // the bill and ask staff to confirm the new amount.
      const freshOrders = new Map<string, FinishOrderLike>();
      let freshCash = 0;
      let loadFailed = false;
      for (const o of bill.orders) {
        try {
          const d = await ordersApi.get(o.orderId);
          const like: FinishOrderLike = {
            id: d.id,
            orderNumber: d.orderNumber,
            statusName: enumName(d.status, ORDER_STATUS),
            typeName: enumName(d.orderType, ORDER_TYPE),
            fulfillmentName: enumName(d.fulfillmentStatus, FULFILLMENT_STATUS),
            total: d.total,
            amountPaid: d.amountPaid,
            amountRefunded: d.amountRefunded,
            concurrencyStamp: d.concurrencyStamp,
          };
          freshOrders.set(o.orderId, like);
          const plan = planTableOrder(like);
          if (plan.kind === "settle") freshCash += plan.cashDue;
        } catch {
          loadFailed = true; // settle reports it per order, honestly
        }
      }
      if (!loadFailed && Math.round(freshCash * 100) !== Math.round(cashToTake * 100)) {
        await refresh().catch(() => undefined);
        setErr(
          `The amount changed — it is now ${pkr(freshCash)} to take, not ${pkr(cashToTake)}. No cash was taken. Check the bill and confirm again.`,
        );
        setPayOpen(true);
        return;
      }
      const result = await settleTableOrders(
        {
          handOver: (order) =>
            plain(async () => (await ordersApi.fulfillment(order.id, 1)).concurrencyStamp),
          recordPayment: (order, amount) =>
            plain(async () => {
              // One key per order, kept across a retry of this table so
              // a repeat can never take the same cash twice.
              const key = payKeys.current.get(order.id) ?? newIdempotencyKey();
              payKeys.current.set(order.id, key);
              const detail = await ordersApi.recordPayment(order.id, {
                amount,
                method: 0,
                idempotencyKey: key,
                reference: "Whole table payment",
              });
              payKeys.current.delete(order.id);
              return detail.concurrencyStamp;
            }),
          collectCod: () => Promise.reject(new Error("Table orders are not cash on delivery.")),
          markDelivered: () => Promise.reject(new Error("Table orders are not deliveries.")),
          complete: (order, stamp) =>
            plain(async () => {
              await ordersApi.transition(order.id, 4, null, stamp ?? order.concurrencyStamp ?? undefined);
            }),
        },
        bill.orders.map((o) => ({ orderId: o.orderId, orderNumber: o.orderNumber })),
        async (orderId) => {
          const cached = freshOrders.get(orderId);
          if (cached) return cached;
          const d = await ordersApi.get(orderId);
          return {
            id: d.id,
            orderNumber: d.orderNumber,
            statusName: enumName(d.status, ORDER_STATUS),
            typeName: enumName(d.orderType, ORDER_TYPE),
            fulfillmentName: enumName(d.fulfillmentStatus, FULFILLMENT_STATUS),
            total: d.total,
            amountPaid: d.amountPaid,
            amountRefunded: d.amountRefunded,
            concurrencyStamp: d.concurrencyStamp,
          };
        },
        pkr,
      );
      setSettleResult(result);
      setPayOpen(false);
      if (result.allSettled) {
        try {
          const fresh = await tablesApi.get(session.id);
          await tablesApi.close(session.id, fresh.session.concurrencyStamp);
          forgetSessionGuest(session.id);
          setMsg(
            `Whole table paid${result.cashTaken > 0 ? ` — ${pkr(result.cashTaken)} cash taken` : ""}. Table closed; it is free for the next guests.`,
          );
        } catch (e) {
          setErr(
            `Every order is paid and finished, but the table could not be closed: ${problemMessage(e)} Tap Close table to try again.`,
          );
        }
      } else {
        setErr(
          `Not the whole table yet. ${result.cashTaken > 0 ? `${pkr(result.cashTaken)} cash was taken and is recorded. ` : "No cash was taken. "}` +
            result.blocked.map((b) => `Order ${b.orderNumber}: ${b.reason}`).join(" "),
        );
      }
      await refresh().catch(() => undefined);
    });

  const submitLine = async (line: StaffLine) => {
    const lineTotal = (line.unitPrice ?? 0) * line.quantity;
    const problem = can(PERM.ordersDiscount)
      ? discountProblem(discountType, discountValue, discountReason, lineTotal)
      : null;
    if (problem) {
      setPendingLine(line);
      setErr(problem);
      return;
    }
    const payload: Record<string, unknown> = {
      lines: [{
        menuItemId: line.menuItemId,
        variantId: line.variantId,
        modifierIds: line.modifierIds,
        quantity: line.quantity,
        notes: line.notes,
      }],
      customerName: session.customerName ?? (guestName.trim() || null),
      customerPhone: session.customerPhone ?? (guestPhone.trim() || null),
      notes: null,
      discountType: can(PERM.ordersDiscount) ? Number(discountType) : 0,
      discountValue: discountType === "0" || !can(PERM.ordersDiscount) ? null : Number(discountValue),
      discountReason: discountType === "0" || !can(PERM.ordersDiscount) ? null : discountReason.trim(),
    };
    const payloadJson = JSON.stringify(payload);
    if (failedPayload.current && failedPayload.current !== payloadJson)
      idem.current = newIdempotencyKey();
    setPendingLine(null);
    await run(async () => {
      try {
        await tablesApi.addOrder(session.id, { ...payload, idempotencyKey: idem.current });
      } catch (e) {
        failedPayload.current = payloadJson;
        throw e;
      }
      idem.current = newIdempotencyKey();
      failedPayload.current = null;
      // Reset round discount so it never carries over to the next round.
      setDiscountType("0");
      setDiscountValue("");
      setDiscountReason("");
      if (guestName.trim() || guestPhone.trim())
        rememberSessionGuest(session.id, { name: guestName, phone: guestPhone });
    }, `${line.name} added to the table's bill.`);
  };
  const serviceCharge = bill.serviceChargeAmount ?? 0;
  const menuItems = (menu.data ? staffMenuItems(menu.data) : []).filter(
    (i) =>
      i.isAvailable &&
      i.productIsActive &&
      i.dineIn &&
      i.productName.toLowerCase().includes(search.trim().toLowerCase()),
  );

  return (
    <div>
      <BackIcon label={`Back to ${back.label}`} to={back.to} state={back.state} className="mb-2" />
      <PageHeader
        title={
          session.tableName
            ? `Dine-in · ${session.tableName} — bill`
            : table
              ? `${table.name} — bill`
              : "Table bill"
        }
        scope={`This table's branch: ${branchCtx.branches.find((b) => b.branchId === session.branchId)?.name ?? "this branch"}`}
        fact={`${status === "BillRequested" ? "Bill asked" : status === "Open" ? "Eating" : status} · opened ${formatDateTime(session.openedAtUtc)}${session.expiresAtUtc && isLive ? ` · open until ${formatDateTime(session.expiresAtUtc)}` : ""}${session.customerName ? ` · ${session.customerName}` : ""}`}
      />
      <NowLine
        className="mb-3"
        text={
          status === "BillRequested"
            ? cashToTake > 0
              ? `Bill asked — take ${pkr(cashToTake)} cash + close to free this table.`
              : "Bill asked — finish the table below to free it."
            : status === "Open"
              ? "Guests are eating — add food rounds to the same bill, or mark the bill asked."
              : "This table session is finished."
        }
      />
      {msg ? <div className="mb-4"><SuccessNote>{msg}</SuccessNote></div> : null}
      {err ? <div className="mb-4"><ErrorState message={err} /></div> : null}
      <div className="grid min-w-0 gap-4 lg:grid-cols-2">
        <SectionCard ariaLabel="Running bill" variant="stat" className="mb-0">
          <h2 className="mb-3 text-base font-semibold">Running bill</h2>
          <p className="mb-2 text-sm text-muted">
            Every round — ordered by the guests or by staff — is on this one bill.
          </p>
          <ul className="divide-y divide-line">
            {bill.orders.map((o) => {
              const oStatus = enumName(o.status, ORDER_STATUS);
              const excluded = oStatus === "Cancelled" || oStatus === "Rejected";
              const stage = orderStage(o.status);
              return (
                <li key={o.orderId} className="min-w-0 py-2">
                  <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                    <Link to={`/app/orders/${o.orderId}`} state={originState(location.pathname, "table bill")} className="font-medium text-brand">
                      Order <bdi>{o.orderNumber}</bdi>
                    </Link>
                    <span className={excluded ? "text-muted line-through" : ""}>
                      {pkr(o.total)}{" "}
                      <span className="ms-1 inline-flex flex-wrap gap-1 align-middle">
                        <OrderStatusBadge status={o.status} />
                        <PaymentStatusBadge status={o.paymentStatus} />
                      </span>
                      {excluded ? <span className="block text-sm text-muted no-underline">not counted in the total</span> : null}
                    </span>
                  </div>
                  {stage !== null ? (
                    <>
                      <OrderStepper stage={stage} className="mt-1.5" />
                      <NowLine stage={stage} className="mt-1" />
                    </>
                  ) : (
                    <NowLine text={excluded ? "This order was cancelled or refused." : "This order is finished."} className="mt-1" />
                  )}
                </li>
              );
            })}
          </ul>
          {bill.orders.length === 0 ? <p className="text-sm text-muted">Nothing ordered yet.</p> : null}
          <dl className="mt-4 space-y-1 border-t border-line pt-3">
            <div className="flex justify-between"><dt>Items total</dt><dd>{pkr(bill.subtotal)}</dd></div>
            {bill.discountAmount > 0 ? (
              <div className="flex justify-between"><dt>Discount</dt><dd>−{pkr(bill.discountAmount)}</dd></div>
            ) : null}
            {bill.taxAmount > 0 ? (
              <div className="flex justify-between"><dt>Tax</dt><dd>{pkr(bill.taxAmount)}</dd></div>
            ) : null}
            {serviceCharge > 0 ? (
              <div className="flex justify-between"><dt>Service charge</dt><dd>{pkr(serviceCharge)}</dd></div>
            ) : null}
            <div className="flex justify-between text-base font-bold"><dt>Total</dt><dd>{pkr(bill.total)}</dd></div>
            <div className="flex justify-between"><dt>Paid</dt><dd>{pkr(bill.amountPaid)}</dd></div>
            {bill.amountRefunded > 0 ? (
              <div className="flex justify-between"><dt>Refunded</dt><dd>−{pkr(bill.amountRefunded)}</dd></div>
            ) : null}
            <div className="flex justify-between font-semibold"><dt>Still to pay</dt><dd>{pkr(bill.outstandingAmount)}</dd></div>
          </dl>


          {isLive && settleable.length > 0 ? (
            <div className="mt-4 rounded-control border-2 border-brand/60 p-3">
              <p className="mb-2 text-sm text-muted">
                Take the cash once for the whole table. Each order is paid and finished
                on its own record — if one cannot finish, the others still settle and
                you are told exactly which.
              </p>
              <Button
                size="lg"
                className="min-h-touchxl w-full"
                disabled={busy || !!payDisabledReason}
                onClick={() => { setPayCashGiven(""); setPayOpen(true); }}
              >
                {busy ? "Please wait…" : cashToTake > 0 ? `Take payment for whole table — ${pkr(cashToTake)}` : "Finish whole table"}
              </Button>
              {payDisabledReason && !busy ? (
                <p className="mt-2 text-sm text-muted" role="note">{payDisabledReason}</p>
              ) : null}
              {payBlocked.length > 0 ? (
                <p className="mt-2 text-sm text-warning" role="note">
                  {payBlocked.map((x) => `Order ${x.order.orderNumber} ${x.plan.kind === "blocked" ? x.plan.reason : ""}`).join("; ")}.
                  The table stays open until those are finished.
                </p>
              ) : null}
            </div>
          ) : null}
          {settleResult && settleResult.perOrder.length > 0 ? (
            <div className="mt-4 rounded-control bg-brand-soft/60 p-3" aria-label="Whole table payment result">
              <h3 className="mb-2 text-base font-semibold">Whole table payment — what happened</h3>
              <ul className="space-y-1 text-sm">
                {settleResult.perOrder.map((r) => (
                  <li key={r.orderId}>{r.summary}</li>
                ))}
                {settleResult.blocked
                  .filter((b) => !settleResult.perOrder.some((r) => r.orderId === b.orderId))
                  .map((b) => (
                    <li key={b.orderId}>Order {b.orderNumber}: {b.reason}.</li>
                  ))}
              </ul>
              <p className="mt-2 text-sm font-semibold">
                Cash taken in this payment: {pkr(settleResult.cashTaken)}.
                {settleResult.allSettled ? "" : " The table is still open."}
              </p>
            </div>
          ) : null}

          {isLive && canUpdateHere ? (
            <div className="mt-4 flex flex-wrap gap-2">
              {status === "Open" ? (
                <Button
                  variant="outline"
                  size="lg"
                  className="min-h-touchxl"
                  disabled={busy}
                  onClick={() => void run(() => tablesApi.requestBill(session.id), "Bill marked as asked for. Guests can still see their bill; new orders stop until you reopen the table or it is settled.")}
                >
                  Guests asked for the bill
                </Button>
              ) : status === "BillRequested" ? (
                <Button
                  variant="outline"
                  size="lg"
                  className="min-h-touchxl"
                  disabled={busy}
                  onClick={() => void run(() => tablesApi.reopen(session.id), "Table reopened. Guests can order more on the same bill.")}
                >
                  Guests want more — reopen table
                </Button>
              ) : null}
              <Button
                size="lg"
                className="min-h-touchxl"
                onClick={() => void run(async () => { await tablesApi.close(session.id, session.concurrencyStamp); forgetSessionGuest(session.id); }, "Table closed. It is free for the next guests.")}
                disabled={busy || blockers.length > 0}
              >
                {busy ? "Please wait…" : "Close table"}
              </Button>
              <Button
                variant="ghost"
                disabled={busy || bill.orders.some((o) => {
                  const s = enumName(o.status, ORDER_STATUS);
                  return s !== "Cancelled" && s !== "Rejected";
                })}
                title={
                  bill.orders.some((o) => {
                    const s = enumName(o.status, ORDER_STATUS);
                    return s !== "Cancelled" && s !== "Rejected";
                  })
                    ? "A table with orders on it cannot be cancelled — finish or cancel those orders first."
                    : undefined
                }
                onClick={() => setCancelOpen(true)}
              >
                Cancel table
              </Button>
              {blockers.length > 0 ? (
                <div className="w-full text-sm text-warning">
                  <p>The table cannot close yet:</p>
                  <ul className="list-disc ps-5">
                    {blockers.map((b) => <li key={b}>{b}</li>)}
                  </ul>
                  <p>“Take payment for whole table” above settles every ready order in one go.</p>
                </div>
              ) : null}
            </div>
          ) : null}

          {!isLive ? (
            <p className="mt-4 text-base text-muted" role="note">
              {status === "Closed"
                ? "This table is closed and free for the next guests."
                : "This table was cancelled and is free again."}
            </p>
          ) : !canUpdateHere ? (
            <p className="mt-4 text-base text-muted" role="note">
              You can see this bill, but your job does not include closing the table or asking
              for the bill. Ask a team member who can update orders.
            </p>
          ) : null}

          {isLive && canUpdateHere ? (
            <div className="mt-6 border-t border-line pt-4">
              <Field label="Waiter" htmlFor="waiterId" optional helper="Pick one of your team members, or choose “No waiter”.">
                <TeamMemberPicker id="waiterId" value={waiterValue} onChange={setWaiterId} nobodyLabel="No waiter" />
              </Field>
              <Button
                variant="outline"
                disabled={busy}
                onClick={() => void run(() => tablesApi.assignWaiter(session.id, waiterValue || null), "Waiter updated.")}
              >
                Save waiter
              </Button>
            </div>
          ) : null}
        </SectionCard>

        {status === "BillRequested" ? (
          <SectionCard id="add-food" ariaLabel="Add food" variant="stat" className="mb-0">
            <h2 className="mb-2 text-base font-semibold">Bill asked</h2>
            <p className="text-sm text-muted">
              No more food can be added to this table right now. Take payment for the
              whole table on the bill, and it closes when every order is settled — or
              tap “Guests want more — reopen table” if they want another round on the
              same bill.
            </p>
          </SectionCard>
        ) : status === "Open" && canCreateHere && canReadCatalog ? (
          <SectionCard id="add-food" ariaLabel="Add food" variant="stat" className="mb-0">
            <h2 className="mb-3 text-base font-semibold">Add food to this table</h2>
            {menuNotPublished ? (
              <p className="mb-3 rounded-control bg-warning/10 px-3 py-2 text-sm font-medium text-warning">
                The menu is not published yet for this branch, so food cannot be added. Publish
                the menu first.
              </p>
            ) : null}
            {needsGuestPhone || needsGuestName ? (
              <div className="mb-3 rounded-control bg-brand-soft/60 p-3">
                <p className="mb-2 text-sm">
                  This table has no guest{" "}
                  {needsGuestName && needsGuestPhone ? "name or mobile" : needsGuestName ? "name" : "mobile"}.
                  You can add food without {needsGuestName && needsGuestPhone ? "them" : "it"} —
                  or write {needsGuestName && needsGuestPhone ? "them" : "it"} here and
                  it will be used for food you add.
                </p>
                {needsGuestName ? (
                  <Field label="Guest name" htmlFor="guestName" optional>
                    <Input id="guestName" value={guestName} maxLength={160} onChange={(e) => setGuestName(e.target.value)} />
                  </Field>
                ) : null}
                {needsGuestPhone ? (
                  <Field
                    label="Guest mobile" optional
                    htmlFor="guestPhone"
                    helper={guestPhone.trim() && !isPakistaniMobile(guestPhone) ? "Write a Pakistani mobile number, like 0300 1234567." : "For example: 0300 1234567"}
                  >
                    <Input id="guestPhone" type="tel" inputMode="tel" autoComplete="tel" value={guestPhone} onChange={(e) => setGuestPhone(e.target.value)} />
                  </Field>
                ) : null}
              </div>
            ) : null}
            {can(PERM.ordersDiscount) ? (
              <div className="mb-3 rounded-control bg-brand-soft/60 p-3">
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="Discount on this round" htmlFor="sessDiscType">
                    <Select id="sessDiscType" value={discountType} onChange={(e) => setDiscountType(e.target.value)}>
                      <option value="0">No discount</option>
                      <option value="1">Percent off</option>
                      <option value="2">Rupees off</option>
                    </Select>
                  </Field>
                  <Field label="How much" htmlFor="sessDiscValue">
                    <Input id="sessDiscValue" type="text" inputMode="decimal" min="0" value={discountValue} onChange={(e) => setDiscountValue(e.target.value)} disabled={discountType === "0"} />
                  </Field>
                </div>
                {discountType !== "0" ? (
                  <Field label="Why the discount? (needed)" htmlFor="sessDiscReason">
                    <Input id="sessDiscReason" value={discountReason} maxLength={500} onChange={(e) => setDiscountReason(e.target.value)} />
                  </Field>
                ) : null}
                {discProblem && discountType !== "0" ? <p className="text-sm font-medium text-warning">{discProblem}</p> : null}
                <p className="text-xs text-muted">
                  The discount applies to the round you add next.
                  {!can(PERM.discountsApprove) ? " A large discount over the shop limit will be refused — ask a manager." : ""}
                </p>
              </div>
            ) : null}
            {pendingLine ? (
              <div className="mb-3 rounded-control border border-warning/50 bg-warning/10 p-3">
                <p className="mb-2 text-sm">
                  {pendingLine.quantity} × {pendingLine.name} is chosen but not added yet. Fix the
                  discount above, then add it.
                </p>
                <Button size="sm" disabled={!guestPhoneOk} onClick={() => void submitLine(pendingLine)}>
                  Add chosen food
                </Button>
              </div>
            ) : null}
            {menu.isLoading ? (
              <p role="status" className="text-sm text-muted">Loading the menu…</p>
            ) : menu.isError && !menuNotPublished ? (
              <ErrorState
                message="The menu could not load."
                onRetry={() => void menu.refetch()}
              />
            ) : (
              <>
                <div className="mb-3">
                  <Input
                    aria-label="Search food"
                    placeholder="Search food…"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                  />
                </div>
                <ul className="space-y-2">
                  {menuItems.map((item) => (
                    <li key={item.id} className="flex items-center justify-between gap-2 rounded-control border border-line px-3 py-2">
                      <span>
                        {item.productName}{" "}
                        <span className="text-sm text-muted">{(item.displayPrice ?? item.resolvedPrice) != null ? pkr((item.displayPrice ?? item.resolvedPrice) as number) : "Price by size"}</span>
                      </span>
                      <Button size="sm" disabled={!guestPhoneOk} onClick={() => setPicking(item)}>
                        Add
                      </Button>
                    </li>
                  ))}
                </ul>
                {!guestPhoneOk ? (
                  <p className="mt-2 text-sm font-medium text-warning">
                    That mobile number does not look right — fix it above, or clear it and add food without a number.
                  </p>
                ) : null}
                {menuItems.length === 0 ? (
                  <p className="text-sm text-muted">No dine-in food matches. Check the menu is live for dine-in.</p>
                ) : null}
                <p className="mt-3 text-xs text-muted">Tap Add to choose size, extras, quantity and a note.</p>
              </>
            )}
          </SectionCard>
        ) : status === "Open" && canCreateHere && !canReadCatalog ? (
          <SectionCard id="add-food" ariaLabel="Add food" variant="stat" className="mb-0">
            <h2 className="mb-2 text-base font-semibold">Add food to this table</h2>
            <p className="text-sm text-muted">
              Your access does not include reading the menu, so food cannot be added from here.
              Guests can still order from the table QR code. Ask the owner or manager to complete
              your access.
            </p>
          </SectionCard>
        ) : null}
      </div>

      {picking ? (
        <StaffLineDialog
          key={picking.id}
          item={picking}
          confirmLabel="Add to table"
          onClose={() => setPicking(null)}
          onAdd={(line) => void submitLine(line)}
        />
      ) : null}

      <Dialog
        open={payOpen}
        onClose={() => { if (!busy) setPayOpen(false); }}
        title={session.tableName ? `Pay for whole table — ${session.tableName}` : "Pay for whole table"}
        footer={
        <div className="flex gap-2">
          <Button variant="outline" size="lg" className="min-h-touchxl flex-1" disabled={busy} onClick={() => setPayOpen(false)}>
            Not yet
          </Button>
          <Button
            size="lg"
            className="min-h-touchxl flex-1"
            disabled={busy || !!payDisabledReason}
            onClick={() => void payWholeTable()}
          >
            {busy ? "Please wait…" : cashToTake > 0 ? `Cash taken — ${pkr(cashToTake)}` : "Finish table"}
          </Button>
        </div>
        }
      >
        <p className="mb-3 text-base">
          Take <bdi className="font-bold">{pkr(cashToTake)}</bdi> cash once. Each order below
          is paid and finished on its own record
          {payBlocked.length > 0 ? ", and the table stays open for the orders that cannot finish yet" : ", then the table closes"}.
        </p>
        <ul className="mb-3 space-y-2" aria-label="Orders on this table">
          {billPlans.map(({ order: o, plan }) => (
            <li key={o.orderId} className="flex items-start justify-between gap-2 rounded-control border border-line px-3 py-2 text-base">
              <span>
                Order <bdi className="font-semibold">{o.orderNumber}</bdi>
                <span className="block text-sm text-muted">
                  {plan.kind === "settle"
                    ? plan.cashDue > 0
                      ? `Take ${pkr(plan.cashDue)} and finish it`
                      : "Already paid — finish it"
                    : plan.reason}
                </span>
              </span>
              <bdi className="font-semibold">{pkr(o.total)}</bdi>
            </li>
          ))}
        </ul>
        {cashToTake > 0 ? (
          <Field
            label="Cash the guest gave (optional)"
            htmlFor="payCashGiven"
            optional
            helper={
              payChange === null
                ? `Write it to see the change. Cash to take: ${pkr(cashToTake)}.`
                : payChange >= 0
                  ? `Change to give back: ${pkr(payChange)}.`
                  : `Still short by ${pkr(-payChange)}.`
            }
          >
            <Input
              id="payCashGiven"
              type="text"
              inputMode="decimal"
              min="0"
              value={payCashGiven}
              disabled={busy}
              onChange={(e) => setPayCashGiven(e.target.value)}
              placeholder={String(cashToTake)}
            />
          </Field>
        ) : null}
        {payDisabledReason ? (
          <p className="mb-3 text-sm font-medium text-warning" role="note">{payDisabledReason}</p>
        ) : null}
      </Dialog>
      <Dialog
        open={cancelOpen}
        onClose={() => setCancelOpen(false)}
        title="Cancel this table?"
        footer={
        <div className="flex gap-2">
          <Button variant="outline" className="flex-1" onClick={() => setCancelOpen(false)}>
            Go back
          </Button>
          <Button
            variant="destructive"
            className="flex-1"
            disabled={!cancelReason.trim()}
            onClick={() => {
              setCancelOpen(false);
              void run(
                async () => { await tablesApi.cancel(session.id, cancelReason.trim(), session.concurrencyStamp); forgetSessionGuest(session.id); },
                "Table cancelled. It is free again.",
              );
            }}
          >
            Cancel table
          </Button>
        </div>
        }
      >
        <p className="mb-4 text-sm text-muted">
          Use this when guests sat down but left without ordering, or the table was
          opened by mistake. A table with live orders cannot be cancelled — cancel
          those orders first.
        </p>
        <Field label="Reason" htmlFor="cancelReason">
          <Input
            id="cancelReason"
            placeholder="For example: guests left"
            maxLength={500}
            value={cancelReason}
            onChange={(e) => setCancelReason(e.target.value)}
          />
        </Field>
      </Dialog>
    </div>
  );
}

export default TablesPage;
