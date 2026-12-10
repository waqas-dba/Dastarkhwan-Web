import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useParams } from "react-router-dom";
import { ArrowLeft } from "lucide-react";
import { ConfirmDialog, EmptyState, ErrorState, Field, PageHeader } from "@/components/shared";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input, Select } from "@/components/ui/input";
import { Badge, Skeleton, Switch } from "@/components/ui/misc";
import { formatDate, formatDateTime, pkr } from "@/lib/format";
import { newIdempotencyKey } from "@/lib/idempotency";
import {
  assignPlan,
  getTenant,
  getTenantInvoices,
  getTenantOrders,
  getTenantStore,
  listFeatures,
  listPlanVersions,
  listPlans,
  recordCashPayment,
  setOverrides,
  subscriptionAction,
  tenantLifecycle,
  type EntitlementOverride,
  type TenantLifecycleAction,
} from "./api";
import { Card, Feedback, KeyValueGrid, TableShell, errText, num, pick, str, tdCls, thCls } from "./shared";

const LIFECYCLE: { action: TenantLifecycleAction; label: string; destructive?: boolean }[] = [
  { action: "activate", label: "Activate" },
  { action: "suspend", label: "Suspend", destructive: true },
  { action: "archive", label: "Archive", destructive: true },
  { action: "restore", label: "Restore" },
];

interface OverrideRow {
  on: boolean;
  booleanValue: string; // "" | "true" | "false"
  numericValue: string;
  unlimited: boolean;
}

export default function TenantDetailPage() {
  const { id = "" } = useParams();
  const qc = useQueryClient();
  const [success, setSuccess] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<{ title: string; body: string; label: string; destructive?: boolean; run: () => void } | null>(null);

  const detail = useQuery({ queryKey: ["platform", "tenant", id], queryFn: () => getTenant(id), enabled: !!id });
  const store = useQuery({ queryKey: ["platform", "tenant", id, "store"], queryFn: () => getTenantStore(id), enabled: !!id });
  const orders = useQuery({ queryKey: ["platform", "tenant", id, "orders"], queryFn: () => getTenantOrders(id), enabled: !!id });
  const invoices = useQuery({ queryKey: ["platform", "tenant", id, "invoices"], queryFn: () => getTenantInvoices(id), enabled: !!id });
  const plans = useQuery({ queryKey: ["platform", "plans"], queryFn: listPlans });
  const features = useQuery({ queryKey: ["platform", "features"], queryFn: listFeatures });

  function done(message: string) {
    setSuccess(message);
    setError(null);
    setConfirm(null);
    void qc.invalidateQueries({ queryKey: ["platform", "tenant", id] });
    void qc.invalidateQueries({ queryKey: ["platform", "tenants"] });
  }
  function failed(err: unknown) {
    setError(errText(err));
    setConfirm(null);
  }

  const lifecycleMut = useMutation({
    mutationFn: (action: TenantLifecycleAction) => tenantLifecycle(id, action),
    onSuccess: (_d, action) =>
      done(`Tenant ${{ activate: "activated", suspend: "suspended", archive: "archived", restore: "restored" }[action]}.`),
    onError: failed,
  });

  // --- Assign plan ---------------------------------------------------------
  const [planId, setPlanId] = useState("");
  const [versionId, setVersionId] = useState("");
  const [agreedPrice, setAgreedPrice] = useState("");
  const [agreedCurrency, setAgreedCurrency] = useState("");
  const versions = useQuery({
    queryKey: ["platform", "plans", planId, "versions"],
    queryFn: () => listPlanVersions(planId),
    enabled: !!planId,
  });
  const assignMut = useMutation({
    mutationFn: () =>
      assignPlan(id, {
        planId: planId || undefined,
        planVersionId: versionId || undefined,
        ...(agreedPrice.trim() ? { agreedPrice: Number(agreedPrice) } : {}),
        ...(agreedCurrency.trim() ? { currency: agreedCurrency.trim().toUpperCase() } : {}),
      }),
    onSuccess: () => done("Plan assigned to this tenant."),
    onError: failed,
  });

  // --- Subscription quick actions ------------------------------------------
  const [days, setDays] = useState("14");
  const subMut = useMutation({
    mutationFn: (args: { action: "suspend" | "reactivate" | "extend-trial" | "grace-extension" }) =>
      subscriptionAction(id, args.action, args.action === "suspend" || args.action === "reactivate" ? {} : { days: Number(days) || 0 }),
    onSuccess: (_d, args) => done(`Subscription action done: ${args.action}.`),
    onError: failed,
  });

  // --- Overrides editor ------------------------------------------------------
  const [rows, setRows] = useState<Record<string, OverrideRow>>({});
  useEffect(() => {
    if (!features.data) return;
    setRows((prev) => {
      const next = { ...prev };
      for (const f of features.data.items) {
        if (!next[f.key]) next[f.key] = { on: false, booleanValue: "", numericValue: "", unlimited: false };
      }
      return next;
    });
  }, [features.data]);
  const overridesMut = useMutation({
    mutationFn: () => {
      const entitlements: EntitlementOverride[] = Object.entries(rows)
        .filter(([, r]) => r.on)
        .map(([featureKey, r]) => ({
          featureKey,
          booleanValue: r.booleanValue === "" ? null : r.booleanValue === "true",
          numericValue: r.numericValue.trim() === "" ? null : Number(r.numericValue),
          unlimited: r.unlimited,
        }));
      return setOverrides(id, entitlements);
    },
    onSuccess: () => done("Entitlement overrides saved."),
    onError: failed,
  });

  // --- Record cash payment ---------------------------------------------------
  const [cashOpen, setCashOpen] = useState(false);
  const [cashInvoice, setCashInvoice] = useState("");
  const [cashAmount, setCashAmount] = useState("");
  const [cashDate, setCashDate] = useState("");
  const [cashRef, setCashRef] = useState("");
  const cashKey = useRef(newIdempotencyKey());
  const cashMut = useMutation({
    mutationFn: () =>
      recordCashPayment(id, {
        invoiceId: cashInvoice,
        amount: Number(cashAmount),
        paidAtUtc: cashDate ? new Date(cashDate).toISOString() : new Date().toISOString(),
        reference: cashRef.trim() || undefined,
        idempotencyKey: cashKey.current,
      }),
    onSuccess: () => {
      cashKey.current = newIdempotencyKey();
      setCashOpen(false);
      done("Cash payment recorded.");
    },
    onError: failed,
  });

  const tenantName = str(pick(detail.data, "name", "tenantName"));
  const tenantStatus = str(pick(detail.data, "status", "state"));
  const invoiceOptions = useMemo(() => invoices.data?.items ?? [], [invoices.data]);

  if (detail.isLoading) {
    return (
      <div className="space-y-3">
        <Skeleton className="h-8 w-1/2" />
        <Skeleton className="h-32 w-full" />
      </div>
    );
  }
  if (detail.isError) {
    return <ErrorState message="This tenant could not be loaded." onRetry={() => void detail.refetch()} />;
  }

  return (
    <div className="space-y-4">
      <Link to="/platform/tenants" className="inline-flex items-center gap-1 text-sm font-medium text-brand underline">
        <ArrowLeft className="h-4 w-4" aria-hidden /> All tenants
      </Link>
      <PageHeader
        title={tenantName === "—" ? "Tenant detail" : tenantName}
        subtitle="Support view — details, store, recent orders and every platform action for this business."
        action={<Badge tone="brand">{tenantStatus}</Badge>}
      />
      <Feedback success={success} error={error} />

      <Card title="Business details">
        <KeyValueGrid data={detail.data} />
      </Card>

      <Card title="Store">
        {store.isLoading ? (
          <Skeleton className="h-16 w-full" />
        ) : store.isError ? (
          <p className="text-sm text-muted">No store found for this tenant, or it could not be loaded.</p>
        ) : (
          <KeyValueGrid data={store.data} />
        )}
      </Card>

      <Card title="Recent orders">
        {orders.isLoading ? (
          <Skeleton className="h-16 w-full" />
        ) : orders.isError ? (
          <p className="text-sm text-muted">Orders could not be loaded.</p>
        ) : (orders.data?.items ?? []).length === 0 ? (
          <EmptyState title="No orders yet" />
        ) : (
          <TableShell>
            <thead>
              <tr className="border-b border-line">
                <th className={thCls}>Order</th>
                <th className={thCls}>Status</th>
                <th className={thCls}>Total</th>
                <th className={thCls}>Placed</th>
              </tr>
            </thead>
            <tbody>
              {(orders.data?.items ?? []).slice(0, 10).map((o, i) => (
                <tr key={String(pick(o, "id") ?? i)} className="border-b border-line/60 last:border-0">
                  <td className={tdCls}>{str(pick(o, "orderNumber", "number", "id"))}</td>
                  <td className={tdCls}>{str(pick(o, "status"))}</td>
                  <td className={tdCls}>{pkr(num(pick(o, "total", "grandTotal", "totalAmount")))}</td>
                  <td className={tdCls}>{formatDateTime(str(pick(o, "placedAtUtc", "createdAtUtc", "createdAt")) === "—" ? undefined : String(pick(o, "placedAtUtc", "createdAtUtc", "createdAt")))}</td>
                </tr>
              ))}
            </tbody>
          </TableShell>
        )}
      </Card>

      <Card title="Tenant lifecycle">
        <div className="flex flex-wrap gap-2">
          {LIFECYCLE.map(({ action, label, destructive }) => (
            <Button
              key={action}
              variant={destructive ? "destructive" : "outline"}
              size="sm"
              onClick={() =>
                setConfirm({
                  title: `${label} this tenant?`,
                  body: `This will ${action} ${tenantName === "—" ? "this tenant" : tenantName}. You can reverse most actions later from this page.`,
                  label,
                  destructive,
                  run: () => lifecycleMut.mutate(action),
                })
              }
            >
              {label}
            </Button>
          ))}
        </div>
      </Card>

      <Card title="Subscription actions">
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div>
            <h3 className="mb-2 text-sm font-semibold text-ink">Assign a plan</h3>
            <Field label="Plan" htmlFor="td-plan">
              <Select id="td-plan" value={planId} onChange={(e) => { setPlanId(e.target.value); setVersionId(""); }}>
                <option value="">Choose a plan…</option>
                {(plans.data?.items ?? []).map((p) => (
                  <option key={p.id} value={p.id}>
                    {str(pick(p, "name", "code"))}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Plan version" htmlFor="td-version" optional>
              <Select id="td-version" value={versionId} onChange={(e) => setVersionId(e.target.value)} disabled={!planId}>
                <option value="">Latest published</option>
                {(versions.data?.items ?? []).map((v) => (
                  <option key={v.id} value={v.id}>
                    v{str(pick(v, "version"))} — {pkr(num(pick(v, "price", "amount")))}
                  </option>
                ))}
              </Select>
            </Field>
            <div className="grid gap-2 sm:grid-cols-2">
              <Field label="Agreed price" htmlFor="td-price" optional>
                <Input id="td-price" type="number" min="0" value={agreedPrice} onChange={(e) => setAgreedPrice(e.target.value)} />
              </Field>
              <Field label="Currency" htmlFor="td-currency" optional>
                <Input id="td-currency" placeholder="PKR" value={agreedCurrency} onChange={(e) => setAgreedCurrency(e.target.value)} />
              </Field>
            </div>
            <Button
              size="sm"
              disabled={!planId || assignMut.isPending}
              onClick={() =>
                setConfirm({
                  title: "Assign this plan?",
                  body: "The tenant's subscription will move to the selected plan version.",
                  label: "Assign plan",
                  run: () => assignMut.mutate(),
                })
              }
            >
              Assign plan
            </Button>
          </div>

          <div>
            <h3 className="mb-2 text-sm font-semibold text-ink">Manage current subscription</h3>
            <div className="mb-3 flex flex-wrap gap-2">
              <Button size="sm" variant="outline" disabled={subMut.isPending} onClick={() => subMut.mutate({ action: "reactivate" })}>
                Reactivate
              </Button>
              <Button
                size="sm"
                variant="destructive"
                disabled={subMut.isPending}
                onClick={() =>
                  setConfirm({
                    title: "Suspend this subscription?",
                    body: "The tenant keeps their data but loses paid access until reactivated.",
                    label: "Suspend",
                    destructive: true,
                    run: () => subMut.mutate({ action: "suspend" }),
                  })
                }
              >
                Suspend
              </Button>
            </div>
            <Field label="Days" htmlFor="td-days" helper="Used by extend trial and grace extension.">
              <Input id="td-days" type="number" min="1" value={days} onChange={(e) => setDays(e.target.value)} />
            </Field>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" disabled={subMut.isPending} onClick={() => subMut.mutate({ action: "extend-trial" })}>
                Extend trial
              </Button>
              <Button size="sm" variant="outline" disabled={subMut.isPending} onClick={() => subMut.mutate({ action: "grace-extension" })}>
                Grace extension
              </Button>
            </div>
            <div className="mt-4">
              <Button size="sm" onClick={() => { cashKey.current = newIdempotencyKey(); setCashOpen(true); }}>
                Record cash payment
              </Button>
            </div>
          </div>
        </div>
      </Card>

      <Card title="Entitlement overrides">
        {features.isLoading ? (
          <Skeleton className="h-16 w-full" />
        ) : features.isError ? (
          <p className="text-sm text-muted">Feature catalogue could not be loaded, so overrides cannot be edited.</p>
        ) : (
          <>
            <p className="mb-3 text-sm text-muted">
              Turn on “Override” for a feature, then set its value for this tenant only. Leave the value empty to clear it.
            </p>
            <div className="space-y-2">
              {(features.data?.items ?? []).map((f) => {
                const row = rows[f.key] ?? { on: false, booleanValue: "", numericValue: "", unlimited: false };
                const set = (patch: Partial<typeof row>) => setRows((prev) => ({ ...prev, [f.key]: { ...row, ...patch } }));
                return (
                  <div key={f.key} className="rounded-lg border border-line p-3">
                    <Switch checked={row.on} onChange={(v) => set({ on: v })} label={`${str(pick(f, "name", "key"))} (${f.key})`} />
                    {row.on ? (
                      <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-3">
                        <Select aria-label={`Boolean value for ${f.key}`} value={row.booleanValue} onChange={(e) => set({ booleanValue: e.target.value })}>
                          <option value="">Boolean: not set</option>
                          <option value="true">Boolean: on</option>
                          <option value="false">Boolean: off</option>
                        </Select>
                        <Input aria-label={`Numeric value for ${f.key}`} type="number" placeholder="Numeric limit" value={row.numericValue} onChange={(e) => set({ numericValue: e.target.value })} />
                        <label className="flex min-h-touch items-center gap-2 text-sm text-ink">
                          <input type="checkbox" checked={row.unlimited} onChange={(e) => set({ unlimited: e.target.checked })} className="h-4 w-4" />
                          Unlimited
                        </label>
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
            <Button className="mt-3" size="sm" disabled={overridesMut.isPending} onClick={() => overridesMut.mutate()}>
              Save overrides
            </Button>
          </>
        )}
      </Card>

      <Card title="Invoices">
        {invoices.isLoading ? (
          <Skeleton className="h-16 w-full" />
        ) : invoices.isError ? (
          <p className="text-sm text-muted">Invoices could not be loaded.</p>
        ) : invoiceOptions.length === 0 ? (
          <EmptyState title="No invoices yet" />
        ) : (
          <TableShell>
            <thead>
              <tr className="border-b border-line">
                <th className={thCls}>Invoice</th>
                <th className={thCls}>Amount</th>
                <th className={thCls}>Status</th>
                <th className={thCls}>Period</th>
                <th className={thCls}>Issued</th>
              </tr>
            </thead>
            <tbody>
              {invoiceOptions.map((inv) => (
                <tr key={inv.id} className="border-b border-line/60 last:border-0">
                  <td className={tdCls}>{str(pick(inv, "number", "invoiceNumber", "id"))}</td>
                  <td className={tdCls}>{pkr(num(pick(inv, "amount", "total", "amountDue")))}</td>
                  <td className={tdCls}>{str(pick(inv, "status"))}</td>
                  <td className={tdCls}>
                    {formatDate(str(pick(inv, "periodStartUtc")) === "—" ? undefined : String(pick(inv, "periodStartUtc")))} –{" "}
                    {formatDate(str(pick(inv, "periodEndUtc")) === "—" ? undefined : String(pick(inv, "periodEndUtc")))}
                  </td>
                  <td className={tdCls}>{formatDate(str(pick(inv, "issuedAtUtc", "createdAtUtc")) === "—" ? undefined : String(pick(inv, "issuedAtUtc", "createdAtUtc")))}</td>
                </tr>
              ))}
            </tbody>
          </TableShell>
        )}
      </Card>

      <Dialog open={cashOpen} onClose={() => setCashOpen(false)} title="Record cash payment">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            cashMut.mutate();
          }}
        >
          <Field label="Invoice" htmlFor="td-cash-invoice">
            <Select id="td-cash-invoice" value={cashInvoice} onChange={(e) => setCashInvoice(e.target.value)} required>
              <option value="">Choose an invoice…</option>
              {invoiceOptions.map((inv) => (
                <option key={inv.id} value={inv.id}>
                  {str(pick(inv, "number", "invoiceNumber", "id"))} — {pkr(num(pick(inv, "amount", "total", "amountDue")))}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Amount received (PKR)" htmlFor="td-cash-amount">
            <Input id="td-cash-amount" type="number" min="0" step="0.01" value={cashAmount} onChange={(e) => setCashAmount(e.target.value)} required />
          </Field>
          <Field label="Date paid" htmlFor="td-cash-date" optional>
            <Input id="td-cash-date" type="date" value={cashDate} onChange={(e) => setCashDate(e.target.value)} />
          </Field>
          <Field label="Reference / note" htmlFor="td-cash-ref" optional>
            <Input id="td-cash-ref" value={cashRef} onChange={(e) => setCashRef(e.target.value)} />
          </Field>
          <Button type="submit" className="w-full" disabled={cashMut.isPending || !cashInvoice}>
            {cashMut.isPending ? "Saving…" : "Record payment"}
          </Button>
        </form>
      </Dialog>

      <ConfirmDialog
        open={!!confirm}
        title={confirm?.title ?? ""}
        body={confirm?.body ?? ""}
        confirmLabel={confirm?.label ?? "Confirm"}
        destructive={confirm?.destructive}
        busy={lifecycleMut.isPending || assignMut.isPending || subMut.isPending}
        onClose={() => setConfirm(null)}
        onConfirm={() => confirm?.run()}
      />
    </div>
  );
}
