import { useState } from "react";
import { PERM } from "@/lib/permissions";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Textarea } from "@/components/ui/input";
import { Switch, SkeletonPage } from "@/components/ui/misc";
import { Field, PageHeader, ErrorState, EmptyState, SuccessNote, problemMessage } from "@/components/shared";
import { DetailPane, MasterDetail, masterDetailSelection } from "@/components/shared/PageTemplates";
import { cn } from "@/lib/utils";
import { formatDate, formatDateTime, pkr } from "@/lib/format";
import { OrderStatusBadge } from "@/components/shared/StatusBadge";
import { usePermissions } from "@/lib/auth/useSession";
import { customersApi } from "./api";
import type { OrderSummary } from "@/features/orders/api";
import type { CustomerAddress } from "./api";

/**
 * Who may see the customer book. The server enforces this same rule:
 * "see orders" (orders.view) AND (billing.view OR tenants.members.read),
 * all at whole-business scope — in practice the owner, managers and
 * cashiers (cashiers pass via billing.view), not every waiter/kitchen
 * job that can see orders. This gate mirrors the server exactly.
 */
export function canSeeCustomers(
  canTenant: (permission: string) => boolean,
): boolean {
  return (
    canTenant(PERM.ordersView) &&
    (canTenant(PERM.billingView) || canTenant(PERM.tenantsMembersRead))
  );
}

const CUSTOMERS_GATE_COPY =
  "The customer book is shown only to the owner, managers and cashiers, because it holds customer names, phone numbers and addresses. Your job can see orders, but not this list. Ask the owner or a manager if you need a customer's details.";

export function CustomersPage() {
  const { canTenant } = usePermissions();
  const allowed = canSeeCustomers(canTenant);
  // Filters + master–detail selection live in the URL, so Back and
  // refresh restore the exact list view (canonical detail route
  // /app/customers/:id unchanged; phone taps navigate straight there).
  const [params, setParams] = useSearchParams();
  const search = params.get("search") ?? "";
  const page = Math.max(1, Number(params.get("page") ?? 1) || 1);
  const setSearch = (value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set("search", value);
    else next.delete("search");
    next.delete("page");
    setParams(next, { replace: true });
  };
  const setPage = (nextPage: number) => {
    const next = new URLSearchParams(params);
    if (nextPage > 1) next.set("page", String(nextPage));
    else next.delete("page");
    setParams(next, { replace: true });
  };
  const selectedCustomerId = params.get("customer");
  // Selection pushes with scroll preserved; Close replaces so Back
  // after Close does not reopen the pane (shell review F-3).
  const selectCustomer = (id: string | null) => {
    const { next, options } = masterDetailSelection(params, "customer", id);
    setParams(next, options);
  };
  const customers = useQuery({
    queryKey: ["orders", "customers", search, page],
    queryFn: () => customersApi.list(search, page),
    enabled: allowed,
  });
  if (!allowed)
    return (
      <div>
        <PageHeader title="Customers" />
        <EmptyState title="Customers are for the owner, managers and cashiers" body={CUSTOMERS_GATE_COPY} />
      </div>
    );
  return (
    <div>
      <PageHeader title="Customers" subtitle="People who have ordered from you. Shown only to the owner, managers and cashiers." />
      <div className="relative mb-4">
        <Search className="absolute start-3 top-3 h-5 w-5 text-muted" aria-hidden />
        <Input
          type="search"
          inputMode="search"
          autoComplete="off"
          aria-label="Search customers"
          placeholder="Search by name or phone…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="min-h-touch sm:min-h-[38px] ps-10"
        />
      </div>
      {customers.isLoading ? <SkeletonPage /> : null}
      {customers.isError ? <ErrorState message={problemMessage(customers.error)} onRetry={() => void customers.refetch()} /> : null}
      {customers.data && customers.data.items.length === 0 ? (
        <EmptyState
          title={search.trim() ? "No customer matches" : "No customers yet"}
          body={search.trim() ? "Try a different name or phone number." : "Customers appear here after their first order."}
        />
      ) : null}
      <MasterDetail
        pane={(() => {
          const c = (customers.data?.items ?? []).find((x) => x.id === selectedCustomerId);
          if (!selectedCustomerId) return null;
          return (
            <DetailPane title={c?.displayName ?? "Customer"} onClose={() => selectCustomer(null)}>
              {c ? (
                <>
                  <p className="text-sm text-muted">
                    <bdi>{c.normalizedPhone}</bdi> · {c.orderCount} orders · last {formatDate(c.lastOrderAtUtc)}
                    {c.hasNotes ? " · Has notes" : ""}
                  </p>
                </>
              ) : (
                <p className="text-sm text-muted">This customer is not on the current page of the list.</p>
              )}
              <Link
                to={`/app/customers/${selectedCustomerId}`}
                className="mt-3 inline-flex min-h-touch items-center rounded-control bg-brand px-4 text-sm font-semibold text-on-brand"
              >
                Open full customer
              </Link>
            </DetailPane>
          );
        })()}
        list={
          <>
      <ul className="space-y-2">
        {(customers.data?.items ?? []).map((c) => (
          <li key={c.id}>
            <Link
              to={`/app/customers/${c.id}`}
              aria-current={c.id === selectedCustomerId ? "true" : undefined}
              onClick={(e) => {
                if (window.matchMedia("(min-width: 1280px)").matches && !e.metaKey && !e.ctrlKey) {
                  e.preventDefault();
                  selectCustomer(c.id);
                }
              }}
              className={cn(
                "flex flex-wrap items-center justify-between gap-2 rounded-card border border-line bg-surface p-3",
                c.id === selectedCustomerId && "border-brand ring-1 ring-brand",
              )}
            >
              <span>
                <span className="font-semibold">{c.displayName}</span>{" "}
                <bdi className="text-sm text-muted">{c.normalizedPhone}</bdi>
                {c.hasNotes ? <span className="ms-2 text-sm text-warning">Has notes</span> : null}
              </span>
              <span className="text-sm text-muted">
                {c.orderCount} orders · last {formatDate(c.lastOrderAtUtc)}
              </span>
            </Link>
          </li>
        ))}
      </ul>
      {customers.data && customers.data.totalCount > 30 ? (
        <div className="mt-4 flex items-center justify-between">
          <Button variant="outline" className="min-h-touch sm:min-h-[38px]" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button>
          <span className="text-base text-muted" role="status">
            Showing {(page - 1) * 30 + 1}–{(page - 1) * 30 + customers.data.items.length} of{" "}
            {customers.data.totalCount} customers · page {page} of{" "}
            {Math.ceil(customers.data.totalCount / 30)}
          </span>
          <Button variant="outline" className="min-h-touch sm:min-h-[38px]" disabled={page * 30 >= customers.data.totalCount} onClick={() => setPage(page + 1)}>Next</Button>
        </div>
      ) : null}
          </>
        }
      />
    </div>
  );
}

export function CustomerDetailPage() {
  const { id = "" } = useParams();
  const queryClient = useQueryClient();
  const { canTenant } = usePermissions();
  const allowed = canSeeCustomers(canTenant);
  // Customer writes are whole-business only on the server (tenant-scope
  // orders.update): a branch-only grant must not offer edits that 403.
  const canEdit = canTenant(PERM.ordersUpdate);
  const customer = useQuery({
    queryKey: ["orders", "customers", id],
    queryFn: () => customersApi.get(id),
    enabled: allowed,
  });
  const [ordersPage, setOrdersPage] = useState(1);
  const orders = useQuery({
    queryKey: ["orders", "customers", id, "orders", ordersPage],
    queryFn: () => customersApi.orders(id, ordersPage),
    enabled: allowed,
  });
  const [notes, setNotes] = useState<string | null>(null);
  const [prefs, setPrefs] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [newAddress, setNewAddress] = useState("");
  const [newInstructions, setNewInstructions] = useState("");
  const [newDefault, setNewDefault] = useState(false);
  const [editing, setEditing] = useState<CustomerAddress | null>(null);
  const [editText, setEditText] = useState("");
  const [editInstructions, setEditInstructions] = useState("");
  const [editDefault, setEditDefault] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);

  if (!allowed)
    return (
      <div>
        <PageHeader title="Customer" />
        <EmptyState title="Customers are for the owner, managers and cashiers" body={CUSTOMERS_GATE_COPY} />
      </div>
    );
  if (customer.isLoading) return <SkeletonPage />;
  if (customer.isError || !customer.data)
    return <ErrorState message={problemMessage(customer.error)} onRetry={() => void customer.refetch()} />;
  const c = customer.data;
  const notesVal = notes ?? c.notes ?? "";
  const prefsVal = prefs ?? c.preferences ?? "";

  const save = async () => {
    setErr(null);
    setMsg(null);
    try {
      await customersApi.update(id, {
        notes: notesVal || null,
        preferences: prefsVal || null,
        expectedConcurrencyStamp: c.concurrencyStamp,
      });
      setMsg("Saved.");
      await queryClient.invalidateQueries({ queryKey: ["orders", "customers", id] });
    } catch (e) {
      setErr(problemMessage(e));
    }
  };

  return (
    <div>
      <Link to="/app/customers" className="mb-2 inline-flex min-h-touch sm:min-h-[38px] items-center gap-1 font-semibold text-brand">
        <ArrowLeft className="h-5 w-5" aria-hidden /> All customers
      </Link>
      <PageHeader
        title={c.displayName}
        subtitle={`${c.normalizedPhone} · ${c.orderCount} orders · first order ${formatDate(c.firstOrderAtUtc)} · last order ${formatDate(c.lastOrderAtUtc)}`}
      />
      {msg ? <div className="mb-4"><SuccessNote>{msg}</SuccessNote></div> : null}
      {err ? <div className="mb-4"><ErrorState message={err} /></div> : null}
      <div className="grid gap-4 lg:grid-cols-2">
        <section className="rounded-card border border-line bg-surface p-4" aria-label="Notes">
          <h2 className="mb-3 text-base font-semibold">Notes for your team</h2>
          <Field label="Notes" htmlFor="cNotes" optional helper="Only your team sees these.">
            <Textarea id="cNotes" value={notesVal} maxLength={1000} onChange={(e) => setNotes(e.target.value)} disabled={!canEdit} />
          </Field>
          <Field label="What they like" htmlFor="cPrefs" optional helper="For example: less spicy, extra raita.">
            <Textarea id="cPrefs" value={prefsVal} maxLength={1000} onChange={(e) => setPrefs(e.target.value)} disabled={!canEdit} />
          </Field>
          {canEdit ? (
            <Button className="min-h-touch sm:min-h-[38px]" onClick={() => void save()}>Save notes</Button>
          ) : (
            <p className="text-base text-muted" role="note">
              You can read these notes, but your job does not include changing them.
            </p>
          )}

          <h3 className="mb-2 mt-6 font-semibold">Saved addresses</h3>
          <ul className="space-y-2">
            {c.addresses.map((a) => (
              <li key={a.id} className="rounded-control border border-line px-3 py-2 text-base">
                {a.addressText}
                {a.isDefault ? <span className="ms-2 font-semibold text-brand">Usual address</span> : null}
                {a.deliveryInstructions ? <span className="block text-muted">{a.deliveryInstructions}</span> : null}
                {canEdit && editing?.id !== a.id ? (
                  <span className="mt-1 flex flex-wrap gap-1">
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        setEditing(a);
                        setEditText(a.addressText);
                        setEditInstructions(a.deliveryInstructions ?? "");
                        setEditDefault(a.isDefault);
                        setConfirmDelete(null);
                      }}
                    >
                      Edit
                    </Button>
                    {!a.isDefault ? (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() =>
                          void customersApi
                            .updateAddress(id, a.id, {
                              addressText: a.addressText,
                              deliveryInstructions: a.deliveryInstructions ?? null,
                              isDefault: true,
                              expectedConcurrencyStamp: a.concurrencyStamp,
                            })
                            .then(() => queryClient.invalidateQueries({ queryKey: ["orders", "customers", id] }))
                            .catch((e: unknown) => setErr(problemMessage(e)))
                        }
                      >
                        Make usual address
                      </Button>
                    ) : null}
                    {confirmDelete === a.id ? (
                      <>
                        <span className="self-center font-medium text-warning">Remove this address?</span>
                        <Button
                          size="sm"
                          variant="destructive"
                          onClick={() =>
                            void customersApi
                              .deleteAddress(id, a.id)
                              .then(() => queryClient.invalidateQueries({ queryKey: ["orders", "customers", id] }))
                              .catch((e: unknown) => setErr(problemMessage(e)))
                          }
                        >
                          Yes, remove
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => setConfirmDelete(null)}>
                          Keep it
                        </Button>
                      </>
                    ) : (
                      <Button size="sm" variant="ghost" onClick={() => setConfirmDelete(a.id)}>
                        Remove
                      </Button>
                    )}
                  </span>
                ) : null}
                {canEdit && editing?.id === a.id ? (
                  <div className="mt-2">
                    <Field label="Address" htmlFor={`editAddr-${a.id}`}>
                      <Textarea id={`editAddr-${a.id}`} value={editText} maxLength={1000} onChange={(e) => setEditText(e.target.value)}  disabled={!canEdit} />
                    </Field>
                    <Field label="Delivery instructions" htmlFor={`editInstr-${a.id}`} optional>
                      <Input id={`editInstr-${a.id}`} value={editInstructions} maxLength={1000} onChange={(e) => setEditInstructions(e.target.value)}  disabled={!canEdit} />
                    </Field>
                    <Switch checked={editDefault} onChange={setEditDefault} label="This is their usual address"  disabled={!canEdit} />
                    <div className="mt-2 flex gap-2">
                      <Button
                        size="sm"
                        disabled={!editText.trim()}
                        onClick={() =>
                          void customersApi
                            .updateAddress(id, a.id, {
                              addressText: editText.trim(),
                              deliveryInstructions: editInstructions.trim() || null,
                              isDefault: editDefault,
                              expectedConcurrencyStamp: a.concurrencyStamp,
                            })
                            .then(async () => {
                              setEditing(null);
                              setMsg("Address saved.");
                              await queryClient.invalidateQueries({ queryKey: ["orders", "customers", id] });
                            })
                            .catch((e: unknown) => setErr(problemMessage(e)))
                        }
                      >
                        Save address
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => setEditing(null)}>
                        Cancel
                      </Button>
                    </div>
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
          {canEdit ? (
            <div className="mt-3">
              <Field label="New address" htmlFor="cAddr">
                <Textarea id="cAddr" value={newAddress} maxLength={1000} onChange={(e) => setNewAddress(e.target.value)}  disabled={!canEdit} />
              </Field>
              <Field label="Delivery instructions" htmlFor="cInstr" optional>
                <Input id="cInstr" value={newInstructions} maxLength={1000} onChange={(e) => setNewInstructions(e.target.value)}  disabled={!canEdit} />
              </Field>
              <Switch checked={newDefault} onChange={setNewDefault} label="This is their usual address"  disabled={!canEdit} />
              <Button
                className="mt-2"
                variant="outline"
                disabled={!newAddress.trim()}
                onClick={() =>
                  void customersApi
                    .addAddress(id, { addressText: newAddress.trim(), deliveryInstructions: newInstructions || null, isDefault: newDefault })
                    .then(async () => {
                      setNewAddress("");
                      setNewInstructions("");
                      setNewDefault(false);
                      await queryClient.invalidateQueries({ queryKey: ["orders", "customers", id] });
                    })
                    .catch((e: unknown) => setErr(problemMessage(e)))
                }
              >
                Add address
              </Button>
            </div>
          ) : null}
        </section>

        <section className="rounded-card border border-line bg-surface p-4" aria-label="Order history">
          <h2 className="mb-3 text-base font-semibold">Their orders</h2>
          <ul className="space-y-2">
            {((orders.data?.items ?? []) as OrderSummary[]).map((o) => (
              <li key={o.id}>
                <Link to={`/app/orders/${o.id}`} className="flex items-center justify-between rounded-control border border-line px-3 py-2">
                  <span>
                    Order <bdi className="font-semibold">{o.orderNumber}</bdi>{" "}
                    <span className="ms-1 inline-flex align-middle"><OrderStatusBadge status={o.status} /></span>{" "}
                    <span className="text-sm text-muted">{formatDateTime(o.createdAtUtc)}</span>
                  </span>
                  <bdi className="font-semibold">{pkr(o.total)}</bdi>
                </Link>
              </li>
            ))}
          </ul>
          {orders.isError ? <ErrorState message={problemMessage(orders.error)} onRetry={() => void orders.refetch()} /> : null}
          {orders.data && orders.data.items.length === 0 ? <p className="text-sm text-muted">No orders found.</p> : null}
          {orders.data && orders.data.totalCount > 20 ? (
            <div className="mt-4 flex items-center justify-between">
              <Button variant="outline" disabled={ordersPage <= 1} onClick={() => setOrdersPage((p) => p - 1)}>Previous</Button>
              <span className="text-base text-muted" role="status">
                Showing {(ordersPage - 1) * 20 + 1}–
                {(ordersPage - 1) * 20 + orders.data.items.length} of {orders.data.totalCount}{" "}
                orders
              </span>
              <Button variant="outline" disabled={ordersPage * 20 >= orders.data.totalCount} onClick={() => setOrdersPage((p) => p + 1)}>Next</Button>
            </div>
          ) : null}
        </section>
      </div>
    </div>
  );
}

export default CustomersPage;
