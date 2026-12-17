import { visibleRefetchInterval } from "@/lib/polling";
import { PERM } from "@/lib/permissions";
import { useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CircleCheck, CircleX, Clock, ConciergeBell, Plus, UtensilsCrossed } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { Dialog } from "@/components/ui/dialog";
import { Badge, SkeletonPage } from "@/components/ui/misc";
import {
  Field,
  PageHeader,
  ErrorState,
  EmptyState,
  SuccessNote,
  problemMessage,
} from "@/components/shared";
import { elapsedLabel, formatDateTime, pkr } from "@/lib/format";
import { enumName } from "@/lib/utils";
import { ORDER_STATUS, SESSION_STATUS } from "@/lib/enums";
import { OrderStatusBadge, PaymentStatusBadge } from "@/components/shared/StatusBadge";
import { StaffLineDialog, type StaffLine } from "@/features/orders/StaffLineDialog";
import { discountProblem, isPakistaniMobile } from "@/features/orders/model";
import type { MenuItemDto } from "@/features/catalog/api";
import { usePermissions, useTenantSession } from "@/lib/auth/useSession";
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
  const branchCtx = useBranch();
  const { user } = useTenantSession();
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
    refetchInterval: visibleRefetchInterval(30_000),
  });
  const tables = useQuery({
    queryKey: ["store", "tables", activeBranch],
    queryFn: () => tablesApi.listTables(activeBranch),
    enabled: !!activeBranch && canReadTables,
    refetchInterval: visibleRefetchInterval(30_000),
  });
  const sections = useQuery({
    queryKey: ["store", "sections", activeBranch],
    queryFn: () => tablesApi.listSections(activeBranch),
    enabled: !!activeBranch && canReadTables,
  });

  const [view, setView] = useState<"mine" | "all" | null>(null);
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
    if (effectiveView === "all") return all;
    return all.filter((t) => visibleInMyTables(t, liveByTable.get(t.id), user?.id ?? null));
  }, [tables.data, effectiveView, liveByTable, user?.id]);

  const groups = useMemo(
    () => groupTablesBySection(visibleTables, sections.data ?? []),
    [visibleTables, sections.data],
  );
  const myCount = useMemo(
    () =>
      [...liveByTable.values()].filter((s) => user?.id && s.waiterUserId === user.id).length,
    [liveByTable, user?.id],
  );

  const [openFor, setOpenFor] = useState<BranchTableDto | null>(null);
  const [waiterId, setWaiterId] = useState("");
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const refreshFloor = async () => {
    await queryClient.invalidateQueries({ queryKey: ["orders", "table-sessions", activeBranch] });
    await queryClient.invalidateQueries({ queryKey: ["store", "tables", activeBranch] });
    await queryClient.invalidateQueries({ queryKey: ["store", "sections", activeBranch] });
  };

  const startOpen = (table: BranchTableDto) => {
    setOpenFor(table);
    setWaiterId(isFloorStaff && user?.id ? user.id : "");
    setCustomerName("");
    setCustomerPhone("");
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
        subtitle="Open a table when guests sit down. They can order from the table's QR code, or you can add food for them. Everything goes on one bill for the table."
      />

      {!activeBranch && !branches.isLoading ? (
        <EmptyState
          title="Your access cannot show the table floor yet"
          body="No branch could be found for your access. Ask the owner or manager to check your branch job — table bills you already have a link to still open."
        />
      ) : (
        <>
          <div className="mb-4 flex flex-wrap items-center gap-3">
            {floorBranchOptions.length > 1 ? (
              <div className="w-56">
                <Select aria-label="Branch" value={activeBranch} onChange={(e) => { setBranchId(e.target.value); branchCtx.selectBranch(e.target.value); }}>
                  {floorBranchOptions.map((b) => (
                    <option key={b.id} value={b.id}>{b.name}</option>
                  ))}
                </Select>
              </div>
            ) : activeBranchName ? (
              <p className="font-semibold text-ink">{activeBranchName}</p>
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
          {effectiveView === "mine" ? (
            <p className="mb-3 text-sm text-muted">
              Showing tables assigned to you, plus free tables so you can seat the next guests.
            </p>
          ) : null}

          {err && !openFor ? <div className="mb-4"><ErrorState message={err} /></div> : null}
          {branches.isError ? (
            <ErrorState message={problemMessage(branches.error)} onRetry={() => void branches.refetch()} />
          ) : null}
          {branches.data && branches.data.items.length === 0 ? (
            <EmptyState title="No branch yet" body="Add a branch first, then its tables will show here." />
          ) : null}
          {activeBranch && branches.data?.items.find((b) => b.id === activeBranch)?.dineInEnabled === false ? (
            <p className="mb-4 rounded-control bg-warning/10 px-3 py-2 text-sm font-medium text-warning">
              Eating in is turned off at this branch, so tables cannot be opened here. Turn on
              dine-in for the branch to use tables.
            </p>
          ) : null}
          {branches.isLoading || tables.isLoading || sessions.isLoading ? <SkeletonPage /> : null}
          {tables.isError ? (
            <ErrorState message={problemMessage(tables.error)} onRetry={() => void tables.refetch()} />
          ) : null}
          {sessions.isError ? (
            <ErrorState message={problemMessage(sessions.error)} onRetry={() => void sessions.refetch()} />
          ) : null}

          {tables.data && tables.data.length === 0 ? (
            <EmptyState
              title="No tables yet"
              body={
                canManageHere
                  ? "Add your tables in table setup — it takes one minute — then print a QR code for each table."
                  : "The owner has not added any tables yet."
              }
            />
          ) : null}
          {tables.data && tables.data.length > 0 && visibleTables.length === 0 ? (
            <EmptyState
              title="No tables to show"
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
                    </>
                  );
                  return (
                    <li key={table.id}>
                      {session ? (
                        <Link
                          to={sessionPath(session.id)}
                          className={`block min-h-touch sm:min-h-[38px] rounded-card border-2 bg-surface p-4 ${STATE_CARD[state]}`}
                          aria-label={`${table.name}, ${TABLE_STATE_LABEL[state]}. Open its bill.`}
                        >
                          {card}
                        </Link>
                      ) : (
                        <div className={`rounded-card border-2 bg-surface p-4 ${STATE_CARD[state]}`}>
                          {card}
                          {state === "free" && canCreateHere &&
                          branches.data?.items.find((b) => b.id === activeBranch)?.dineInEnabled !== false ? (
                            <Button size="lg" className="mt-3 min-h-touchxl w-full" onClick={() => startOpen(table)}>
                              <Plus className="h-4 w-4" aria-hidden /> Open table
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
              <Link className="inline-flex min-h-touch sm:min-h-[38px] items-center font-semibold text-brand" to={`/app/store?tab=tables-qr&branchId=${activeBranch}`}>
                Set up tables &amp; QR
              </Link>
            </p>
          ) : null}
        </>
      )}

      <Dialog
        open={!!openFor}
        onClose={() => setOpenFor(null)}
        title={openFor ? `Open ${openFor.name}` : "Open table"}
      >
        <p className="mb-4 text-sm text-muted">
          Once the table is open, guests can order from its QR code and everything
          goes on this table&apos;s bill.
        </p>
        {err ? <div className="mb-4"><ErrorState message={err} /></div> : null}
        <Field label="Waiter" htmlFor="openWaiter" optional helper="Who is looking after this table?">
          <TeamMemberPicker id="openWaiter" value={waiterId} onChange={setWaiterId} nobodyLabel="No waiter yet" />
        </Field>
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
              : "Needed to add food for the guests and for the bill. You can also add it later when adding food."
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
        <Button
          size="lg"
          className="min-h-touchxl w-full"
          disabled={busy || (!!customerPhone.trim() && !isPakistaniMobile(customerPhone))}
          onClick={() => void submitOpen()}
        >
          {busy ? "Opening…" : "Open table"}
        </Button>
      </Dialog>
    </div>
  );
}

export function SessionDetailPage() {
  const queryClient = useQueryClient();
  const { can, canInBranch } = usePermissions();
  const { sessionId: id = "" } = useParams();
  const detail = useQuery({
    queryKey: ["orders", "table-sessions", "detail", id],
    queryFn: () => tablesApi.get(id),
    refetchInterval: visibleRefetchInterval(30_000),
  });
  const branchId = detail.data?.session.branchId ?? "";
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
  const [guestName, setGuestName] = useState("");
  const [guestPhone, setGuestPhone] = useState("");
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
  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setErr(null);
    setMsg(null);
    try {
      await fn();
      setMsg(ok);
      await refresh();
    } catch (e) {
      setErr(problemMessage(e));
    }
  };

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
  // Every session order needs a guest name AND mobile (from the session
  // or supplied here) — the backend funnel refuses either missing.
  const guestPhoneOk =
    (!needsGuestPhone || isPakistaniMobile(guestPhone)) &&
    (!needsGuestName || guestName.trim().length > 0);
  const canUpdateHere = canInBranch(PERM.ordersUpdate, session.branchId);
  const canCreateHere = canInBranch(PERM.ordersCreate, session.branchId);
  const discProblem = can(PERM.ordersDiscount)
    ? discountProblem(discountType, discountValue, discountReason, pendingLine ? (pendingLine.unitPrice ?? 0) * pendingLine.quantity : Number.MAX_SAFE_INTEGER)
    : null;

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
      <Link to="/app/tables" className="mb-2 inline-flex min-h-touch sm:min-h-[38px] items-center font-semibold text-brand">
        ← All tables
      </Link>
      <PageHeader
        title={
          session.tableName
            ? `Dine-in · ${session.tableName} — bill`
            : table
              ? `${table.name} — bill`
              : "Table bill"
        }
        subtitle={`${status === "BillRequested" ? "Bill asked" : status === "Open" ? "Eating" : status} · opened ${formatDateTime(session.openedAtUtc)}${session.expiresAtUtc && isLive ? ` · open until ${formatDateTime(session.expiresAtUtc)}` : ""}${session.customerName ? ` · ${session.customerName}` : ""}`}
      />
      {msg ? <div className="mb-4"><SuccessNote>{msg}</SuccessNote></div> : null}
      {err ? <div className="mb-4"><ErrorState message={err} /></div> : null}
      <div className="grid gap-4 lg:grid-cols-2">
        <section className="rounded-card border border-line bg-surface p-4" aria-label="Running bill">
          <h2 className="mb-3 text-base font-semibold">Running bill</h2>
          <p className="mb-2 text-sm text-muted">
            Every round — ordered by the guests or by staff — is on this one bill.
          </p>
          <ul className="divide-y divide-line">
            {bill.orders.map((o) => {
              const oStatus = enumName(o.status, ORDER_STATUS);
              const excluded = oStatus === "Cancelled" || oStatus === "Rejected";
              return (
                <li key={o.orderId} className="flex items-center justify-between py-2">
                  <Link to={`/app/orders/${o.orderId}`} className="font-medium text-brand">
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

          {isLive && canUpdateHere ? (
            <div className="mt-4 flex flex-wrap gap-2">
              {status === "Open" ? (
                <Button
                  variant="outline"
                  size="lg"
                  className="min-h-touchxl"
                  onClick={() => void run(() => tablesApi.requestBill(session.id), "Bill marked as asked for. Guests can still see their bill; new QR orders stop until the table is settled.")}
                >
                  Guests asked for the bill
                </Button>
              ) : null}
              <Button
                size="lg"
                className="min-h-touchxl"
                onClick={() => void run(() => tablesApi.close(session.id, session.concurrencyStamp), "Table closed. It is free for the next guests.")}
                disabled={blockers.length > 0}
              >
                Close table
              </Button>
              <Button
                variant="ghost"
                disabled={bill.orders.some((o) => {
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
                  <p>Payments are taken per order in cash — with the waiter, or at the counter.</p>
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
                onClick={() => void run(() => tablesApi.assignWaiter(session.id, waiterValue || null), "Waiter updated.")}
              >
                Save waiter
              </Button>
            </div>
          ) : null}
        </section>

        {status === "BillRequested" ? (
          <section className="rounded-card border border-line bg-surface p-4" aria-label="Add food">
            <h2 className="mb-2 text-base font-semibold">Bill asked</h2>
            <p className="text-sm text-muted">
              No more food can be added to this table. Take payment for each order, then close
              the table to finish.
            </p>
          </section>
        ) : status === "Open" && canCreateHere && canReadCatalog ? (
          <section className="rounded-card border border-line bg-surface p-4" aria-label="Add food">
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
                  This table was opened without the guest&apos;s{" "}
                  {needsGuestName && needsGuestPhone ? "name and mobile" : needsGuestName ? "name" : "mobile"}.
                  An order needs both — write {needsGuestName && needsGuestPhone ? "them" : "it"} here
                  and it will be used for food you add.
                </p>
                {needsGuestName ? (
                  <Field label="Guest name" htmlFor="guestName">
                    <Input id="guestName" value={guestName} maxLength={160} onChange={(e) => setGuestName(e.target.value)} />
                  </Field>
                ) : null}
                {needsGuestPhone ? (
                  <Field
                    label="Guest mobile"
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
                    <Input id="sessDiscValue" type="number" inputMode="decimal" min="0" value={discountValue} onChange={(e) => setDiscountValue(e.target.value)} disabled={discountType === "0"} />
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
                    Write the guest {needsGuestName && needsGuestPhone ? "name and mobile" : needsGuestName ? "name" : "mobile"} above to add food.
                  </p>
                ) : null}
                {menuItems.length === 0 ? (
                  <p className="text-sm text-muted">No dine-in food matches. Check the menu is published for dine-in.</p>
                ) : null}
                <p className="mt-3 text-xs text-muted">Tap Add to choose size, extras, quantity and a note.</p>
              </>
            )}
          </section>
        ) : status === "Open" && canCreateHere && !canReadCatalog ? (
          <section className="rounded-card border border-line bg-surface p-4" aria-label="Add food">
            <h2 className="mb-2 text-base font-semibold">Add food to this table</h2>
            <p className="text-sm text-muted">
              Your access does not include reading the menu, so food cannot be added from here.
              Guests can still order from the table QR code. Ask the owner or manager to complete
              your access.
            </p>
          </section>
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
      <Dialog open={cancelOpen} onClose={() => setCancelOpen(false)} title="Cancel this table?">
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
                () => tablesApi.cancel(session.id, cancelReason.trim(), session.concurrencyStamp),
                "Table cancelled. It is free again.",
              );
            }}
          >
            Cancel table
          </Button>
        </div>
      </Dialog>
    </div>
  );
}

export default TablesPage;
