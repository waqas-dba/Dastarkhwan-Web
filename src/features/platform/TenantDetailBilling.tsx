import { useEffect, useMemo, useState } from "react";
import { ErrorState, Field, tdCls, thCls, TableShell, SectionCard, Alert } from "@/components/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input, Select, Textarea } from "@/components/ui/input";
import { Badge, Skeleton } from "@/components/ui/misc";
import { Tabs } from "@/components/ui/tabs";
import { ListChecks, Percent, Receipt, Wallet, type LucideIcon, ChevronLeft } from "lucide-react";
import { formatDate, formatDateTime } from "@/lib/format";
import { money, paymentMethodLabel, paymentStatusLabel, pendingUpgradeCalc, submissionReference } from "@/features/subscription/model";
import {
  acceptPlanChange, assignPlan, extendGrace, extendTrial, listFeatures, listPlanVersions, listPlans,
  reactivateSubscription, recordCashPayment, setOverrides, suspendSubscription,
  type EntitlementOverride, type InvoiceDto, type TenantSubscriptionDto,
} from "./api";
import {
  assignableVersion, billingCycleName, diffOverrides, invoiceStatusName, isPayableInvoice,
  subscriptionActions, subscriptionStatusName,
} from "./contract";
import { featureTypeName, planStatusName, type EntitlementInput, type FeatureDto } from "./planContract";
import { errText } from "./shared";
import { knownFeatureKey } from "./featureKeys";
import MoneyCorrectionCard, { type CorrectionAction, type CorrectionRequest } from "./MoneyCorrectionCard";
import CommercialTermsCard from "./CommercialTermsCard";
import TenantCommissionCard, { type CommissionBranch } from "./TenantCommissionCard";
import { invoicePurposeLabel, isPlanBillPurpose } from "./dues";
import { listTenantPayments } from "./moneyCorrections";
import { useT } from "@/lib/messages/messages";
import { platformMessages, PLATFORM_HELP, type PlatformKey } from "@/lib/messages/platform";
import { HelpPopover } from "@/components/shared/help";

/**
 * Subscription tab of platform tenant detail (UX-PLATFORM-01): four
 * compact secondary sections — Plan / Billing / Commission /
 * Features — under the five top tabs. Rules that shape this file:
 *  - Only the selected section loads its data, and only with the
 *    permission its endpoints need. Visited sections stay mounted
 *    (hidden) so dialog/input state survives switching, but their
 *    queries stop being enabled once another section is selected.
 *  - Plan is a summary first: one "Manage subscription" entry opens
 *    only the actions the current status actually allows; assigning
 *    a plan is offered only when no current subscription exists.
 *    Unavailable actions are absent, never disabled buttons.
 *  - Billing: outstanding first, one compact invoice table with
 *    contextual row actions, cash recording and the guided money
 *    correction workflow behind focused dialogs.
 *  - Features: plain names only (never internal keys), effective
 *    value + source per row, per-feature Edit. The overrides API
 *    replaces the whole set, so a single-feature save loads every
 *    current override first and preserves the unrelated ones.
 *  - Support-read sees the Plan summary and Features read-only and
 *    fires no subscription-admin request. Commission opens with
 *    either money key; writes stay with their own key inside.
 */

export type Notify = (kind: "success" | "error", message: string) => void;

export type SubscriptionSection = "plan" | "billing" | "commission" | "features";

export const SUBSCRIPTION_SECTION_LABEL: Record<SubscriptionSection, string> = {
  plan: "Plan",
  billing: "Billing",
  commission: "Commission",
  features: "Features",
};

const SECTION_ICONS: Record<SubscriptionSection, LucideIcon> = {
  plan: Wallet, billing: Receipt, commission: Percent, features: ListChecks,
};

const SECTION_LABEL_KEY: Record<SubscriptionSection, PlatformKey> = {
  plan: "section.plan",
  billing: "section.billing",
  commission: "section.commission",
  features: "section.features",
};

/** Sections a role may open. Billing needs the subscription key
 *  (invoices/payments/corrections); Commission either money key;
 *  Plan + Features are the support read views. */
export function visibleSubscriptionSections(canSubs: boolean, canCommission: boolean): SubscriptionSection[] {
  const sections: SubscriptionSection[] = ["plan"];
  if (canSubs) sections.push("billing");
  if (canSubs || canCommission) sections.push("commission");
  sections.push("features");
  return sections;
}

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
 *  (subscription.exists), so assignment is not offered then. */
const CURRENT_SUBSCRIPTION = ["Pending", "Trialing", "Active", "PastDue", "Suspended"];

/**
 * Full-replacement save integrity: the overrides endpoint replaces
 * the WHOLE set, so changing one feature must carry every unrelated
 * current override through untouched. `next` null = use plan value
 * (the override is removed). Output rows carry only the wire fields.
 */
export function mergeFeatureOverride(
  existing: EntitlementInput[],
  featureKey: string,
  next: EntitlementOverride | null,
): EntitlementOverride[] {
  const kept = existing
    .filter((e) => e.featureKey !== featureKey)
    .map((e) => ({
      featureKey: e.featureKey,
      booleanValue: e.booleanValue ?? null,
      numericValue: e.numericValue ?? null,
      unlimited: e.unlimited === true,
    }));
  return next ? [...kept, next] : kept;
}

export type FeatureEditChoice = "plan" | "on" | "off" | "limit" | "unlimited";

/**
 * Every path that gives the business less than it has now, so the
 * force-downgrade checkbox + audited reason are always offered:
 * Boolean On → Off or reset to a plan value that is Off/not included;
 * Numeric unlimited → any finite limit or reset to a finite/absent
 * plan limit; finite → a lower limit or lower/absent plan limit.
 * Resetting to an unlimited plan value, or raising a value, is not
 * a downgrade. A feature not included now cannot be downgraded.
 */
export function isFeatureDowngrade(
  type: "Boolean" | "Numeric",
  effective: EntitlementInput | null,
  plan: EntitlementInput | null,
  choice: FeatureEditChoice,
  numericValue: string,
): boolean {
  if (!effective) return false;
  if (type === "Boolean") {
    return effective.booleanValue === true
      && (choice === "off" || (choice === "plan" && plan?.booleanValue !== true));
  }
  if (choice === "unlimited") return false;
  if (choice === "limit") {
    if (effective.unlimited) return true;
    return effective.numericValue != null
      && numericValue.trim() !== ""
      && Number.isFinite(Number(numericValue))
      && Number(numericValue) < effective.numericValue;
  }
  if (choice === "plan") {
    if (plan?.unlimited) return false;
    if (effective.unlimited) return true;
    return effective.numericValue != null
      && (plan?.numericValue ?? 0) < effective.numericValue;
  }
  return false;
}

function entitlementValueText(e: EntitlementInput | undefined | null, unit?: string | null): string {
  if (!e) return "Not set";
  if (e.unlimited) return "Unlimited";
  if (e.numericValue != null) return unit ? `${e.numericValue} ${unit}` : String(e.numericValue);
  if (e.booleanValue != null) return e.booleanValue ? "On" : "Off";
  return "Not set";
}

const factRow = "flex flex-col gap-0.5 border-b border-line/60 pb-1 sm:flex-row sm:items-baseline sm:justify-between sm:gap-3";
const cellLabel = "text-xs font-semibold uppercase tracking-wide text-muted md:hidden";
const stackedCell = `${tdCls} flex items-center justify-between gap-3 md:table-cell`;

/** Money actually owed: an issued/overdue bill with outstanding.
 *  A Draft has not been issued to the shop yet, so it is never owed;
 *  Paid/Void are settled/cancelled. */
export function isOwedInvoice(inv: InvoiceDto): boolean {
  const s = invoiceStatusName(inv.status);
  return inv.outstanding > 0 && (s === "Issued" || s === "Overdue");
}

/**
 * The ONE invoices table for this tenant (UX-013), now with
 * contextual row actions. Columns: Invoice / Type / Total / Paid /
 * Outstanding / Status / Due / Actions. On a phone each row stacks
 * with its labels instead of squeezing or scrolling sideways.
 */
export function TenantInvoicesCard({
  items, totalCount, isLoading, isError, onRetry,
  onView, onRecordCash, onPayments, onCorrect, canCommission = false,
}: {
  items: InvoiceDto[];
  totalCount: number;
  isLoading: boolean;
  isError: boolean;
  onRetry: () => void;
  onView?: (inv: InvoiceDto) => void;
  onRecordCash?: (inv: InvoiceDto) => void;
  onPayments?: (inv: InvoiceDto) => void;
  /** Correct is offered only where a correction can target this
   *  invoice (payable → credit; unpaid plan bill → cancel). */
  onCorrect?: (inv: InvoiceDto) => void;
  /** Correcting a commission bill needs both money keys; without the
   *  commission key the row action is a dead end, so it is hidden. */
  canCommission?: boolean;
}) {
  const t = useT(platformMessages);
  const [filter, setFilter] = useState<"all" | "unpaid" | "paid">("all");
  const shown = items.filter((inv) => {
    if (filter === "unpaid") return isOwedInvoice(inv);
    if (filter === "paid") return invoiceStatusName(inv.status) === "Paid";
    return true;
  });
  const correctable = (inv: InvoiceDto) =>
    !(inv.purpose === "Commission" && !canCommission) && (
      isPayableInvoice(inv) ||
      (isPlanBillPurpose(inv.purpose) && invoiceStatusName(inv.status) !== "Void" && inv.paid <= 0)
    );
  return (
    <SectionCard title={t("card.invoices")} className="mb-0">
      {isLoading ? (
        <Skeleton className="h-16 w-full" />
      ) : isError ? (
        <ErrorState inCard message="Invoices could not be loaded." onRetry={onRetry} />
      ) : items.length === 0 ? (
        <p className="text-sm text-muted">No invoices yet.</p>
      ) : (
        <>
          <div className="mb-2 flex flex-wrap gap-2" role="group" aria-label="Invoice filter">
            {([["all", "All invoices"], ["unpaid", "Still owed"], ["paid", "Paid"]] as const).map(([value, label]) => (
              <Button
                key={value}
                size="sm"
                variant={filter === value ? "primary" : "outline"}
                aria-pressed={filter === value}
                onClick={() => setFilter(value)}
              >
                {label}
              </Button>
            ))}
          </div>
          {shown.length === 0 ? (
            <p className="text-sm text-muted">
              {filter === "unpaid" ? "Nothing is still owed." : "No paid invoices yet."}
            </p>
          ) : (
            <TableShell minWidthClassName="min-w-0" caption="Invoices for this business">
              <thead className="hidden md:table-header-group">
                <tr className="border-b border-line">
                  <th className={thCls}>Invoice</th>
                  <th className={thCls}>Type</th>
                  <th className={thCls}>Total</th>
                  <th className={thCls}>Paid</th>
                  <th className={thCls}>Outstanding</th>
                  <th className={thCls}>Status</th>
                  <th className={thCls}>Due</th>
                  <th className={thCls}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((inv) => (
                  <tr key={inv.id} className="block border-b border-line/60 py-1 last:border-0 md:table-row md:py-0">
                    <td className={stackedCell}>
                      <span className={cellLabel}>Invoice</span>
                      <span>
                        <span className="font-mono text-xs">{inv.number}</span>
                        <span className="block text-xs text-muted">
                          {formatDate(inv.periodStartUtc)} – {formatDate(inv.periodEndUtc)}
                        </span>
                      </span>
                    </td>
                    <td className={stackedCell}>
                      <span className={cellLabel}>Type</span>
                      <span>{invoicePurposeLabel(inv.purpose) ?? "Purpose not shown"}</span>
                    </td>
                    <td className={stackedCell}>
                      <span className={cellLabel}>Total</span>
                      <span>{money(inv.total, inv.currency)}</span>
                    </td>
                    <td className={stackedCell}>
                      <span className={cellLabel}>Paid</span>
                      <span>{money(inv.paid, inv.currency)}</span>
                    </td>
                    <td className={stackedCell}>
                      <span className={cellLabel}>Outstanding</span>
                      <span className="font-medium">{money(inv.outstanding, inv.currency)}</span>
                    </td>
                    <td className={stackedCell}>
                      <span className={cellLabel}>Status</span>
                      <Badge tone="brand">{invoiceStatusName(inv.status)}</Badge>
                    </td>
                    <td className={stackedCell}>
                      <span className={cellLabel}>Due</span>
                      <span>
                        {formatDate(inv.dueAtUtc)}
                        <span className="block text-xs text-muted">issued {formatDate(inv.issuedAtUtc)}</span>
                      </span>
                    </td>
                    <td className={`${tdCls} block md:table-cell`}>
                      <span className="flex flex-wrap gap-1.5">
                        {onView ? (
                          <Button size="sm" variant="outline" onClick={() => onView(inv)}>View</Button>
                        ) : null}
                        {onRecordCash && isPayableInvoice(inv) ? (
                          <Button size="sm" onClick={() => onRecordCash(inv)}>Record cash</Button>
                        ) : null}
                        {onPayments ? (
                          <Button size="sm" variant="outline" onClick={() => onPayments(inv)}>Payments</Button>
                        ) : null}
                        {onCorrect && correctable(inv) ? (
                          <Button size="sm" variant="outline" onClick={() => onCorrect(inv)}>Correct</Button>
                        ) : null}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </TableShell>
          )}
          <p className="mt-2 text-sm text-muted" role="status">
            {filter === "all"
              ? `All ${totalCount} invoice(s) for this business.`
              : `Showing ${shown.length} of ${totalCount} invoice(s).`}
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

type ManageAction = "extend-trial" | "grace" | "suspend" | "reactivate";

interface FeatureRow {
  key: string;
  name: string;
  type: "Boolean" | "Numeric";
  unit: string | null;
  mandatory: boolean;
  unlimitedAllowed: boolean;
  catalogue: FeatureDto | null;
  effective: EntitlementInput | null;
  plan: EntitlementInput | null;
  source: "Plan" | "Override" | null;
}

export default function TenantDetailBilling({
  tenantId, tenantName, subscription, canSubs, canCommission = false, branches = [], active, invoices, notify,
  section: sectionProp, onSectionChange,
}: {
  tenantId: string;
  tenantName: string;
  subscription: TenantSubscriptionDto | null;
  canSubs: boolean;
  /** Commission writes; reads open with either money key. */
  canCommission?: boolean;
  branches?: CommissionBranch[];
  /** True while the Subscription tab is the selected top tab. */
  active: boolean;
  invoices: InvoicesState;
  notify: Notify;
  /** Controlled secondary section (URL state lives in the parent). */
  section?: SubscriptionSection;
  onSectionChange?: (section: SubscriptionSection) => void;
}) {
  const t = useT(platformMessages);
  const qc = useQueryClient();
  const sections = visibleSubscriptionSections(canSubs, canCommission);
  const [ownSection, setOwnSection] = useState<SubscriptionSection>("plan");
  const requested = sectionProp ?? ownSection;
  const section: SubscriptionSection = sections.includes(requested) ? requested : "plan";
  const [visited, setVisited] = useState<Set<SubscriptionSection>>(() => new Set([section]));
  useEffect(() => {
    setVisited((prev) => (prev.has(section) ? prev : new Set(prev).add(section)));
  }, [section]);
  function selectSection(next: SubscriptionSection) {
    if (sectionProp === undefined) setOwnSection(next);
    onSectionChange?.(next);
  }
  const inSection = (s: SubscriptionSection) => active && section === s;

  function invalidate() {
    void qc.invalidateQueries({ queryKey: ["platform", "tenant", tenantId] });
    void qc.invalidateQueries({ queryKey: ["platform", "tenants"] });
    void qc.invalidateQueries({ queryKey: ["platform", "subscriptions"] });
  }
  function done(message: string) {
    notify("success", message);
    invalidate();
  }

  const subStatus = subscription ? subscriptionStatusName(subscription.status) : null;
  const hasCurrentSubscription = subStatus != null && CURRENT_SUBSCRIPTION.includes(subStatus);
  const allowed = subscriptionActions(subscription?.status);
  // Backend refuses reactivating an Expired subscription whose period has
  // already ended (it would claim Active on an ended period) — that
  // action is simply not offered; grace extension / assign are.
  const reactivateRefused = subStatus === "Expired"
    && subscription?.currentPeriodEndsAtUtc != null
    && new Date(subscription.currentPeriodEndsAtUtc).getTime() <= Date.now();
  const canReactivate = allowed.reactivate && !reactivateRefused;

  // --- Assign plan (only when no current subscription) ----------------------
  const [assignOpen, setAssignOpen] = useState(false);
  const [assignStep, setAssignStep] = useState<"form" | "review">("form");
  const [assignError, setAssignError] = useState<string | null>(null);
  const [planId, setPlanId] = useState("");
  const [billingCycle, setBillingCycle] = useState<0 | 1>(0);
  const [agreedPrice, setAgreedPrice] = useState("");
  const [trialDays, setTrialDays] = useState("");
  const [startsAt, setStartsAt] = useState("");
  const [assignReason, setAssignReason] = useState("");
  const plans = useQuery({
    queryKey: ["platform", "plans"],
    queryFn: () => listPlans(),
    enabled: inSection("plan") && canSubs && assignOpen,
  });
  const publishedPlans = (plans.data?.items ?? []).filter((p) => planStatusName(p.status) === "Published");
  const versions = useQuery({
    queryKey: ["platform", "plans", planId, "versions"],
    queryFn: () => listPlanVersions(planId),
    enabled: inSection("plan") && canSubs && assignOpen && !!planId,
  });
  const assignable = versions.data ? assignableVersion(versions.data) : null;
  // Feature catalogue: assign pre-check + Features section only.
  const features = useQuery({
    queryKey: ["platform", "features"],
    queryFn: () => listFeatures(),
    enabled: canSubs && ((inSection("plan") && assignOpen) || inSection("features")),
  });
  // A version published before a feature became mandatory is refused at
  // assign time — mirror the backend SatisfiesMandatory predicate:
  // Boolean mandatory must be ON; Numeric unlimited or limit above 0.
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
  const assignBlocker: string | null =
    plans.isSuccess && publishedPlans.length === 0
      ? "There is no published plan to assign yet. Publish a plan in Plans first."
      : planId && versions.isSuccess && !assignable
        ? "This plan has no published version that is effective yet, so it cannot be assigned. Choose another plan, or publish a version in Plans."
        : missingMandatory.length > 0
          ? `This plan version is missing required feature(s): ${missingMandatory.join(", ")}. ` +
            "Assigning it would be refused — publish a new plan version that includes them first."
          : null;
  const assignReady = !!assignable && !assignBlocker && !priceError && !trialError && !startsError
    && features.isSuccess;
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
    onSuccess: () => { setAssignOpen(false); setAssignStep("form"); done(`Plan assigned to ${tenantName}.`); },
    // Failure stays inside the dialog with the input preserved.
    onError: (err) => setAssignError(errText(err)),
  });
  const assignReview = assignable ? (() => {
    const planName = publishedPlans.find((p) => p.id === planId)?.name ?? "the chosen plan";
    const price = agreedPrice.trim()
      ? money(Number(agreedPrice), assignable.currency)
      : money(billingCycle === 1 ? assignable.annualPrice : assignable.monthlyPrice, assignable.currency);
    const trial = trialDays.trim() ? `${trialDays.trim()} day(s)` : `${assignable.trialDays} day(s) from the plan`;
    return `${tenantName} will be subscribed to ${planName} version v${assignable.versionNumber}, ` +
      `${billingCycle === 1 ? "annual (365 days)" : "monthly (30 days)"}, at ${price}` +
      `${agreedPrice.trim() ? " (agreed price)" : ""}, trial ${trial}` +
      `${startsAt ? `, starting ${formatDate(new Date(startsAt).toISOString())}` : ", starting today"}. ` +
      "Check these details before confirming — this creates their subscription and first bill where one is due.";
  })() : "";

  // --- Manage subscription: only state-valid actions -------------------------
  const [manageOpen, setManageOpen] = useState(false);
  const [manageAction, setManageAction] = useState<ManageAction | null>(null);
  const [days, setDays] = useState("14");
  const [actionReason, setActionReason] = useState("");
  const [actionError, setActionError] = useState<string | null>(null);
  const daysNum = Number(days);
  const manageActions: { action: ManageAction; label: string; hint: string }[] = [];
  if (subscription && hasCurrentSubscription) {
    if (allowed.extendTrial) manageActions.push({ action: "extend-trial", label: "Extend trial", hint: "Give more free trial days." });
    if (allowed.grace) manageActions.push({ action: "grace", label: subStatus === "PastDue" ? "Manage grace period" : "Extend grace period", hint: "Give more time to pay." });
    if (canReactivate) manageActions.push({ action: "reactivate", label: "Reactivate subscription", hint: "Paid plan access returns straight away." });
    if (allowed.suspend) manageActions.push({ action: "suspend", label: "Suspend subscription", hint: "Turn off paid plan access only." });
  }
  const subMut = useMutation({
    mutationFn: (v: { action: ManageAction; days: number; reason: string }) => {
      if (v.action === "suspend") return suspendSubscription(tenantId, v.reason);
      if (v.action === "reactivate") return reactivateSubscription(tenantId, v.reason);
      if (v.action === "extend-trial") return extendTrial(tenantId, v.days, v.reason);
      return extendGrace(tenantId, v.days, v.reason);
    },
    onSuccess: (_d, v) => {
      setManageOpen(false);
      setManageAction(null);
      setActionReason("");
      setActionError(null);
      done({
        suspend: `Subscription suspended for ${tenantName}. They keep their data and shop, but lose paid plan access until the subscription is reactivated.`,
        reactivate: `Subscription reactivated for ${tenantName} (${subscription?.planName ?? "plan"}).`,
        "extend-trial": `Free trial extended by ${v.days} day(s) for ${tenantName}.`,
        grace: `Grace period extended by ${v.days} day(s) for ${tenantName} — they have more time to pay.`,
      }[v.action]);
    },
    onError: (err) => setActionError(errText(err)),
  });
  function openManage(action: ManageAction | null = null) {
    setManageAction(action);
    setActionError(null);
    setManageOpen(true);
  }
  // Accept plan change: only when the summary says nothing is
  // outstanding (pendingChangeAwaitingAdminAcceptance — zero-due or
  // fully verified unapplied). The server refuses (409) while any
  // amount is owed, so this never substitutes for payment.
  const [acceptOpen, setAcceptOpen] = useState(false);
  const [acceptReason, setAcceptReason] = useState("");
  const [acceptError, setAcceptError] = useState<string | null>(null);
  const awaitingAcceptance =
    subscription?.pendingChangeAwaitingAdminAcceptance === true &&
    !!subscription.pendingPlanChangeStatus;
  const acceptMut = useMutation({
    mutationFn: (reason: string) => acceptPlanChange(tenantId, reason),
    onSuccess: (saved) => {
      setAcceptOpen(false); setAcceptReason(""); setAcceptError(null);
      done(`Plan change accepted — ${saved.planName ?? subscription?.pendingPlanName ?? "the new plan"} starts now for ${tenantName}. Renewal date stays ${formatDate(saved.currentPeriodEndsAtUtc ?? subscription?.currentPeriodEndsAtUtc ?? undefined)}.`);
    },
    onError: (err) => setAcceptError(errText(err)),
  });
  const graceReadBack = subscription ? (() => {
    const totalGranted = (subscription.graceExtensionDays ?? 0) + daysNum;
    if (subStatus === "Expired") {
      const ends = new Date(Date.now() + daysNum * 24 * 60 * 60 * 1000);
      return `Their expired subscription comes back as Past due with a fresh grace period ending ${formatDate(ends.toISOString())} (${daysNum} day(s) from today). Total grace days granted becomes ${totalGranted}.`;
    }
    if (subscription.graceEndsAtUtc) {
      const ends = new Date(new Date(subscription.graceEndsAtUtc).getTime() + daysNum * 24 * 60 * 60 * 1000);
      return `Grace end moves from ${formatDate(subscription.graceEndsAtUtc)} to ${formatDate(ends.toISOString())}. Total grace days granted becomes ${totalGranted}.`;
    }
    return `No grace end date is set yet, so no date moves today; the ${daysNum} granted day(s) are recorded (total granted becomes ${totalGranted}) and apply when a grace period starts.`;
  })() : "";

  // --- Billing ---------------------------------------------------------------
  const payments = useQuery({
    queryKey: ["platform", "tenant", tenantId, "payments"],
    queryFn: () => listTenantPayments(tenantId),
    enabled: inSection("billing") && canSubs,
  });
  const payableInvoices = invoices.items.filter(isPayableInvoice);
  const outstandingByCurrency = useMemo(() => {
    const totals = new Map<string, number>();
    for (const inv of invoices.items) {
      if (isOwedInvoice(inv)) {
        totals.set(inv.currency, (totals.get(inv.currency) ?? 0) + inv.outstanding);
      }
    }
    return [...totals.entries()];
  }, [invoices.items]);
  const unpaidCount = invoices.items.filter(isOwedInvoice).length;
  const recentlyPaid = [...invoices.items]
    .filter((inv) => invoiceStatusName(inv.status) === "Paid")
    .sort((a, b) => new Date(b.issuedAtUtc).getTime() - new Date(a.issuedAtUtc).getTime())[0];

  const [viewInvoice, setViewInvoice] = useState<InvoiceDto | null>(null);
  const [paymentsInvoice, setPaymentsInvoice] = useState<InvoiceDto | null>(null);
  const [correctionRequest, setCorrectionRequest] = useState<CorrectionRequest | null>(null);
  function requestCorrection(action: CorrectionAction, invoiceId?: string) {
    setCorrectionRequest({ action, invoiceId, nonce: Date.now() });
  }

  // Record cash: focused dialog, review before confirm.
  const [cashOpen, setCashOpen] = useState(false);
  const [cashStep, setCashStep] = useState<"form" | "review">("form");
  const [cashInvoice, setCashInvoice] = useState("");
  const [cashAmount, setCashAmount] = useState("");
  const [cashNote, setCashNote] = useState("");
  const [cashError, setCashError] = useState<string | null>(null);
  const selectedInvoice = payableInvoices.find((inv) => inv.id === cashInvoice);
  const cashAmountError = cashAmount.trim() && (!/^\d+(\.\d{1,2})?$/.test(cashAmount.trim()) || Number(cashAmount) <= 0)
    ? "Amount must be more than 0, with at most two decimal places." : undefined;
  const cashReady = !!selectedInvoice && Number(cashAmount) > 0 && !cashAmountError;
  function openCash(inv?: InvoiceDto) {
    setCashError(null);
    setCashStep("form");
    setCashInvoice(inv?.id ?? "");
    setCashAmount(inv ? String(inv.outstanding) : "");
    setCashOpen(true);
  }
  const cashMut = useMutation({
    mutationFn: (v: { invoice: InvoiceDto; amount: number; note: string }) =>
      recordCashPayment(tenantId, { invoiceId: v.invoice.id, amount: v.amount, note: v.note }),
    onSuccess: (_d, v) => {
      setCashOpen(false);
      setCashStep("form");
      setCashInvoice("");
      setCashAmount("");
      setCashNote("");
      setCashError(null);
      done(`Cash payment recorded for ${tenantName}: ${money(v.amount, v.invoice.currency)} against invoice ${v.invoice.number}${invoicePurposeLabel(v.invoice.purpose) ? ` (${invoicePurposeLabel(v.invoice.purpose)})` : ""}.`);
      void qc.invalidateQueries({ queryKey: ["platform", "tenant", tenantId, "payments"] });
    },
    onError: (err) => setCashError(errText(err)),
  });

  // --- Features ---------------------------------------------------------------
  const subVersions = useQuery({
    queryKey: ["platform", "plans", subscription?.planId, "versions"],
    queryFn: () => listPlanVersions(subscription!.planId),
    enabled: inSection("features") && !!subscription?.planId && canSubs,
  });
  const planEntitlements = useMemo(() => {
    if (!subscription || !subVersions.data) return null;
    return subVersions.data.find((v) => v.id === subscription.planVersionId)?.entitlements ?? null;
  }, [subscription, subVersions.data]);
  const existingOverrides = useMemo(
    () => (subscription && planEntitlements ? diffOverrides(subscription.entitlements ?? [], planEntitlements) : null),
    [subscription, planEntitlements],
  );
  const featureRows: FeatureRow[] = useMemo(() => {
    if (!subscription) return [];
    const effective = new Map((subscription.entitlements ?? []).map((e) => [e.featureKey, e]));
    const plan = new Map((planEntitlements ?? []).map((e) => [e.featureKey, e]));
    const catalogue = (features.data?.items ?? []).filter((f) => f.active);
    const rows: FeatureRow[] = [];
    const seen = new Set<string>();
    for (const f of catalogue) {
      seen.add(f.key);
      const eff = effective.get(f.key) ?? null;
      rows.push({
        key: f.key,
        name: featurePlainName(f.key, f.name),
        type: featureTypeName(f.type) === "Boolean" ? "Boolean" : "Numeric",
        unit: f.unit ?? knownFeatureKey(f.key)?.unit ?? null,
        mandatory: !!f.mandatory,
        unlimitedAllowed: !!f.unlimitedAllowed,
        catalogue: f,
        effective: eff,
        plan: plan.get(f.key) ?? null,
        source: eff ? (eff.source === "Override" ? "Override" : "Plan") : null,
      });
    }
    // Effective rows with no active catalogue entry (support view, or a
    // retired feature still on the subscription) stay visible read-only.
    for (const e of subscription.entitlements ?? []) {
      if (seen.has(e.featureKey)) continue;
      rows.push({
        key: e.featureKey,
        name: featurePlainName(e.featureKey, e.featureName),
        type: e.numericValue != null || e.unlimited ? "Numeric" : "Boolean",
        unit: knownFeatureKey(e.featureKey)?.unit ?? null,
        mandatory: false,
        unlimitedAllowed: false,
        catalogue: null,
        effective: e,
        plan: plan.get(e.featureKey) ?? null,
        source: e.source === "Override" ? "Override" : "Plan",
      });
    }
    return rows;
  }, [subscription, features.data, planEntitlements]);
  const featuresEnded = subStatus === "Expired" || subStatus === "Cancelled";
  const canEditFeatures = canSubs && !!subscription && !featuresEnded && existingOverrides != null;

  const [editRow, setEditRow] = useState<FeatureRow | null>(null);
  const [editChoice, setEditChoice] = useState<"plan" | "on" | "off" | "limit" | "unlimited">("plan");
  const [editValue, setEditValue] = useState("");
  const [editReason, setEditReason] = useState("");
  const [editForce, setEditForce] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  function openEdit(row: FeatureRow) {
    setEditRow(row);
    setEditError(null);
    setEditReason("");
    setEditForce(false);
    if (row.source !== "Override" || !row.effective) {
      setEditChoice(row.type === "Boolean" ? "on" : "limit");
      setEditValue(row.effective?.numericValue != null ? String(row.effective.numericValue) : "");
    } else if (row.type === "Boolean") {
      setEditChoice(row.effective.booleanValue ? "on" : "off");
      setEditValue("");
    } else if (row.effective.unlimited) {
      setEditChoice("unlimited");
      setEditValue("");
    } else {
      setEditChoice("limit");
      setEditValue(row.effective.numericValue != null ? String(row.effective.numericValue) : "");
    }
  }
  const editValueError = editRow && editChoice === "limit"
    ? editValue.trim() === "" || !Number.isFinite(Number(editValue)) || Number(editValue) < 0 || !/^\d+(\.\d+)?$/.test(editValue.trim())
      ? `Write a limit of 0 or more for ${editRow.name}.`
      : editRow.mandatory && Number(editValue) === 0
        ? `${editRow.name} is required in every plan, so a limit of 0 does not count — enter 1 or more${editRow.unlimitedAllowed ? ", choose unlimited," : ""} or use the plan value.`
        : undefined
    : undefined;
  const editDowngrade = !!editRow
    && isFeatureDowngrade(editRow.type, editRow.effective, editRow.plan, editChoice, editValue);
  // Mandatory guard, mirroring the numeric limit-0 rule: a required
  // Boolean cannot be switched Off (directly or by resetting to a
  // plan value that is Off/not included), and resetting a required
  // numeric feature to an absent/0 plan value does not count either.
  const editMandatoryError = editRow?.mandatory
    ? editRow.type === "Boolean"
      && (editChoice === "off" || (editChoice === "plan" && editRow.plan?.booleanValue !== true))
      ? `${editRow.name} is required in every plan, so it cannot be switched off — choose On${editRow.plan?.booleanValue === true ? " or use the plan value" : ""}.`
      : editRow.type === "Numeric" && editChoice === "plan"
        && !(editRow.plan?.unlimited || (editRow.plan?.numericValue ?? 0) > 0)
        ? `${editRow.name} is required in every plan, and the plan value does not include it — enter a limit of 1 or more${editRow.unlimitedAllowed ? " or choose unlimited" : ""} instead of using the plan value.`
        : undefined
    : undefined;
  const editBlocker = editValueError ?? editMandatoryError;
  const overridesMut = useMutation({
    mutationFn: (v: { entitlements: EntitlementOverride[]; reason: string; force: boolean; name: string }) =>
      setOverrides(tenantId, v.entitlements, v.reason, v.force),
    onSuccess: (saved, v) => {
      setEditRow(null);
      const warnings = saved?.planChangeWarnings ?? [];
      done(`Feature updated for ${tenantName}: ${v.name}.` +
        (warnings.length > 0 ? ` Please note: ${warnings.join(" ")}` : ""));
    },
    onError: (err) => setEditError(errText(err)),
  });
  function saveEdit() {
    if (!editRow || existingOverrides == null) return;
    if (editBlocker) { setEditError(editBlocker); return; }
    if (editForce && !editReason.trim()) {
      setEditError("Write a reason before forcing this change — it is recorded in the audit log.");
      return;
    }
    const next: EntitlementOverride | null =
      editChoice === "plan" ? null
      : editChoice === "on" || editChoice === "off"
        ? { featureKey: editRow.key, booleanValue: editChoice === "on", numericValue: null, unlimited: false }
      : editChoice === "unlimited"
        ? { featureKey: editRow.key, booleanValue: null, numericValue: null, unlimited: true }
        : { featureKey: editRow.key, booleanValue: null, numericValue: Number(editValue), unlimited: false };
    overridesMut.mutate({
      entitlements: mergeFeatureOverride(existingOverrides, editRow.key, next),
      reason: editReason,
      force: editForce,
      name: editRow.name,
    });
  }

  const planAttention = !subscription
    ? "No subscription yet — this shop has no paid plan."
    : subStatus === "PastDue"
      ? `Payment is overdue${subscription.graceEndsAtUtc ? `; grace ends ${formatDate(subscription.graceEndsAtUtc)}` : ""}.`
      : subStatus === "Suspended"
        ? "Paid plan access is off until the subscription is reactivated."
        : subStatus === "Expired"
          ? "This subscription has expired."
          : subStatus === "Cancelled"
            ? "This subscription was cancelled."
            : subStatus === "Pending"
              ? "First payment is still awaited."
              : subStatus === "Trialing"
                ? `Free trial${subscription.trialEndsAtUtc ? ` ends ${formatDate(subscription.trialEndsAtUtc)}` : ""}.`
                : null;

  return (
    <div className="space-y-4">
      <Tabs
        idPrefix="td-sub"
        label={t("section.subscriptionSections")}
        variant="app"
        items={sections.map((s) => ({ value: s, label: t(SECTION_LABEL_KEY[s]), icon: SECTION_ICONS[s] }))}
        value={section}
        onChange={selectSection}
      />

      {/* Plan ------------------------------------------------------------ */}
      {visited.has("plan") ? (
        <div role="tabpanel" id="td-sub-panel-plan" aria-labelledby="td-sub-tab-plan" hidden={section !== "plan"} className="space-y-4">
          <SectionCard title={t("section.plan")} help={PLATFORM_HELP.plan} className="mb-0">
            {subscription ? (
              <>
                <dl className="grid grid-cols-1 gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
                  <div className={factRow}><dt className="text-muted">{t("fact.currentPlan")}</dt><dd className="font-medium">{subscription.planName} v{subscription.planVersion}</dd></div>
                  <div className={factRow}><dt className="text-muted">{t("fact.billingCycle")}</dt><dd className="font-medium">{billingCycleName(subscription.billingCycle)}</dd></div>
                  <div className={factRow}><dt className="text-muted">{t("fact.status")}</dt><dd><Badge tone="brand">{subStatus}</Badge></dd></div>
                  <div className={factRow}><dt className="flex items-center gap-1 text-muted">{t("fact.agreedPrice")}<HelpPopover label={t("fact.agreedPrice")} text={PLATFORM_HELP.agreedPrice} className="-my-2 lg:-my-1" /></dt><dd className="font-medium">{money(subscription.agreedPrice, subscription.currency)}</dd></div>
                  <div className={factRow}><dt className="text-muted">{t("fact.started")}</dt><dd className="font-medium">{formatDate(subscription.startsAtUtc)}</dd></div>
                  {subscription.currentPeriodEndsAtUtc ? (
                    <div className={factRow}><dt className="text-muted">{t("fact.periodEnds")}</dt><dd className="font-medium">{formatDate(subscription.currentPeriodEndsAtUtc)}</dd></div>
                  ) : null}
                  {subStatus === "Trialing" && subscription.trialEndsAtUtc ? (
                    <div className={factRow}><dt className="flex items-center gap-1 text-muted">{t("fact.trialEnds")}<HelpPopover label={t("fact.trialEnds")} text={PLATFORM_HELP.trial} className="-my-2 lg:-my-1" /></dt><dd className="font-medium">{formatDate(subscription.trialEndsAtUtc)}</dd></div>
                  ) : null}
                  {(subStatus === "PastDue" || subscription.graceEndsAtUtc) && subscription.graceEndsAtUtc ? (
                    <div className={factRow}><dt className="flex items-center gap-1 text-muted">{t("fact.graceDeadline")}<HelpPopover label={t("fact.graceDeadline")} text={PLATFORM_HELP.grace} className="-my-2 lg:-my-1" /></dt><dd className="font-medium">{formatDate(subscription.graceEndsAtUtc)}{subscription.graceExtensionDays ? ` (+${subscription.graceExtensionDays} granted)` : ""}</dd></div>
                  ) : null}
                  {subscription.cancelAtUtc ? (
                    <div className={factRow}><dt className="text-muted">{t("fact.cancelsAt")}</dt><dd className="font-medium">{formatDate(subscription.cancelAtUtc)}</dd></div>
                  ) : null}
                  {subscription.pendingPlanChangeStatus ? (
                    <div className={factRow}>
                      <dt className="flex items-center gap-1 text-muted">{t("fact.pendingPlanChange")}<HelpPopover label={t("fact.pendingPlanChange")} text={PLATFORM_HELP.pendingPlanChange} className="-my-2 lg:-my-1" /></dt>
                      <dd className="font-medium">
                        {subscription.planName} → {subscription.pendingPlanName ?? "—"} · {billingCycleName(subscription.pendingBillingCycle ?? 0)}
                        {(subscription.pendingChangeDirection ?? "").trim().toLowerCase() === "upgrade"
                          ? ` · upgrade, difference due ${(() => { const c = pendingUpgradeCalc(subscription as unknown as Record<string, unknown>, null); return c.amountDue != null ? money(c.amountDue, c.currency ?? subscription.currency) : "see bill"; })()}${(() => { const c = pendingUpgradeCalc(subscription as unknown as Record<string, unknown>, null); return c.balance != null ? `, balance ${money(c.balance, c.currency ?? subscription.currency)}` : ""; })()} · ${awaitingAcceptance ? "nothing left to pay — waiting for admin acceptance" : "current plan keeps working until the full difference is confirmed"}, renewal ${formatDate(subscription.pendingChangeAtUtc ?? subscription.currentPeriodEndsAtUtc ?? undefined)}`
                          : ` · from ${formatDate(subscription.pendingChangeAtUtc ?? undefined)}`}{" "}
                        <Badge tone="brand">{subscription.pendingPlanChangeStatus}</Badge>
                      </dd>
                    </div>
                  ) : null}
                </dl>
                {/* Money consequences are visible copy, never help-only. */}
                <div className="mt-3 space-y-1 text-sm text-muted">
                  <p>{t("note.planPublish")}</p>
                  <p>{t("note.agreedPriceRenewal")}</p>
                  {subStatus === "Trialing" && subscription.trialEndsAtUtc ? (
                    <p>{t("note.trialCommission")}</p>
                  ) : null}
                  {subscription.graceEndsAtUtc ? <p>{t("note.graceInside")}</p> : null}
                </div>
                {planAttention ? (
                  <p className="mt-3 rounded-control bg-warning/10 px-3 py-2 text-sm font-medium text-ink" role="status">
                    {planAttention}
                  </p>
                ) : null}
              </>
            ) : (
              <p className="text-sm text-muted">
                {canSubs
                  ? "No subscription yet — assign a plan so the shop can trade on a paid plan."
                  : "No subscription yet. Assigning a plan needs the subscription admin permission."}
              </p>
            )}

            {canSubs ? (
              <div className="mt-3 flex flex-wrap gap-2">
                {awaitingAcceptance ? (
                  <Button size="sm" onClick={() => { setAcceptError(null); setAcceptReason(""); setAcceptOpen(true); }}>
                    Accept plan change
                  </Button>
                ) : null}
                {!hasCurrentSubscription ? (
                  <Button size="sm" onClick={() => { setAssignError(null); setAssignStep("form"); setAssignOpen(true); }}>
                    {t("action.assignPlan")}
                  </Button>
                ) : null}
                {manageActions.length > 0 ? (
                  <Button size="sm" variant={hasCurrentSubscription && !awaitingAcceptance ? "primary" : "outline"} onClick={() => openManage()}>
                    {t("action.manageSubscription")}
                  </Button>
                ) : null}
                {subscription && !hasCurrentSubscription && allowed.grace ? (
                  <Button size="sm" variant="outline" onClick={() => openManage("grace")}>
                    {t("action.extendGraceRevive")}
                  </Button>
                ) : null}
                {subscription && !hasCurrentSubscription && canReactivate ? (
                  <Button size="sm" variant="outline" onClick={() => openManage("reactivate")}>
                    {t("action.reactivateSubscription")}
                  </Button>
                ) : null}
                {subStatus === "PastDue" || subStatus === "Pending" ? (
                  <Button size="sm" variant="outline" onClick={() => selectSection("billing")}>
                    {t("action.seeOutstanding")}
                  </Button>
                ) : null}
              </div>
            ) : (
              <p className="mt-3 text-sm text-muted">
                Read-only for your role — plan changes need the subscription admin permission
                (platform.subscriptions.manage).
                {canCommission ? " Commission is open to you in its section." : ""}
              </p>
            )}
          </SectionCard>

          {canSubs ? (
            <CommercialTermsCard
              key={`agreement-${tenantId}`}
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
              active={inSection("plan")}
              notify={notify}
              onChanged={invalidate}
            />
          ) : null}
        </div>
      ) : null}

      {/* Billing --------------------------------------------------------- */}
      {canSubs && visited.has("billing") ? (
        <div role="tabpanel" id="td-sub-panel-billing" aria-labelledby="td-sub-tab-billing" hidden={section !== "billing"} className="space-y-4">
          <SectionCard title={t("section.billing")} help={PLATFORM_HELP.billing} className="mb-0">
            <div className="mb-3 space-y-1 text-sm text-muted">
              <p>{t("note.billingManual")}</p>
              <p>{t("note.outstandingPartCredit")}</p>
            </div>
            {invoices.isLoading ? (
              <Skeleton className="h-12 w-full" />
            ) : invoices.isError ? (
              <ErrorState inCard message="Invoices could not be loaded." onRetry={invoices.refetch} />
            ) : (
              <>
                <dl className="grid grid-cols-1 gap-x-6 gap-y-2 text-sm sm:grid-cols-3">
                  <div className={factRow}>
                    <dt className="flex items-center gap-1 text-muted">{t("fact.outstandingBalance")}<HelpPopover label={t("fact.outstandingBalance")} text={PLATFORM_HELP.outstandingBalance} className="-my-2 lg:-my-1" /></dt>
                    <dd className="font-semibold">
                      {outstandingByCurrency.length === 0
                        ? t("fact.nothingOwed")
                        : outstandingByCurrency.map(([currency, total]) => money(total, currency)).join(" · ")}
                    </dd>
                  </div>
                  <div className={factRow}>
                    <dt className="text-muted">{t("fact.unpaidInvoices")}</dt>
                    <dd className="font-medium">{unpaidCount}</dd>
                  </div>
                  <div className={factRow}>
                    <dt className="text-muted">{t("fact.recentlyPaid")}</dt>
                    <dd className="font-medium">
                      {recentlyPaid
                        ? `${recentlyPaid.number} · ${money(recentlyPaid.total, recentlyPaid.currency)}`
                        : t("fact.noneYet")}
                    </dd>
                  </div>
                </dl>
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  {payableInvoices.length > 0 ? (
                    <Button size="sm" onClick={() => openCash()}>{t("action.recordCash")}</Button>
                  ) : (
                    <p className="text-sm text-muted">No invoice is waiting for payment, so there is no cash to record.</p>
                  )}
                </div>
              </>
            )}
          </SectionCard>

          <TenantInvoicesCard
            items={invoices.items}
            totalCount={invoices.totalCount}
            isLoading={invoices.isLoading}
            isError={invoices.isError}
            onRetry={invoices.refetch}
            onView={setViewInvoice}
            onRecordCash={openCash}
            onPayments={setPaymentsInvoice}
            onCorrect={(inv) => requestCorrection(isPayableInvoice(inv) ? "credit" : "void-invoice", inv.id)}
            canCommission={canCommission}
          />

          <SectionCard title={t("card.paymentHistory")} className="mb-0">
            {payments.isLoading ? (
              <Skeleton className="h-12 w-full" />
            ) : payments.isError ? (
              <ErrorState inCard message="Payments could not be loaded." onRetry={() => void payments.refetch()} />
            ) : (payments.data?.items.length ?? 0) === 0 ? (
              <p className="text-sm text-muted">No payments yet.</p>
            ) : (
              <>
                <ul className="divide-y divide-line/60 text-sm">
                  {payments.data!.items.map((p) => (
                    <li key={p.id} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-2">
                      <span>
                        <span className="font-medium">{money(p.amount, p.currency)}</span>{" "}
                        · {paymentMethodLabel(p.method)} · {paymentStatusLabel(p.status)}
                        {p.invoiceNumber ? <span className="text-muted"> · invoice {p.invoiceNumber}</span> : null}
                        {invoicePurposeLabel(p.purpose) ? <span className="text-muted"> · {invoicePurposeLabel(p.purpose)}</span> : null}
                        <span className="block text-xs text-muted">
                          {submissionReference(p)} · transaction ID {p.reference}
                          {p.senderName ? ` · from ${p.senderName}${p.senderMobile ? ` (${p.senderMobile})` : ""}` : ""}
                          {p.verifiedAtUtc ? ` · checked${p.verifiedByName ? ` by ${p.verifiedByName}` : ""} ${formatDateTime(p.verifiedAtUtc)}` : ""}
                          {p.rejectionReason ? ` · reason: ${p.rejectionReason}` : ""}
                          {p.remarks ? ` · note: ${p.remarks}` : ""}
                        </span>
                      </span>
                      <span className="text-muted">{formatDateTime(p.paidAtUtc)}</span>
                    </li>
                  ))}
                </ul>
                {payments.data!.totalCount > payments.data!.items.length ? (
                  <p className="mt-2 text-xs text-muted" role="note">
                    Showing the latest {payments.data!.items.length} of{" "}
                    {payments.data!.totalCount} payments — older payments are not shown here.
                  </p>
                ) : null}
              </>
            )}
          </SectionCard>

          <MoneyCorrectionCard
            tenantId={tenantId}
            tenantName={tenantName}
            invoices={invoices.items}
            active={inSection("billing")}
            notify={notify}
            canCommission={canCommission}
            request={correctionRequest}
          />
        </div>
      ) : null}

      {/* Commission ------------------------------------------------------ */}
      {(canSubs || canCommission) && visited.has("commission") ? (
        <div role="tabpanel" id="td-sub-panel-commission" aria-labelledby="td-sub-tab-commission" hidden={section !== "commission"} className="space-y-4">
          <TenantCommissionCard
            key={`commission-${tenantId}`}
            tenantId={tenantId}
            tenantName={tenantName}
            branches={branches}
            canSubs={canSubs}
            canCommission={canCommission}
            active={inSection("commission")}
            notify={notify}
            onOpenBilling={canSubs ? () => selectSection("billing") : undefined}
          />
        </div>
      ) : null}

      {/* Features -------------------------------------------------------- */}
      {visited.has("features") ? (
        <div role="tabpanel" id="td-sub-panel-features" aria-labelledby="td-sub-tab-features" hidden={section !== "features"} className="space-y-4">
          <SectionCard title={t("section.features")} help={PLATFORM_HELP.features} className="mb-0">
            <p className="mb-3 text-sm text-muted">{t("note.featuresOverrideImmediate")}</p>
            {!subscription ? (
              <p className="text-sm text-muted">No subscription yet — features come with a plan.</p>
            ) : canSubs && (features.isLoading || subVersions.isLoading) ? (
              <Skeleton className="h-16 w-full" />
            ) : (
              <>
                {canSubs && (features.isError || !planEntitlements) ? (
                  <Alert tone="warning">
                    The feature list or plan values could not be loaded, so editing is paused
                    rather than risk wiping existing custom values.{" "}
                    <Button size="sm" variant="outline" onClick={() => { void features.refetch(); void subVersions.refetch(); }}>
                      Retry
                    </Button>
                  </Alert>
                ) : null}
                {featuresEnded ? (
                  <p className="mb-2 text-sm text-muted">
                    This subscription has ended, so its features cannot be changed. Assign a new
                    plan (or revive an expired subscription with a grace extension) first.
                  </p>
                ) : !canSubs ? (
                  <p className="mb-2 text-sm text-muted">
                    Read-only for your role — changing features needs the subscription admin permission.
                  </p>
                ) : null}
                {featureRows.length === 0 ? (
                  <p className="text-sm text-muted">No features on this plan yet.</p>
                ) : (
                  <ul className="divide-y divide-line/60">
                    {featureRows.map((row) => (
                      <li key={row.key} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2 text-sm">
                        <span className="min-w-0">
                          <span className="font-medium">{row.name}</span>
                          {row.mandatory ? <> <Badge tone="brand">Required in every plan</Badge></> : null}
                          {row.source === "Override" ? (
                            <span className="block text-xs text-muted">
                              Custom value for this business
                              {row.plan
                                ? ` · plan value: ${entitlementValueText(row.plan, row.unit)}`
                                : " · not included in the plan"}
                            </span>
                          ) : row.source === "Plan" ? (
                            <span className="block text-xs text-muted">From the plan</span>
                          ) : (
                            <span className="block text-xs text-muted">
                              Not included in this plan
                            </span>
                          )}
                        </span>
                        <span className="flex items-center gap-2">
                          <span className="font-semibold">
                            {row.effective
                              ? entitlementValueText(row.effective, row.unit)
                              : "Not included"}
                          </span>
                          <Badge tone={row.source === "Override" ? "warning" : "neutral"}>
                            {row.source === "Override"
                              ? "Override"
                              : row.source === "Plan"
                                ? "Plan"
                                : "Not included"}
                          </Badge>
                          {canEditFeatures && row.catalogue ? (
                            <Button size="sm" variant="outline" onClick={() => openEdit(row)}>
                              Edit<span className="sr-only"> {row.name}</span>
                            </Button>
                          ) : null}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
          </SectionCard>
        </div>
      ) : null}

      {/* Accept plan change dialog --------------------------------------- */}
      <Dialog
        open={acceptOpen}
        onClose={() => (acceptMut.isPending ? undefined : setAcceptOpen(false))}
        title={`Accept plan change — ${tenantName}`}
      >
        {subscription ? (
          <form onSubmit={(e) => { e.preventDefault(); acceptMut.mutate(acceptReason.trim()); }}>
            <div className="mb-4 space-y-1 text-base text-ink">
              <p>
                {subscription.planName} → {subscription.pendingPlanName ?? "new plan"}.
                Nothing is outstanding on the upgrade difference
                {subscription.pendingChangeAmountDue != null
                  ? ` (difference due ${money(subscription.pendingChangeAmountDue, subscription.currency)}`
                  : ""}
                {subscription.pendingChangeAmountPaid != null && subscription.pendingChangeAmountPaid > 0
                  ? `, already paid ${money(subscription.pendingChangeAmountPaid, subscription.currency)}`
                  : ""}
                {subscription.pendingChangeAmountDue != null ? ")" : ""} — accepting starts{" "}
                {subscription.pendingPlanName ?? "the new plan"} now. Acceptance cannot replace
                payment: if money is still owed, the server will refuse.
              </p>
              <p className="text-sm text-muted">
                Renewal date stays {formatDate(subscription.currentPeriodEndsAtUtc ?? undefined)}
                {subscription.pendingChangeNewPrice != null
                  ? `, and the bill then is ${money(subscription.pendingChangeNewPrice, subscription.currency)}`
                  : ""}
                . The current plan keeps working until you accept.
              </p>
            </div>
            {acceptError ? (
              <p role="alert" className="mb-3 rounded-control bg-danger/10 px-3 py-2 text-sm font-medium text-danger">{acceptError}</p>
            ) : null}
            <Field label="Note" htmlFor="td-accept-reason" optional helper="Recorded in the audit log.">
              <Textarea id="td-accept-reason" maxLength={500} value={acceptReason}
                onChange={(e) => setAcceptReason(e.target.value)} />
            </Field>
            <div className="flex flex-col-reverse gap-2 sm:flex-row">
              <Button type="button" variant="outline" className="flex-1" disabled={acceptMut.isPending}
                onClick={() => setAcceptOpen(false)}>Go back</Button>
              <Button type="submit" className="flex-1" disabled={acceptMut.isPending}>
                {acceptMut.isPending ? "Please wait…" : "Accept plan change"}
              </Button>
            </div>
          </form>
        ) : null}
      </Dialog>

      {/* Assign plan dialog ---------------------------------------------- */}
      <Dialog
        open={assignOpen}
        onClose={() => (assignMut.isPending ? undefined : setAssignOpen(false))}
        title={`Assign a plan — ${tenantName}`}
      >
        {assignStep === "form" ? (
          <form onSubmit={(e) => { e.preventDefault(); if (assignReady) { setAssignError(null); setAssignStep("review"); } }}>
            {subscription ? (
              <p className="mb-3 text-sm text-muted">
                The last subscription ({subscription.planName}) has {subStatus?.toLowerCase()},
                so a new plan can be assigned.
                {subStatus === "Expired" ? " A grace extension can also revive the expired subscription instead." : ""}
              </p>
            ) : null}
            {assignBlocker ? (
              <p role="status" className="mb-3 rounded-control bg-warning/10 px-3 py-2 text-sm font-medium text-ink">
                {assignBlocker}
              </p>
            ) : null}
            {plans.isLoading ? <Skeleton className="mb-3 h-10 w-full" /> : null}
            {plans.isError ? (
              <ErrorState message="Plans could not be loaded." onRetry={() => void plans.refetch()} />
            ) : (
              <Field label="Plan" htmlFor="td-plan" helper="Only published, already-live plans can be assigned — including hidden (private) plans, which tenants cannot choose themselves.">
                <Select id="td-plan" value={planId} onChange={(e) => setPlanId(e.target.value)}>
                  <option value="">Choose a plan…</option>
                  {publishedPlans.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </Select>
              </Field>
            )}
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
            {assignError ? (
              <p role="alert" className="mb-3 rounded-control bg-danger/10 px-3 py-2 text-sm font-medium text-danger">{assignError}</p>
            ) : null}
            <Button type="submit" className="w-full" disabled={!assignReady}>
              Check and assign
            </Button>
            {!planId ? (
              <p className="mt-2 text-sm text-muted">Choose a plan first.</p>
            ) : features.isLoading ? (
              <p className="mt-2 text-sm text-muted">Checking the plan's required features…</p>
            ) : null}
          </form>
        ) : (
          <div className="space-y-3 text-sm text-ink">
            <p className="font-semibold">Check this assignment before confirming:</p>
            <p>{assignReview}</p>
            {assignError ? (
              <p role="alert" className="rounded-control bg-danger/10 px-3 py-2 font-medium text-danger">{assignError}</p>
            ) : null}
            <div className="flex gap-2">
              <Button variant="outline" className="flex-1" disabled={assignMut.isPending} onClick={() => setAssignStep("form")}>
                Go back and change
              </Button>
              <Button className="flex-1" disabled={assignMut.isPending || !assignReady}
                onClick={() => { setAssignError(null); assignMut.mutate(); }}>
                {assignMut.isPending ? "Saving…" : "Assign plan"}
              </Button>
            </div>
          </div>
        )}
      </Dialog>

      {/* Manage subscription dialog -------------------------------------- */}
      <Dialog
        open={manageOpen}
        onClose={() => (subMut.isPending ? undefined : setManageOpen(false))}
        title={manageAction == null ? `Manage subscription — ${tenantName}` : {
          "extend-trial": "Extend the free trial",
          grace: "Extend the grace period",
          suspend: "Suspend this subscription?",
          reactivate: "Reactivate this subscription?",
        }[manageAction]}
      >
        {manageAction == null ? (
          <div className="space-y-2">
            <p className="text-sm text-muted">
              {subscription?.planName} · {subStatus}. Only actions that fit this status are shown.
            </p>
            {manageActions.map(({ action, label, hint }) => (
              <Button
                key={action}
                variant={action === "suspend" ? "destructive" : "outline"}
                className="w-full justify-start"
                onClick={() => { setManageAction(action); setActionError(null); }}
              >
                <span className="text-start">
                  <span className="block font-semibold">{label}</span>
                  <span className="block text-xs font-normal opacity-80">{hint}</span>
                </span>
              </Button>
            ))}
            {subStatus === "PastDue" ? (
              <Button variant="outline" className="w-full justify-start"
                onClick={() => { setManageOpen(false); selectSection("billing"); }}>
                <span className="text-start">
                  <span className="block font-semibold">Go to outstanding invoices</span>
                  <span className="block text-xs font-normal opacity-80">Record cash or correct a bill in Billing.</span>
                </span>
              </Button>
            ) : null}
          </div>
        ) : subscription ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              setActionError(null);
              subMut.mutate({ action: manageAction, days: daysNum, reason: actionReason });
            }}
            className="space-y-2"
          >
            {manageAction === "extend-trial" ? (
              <>
                <p className="text-sm text-ink">
                  {tenantName}'s {subscription.planName} trial gets more free days.
                  {subscription.trialEndsAtUtc && Number.isInteger(daysNum) && daysNum >= 1
                    ? ` Trial end moves from ${formatDate(subscription.trialEndsAtUtc)} to ${formatDate(new Date(new Date(subscription.trialEndsAtUtc).getTime() + daysNum * 24 * 60 * 60 * 1000).toISOString())}.`
                    : ""}
                </p>
                <Field label="Extra trial days" htmlFor="td-days" helper="1–365 days."
                  error={days.trim() && (!Number.isInteger(daysNum) || daysNum < 1 || daysNum > 365) ? "Write a whole number of days from 1 to 365." : undefined}>
                  <Input id="td-days" type="number" min="1" max="365" value={days} onChange={(e) => setDays(e.target.value)} required />
                </Field>
              </>
            ) : null}
            {manageAction === "grace" ? (
              <>
                <p className="text-sm text-ink">
                  {tenantName} ({subscription.planName}, {subStatus}) gets more time to pay.{" "}
                  {Number.isInteger(daysNum) && daysNum >= 1 ? graceReadBack : ""}
                </p>
                <Field label="Extra grace days" htmlFor="td-days" helper="1–90 days."
                  error={days.trim() && (!Number.isInteger(daysNum) || daysNum < 1 || daysNum > 90) ? "Write a whole number of days from 1 to 90." : undefined}>
                  <Input id="td-days" type="number" min="1" max="90" value={days} onChange={(e) => setDays(e.target.value)} required />
                </Field>
              </>
            ) : null}
            {manageAction === "suspend" ? (
              <p className="text-sm text-ink">
                {tenantName} keeps their data and shop, but loses paid plan access until the
                subscription is reactivated. This suspends only the paid plan — it does not
                suspend the whole business. To stop the business itself trading, use “Suspend
                business” on the Overview tab.
              </p>
            ) : null}
            {manageAction === "reactivate" ? (
              <p className="text-sm text-ink">
                {tenantName}'s {subscription.planName} subscription ({subStatus}) becomes active
                again at {money(subscription.agreedPrice, subscription.currency)}{" "}
                {billingCycleName(subscription.billingCycle).toLowerCase()}. Paid plan access
                returns straight away. This does not change the business status — if the business
                itself is suspended, activate it on the Overview tab too.
              </p>
            ) : null}
            <Field
              label="Reason"
              htmlFor="td-action-reason"
              optional={manageAction !== "grace"}
              helper={manageAction === "grace" ? "Required — recorded in the audit trail." : "Recorded in the audit trail."}
            >
              <Textarea id="td-action-reason" rows={2} maxLength={500} value={actionReason}
                onChange={(e) => setActionReason(e.target.value)} required={manageAction === "grace"} />
            </Field>
            {actionError ? (
              <p role="alert" className="rounded-control bg-danger/10 px-3 py-2 text-sm font-medium text-danger">{actionError}</p>
            ) : null}
            <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row">
              {manageActions.length > 0 && hasCurrentSubscription ? (
                <Button type="button" variant="outline" className="w-11 shrink-0 px-0" disabled={subMut.isPending}
                  aria-label="Back" title="Back"
                  onClick={() => setManageAction(null)}>
                  <ChevronLeft className="h-5 w-5" aria-hidden />
                </Button>
              ) : (
                <Button type="button" variant="outline" className="flex-1" disabled={subMut.isPending}
                  onClick={() => setManageOpen(false)}>
                  Cancel
                </Button>
              )}
              <Button
                type="submit"
                variant={manageAction === "suspend" ? "destructive" : "primary"}
                className="flex-1"
                disabled={
                  subMut.isPending
                  || (manageAction === "extend-trial" && (!Number.isInteger(daysNum) || daysNum < 1 || daysNum > 365))
                  || (manageAction === "grace" && (!Number.isInteger(daysNum) || daysNum < 1 || daysNum > 90 || !actionReason.trim()))
                }
              >
                {subMut.isPending ? "Saving…" : {
                  "extend-trial": "Extend trial",
                  grace: "Extend grace period",
                  suspend: "Suspend subscription",
                  reactivate: "Reactivate subscription",
                }[manageAction]}
              </Button>
            </div>
          </form>
        ) : null}
      </Dialog>

      {/* Invoice view / payments dialogs ---------------------------------- */}
      <Dialog open={!!viewInvoice} onClose={() => setViewInvoice(null)}
        title={viewInvoice ? `Invoice ${viewInvoice.number}` : "Invoice"}>
        {viewInvoice ? (
          <div className="space-y-3 text-sm text-ink">
            <dl className="space-y-1">
              {[
                ["Type", invoicePurposeLabel(viewInvoice.purpose) ?? "Purpose not shown"],
                ["Status", invoiceStatusName(viewInvoice.status)],
                ["Period", `${formatDate(viewInvoice.periodStartUtc)} – ${formatDate(viewInvoice.periodEndUtc)}`],
                ["Issued", formatDate(viewInvoice.issuedAtUtc)],
                ["Due", formatDate(viewInvoice.dueAtUtc)],
                ["Total", money(viewInvoice.total, viewInvoice.currency)],
                ["Paid", money(viewInvoice.paid, viewInvoice.currency)],
                ["Outstanding", money(viewInvoice.outstanding, viewInvoice.currency)],
              ].map(([k, v]) => (
                <div key={k} className="flex justify-between gap-3 border-b border-line/60 pb-1">
                  <dt className="text-muted">{k}</dt><dd className="font-medium">{v}</dd>
                </div>
              ))}
            </dl>
            {(viewInvoice.lines ?? []).length > 0 ? (
              <ul className="divide-y divide-line/60">
                {viewInvoice.lines.map((line, i) => (
                  <li key={i} className="flex flex-wrap justify-between gap-2 py-1.5">
                    <span>{line.description} <span className="text-muted">× {line.quantity}</span></span>
                    <span className="font-medium">{money(line.amount, viewInvoice.currency)}</span>
                  </li>
                ))}
              </ul>
            ) : null}
            {isPayableInvoice(viewInvoice) ? (
              <Button className="w-full" onClick={() => { const inv = viewInvoice; setViewInvoice(null); openCash(inv); }}>
                Record cash for this invoice
              </Button>
            ) : null}
          </div>
        ) : null}
      </Dialog>

      <Dialog open={!!paymentsInvoice} onClose={() => setPaymentsInvoice(null)}
        title={paymentsInvoice ? `Payments — invoice ${paymentsInvoice.number}` : "Payments"}>
        {paymentsInvoice ? (
          payments.isLoading ? (
            <Skeleton className="h-12 w-full" />
          ) : payments.isError ? (
            <ErrorState message="Payments could not be loaded." onRetry={() => void payments.refetch()} />
          ) : (
            (() => {
              const rows = (payments.data?.items ?? []).filter((p) => p.invoiceId === paymentsInvoice.id);
              const truncated = (payments.data?.totalCount ?? 0) > (payments.data?.items.length ?? 0);
              return (
                <>
                  {rows.length === 0 ? (
                    <p className="text-sm text-muted">
                      {truncated
                        ? "No payment for this invoice in the latest payments checked — an older payment may not be shown."
                        : "No payments recorded for this invoice yet."}
                    </p>
                  ) : (
                    <ul className="divide-y divide-line/60 text-sm">
                      {rows.map((p) => (
                        <li key={p.id} className="flex flex-wrap justify-between gap-x-4 gap-y-1 py-2">
                          <span>
                            <span className="font-medium">{money(p.amount, p.currency)}</span>{" "}
                            · {paymentMethodLabel(p.method)} · {paymentStatusLabel(p.status)}
                            <span className="block text-xs text-muted">
                              {submissionReference(p)} · transaction ID {p.reference}
                              {p.senderName ? ` · from ${p.senderName}${p.senderMobile ? ` (${p.senderMobile})` : ""}` : ""}
                              {p.verifiedAtUtc ? ` · checked${p.verifiedByName ? ` by ${p.verifiedByName}` : ""} ${formatDateTime(p.verifiedAtUtc)}` : ""}
                              {p.rejectionReason ? ` · reason: ${p.rejectionReason}` : ""}
                              {p.remarks ? ` · note: ${p.remarks}` : ""}
                            </span>
                          </span>
                          <span className="text-muted">{formatDateTime(p.paidAtUtc)}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                  {truncated ? (
                    <p className="mt-2 text-xs text-muted" role="note">
                      Only the latest {payments.data!.items.length} of{" "}
                      {payments.data!.totalCount} payments were checked — older payments for
                      this invoice may not be shown.
                    </p>
                  ) : null}
                </>
              );
            })()
          )
        ) : null}
      </Dialog>

      {/* Record cash dialog ------------------------------------------------ */}
      <Dialog open={cashOpen} onClose={() => (cashMut.isPending ? undefined : setCashOpen(false))} title="Record cash payment">
        {cashStep === "form" ? (
          <form onSubmit={(e) => { e.preventDefault(); if (cashReady) { setCashError(null); setCashStep("review"); } }}>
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
            <Field label="Amount received" htmlFor="td-cash-amount" error={cashAmountError}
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
            <Button type="submit" className="w-full" disabled={!cashReady}>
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
              {Number(cashAmount) > selectedInvoice.outstanding ? (
                <div className="flex justify-between gap-3"><dt className="text-muted">Extra held as credit</dt><dd className="font-medium">{money(Number(cashAmount) - selectedInvoice.outstanding, selectedInvoice.currency)}</dd></div>
              ) : null}
              <div className="flex justify-between gap-3"><dt className="text-muted">Payment date</dt><dd className="font-medium">Today ({formatDate(new Date().toISOString())})</dd></div>
              {cashNote.trim() ? (
                <div className="flex justify-between gap-3"><dt className="text-muted">Note</dt><dd className="font-medium">{cashNote.trim()}</dd></div>
              ) : null}
            </dl>
            <p className="text-muted">
              Recording this settles {money(Math.min(Number(cashAmount), selectedInvoice.outstanding), selectedInvoice.currency)} of
              invoice {selectedInvoice.number} in cash. Mistakes can be fixed later with
              “Correct a money mistake” in Billing.
            </p>
            {cashError ? (
              <p role="alert" className="rounded-control bg-danger/10 px-3 py-2 font-medium text-danger">{cashError}</p>
            ) : null}
            <div className="flex gap-2">
              <Button variant="outline" className="flex-1" disabled={cashMut.isPending}
                onClick={() => setCashStep("form")}>
                Go back and change
              </Button>
              <Button className="flex-1" disabled={cashMut.isPending || !cashReady}
                onClick={() => { setCashError(null); cashMut.mutate({ invoice: selectedInvoice, amount: Number(cashAmount), note: cashNote }); }}>
                {cashMut.isPending ? "Saving…" : "Record this cash payment"}
              </Button>
            </div>
          </div>
        ) : null}
      </Dialog>

      {/* Feature edit dialog ----------------------------------------------- */}
      <Dialog open={!!editRow} onClose={() => (overridesMut.isPending ? undefined : setEditRow(null))}
        title={editRow ? `Edit feature — ${editRow.name}` : "Edit feature"}>
        {editRow ? (
          <form onSubmit={(e) => { e.preventDefault(); saveEdit(); }} className="space-y-2">
            <dl className="space-y-1 text-sm">
              <div className="flex justify-between gap-3"><dt className="text-muted">Plan value</dt><dd className="font-medium">{editRow.plan ? entitlementValueText(editRow.plan, editRow.unit) : "Not included"}</dd></div>
              <div className="flex justify-between gap-3"><dt className="text-muted">Effective now</dt><dd className="font-medium">{editRow.effective ? entitlementValueText(editRow.effective, editRow.unit) : "Not included"} ({editRow.source === "Override" ? "custom override" : editRow.source === "Plan" ? "from the plan" : "not included in this plan"})</dd></div>
            </dl>
            <fieldset>
              <legend className="mb-1 text-sm font-semibold text-ink">Value for this business</legend>
              <div className="space-y-1">
                {(editRow.type === "Boolean"
                  ? [["on", "On"], ["off", "Off"], ["plan", `Use plan value (${editRow.plan ? entitlementValueText(editRow.plan, editRow.unit) : "not included"})`]]
                  : [
                      ["limit", "Set a limit"],
                      ...(editRow.unlimitedAllowed ? [["unlimited", "Unlimited"]] : []),
                      ["plan", `Use plan value (${editRow.plan ? entitlementValueText(editRow.plan, editRow.unit) : "not included"})`],
                    ]
                ).map(([value, label]) => (
                  <label key={value} className="flex min-h-touch cursor-pointer items-center gap-2 rounded-control border border-line px-3 py-2 text-sm text-ink lg:min-h-control">
                    <input
                      type="radio"
                      name={`feature-edit-${editRow.key}`}
                      value={value}
                      checked={editChoice === value}
                      onChange={() => setEditChoice(value as typeof editChoice)}
                      className="h-4 w-4 shrink-0"
                    />
                    <span>{label}</span>
                  </label>
                ))}
              </div>
            </fieldset>
            {editChoice === "limit" ? (
              <Field label={`Limit${editRow.unit ? ` (${editRow.unit})` : ""}`} htmlFor="td-feature-limit" error={editValueError}
                helper={editRow.mandatory ? "Required feature — enter 1 or more; 0 does not count as included." : undefined}>
                <Input id="td-feature-limit" type="number" min={editRow.mandatory ? "1" : "0"} step="any"
                  value={editValue} onChange={(e) => setEditValue(e.target.value)} required />
              </Field>
            ) : null}
            {editChoice === "plan" && editRow.source === "Override" ? (
              <p className="text-sm text-muted" role="note">
                Saving removes the custom value — {editRow.plan
                  ? "the plan value applies again"
                  : "the feature is then not included for this business"}. Other custom
                features for this business are not changed.
              </p>
            ) : null}
            {editMandatoryError ? (
              <p role="alert" className="rounded-control bg-danger/10 px-3 py-2 text-sm font-medium text-danger">
                {editMandatoryError}
              </p>
            ) : null}
            {editDowngrade ? (
              <div className="rounded-control bg-warning/10 px-3 py-2 text-sm text-ink" role="note">
                <p className="font-medium">This gives the business less than it has now.</p>
                <label className="mt-1 flex min-h-touch cursor-pointer items-center gap-2 lg:min-h-control">
                  <input type="checkbox" checked={editForce} onChange={(e) => setEditForce(e.target.checked)} className="h-4 w-4 shrink-0" />
                  <span>Force this downgrade even if current usage is above the new limit (reason required, audited)</span>
                </label>
              </div>
            ) : null}
            <Field label="Reason" htmlFor="td-feature-reason" optional={!editForce}
              helper={editForce ? "Required when forcing — kept in the audit log." : "Kept in the audit log."}>
              <Input id="td-feature-reason" value={editReason} onChange={(e) => setEditReason(e.target.value)} />
            </Field>
            {editError ? (
              <p role="alert" className="rounded-control bg-danger/10 px-3 py-2 text-sm font-medium text-danger">{editError}</p>
            ) : null}
            <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row">
              <Button type="button" variant="outline" className="flex-1" disabled={overridesMut.isPending}
                onClick={() => setEditRow(null)}>
                Cancel
              </Button>
              <Button type="submit" className="flex-1" disabled={overridesMut.isPending || !!editBlocker}>
                {overridesMut.isPending ? "Saving…" : "Save feature"}
              </Button>
            </div>
          </form>
        ) : null}
      </Dialog>
    </div>
  );
}
