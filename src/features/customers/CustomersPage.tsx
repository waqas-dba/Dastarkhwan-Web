import { useState } from "react";
import { PERM } from "@/lib/permissions";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Select, Textarea } from "@/components/ui/input";
import { Switch, SkeletonPage } from "@/components/ui/misc";
import { ConfirmDialog, Field, PageHeader, ErrorState, EmptyState, SuccessNote, problemMessage, FilterBar, FilterField, Pager, SectionCard } from "@/components/shared";
import { DetailPane, MasterDetail, masterDetailSelection } from "@/components/shared/PageTemplates";
import { cn } from "@/lib/utils";
import { formatDate, formatDateTime, pkr } from "@/lib/format";
import { FulfillmentBadge, OrderStatusBadge, PaymentStatusBadge } from "@/components/shared/StatusBadge";
import { usePermissions } from "@/lib/auth/useSession";
import { useBranch } from "@/lib/branch/BranchContext";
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

/** Scope line = list-query truth: only branch-only staff send a
 *  branchId; a tenant-wide query sends none, so the list is every
 *  branch even when the shell working branch names one. */
export function customersScope(
  isBranchOnly: boolean,
  branchName: string | undefined,
  /** J-05: the only branch's name for a single-branch shop — the scope
   *  line names it instead of saying "All branches". */
  singleBranchName?: string,
): string {
  if (isBranchOnly) return `Show branch: ${branchName ?? "your branch"}`;
  return singleBranchName
    ? `Show branch: ${singleBranchName}`
    : "Show branch: All branches";
}

const CUSTOMERS_GATE_COPY =
  "Ask the owner or a manager if you need a customer's details.";

export function CustomersPage() {
  const { can } = usePermissions();
  // MVP-09: branch staff (branch-scope orders.view + members.read) see
  // their branch's customers; the server narrows the list.
  const allowed = canSeeCustomers(can);
  const branchCtx = useBranch();
  const branchId = branchCtx.isBranchOnly
    ? (branchCtx.selectedBranchId ?? branchCtx.branches?.[0]?.branchId)
    : undefined;
  const scope = customersScope(
    branchCtx.isBranchOnly,
    branchId
      ? branchCtx.branches?.find((b) => b.branchId === branchId)?.name
      : undefined,
    branchCtx.branches?.length === 1 ? branchCtx.branches[0]?.name : undefined,
  );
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
    queryKey: ["orders", "customers", search, page, branchId ?? ""],
    queryFn: () => customersApi.list(search, page, branchId),
    enabled: allowed,
  });
  if (!allowed)
    return (
      <div>
        <PageHeader title="Customers" scope={scope} />
        <EmptyState kind="blocked" title="Customers are for the owner, managers and cashiers" body={CUSTOMERS_GATE_COPY} />
      </div>
    );
  return (
    <div>
      <PageHeader title="Customers" scope={scope} subtitle={branchCtx.isBranchOnly ? "People who have ordered from your branch." : "People who have ordered from your shop."} />
      <FilterBar label="Find customers">
        <FilterField label="Search customers" htmlFor="customersSearch" className="relative min-w-0 flex-1 basis-52">
        <Search className="absolute start-3 top-9 h-5 w-5 text-muted" aria-hidden />
        <Input
          id="customersSearch"
          type="search"
          inputMode="search"
          autoComplete="off"
          placeholder="Search by name or phone…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="min-h-touch lg:min-h-control ps-10"
        />
        </FilterField>
      </FilterBar>
      {customers.isLoading ? <SkeletonPage /> : null}
      {customers.isError ? <ErrorState message={problemMessage(customers.error)} onRetry={() => void customers.refetch()} /> : null}
      {customers.data && customers.data.items.length === 0 ? (
        <EmptyState
          kind={search.trim() ? "filtered" : "waiting"}
          title={search.trim() ? "No customer matches" : "No customers yet"}
          body={search.trim() ? "Try a different name or phone number, or clear the search to see every customer." : "Customers appear here after their first order."}
          action={search.trim() ? <Button variant="outline" onClick={() => setSearch("")}>Clear search</Button> : undefined}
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
              <span className="min-w-0 break-words">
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
      {customers.data ? (
        <Pager page={page} pageSize={30} totalCount={customers.data.totalCount} shownCount={customers.data.items.length} noun="customers" onPage={setPage} />
      ) : null}
          </>
        }
      />
    </div>
  );
}

export function CustomerDetailPage() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { can, canTenant } = usePermissions();
  const branchCtx = useBranch();
  const allowed = canSeeCustomers(can);
  // Same truth as the list: branch-only staff are narrowed to their
  // branch by the server; everyone else sees the whole-business record.
  const detailScope = branchCtx.isBranchOnly
    ? `Show branch: ${(branchCtx.selectedBranch ?? branchCtx.branches?.[0])?.name ?? "your branch"}`
    : "Whole business";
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
  const [phoneDraft, setPhoneDraft] = useState("");
  const [mergeSearch, setMergeSearch] = useState("");
  const [mergeTarget, setMergeTarget] = useState("");
  const [confirmDanger, setConfirmDanger] = useState<"delete" | "erase" | null>(null);
  const [confirmMerge, setConfirmMerge] = useState(false);
  const mergeCandidates = useQuery({
    queryKey: ["orders", "customers", "merge", mergeSearch],
    queryFn: () => customersApi.list(mergeSearch, 1),
    enabled: allowed && canEdit && mergeSearch.trim().length >= 3,
  });

  if (!allowed)
    return (
      <div>
        <PageHeader title="Customer" scope={detailScope} />
        <EmptyState kind="blocked" title="Customers are for the owner, managers and cashiers" body={CUSTOMERS_GATE_COPY} />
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
      <Link to="/app/customers" className="mb-2 inline-flex min-h-touch lg:min-h-control items-center gap-1 font-semibold text-brand">
        <ArrowLeft className="h-5 w-5" aria-hidden /> All customers
      </Link>
      <PageHeader
        title={c.displayName}
        scope={detailScope}
        subtitle={`${c.normalizedPhone} · ${c.orderCount} orders · first order ${formatDate(c.firstOrderAtUtc)} · last order ${formatDate(c.lastOrderAtUtc)}`}
      />
      {msg ? <div className="mb-4"><SuccessNote>{msg}</SuccessNote></div> : null}
      {err ? <div className="mb-4"><ErrorState message={err} /></div> : null}
      <div className="grid gap-4 lg:grid-cols-2">
        <SectionCard ariaLabel="Notes" variant="stat" className="mb-0">
          <h2 className="mb-3 text-base font-semibold">Notes for your team</h2>
          <Field label="Notes" htmlFor="cNotes" optional helper="Only your team sees these.">
            <Textarea id="cNotes" value={notesVal} maxLength={1000} onChange={(e) => setNotes(e.target.value)} disabled={!canEdit} />
          </Field>
          <Field label="What they like" htmlFor="cPrefs" optional helper="For example: less spicy, extra raita.">
            <Textarea id="cPrefs" value={prefsVal} maxLength={1000} onChange={(e) => setPrefs(e.target.value)} disabled={!canEdit} />
          </Field>
          {canEdit ? (
            <Button className="min-h-touch lg:min-h-control" onClick={() => void save()}>Save notes</Button>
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
                {a.latitude != null && a.longitude != null ? <span className="block text-sm text-muted">Map pin saved with this address</span> : null}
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
        </SectionCard>

        <SectionCard ariaLabel="Order history" variant="stat" className="mb-0">
          <h2 className="mb-3 text-base font-semibold">Their orders</h2>
          <ul className="space-y-2">
            {((orders.data?.items ?? []) as OrderSummary[]).map((o) => (
              <li key={o.id}>
                <Link to={`/app/orders/${o.id}`} className="flex items-center justify-between rounded-control border border-line px-3 py-2">
                  <span>
                    Order <bdi className="font-semibold">{o.orderNumber}</bdi>{" "}
                    <span className="ms-1 inline-flex flex-wrap gap-1 align-middle"><OrderStatusBadge status={o.status} /><FulfillmentBadge status={o.fulfillmentStatus} /><PaymentStatusBadge status={o.paymentStatus} /></span>{" "}
                    <span className="text-sm text-muted">{formatDateTime(o.createdAtUtc)}</span>
                  </span>
                  <bdi className="font-semibold">{pkr(o.total)}</bdi>
                </Link>
              </li>
            ))}
          </ul>
          {orders.isError ? <ErrorState message={problemMessage(orders.error)} onRetry={() => void orders.refetch()} /> : null}
          {orders.data && orders.data.items.length === 0 ? <p className="text-sm text-muted">No orders found.</p> : null}
          {orders.data ? (
            <Pager page={ordersPage} pageSize={20} totalCount={orders.data.totalCount} shownCount={orders.data.items.length} noun="orders" onPage={setOrdersPage} />
          ) : null}
        </SectionCard>
      </div>
      {canEdit ? (
        <SectionCard ariaLabel="Fix this customer" variant="stat" className="mt-4 mb-0">
          <h2 className="mb-1 text-base font-semibold">Fix this customer</h2>
          <p className="mb-3 text-sm text-muted">
            For duplicate records and wrong numbers. Old orders keep the name and number they were placed with.
          </p>
          <div className="grid gap-4 lg:grid-cols-2">
            <div>
              <Field label="Correct phone number" htmlFor="cPhone">
                <Input id="cPhone" inputMode="tel" placeholder={c.normalizedPhone} value={phoneDraft} onChange={(e) => setPhoneDraft(e.target.value)} />
              </Field>
              <Button
                variant="outline"
                disabled={!phoneDraft.trim()}
                onClick={() =>
                  void customersApi.correctPhone(id, phoneDraft.trim())
                    .then(async () => { setPhoneDraft(""); setMsg("Phone number corrected."); await queryClient.invalidateQueries({ queryKey: ["orders", "customers"] }); })
                    .catch((e: unknown) => setErr(problemMessage(e)))
                }
              >
                Save corrected number
              </Button>
              <div className="mt-4">
                <Field label="Same person twice? Find the other record" htmlFor="cMergeSearch" helper="Type at least 3 letters of a name or phone, then merge it into this customer. Their orders and addresses move here.">
                  <Input id="cMergeSearch" value={mergeSearch} onChange={(e) => { setMergeSearch(e.target.value); setMergeTarget(""); }} placeholder="Search name or phone…" />
                </Field>
                {(mergeCandidates.data?.items ?? []).filter((x) => x.id !== id).length > 0 ? (
                  <>
                    <Field label="Merge this record into the customer above" htmlFor="cMergePick">
                      <Select id="cMergePick" value={mergeTarget} onChange={(e) => setMergeTarget(e.target.value)}>
                        <option value="">Choose the duplicate…</option>
                        {(mergeCandidates.data?.items ?? []).filter((x) => x.id !== id).map((x) => (
                          <option key={x.id} value={x.id}>{x.displayName} · {x.normalizedPhone} · {x.orderCount} orders</option>
                        ))}
                      </Select>
                    </Field>
                    <Button
                      variant="outline"
                      disabled={!mergeTarget}
                      onClick={() => setConfirmMerge(true)}
                    >
                      Merge into this customer
                    </Button>
                    <ConfirmDialog
                      open={confirmMerge}
                      title="Merge duplicate customer?"
                      body="All orders and addresses from the selected duplicate record will move into this customer. This cannot be undone."
                      confirmLabel="Yes, merge customer"
                      destructive
                      onClose={() => setConfirmMerge(false)}
                      onConfirm={() => {
                        setConfirmMerge(false);
                        void customersApi.merge(id, mergeTarget)
                          .then(async () => {
                            setMergeSearch("");
                            setMergeTarget("");
                            setMsg("Merged. All their orders and addresses are now under this customer.");
                            await queryClient.invalidateQueries({ queryKey: ["orders", "customers"] });
                          })
                          .catch((e: unknown) => setErr(problemMessage(e)));
                      }}
                    />
                  </>
                ) : null}
              </div>
            </div>
            <div>
              <p className="mb-2 text-sm font-semibold">Privacy</p>
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="outline"
                  onClick={() =>
                    void customersApi.exportCustomer(id)
                      .then((data) => {
                        const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
                        const url = URL.createObjectURL(blob);
                        const a = document.createElement("a");
                        a.href = url;
                        a.download = `customer-${c.normalizedPhone.replace(/[^0-9]/g, "")}.json`;
                        a.click();
                        URL.revokeObjectURL(url);
                        setMsg("Customer details downloaded.");
                      })
                      .catch((e: unknown) => setErr(problemMessage(e)))
                  }
                >
                  Download their details
                </Button>
                <Button variant="ghost" className="text-danger" onClick={() => setConfirmDanger("delete")}>
                  Delete this record
                </Button>
                <Button variant="ghost" className="text-danger" onClick={() => setConfirmDanger("erase")}>
                  Erase their personal details
                </Button>
              </div>
              {confirmDanger ? (
                <div className="mt-3 rounded-control border border-danger/50 p-3" role="alert">
                  <p className="mb-2 text-sm font-medium">
                    {confirmDanger === "delete"
                      ? "Delete this customer record and its saved addresses? Their old orders stay, without this record."
                      : "Erase their name, phone, notes and addresses everywhere, including old orders? Money and order history stay for your accounts. This cannot be undone."}
                  </p>
                  <div className="flex gap-2">
                    <Button
                      variant="destructive"
                      onClick={() =>
                        void (confirmDanger === "delete" ? customersApi.deleteCustomer(id) : customersApi.erase(id))
                          .then(async () => {
                            await queryClient.invalidateQueries({ queryKey: ["orders", "customers"] });
                            navigate("/app/customers");
                          })
                          .catch((e: unknown) => setErr(problemMessage(e)))
                      }
                    >
                      {confirmDanger === "delete" ? "Yes, delete" : "Yes, erase"}
                    </Button>
                    <Button variant="ghost" onClick={() => setConfirmDanger(null)}>Keep</Button>
                  </div>
                </div>
              ) : null}
            </div>
          </div>
        </SectionCard>
      ) : null}
    </div>
  );
}

export default CustomersPage;
