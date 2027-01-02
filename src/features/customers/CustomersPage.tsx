import { useEffect, useRef, useState } from "react";
import { PERM } from "@/lib/permissions";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Check, ChevronRight, Clock, Download, Lock, MapPin, MessageCircle,
  NotebookPen, Phone, Plus, ReceiptText, Search, Star, Users,
} from "lucide-react";
import { Button, buttonClasses } from "@/components/ui/button";
import { Input, Select, Textarea } from "@/components/ui/input";
import { Switch, SkeletonPage } from "@/components/ui/misc";
import {
  BackIcon, ConfirmDialog, ErrorState, Field, SectionCard, SuccessNote,
  problemMessage,
} from "@/components/shared";
import { cn } from "@/lib/utils";
import { formatDate, formatDateTime, pkr } from "@/lib/format";
import { FulfillmentBadge, OrderStatusBadge, PaymentStatusBadge } from "@/components/shared/StatusBadge";
import { useCurrentTenant, usePermissions } from "@/lib/auth/useSession";
import { useBranch } from "@/lib/branch/BranchContext";
import { storeApi } from "@/features/store-admin/api";
import {
  CardTitle, FullPager, HeroCard, KpiCard, ReportsCustomersHeader,
  ReportsCustomersLock, usePlanLocked,
} from "@/features/reports/chrome";
import { initials, lastOrderLabel } from "@/features/reports/model";
import { customersApi, type CustomerAddress } from "./api";
import type { OrderSummary } from "@/features/orders/api";

/**
 * Who may see the customer book. The server enforces this same rule:
 * "see orders" (orders.view) AND (billing.view OR tenants.members.read)
 * — in practice the owner, managers and cashiers (cashiers pass via
 * billing.view), not every waiter/kitchen job that can see orders.
 * This gate mirrors the server exactly.
 */
export function canSeeCustomers(can: (permission: string) => boolean): boolean {
  return can(PERM.ordersView) && (can(PERM.billingView) || can(PERM.tenantsMembersRead));
}

/** Scope line = list-query truth: only branch-only staff are narrowed;
 *  a tenant-wide query is every branch. */
export function customersScope(
  isBranchOnly: boolean,
  branchName: string | undefined,
  singleBranchName?: string,
): string {
  if (isBranchOnly) return `Show branch: ${branchName ?? "your branch"}`;
  return singleBranchName ? `Show branch: ${singleBranchName}` : "Show branch: All branches";
}

const FILTERS = [
  ["all", "All"],
  ["repeat", "Repeat"],
  ["new", "New"],
  ["notes", "Has notes"],
  ["away", "Not ordered 90+ days"],
] as const;

export function CustomersPage() {
  const { can } = usePermissions();
  const allowed = canSeeCustomers(can);
  const planLocked = usePlanLocked();
  const cashierLike = allowed && !can(PERM.tenantsMembersRead);
  const branchCtx = useBranch();
  const [params, setParams] = useSearchParams();
  const search = params.get("search") ?? "";
  const filter = params.get("filter") ?? "all";
  const sort = params.get("sort") ?? "recent";
  const page = Math.max(1, Number(params.get("page") ?? 1) || 1);
  const per = [10, 20, 50].includes(Number(params.get("per"))) ? Number(params.get("per")) : 10;
  const selectedId = params.get("customer");
  const branchParam = params.get("branchId") ?? "";

  const branchesQuery = useQuery({
    queryKey: ["store", "branches"],
    queryFn: storeApi.listBranches,
    enabled: can(PERM.storeView) && branchCtx.hasTenantWideAccess,
  });
  const branchOptions = branchCtx.isBranchOnly
    ? (branchCtx.branches ?? []).map((b) => ({ id: b.branchId, name: b.name }))
    : (branchesQuery.data?.items ?? (branchCtx.branches ?? []).map((b) => ({ id: b.branchId, name: b.name })));
  const branchId = branchOptions.some((b) => b.id === branchParam) ? branchParam : "";

  const set = (patch: Record<string, string>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    setParams(next, { replace: true });
  };
  const clearFilters = () =>
    set({ search: "", filter: "", branchId: "", page: "" });

  const live = allowed && !planLocked;
  const summary = useQuery({
    queryKey: ["orders", "customers", "book-summary"],
    queryFn: () => customersApi.bookSummary(),
    enabled: live,
  });
  const book = useQuery({
    queryKey: ["orders", "customers", "book", search, filter, sort, page, per, branchId],
    queryFn: () =>
      customersApi.book({
        search, filter, sort, page, pageSize: per,
        branchId: branchId || undefined,
      }),
    enabled: live,
  });
  const counts: Record<string, number | undefined> = {
    all: summary.data?.total,
    repeat: summary.data?.repeat,
    new: summary.data?.new,
    notes: summary.data?.hasNotes,
    away: summary.data?.away,
  };
  const detailRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (selectedId) detailRef.current?.scrollIntoView?.({ behavior: "smooth", block: "start" });
  }, [selectedId]);

  if (!allowed || planLocked) {
    return (
      <div>
        <ReportsCustomersHeader active="customers" />
        <ReportsCustomersLock allowed={allowed} />
      </div>
    );
  }

  const scopeWords = branchCtx.hasTenantWideAccess
    ? "People who ordered from your shop"
    : (branchCtx.branches ?? []).length > 1
      ? "People who ordered from your assigned branches"
      : `People who ordered from ${(branchCtx.branches ?? [])[0]?.name ?? "your"} branch`;
  const rows = book.data?.items ?? [];
  const hasFilters = Boolean(search || filter !== "all" || branchId);

  return (
    <div>
      <ReportsCustomersHeader active="customers" />
      <div className="mb-3 grid gap-3 md:grid-cols-2 lg:grid-cols-[5fr_3fr_3fr]">
        <HeroCard
          icon={Users} title="Your customers"
          value={summary.data ? summary.data.total.toLocaleString("en-PK") : "—"}
          className="md:col-span-2 lg:col-span-1"
        >
          <p className="text-sm opacity-90">{scopeWords}</p>
        </HeroCard>
        <KpiCard
          icon={Star} title="Repeat customers"
          value={summary.data ? summary.data.repeat.toLocaleString("en-PK") : "—"}
        >
          <p className="text-[13px] text-muted">Ordered 2 or more times</p>
        </KpiCard>
        <KpiCard
          icon={Clock} title="Not ordered lately" amber
          value={summary.data ? summary.data.away.toLocaleString("en-PK") : "—"}
        >
          <p className="text-[13px] text-muted">No order in 90+ days</p>
          <Button variant="outline" size="sm" className="mt-2"
            onClick={() => set({ filter: "away", page: "" })}>
            <Users className="h-4 w-4" aria-hidden /> See them
          </Button>
        </KpiCard>
      </div>
      {summary.isError ? (
        <div className="mb-3">
          <ErrorState message={problemMessage(summary.error)} onRetry={() => void summary.refetch()} />
        </div>
      ) : null}

      <SectionCard ariaLabel="Customer book" className="mb-3">
        <CardTitle icon={Users}>Customer book</CardTitle>
        <p className="mb-2.5 text-[13px] text-muted">
          Search by name or phone. Tap a customer for notes, addresses and their orders.
        </p>
        <div className="mb-2.5 flex flex-wrap gap-2">
          <div className="relative min-w-[180px] flex-1">
            <Search className="absolute start-2.5 top-1/2 h-[17px] w-[17px] -translate-y-1/2 text-muted" aria-hidden />
            <Input
              type="search" inputMode="search" autoComplete="off"
              aria-label="Search customers" placeholder="Search name or phone…"
              value={search}
              onChange={(e) => set({ search: e.target.value, page: "" })}
              className="ps-9"
            />
          </div>
          {!cashierLike && branchOptions.length > 1 ? (
            <div className="w-full min-w-0 sm:w-52">
              <Select aria-label="Branch" value={branchId}
                onChange={(e) => set({ branchId: e.target.value, page: "" })}>
                <option value="">
                  All {branchCtx.isBranchOnly ? "assigned " : ""}branches
                </option>
                {branchOptions.map((b) => (
                  <option key={b.id} value={b.id}>{b.name}</option>
                ))}
              </Select>
            </div>
          ) : null}
          <div className="w-full min-w-0 sm:w-48">
            <Select aria-label="Sort customers" value={sort}
              onChange={(e) => set({ sort: e.target.value, page: "" })}>
              <option value="recent">Last order first</option>
              <option value="most">Most orders</option>
              <option value="name">Name A–Z</option>
            </Select>
          </div>
        </div>
        <div className="mb-2 flex flex-wrap gap-1.5" role="group" aria-label="Customer filters">
          {FILTERS.map(([value, label]) => (
            <button
              key={value} type="button" aria-pressed={filter === value}
              onClick={() => set({ filter: value === "all" ? "" : value, page: "" })}
              className={cn(
                "inline-flex min-h-touch items-center gap-1.5 rounded-control border px-2.5 font-semibold lg:min-h-10",
                filter === value
                  ? "border-brand bg-brand-soft text-brand-deep"
                  : "border-line bg-surface text-muted hover:bg-brand-soft",
              )}
            >
              {label}
              {counts[value] != null ? (
                <b className="rounded bg-surface px-1 text-xs">{counts[value]!.toLocaleString("en-PK")}</b>
              ) : null}
            </button>
          ))}
          {hasFilters ? (
            <button type="button" onClick={clearFilters}
              className="inline-flex min-h-touch items-center rounded-control border border-line bg-surface px-2.5 font-semibold text-muted hover:bg-brand-soft lg:min-h-10">
              Clear filters
            </button>
          ) : null}
        </div>

        {book.isLoading ? <SkeletonPage /> : null}
        {book.isError ? (
          <ErrorState message={problemMessage(book.error)} onRetry={() => void book.refetch()} />
        ) : null}
        {book.data && rows.length === 0 ? (
          <div className="py-3">
            <p className="mb-2 text-sm text-muted">
              {hasFilters
                ? "No customer matches. Try a different name or phone, or clear the filters."
                : "No customers yet. Customers appear here after their first order."}
            </p>
            {hasFilters ? (
              <Button variant="outline" size="sm" onClick={clearFilters}>Clear filters</Button>
            ) : null}
          </div>
        ) : null}
        <ul>
          {rows.map((c) => (
            <li key={c.id}>
              <Link
                to={`/app/customers/${c.id}`}
                aria-current={c.id === selectedId ? "true" : undefined}
                onClick={(e) => {
                  if (!e.metaKey && !e.ctrlKey) {
                    e.preventDefault();
                    set({ customer: c.id });
                  }
                }}
                className={cn(
                  "flex min-h-[60px] items-center gap-2.5 rounded-control border-b border-line/60 px-1.5 py-2.5 last:border-b-0 hover:bg-brand-soft/60",
                  c.id === selectedId && "bg-brand-soft",
                )}
              >
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-brand-soft text-sm font-extrabold text-brand-deep" aria-hidden>
                  {initials(c.displayName)}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="font-semibold">{c.displayName}</span>
                  {c.hasNotes ? (
                    <span className="ms-2 inline-flex items-center gap-1 rounded-control border border-warning/50 bg-warning-soft px-1.5 py-0.5 text-xs font-semibold text-warning">
                      <NotebookPen className="h-3.5 w-3.5" aria-hidden /> Notes
                    </span>
                  ) : null}
                  <span className="block truncate text-[13px] text-muted">
                    <bdi>{c.normalizedPhone}</bdi>
                    {c.lastBranchName ? ` · ${c.lastBranchName}` : ""}
                  </span>
                </span>
                <span className="whitespace-nowrap text-end">
                  <b>{c.orderCount} orders</b>
                  <span className="block text-[13px] text-muted">
                    last {lastOrderLabel(c.lastOrderAtUtc)}
                  </span>
                </span>
                <ChevronRight className="h-[18px] w-[18px] shrink-0 text-muted" aria-hidden />
              </Link>
            </li>
          ))}
        </ul>
        {book.data ? (
          <FullPager
            page={page} pageSize={per} totalCount={book.data.totalCount} noun="customers"
            onPage={(p) => set({ page: p > 1 ? String(p) : "" })}
            onPageSize={(n) => set({ per: n === 10 ? "" : String(n), page: "" })}
            pageSizeOptions={[10, 20, 50]}
          />
        ) : null}
      </SectionCard>

      {selectedId ? (
        <div ref={detailRef} className="scroll-mt-28 sm:scroll-mt-4">
          <CustomerDetailSection id={selectedId} />
        </div>
      ) : null}
    </div>
  );
}

export function CustomerDetailPage() {
  const { id = "" } = useParams();
  const { can } = usePermissions();
  const allowed = canSeeCustomers(can);
  const planLocked = usePlanLocked();
  return (
    <div>
      <ReportsCustomersHeader active="customers" />
      <div className="mb-2">
        <BackIcon label="Back to Customers" to="/app/customers" />
      </div>
      {!allowed || planLocked ? (
        <ReportsCustomersLock allowed={allowed} />
      ) : (
        <CustomerDetailSection id={id} />
      )}
    </div>
  );
}

/** Prototype customer detail: actions, notes + addresses, their
 *  orders, owner-only fix card. Shared by the book (inline below the
 *  list) and the /app/customers/:id route. */
function CustomerDetailSection({ id }: { id: string }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { canTenant } = usePermissions();
  const tenant = useCurrentTenant();
  const isOwner = Boolean(tenant?.isOwner);
  // Customer writes are whole-business only on the server (tenant-scope
  // orders.update): a branch-only grant must not offer edits that 403.
  const canEdit = canTenant(PERM.ordersUpdate);
  const customer = useQuery({
    queryKey: ["orders", "customers", id],
    queryFn: () => customersApi.get(id),
  });
  const spend = useQuery({
    queryKey: ["orders", "customers", id, "spend"],
    queryFn: () => customersApi.spend(id),
    retry: false,
  });
  const [ordersPage, setOrdersPage] = useState(1);
  useEffect(() => { setOrdersPage(1); }, [id]);
  const orders = useQuery({
    queryKey: ["orders", "customers", id, "orders", ordersPage, 10],
    queryFn: () => customersApi.orders(id, ordersPage, 10),
  });
  const [notes, setNotes] = useState<string | null>(null);
  const [prefs, setPrefs] = useState<string | null>(null);
  useEffect(() => { setNotes(null); setPrefs(null); }, [id]);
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
  const [showPhoneFix, setShowPhoneFix] = useState(false);
  const [mergeSearch, setMergeSearch] = useState("");
  const [mergeTarget, setMergeTarget] = useState("");
  const [showMerge, setShowMerge] = useState(false);
  const [confirmDanger, setConfirmDanger] = useState<"delete" | "erase" | null>(null);
  const [confirmMerge, setConfirmMerge] = useState(false);
  const mergeCandidates = useQuery({
    queryKey: ["orders", "customers", "merge", mergeSearch],
    queryFn: () => customersApi.list(mergeSearch, 1),
    enabled: canEdit && mergeSearch.trim().length >= 3,
  });

  if (customer.isLoading) return <SkeletonPage />;
  if (customer.isError || !customer.data)
    return <ErrorState message={problemMessage(customer.error)} onRetry={() => void customer.refetch()} />;
  const c = customer.data;
  const notesVal = notes ?? c.notes ?? "";
  const prefsVal = prefs ?? c.preferences ?? "";
  const digits = c.normalizedPhone.replace(/[^0-9]/g, "");
  const invalidate = () => queryClient.invalidateQueries({ queryKey: ["orders", "customers"] });

  const save = async () => {
    setErr(null); setMsg(null);
    try {
      await customersApi.update(id, {
        notes: notesVal || null,
        preferences: prefsVal || null,
        expectedConcurrencyStamp: c.concurrencyStamp,
      });
      setMsg("Notes saved.");
      await invalidate();
    } catch (e) { setErr(problemMessage(e)); }
  };

  return (
    <SectionCard ariaLabel={c.displayName} className="mb-0">
      <CardTitle icon={Users}>{c.displayName}</CardTitle>
      <p className="mb-2.5 text-[13px] text-muted">
        <bdi>{c.normalizedPhone}</bdi>
        {spend.data?.lastBranchName ? ` · ${spend.data.lastBranchName}` : ""}
        {` · ${c.orderCount} orders · last order ${lastOrderLabel(c.lastOrderAtUtc)}`}
        {spend.data ? ` · spent ${pkr(spend.data.totalSpent)} in total` : ""}
        {` · first order ${formatDate(c.firstOrderAtUtc)}`}
      </p>
      {msg ? <div className="mb-3"><SuccessNote>{msg}</SuccessNote></div> : null}
      {err ? <div className="mb-3"><ErrorState message={err} /></div> : null}
      <div className="mb-3 flex flex-wrap gap-2">
        <a href={`tel:${c.normalizedPhone}`} className={buttonClasses({ variant: "outline" })}>
          <Phone className="h-5 w-5" aria-hidden /> Call
        </a>
        <a
          href={`https://wa.me/${digits}`} target="_blank" rel="noreferrer"
          className={buttonClasses({ variant: "outline" })}
        >
          <MessageCircle className="h-5 w-5" aria-hidden /> WhatsApp
        </a>
        <Link to="/app/orders/new" className={buttonClasses()}>
          <Plus className="h-5 w-5" aria-hidden /> New order for them
        </Link>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="min-w-0">
          <CardTitle icon={NotebookPen}>Notes for your team</CardTitle>
          <Field label="Notes" htmlFor="cNotes" optional helper="Only your team sees these.">
            <Textarea id="cNotes" value={notesVal} maxLength={1000}
              onChange={(e) => setNotes(e.target.value)} disabled={!canEdit} />
          </Field>
          <Field label="What they like" htmlFor="cPrefs" optional helper="For example: less spicy, extra raita.">
            <Textarea id="cPrefs" value={prefsVal} maxLength={1000}
              onChange={(e) => setPrefs(e.target.value)} disabled={!canEdit} />
          </Field>
          {canEdit ? (
            <Button size="sm" onClick={() => void save()}>
              <Check className="h-4 w-4" aria-hidden /> Save notes
            </Button>
          ) : (
            <p className="text-sm text-muted" role="note">
              You can read these notes. Changing them is for the owner and managers.
            </p>
          )}

          <h3 className="mb-1 mt-4 flex items-center gap-2 text-[15.5px] font-semibold">
            <MapPin className="h-[18px] w-[18px] text-brand" aria-hidden /> Saved addresses
          </h3>
          {c.addresses.length === 0 ? (
            <p className="text-sm text-muted">No saved addresses yet.</p>
          ) : null}
          <ul>
            {c.addresses.map((a) => (
              <li key={a.id} className="border-b border-line/60 py-2 last:border-b-0">
                <span>
                  {a.addressText}
                  {a.isDefault ? (
                    <span className="ms-2 inline-flex rounded-control border border-brand/40 bg-brand-soft px-1.5 py-0.5 text-xs font-semibold text-brand-deep">
                      Default
                    </span>
                  ) : null}
                  {a.deliveryInstructions ? (
                    <span className="block text-[13px] text-muted">{a.deliveryInstructions}</span>
                  ) : null}
                  {a.latitude != null && a.longitude != null ? (
                    <span className="block text-[13px] text-muted">Map pin saved with this address</span>
                  ) : null}
                </span>
                {canEdit && editing?.id !== a.id ? (
                  <span className="mt-1 flex flex-wrap gap-1">
                    <Button size="sm" variant="ghost"
                      onClick={() => {
                        setEditing(a); setEditText(a.addressText);
                        setEditInstructions(a.deliveryInstructions ?? "");
                        setEditDefault(a.isDefault); setConfirmDelete(null);
                      }}>
                      Edit
                    </Button>
                    {!a.isDefault ? (
                      <Button size="sm" variant="ghost"
                        onClick={() =>
                          void customersApi.updateAddress(id, a.id, {
                            addressText: a.addressText,
                            deliveryInstructions: a.deliveryInstructions ?? null,
                            isDefault: true,
                            expectedConcurrencyStamp: a.concurrencyStamp,
                          }).then(invalidate).catch((e: unknown) => setErr(problemMessage(e)))
                        }>
                        Make default
                      </Button>
                    ) : null}
                    {confirmDelete === a.id ? (
                      <>
                        <span className="self-center font-medium text-warning">Remove this address?</span>
                        <Button size="sm" variant="destructive"
                          onClick={() =>
                            void customersApi.deleteAddress(id, a.id)
                              .then(invalidate).catch((e: unknown) => setErr(problemMessage(e)))
                          }>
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
                      <Textarea id={`editAddr-${a.id}`} value={editText} maxLength={1000}
                        onChange={(e) => setEditText(e.target.value)} />
                    </Field>
                    <Field label="Delivery instructions" htmlFor={`editInstr-${a.id}`} optional>
                      <Input id={`editInstr-${a.id}`} value={editInstructions} maxLength={1000}
                        onChange={(e) => setEditInstructions(e.target.value)} />
                    </Field>
                    <Switch checked={editDefault} onChange={setEditDefault}
                      label="This is their usual address" />
                    <div className="mt-2 flex gap-2">
                      <Button size="sm" disabled={!editText.trim()}
                        onClick={() =>
                          void customersApi.updateAddress(id, a.id, {
                            addressText: editText.trim(),
                            deliveryInstructions: editInstructions.trim() || null,
                            isDefault: editDefault,
                            expectedConcurrencyStamp: a.concurrencyStamp,
                          }).then(async () => {
                            setEditing(null); setMsg("Address saved."); await invalidate();
                          }).catch((e: unknown) => setErr(problemMessage(e)))
                        }>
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
                <Textarea id="cAddr" value={newAddress} maxLength={1000}
                  onChange={(e) => setNewAddress(e.target.value)} />
              </Field>
              <Field label="Delivery instructions" htmlFor="cInstr" optional>
                <Input id="cInstr" value={newInstructions} maxLength={1000}
                  onChange={(e) => setNewInstructions(e.target.value)} />
              </Field>
              <Switch checked={newDefault} onChange={setNewDefault}
                label="This is their usual address" />
              <Button className="mt-2" variant="outline" disabled={!newAddress.trim()}
                onClick={() =>
                  void customersApi.addAddress(id, {
                    addressText: newAddress.trim(),
                    deliveryInstructions: newInstructions || null,
                    isDefault: newDefault,
                  }).then(async () => {
                    setNewAddress(""); setNewInstructions(""); setNewDefault(false);
                    await invalidate();
                  }).catch((e: unknown) => setErr(problemMessage(e)))
                }>
                Add address
              </Button>
            </div>
          ) : null}
        </div>

        <div className="min-w-0">
          <CardTitle icon={ReceiptText}>Their orders</CardTitle>
          {orders.isLoading ? <p className="text-sm text-muted">Loading…</p> : null}
          {orders.isError ? (
            <ErrorState message={problemMessage(orders.error)} onRetry={() => void orders.refetch()} />
          ) : null}
          <ul>
            {((orders.data?.items ?? []) as OrderSummary[]).map((o) => (
              <li key={o.id} className="border-b border-line/60 last:border-b-0">
                <Link to={`/app/orders/${o.id}`}
                  className="flex min-h-touch items-center gap-2 py-2 hover:bg-brand-soft/60">
                  <span className="min-w-0 flex-1">
                    <b>Order <bdi>{o.orderNumber}</bdi></b>
                    <span className="ms-1 inline-flex flex-wrap gap-1 align-middle">
                      <OrderStatusBadge status={o.status} />
                      <FulfillmentBadge status={o.fulfillmentStatus} />
                      <PaymentStatusBadge status={o.paymentStatus} />
                    </span>
                    <span className="block text-[13px] text-muted">{formatDateTime(o.createdAtUtc)}</span>
                  </span>
                  <bdi className="whitespace-nowrap font-semibold">{pkr(o.total)}</bdi>
                </Link>
              </li>
            ))}
          </ul>
          {orders.data && orders.data.items.length === 0 ? (
            <p className="text-sm text-muted">No orders found.</p>
          ) : null}
          {orders.data ? (
            <FullPager page={ordersPage} pageSize={10} totalCount={orders.data.totalCount}
              noun="orders" onPage={setOrdersPage} />
          ) : null}
        </div>
      </div>

      {isOwner && canEdit ? (
        <>
          <div className="mt-4 flex gap-2 rounded-card border border-warning/50 bg-warning-soft p-3 text-sm">
            <Lock className="mt-0.5 h-[18px] w-[18px] shrink-0 text-warning" aria-hidden />
            <span>
              <b>Fix this customer (owner only):</b> merge a duplicate record, correct
              the phone number, download their data, or erase them permanently. Each
              asks for confirmation first.
            </span>
          </div>
          <div className="mt-2.5 flex flex-wrap gap-2">
            <Button variant="outline" size="sm" onClick={() => setShowMerge((v) => !v)}>
              Merge duplicate
            </Button>
            <Button variant="outline" size="sm" onClick={() => setShowPhoneFix((v) => !v)}>
              Correct phone
            </Button>
            <Button variant="outline" size="sm"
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
              }>
              <Download className="h-4 w-4" aria-hidden /> Download their data
            </Button>
            <Button variant="ghost" size="sm" className="text-danger"
              onClick={() => setConfirmDanger("erase")}>
              Erase customer
            </Button>
            <Button variant="ghost" size="sm" className="text-danger"
              onClick={() => setConfirmDanger("delete")}>
              Delete this record
            </Button>
          </div>
          {showPhoneFix ? (
            <div className="mt-3 max-w-md">
              <Field label="Correct phone number" htmlFor="cPhone">
                <Input id="cPhone" inputMode="tel" placeholder={c.normalizedPhone}
                  value={phoneDraft} onChange={(e) => setPhoneDraft(e.target.value)} />
              </Field>
              <Button variant="outline" size="sm" disabled={!phoneDraft.trim()}
                onClick={() =>
                  void customersApi.correctPhone(id, phoneDraft.trim())
                    .then(async () => {
                      setPhoneDraft(""); setShowPhoneFix(false);
                      setMsg("Phone number corrected."); await invalidate();
                    })
                    .catch((e: unknown) => setErr(problemMessage(e)))
                }>
                Save corrected number
              </Button>
            </div>
          ) : null}
          {showMerge ? (
            <div className="mt-3 max-w-md">
              <Field label="Same person twice? Find the other record" htmlFor="cMergeSearch"
                helper="Type at least 3 letters of a name or phone, then merge it into this customer. Their orders and addresses move here.">
                <Input id="cMergeSearch" value={mergeSearch}
                  onChange={(e) => { setMergeSearch(e.target.value); setMergeTarget(""); }}
                  placeholder="Search name or phone…" />
              </Field>
              {(mergeCandidates.data?.items ?? []).filter((x) => x.id !== id).length > 0 ? (
                <>
                  <Field label="Merge this record into the customer above" htmlFor="cMergePick">
                    <Select id="cMergePick" value={mergeTarget}
                      onChange={(e) => setMergeTarget(e.target.value)}>
                      <option value="">Choose the duplicate…</option>
                      {(mergeCandidates.data?.items ?? []).filter((x) => x.id !== id).map((x) => (
                        <option key={x.id} value={x.id}>
                          {x.displayName} · {x.normalizedPhone} · {x.orderCount} orders
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Button variant="outline" size="sm" disabled={!mergeTarget}
                    onClick={() => setConfirmMerge(true)}>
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
                          setMergeSearch(""); setMergeTarget(""); setShowMerge(false);
                          setMsg("Merged. All their orders and addresses are now under this customer.");
                          await invalidate();
                        })
                        .catch((e: unknown) => setErr(problemMessage(e)));
                    }}
                  />
                </>
              ) : null}
            </div>
          ) : null}
          {confirmDanger ? (
            <div className="mt-3 rounded-control border border-danger/50 p-3" role="alert">
              <p className="mb-2 text-sm font-medium">
                {confirmDanger === "delete"
                  ? "Delete this customer record and its saved addresses? Their old orders stay, without this record."
                  : "Erase their name, phone, notes and addresses everywhere, including old orders? Money and order history stay for your accounts. This cannot be undone."}
              </p>
              <div className="flex gap-2">
                <Button variant="destructive" size="sm"
                  onClick={() =>
                    void (confirmDanger === "delete"
                      ? customersApi.deleteCustomer(id)
                      : customersApi.erase(id))
                      .then(async () => {
                        await invalidate();
                        navigate("/app/customers");
                      })
                      .catch((e: unknown) => setErr(problemMessage(e)))
                  }>
                  {confirmDanger === "delete" ? "Yes, delete" : "Yes, erase"}
                </Button>
                <Button variant="ghost" size="sm" onClick={() => setConfirmDanger(null)}>
                  Keep
                </Button>
              </div>
            </div>
          ) : null}
        </>
      ) : null}
    </SectionCard>
  );
}

export default CustomersPage;
