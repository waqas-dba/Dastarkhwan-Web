import { Suspense, lazy, useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { PERM } from "@/lib/permissions";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { BellRing, Check, Copy } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Select, Textarea } from "@/components/ui/input";
import { Badge, Skeleton, SkeletonPage } from "@/components/ui/misc";
import { TabPanel, Tabs } from "@/components/ui/tabs";
import { Field, JourneyBar, PageHeader, ErrorState, EmptyState, SuccessNote, ConfirmDialog, problemMessage, SectionCard } from "@/components/shared";
import { formatDate } from "@/lib/format";
import { newIdempotencyKey } from "@/lib/idempotency";
import { usePermissions } from "@/lib/auth/useSession";
import { qk } from "@/lib/api/queryKeys";
import { circuitPollDelay, visibleRefetchInterval } from "@/lib/polling";
import { SUPPORT_CONTACT } from "@/lib/siteConfig";
import { ImageUpload } from "@/features/media/ImageUpload";
import { ProofLink } from "@/features/media/ProofLink";
import { subscriptionApi, SUBSCRIPTION_PAGE_SIZE, type PlanDto } from "./api";
import { EntitlementList, PlanCard } from "./PlanCard";
import { sortPlansStartHereFirst } from "./entitlements";

// BILL-10: the Commission tab is its own lazy chunk — it loads only
// when a subscription.view holder opens it (branch managers have no
// commission surface and never download it).
const CommissionTab = lazy(() => import("./CommissionTab"));
import { SubscriptionStatusPanel } from "./SubscriptionStatusPanel";
import {
  FORM_DRAFT_TTL,
  clearFormDraft,
  formDraftKey,
  loadFormDraft,
  pickStringFields,
  saveFormDraft,
} from "@/features/onboarding/formDraft";
import {
  alertBillPaid,
  anyPlanPurchasable,
  latestEpisodeCanRenew,
  auditOperationLabel,
  canChangePlan,
  canRequestRenewalBill,
  daysLeftText,
  displaySubscriptionStatus,
  deriveStatusPanel,
  effectivePaymentMethod,
  invoicePurposeLabel,
  invoiceStatusLabel,
  alertKindLabel,
  isCommissionPurpose,
  isGraceEndingAlert,
  isPayableInvoice,
  isPendingReview,
  isPlatformRecorded,
  isNoCurrentSubscription,
  isRejected,
  money,
  paidAtUtcFromInput,
  paidDateError,
  paymentReferenceError,
  paymentMethodLabel,
  paymentStatusLabel,
  pendingReviewInvoiceIds,
  planCommissionLine,
  planPriceForCycle,
  subscriptionStatusLabel,
  subscriptionStatusName,
  todayInputValue,
  trialCommissionLine,
  type StatusPanelCtaAction,
} from "./model";

/** Copy an account number / reference without retyping it (G12). Failure
 *  is said plainly — never a silent no-op. */
function CopyButton({ value, label }: { value: string; label: string }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  useEffect(() => {
    if (state === "idle") return;
    const t = setTimeout(() => setState("idle"), 3000);
    return () => clearTimeout(t);
  }, [state]);
  return (
    <span className="inline-flex items-center gap-2">
      <Button
        size="sm"
        variant="outline"
        className="min-h-touch lg:min-h-control"
        aria-label={`Copy ${label}`}
        onClick={() => {
          void (async () => {
            try {
              await navigator.clipboard.writeText(value);
              setState("copied");
            } catch {
              setState("failed");
            }
          })();
        }}
      >
        {state === "copied" ? <Check className="h-4 w-4" aria-hidden /> : <Copy className="h-4 w-4" aria-hidden />}
        {state === "copied" ? "Copied" : "Copy"}
      </Button>
      <span aria-live="polite" className="text-sm">
        {state === "failed"
          ? "Copy did not work — please press and hold the number to copy it."
          : state === "copied"
            ? "Copied."
            : ""}
      </span>
    </span>
  );
}

/** Per-section loading placeholder (G2): a section that is still loading
 *  must never read as "none yet". */
function SectionSkeleton({ label }: { label: string }) {
  return (
    <div role="status" aria-label={`Loading ${label}`} className="space-y-2 py-1">
      <Skeleton className="h-5 w-2/3" />
      <Skeleton className="h-5 w-1/2" />
      <Skeleton className="h-5 w-3/5" />
    </div>
  );
}

/** "Show more" over the fully-loaded list (G5): all rows are fetched so
 *  derivations see everything; only rendering is sliced, with the count
 *  said plainly so nothing looks silently cut off. */
function ShowMore({
  shown,
  total,
  onMore,
  what,
}: {
  shown: number;
  total: number;
  onMore: () => void;
  what: string;
}) {
  if (shown >= total) return null;
  return (
    <div className="mt-3 flex flex-wrap items-center gap-3">
      <Button variant="outline" onClick={onMore}>
        {`Show more ${what}`}
      </Button>
      <span className="text-sm text-muted">
        Showing {shown} of {total}
      </span>
    </div>
  );
}

type ConfirmState =
  | { kind: "choose"; plan: PlanDto }
  | { kind: "change"; plan: PlanDto }
  | { kind: "withdraw" }
  | { kind: "withdraw-payment"; paymentId: string; amount: string }
  | { kind: "undo-cancel" }
  | { kind: "cancel" }
  | null;

export default function SubscriptionPage() {
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const { isLoading: permissionsLoading, canTenant } = usePermissions();
  const canManage = canTenant(PERM.subscriptionManage);
  const canSubmit = canTenant(PERM.subscriptionPaymentsSubmit);
  const canView = canTenant(PERM.subscriptionView);

  // Payments first: while one is waiting for checking, the page quietly
  // re-checks every 30s so approval appears without a revisit (G13) —
  // and only then, never as standing polling.
  const payments = useQuery({
    queryKey: qk.subscriptionPayments,
    queryFn: subscriptionApi.payments,
    refetchInterval: (query) =>
      query.state.data?.some((pay) => isPendingReview(pay.status))
        ? circuitPollDelay(30_000)
        : false,
  });
  const paymentItems = payments.data ?? [];
  const paymentPending = paymentItems.some((p) => isPendingReview(p.status));
  const pollWhilePending = paymentPending ? visibleRefetchInterval(30_000) : false;

  const current = useQuery({
    queryKey: qk.subscriptionCurrent,
    queryFn: subscriptionApi.current,
    refetchInterval: pollWhilePending,
  });
  const noSubscription = current.isError && isNoCurrentSubscription(current.error);
  const sub = noSubscription ? null : (current.data ?? null);
  // J-09: the shop's own private agreement, read-only here. Only with
  // subscription.view (the endpoint's permission) and a current plan;
  // null = no agreement recorded, shown as nothing extra.
  const agreement = useQuery({
    queryKey: qk.subscriptionAgreement,
    queryFn: subscriptionApi.agreement,
    enabled: canView && !!sub,
  });
  const status = sub ? subscriptionStatusName(displaySubscriptionStatus(sub)) : "";

  const plans = useQuery({
    queryKey: qk.plans,
    queryFn: subscriptionApi.plans,
    // Only fetched where cards can actually be offered (G14).
    enabled: !current.isLoading && (noSubscription || (!!sub && canChangePlan(displaySubscriptionStatus(sub)) && !sub.cancelAtUtc)),
  });
  const invoices = useQuery({
    queryKey: qk.subscriptionInvoices,
    queryFn: subscriptionApi.invoices,
    refetchInterval: pollWhilePending,
  });
  const instructions = useQuery({
    queryKey: qk.subscriptionInstructions,
    queryFn: subscriptionApi.instructions,
  });
  const alerts = useQuery({
    queryKey: qk.subscriptionAlerts,
    queryFn: subscriptionApi.alerts,
    refetchInterval: pollWhilePending,
  });
  const history = useQuery({
    queryKey: qk.subscriptionHistory,
    queryFn: subscriptionApi.history,
  });
  const [historyOpen, setHistoryOpen] = useState(false);
  // P1 real tabs (was anchor chips): status + next action stay above
  // the tabs; each tab is one job. Panel CTAs switch tabs.
  const audit = useQuery({
    queryKey: qk.subscriptionAudit,
    queryFn: subscriptionApi.audit,
    // The activity list loads when History is opened, not on every visit.
    enabled: historyOpen,
  });
  /** Client-side "Show more" slice sizes; derivations use the full lists. */
  const [visible, setVisible] = useState({
    invoices: SUBSCRIPTION_PAGE_SIZE,
    payments: SUBSCRIPTION_PAGE_SIZE,
    alerts: SUBSCRIPTION_PAGE_SIZE,
    history: SUBSCRIPTION_PAGE_SIZE,
    audit: SUBSCRIPTION_PAGE_SIZE,
  });
  const showMore = (key: keyof typeof visible) =>
    setVisible((v) => ({ ...v, [key]: v[key] + SUBSCRIPTION_PAGE_SIZE }));

  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  /** One action at a time (G4): every action button disables while any
   *  action runs, so a double-tap can never send twice. */
  const [busy, setBusy] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<ConfirmState>(null);
  /** Optional plain-words reason for cancel / plan change (backend keeps
   *  max 500 chars). Reset every time a confirm dialog opens or closes,
   *  so a reason typed once is never sent with a later action. */
  const [reason, setReason] = useState("");
  const openConfirm = (next: NonNullable<ConfirmState>) => {
    setReason("");
    setConfirm(next);
  };
  const closeConfirm = () => {
    setReason("");
    setConfirm(null);
  };
  // D4g payment-report draft: bill, method and date only, kept on
  // this device for the same account. Reference, amount, remarks
  // and proof are sensitive and are NEVER kept — re-typed on return.
  const payDraftKeyRef = useRef(formDraftKey("payment-report"));
  const restoredPayRef = useRef<{ invoiceId: string; method: string; paidDate: string } | null | undefined>(undefined);
  if (restoredPayRef.current === undefined) {
    const loaded = loadFormDraft(payDraftKeyRef.current, FORM_DRAFT_TTL.paymentReport, (raw) =>
      pickStringFields(raw, ["invoiceId", "method", "paidDate"] as const),
    );
    restoredPayRef.current = loaded?.data.invoiceId ? loaded.data : null;
  }
  const restoredPay = restoredPayRef.current;
  const [restoredPayDraft, setRestoredPayDraft] = useState(!!restoredPay);
  const [payForm, setPayForm] = useState({
    invoiceId: restoredPay?.invoiceId ?? "",
    method: restoredPay?.method || "BankTransfer",
    reference: "",
    remarks: "",
    paidDate: restoredPay?.paidDate || todayInputValue(),
    // MVP-05: amount actually paid — prefilled with the bill total,
    // editable when part (or extra) was paid.
    amount: "",
  });
  useEffect(() => {
    if (!payForm.invoiceId) {
      clearFormDraft(payDraftKeyRef.current);
      return;
    }
    saveFormDraft(payDraftKeyRef.current, {
      invoiceId: payForm.invoiceId,
      method: payForm.method,
      paidDate: payForm.paidDate,
    });
  }, [payForm.invoiceId, payForm.method, payForm.paidDate]);
  // Restored bill: refill the amount from the bill itself (the typed
  // amount was never kept), once the bills have loaded.
  useEffect(() => {
    if (!restoredPayDraft || !payForm.invoiceId || payForm.amount) return;
    const inv = (invoices.data ?? []).find((i) => i.id === payForm.invoiceId);
    if (inv) setPayForm((f) => ({ ...f, amount: String(inv.outstanding) }));
  }, [restoredPayDraft, payForm.invoiceId, payForm.amount, invoices.data]);
  const [proofUrl, setProofUrl] = useState<string | null>(null);
  const [proofUploading, setProofUploading] = useState(false);
  const [startTrial, setStartTrial] = useState(false); // Trial is opt-in (D-146F): an untouched choice never starts one
  const [cycle, setCycle] = useState(0);
  const payKey = useRef<string>(newIdempotencyKey());

  const run = async (action: string, fn: () => Promise<string>): Promise<boolean> => {
    if (busy) return false;
    setBusy(action);
    setErr(null);
    setMsg(null);
    try {
      const ok = await fn();
      setMsg(ok);
      return true;
    } catch (e) {
      setErr(problemMessage(e));
      return false;
    } finally {
      // Prefix invalidation covers every section plus the shell gate's
      // ["subscription","current"] key, so the banner clears at once —
      // on failure too: a refused action (e.g. plan change already paid
      // for) often means the page is showing stale state.
      await queryClient.invalidateQueries({ queryKey: ["subscription"] }).catch(() => undefined);
      setBusy(null);
    }
  };

  // G8: never flash "ask the owner" / a missing pay form at a manager
  // while /access/me is still answering.
  if (current.isLoading || permissionsLoading) return <SkeletonPage />;

  const supportAvailable = Boolean(
    SUPPORT_CONTACT.phone || SUPPORT_CONTACT.whatsApp || SUPPORT_CONTACT.email,
  );
  const contactHref = SUPPORT_CONTACT.whatsApp
    ? `https://wa.me/${SUPPORT_CONTACT.whatsApp}`
    : SUPPORT_CONTACT.phone
      ? `tel:${SUPPORT_CONTACT.phone.replace(/\s/g, "")}`
      : SUPPORT_CONTACT.email
        ? `mailto:${SUPPORT_CONTACT.email}`
        : null;

  // Scenario L: the current plan failed to load (not a 404 "no plan").
  // The page still renders — honest load-error panel with Try again,
  // plus every section that does not depend on the current plan
  // (messages, how to pay, bills, payments, history), each with its own
  // error/retry. Choose-plan / your-plan / change-plan stay hidden:
  // showing them would falsely imply there is no plan.
  const currentLoadError = current.isError && !noSubscription;

  const invoiceItems = invoices.data ?? [];
  const alertItems = alerts.data ?? [];
  const historyItems = history.data ?? [];
  const auditItems = audit.data ?? [];
  const unreadAlerts = alertItems.filter((a) => !a.isRead);
  const readAlerts = alertItems.filter((a) => a.isRead);
  const unpaidInvoices = invoiceItems.filter(isPayableInvoice);
  const pendingInvoices = pendingReviewInvoiceIds(paymentItems);
  const selectedInvoice = unpaidInvoices.find((i) => i.id === payForm.invoiceId) ?? null;
  const allPlans = plans.data ?? [];
  const purchasablePlans = allPlans.filter((p) => p.publishedVersionId && planPriceForCycle(p, cycle) != null);
  const trialAlreadyUsed = Boolean(sub?.trialAlreadyUsed) || historyItems.some((h) => h.trialAlreadyUsed);
  const minPaidDate = todayInputValue(new Date(Date.now() - 364 * 86_400_000));

  // G3: the pay form exists only when the backend gave real account
  // details for a tenant-submittable method. No hardcoded fallback —
  // nobody is invited to pay blind.
  const activeInstructions = (instructions.data ?? []).filter((i) => i.active);
  const offeredMethods = [
    ...new Set(
      activeInstructions
        .filter((i) => ["BankTransfer", "JazzCash", "Easypaisa"].includes(i.method))
        .map((i) => i.method),
    ),
  ];
  const payMethod = effectivePaymentMethod(payForm.method, offeredMethods);
  const referenceError = payForm.reference ? paymentReferenceError(payForm.reference) : null;
  const dateError = paidDateError(payForm.paidDate);

  const panel = deriveStatusPanel({
    sub,
    loadError: currentLoadError,
    payments: paymentItems,
    hasPayableBill: unpaidInvoices.length > 0,
    payableAmount: unpaidInvoices[0]
      ? { amount: Number(unpaidInvoices[0].outstanding), currency: unpaidInvoices[0].currency }
      : null,
    endedEpisode: noSubscription && historyItems.length > 0,
    noPlansAvailable: plans.isSuccess ? !anyPlanPurchasable(allPlans) : null,
    canView,
    canManage,
    canSubmitPayment: canSubmit,
    supportAvailable,
  });
  // Avoid a wrong first heading while history/plans settle the no-plan rows.
  const panelSettling = noSubscription && (history.isLoading || plans.isPending);

  const scrollTo = (id: string) => {
    document.getElementById(id)?.scrollIntoView?.({ behavior: "smooth", block: "start" });
  };
  // One tab state, in the URL (deep-linkable, Back works): the five
  // one-job tabs. "overview" is the old name for the plan tab and is
  // still accepted so saved links keep working.
  type SubTab = "plan" | "pay" | "bills" | "commission" | "payments" | "history";
  const rawTab = searchParams.get("tab");
  const tab: SubTab =
    rawTab === "pay" || rawTab === "bills" || rawTab === "payments" || rawTab === "history"
      ? rawTab
      : rawTab === "commission" && canView
        ? "commission"
        : "plan";
  const setTab = (next: SubTab) => {
    const params = new URLSearchParams(searchParams);
    if (next === "plan") params.delete("tab");
    else params.set("tab", next);
    setSearchParams(params, { replace: true });
  };
  const onPanelCta = (action: StatusPanelCtaAction) => {
    if (action === "retry") void current.refetch();
    else if (action === "choose-plan" || action === "view-plans") {
      setTab("plan");
      setTimeout(() => scrollTo(noSubscription ? "choose-plan" : "change-plan"), 0);
    } else if (action === "how-to-pay" || action === "tell-again") {
      setTab("pay");
      setTimeout(() => scrollTo("how-to-pay"), 0);
    } else if (action === "see-payment") {
      setTab("payments");
      setTimeout(() => scrollTo("payments"), 0);
    } else if (action === "view-plan") {
      setTab("plan");
      setTimeout(() => scrollTo("your-plan"), 0);
    }
  };

  // Commission tab pay buttons reuse this page's Pay-a-bill flow:
  // preselect the exact bill (commission or plan) and switch tabs.
  // A named bill that is not in the loaded list (settled since, or
  // not loaded yet) clears any earlier selection instead of silently
  // keeping a stale bill the user did not just choose.
  const onPayBill = (invoiceId: string | null) => {
    const inv = invoiceId ? unpaidInvoices.find((i) => i.id === invoiceId) : null;
    if (inv) setPayForm((f) => ({ ...f, invoiceId: inv.id, amount: String(inv.outstanding) }));
    else if (invoiceId) setPayForm((f) => ({ ...f, invoiceId: "", amount: "" }));
    setTab("pay");
    setTimeout(() => scrollTo("how-to-pay"), 0);
  };

  const cycleToggle = (
    <div className="mb-3 flex flex-wrap gap-2" role="group" aria-label="Pay monthly or yearly">
      <Button variant={cycle === 0 ? "primary" : "outline"} aria-pressed={cycle === 0} disabled={busy !== null} onClick={() => setCycle(0)}>
        Pay monthly
      </Button>
      <Button variant={cycle === 1 ? "primary" : "outline"} aria-pressed={cycle === 1} disabled={busy !== null} onClick={() => setCycle(1)}>
        Pay yearly
      </Button>
    </div>
  );

  const planCards = (mode: "choose" | "change") => {
    if (plans.isPending) return <SectionSkeleton label="plans" />;
    if (plans.isError)
      return <ErrorState message={problemMessage(plans.error)} onRetry={() => void plans.refetch()} />;
    if (allPlans.length === 0)
      return (
        <p className="text-sm text-warning">
          No plan can be chosen right now — plans may still be getting ready. Please contact
          Dastarkhwan and we will set your shop up.
        </p>
      );
    return (
      <>
      {purchasablePlans.length === 0 && anyPlanPurchasable(allPlans) ? (
        <p className="mb-3 text-sm text-warning">
          No plan can be chosen paying {cycle === 1 ? "yearly" : "monthly"} right now — the plans
          below are only offered paying {cycle === 1 ? "monthly" : "yearly"}. Switch above to
          choose one.
        </p>
      ) : null}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {sortPlansStartHereFirst(allPlans).map((plan) => {
          const isCurrent = mode === "change" && !!sub && plan.id === sub.planId;
          const sameCycle = isCurrent && cycle === Number(sub?.billingCycle ?? 0);
          // Match the pending target by ID, never by name — two plans
          // can share a name. Version ID is only the fallback for older
          // backend payloads without pendingPlanId. A cycle-only change
          // (pendingPlanId === current plan) marks the current card.
          const isPendingTarget =
            mode === "change" &&
            !!sub?.pendingPlanChangeStatus &&
            (sub.pendingPlanId
              ? plan.id === sub.pendingPlanId
              : !!sub.pendingPlanVersionId && plan.publishedVersionId === sub.pendingPlanVersionId);
          // Rs 0 is only the plan price: with a commission rate the
          // card must not promise the plan "does not cost anything"
          // (the commission line above this note carries the rate);
          // with no rate set, "no plan price" is all that is true —
          // a standard/special rate may still govern this shop. An
          // Rs 0 plan never says payment is due first / opens after
          // payment, trial or not: nothing is due. A trial on a
          // rate-above-0 plan states commission still counts during
          // the trial and is billed later (D3); explicit 0 and null
          // rates get no such sentence.
          const freePlan = planPriceForCycle(plan, cycle) === 0;
          const trialLine =
            plan.trialDays && !trialAlreadyUsed
              ? trialCommissionLine(plan.commissionRatePercent)
              : null;
          const trialSuffix = trialLine ? ` ${trialLine}` : "";
          const noPriceNote =
            (plan.commissionRatePercent ?? 0) > 0
              ? "No plan price — you pay commission on completed orders instead, unless Dastarkhwan sets a special rate for your shop or a branch."
              : "No plan price.";
          const note =
            mode === "choose"
              ? plan.trialDays
                ? trialAlreadyUsed
                  ? freePlan
                    ? `Your shop already had its free trial. ${noPriceNote}`
                    : "Your shop already had its free trial, so payment is due first."
                  : startTrial
                    ? freePlan
                      ? `Free for ${plan.trialDays} days first — no payment now, and no plan price after that either.${trialSuffix}`
                      : `Free for ${plan.trialDays} days first — no payment now.${trialSuffix}`
                    : freePlan
                      ? `Tick below to start with the free trial — no plan price either way.${trialSuffix}`
                      : `Tick below to start with the free trial — otherwise payment is due first.${trialSuffix}`
                : freePlan
                  ? noPriceNote
                  : "No free trial — your shop opens after your first payment is confirmed."
              : null;
          return (
            <PlanCard
              key={plan.id}
              plan={plan}
              cycle={cycle}
              isCurrent={isCurrent}
              isPendingTarget={isPendingTarget}
              note={note}
              busy={busy !== null}
              ctaLabel={
                !canManage || isPendingTarget || sameCycle
                  ? null
                  : mode === "choose"
                    ? `Choose ${plan.name}`
                    : isCurrent
                      ? cycle === 1
                        ? "Change to yearly"
                        : "Change to monthly"
                      : `Change to ${plan.name}`
              }
              onChoose={(p) => openConfirm(mode === "choose" ? { kind: "choose", plan: p } : { kind: "change", plan: p })}
            />
          );
        })}
      </div>
      </>
    );
  };

  const alertsSection = (
    <SectionCard ariaLabel="Important messages" variant="warning" className="mb-6">
      <h2 className="mb-2 flex items-center gap-2 font-semibold text-warning">
        <BellRing className="h-5 w-5" aria-hidden /> Important messages
      </h2>
      {canView && unreadAlerts.length > 1 ? (
        <div className="mb-3">
          <Button
            variant="outline"
            disabled={busy !== null}
            onClick={() =>
              void run("read-all-alerts", async () => {
                await subscriptionApi.markAllAlertsRead();
                return "All messages marked as read.";
              })
            }
          >
            {busy === "read-all-alerts" ? "Please wait…" : "Mark all as read"}
          </Button>
        </div>
      ) : null}
      {alerts.isLoading ? (
        <SectionSkeleton label="important messages" />
      ) : alerts.isError ? (
        <ErrorState message={problemMessage(alerts.error)} onRetry={() => void alerts.refetch()} />
      ) : alertItems.length === 0 ? (
        <p className="text-sm text-muted">No messages right now.</p>
      ) : (
        <>
          <ul className="space-y-2">
            {unreadAlerts.map((a) => {
              const paid = alertBillPaid(a, invoiceItems);
              const left = paid ? null : daysLeftText(a.graceEndsAtUtc);
              return (
                <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                  <span className="min-w-0 break-words">
                    {!paid && isGraceEndingAlert(a.kind) ? <strong>Last chance to pay — </strong> : null}
                    {alertKindLabel(a.kind)} — {a.planName}{a.amountDue ? `: ${money(a.amountDue, a.currency)} ${paid ? "— this bill is now paid" : "due"}` : ""}
                    {a.invoiceNumber ? ` · Bill ${a.invoiceNumber}` : ""}
                    {!paid && a.graceEndsAtUtc ? ` · pay by ${formatDate(a.graceEndsAtUtc)}` : ""}
                    {left ? ` · ${left}` : ""}
                  </span>
                  {canView ? (
                    <Button
                      variant="outline"
                      disabled={busy !== null}
                      onClick={() =>
                        void run(`read-${a.id}`, async () => {
                          await subscriptionApi.markAlertRead(a.id);
                          return "Marked as read.";
                        })
                      }
                    >
                      {busy === `read-${a.id}` ? "Please wait…" : "Mark as read"}
                    </Button>
                  ) : null}
                </li>
              );
            })}
          </ul>
          {readAlerts.length > 0 ? (
            <details className="mt-3">
              <summary className="flex min-h-touch lg:min-h-control cursor-pointer items-center text-sm font-medium">
                Earlier messages ({readAlerts.length})
              </summary>
              <ul className="mt-1 space-y-1 text-sm text-muted">
                {readAlerts.slice(0, visible.alerts).map((a) => {
                  const paid = alertBillPaid(a, invoiceItems);
                  return (
                    <li key={a.id}>
                      {isGraceEndingAlert(a.kind) ? "Last chance to pay — " : ""}
                      {alertKindLabel(a.kind)} — {a.planName}
                      {a.amountDue ? `: ${money(a.amountDue, a.currency)} ${paid ? "paid" : "due"}` : ""}
                      {a.invoiceNumber ? ` · Bill ${a.invoiceNumber}` : ""}
                      {!paid && a.graceEndsAtUtc ? ` · pay by ${formatDate(a.graceEndsAtUtc)}` : ""}
                      {` · ${formatDate(a.createdAtUtc)}`}
                    </li>
                  );
                })}
              </ul>
            </details>
          ) : null}
          <ShowMore
            shown={unreadAlerts.length + Math.min(readAlerts.length, visible.alerts)}
            total={alertItems.length}
            onMore={() => showMore("alerts")}
            what="messages"
          />
        </>
      )}
    </SectionCard>
  );

  const choosePlanSection = (
    <SectionCard ariaLabel="Choose your plan" id="choose-plan" className="scroll-mt-20">
      <h2 className="mb-2 text-base font-semibold">Choose your plan</h2>
      <p className="mb-3 text-sm text-muted">
        Your shop does not have an active plan right now. Choose a plan below — a free trial or a
        plan with no plan price can begin at once; otherwise we will make a bill, and your plan
        starts when we confirm your payment.
      </p>
      {canManage ? (
        <div className="space-y-3">
          {cycleToggle}
          {planCards("choose")}
          {allPlans.some((p) => p.trialDays) && !trialAlreadyUsed ? (
            <label className="flex min-h-touch lg:min-h-control items-center gap-2 text-sm">
              <input
                type="checkbox"
                className="h-5 w-5 shrink-0"
                checked={startTrial}
                disabled={busy !== null}
                onChange={(e) => setStartTrial(e.target.checked)}
              />
              Start with a free trial where the plan offers one (once per shop)
            </label>
          ) : null}
          {latestEpisodeCanRenew(historyItems) ? (
            <div className="border-t border-line pt-3">
              <p className="mb-2 text-sm text-muted">
                Had a plan before that ended? You can get a renewal bill for it instead. The bill is
                priced at the plan&apos;s current price.
              </p>
              <Button
                variant="outline"
                disabled={busy !== null}
                onClick={() =>
                  void run("renew", async () => {
                    await subscriptionApi.renew();
                    return "Your renewal bill is ready in the “Pay a bill” tab — pay the exact amount on it and tell us, and we will confirm.";
                  })
                }
              >
                {busy === "renew" ? "Please wait…" : "Get my renewal bill"}
              </Button>
            </div>
          ) : null}
        </div>
      ) : (
        <div className="space-y-3">
          {cycleToggle}
          {planCards("choose")}
          <p className="text-sm text-muted">Ask the shop owner to choose a plan — your job does not include managing the plan.</p>
        </div>
      )}
    </SectionCard>
  );

  const planSection = sub ? (
    <SectionCard ariaLabel="Your plan" id="your-plan" className="scroll-mt-20">
      <h2 className="mb-2 break-words text-base font-semibold">Your plan: {sub.planName}</h2>
      <dl className="space-y-1 text-base">
        <div className="flex flex-wrap items-center justify-between gap-x-3">
          <dt>Status</dt>
          <dd>
            <Badge tone={status === "Active" || status === "Trialing" ? "success" : status === "PastDue" || status === "Pending" ? "warning" : "danger"}>
              {subscriptionStatusLabel(displaySubscriptionStatus(sub))}
            </Badge>
          </dd>
        </div>
        <div className="flex flex-wrap justify-between gap-x-3">
          <dt>Price</dt>
          <dd>{money(sub.agreedPrice, sub.currency)} {Number(sub.billingCycle) === 1 ? "per year" : "per month"}</dd>
        </div>
        {/* S-4: period-end means different things per status. Trial: it IS
            the trial end. PastDue: grace (inside the new period) is the real
            deadline. Only Active is honestly "Paid until". */}
        {status === "Trialing" ? (
          <div className="flex flex-wrap justify-between gap-x-3">
            <dt>Free trial ends</dt>
            <dd>{formatDate(sub.trialEndsAtUtc ?? sub.currentPeriodEndsAtUtc)}</dd>
          </div>
        ) : status === "PastDue" ? (
          <>
            {sub.graceEndsAtUtc ? (
              <div className="flex flex-wrap justify-between gap-x-3 font-semibold">
                <dt>Pay by</dt>
                <dd>{formatDate(sub.graceEndsAtUtc)}</dd>
              </div>
            ) : null}
            {sub.currentPeriodEndsAtUtc ? (
              <div className="flex flex-wrap justify-between gap-x-3">
                <dt>Current period ends</dt>
                <dd>{formatDate(sub.currentPeriodEndsAtUtc)}</dd>
              </div>
            ) : null}
          </>
        ) : (
          <>
            {sub.trialEndsAtUtc && status === "Pending" ? (
              <div className="flex flex-wrap justify-between gap-x-3"><dt>Free trial ends</dt><dd>{formatDate(sub.trialEndsAtUtc)}</dd></div>
            ) : null}
            {sub.currentPeriodEndsAtUtc ? (
              <div className="flex flex-wrap justify-between gap-x-3">
                <dt>{status === "Active" ? "Paid until" : "Current period ends"}</dt>
                <dd>{formatDate(sub.currentPeriodEndsAtUtc)}</dd>
              </div>
            ) : null}
          </>
        )}
        {sub.cancelAtUtc ? <div className="flex flex-wrap justify-between gap-x-3"><dt>Cancels on</dt><dd>{formatDate(sub.cancelAtUtc)}</dd></div> : null}
        {sub.cancelAtUtc && sub.cancellationReason ? (
          <div>
            <dt>Reason you gave</dt>
            <dd className="break-words text-muted">{sub.cancellationReason}</dd>
          </div>
        ) : null}
        {status === "Pending" && sub.trialAlreadyUsed ? (
          <p className="pt-1 text-sm text-warning">
            Your shop already had its free trial, so this plan has no trial — it starts when we
            confirm your payment.
          </p>
        ) : null}
        {sub.graceExtensionDays > 0 ? (
          <div className="flex flex-wrap justify-between gap-x-3"><dt>Extra time to pay granted</dt><dd>+{sub.graceExtensionDays} days</dd></div>
        ) : null}
      </dl>
      <h3 className="mb-1 mt-4 font-semibold">What your plan includes</h3>
      {status === "Pending" ? (
        <p className="mb-2 text-sm text-warning">These start when we confirm your payment — they are not active yet.</p>
      ) : status === "Suspended" ? (
        <p className="mb-2 text-sm text-warning">Your plan is paused, so these are paused too until our team restarts it.</p>
      ) : null}
      {(sub.entitlements ?? []).length === 0 ? (
        <p className="text-sm text-warning">Your plan details are not set up yet. Please contact Dastarkhwan support — some features may show as not included until this is done.</p>
      ) : (
        <EntitlementList entitlements={sub.entitlements ?? []} />
      )}
      {canView && agreement.isError ? (
        <div className="mt-4">
          <ErrorState
            message="Your agreed terms could not be loaded just now."
            onRetry={() => void agreement.refetch()}
          />
        </div>
      ) : canView && agreement.data ? (
        <div className="mt-4 rounded-control bg-brand-soft/60 px-3 py-2 text-sm">
          <h3 className="font-semibold">Your agreed terms</h3>
          <p className="mt-1 break-words">{agreement.data.terms}</p>
          <p className="mt-1">
            Agreed price:{" "}
            <strong>
              {money(agreement.data.agreedPrice, agreement.data.currency)}{" "}
              {Number(agreement.data.billingCycle) === 1 ? "per year" : "per month"}
            </strong>
            {" · "}
            {agreement.data.validUntilUtc
              ? `runs until ${formatDate(agreement.data.validUntilUtc)}`
              : "runs until it is ended"}
            {". "}
            {agreement.data.renewalBehaviour === 1 ||
            agreement.data.renewalBehaviour === "FollowCatalogue"
              ? "At renewal, your price follows the plan's normal price."
              : "This agreed price stays at renewal while the agreement runs."}
          </p>
        </div>
      ) : null}
      {sub.pendingPlanChangeStatus ? (
        <div className="mt-4 rounded-control bg-brand-soft/60 px-3 py-2 text-sm">
          <p className="break-words">
            You asked to change to <strong>{sub.pendingPlanName ?? "another plan"}</strong> ({Number(sub.pendingBillingCycle ?? 0) === 1 ? "yearly" : "monthly"})
            at renewal{(sub.pendingChangeAtUtc ?? sub.currentPeriodEndsAtUtc) ? ` on ${formatDate(sub.pendingChangeAtUtc ?? sub.currentPeriodEndsAtUtc)}` : ""}. It will start then — never in the middle of a paid period.
            {unpaidInvoices.length > 0
              ? " The bill for the new plan is ready in the “Pay a bill” tab — pay it and tell us, and the change goes ahead at renewal."
              : ""}
          </p>
          {unpaidInvoices.length > 0 && canSubmit ? (
            <Button variant="outline" className="mt-2 me-2" disabled={busy !== null} onClick={() => { setTab("pay"); setTimeout(() => scrollTo("how-to-pay"), 0); }}>
              See how to pay
            </Button>
          ) : null}
          {canManage ? (
            <Button
              variant="outline"
              className="mt-2"
              disabled={busy !== null}
              onClick={() => openConfirm({ kind: "withdraw" })}
            >
              Keep my current plan
            </Button>
          ) : null}
        </div>
      ) : null}
      {sub.cancelAtUtc ? (
        <div className="mt-4 text-sm">
          <p className="text-muted">
            This plan is set to end on {formatDate(sub.cancelAtUtc)}. Renewing or changing it is
            closed while the cancellation stands.
            {unpaidInvoices.length > 0 ? " A bill is still waiting to be paid — cancelling does not remove it." : ""}
            {canManage ? " Changed your mind? You can keep your plan." : " If you want to keep your shop running, please ask the shop owner."}
          </p>
          {canManage ? (
            <Button
              variant="outline"
              className="mt-2"
              disabled={busy !== null}
              onClick={() => openConfirm({ kind: "undo-cancel" })}
            >
              Keep my plan
            </Button>
          ) : null}
        </div>
      ) : null}
      {canManage && !sub.cancelAtUtc ? (
        <div className="mt-4 space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            {canRequestRenewalBill(displaySubscriptionStatus(sub)) ? (
              <Button
                variant="outline"
                disabled={busy !== null}
                onClick={() =>
                  void run("renew", async () => {
                    await subscriptionApi.renew();
                    return "Your renewal bill is ready in the “Pay a bill” tab — pay the exact amount on it and tell us, and we will confirm.";
                  })
                }
              >
                {busy === "renew" ? "Please wait…" : "Get my renewal bill"}
              </Button>
            ) : null}
            <Button variant="ghost" disabled={busy !== null} onClick={() => openConfirm({ kind: "cancel" })}>
              Cancel my plan
            </Button>
          </div>
          {canRequestRenewalBill(displaySubscriptionStatus(sub)) ? (
            <p className="text-sm text-muted">
              The renewal bill is priced at the plan&apos;s current price, which may differ from the
              price shown above. Nothing renews until the bill is paid and we confirm it.
            </p>
          ) : null}
        </div>
      ) : null}
    </SectionCard>
  ) : null;

  const changePlanSection =
    sub && canChangePlan(displaySubscriptionStatus(sub)) && !sub.cancelAtUtc ? (
      <SectionCard ariaLabel="Change your plan" id="change-plan" className="mt-4 scroll-mt-20">
        <h2 className="mb-2 text-base font-semibold">Change your plan</h2>
        <p className="mb-3 text-sm text-muted">
          A change starts when your current paid time ends
          {(sub.pendingChangeAtUtc ?? sub.currentPeriodEndsAtUtc ?? sub.trialEndsAtUtc)
            ? ` — from ${formatDate(sub.pendingChangeAtUtc ?? sub.currentPeriodEndsAtUtc ?? sub.trialEndsAtUtc)}`
            : " — at your next renewal"}
          , never in the middle.{" "}
          {sub.pendingPlanChangeStatus && unpaidInvoices.length > 0
            ? "The bill for your new plan is ready in the “Pay a bill” tab."
            : "There is no charge today."}{" "}
          You can also keep the same plan and only change monthly/yearly.
          {!canManage ? " Ask the shop owner to make a change — your job does not include managing the plan." : ""}
        </p>
        {cycleToggle}
        {plans.isSuccess && !anyPlanPurchasable(allPlans) ? (
          <p className="mb-3 text-sm text-warning">No other plan can be chosen right now. Please contact Dastarkhwan if you need to change.</p>
        ) : null}
        {planCards("change")}
      </SectionCard>
    ) : null;

  const howToPaySection = (
    <SectionCard ariaLabel="How to pay" id="how-to-pay" className="scroll-mt-20">
      <h2 className="mb-2 text-base font-semibold">How to pay your bill</h2>
      <JourneyBar
        label="Paying your bill steps"
        steps={["Pay the bill", "Tell us you paid", "We check and confirm"]}
        current={pendingInvoices.size > 0 ? 2 : selectedInvoice ? 1 : 0}
      />
      {instructions.isLoading ? (
        <SectionSkeleton label="payment details" />
      ) : instructions.isError ? (
        <div className="mb-3">
          <ErrorState
            message="We could not load the payment details, so please do not pay yet. Check your connection and try again."
            onRetry={() => void instructions.refetch()}
          />
        </div>
      ) : activeInstructions.length === 0 ? (
        <p className="mb-3 text-sm text-muted">
          Payment details are not available right now, so please do not pay yet.
 Please contact Dastarkhwan and we will tell you how to pay.
        </p>
      ) : (
        <ul className="mb-4 space-y-2">
          {activeInstructions.map((i) => (
            <li key={i.id} className="rounded-control bg-brand-soft/60 px-3 py-2 text-sm">
              <span className="font-semibold">{paymentMethodLabel(i.method)}</span>
              {i.accountTitle.trim() ? <> — <span className="break-words">{i.accountTitle}</span></> : null}
              {i.accountNumber.trim() ? (
                <span className="mt-1 flex flex-wrap items-center gap-2">
                  <bdi className="break-all font-medium">{i.accountNumber}</bdi>
                  <CopyButton value={i.accountNumber} label={`${paymentMethodLabel(i.method)} account number`} />
                </span>
              ) : null}
              {i.instructions ? <span className="mt-1 block break-words text-muted">{i.instructions}</span> : null}
            </li>
          ))}
        </ul>
      )}
      {/* S-2: Cash is recorded by our team, never tenant-submitted. */}
      <p className="mb-4 text-sm text-muted">
        Paying cash in person? Our team will record it for you — you don&apos;t need to tell us here.
      </p>
      {!canSubmit ? (
        <p className="text-sm text-muted">Ask the shop owner to pay bills — your job does not include paying.</p>
      ) : instructions.isLoading || instructions.isError || offeredMethods.length === 0 ? (
        /* G3: no account details, no pay form. The honest message above
           (or the error with retry) is the whole story until the backend
           provides real payment details. */
        instructions.isSuccess && offeredMethods.length === 0 && activeInstructions.length > 0 ? (
          <p className="text-sm text-muted">
            Only cash payment is set up right now — our team records cash payments for you in person.
          </p>
        ) : null
      ) : (
        <>
          <h3 className="mb-2 font-semibold">I have paid — tell us</h3>
          {restoredPayDraft ? (
            <div className="mb-3 rounded-control bg-brand-soft px-3 py-2 text-sm text-ink" role="note">
              <p className="font-medium">
                Welcome back — we kept the bill, way and date you picked on this device. Your
                transaction reference and amount are never kept, so please write them again and
                check the bill is still the right one.
              </p>
              {payForm.invoiceId && invoices.isSuccess && !selectedInvoice ? (
                <p className="mt-1 font-medium text-warning">
                  That bill is no longer open to pay — it may already be paid or being checked.
                  Please pick the right bill below.
                </p>
              ) : null}
              <Button
                size="sm"
                variant="outline"
                className="mt-2"
                onClick={() => {
                  setRestoredPayDraft(false);
                  setPayForm({ invoiceId: "", method: "BankTransfer", reference: "", remarks: "", paidDate: todayInputValue(), amount: "" });
                  clearFormDraft(payDraftKeyRef.current);
                }}
              >
                Discard kept choices
              </Button>
            </div>
          ) : null}
          <p className="mb-3 text-sm text-muted">
            {selectedInvoice && isCommissionPurpose(selectedInvoice.purpose)
              ? "After you send the money, tell us here. We will check and confirm — this commission bill still shows as unpaid until we confirm."
              : "After you send the money, tell us here. We will check and confirm — your plan is not active until we confirm."}
          </p>
          {invoices.isLoading ? <SectionSkeleton label="your bills" /> : null}
          <Field label="Which bill?" htmlFor="payInvoice" helper="Pick the bill this payment is for.">
            <Select id="payInvoice" value={payForm.invoiceId} disabled={busy !== null} onChange={(e) => { const inv = unpaidInvoices.find((i) => i.id === e.target.value); setPayForm((f) => ({ ...f, invoiceId: e.target.value, amount: inv ? String(inv.outstanding) : "" })); }}>
              <option value="">Choose a bill…</option>
              {unpaidInvoices.map((i) => {
                const waiting = pendingInvoices.has(i.id);
                return (
                  <option key={i.id} value={i.id} disabled={waiting}>
                    Bill {i.number}{invoicePurposeLabel(i.purpose) ? ` (${invoicePurposeLabel(i.purpose)})` : ""} — {money(i.outstanding, i.currency)} to pay{waiting ? " (waiting for checking)" : ""}
                  </option>
                );
              })}
            </Select>
          </Field>
          {unpaidInvoices.length > 0 && unpaidInvoices.every((i) => pendingInvoices.has(i.id)) ? (
            <p className="mb-3 text-sm text-muted">
              You have already told us about payment for every open bill. We are checking — please wait for our confirmation.
            </p>
          ) : null}
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="How did you pay?" htmlFor="payMethod" helper="The way you sent the money.">
              <Select id="payMethod" value={payMethod} disabled={busy !== null} onChange={(e) => setPayForm((f) => ({ ...f, method: e.target.value }))}>
                {offeredMethods.map((m) => (
                  <option key={m} value={m}>{paymentMethodLabel(m)}</option>
                ))}
              </Select>
            </Field>
            {/* MVP-05: prefilled with the bill total; if you paid part
                (or extra), write what you really paid. */}
            <Field label="Amount you paid" htmlFor="payAmount" helper={selectedInvoice ? `Bill to pay: ${money(selectedInvoice.outstanding, selectedInvoice.currency)}. Paid part or extra? Write the real amount.` : "Choose a bill first."}>
              <Input
                id="payAmount"
                inputMode="decimal"
                disabled={busy !== null || !selectedInvoice}
                value={payForm.amount}
                placeholder="Choose a bill first"
                onChange={(e) => setPayForm((f) => ({ ...f, amount: e.target.value }))}
              />
            </Field>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Transaction reference" htmlFor="payRef" helper="The number your bank or app gave you." error={referenceError ?? undefined}>
              <Input id="payRef" maxLength={120} placeholder="e.g. TID 123456789" disabled={busy !== null} value={payForm.reference} onChange={(e) => setPayForm((f) => ({ ...f, reference: e.target.value }))} />
            </Field>
            <Field label="When did you pay?" htmlFor="payDate" helper="The day you sent the money." error={dateError ?? undefined}>
              <Input
                id="payDate"
                type="date"
                max={todayInputValue()}
                min={minPaidDate}
                disabled={busy !== null}
                value={payForm.paidDate}
                onChange={(e) => setPayForm((f) => ({ ...f, paidDate: e.target.value }))}
              />
            </Field>
          </div>
          <Field label="Anything else?" htmlFor="payRemarks" optional helper="Anything that helps us find your payment.">
            <Input id="payRemarks" maxLength={1000} placeholder="e.g. Paid from my JazzCash" disabled={busy !== null} value={payForm.remarks} onChange={(e) => setPayForm((f) => ({ ...f, remarks: e.target.value }))} />
          </Field>
          <div className="mb-4">
            <p className="mb-1 text-sm font-medium text-ink">
              Picture or PDF of your payment receipt <span className="font-normal text-muted">(optional — it helps us confirm faster)</span>
            </p>
            <ImageUpload id="payProof" purpose="payment-proof" value={proofUrl} onChange={setProofUrl} disabled={busy !== null} onUploadingChange={setProofUploading} />
          </div>
          <Button
            className="w-full"
            disabled={busy !== null || proofUploading || !selectedInvoice || pendingInvoices.has(selectedInvoice.id) || !!paymentReferenceError(payForm.reference) || !!dateError || !(Number(payForm.amount) > 0)}
            onClick={() => {
              if (!selectedInvoice) return;
              const invoice = selectedInvoice;
              void run("pay", async () => {
                await subscriptionApi.submitPayment({
                  invoiceId: invoice.id,
                  method: payMethod,
                  reference: payForm.reference.trim(),
                  paidAtUtc: paidAtUtcFromInput(payForm.paidDate),
                  amount: Number(payForm.amount),
                  remarks: payForm.remarks || null,
                  idempotencyKey: payKey.current,
                  proofUrl,
                });
                // S-6: reset everything so a second click cannot re-submit
                // into the one-pending-payment refusal.
                setPayForm({ invoiceId: "", method: "BankTransfer", reference: "", remarks: "", paidDate: todayInputValue(), amount: "" });
                setRestoredPayDraft(false);
                clearFormDraft(payDraftKeyRef.current);
                setProofUrl(null);
                payKey.current = newIdempotencyKey();
                return "Sent for checking. We will confirm your payment soon — it is not confirmed yet.";
              });
            }}
          >
            {busy === "pay" ? "Please wait…" : proofUploading ? "Please wait — receipt uploading…" : "Tell us I paid"}
          </Button>
        </>
      )}
    </SectionCard>
  );

  const confirmConfig = (() => {
    if (!confirm) return null;
    if (confirm.kind === "choose") {
      const plan = confirm.plan;
      const price = planPriceForCycle(plan, cycle);
      const cycleWord = cycle === 1 ? "year" : "month";
      const trial = Boolean(plan.trialDays) && startTrial && !trialAlreadyUsed;
      const free = price === 0;
      // Commitment point: when the plan sets a commission rate
      // (incl. explicit 0) the line is disclosed here and in the
      // result, paid plan or Rs 0 alike; when it sets none, no line
      // is shown (D8) and no absolute promise is made, since a
      // standard/special rate may still govern this shop. A chosen
      // trial on a rate-above-0 plan also states commission counts
      // during the trial and is billed later (D3).
      const commissionLine = planCommissionLine(plan.commissionRatePercent);
      const commissionSuffix = commissionLine ? ` ${commissionLine}` : "";
      const trialLine = trial ? trialCommissionLine(plan.commissionRatePercent) : null;
      const trialSuffix = trialLine ? ` ${trialLine}` : "";
      const methodsPhrase = offeredMethods.length
        ? `you pay by ${offeredMethods.map(paymentMethodLabel).join(", ")} and tell us here`
        : "you pay using the payment details on this page and tell us here";
      return {
        title: `Start ${plan.name}?`,
        body: free
          ? trial
            ? `${plan.name}: free trial for ${plan.trialDays} days, and no plan price after that either.${commissionSuffix}${trialSuffix}`
            : `${plan.name} has no plan price.${commissionSuffix}`
          : trial
            ? `Free for ${plan.trialDays} days. Then ${money(price, plan.currency)} every ${cycleWord} — ${methodsPhrase}.${commissionSuffix}${trialSuffix}`
            : plan.trialDays && trialAlreadyUsed
              ? `No trial this time (already used). Bill: ${money(price, plan.currency)} every ${cycleWord}. ${plan.name} starts when we confirm your payment.${commissionSuffix}`
              : plan.trialDays && !startTrial
                ? `No trial. Bill: ${money(price, plan.currency)} every ${cycleWord}. ${plan.name} starts when we confirm your payment.${commissionSuffix}`
                : `Bill: ${money(price, plan.currency)} every ${cycleWord}. ${plan.name} starts when we confirm your payment.${commissionSuffix}`,
        confirmLabel: "Start this plan",
        reasonLabel: null as string | null,
        destructive: false,
        action: "choose",
        run: async (): Promise<string> => {
          const created = await subscriptionApi.choosePlan(String(plan.publishedVersionId), cycle, startTrial);
          const createdStatus = subscriptionStatusName(created.status);
          return createdStatus === "Trialing"
            ? `Your free trial of ${created.planName} has started${created.trialEndsAtUtc ? ` — it ends on ${formatDate(created.trialEndsAtUtc)}` : ""}.${commissionSuffix}${trialSuffix}`
            : createdStatus === "Active"
              ? `Your ${created.planName} plan is active.${commissionSuffix}`
              : price === 0
                ? `Plan chosen — ${created.planName} has no plan price.${commissionSuffix}`
                : created.trialAlreadyUsed
                  ? `Plan chosen. Your shop already had its free trial, so there is no trial this time — open the “Pay a bill” tab to pay and tell us, and your ${created.planName} plan starts when we confirm your payment.${commissionSuffix}`
                  : `Plan chosen. Open the “Pay a bill” tab to pay and tell us — your ${created.planName} plan starts when we confirm your payment.${commissionSuffix}`;
        },
      };
    }
    if (confirm.kind === "change") {
      const plan = confirm.plan;
      const price = planPriceForCycle(plan, cycle);
      const cycleWord = cycle === 1 ? "year" : "month";
      const from = sub?.pendingChangeAtUtc ?? sub?.currentPeriodEndsAtUtc ?? sub?.trialEndsAtUtc;
      // Same rule as choose: "(free)" would hide a commission rate,
      // and a paid plan's rate is disclosed too — the plan's line
      // shows whenever it sets one (incl. explicit 0).
      const commissionLine = planCommissionLine(plan.commissionRatePercent);
      const commissionSuffix = commissionLine ? ` ${commissionLine}` : "";
      return {
        title: `Change to ${plan.name}?`,
        body:
          price === 0
            ? `From ${from ? formatDate(from) : "your next renewal"}, your plan is ${plan.name} (no plan price).${commissionSuffix} No charge today.`
            : `From ${from ? formatDate(from) : "your next renewal"}, your plan is ${plan.name} (${money(price, plan.currency)} every ${cycleWord}). No charge today.${commissionSuffix}`,
        confirmLabel: "Save plan change",
        reasonLabel: "Why are you changing?" as string | null,
        destructive: false,
        action: "change",
        run: async (): Promise<string> => {
          const saved = await subscriptionApi.planChange(String(plan.publishedVersionId), cycle, reason.trim() || null);
          // J-08: losses the change does not block (deals, advanced
          // reports, phone alerts) are named by the server on this
          // response — repeat them plainly now, at scheduling time.
          const warnings = saved?.planChangeWarnings ?? [];
          return (
            `Plan change saved. ${plan.name} will start ${from ? `on ${formatDate(from)}` : "at your next renewal"} — no charge today.${commissionSuffix}` +
            (warnings.length > 0 ? ` Please note: ${warnings.join(" ")}` : "")
          );
        },
      };
    }
    if (confirm.kind === "withdraw") {
      return {
        title: "Keep your current plan?",
        body: `The change to ${sub?.pendingPlanName ?? "the other plan"} will be withdrawn. Your plan stays as it is.`,
        confirmLabel: "Yes, keep my current plan",
        reasonLabel: null as string | null,
        destructive: false,
        action: "withdraw",
        run: async (): Promise<string> => {
          await subscriptionApi.withdrawPlanChange();
          return `Done — the plan change is withdrawn. ${sub?.planName ?? "Your current plan"} stays your plan.`;
        },
      };
    }
    if (confirm.kind === "withdraw-payment") {
      const paymentId = confirm.paymentId;
      return {
        title: "Withdraw this payment?",
        body: `The payment of ${confirm.amount} will be withdrawn and not checked. The bill stays unpaid.`,
        confirmLabel: "Yes, withdraw it",
        reasonLabel: null as string | null,
        destructive: false,
        action: "withdraw-payment",
        run: async (): Promise<string> => {
          await subscriptionApi.withdrawPayment(paymentId);
          return "Done — that payment is withdrawn. The bill is still unpaid.";
        },
      };
    }
    if (confirm.kind === "undo-cancel") {
      return {
        title: "Keep your plan?",
        body: `Your plan will no longer cancel${sub?.cancelAtUtc ? ` on ${formatDate(sub.cancelAtUtc)}` : ""}. ${sub?.planName ?? "Your plan"} stays on as normal.`,
        confirmLabel: "Yes, keep my plan",
        reasonLabel: null as string | null,
        destructive: false,
        action: "undo-cancel",
        run: async (): Promise<string> => {
          await subscriptionApi.undoCancellation();
          return "Done — your plan will not cancel. It stays on as normal.";
        },
      };
    }
    return {
      title: "Cancel your plan?",
      body:
        status === "Pending"
          ? "This unpaid plan and its bill will close now. Nothing is due."
          : status === "Trialing"
            ? `Your free trial will end on ${formatDate(sub?.trialEndsAtUtc ?? sub?.currentPeriodEndsAtUtc)} and will not turn into a paid plan. Your shop will stop taking orders after that.`
            : status === "PastDue"
              ? `Your plan will end on ${formatDate(sub?.currentPeriodEndsAtUtc)}. The bill that is already due still has to be paid. Your shop will stop taking orders after that date.`
              : status === "Suspended"
                ? `Your plan is paused. Cancelling sets it to end on ${formatDate(sub?.currentPeriodEndsAtUtc)} instead of restarting.`
                : `Your plan will end when your current paid time ends${sub?.currentPeriodEndsAtUtc ? ` on ${formatDate(sub.currentPeriodEndsAtUtc)}` : ""}. Your shop will stop taking orders after that.`,
      confirmLabel: "Yes, cancel my plan",
      reasonLabel: "Why are you cancelling?" as string | null,
      destructive: true,
      action: "cancel",
      run: async (): Promise<string> => {
        await subscriptionApi.cancel(reason.trim() || null);
        return status === "Pending"
          ? "Cancelled. The plan and its bill are closed — nothing is due."
          : "Cancellation saved — the end date is shown on your plan above.";
      },
    };
  })();

  const effectiveTab = currentLoadError && tab === "plan" ? "pay" : tab;

  return (
    <div>
      <PageHeader title="Plan & bills" subtitle="Your Dastarkhwan plan, what it includes, and your bills." scope="Whole business" />
      {msg ? <div className="mb-4"><SuccessNote>{msg}</SuccessNote></div> : null}
      {err ? <div className="mb-4"><ErrorState message={err} /></div> : null}
      {panelSettling ? (
        <SectionCard ariaLabel="Loading your plan status" role="status" className="mb-4">
          <Skeleton className="h-6 w-1/2" />
          <Skeleton className="mt-2 h-5 w-3/4" />
        </SectionCard>
      ) : (
        <SubscriptionStatusPanel panel={panel} contactHref={contactHref} onCta={onPanelCta} />
      )}
      {alerts.isError || unreadAlerts.length > 0 ? alertsSection : null}

      <Tabs
        idPrefix="plan-bills"
        label="Plan and bills sections"
        variant="filled"
        className="mb-4"
        items={[
          // Tabs match rendered sections only: while the current plan
          // failed to load, neither My plan nor Choose a plan is shown.
          ...(sub
            ? [{ value: "plan" as const, label: "My plan" }]
            : currentLoadError
              ? []
              : [{ value: "plan" as const, label: "Choose a plan" }]),
          {
            value: "pay" as const,
            label: (
              <>
                Pay a bill
                {unpaidInvoices.length > 0 ? (
                  <Badge tone="warning" className="ms-1.5">{unpaidInvoices.length}</Badge>
                ) : null}
              </>
            ),
            ariaLabel: unpaidInvoices.length > 0 ? `Pay a bill (${unpaidInvoices.length} open)` : "Pay a bill",
          },
          { value: "bills" as const, label: "Bills" },
          // Permission-true: no subscription.view (branch manager) =
          // no Commission tab at all, not a disabled one.
          ...(canView ? [{ value: "commission" as const, label: "Commission" }] : []),
          { value: "payments" as const, label: "Payments" },
          { value: "history" as const, label: "History" },
        ]}
        value={effectiveTab}
        onChange={setTab}
      />
      <TabPanel idPrefix="plan-bills" value={effectiveTab}>
      {effectiveTab === "plan" ? (
        sub ? (
          <>
            {planSection}
            {changePlanSection}
          </>
        ) : (
          choosePlanSection
        )
      ) : null}
      {effectiveTab === "pay" ? howToPaySection : null}
      {effectiveTab === "commission" && canView ? (
        <Suspense
          fallback={
            <SectionCard ariaLabel="Commission">
              <h2 className="mb-2 text-base font-semibold">Commission</h2>
              <SectionSkeleton label="commission" />
            </SectionCard>
          }
        >
          <CommissionTab
            canPay={canSubmit}
            isAnnual={Number(sub?.billingCycle ?? 0) === 1}
            payments={paymentItems}
            invoices={invoiceItems}
            settlementState={
              payments.isLoading || invoices.isLoading
                ? "loading"
                : payments.isError || invoices.isError
                  ? "error"
                  : "ready"
            }
            onRetrySettlement={() => {
              void payments.refetch();
              void invoices.refetch();
            }}
            onPayBill={onPayBill}
          />
        </Suspense>
      ) : null}

      {effectiveTab === "bills" ? (
      <SectionCard ariaLabel="Bills" id="bills">
        <h2 className="mb-3 text-base font-semibold">Bills</h2>
        {invoices.isLoading ? (
          <SectionSkeleton label="bills" />
        ) : invoices.isError ? (
          <ErrorState message={problemMessage(invoices.error)} onRetry={() => void invoices.refetch()} />
        ) : invoiceItems.length === 0 ? (
          <EmptyState kind="waiting" title="No bills yet" body="When a bill is made for your shop, it will show here with what to pay and by when." />
        ) : (
          <>
            <ul className="divide-y divide-line">
              {invoiceItems.slice(0, visible.invoices).map((i) => (
                <li key={i.id} className="py-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="min-w-0 break-words">
                      Bill <bdi className="font-semibold">{i.number}</bdi>{" "}
                      {invoicePurposeLabel(i.purpose) ? (
                        <Badge tone={i.purpose === "Commission" ? "info" : "neutral"}>{invoicePurposeLabel(i.purpose)}</Badge>
                      ) : null}{" "}
                      <span className="text-sm text-muted">{formatDate(i.periodStartUtc)} – {formatDate(i.periodEndUtc)} · bill due {formatDate(i.dueAtUtc)}</span>
                    </span>
                    <span className="flex flex-wrap items-center gap-2">
                      <bdi className="font-semibold">{money(i.total, i.currency)}</bdi>
                      {isPayableInvoice(i) ? <span className="text-sm text-warning">{money(i.outstanding, i.currency)} still to pay</span> : null}
                      <Badge tone={invoiceStatusLabel(i.status) === "Paid" ? "success" : invoiceStatusLabel(i.status) === "Overdue" ? "danger" : "neutral"}>
                        {invoiceStatusLabel(i.status)}
                      </Badge>
                    </span>
                  </div>
                  {(i.lines ?? []).length > 0 ? (
                    <ul className="mt-1 space-y-0.5 text-sm text-muted">
                      {i.lines.map((l, idx) => (
                        <li key={idx} className="flex flex-wrap justify-between gap-2">
                          <span className="min-w-0 break-words">{l.description}{l.quantity !== 1 ? ` × ${l.quantity}` : ""}</span>
                          <bdi>{money(l.amount, i.currency)}</bdi>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </li>
              ))}
            </ul>
            <ShowMore
              shown={Math.min(invoiceItems.length, visible.invoices)}
              total={invoiceItems.length}
              onMore={() => showMore("invoices")}
              what="bills"
            />
          </>
        )}
      </SectionCard>

      ) : null}
      {effectiveTab === "payments" ? (
      <SectionCard ariaLabel="Payments you told us about" id="payments">
        <h2 className="mb-3 text-base font-semibold">Payments</h2>
        {payments.isLoading ? (
          <SectionSkeleton label="payments" />
        ) : payments.isError ? (
          <ErrorState message={problemMessage(payments.error)} onRetry={() => void payments.refetch()} />
        ) : paymentItems.length === 0 ? (
          <p className="text-sm text-muted">None yet.</p>
        ) : (
          <>
            <ul className="divide-y divide-line">
              {paymentItems.slice(0, visible.payments).map((p) => (
                <li key={p.id} className="py-2 text-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="min-w-0 break-words">
                      {money(p.amount, p.currency)} · {paymentMethodLabel(p.method)} · {formatDate(p.submittedAtUtc)}
                      <span className="mt-1 flex flex-wrap items-center gap-2">
                        <span>Ref <bdi className="break-all">{p.reference}</bdi></span>
                        <CopyButton value={p.reference} label="payment reference" />
                      </span>
                      {isPlatformRecorded(p.source) ? (
                        <span className="block text-muted">Cash recorded by our team</span>
                      ) : null}
                      {p.proofUrl ? (
                        <ProofLink proofUrl={p.proofUrl} auth="tenant" label="See receipt (picture or PDF)" />
                      ) : null}
                    </span>
                    {invoicePurposeLabel(p.purpose) ? (
                      <Badge tone={p.purpose === "Commission" ? "info" : "neutral"}>{invoicePurposeLabel(p.purpose)} payment</Badge>
                    ) : null}
                    <Badge tone={paymentStatusLabel(p.status) === "Confirmed" ? "success" : isRejected(p.status) ? "danger" : "warning"}>
                      {paymentStatusLabel(p.status)}
                    </Badge>
                  </div>
                  {isPendingReview(p.status) && canSubmit ? (
                    <span className="mt-1 block">
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busy !== null}
                        onClick={() =>
                          openConfirm({
                            kind: "withdraw-payment",
                            paymentId: p.id,
                            amount: money(p.amount, p.currency),
                          })
                        }
                      >
                        Withdraw this payment
                      </Button>
                    </span>
                  ) : null}
                  {isRejected(p.status) && p.rejectionReason ? (
                    <p className="mt-1 text-danger">Why it was not accepted: {p.rejectionReason}. Please check and tell us again.</p>
                  ) : null}
                </li>
              ))}
            </ul>
            <ShowMore
              shown={Math.min(paymentItems.length, visible.payments)}
              total={paymentItems.length}
              onMore={() => showMore("payments")}
              what="payments"
            />
          </>
        )}
      </SectionCard>

      ) : null}
      {/* G11: History tab — past plan episodes and what happened, in
          plain words. No "audit" jargon; a backend reason is labelled
          as a note from our team. */}
      {effectiveTab === "history" ? (
      <SectionCard ariaLabel="History" id="history">
        <details
          onToggle={(e) => setHistoryOpen((e.target as HTMLDetailsElement).open)}
        >
          <summary className="flex min-h-touch lg:min-h-control cursor-pointer items-center text-base font-semibold">
            History
          </summary>
          <p className="mb-3 text-sm text-muted">Your past plans, and everything recorded about your plan — payments checked, changes made, and when.</p>
          <h3 className="mb-2 font-semibold">Past plans</h3>
          {history.isLoading ? (
            <SectionSkeleton label="past plans" />
          ) : history.isError ? (
            <ErrorState message={problemMessage(history.error)} onRetry={() => void history.refetch()} />
          ) : historyItems.filter((h) => h.id !== sub?.id).length === 0 ? (
            <p className="text-sm text-muted">
              {sub ? "No past plans yet — your current plan is above." : "Nothing yet."}
            </p>
          ) : (
            <>
              <ul className="space-y-1 text-sm text-muted">
                {historyItems.filter((h) => h.id !== sub?.id).slice(0, visible.history).map((h) => (
                  <li key={h.id} className="break-words">
                    <span className="font-medium text-ink">{h.planName}</span> — {subscriptionStatusLabel(h.status)} ·{" "}
                    {formatDate(h.startsAtUtc)}
                    {h.currentPeriodEndsAtUtc ? ` – ${formatDate(h.currentPeriodEndsAtUtc)}` : ""} ·{" "}
                    {money(h.agreedPrice, h.currency)} {Number(h.billingCycle) === 1 ? "per year" : "per month"}
                  </li>
                ))}
              </ul>
              <ShowMore
                shown={Math.min(historyItems.filter((h) => h.id !== sub?.id).length, visible.history)}
                total={historyItems.filter((h) => h.id !== sub?.id).length}
                onMore={() => showMore("history")}
                what="past plans"
              />
            </>
          )}
          <h3 className="mb-2 mt-5 font-semibold">What happened</h3>
          {audit.isPending || audit.isLoading ? (
            <SectionSkeleton label="what happened" />
          ) : audit.isError ? (
            <ErrorState message={problemMessage(audit.error)} onRetry={() => void audit.refetch()} />
          ) : auditItems.length === 0 ? (
            <p className="text-sm text-muted">Nothing recorded yet.</p>
          ) : (
            <>
              <ul className="divide-y divide-line">
                {auditItems.slice(0, visible.audit).map((a) => (
                  <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                    <span className="min-w-0 break-words">
                      <span className="font-medium text-ink">{auditOperationLabel(a.operation)}</span>
                      {a.reason ? <span className="block text-muted">Note: {a.reason}</span> : null}
                    </span>
                    <span className="text-muted">{formatDate(a.occurredAtUtc)}</span>
                  </li>
                ))}
              </ul>
              <ShowMore
                shown={Math.min(auditItems.length, visible.audit)}
                total={auditItems.length}
                onMore={() => showMore("audit")}
                what="history"
              />
            </>
          )}
        </details>
      </SectionCard>
      ) : null}
      </TabPanel>

      {supportAvailable ? (
        <p className="mt-6 flex flex-wrap items-center gap-x-2 text-sm text-muted">
          Need help with your plan or a bill?
          {SUPPORT_CONTACT.phone ? (
            <a className="inline-flex min-h-touch lg:min-h-control items-center font-semibold text-brand underline" href={`tel:${SUPPORT_CONTACT.phone.replace(/\s/g, "")}`}>
              Call <bdi>{SUPPORT_CONTACT.phone}</bdi>
            </a>
          ) : null}
          {SUPPORT_CONTACT.whatsApp ? (
            <a
              className="inline-flex min-h-touch lg:min-h-control items-center font-semibold text-brand underline"
              href={`https://wa.me/${SUPPORT_CONTACT.whatsApp}`}
              target="_blank"
              rel="noreferrer"
            >
              WhatsApp us
            </a>
          ) : null}
          {SUPPORT_CONTACT.email ? (
            <a
              className="inline-flex min-h-touch lg:min-h-control items-center break-all font-semibold text-brand underline"
              href={`mailto:${SUPPORT_CONTACT.email}`}
            >
              Email <bdi>{SUPPORT_CONTACT.email}</bdi>
            </a>
          ) : null}
        </p>
      ) : null}

      {confirmConfig ? (
        <ConfirmDialog
          open
          title={confirmConfig.title}
          body={confirmConfig.body}
          confirmLabel={confirmConfig.confirmLabel}
          destructive={confirmConfig.destructive}
          busy={busy === confirmConfig.action}
          onClose={() => {
            if (!busy) closeConfirm();
          }}
          onConfirm={() => {
            void (async () => {
              const ok = await run(confirmConfig.action, confirmConfig.run);
              if (ok) closeConfirm();
            })();
          }}
        >
          {confirmConfig.reasonLabel ? (
            <Field
              label={confirmConfig.reasonLabel}
              htmlFor="confirm-reason"
              optional
              helper="This helps us improve. You can leave it empty."
            >
              <Textarea
                id="confirm-reason"
                rows={3}
                maxLength={500}
                disabled={busy !== null}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            </Field>
          ) : null}
        </ConfirmDialog>
      ) : null}
    </div>
  );
}
