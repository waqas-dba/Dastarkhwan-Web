import { useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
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
import { SESSION_STATUS } from "@/lib/enums";
import { usePermissions, useTenantSession } from "@/lib/auth/useSession";
import { TeamMemberPicker } from "@/components/shared/TeamMemberPicker";
import { storeApi } from "@/features/store-admin/api";
import { catalogApi } from "@/features/catalog/api";
import { newIdempotencyKey } from "@/lib/idempotency";
import { tablesApi, type BranchTableDto, type TableSession } from "./api";
import {
  TABLE_STATE_LABEL,
  groupTablesBySection,
  isLiveSession,
  sessionPath,
  tableState,
  visibleInMyTables,
  type TableState,
} from "./model";
import { TableSetup } from "./TableSetup";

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
  const { can } = usePermissions();
  const { user } = useTenantSession();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  // Backend enforcement today: branch/table/section reads need store.view,
  // table setup needs store.manage, sessions need orders.*. tables.view /
  // tables.manage gate only the nav — no endpoint enforces them. A Waiter
  // or Manager template holds neither store.view nor catalog.view, so we
  // must not fire those calls for them; the floor appears automatically
  // once their role is given store.view.
  const canReadStore = can("store.view") || can("store.manage");
  const canManageTables = can("store.manage");
  // Permission-true UI (owner directive 2026-12-10): visibility is driven
  // by backend-reported permissions only — never role names. Floor staff
  // are simply users without table-management permission.
  const isFloorStaff = !canManageTables;

  const branches = useQuery({
    queryKey: ["store", "branches"],
    queryFn: storeApi.listBranches,
    enabled: canReadStore,
  });
  const store = useQuery({
    queryKey: ["store"],
    queryFn: storeApi.getStore,
    enabled: canReadStore,
  });
  const [branchId, setBranchId] = useState("");
  const activeBranch = branchId || branches.data?.items[0]?.id || "";
  const activeBranchName =
    branches.data?.items.find((b) => b.id === activeBranch)?.name ?? "";

  const sessions = useQuery({
    queryKey: ["orders", "table-sessions", activeBranch],
    queryFn: () => tablesApi.list(activeBranch),
    enabled: !!activeBranch && can("orders.view"),
    refetchInterval: 30_000,
  });
  const tables = useQuery({
    queryKey: ["store", "tables", activeBranch],
    queryFn: () => tablesApi.listTables(activeBranch),
    enabled: !!activeBranch && canReadStore,
    refetchInterval: 30_000,
  });
  const sections = useQuery({
    queryKey: ["store", "sections", activeBranch],
    queryFn: () => tablesApi.listSections(activeBranch),
    enabled: !!activeBranch && canReadStore,
  });

  const [view, setView] = useState<"mine" | "all" | null>(null);
  const effectiveView = view ?? (isFloorStaff ? "mine" : "all");

  const liveByTable = useMemo(() => {
    const map = new Map<string, TableSession>();
    for (const s of sessions.data?.items ?? []) {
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

      {!canReadStore ? null : (
        <>
          <div className="mb-4 flex flex-wrap items-center gap-3">
            {(branches.data?.items.length ?? 0) > 1 ? (
              <div className="w-56">
                <Select aria-label="Branch" value={activeBranch} onChange={(e) => setBranchId(e.target.value)}>
                  {(branches.data?.items ?? []).map((b) => (
                    <option key={b.id} value={b.id}>{b.name}</option>
                  ))}
                </Select>
              </div>
            ) : activeBranchName ? (
              <p className="font-semibold text-ink">{activeBranchName}</p>
            ) : null}
            <div className="ms-auto flex rounded-lg border border-line bg-surface p-1" role="group" aria-label="Which tables to show">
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
                canManageTables
                  ? "Add your tables below — it takes one minute — then print a QR code for each table."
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
                        <p className="text-lg font-bold text-ink">{table.name}</p>
                        <Badge tone={STATE_TONE[state]}>{TABLE_STATE_LABEL[state]}</Badge>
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
                        </p>
                      ) : null}
                    </>
                  );
                  return (
                    <li key={table.id}>
                      {session ? (
                        <Link
                          to={sessionPath(session.id)}
                          className={`block min-h-touch rounded-xl border-2 bg-surface p-4 ${STATE_CARD[state]}`}
                          aria-label={`${table.name}, ${TABLE_STATE_LABEL[state]}. Open its bill.`}
                        >
                          {card}
                        </Link>
                      ) : (
                        <div className={`rounded-xl border-2 bg-surface p-4 ${STATE_CARD[state]}`}>
                          {card}
                          {state === "free" && can("orders.create") ? (
                            <Button size="sm" className="mt-3" onClick={() => startOpen(table)}>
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

          {canManageTables && activeBranch ? (
            <TableSetup
              branchId={activeBranch}
              storeName={store.data?.name ?? activeBranchName ?? "Our shop"}
              sections={sections.data ?? []}
              tables={tables.data ?? []}
              onChanged={refreshFloor}
            />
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
          <Input id="openName" value={customerName} onChange={(e) => setCustomerName(e.target.value)} />
        </Field>
        <Field label="Guest mobile" htmlFor="openPhone" optional>
          <Input
            id="openPhone"
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            value={customerPhone}
            onChange={(e) => setCustomerPhone(e.target.value)}
          />
        </Field>
        <Button className="w-full" disabled={busy} onClick={() => void submitOpen()}>
          {busy ? "Opening…" : "Open table"}
        </Button>
      </Dialog>
    </div>
  );
}

export function SessionDetailPage() {
  const queryClient = useQueryClient();
  const { can } = usePermissions();
  const { sessionId: id = "" } = useParams();
  const detail = useQuery({
    queryKey: ["orders", "table-sessions", "detail", id],
    queryFn: () => tablesApi.get(id),
    refetchInterval: 30_000,
  });
  const branchId = detail.data?.session.branchId ?? "";
  // Table name needs the store table list (store.view); without it the bill
  // still works and is simply titled "Table bill".
  const canReadStore = can("store.view") || can("store.manage");
  const tables = useQuery({
    queryKey: ["store", "tables", branchId],
    queryFn: () => tablesApi.listTables(branchId),
    enabled: !!branchId && canReadStore,
  });
  // Staff add-food reads the catalog menu (catalog.view). Waiter/Manager
  // templates do not hold it today, so do not fire the call for them.
  const canReadCatalog = can("catalog.view");
  const defaultMenu = useQuery({
    queryKey: ["catalog", "menus", "default"],
    queryFn: catalogApi.getDefaultMenu,
    enabled: canReadCatalog,
  });
  const menu = useQuery({
    queryKey: ["catalog", "menu", defaultMenu.data?.id],
    queryFn: () => catalogApi.getMenu(defaultMenu.data!.id),
    enabled: canReadCatalog && !!defaultMenu.data,
  });

  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [waiterId, setWaiterId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState("");
  const idem = useRef<string>(newIdempotencyKey());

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
  const isOpen = status === "Open" || status === "BillRequested";
  const serviceCharge = bill.serviceChargeAmount ?? 0;
  const menuItems = (menu.data?.items ?? []).filter(
    (i) =>
      i.isAvailable &&
      i.productIsActive &&
      i.dineIn &&
      i.resolvedPrice != null &&
      i.productName.toLowerCase().includes(search.trim().toLowerCase()),
  );

  return (
    <div>
      <Link to="/app/tables" className="mb-2 inline-flex min-h-touch items-center font-semibold text-brand">
        ← All tables
      </Link>
      <PageHeader
        title={table ? `${table.name} — bill` : "Table bill"}
        subtitle={`${status === "BillRequested" ? "Bill asked" : status === "Open" ? "Eating" : status} · opened ${formatDateTime(session.openedAtUtc)}${session.customerName ? ` · ${session.customerName}` : ""}`}
      />
      {msg ? <div className="mb-4"><SuccessNote>{msg}</SuccessNote></div> : null}
      {err ? <div className="mb-4"><ErrorState message={err} /></div> : null}
      <div className="grid gap-4 lg:grid-cols-2">
        <section className="rounded-xl border border-line bg-surface p-5" aria-label="Running bill">
          <h2 className="mb-3 text-lg font-semibold">Running bill</h2>
          <p className="mb-2 text-sm text-muted">
            Every round — ordered by the guests or by staff — is on this one bill.
          </p>
          <ul className="divide-y divide-line">
            {bill.orders.map((o) => (
              <li key={o.orderId} className="flex items-center justify-between py-2">
                <Link to={`/app/orders/${o.orderId}`} className="font-medium text-brand">
                  Order <bdi>{o.orderNumber}</bdi>
                </Link>
                <span>
                  {pkr(o.total)}{" "}
                  <span className="text-sm text-muted">
                    ({enumName(o.paymentStatus, ["Unpaid", "Pending", "Paid", "Failed", "Refunded"])})
                  </span>
                </span>
              </li>
            ))}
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
            <div className="flex justify-between text-lg font-bold"><dt>Total</dt><dd>{pkr(bill.total)}</dd></div>
            <div className="flex justify-between"><dt>Paid</dt><dd>{pkr(bill.amountPaid)}</dd></div>
            <div className="flex justify-between font-semibold"><dt>Still to pay</dt><dd>{pkr(bill.outstandingAmount)}</dd></div>
          </dl>

          {isOpen && can("orders.update") ? (
            <div className="mt-4 flex flex-wrap gap-2">
              {status === "Open" ? (
                <Button
                  variant="outline"
                  onClick={() => void run(() => tablesApi.requestBill(session.id), "Bill marked as asked for. Guests can still see their bill; new QR orders stop until the table is settled.")}
                >
                  Guests asked for the bill
                </Button>
              ) : null}
              <Button
                onClick={() => void run(() => tablesApi.close(session.id, session.concurrencyStamp), "Table closed. It is free for the next guests.")}
                disabled={bill.outstandingAmount > 0}
              >
                Close table
              </Button>
              <Button variant="ghost" onClick={() => setCancelOpen(true)}>
                Cancel table
              </Button>
              {bill.outstandingAmount > 0 ? (
                <p className="w-full text-sm text-warning">
                  The bill must be fully paid before the table can close. Open each order
                  above to take its payment (cash or card with the waiter, or at the counter).
                </p>
              ) : null}
            </div>
          ) : null}

          {isOpen && can("orders.update") ? (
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

        {isOpen && can("orders.create") && canReadCatalog ? (
          <section className="rounded-xl border border-line bg-surface p-5" aria-label="Add food">
            <h2 className="mb-3 text-lg font-semibold">Add food to this table</h2>
            {menu.isLoading || defaultMenu.isLoading ? (
              <p role="status" className="text-sm text-muted">Loading the menu…</p>
            ) : menu.isError || defaultMenu.isError ? (
              <ErrorState
                message="The menu could not load."
                onRetry={() => {
                  void defaultMenu.refetch();
                  void menu.refetch();
                }}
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
                    <li key={item.id} className="flex items-center justify-between gap-2 rounded-lg border border-line px-3 py-2">
                      <span>
                        {item.productName}{" "}
                        <span className="text-sm text-muted">{pkr(item.resolvedPrice ?? 0)}</span>
                      </span>
                      <Button
                        size="sm"
                        onClick={() =>
                          void run(async () => {
                            await tablesApi.addOrder(session.id, {
                              lines: [{ menuItemId: item.id, variantId: null, modifierIds: [], quantity: 1, notes: null }],
                              idempotencyKey: idem.current,
                              customerName: session.customerName ?? null,
                              customerPhone: session.customerPhone ?? null,
                              notes: null,
                              discountType: 0,
                              discountValue: null,
                              discountReason: null,
                            });
                            idem.current = newIdempotencyKey();
                          }, `${item.productName} added to the table's bill.`)
                        }
                      >
                        Add
                      </Button>
                    </li>
                  ))}
                </ul>
                {menuItems.length === 0 ? (
                  <p className="text-sm text-muted">No dine-in food matches. Check the menu is published for dine-in.</p>
                ) : null}
              </>
            )}
          </section>
        ) : null}
      </div>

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
