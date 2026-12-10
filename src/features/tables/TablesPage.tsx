import { useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { Dialog } from "@/components/ui/dialog";
import { SkeletonPage } from "@/components/ui/misc";
import { Field, PageHeader, ErrorState, EmptyState, SuccessNote, problemMessage } from "@/components/shared";
import { formatDateTime, pkr } from "@/lib/format";
import { enumName } from "@/lib/utils";
import { SESSION_STATUS } from "@/lib/enums";
import { usePermissions } from "@/lib/auth/useSession";
import { TeamMemberPicker } from "@/components/shared/TeamMemberPicker";
import { storeApi } from "@/features/store-admin/api";
import { catalogApi } from "@/features/catalog/api";
import { newIdempotencyKey } from "@/lib/idempotency";
import { tablesApi } from "./api";

export function TablesPage() {
  const { can } = usePermissions();
  const branches = useQuery({ queryKey: ["store", "branches"], queryFn: storeApi.listBranches });
  const [branchId, setBranchId] = useState("");
  const activeBranch = branchId || branches.data?.items[0]?.id || "";
  const sessions = useQuery({
    queryKey: ["orders", "table-sessions", activeBranch],
    queryFn: () => tablesApi.list(activeBranch),
    enabled: !!activeBranch,
    refetchInterval: 30_000,
  });
  const tables = useQuery({
    queryKey: ["store", "tables", activeBranch],
    queryFn: () => storeApi.listTables(activeBranch),
    enabled: !!activeBranch,
  });
  const [openDialog, setOpenDialog] = useState(false);
  const [tableId, setTableId] = useState("");
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const queryClient = useQueryClient();

  return (
    <div>
      <PageHeader
        title="Tables"
        subtitle="Open a table when guests sit down. They can order from the table's QR code, or you can add food for them."
        action={
          can("orders.create") ? (
            <Button onClick={() => setOpenDialog(true)}>
              <Plus className="h-5 w-5" aria-hidden /> Open a table
            </Button>
          ) : undefined
        }
      />
      <div className="mb-4 max-w-xs">
        <Select aria-label="Branch" value={activeBranch} onChange={(e) => setBranchId(e.target.value)}>
          {(branches.data?.items ?? []).map((b) => (
            <option key={b.id} value={b.id}>{b.name}</option>
          ))}
        </Select>
      </div>
      {err ? <div className="mb-4"><ErrorState message={err} /></div> : null}
      {sessions.isLoading ? <SkeletonPage /> : null}
      {sessions.isError ? <ErrorState message={problemMessage(sessions.error)} onRetry={() => void sessions.refetch()} /> : null}
      {sessions.data && sessions.data.items.length === 0 ? (
        <EmptyState title="No tables are open" body="Open a table when guests arrive." />
      ) : null}
      <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {(sessions.data?.items ?? []).map((s) => {
          const table = (tables.data ?? []).find((t) => t.id === s.tableId);
          const status = enumName(s.status, SESSION_STATUS);
          return (
            <li key={s.id}>
              <Link to={`/app/tables/sessions/${s.id}`} className="block rounded-xl border border-line bg-surface p-4">
                <p className="text-lg font-bold">{table?.name ?? "Table"}</p>
                <p className="text-sm text-muted">
                  {status === "Open" ? "Open" : status === "BillRequested" ? "Bill asked for" : status} · since {formatDateTime(s.openedAtUtc)}
                </p>
                <p className="text-sm text-muted">{s.customerName ?? "Guests"}{s.expiresAtUtc ? ` · closes by itself at ${formatDateTime(s.expiresAtUtc)}` : ""}</p>
              </Link>
            </li>
          );
        })}
      </ul>

      <Dialog open={openDialog} onClose={() => setOpenDialog(false)} title="Open a table">
        <Field label="Table" htmlFor="openTable">
          <Select id="openTable" value={tableId} onChange={(e) => setTableId(e.target.value)}>
            <option value="">Choose a table…</option>
            {(tables.data ?? []).filter((t) => t.isActive).map((t) => (
              <option key={t.id} value={t.id}>{t.name}</option>
            ))}
          </Select>
        </Field>
        <Field label="Guest name" htmlFor="openName" optional>
          <Input id="openName" value={customerName} onChange={(e) => setCustomerName(e.target.value)} />
        </Field>
        <Field label="Guest mobile" htmlFor="openPhone" optional>
          <Input id="openPhone" type="tel" inputMode="tel" value={customerPhone} onChange={(e) => setCustomerPhone(e.target.value)} />
        </Field>
        <Button
          className="w-full"
          disabled={!tableId || !activeBranch}
          onClick={() =>
            void (async () => {
              setErr(null);
              try {
                await tablesApi.open({
                  branchId: activeBranch,
                  tableId,
                  waiterUserId: null,
                  customerName: customerName || null,
                  customerPhone: customerPhone || null,
                });
                setOpenDialog(false);
                await queryClient.invalidateQueries({ queryKey: ["orders", "table-sessions", activeBranch] });
              } catch (e) {
                setErr(problemMessage(e));
              }
            })()
          }
        >
          Open table
        </Button>
      </Dialog>
    </div>
  );
}

export function SessionDetailPage() {
  const queryClient = useQueryClient();
  const { can } = usePermissions();
  const { sessionId: id = "" } = useParams();
  const detail = useQuery({ queryKey: ["orders", "table-sessions", "detail", id], queryFn: () => tablesApi.get(id) });
  const defaultMenu = useQuery({ queryKey: ["catalog", "menus", "default"], queryFn: catalogApi.getDefaultMenu });
  const menu = useQuery({
    queryKey: ["catalog", "menu", defaultMenu.data?.id],
    queryFn: () => catalogApi.getMenu(defaultMenu.data!.id),
    enabled: !!defaultMenu.data,
  });
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [waiterId, setWaiterId] = useState<string | null>(null);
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
  // Waiter picker: untouched = keep showing the waiter already on the table.
  const waiterValue = waiterId ?? session.waiterUserId ?? "";
  const status = enumName(session.status, SESSION_STATUS);
  const isOpen = status === "Open" || status === "BillRequested";

  return (
    <div>
      <Link to="/app/tables" className="mb-2 inline-flex min-h-touch items-center font-semibold text-brand">
        ← All tables
      </Link>
      <PageHeader title="Table bill" subtitle={`Status: ${status === "BillRequested" ? "Bill asked for" : status} · opened ${formatDateTime(session.openedAtUtc)}`} />
      {msg ? <div className="mb-4"><SuccessNote>{msg}</SuccessNote></div> : null}
      {err ? <div className="mb-4"><ErrorState message={err} /></div> : null}
      <div className="grid gap-4 lg:grid-cols-2">
        <section className="rounded-xl border border-line bg-surface p-5" aria-label="Running bill">
          <h2 className="mb-3 text-lg font-semibold">Running bill</h2>
          <ul className="divide-y divide-line">
            {bill.orders.map((o) => (
              <li key={o.orderId} className="flex items-center justify-between py-2">
                <Link to={`/app/orders/${o.orderId}`} className="font-medium text-brand">
                  Order <bdi>{o.orderNumber}</bdi>
                </Link>
                <span>
                  {pkr(o.total)} <span className="text-sm text-muted">({enumName(o.paymentStatus, ["Unpaid", "Pending", "Paid", "Failed", "Refunded"])})</span>
                </span>
              </li>
            ))}
          </ul>
          {bill.orders.length === 0 ? <p className="text-sm text-muted">Nothing ordered yet.</p> : null}
          <dl className="mt-4 space-y-1 border-t border-line pt-3">
            <div className="flex justify-between"><dt>Items total</dt><dd>{pkr(bill.subtotal)}</dd></div>
            {bill.discountAmount > 0 ? <div className="flex justify-between"><dt>Discount</dt><dd>−{pkr(bill.discountAmount)}</dd></div> : null}
            {bill.taxAmount > 0 ? <div className="flex justify-between"><dt>Tax</dt><dd>{pkr(bill.taxAmount)}</dd></div> : null}
            <div className="flex justify-between text-lg font-bold"><dt>Total</dt><dd>{pkr(bill.total)}</dd></div>
            <div className="flex justify-between"><dt>Paid</dt><dd>{pkr(bill.amountPaid)}</dd></div>
            <div className="flex justify-between font-semibold"><dt>Still to pay</dt><dd>{pkr(bill.outstandingAmount)}</dd></div>
          </dl>
          {isOpen ? (
            <div className="mt-4 flex flex-wrap gap-2">
              {status === "Open" ? (
                <Button variant="outline" onClick={() => void run(() => tablesApi.requestBill(session.id), "Bill marked as asked for.")}>
                  Guests asked for the bill
                </Button>
              ) : null}
              <Button
                onClick={() => void run(() => tablesApi.close(session.id, session.concurrencyStamp), "Table closed.")}
                disabled={bill.outstandingAmount > 0}
              >
                Close table
              </Button>
              {bill.outstandingAmount > 0 ? <p className="w-full text-sm text-warning">The bill must be fully paid before the table can close. Open each order above to take its payment.</p> : null}
            </div>
          ) : null}
          {isOpen ? (
            <div className="mt-4">
              <Field label="Waiter" htmlFor="waiterId" optional helper="Pick one of your team members, or choose “No waiter”.">
                <TeamMemberPicker id="waiterId" value={waiterValue} onChange={setWaiterId} nobodyLabel="No waiter" />
              </Field>
              <Button variant="outline" onClick={() => void run(() => tablesApi.assignWaiter(session.id, waiterValue || null), "Waiter updated.")}>
                Save waiter
              </Button>
            </div>
          ) : null}
        </section>

        {isOpen && can("orders.create") ? (
          <section className="rounded-xl border border-line bg-surface p-5" aria-label="Add food">
            <h2 className="mb-3 text-lg font-semibold">Add food to this table</h2>
            <ul className="space-y-2">
              {(menu.data?.items ?? [])
                .filter((i) => i.isAvailable && i.productIsActive && i.resolvedPrice != null)
                .map((item) => (
                  <li key={item.id} className="flex items-center justify-between gap-2 rounded-lg border border-line px-3 py-2">
                    <span>{item.productName} <span className="text-sm text-muted">{pkr(item.resolvedPrice ?? 0)}</span></span>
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
                        }, "Added to the table's bill.")
                      }
                    >
                      Add
                    </Button>
                  </li>
                ))}
            </ul>
          </section>
        ) : null}
      </div>
    </div>
  );
}

export default TablesPage;
