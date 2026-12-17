import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useParams } from "react-router-dom";
import { ArrowLeft } from "lucide-react";
import { ConfirmDialog, EmptyState, ErrorState, Field, PageHeader } from "@/components/shared";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input, Select, Textarea } from "@/components/ui/input";
import { Badge, Skeleton, Switch } from "@/components/ui/misc";
import { ORDER_STATUS } from "@/lib/enums";
import { formatDate, formatDateTime } from "@/lib/format";
import { money } from "@/features/subscription/model";
import { enumName } from "@/lib/utils";
import {
  assignPlan, deleteTenant, extendGrace, extendTrial, getTenant, getTenantInvoices,
  getTenantOrder, getTenantOrders, listFeatures, listPlanVersions, listPlans,
  reactivateSubscription, recordCashPayment, setOverrides, suspendSubscription,
  tenantLifecycle, type EntitlementOverride, type InvoiceDto, type TenantLifecycleAction,
} from "./api";
import {
  assignableVersion, billingCycleName, diffOverrides, invoiceStatusName, isPayableInvoice,
  subscriptionActions, subscriptionStatusName, tenantLifecycleActions,
} from "./contract";
import { featureTypeName, planStatusName } from "./planContract";
import { P, usePlatformAccess } from "./platformAccess";
import { Card, Feedback, Pager, TableShell, errText, num, pick, str, tdCls, thCls } from "./shared";
import { knownFeatureKey } from "./featureKeys";

const LIFECYCLE_LABEL: Record<string, string> = {
  activate: "Activate", suspend: "Suspend", archive: "Archive", restore: "Restore", delete: "Delete tenant",
};

/** Plain name for a feature key, raw key kept beside it — never key alone. */
function featurePlainName(key: string, catalogueName?: string | null): string {
  return catalogueName?.trim() || knownFeatureKey(key)?.name || key;
}

interface OverrideRow { on: boolean; booleanValue: string; numericValue: string; unlimited: boolean }
const emptyRow = (): OverrideRow => ({ on: false, booleanValue: "", numericValue: "", unlimited: false });

/** Whitelist support details from the full order contract. Customer contact,
 * delivery address, free-text notes, payment references, and actor IDs stay
 * out of the platform screen; support can still see the order's work state. */
function SafeOrderSupportDetails({ data }: { data: Record<string, unknown> }) {
  const items = Array.isArray(data.items) ? data.items as Record<string, unknown>[] : [];
  const total = num(pick(data, "total"));
  const paid = num(pick(data, "amountPaid"));
  const currency = str(pick(data, "currency"));
  return (
    <div className="mt-3 rounded-card border border-line bg-page p-4">
      <p className="mb-3 text-xs font-semibold uppercase tracking-wide text-muted">Support view · customer details hidden</p>
      <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
        <div className="flex justify-between gap-3"><dt className="text-muted">Order status</dt><dd className="font-medium">{str(pick(data, "status"))}</dd></div>
        <div className="flex justify-between gap-3"><dt className="text-muted">Payment status</dt><dd className="font-medium">{str(pick(data, "paymentStatus"))}</dd></div>
        <div className="flex justify-between gap-3"><dt className="text-muted">Order type</dt><dd className="font-medium">{str(pick(data, "orderType"))}</dd></div>
        <div className="flex justify-between gap-3"><dt className="text-muted">Fulfilment</dt><dd className="font-medium">{str(pick(data, "fulfillmentStatus"))}</dd></div>
        <div className="flex justify-between gap-3"><dt className="text-muted">Total</dt><dd className="font-medium">{money(total, currency === "—" ? undefined : currency)}</dd></div>
        <div className="flex justify-between gap-3"><dt className="text-muted">Paid</dt><dd className="font-medium">{money(paid, currency === "—" ? undefined : currency)}</dd></div>
      </dl>
      <h3 className="mb-2 mt-4 text-sm font-semibold">Items in the order</h3>
      {items.length === 0 ? <p className="text-sm text-muted">No item details were returned.</p> : (
        <ul className="divide-y divide-line/70">
          {items.map((item, index) => (
            <li key={str(pick(item, "id")) === "—" ? index : str(pick(item, "id"))} className="flex flex-wrap justify-between gap-x-4 gap-y-1 py-2 text-sm">
              <span className="font-medium">{str(pick(item, "productName", "name"))}{pick(item, "variantName") ? ` · ${str(pick(item, "variantName"))}` : ""} <span className="font-normal text-muted">× {str(pick(item, "quantity"))}</span></span>
              <span>{money(num(pick(item, "lineTotal")), currency === "—" ? undefined : currency)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * The ONE invoices table for this tenant (UX-013: two cards with differing
 * columns used to render the same query). Columns are the union of both old
 * copies — Paid and Issued from the second, plain "Still owed", the honest
 * total and the retryable error from the first — so nothing either copy
 * showed is lost. Self-contained so the B4 tab split can relocate it as-is.
 */
function TenantInvoicesCard({
  items, totalCount, isLoading, isError, onRetry,
}: {
  items: InvoiceDto[];
  totalCount: number;
  isLoading: boolean;
  isError: boolean;
  onRetry: () => void;
}) {
  return (
    <Card title="Invoices">
      {isLoading ? (
        <Skeleton className="h-16 w-full" />
      ) : isError ? (
        <ErrorState message="Invoices could not be loaded." onRetry={onRetry} />
      ) : items.length === 0 ? (
        <EmptyState title="No invoices yet" />
      ) : (
        <>
          <TableShell>
            <thead>
              <tr className="border-b border-line">
                <th className={thCls}>Invoice</th>
                <th className={thCls}>Status</th>
                <th className={thCls}>Total</th>
                <th className={thCls}>Paid</th>
                <th className={thCls}>Still owed</th>
                <th className={thCls}>Issued / due</th>
              </tr>
            </thead>
            <tbody>
              {items.map((inv) => (
                <tr key={inv.id} className="border-b border-line/60 last:border-0">
                  <td className={tdCls}>
                    <span className="font-mono text-xs">{inv.number}</span>
                    <span className="block text-xs text-muted">
                      {formatDate(inv.periodStartUtc)} – {formatDate(inv.periodEndUtc)}
                    </span>
                  </td>
                  <td className={tdCls}><Badge tone="brand">{invoiceStatusName(inv.status)}</Badge></td>
                  <td className={tdCls}>{money(inv.total, inv.currency)}</td>
                  <td className={tdCls}>{money(inv.paid, inv.currency)}</td>
                  <td className={tdCls}>{money(inv.outstanding, inv.currency)}</td>
                  <td className={tdCls}>
                    {formatDate(inv.issuedAtUtc)}
                    <span className="block text-xs text-muted">due {formatDate(inv.dueAtUtc)}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </TableShell>
          <p className="mt-2 text-sm text-muted" role="status">
            All {totalCount} invoice(s) for this business.
          </p>
        </>
      )}
    </Card>
  );
}

/**
 * Delete-tenant confirmation to the erasure page's standard (UX-014;
 * ErasurePage identity echo + scope + typed + reason): the business is
 * echoed back by name and shop address, the deletion scope is listed
 * (verified against the backend purge: tenant/settings/members/access,
 * store+slug, catalog, orders/customers, delivery, COD payments go;
 * subscription billing records and the audit trail stay), the admin must
 * type the shop address (business name when there is no store) exactly,
 * and a reason is required before the delete button unlocks. Wording is
 * deliberately unlike Suspend/Archive: this is permanent, nothing is
 * restored afterwards. A failed delete keeps this dialog open with the
 * error inside it, where the admin is looking.
 *
 * The reason is sent with the DELETE and recorded in the platform audit
 * detail ("deleted; reason: …"), like suspend/archive reasons.
 */
function DeleteTenantDialog({
  open, tenantName, slug, busy, error, onClose, onConfirm,
}: {
  open: boolean;
  tenantName: string;
  slug: string | null;
  busy: boolean;
  error: string | null;
  onClose: () => void;
  onConfirm: (reason: string) => void;
}) {
  const [typed, setTyped] = useState("");
  const [reason, setReason] = useState("");
  // Fresh gate every time the dialog opens — a typed echo from an earlier
  // open must never unlock a later one.
  useEffect(() => {
    if (open) { setTyped(""); setReason(""); }
  }, [open ]);
  const echo = slug ?? tenantName;
  const echoOk = typed.trim() === echo;
  const reasonOk = reason.trim().length > 0;
  return (
    <Dialog
      open={open}
      onClose={busy ? () => {} : onClose}
      title={`Delete "${tenantName}" permanently?`}
      size="sm"
      footer={
        <div className="flex gap-2">
          <Button variant="outline" className="flex-1" disabled={busy} onClick={onClose}>
            Go back
          </Button>
          <Button
            variant="destructive"
            className="flex-1"
            disabled={!echoOk || !reasonOk || busy}
            onClick={() => onConfirm(reason.trim())}
          >
            {busy ? "Deleting…" : `Delete "${tenantName}" permanently`}
          </Button>
        </div>
      }
    >
      <div className="space-y-3 text-sm leading-snug text-ink">
        <p>
          You are about to permanently delete the archived business{" "}
          <strong>"{tenantName}"</strong>
          {slug ? <> (shop address <span className="font-mono text-xs">{slug}</span>)</> : null}.
          This is not suspending or archiving — afterwards there is nothing to restore.
        </p>
        <div>
          <p className="font-semibold">What will be removed:</p>
          <ul className="mt-1 list-disc space-y-1 ps-5">
            <li>The business account, its settings, staff memberships and access roles.</li>
            <li>
              The store and its branches
              {slug ? <> — the shop address <span className="font-mono text-xs">{slug}</span> is released and can be reused</> : null}.
            </li>
            <li>The menu, orders, customer details, delivery records and order payment records.</li>
            <li>
              Its subscription. Invoice and subscription payment records are kept for the
              books where they exist, and the platform audit record of this deletion stays.
            </li>
          </ul>
          <p className="mt-2 font-semibold">This cannot be undone.</p>
        </div>
        <Field
          label="Why is this business being deleted?"
          htmlFor="td-delete-reason"
          helper="Required. It is recorded in the platform audit trail with this deletion (500 characters at most)."
        >
          <Textarea
            id="td-delete-reason"
            value={reason}
            maxLength={500}
            onChange={(e) => setReason(e.target.value)}
          />
        </Field>
        <Field
          label={slug ? `Type the shop address "${slug}" to confirm` : `Type the business name "${tenantName}" to confirm`}
          htmlFor="td-delete-echo"
          error={typed.trim() && !echoOk ? `That does not match "${echo}" — check it and type it exactly.` : undefined}
        >
          <Input
            id="td-delete-echo"
            value={typed}
            autoComplete="off"
            onChange={(e) => setTyped(e.target.value)}
          />
        </Field>
        {error ? (
          <p role="alert" className="rounded-control bg-danger/10 px-3 py-2 font-medium text-danger">
            {error}
          </p>
        ) : null}
      </div>
    </Dialog>
  );
}

export default function TenantDetailPage() {
  const { id = "" } = useParams();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [success, setSuccess] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<{ title: string; body: string; label: string; destructive?: boolean; run: () => void } | null>(null);

  // Permission-true inside the page too: the route needs support-read, but
  // lifecycle needs tenants.manage_status / tenants.delete and every
  // subscription action (assign, overrides, cash, invoices, plans,
  // features) needs platform.subscriptions.manage — a read-only support
  // role must not see buttons or fire requests its role cannot use.
  const { can } = usePlatformAccess();
  const canSubs = can(P.subscriptionsManage);
  const canLifecycle = can(P.tenantsManageStatus);
  const canDeleteTenant = can(P.tenantsDelete);
  const detail = useQuery({ queryKey: ["platform", "tenant", id], queryFn: () => getTenant(id), enabled: !!id });
  const [ordersPage, setOrdersPage] = useState(1);
  const orders = useQuery({
    queryKey: ["platform", "tenant", id, "orders", ordersPage],
    queryFn: () => getTenantOrders(id, ordersPage, 20),
    enabled: !!id,
  });
  const invoices = useQuery({ queryKey: ["platform", "tenant", id, "invoices"], queryFn: () => getTenantInvoices(id), enabled: !!id && canSubs });
  const plans = useQuery({ queryKey: ["platform", "plans"], queryFn: () => listPlans(), enabled: canSubs });
  const features = useQuery({ queryKey: ["platform", "features"], queryFn: () => listFeatures(), enabled: canSubs });

  const tenant = detail.data?.tenant;
  const subscription = detail.data?.subscription ?? null;
  const store = detail.data?.store ?? null;

  function done(message: string) {
    setSuccess(message); setError(null); setConfirm(null);
    void qc.invalidateQueries({ queryKey: ["platform", "tenant", id] });
    void qc.invalidateQueries({ queryKey: ["platform", "tenants"] });
    void qc.invalidateQueries({ queryKey: ["platform", "subscriptions"] });
  }
  function failed(err: unknown) { setError(errText(err)); setConfirm(null); }

  // --- Tenant lifecycle (gated by status, reason for suspend/archive) -----
  const [lifecycleReason, setLifecycleReason] = useState("");
  const lifecycleMut = useMutation({
    mutationFn: (action: TenantLifecycleAction) => tenantLifecycle(id, action, lifecycleReason),
    onSuccess: (_d, action) => done(action === "restore" ? "Tenant restored as Suspended. Activate it when it should trade again." : `Tenant ${{ activate: "activated", suspend: "suspended", archive: "archived", restore: "restored" }[action]}.`),
    onError: failed,
  });
  // Delete has its own erasure-standard dialog (UX-014), not the generic
  // lifecycle confirm. Failure stays inside that dialog (feedback in
  // place); success leaves for the list because this tenant no longer
  // exists to show.
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const deleteMut = useMutation({
    // The dialog's reason is sent with the DELETE and recorded in the
    // platform audit detail (see DeleteTenantDialog note).
    mutationFn: (reason: string) => deleteTenant(id, reason),
    onSuccess: () => { setDeleteOpen(false); navigate("/platform/tenants"); },
    onError: (err) => setDeleteError(errText(err)),
  });

  // --- Assign plan (P-5) ----------------------------------------------------
  const [planId, setPlanId] = useState("");
  const [billingCycle, setBillingCycle] = useState<0 | 1>(0);
  const [agreedPrice, setAgreedPrice] = useState("");
  const [trialDays, setTrialDays] = useState("");
  const [startsAt, setStartsAt] = useState("");
  const [assignReason, setAssignReason] = useState("");
  const publishedPlans = (plans.data?.items ?? []).filter((p) => planStatusName(p.status) === "Published");
  const versions = useQuery({
    queryKey: ["platform", "plans", planId, "versions"],
    queryFn: () => listPlanVersions(planId),
    enabled: !!planId && canSubs,
  });
  const assignable = versions.data ? assignableVersion(versions.data) : null;
  // Validate-first, mirroring AssignSubscriptionRequestValidator: agreed
  // price ≥ 0 with at most two decimals; trial days a whole 0–365.
  const priceError = agreedPrice.trim() && (!Number.isFinite(Number(agreedPrice)) || Number(agreedPrice) < 0 || !/^\d+(\.\d{1,2})?$/.test(agreedPrice.trim()))
    ? "Agreed price must be 0 or more, with at most two decimal places." : undefined;
  const trialError = trialDays.trim() && (!Number.isInteger(Number(trialDays)) || Number(trialDays) < 0 || Number(trialDays) > 365)
    ? "Trial days must be a whole number from 0 to 365." : undefined;
  const assignMut = useMutation({
    mutationFn: () => {
      if (!assignable) throw new Error("This plan has no published version that can be assigned yet.");
      return assignPlan(id, {
        planVersionId: assignable.id,
        billingCycle,
        agreedPrice: agreedPrice.trim() ? Number(agreedPrice) : null,
        trialDays: trialDays.trim() ? Number(trialDays) : null,
        startsAtUtc: startsAt ? new Date(startsAt).toISOString() : null,
        reason: assignReason.trim() || null,
      });
    },
    onSuccess: () => done("Plan assigned to this tenant."),
    onError: failed,
  });

  // --- Subscription quick actions (P-1/P-2/P-19) ---------------------------
  const [days, setDays] = useState("14");
  const [actionReason, setActionReason] = useState("");
  const daysNum = Number(days);
  const subMut = useMutation({
    mutationFn: (action: "suspend" | "reactivate" | "extend-trial" | "grace-extension") => {
      if (action === "suspend") return suspendSubscription(id, actionReason);
      if (action === "reactivate") return reactivateSubscription(id, actionReason);
      if (action === "extend-trial") return extendTrial(id, daysNum, actionReason);
      return extendGrace(id, daysNum, actionReason);
    },
    onSuccess: (_d, action) => done({
        suspend: "Subscription suspended. The tenant keeps their data but loses paid access until reactivated.",
        reactivate: "Subscription reactivated.",
        "extend-trial": "Free trial extended.",
        "grace-extension": "Grace period extended — the tenant has more time to pay.",
      }[action]),
    onError: failed,
  });
  const allowed = subscriptionActions(subscription?.status);

  // --- Overrides editor (P-9: preloaded by diffing effective vs plan) ------
  const subVersions = useQuery({
    queryKey: ["platform", "plans", subscription?.planId, "versions"],
    queryFn: () => listPlanVersions(subscription!.planId),
    enabled: !!subscription?.planId && canSubs,
  });
  const planEntitlements = useMemo(() => {
    if (!subscription || !subVersions.data) return null;
    return subVersions.data.find((v) => v.id === subscription.planVersionId)?.entitlements ?? null;
  }, [subscription, subVersions.data]);
  const existingOverrides = useMemo(
    () => (subscription && planEntitlements ? diffOverrides(subscription.entitlements ?? [], planEntitlements) : null),
    [subscription, planEntitlements],
  );
  const [rows, setRows] = useState<Record<string, OverrideRow>>({});
  const [overrideReason, setOverrideReason] = useState("");
  const preloadedFor = useRef<string | null>(null);
  useEffect(() => {
    if (!subscription || !existingOverrides || !features.data) return;
    const key = `${subscription.id}:${existingOverrides.map((e) => e.featureKey).join(",")}`;
    if (preloadedFor.current === key) return;
    preloadedFor.current = key;
    const next: Record<string, OverrideRow> = {};
    for (const f of features.data.items) next[f.key] = emptyRow();
    for (const e of existingOverrides) {
      next[e.featureKey] = {
        on: true,
        booleanValue: e.booleanValue == null ? "" : String(e.booleanValue),
        numericValue: e.numericValue == null ? "" : String(e.numericValue),
        unlimited: e.unlimited === true,
      };
    }
    setRows(next);
  }, [subscription, existingOverrides, features.data]);

  const activeFeatures = (features.data?.items ?? []).filter((f) => f.active);
  function buildOverrides(): EntitlementOverride[] | string {
    const out: EntitlementOverride[] = [];
    for (const f of activeFeatures) {
      const r = rows[f.key];
      if (!r?.on) continue;
      if (featureTypeName(f.type) === "Boolean") {
        if (r.booleanValue === "") return `Choose on or off for ${f.name}.`;
        out.push({ featureKey: f.key, booleanValue: r.booleanValue === "true", numericValue: null, unlimited: false });
      } else if (r.unlimited && f.unlimitedAllowed) {
        out.push({ featureKey: f.key, booleanValue: null, numericValue: null, unlimited: true });
      } else {
        const n = Number(r.numericValue);
        if (r.numericValue.trim() === "" || !Number.isFinite(n) || n < 0)
          return `Write a limit of 0 or more for ${f.name}, or turn its override off.`;
        // A required feature overridden to 0 gives the shop none of it, so
        // 0 does not count as included — blocked here and by the backend
        // (400 subscription.invalid_override, whose detail is shown as-is).
        if (f.mandatory && n === 0)
          return `${f.name} is required in every plan, so an override limit of 0 does not count — it would give this shop none of it. Enter 1 or more${f.unlimitedAllowed ? ", mark it unlimited," : ""} or turn its override off.`;
        out.push({ featureKey: f.key, booleanValue: null, numericValue: n, unlimited: false });
      }
    }
    return out;
  }
  const overridesMut = useMutation({
    mutationFn: (entitlements: EntitlementOverride[]) => setOverrides(id, entitlements, overrideReason),
    onSuccess: () => { preloadedFor.current = null; done("Custom feature overrides saved."); },
    onError: failed,
  });
  function saveOverrides() {
    const built = buildOverrides();
    if (typeof built === "string") { setError(built); return; }
    const removed = (existingOverrides ?? []).filter((e) => !built.some((b) => b.featureKey === e.featureKey));
    if (removed.length > 0) {
      setConfirm({
        title: "Remove existing overrides?",
        body: `Saving replaces all overrides. These will be removed and the plan value will apply again: ${removed.map((e) => `${featurePlainName(e.featureKey)} (${e.featureKey})`).join(", ")}.`,
        label: "Save overrides",
        destructive: true,
        run: () => overridesMut.mutate(built),
      });
    } else {
      overridesMut.mutate(built);
    }
  }

  // --- Record cash payment (P-10) -------------------------------------------
  const [cashOpen, setCashOpen] = useState(false);
  const [cashInvoice, setCashInvoice] = useState("");
  const [cashAmount, setCashAmount] = useState("");
  const [cashNote, setCashNote] = useState("");
  const payableInvoices = (invoices.data?.items ?? []).filter(isPayableInvoice);
  const selectedInvoice = payableInvoices.find((inv) => inv.id === cashInvoice);
  const cashExact = !!selectedInvoice && Number(cashAmount) === selectedInvoice.outstanding;
  const cashMut = useMutation({
    mutationFn: () => recordCashPayment(id, { invoiceId: cashInvoice, amount: Number(cashAmount), note: cashNote }),
    onSuccess: () => { setCashOpen(false); setCashInvoice(""); setCashAmount(""); setCashNote(""); done("Cash payment recorded."); },
    onError: failed,
  });

  // --- Order drill-down (P-18) ----------------------------------------------
  const [openOrderId, setOpenOrderId] = useState<string | null>(null);
  const orderDetail = useQuery({
    queryKey: ["platform", "tenant", id, "order", openOrderId],
    queryFn: () => getTenantOrder(id, openOrderId!),
    enabled: !!openOrderId,
  });

  if (detail.isLoading) {
    return <div className="space-y-3"><Skeleton className="h-8 w-1/2" /><Skeleton className="h-32 w-full" /></div>;
  }
  if (detail.isError || !tenant) {
    return <ErrorState message="This tenant could not be loaded." onRetry={() => void detail.refetch()} />;
  }

  const lifecycleActions = tenantLifecycleActions(tenant.status);
  return (
    <div className="space-y-4">
      <Link to="/platform/tenants" className="inline-flex items-center gap-1 text-sm font-medium text-brand underline">
        <ArrowLeft className="h-4 w-4" aria-hidden /> All tenants
      </Link>
      <PageHeader
        title={tenant.name}
        subtitle="Business details, subscription, store and orders — plus the platform actions your role allows."
        action={<Badge tone="brand">{tenant.status}</Badge>}
      />
      <Feedback success={success} error={error} />
      <p className="rounded-card border border-line bg-surface px-4 py-3 text-sm text-muted" role="note">
        {canSubs || canLifecycle || canDeleteTenant
          ? "You are viewing this business with platform support access (read-only). The action cards below appear only where your role also holds the matching admin permission — each action is checked again by the server."
          : "You are viewing this business with platform support access only: everything here is read-only for your role. Subscription and lifecycle changes need the matching admin permissions."}
      </p>

      <Card title="Business details">
        <dl className="grid grid-cols-1 gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
          <div className="flex justify-between gap-3 border-b border-line/60 pb-1"><dt className="text-muted">Name</dt><dd className="font-medium">{tenant.name}</dd></div>
          <div className="flex justify-between gap-3 border-b border-line/60 pb-1"><dt className="text-muted">Status</dt><dd className="font-medium">{tenant.status}{tenant.statusReason ? ` — ${tenant.statusReason}` : ""}</dd></div>
          <div className="flex justify-between gap-3 border-b border-line/60 pb-1"><dt className="text-muted">Tenant ID</dt><dd className="break-all font-mono text-xs">{tenant.id}</dd></div>
          <div className="flex justify-between gap-3 border-b border-line/60 pb-1"><dt className="text-muted">Joined</dt><dd className="font-medium">{formatDate(tenant.createdAt)}</dd></div>
          <div className="flex justify-between gap-3 border-b border-line/60 pb-1"><dt className="text-muted">Status changed</dt><dd className="font-medium">{formatDateTime(tenant.statusChangedAt)}</dd></div>
        </dl>
      </Card>

      <Card title="Subscription">
        {subscription ? (
          <>
          <dl className="grid grid-cols-1 gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
            <div className="flex justify-between gap-3 border-b border-line/60 pb-1"><dt className="text-muted">Plan</dt><dd className="font-medium">{subscription.planName} v{subscription.planVersion} · {billingCycleName(subscription.billingCycle)}</dd></div>
            <div className="flex justify-between gap-3 border-b border-line/60 pb-1"><dt className="text-muted">Status</dt><dd><Badge tone="brand">{subscriptionStatusName(subscription.status)}</Badge></dd></div>
            <div className="flex justify-between gap-3 border-b border-line/60 pb-1"><dt className="text-muted">Agreed price</dt><dd className="font-medium">{money(subscription.agreedPrice, subscription.currency)}</dd></div>
            <div className="flex justify-between gap-3 border-b border-line/60 pb-1"><dt className="text-muted">Started</dt><dd className="font-medium">{formatDate(subscription.startsAtUtc)}</dd></div>
            <div className="flex justify-between gap-3 border-b border-line/60 pb-1"><dt className="text-muted">Period ends</dt><dd className="font-medium">{formatDate(subscription.currentPeriodEndsAtUtc ?? undefined)}</dd></div>
            <div className="flex justify-between gap-3 border-b border-line/60 pb-1"><dt className="text-muted">Trial ends</dt><dd className="font-medium">{formatDate(subscription.trialEndsAtUtc ?? undefined)}</dd></div>
            <div className="flex justify-between gap-3 border-b border-line/60 pb-1"><dt className="text-muted">Grace ends</dt><dd className="font-medium">{formatDate(subscription.graceEndsAtUtc ?? undefined)}{subscription.graceExtensionDays ? ` (+${subscription.graceExtensionDays} granted)` : ""}</dd></div>
            <div className="flex justify-between gap-3 border-b border-line/60 pb-1"><dt className="text-muted">Cancels at</dt><dd className="font-medium">{formatDate(subscription.cancelAtUtc ?? undefined)}</dd></div>
            {subscription.pendingPlanChangeStatus ? (
              <div className="flex justify-between gap-3 border-b border-line/60 pb-1"><dt className="text-muted">Pending plan change</dt><dd className="font-medium">{subscription.pendingPlanName ?? "—"} · {billingCycleName(subscription.pendingBillingCycle ?? 0)} from {formatDate(subscription.pendingChangeAtUtc ?? undefined)} <Badge tone="brand">{subscription.pendingPlanChangeStatus}</Badge></dd></div>
            ) : null}
            {(subscription.entitlements ?? []).some((e) => e.source === "Override") ? (
              <div className="flex justify-between gap-3 border-b border-line/60 pb-1"><dt className="text-muted">Custom overrides for this business</dt><dd className="text-end font-medium">{(subscription.entitlements ?? []).filter((e) => e.source === "Override").map((e) => `${featurePlainName(e.featureKey)} (${e.featureKey})`).join(", ")} <Badge tone="brand">Override</Badge></dd></div>
            ) : null}
          </dl>
          {(subscription.entitlements ?? []).length > 0 ? (
            <div className="mt-3">
              <h3 className="mb-1 text-sm font-semibold text-ink">What their plan includes</h3>
              <ul className="space-y-1 text-sm">
                {(subscription.entitlements ?? []).map((e) => (
                  <li key={e.featureKey} className="flex flex-wrap justify-between gap-2 border-b border-line/60 pb-1">
                    <span>
                      {featurePlainName(e.featureKey)}{" "}
                      <span className="font-mono text-xs text-muted">{e.featureKey}</span>
                      {e.source === "Override" ? <> <Badge tone="brand">Custom override</Badge></> : null}
                    </span>
                    <span className="font-medium">
                      {e.unlimited
                        ? "Unlimited"
                        : e.numericValue != null
                          ? e.numericValue
                          : e.booleanValue != null
                            ? e.booleanValue
                              ? "On"
                              : "Off"
                            : "—"}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          </>
        ) : (
          <p className="text-sm text-muted">
            {canSubs
              ? "No subscription yet — assign a plan below."
              : "No subscription yet. Assigning a plan needs the subscription admin permission."}
          </p>
        )}
      </Card>

      <Card title="Store">
        {store ? (
          <div className="space-y-2 text-sm">
            <p><span className="font-medium">{store.slug}</span> · {store.status} · {store.isPublic ? "Public" : "Not public"}</p>
            {store.branches.length > 0 ? (
              <ul className="space-y-1">
                {store.branches.map((b) => (
                  <li key={b.branchId} className="flex justify-between gap-3 border-b border-line/60 pb-1">
                    <span>{b.name} <span className="font-mono text-xs text-muted">{b.code}</span>{b.isMain ? " · main" : ""}</span>
                    <span className="text-muted">{b.status}</span>
                  </li>
                ))}
              </ul>
            ) : <p className="text-muted">No branches yet.</p>}
          </div>
        ) : (
          <p className="text-sm text-muted">No store found for this tenant.</p>
        )}
      </Card>

      {canSubs ? (
        <TenantInvoicesCard
          items={invoices.data?.items ?? []}
          totalCount={invoices.data?.totalCount ?? 0}
          isLoading={invoices.isLoading}
          isError={invoices.isError}
          onRetry={() => void invoices.refetch()}
        />
      ) : null}

      <Card title="Orders (support view)">
        {orders.isLoading ? (
          <Skeleton className="h-16 w-full" />
        ) : orders.isError ? (
          <ErrorState message="Orders could not be loaded." onRetry={() => void orders.refetch()} />
        ) : (orders.data?.items ?? []).length === 0 ? (
          <EmptyState title="No orders yet" />
        ) : (
          <>
            <TableShell>
              <thead><tr className="border-b border-line">
                <th className={thCls}>Order</th><th className={thCls}>Status</th>
                <th className={thCls}>Total</th><th className={thCls}>Placed</th><th className={thCls}>Open</th>
              </tr></thead>
              <tbody>
                {(orders.data?.items ?? []).map((o, i) => {
                  const oid = str(pick(o, "id"));
                  return (
                    <tr key={oid !== "—" ? oid : i} className="border-b border-line/60 last:border-0">
                      <td className={tdCls}>{str(pick(o, "orderNumber", "number", "id"))}</td>
                      <td className={tdCls}>{enumName(pick(o, "status"), ORDER_STATUS) || "—"}</td>
                      <td className={tdCls}>{money(num(pick(o, "total")), str(pick(o, "currency")) === "—" ? undefined : str(pick(o, "currency")))}</td>
                      <td className={tdCls}>{formatDateTime(str(pick(o, "placedAtUtc", "createdAtUtc", "createdAt")) === "—" ? undefined : String(pick(o, "placedAtUtc", "createdAtUtc", "createdAt")))}</td>
                      <td className={tdCls}>
                        {oid !== "—" ? (
                          <Button size="sm" variant="outline" onClick={() => setOpenOrderId(openOrderId === oid ? null : oid)}>
                            {openOrderId === oid ? "Close" : "View"}
                          </Button>
                        ) : "—"}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </TableShell>
            <div className="mt-3">
              <Pager page={ordersPage} pageSize={20} totalCount={orders.data?.totalCount ?? 0} onPage={setOrdersPage} noun="orders" />
            </div>
            {openOrderId ? (
              <div className="mt-3 rounded-control border border-line p-3">
                {orderDetail.isLoading ? <Skeleton className="h-16 w-full" />
                  : orderDetail.isError ? <p className="text-sm text-muted">This order could not be loaded.</p>
                  : <SafeOrderSupportDetails data={orderDetail.data ?? {}} />}
              </div>
            ) : null}
          </>
        )}
      </Card>

      {canLifecycle || canDeleteTenant ? (
      <Card title="Tenant lifecycle">
        <Field label="Reason" htmlFor="td-lifecycle-reason" optional helper="Recorded for suspend and archive (500 characters at most). Delete tenant asks for its own reason and typed confirmation.">
          <Input id="td-lifecycle-reason" maxLength={500} value={lifecycleReason} onChange={(e) => setLifecycleReason(e.target.value)} />
        </Field>
        <div className="flex flex-wrap gap-2">
          {lifecycleActions.filter((a) => (a === "delete" ? canDeleteTenant : canLifecycle)).map((action) => (
            <Button key={action} size="sm"
              variant={action === "suspend" || action === "archive" || action === "delete" ? "destructive" : "outline"}
              disabled={lifecycleMut.isPending || deleteMut.isPending}
              onClick={() => {
                if (action === "delete") {
                  // Erasure-standard dialog (identity echo + scope + typed
                  // + reason), never the generic lifecycle confirm.
                  setDeleteError(null);
                  setDeleteOpen(true);
                  return;
                }
                setConfirm({
                  title: `${LIFECYCLE_LABEL[action]} this tenant?`,
                  body: action === "restore"
                    ? `${tenant.name} comes back as Suspended, not Active. Activate it afterwards if it should trade again.`
                    : `This will ${action} ${tenant.name}.`,
                  label: LIFECYCLE_LABEL[action] ?? action,
                  destructive: action !== "activate" && action !== "restore",
                  run: () => lifecycleMut.mutate(action),
                });
              }}>
              {LIFECYCLE_LABEL[action]}
            </Button>
          ))}
          {lifecycleActions.length === 0 ? <p className="text-sm text-muted">No lifecycle action is available from {tenant.status}.</p> : null}
        </div>
      </Card>
      ) : null}

      {canSubs ? (<>
      <Card title="Subscription actions">
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div>
            <h3 className="mb-2 text-sm font-semibold text-ink">Assign a plan</h3>
            {subscription && !["Expired", "Cancelled"].includes(subscriptionStatusName(subscription.status)) ? (
              <p className="mb-2 text-sm text-muted">
                This tenant already has a current subscription ({subscription.planName}, {subscriptionStatusName(subscription.status)}).
                Assigning is refused while a current subscription exists.
              </p>
            ) : subscription ? (
              <p className="mb-2 text-sm text-muted">
                The last subscription ({subscription.planName}) has {subscriptionStatusName(subscription.status).toLowerCase()},
                so a new plan can be assigned. For an expired subscription, a grace extension can also revive it instead.
              </p>
            ) : null}
            <Field label="Plan" htmlFor="td-plan" helper="Only published, already-live plans can be assigned — including hidden (private) plans, which tenants cannot choose themselves.">
              <Select id="td-plan" value={planId} onChange={(e) => setPlanId(e.target.value)}>
                <option value="">Choose a plan…</option>
                {publishedPlans.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </Select>
            </Field>
            {planId ? (
              versions.isLoading ? <Skeleton className="mb-3 h-10 w-full" />
              : assignable ? (
                <p className="mb-3 rounded-control bg-brand-soft/50 px-3 py-2 text-sm text-ink">
                  Version v{assignable.versionNumber} — {money(assignable.monthlyPrice, assignable.currency)} / month (30 days),
                  {" "}{money(assignable.annualPrice, assignable.currency)} / year (365 days) · trial {assignable.trialDays} days.
                  <span className="block text-xs text-muted">Only the newest published, already-effective version can be assigned; older, draft and future versions are refused by the backend.</span>
                </p>
              ) : (
                <p role="alert" className="mb-3 text-sm font-medium text-danger">
                  This plan has no published version that is effective yet, so it cannot be assigned.
                </p>
              )
            ) : null}
            <div className="grid gap-2 sm:grid-cols-2">
              <Field label="Billing cycle" htmlFor="td-cycle">
                <Select id="td-cycle" value={billingCycle} onChange={(e) => setBillingCycle(Number(e.target.value) as 0 | 1)}>
                  <option value={0}>Monthly</option>
                  <option value={1}>Annual</option>
                </Select>
              </Field>
              <Field label="Agreed price" htmlFor="td-price" optional error={priceError} helper={assignable ? `Currency: ${assignable.currency} (from the plan version)` : undefined}>
                <Input id="td-price" type="number" min="0" step="0.01" value={agreedPrice} onChange={(e) => setAgreedPrice(e.target.value)} />
              </Field>
              <Field label="Trial days" htmlFor="td-trial" optional error={trialError} helper="Leave empty for the plan's trial (granted once per tenant). A number here is honoured even if the tenant already had a trial; 0 = no trial, first bill straight away.">
                <Input id="td-trial" type="number" min="0" max="365" value={trialDays} onChange={(e) => setTrialDays(e.target.value)} />
              </Field>
              <Field label="Starts on" htmlFor="td-starts" optional>
                <Input id="td-starts" type="date" value={startsAt} onChange={(e) => setStartsAt(e.target.value)} />
              </Field>
            </div>
            <Field label="Reason" htmlFor="td-assign-reason" optional>
              <Input id="td-assign-reason" value={assignReason} onChange={(e) => setAssignReason(e.target.value)} />
            </Field>
            <Button size="sm" disabled={!assignable || assignMut.isPending || !!priceError || !!trialError}
              onClick={() => setConfirm({
                title: "Assign this plan?",
                body: `The tenant will be subscribed to version v${assignable?.versionNumber} (${billingCycle === 1 ? "annual" : "monthly"}).`,
                label: "Assign plan",
                run: () => assignMut.mutate(),
              })}>
              Assign plan
            </Button>
          </div>

          <div>
            <h3 className="mb-2 text-sm font-semibold text-ink">Manage current subscription</h3>
            {!subscription ? (
              <p className="text-sm text-muted">No subscription to manage yet.</p>
            ) : (
              <>
                <Field label="Reason" htmlFor="td-action-reason" optional
                  helper="Recorded in the audit trail. Required for grace extension.">
                  <Input id="td-action-reason" value={actionReason} onChange={(e) => setActionReason(e.target.value)} />
                </Field>
                <div className="mb-3 flex flex-wrap gap-2">
                  <Button size="sm" variant="outline" disabled={subMut.isPending || !allowed.reactivate}
                    title={allowed.reactivate ? undefined : "Only a suspended or expired subscription can be reactivated"}
                    onClick={() => subMut.mutate("reactivate")}>
                    Reactivate
                  </Button>
                  <Button size="sm" variant="destructive" disabled={subMut.isPending || !allowed.suspend}
                    title={allowed.suspend ? undefined : "Only an active, past-due or trialing subscription can be suspended"}
                    onClick={() => setConfirm({
                      title: "Suspend this subscription?",
                      body: "The tenant keeps their data but loses paid access until reactivated.",
                      label: "Suspend", destructive: true,
                      run: () => subMut.mutate("suspend"),
                    })}>
                    Suspend
                  </Button>
                </div>
                <Field label="Days" htmlFor="td-days" helper="Extend trial: 1–365 days (trialing only). Grace extension: 1–90 days, reason required.">
                  <Input id="td-days" type="number" min="1" max="365" value={days} onChange={(e) => setDays(e.target.value)} />
                </Field>
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" variant="outline"
                    disabled={subMut.isPending || !allowed.extendTrial || !Number.isInteger(daysNum) || daysNum < 1 || daysNum > 365}
                    title={allowed.extendTrial ? undefined : "Trial can only be extended while trialing"}
                    onClick={() => subMut.mutate("extend-trial")}>
                    Extend trial
                  </Button>
                  <Button size="sm" variant="outline"
                    disabled={subMut.isPending || !allowed.grace || !Number.isInteger(daysNum) || daysNum < 1 || daysNum > 90 || !actionReason.trim()}
                    title={!allowed.grace ? "Grace can only be extended for active, past-due or expired subscriptions" : !actionReason.trim() ? "Write a reason first" : undefined}
                    onClick={() => subMut.mutate("grace-extension")}>
                    Grace extension
                  </Button>
                </div>
              </>
            )}
            <div className="mt-4">
              <Button size="sm" onClick={() => setCashOpen(true)}>Record cash payment</Button>
            </div>
          </div>
        </div>
      </Card>

      <Card title="Custom feature overrides for this business">
        {!subscription ? (
          <p className="text-sm text-muted">Assign a plan first — overrides belong to a subscription.</p>
        ) : ["Expired", "Cancelled"].includes(subscriptionStatusName(subscription.status)) ? (
          <p className="text-sm text-muted">
            This subscription has ended, so its overrides cannot be changed. Assign a new plan (or revive an
            expired subscription with a grace extension) first.
          </p>
        ) : features.isLoading || subVersions.isLoading ? (
          <Skeleton className="h-16 w-full" />
        ) : features.isError || !planEntitlements ? (
          <p className="text-sm text-muted">
            The feature catalogue or the plan version could not be loaded, so existing overrides cannot be
            shown safely. Editing is disabled rather than risk wiping them.
          </p>
        ) : (
          <>
            <p className="mb-3 text-sm text-muted">
              Current overrides are loaded below. Turn on “Override” to set a value for this tenant only;
              turn it off to go back to the plan value. Saving replaces all overrides at once.
            </p>
            <div className="space-y-2">
              {activeFeatures.map((f) => {
                const row = rows[f.key] ?? emptyRow();
                const set = (patch: Partial<OverrideRow>) => setRows((prev) => ({ ...prev, [f.key]: { ...row, ...patch } }));
                const isBoolean = featureTypeName(f.type) === "Boolean";
                return (
                  <div key={f.key} className="rounded-control border border-line p-3">
                    <Switch checked={row.on} onChange={(v) => set({ on: v })} label={`${f.name} (${f.key})`} />
                    {f.mandatory ? (
                      <Badge tone="brand" className="text-[10px]">Required in every plan</Badge>
                    ) : null}
                    {row.on ? (
                      <div className="mt-2">
                        {isBoolean ? (
                          <Select aria-label={`Value for ${f.key}`} value={row.booleanValue} onChange={(e) => set({ booleanValue: e.target.value })}>
                            <option value="">Choose on or off…</option>
                            <option value="true">On</option>
                            <option value="false">Off</option>
                          </Select>
                        ) : (
                          <div className="flex flex-wrap items-center gap-3">
                            <Input aria-label={`Limit for ${f.key}`} type="number" min={f.mandatory ? "1" : "0"} placeholder="Numeric limit"
                              value={row.numericValue} disabled={row.unlimited}
                              onChange={(e) => set({ numericValue: e.target.value })} className="w-40" />
                            {f.unlimitedAllowed ? (
                              <label className="flex min-h-touch items-center gap-2 text-sm text-ink">
                                <input type="checkbox" checked={row.unlimited} onChange={(e) => set({ unlimited: e.target.checked })} className="h-4 w-4" />
                                Unlimited
                              </label>
                            ) : null}
                            {f.unit ? <span className="text-sm text-muted">{f.unit}</span> : null}
                            {f.mandatory ? (
                              <span className="w-full text-xs text-muted">
                                Required feature — enter 1 or more; 0 does not count as included.
                              </span>
                            ) : null}
                          </div>
                        )}
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
            <div className="mt-3">
              <Field label="Reason" htmlFor="td-override-reason" optional>
                <Input id="td-override-reason" value={overrideReason} onChange={(e) => setOverrideReason(e.target.value)} />
              </Field>
            </div>
            <Button size="sm" disabled={overridesMut.isPending} onClick={saveOverrides}>
              Save overrides
            </Button>
          </>
        )}
      </Card>

      </>) : null}

      <Dialog open={cashOpen} onClose={() => setCashOpen(false)} title="Record cash payment">
        <form onSubmit={(e) => { e.preventDefault(); cashMut.mutate(); }}>
          <Field label="Invoice" htmlFor="td-cash-invoice" helper="Only invoices still owed are listed.">
            <Select id="td-cash-invoice" value={cashInvoice} required
              onChange={(e) => {
                setCashInvoice(e.target.value);
                const inv = payableInvoices.find((i) => i.id === e.target.value);
                setCashAmount(inv ? String(inv.outstanding) : "");
              }}>
              <option value="">Choose an invoice…</option>
              {payableInvoices.map((inv) => (
                <option key={inv.id} value={inv.id}>
                  {inv.number} — {money(inv.outstanding, inv.currency)} still owed
                </option>
              ))}
            </Select>
          </Field>
          {payableInvoices.length === 0 ? (
            <p className="mb-3 text-sm text-muted">No invoice is waiting for payment for this tenant.</p>
          ) : null}
          <Field label="Amount received" htmlFor="td-cash-amount"
            helper="Cash must settle the exact amount still owed — part payments are refused. The payment date is recorded as today.">
            <Input id="td-cash-amount" type="number" min="0" step="0.01" value={cashAmount}
              onChange={(e) => setCashAmount(e.target.value)} required />
          </Field>
          {selectedInvoice && !cashExact ? (
            <p role="alert" className="mb-3 text-sm font-medium text-danger">
              Amount must be exactly {money(selectedInvoice.outstanding, selectedInvoice.currency)} (the amount still owed).
            </p>
          ) : null}
          <Field label="Note" htmlFor="td-cash-note" optional helper="Kept on the payment record.">
            <Input id="td-cash-note" value={cashNote} onChange={(e) => setCashNote(e.target.value)} />
          </Field>
          <Button type="submit" className="w-full" disabled={cashMut.isPending || !cashExact}>
            {cashMut.isPending ? "Saving…" : "Record payment"}
          </Button>
        </form>
      </Dialog>

      {canDeleteTenant ? (
        <DeleteTenantDialog
          open={deleteOpen}
          tenantName={tenant.name}
          slug={store?.slug ?? null}
          busy={deleteMut.isPending}
          error={deleteError}
          onClose={() => setDeleteOpen(false)}
          onConfirm={(reason) => { setDeleteError(null); deleteMut.mutate(reason); }}
        />
      ) : null}

      <ConfirmDialog
        open={!!confirm}
        title={confirm?.title ?? ""}
        body={confirm?.body ?? ""}
        confirmLabel={confirm?.label ?? "Confirm"}
        destructive={confirm?.destructive}
        busy={lifecycleMut.isPending || deleteMut.isPending || assignMut.isPending || subMut.isPending || overridesMut.isPending}
        onClose={() => setConfirm(null)}
        onConfirm={() => confirm?.run()}
      />
    </div>
  );
}
