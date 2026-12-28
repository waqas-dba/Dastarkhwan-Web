import { useEffect, useMemo, useRef, useState } from "react";
import { ConfirmDialog, EmptyState, ErrorState, Field, tdCls, thCls, TableShell, SectionCard, Alert } from "@/components/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input, Select } from "@/components/ui/input";
import { Badge, Skeleton, Switch } from "@/components/ui/misc";
import { formatDate } from "@/lib/format";
import { money } from "@/features/subscription/model";
import {
  assignPlan, extendGrace, extendTrial, listFeatures, listPlanVersions, listPlans,
  reactivateSubscription, recordCashPayment, setOverrides, suspendSubscription,
  type EntitlementOverride, type InvoiceDto, type TenantSubscriptionDto,
} from "./api";
import {
  assignableVersion, billingCycleName, diffOverrides, invoiceStatusName, isPayableInvoice,
  subscriptionActions, subscriptionStatusName,
} from "./contract";
import { featureTypeName, planStatusName } from "./planContract";
import { errText } from "./shared";
import { knownFeatureKey } from "./featureKeys";
import MoneyCorrectionCard from "./MoneyCorrectionCard";
import CommercialTermsCard from "./CommercialTermsCard";
import TenantCommissionCard, { type CommissionBranch } from "./TenantCommissionCard";
import { invoicePurposeLabel } from "./dues";

/**
 * Subscription & Billing tab of platform tenant detail (B4: UX-015 tabbed
 * workspace, UX-044 assign-plan pre-check, UX-045 confirm + read-back for
 * money actions, UX-066 feature keys hidden outside Setup).
 *
 * Queries are lazy: nothing here fetches until the tab has been opened
 * (`active`), and every action needs platform.subscriptions.manage — a
 * support-read role sees the subscription summary only and fires no
 * subscription-admin request. Feedback is reported through `notify` so the
 * parent renders it inside this tab, never off-screen at the page top.
 */

export type Notify = (kind: "success" | "error", message: string) => void;

/** Plain name for a feature, never the raw key (UX-066: keys live in
 *  Setup → Features/Plans only). Unknown keys are humanised from their
 *  last segment rather than shown as a code support must decode. */
export function featurePlainName(key: string, catalogueName?: string | null): string {
  const known = catalogueName?.trim() || knownFeatureKey(key)?.name;
  if (known) return known;
  const tail = key.split(".").pop() ?? key;
  const words = tail.replace(/_/g, " ").trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : "Feature";
}

/** Statuses the backend counts as a CURRENT subscription
 *  (SubscriptionTenantOperations: Pending/Trialing/Active/PastDue/
 *  Suspended). Assigning while one exists is refused
 *  (subscription.exists), so the form is disabled up front (UX-044). */
const CURRENT_SUBSCRIPTION = ["Pending", "Trialing", "Active", "PastDue", "Suspended"];

interface OverrideRow { on: boolean; booleanValue: string; numericValue: string; unlimited: boolean }
const emptyRow = (): OverrideRow => ({ on: false, booleanValue: "", numericValue: "", unlimited: false });

/**
 * The ONE invoices table for this tenant (UX-013). Columns are the union of
 * the two old duplicate cards, so nothing either copy showed is lost.
 */
export function TenantInvoicesCard({
  items, totalCount, isLoading, isError, onRetry,
}: {
  items: InvoiceDto[];
  totalCount: number;
  isLoading: boolean;
  isError: boolean;
  onRetry: () => void;
}) {
  return (
    <SectionCard title="Invoices">
      {isLoading ? (
        <Skeleton className="h-16 w-full" />
      ) : isError ? (
        <ErrorState inCard message="Invoices could not be loaded." onRetry={onRetry} />
      ) : items.length === 0 ? (
        <EmptyState kind="waiting" title="No invoices yet" body="Bills for this business will appear here when they are issued." />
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
                    {invoicePurposeLabel(inv.purpose) ? (
                      <Badge tone={inv.purpose === "Commission" ? "warning" : "info"} className="ms-2">
                        {invoicePurposeLabel(inv.purpose)}
                      </Badge>
                    ) : null}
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
    </SectionCard>
  );
}

export interface InvoicesState {
  items: InvoiceDto[];
  totalCount: number;
  isLoading: boolean;
  isError: boolean;
  refetch: () => void;
}

export default function TenantDetailBilling({
  tenantId, tenantName, subscription, canSubs, canCommission = false, branches = [], active, invoices, notify,
}: {
  tenantId: string;
  tenantName: string;
  subscription: TenantSubscriptionDto | null;
  canSubs: boolean;
  /** BILL-09: commission writes; reads open with either money key. */
  canCommission?: boolean;
  branches?: CommissionBranch[];
  /** True once the tab has been opened — gates every lazy query here. */
  active: boolean;
  invoices: InvoicesState;
  notify: Notify;
}) {
  const qc = useQueryClient();
  const [confirm, setConfirm] = useState<{
    title: string; body: string; label: string; destructive?: boolean; run: () => void;
  } | null>(null);

  function done(message: string) {
    notify("success", message);
    setConfirm(null);
    void qc.invalidateQueries({ queryKey: ["platform", "tenant", tenantId] });
    void qc.invalidateQueries({ queryKey: ["platform", "tenants"] });
    void qc.invalidateQueries({ queryKey: ["platform", "subscriptions"] });
  }
  function failed(err: unknown) {
    notify("error", errText(err));
    setConfirm(null);
  }

  const plans = useQuery({
    queryKey: ["platform", "plans"],
    queryFn: () => listPlans(),
    enabled: active && canSubs,
  });
  const features = useQuery({
    queryKey: ["platform", "features"],
    queryFn: () => listFeatures(),
    enabled: active && canSubs,
  });

  // --- Assign plan, with refusal pre-check (UX-044) -------------------------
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
    enabled: active && !!planId && canSubs,
  });
  const assignable = versions.data ? assignableVersion(versions.data) : null;

  const subStatus = subscription ? subscriptionStatusName(subscription.status) : null;
  const hasCurrentSubscription = subStatus != null && CURRENT_SUBSCRIPTION.includes(subStatus);
  // A version published before a feature became mandatory is refused at
  // assign time (subscription.mandatory_feature_missing) — mirror the
  // backend SatisfiesMandatory predicate exactly (SubscriptionService):
  // a Boolean mandatory feature must be switched ON (true; false/null do
  // not count), a Numeric one must be unlimited or carry a limit above 0.
  // Plain names only in the message.
  const missingMandatory = useMemo(() => {
    if (!assignable || !features.data) return [];
    const included = new Map((assignable.entitlements ?? []).map((e) => [e.featureKey, e]));
    return features.data.items
      .filter((f) => f.active && f.mandatory)
      .filter((f) => {
        const e = included.get(f.key);
        if (!e) return true;
        return featureTypeName(f.type) === "Boolean"
          ? e.booleanValue !== true
          : !(e.unlimited || (e.numericValue != null && e.numericValue > 0));
      })
      .map((f) => featurePlainName(f.key, f.name));
  }, [assignable, features.data]);

  // Validate-first, mirroring AssignSubscriptionRequestValidator + the
  // start-date bound in AssignAsync (within one year of today).
  const priceError = agreedPrice.trim() && (!Number.isFinite(Number(agreedPrice)) || Number(agreedPrice) < 0 || !/^\d+(\.\d{1,2})?$/.test(agreedPrice.trim()))
    ? "Agreed price must be 0 or more, with at most two decimal places." : undefined;
  const trialError = trialDays.trim() && (!Number.isInteger(Number(trialDays)) || Number(trialDays) < 0 || Number(trialDays) > 365)
    ? "Trial days must be a whole number from 0 to 365." : undefined;
  const startsError = startsAt && (() => {
    const t = new Date(startsAt).getTime();
    const year = 366 * 24 * 60 * 60 * 1000;
    return Number.isNaN(t) || t < Date.now() - year || t > Date.now() + year;
  })()
    ? "The start date must be within one year of today." : undefined;

  // The plain reason assignment would be refused, shown before any tap and
  // disabling the form (UX-044) instead of letting the admin fill it in and
  // meet a server refusal. Order: current subscription first (whole form),
  // then the chosen plan's own blockers (plan picker stays usable).
  const assignBlocker: string | null = hasCurrentSubscription
    ? `${tenantName} already has a current subscription (${subscription!.planName}, ${subStatus}). ` +
      "A new plan cannot be assigned until that subscription ends — assigning now would be refused. " +
      "To change what they pay or get, use the actions and overrides below."
    : plans.isSuccess && publishedPlans.length === 0
      ? "There is no published plan to assign yet. Publish a plan in Plans first."
      : planId && versions.isSuccess && !assignable
        ? "This plan has no published version that is effective yet, so it cannot be assigned. Choose another plan, or publish a version in Plans."
        : missingMandatory.length > 0
          ? `This plan version is missing required feature(s): ${missingMandatory.join(", ")}. ` +
            "Assigning it would be refused — publish a new plan version that includes them first."
          : null;
  const assignFormDisabled = hasCurrentSubscription || (plans.isSuccess && publishedPlans.length === 0);
  const assignFieldsDisabled = assignFormDisabled || !assignable || missingMandatory.length > 0;

  const assignMut = useMutation({
    mutationFn: () => {
      if (!assignable) throw new Error("This plan has no published version that can be assigned yet.");
      return assignPlan(tenantId, {
        planVersionId: assignable.id,
        billingCycle,
        agreedPrice: agreedPrice.trim() ? Number(agreedPrice) : null,
        trialDays: trialDays.trim() ? Number(trialDays) : null,
        startsAtUtc: startsAt ? new Date(startsAt).toISOString() : null,
        reason: assignReason.trim() || null,
      });
    },
    onSuccess: () => done(`Plan assigned to ${tenantName}.`),
    onError: failed,
  });

  function confirmAssign() {
    if (!assignable) return;
    const planName = publishedPlans.find((p) => p.id === planId)?.name ?? "the chosen plan";
    const price = agreedPrice.trim()
      ? money(Number(agreedPrice), assignable.currency)
      : money(billingCycle === 1 ? assignable.annualPrice : assignable.monthlyPrice, assignable.currency);
    const trial = trialDays.trim() ? `${trialDays.trim()} day(s)` : `${assignable.trialDays} day(s) from the plan`;
    setConfirm({
      title: "Assign this plan?",
      body:
        `${tenantName} will be subscribed to ${planName} version v${assignable.versionNumber}, ` +
        `${billingCycle === 1 ? "annual (365 days)" : "monthly (30 days)"}, at ${price}` +
        `${agreedPrice.trim() ? " (agreed price)" : ""}, trial ${trial}` +
        `${startsAt ? `, starting ${formatDate(new Date(startsAt).toISOString())}` : ", starting today"}. ` +
        "Check these details before confirming — this creates their subscription and first bill where one is due.",
      label: "Assign plan",
      run: () => assignMut.mutate(),
    });
  }

  // --- Subscription actions: confirm + read-back (UX-045) -------------------
  const [days, setDays] = useState("14");
  const [actionReason, setActionReason] = useState("");
  const daysNum = Number(days);
  const allowed = subscriptionActions(subscription?.status);
  // Backend refuses reactivating an Expired subscription whose period has
  // already ended (it would claim Active on an ended period) — name that
  // up front instead of offering a button that always fails.
  const reactivateRefused = subStatus === "Expired"
    && subscription?.currentPeriodEndsAtUtc != null
    && new Date(subscription.currentPeriodEndsAtUtc).getTime() <= Date.now();
  const canReactivate = allowed.reactivate && !reactivateRefused;

  const subMut = useMutation({
    mutationFn: (action: "suspend" | "reactivate" | "extend-trial" | "grace-extension") => {
      if (action === "suspend") return suspendSubscription(tenantId, actionReason);
      if (action === "reactivate") return reactivateSubscription(tenantId, actionReason);
      if (action === "extend-trial") return extendTrial(tenantId, daysNum, actionReason);
      return extendGrace(tenantId, daysNum, actionReason);
    },
    onSuccess: (_d, action) => done({
      suspend: `Subscription suspended for ${tenantName}. They keep their data and shop, but lose paid plan access until the subscription is reactivated.`,
      reactivate: `Subscription reactivated for ${tenantName} (${subscription?.planName ?? "plan"}).`,
      "extend-trial": `Free trial extended by ${daysNum} day(s) for ${tenantName}.`,
      "grace-extension": `Grace period extended by ${daysNum} day(s) for ${tenantName} — they have more time to pay.`,
    }[action]),
    onError: failed,
  });

  function confirmReactivate() {
    if (!subscription) return;
    setConfirm({
      title: "Reactivate this subscription?",
      body:
        `${tenantName}'s ${subscription.planName} subscription (${subStatus}) becomes active again ` +
        `at ${money(subscription.agreedPrice, subscription.currency)} ${billingCycleName(subscription.billingCycle).toLowerCase()}. ` +
        "Paid plan access returns straight away. This does not change the business status — if the business itself is suspended, activate it on the Overview tab too.",
      label: "Reactivate subscription",
      run: () => subMut.mutate("reactivate"),
    });
  }

  function confirmGrace() {
    if (!subscription) return;
    const totalGranted = (subscription.graceExtensionDays ?? 0) + daysNum;
    let readBack: string;
    if (subStatus === "Expired") {
      const ends = new Date(Date.now() + daysNum * 24 * 60 * 60 * 1000);
      readBack =
        `Their expired subscription comes back as Past due with a fresh grace period ending ${formatDate(ends.toISOString())} ` +
        `(${daysNum} day(s) from today). Total grace days granted becomes ${totalGranted}.`;
    } else if (subscription.graceEndsAtUtc) {
      const ends = new Date(new Date(subscription.graceEndsAtUtc).getTime() + daysNum * 24 * 60 * 60 * 1000);
      readBack =
        `Grace end moves from ${formatDate(subscription.graceEndsAtUtc)} to ${formatDate(ends.toISOString())}. ` +
        `Total grace days granted becomes ${totalGranted}.`;
    } else {
      readBack =
        `No grace end date is set yet, so no date moves today; the ${daysNum} granted day(s) are recorded ` +
        `(total granted becomes ${totalGranted}) and apply when a grace period starts.`;
    }
    setConfirm({
      title: "Extend the grace period?",
      body: `${tenantName} (${subscription.planName}, ${subStatus}) gets ${daysNum} more day(s) to pay. ${readBack} Reason recorded: “${actionReason.trim()}”.`,
      label: "Extend grace period",
      run: () => subMut.mutate("grace-extension"),
    });
  }

  function confirmExtendTrial() {
    if (!subscription) return;
    const trialEnd = subscription.trialEndsAtUtc
      ? ` Trial end moves from ${formatDate(subscription.trialEndsAtUtc)} to ${formatDate(new Date(new Date(subscription.trialEndsAtUtc).getTime() + daysNum * 24 * 60 * 60 * 1000).toISOString())}.`
      : "";
    setConfirm({
      title: "Extend the free trial?",
      body: `${tenantName}'s ${subscription.planName} trial gets ${daysNum} more free day(s).${trialEnd}`,
      label: "Extend trial",
      run: () => subMut.mutate("extend-trial"),
    });
  }

  // Visible reasons for every unavailable action (UX-067: never title-only,
  // which touch users cannot see).
  const unavailableReasons: string[] = [];
  if (subscription) {
    if (!canReactivate) {
      unavailableReasons.push(reactivateRefused
        ? "Reactivate subscription is not available: this subscription expired and its period has ended, so it cannot be reactivated directly. Extend its grace period instead, or assign a new plan."
        : `Reactivate subscription is not available while the subscription is ${subStatus} — only a suspended or expired subscription can be reactivated.`);
    }
    if (!allowed.suspend) {
      unavailableReasons.push(`Suspend subscription is not available while the subscription is ${subStatus} — only an active, past-due or trialing subscription can be suspended.`);
    }
    if (!allowed.extendTrial) {
      unavailableReasons.push("Extend trial is not available — the trial can only be extended while trialing.");
    }
    if (!allowed.grace) {
      unavailableReasons.push(`Grace extension is not available while the subscription is ${subStatus} — only an active, past-due or expired subscription can have its grace extended.`);
    } else if (!actionReason.trim()) {
      unavailableReasons.push("Grace extension needs a reason — write one above first.");
    }
  }

  // --- Overrides editor (preloaded from effective vs plan) ------------------
  const subVersions = useQuery({
    queryKey: ["platform", "plans", subscription?.planId, "versions"],
    queryFn: () => listPlanVersions(subscription!.planId),
    enabled: active && !!subscription?.planId && canSubs,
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
  const [forceDowngrade, setForceDowngrade] = useState(false);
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
        if (f.mandatory && n === 0)
          return `${f.name} is required in every plan, so an override limit of 0 does not count — it would give this shop none of it. Enter 1 or more${f.unlimitedAllowed ? ", mark it unlimited," : ""} or turn its override off.`;
        out.push({ featureKey: f.key, booleanValue: null, numericValue: n, unlimited: false });
      }
    }
    return out;
  }
  const overridesMut = useMutation({
    mutationFn: (entitlements: EntitlementOverride[]) => setOverrides(tenantId, entitlements, overrideReason, forceDowngrade),
    onSuccess: (saved) => {
      preloadedFor.current = null;
      // J-08: entitlement-loss warnings ride the scheduling response —
      // say them plainly now, not after the shop notices.
      const warnings = saved?.planChangeWarnings ?? [];
      done(
        `Custom feature overrides saved for ${tenantName}.` +
          (warnings.length > 0 ? ` Please note: ${warnings.join(" ")}` : ""),
      );
    },
    onError: failed,
  });
  function saveOverrides() {
    if (forceDowngrade && !overrideReason.trim()) {
      notify("error", "Write a reason before forcing a downgrade — it is recorded in the audit log.");
      return;
    }
    const built = buildOverrides();
    if (typeof built === "string") { notify("error", built); return; }
    const removed = (existingOverrides ?? []).filter((e) => !built.some((b) => b.featureKey === e.featureKey));
    if (removed.length > 0) {
      setConfirm({
        title: "Remove existing overrides?",
        body: `Saving replaces all overrides for ${tenantName}. These will be removed and the plan value will apply again: ${removed.map((e) => featurePlainName(e.featureKey)).join(", ")}.`,
        label: "Save overrides",
        destructive: true,
        run: () => overridesMut.mutate(built),
      });
    } else {
      overridesMut.mutate(built);
    }
  }

  // --- Record cash payment: payable-invoice guard + read-back (UX-044/045) --
  const [cashOpen, setCashOpen] = useState(false);
  const [cashStep, setCashStep] = useState<"form" | "review">("form");
  const [cashInvoice, setCashInvoice] = useState("");
  const [cashAmount, setCashAmount] = useState("");
  const [cashNote, setCashNote] = useState("");
  const [cashError, setCashError] = useState<string | null>(null);
  const payableInvoices = invoices.items.filter(isPayableInvoice);
  const selectedInvoice = payableInvoices.find((inv) => inv.id === cashInvoice);
  const cashExact = !!selectedInvoice && Number(cashAmount) > 0;
  const cashBlocker = invoices.isLoading
    ? "Invoices are still loading — cash can be recorded once they arrive."
    : invoices.isError
      ? "Invoices could not be loaded, so cash cannot be recorded safely. Retry loading invoices first."
      : payableInvoices.length === 0
        ? "Record cash payment is not available: no invoice is waiting for payment for this business, so there is nothing for cash to settle."
        : null;
  const cashMut = useMutation({
    mutationFn: () => recordCashPayment(tenantId, { invoiceId: cashInvoice, amount: Number(cashAmount), note: cashNote }),
    onSuccess: () => {
      const readBack = selectedInvoice
        ? `Cash payment recorded for ${tenantName}: ${money(Number(cashAmount), selectedInvoice.currency)} against invoice ${selectedInvoice.number}${invoicePurposeLabel(selectedInvoice.purpose) ? ` (${invoicePurposeLabel(selectedInvoice.purpose)})` : ""}.`
        : `Cash payment recorded for ${tenantName}.`;
      setCashOpen(false);
      setCashStep("form");
      setCashInvoice("");
      setCashAmount("");
      setCashNote("");
      setCashError(null);
      done(readBack);
    },
    // Failure stays inside the dialog, where the admin is looking.
    onError: (err) => setCashError(errText(err)),
  });

  return (
    <div className="space-y-4">
      <SectionCard title="Subscription">
        {subscription ? (
          <>
            <dl className="grid grid-cols-1 gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
              <div className="flex justify-between gap-3 border-b border-line/60 pb-1"><dt className="text-muted">Plan</dt><dd className="font-medium">{subscription.planName} v{subscription.planVersion} · {billingCycleName(subscription.billingCycle)}</dd></div>
              <div className="flex justify-between gap-3 border-b border-line/60 pb-1"><dt className="text-muted">Status</dt><dd><Badge tone="brand">{subStatus}</Badge></dd></div>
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
                <div className="flex justify-between gap-3 border-b border-line/60 pb-1"><dt className="text-muted">Custom overrides for this business</dt><dd className="text-end font-medium">{(subscription.entitlements ?? []).filter((e) => e.source === "Override").map((e) => featurePlainName(e.featureKey)).join(", ")} <Badge tone="brand">Override</Badge></dd></div>
              ) : null}
            </dl>
            {(subscription.entitlements ?? []).length > 0 ? (
              <div className="mt-3">
                <h3 className="mb-1 text-sm font-semibold text-ink">What their plan includes</h3>
                <ul className="space-y-1 text-sm">
                  {(subscription.entitlements ?? []).map((e) => (
                    <li key={e.featureKey} className="flex flex-wrap justify-between gap-2 border-b border-line/60 pb-1">
                      <span>
                        {featurePlainName(e.featureKey)}
                        {e.source === "Override" ? <> <Badge tone="brand">Custom override</Badge></> : null}
                      </span>
                      <span className="font-medium">
                        {e.unlimited
                          ? "Unlimited"
                          : e.numericValue != null
                            ? e.numericValue
                            : e.booleanValue != null
                              ? e.booleanValue ? "On" : "Off"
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
      </SectionCard>

      {canSubs ? (
        <CommercialTermsCard
          key={tenantId}
          tenantId={tenantId}
          tenantName={tenantName}
          hasCurrentSubscription={hasCurrentSubscription}
          subscriptionPrice={
            subscription
              ? {
                  subscriptionId: subscription.id,
                  planId: subscription.planId,
                  planVersionId: subscription.planVersionId,
                  billingCycle: subscription.billingCycle,
                  agreedPrice: subscription.agreedPrice,
                  currency: subscription.currency,
                }
              : null
          }
          active={active}
          notify={notify}
          onChanged={() => {
            void qc.invalidateQueries({ queryKey: ["platform", "tenant", tenantId] });
            void qc.invalidateQueries({ queryKey: ["platform", "tenants"] });
          }}
        />
      ) : null}

      {canSubs ? (
        <TenantInvoicesCard
          items={invoices.items}
          totalCount={invoices.totalCount}
          isLoading={invoices.isLoading}
          isError={invoices.isError}
          onRetry={invoices.refetch}
        />
      ) : (
        <Alert tone="info">
          Invoices and subscription changes need the subscription admin permission, which your role
          does not hold. The subscription summary above is read-only for you.
          {canCommission
            ? " Commission below is open to you with the commission permission."
            : " Commission also needs the subscription or commission permission."}
        </Alert>
      )}

      {canSubs ? (
        <MoneyCorrectionCard
          tenantId={tenantId}
          tenantName={tenantName}
          invoices={invoices.items}
          active={active}
          notify={notify}
          canCommission={canCommission}
        />
      ) : null}

      {canSubs || canCommission ? (
        // key: remount per shop so open dialogs, pages and the branch
        // selection can never carry across a tenant switch.
        <TenantCommissionCard
          key={tenantId}
          tenantId={tenantId}
          tenantName={tenantName}
          branches={branches}
          canSubs={canSubs}
          canCommission={canCommission}
          active={active}
          notify={notify}
        />
      ) : null}

      {canSubs ? (
        <>
          <SectionCard title="Subscription actions">
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div>
                <h3 className="mb-2 text-sm font-semibold text-ink">Assign a plan</h3>
                {assignBlocker ? (
                  <p role="status" className="mb-3 rounded-control bg-warning/10 px-3 py-2 text-sm font-medium text-ink">
                    {assignBlocker}
                  </p>
                ) : subscription ? (
                  <p className="mb-2 text-sm text-muted">
                    The last subscription ({subscription.planName}) has {subStatus?.toLowerCase()},
                    so a new plan can be assigned.
                    {subStatus === "Expired" ? " A grace extension below can also revive the expired subscription instead." : ""}
                  </p>
                ) : null}
                {plans.isLoading ? <Skeleton className="mb-3 h-10 w-full" /> : null}
                {plans.isError ? (
                  <ErrorState message="Plans could not be loaded." onRetry={() => void plans.refetch()} />
                ) : null}
                <fieldset disabled={assignFormDisabled} className="min-w-0">
                  <Field label="Plan" htmlFor="td-plan" helper="Only published, already-live plans can be assigned — including hidden (private) plans, which tenants cannot choose themselves.">
                    <Select id="td-plan" value={planId} onChange={(e) => setPlanId(e.target.value)}>
                      <option value="">Choose a plan…</option>
                      {publishedPlans.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                    </Select>
                  </Field>
                  {planId ? (
                    versions.isLoading ? <Skeleton className="mb-3 h-10 w-full" />
                    : versions.isError ? (
                      <ErrorState message="Plan versions could not be loaded." onRetry={() => void versions.refetch()} />
                    ) : assignable ? (
                      <p className="mb-3 rounded-control bg-brand-soft/50 px-3 py-2 text-sm text-ink">
                        Version v{assignable.versionNumber} — {money(assignable.monthlyPrice, assignable.currency)} / month (30 days),
                        {" "}{money(assignable.annualPrice, assignable.currency)} / year (365 days) · trial {assignable.trialDays} days.
                        <span className="block text-xs text-muted">Only the newest published, already-effective version can be assigned; older, draft and future versions are refused by the backend.</span>
                      </p>
                    ) : null
                  ) : null}
                  <fieldset disabled={assignFieldsDisabled} className="min-w-0">
                    <div className="grid gap-2 sm:grid-cols-2">
                      <Field label="Billing cycle" htmlFor="td-cycle">
                        <Select id="td-cycle" value={billingCycle} onChange={(e) => setBillingCycle(Number(e.target.value) as 0 | 1)}>
                          <option value={0}>Monthly</option>
                          <option value={1}>Annual</option>
                        </Select>
                      </Field>
                      <Field label="Agreed price" htmlFor="td-price" optional error={priceError} helper={assignable ? `Currency: ${assignable.currency} (from the plan version)` : undefined}>
                        <Input id="td-price" type="text" inputMode="decimal" min="0" step="0.01" value={agreedPrice} onChange={(e) => setAgreedPrice(e.target.value)} />
                      </Field>
                      <Field label="Trial days" htmlFor="td-trial" optional error={trialError} helper="Leave empty for the plan's trial (granted once per tenant). A number here is honoured even if the tenant already had a trial; 0 = no trial, first bill straight away.">
                        <Input id="td-trial" type="number" min="0" max="365" value={trialDays} onChange={(e) => setTrialDays(e.target.value)} />
                      </Field>
                      <Field label="Starts on" htmlFor="td-starts" optional error={startsError}>
                        <Input id="td-starts" type="date" value={startsAt} onChange={(e) => setStartsAt(e.target.value)} />
                      </Field>
                    </div>
                    <Field label="Reason" htmlFor="td-assign-reason" optional>
                      <Input id="td-assign-reason" value={assignReason} onChange={(e) => setAssignReason(e.target.value)} />
                    </Field>
                    <Button size="sm" disabled={assignMut.isPending || !!priceError || !!trialError || !!startsError}
                      onClick={confirmAssign}>
                      Assign plan
                    </Button>
                    {!planId && !assignFormDisabled ? (
                      <p className="mt-2 text-sm text-muted">Choose a plan first — the rest of the form opens once a plan with an assignable version is chosen.</p>
                    ) : null}
                  </fieldset>
                </fieldset>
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
                      <Button size="sm" variant="outline" disabled={subMut.isPending || !canReactivate}
                        onClick={confirmReactivate}>
                        Reactivate subscription
                      </Button>
                      <Button size="sm" variant="destructive" disabled={subMut.isPending || !allowed.suspend}
                        onClick={() => setConfirm({
                          title: "Suspend this subscription?",
                          body:
                            `${tenantName} keeps their data and shop, but loses paid plan access until the subscription is reactivated. ` +
                            "This suspends only the paid plan — it does not suspend the whole business. " +
                            "To stop the business itself trading, use “Suspend business” on the Overview tab.",
                          label: "Suspend subscription", destructive: true,
                          run: () => subMut.mutate("suspend"),
                        })}>
                        Suspend subscription
                      </Button>
                    </div>
                    <Field label="Days" htmlFor="td-days" helper="Extend trial: 1–365 days (trialing only). Grace extension: 1–90 days, reason required.">
                      <Input id="td-days" type="number" min="1" max="365" value={days} onChange={(e) => setDays(e.target.value)} />
                    </Field>
                    <div className="flex flex-wrap gap-2">
                      <Button size="sm" variant="outline"
                        disabled={subMut.isPending || !allowed.extendTrial || !Number.isInteger(daysNum) || daysNum < 1 || daysNum > 365}
                        onClick={confirmExtendTrial}>
                        Extend trial
                      </Button>
                      <Button size="sm" variant="outline"
                        disabled={subMut.isPending || !allowed.grace || !Number.isInteger(daysNum) || daysNum < 1 || daysNum > 90 || !actionReason.trim()}
                        onClick={confirmGrace}>
                        Grace extension
                      </Button>
                    </div>
                    {unavailableReasons.length > 0 ? (
                      <ul className="mt-3 space-y-1 text-sm text-muted">
                        {unavailableReasons.map((r) => <li key={r}>{r}</li>)}
                      </ul>
                    ) : null}
                    {allowed.grace && (!Number.isInteger(daysNum) || daysNum < 1 || daysNum > 90) ? (
                      <p className="mt-2 text-sm text-muted">Grace extension needs a whole number of days from 1 to 90.</p>
                    ) : null}
                  </>
                )}
                <div className="mt-4">
                  <Button size="sm" disabled={!!cashBlocker}
                    onClick={() => { setCashError(null); setCashStep("form"); setCashOpen(true); }}>
                    Record cash payment
                  </Button>
                  {cashBlocker ? <p className="mt-2 text-sm text-muted">{cashBlocker}</p> : null}
                </div>
              </div>
            </div>
          </SectionCard>

          <SectionCard title="Custom feature overrides for this business">
            {!subscription ? (
              <p className="text-sm text-muted">Assign a plan first — overrides belong to a subscription.</p>
            ) : subStatus === "Expired" || subStatus === "Cancelled" ? (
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
                        <Switch checked={row.on} onChange={(v) => set({ on: v })} label={f.name} />
                        {f.mandatory ? (
                          <Badge tone="brand">Required in every plan</Badge>
                        ) : null}
                        {row.on ? (
                          <div className="mt-2">
                            {isBoolean ? (
                              <Select aria-label={`Value for ${f.name}`} value={row.booleanValue} onChange={(e) => set({ booleanValue: e.target.value })}>
                                <option value="">Choose on or off…</option>
                                <option value="true">On</option>
                                <option value="false">Off</option>
                              </Select>
                            ) : (
                              <div className="flex flex-wrap items-center gap-3">
                                <Input aria-label={`Limit for ${f.name}`} type="number" min={f.mandatory ? "1" : "0"} placeholder="Numeric limit"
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
                <label className="mt-3 flex min-h-touch items-center gap-2 text-sm font-medium text-danger">
                  <input type="checkbox" checked={forceDowngrade} onChange={(e) => setForceDowngrade(e.target.checked)} className="h-4 w-4" />
                  Force this downgrade even if current usage is above the new limits (reason required, audited)
                </label>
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
          </SectionCard>
        </>
      ) : null}

      <Dialog open={cashOpen} onClose={() => (cashMut.isPending ? undefined : setCashOpen(false))} title="Record cash payment">
        {cashStep === "form" ? (
          <form onSubmit={(e) => { e.preventDefault(); if (cashExact) { setCashError(null); setCashStep("review"); } }}>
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
                    {inv.number} — {invoicePurposeLabel(inv.purpose) ?? "Purpose not shown"} —{" "}
                    {money(inv.outstanding, inv.currency)} still owed
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Amount received" htmlFor="td-cash-amount"
              helper="Part payments settle part of the bill (the rest stays owed). More than the bill settles it and the extra is held as credit. The payment date is recorded as today.">
              <Input id="td-cash-amount" type="text" inputMode="decimal" min="0" step="0.01" value={cashAmount}
                onChange={(e) => setCashAmount(e.target.value)} required />
            </Field>
            {selectedInvoice && Number(cashAmount) > 0 && Number(cashAmount) < selectedInvoice.outstanding ? (
              <p role="status" className="mb-3 text-sm font-medium text-warning">
                Part payment: {money(selectedInvoice.outstanding - Number(cashAmount), selectedInvoice.currency)} will still be owed after this.
              </p>
            ) : null}
            {selectedInvoice && Number(cashAmount) > selectedInvoice.outstanding ? (
              <p role="status" className="mb-3 text-sm font-medium text-warning">
                More than the bill: the extra {money(Number(cashAmount) - selectedInvoice.outstanding, selectedInvoice.currency)} will be held as credit for this business.
              </p>
            ) : null}
            <Field label="Note" htmlFor="td-cash-note" optional helper="Kept on the payment record.">
              <Input id="td-cash-note" value={cashNote} onChange={(e) => setCashNote(e.target.value)} />
            </Field>
            {cashError ? (
              <p role="alert" className="mb-3 rounded-control bg-danger/10 px-3 py-2 text-sm font-medium text-danger">{cashError}</p>
            ) : null}
            <Button type="submit" className="w-full" disabled={!cashExact}>
              Check and record
            </Button>
          </form>
        ) : selectedInvoice ? (
          <div className="space-y-3 text-sm text-ink">
            <p className="font-semibold">Check this cash payment before recording it:</p>
            <dl className="space-y-1">
              <div className="flex justify-between gap-3"><dt className="text-muted">Business</dt><dd className="font-medium">{tenantName}</dd></div>
              <div className="flex justify-between gap-3"><dt className="text-muted">Invoice</dt><dd className="font-medium">{selectedInvoice.number}</dd></div>
              <div className="flex justify-between gap-3"><dt className="text-muted">Bill type</dt><dd className="font-medium">{invoicePurposeLabel(selectedInvoice.purpose) ?? "Purpose not shown"}</dd></div>
              <div className="flex justify-between gap-3"><dt className="text-muted">Cash received</dt><dd className="font-medium">{money(Number(cashAmount), selectedInvoice.currency)}</dd></div>
              <div className="flex justify-between gap-3"><dt className="text-muted">Still owed after this</dt><dd className="font-medium">{money(Math.max(0, selectedInvoice.outstanding - Number(cashAmount)), selectedInvoice.currency)}</dd></div>
              <div className="flex justify-between gap-3"><dt className="text-muted">Payment date</dt><dd className="font-medium">Today ({formatDate(new Date().toISOString())})</dd></div>
              {cashNote.trim() ? (
                <div className="flex justify-between gap-3"><dt className="text-muted">Note</dt><dd className="font-medium">{cashNote.trim()}</dd></div>
              ) : null}
            </dl>
            <p className="text-muted">
              Recording this settles {money(Math.min(Number(cashAmount), selectedInvoice.outstanding), selectedInvoice.currency)} of
              invoice {selectedInvoice.number} in cash. Mistakes can be fixed later under
              “Fix a money mistake”.
            </p>
            {cashError ? (
              <p role="alert" className="rounded-control bg-danger/10 px-3 py-2 font-medium text-danger">{cashError}</p>
            ) : null}
            <div className="flex gap-2">
              <Button variant="outline" className="flex-1" disabled={cashMut.isPending}
                onClick={() => setCashStep("form")}>
                Go back and change
              </Button>
              <Button className="flex-1" disabled={cashMut.isPending || !cashExact}
                onClick={() => { setCashError(null); cashMut.mutate(); }}>
                {cashMut.isPending ? "Saving…" : "Record this cash payment"}
              </Button>
            </div>
          </div>
        ) : null}
      </Dialog>

      <ConfirmDialog
        open={!!confirm}
        title={confirm?.title ?? ""}
        body={confirm?.body ?? ""}
        confirmLabel={confirm?.label ?? "Confirm"}
        destructive={confirm?.destructive}
        busy={assignMut.isPending || subMut.isPending || overridesMut.isPending}
        onClose={() => setConfirm(null)}
        onConfirm={() => confirm?.run()}
      />
    </div>
  );
}
