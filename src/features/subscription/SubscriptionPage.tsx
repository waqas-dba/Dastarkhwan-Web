import { Suspense, lazy, useEffect, useRef, useState } from "react";
import { useT } from "@/lib/messages/messages";
import { workflowMessages } from "@/lib/messages/workflows";
import { useSearchParams } from "react-router-dom";
import { PERM } from "@/lib/permissions";
import { useTimers } from "@/lib/useTimers";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { BellRing, Check, Copy, Crown, Download, History, IdCard, Percent, Receipt, Wallet } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Select, Textarea } from "@/components/ui/input";
import { Badge, Skeleton, SkeletonPage } from "@/components/ui/misc";
import { TabPanel, Tabs } from "@/components/ui/tabs";
import { Sheet } from "@/components/ui/sheet";
import BillingDetailsTab from "./BillingDetailsTab";
import { ListTools, NumberedPager, UsageMeter, pageSlice } from "./planBillsUi";
import { entitlementView } from "./entitlements";
import { storeApi } from "@/features/store-admin/api";
import { Field, PageHeader, ErrorState, EmptyState, SuccessNote, ConfirmDialog, problemMessage, SectionCard } from "@/components/shared";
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
import { AssignedPlanNotice } from "./AssignedPlan";
import { sortPlansStartHereFirst } from "./entitlements";

// BILL-10: the Commission tab is its own lazy chunk — it loads only
// when a subscription.view holder opens it (branch managers have no
// commission surface and never download it).
const CommissionTab = lazy(() => import("./CommissionTab"));
// Fix cycle 1 P1-2: consent recovery card, same lazy chunk,
// rendered on the overview while the tab is absent dark when a
// trial acknowledgement is missing or the rate changed.
const CommissionDisclosureCard = lazy(() =>
  import("./CommissionTab").then((m) => ({ default: m.DisclosureCard })),
);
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
  autoSelectPayableInvoice,
  configuredPaymentInstructions,
  duplicateReferenceState,
  hasActiveCashInstruction,
  latestPaymentStatusText,
  latestPaymentsByPurpose,
  paymentAmountConsequence,
  trialCommissionLine,
  anyPlanPurchasable,
  billingCycleIndex,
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
  senderNameError,
  senderMobileError,
  submissionReference,
  accountNumberLabel,
  paymentMethodLabel,
  paymentStatusLabel,
  pendingReviewInvoiceIds,
  pendingUpgradeCalc,
  periodDays,
  downgradeImpactLines,
  upgradeConfirmCopy,
  upgradeDifferenceAmount,
  planChangeDirection,
  planCommissionLine,
  planPriceForCycle,
  subscriptionStatusLabel,
  subscriptionStatusName,
  todayInputValue,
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
  | { kind: "change"; plan: PlanDto }
  | { kind: "withdraw" }
  | { kind: "withdraw-payment"; paymentId: string; amount: string; purpose?: string | null }
  | { kind: "undo-cancel" }
  | { kind: "cancel" }
  | null;

export default function SubscriptionPage() {
  const t = useT(workflowMessages);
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
    enabled: canView,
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
    enabled: canView,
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
    // Only fetched where change cards can actually be offered (G14).
    // Initial selection is retired: no catalogue for a plan-less shop.
    enabled: canView && !current.isLoading && (!!sub && canChangePlan(displaySubscriptionStatus(sub)) && !sub.cancelAtUtc),
  });
  const invoices = useQuery({
    queryKey: qk.subscriptionInvoices,
    queryFn: subscriptionApi.invoices,
    enabled: canView,
    refetchInterval: pollWhilePending,
  });
  const instructions = useQuery({
    queryKey: qk.subscriptionInstructions,
    queryFn: subscriptionApi.instructions,
    enabled: canView,
  });
  const alerts = useQuery({
    queryKey: qk.subscriptionAlerts,
    queryFn: subscriptionApi.alerts,
    enabled: canView,
    refetchInterval: pollWhilePending,
  });
  const history = useQuery({
    queryKey: qk.subscriptionHistory,
    queryFn: subscriptionApi.history,
    enabled: canView,
  });
  // CT-07 (D-176 ruling 4): Commission tab absent while dark —
  // visible only when Live for this shop or issued history/debt
  // exists. Hidden while loading (no flash-then-vanish), shown on
  // error so a real bill is never hidden by a failed read. Same
  // query key the lazy tab
  // uses, so opening it reuses this summary.
  const branchesUsage = useQuery({
    queryKey: ["store", "branches", "usage"],
    queryFn: storeApi.listBranches,
    enabled: canView,
    retry: false,
  });
  const commissionSummary = useQuery({
    queryKey: ["subscription", "commission", "summary"],
    queryFn: subscriptionApi.commissionSummaryLite,
    enabled: canView,
    retry: false,
  });
  const showCommissionTab =
    canView &&
    (commissionSummary.isError ||
      commissionSummary.data?.enablementMode === "Live" ||
      commissionSummary.data?.hasCommissionHistory === true ||
      (commissionSummary.data?.openExceptionCount ?? 0) > 0);
  // Consent recovery reachable while dark: trialling without a
  // bound acknowledgement, or any rate change since consent.
  const showConsentRecovery =
    canView &&
    !showCommissionTab &&
    commissionSummary.data != null &&
    (commissionSummary.data.consentNeedsReacknowledgement === true ||
      (commissionSummary.data.isTrialing === true &&
        commissionSummary.data.consentRecorded !== true));
  // One tab state, in the URL (deep-linkable, Back works): the five
  // one-job tabs. "overview" is the old name for the plan tab and is
  // still accepted so saved links keep working.
  // Six tabs exact prototype (owner 2027-01-02): Plan | Bills |
  // Payments | Commission (absent while dark) | History | Details.
  // Old links keep working: home/overview/plan-details -> Plan,
  // payment-history -> Payments, pay -> Plan + pay sheet opens.
  type SubTab = "plan" | "bills" | "payments" | "commission" | "history" | "details";
  const rawTab = searchParams.get("tab");
  const tab: SubTab =
    rawTab === "bills" || rawTab === "history" || rawTab === "details"
      ? rawTab
      : rawTab === "payments" || rawTab === "payment-history"
        ? "payments"
        : rawTab === "commission" && showCommissionTab
          ? "commission"
          : "plan";
  // Compact page (owner 2026-12-30): status + amount + How to pay /
  // I've paid are the page; everything secondary lives in ONE tab
  // below, shown only when chosen (deep links select it). Home/pay
  // show no secondary tab, so the primary action needs no scroll.
  const secondaryTab: SubTab = tab;
  // History is a controlled <details>: ?tab=history opens it (not
  // just the audit fetch), the merchant can close it again, and
  // tapping History in the nav re-opens + scrolls even when the
  // URL already says tab=history.
  const [, setHistoryOpen] = useState(rawTab === "history");
  // Scroll timers must die with the page (see useTimers).
  const schedule = useTimers();
  const scheduleScroll = (id: string, delay = 50) => {
    schedule(() => {
      document.getElementById(id)?.scrollIntoView?.({ behavior: "smooth", block: "start" });
    }, delay);
  };
  const sectionIdForTab = (value: SubTab) =>
    value === "plan" ? "your-plan"
    : value === "bills" ? "bills"
    : value === "payments" ? "payments"
    : value === "commission" ? "commission"
    : value === "details" ? "billing-details"
    : "history";
  const [paySheetOpen, setPaySheetOpen] = useState(rawTab === "pay");
  const [selectedBillId, setSelectedBillId] = useState<string | null>(null);
  const setTab = (next: SubTab) => {
    const params = new URLSearchParams(searchParams);
    if (next === "plan") params.delete("tab");
    else params.set("tab", next);
    setSearchParams(params);
  };
  const goToSection = (next: SubTab) => {
    if (next === "history") setHistoryOpen(true);
    setTab(next);
    // Scroll here too, not only in the tab effect: tapping the
    // section already named in the URL changes nothing there, so
    // the effect would never run and the tap would look dead.
    scheduleScroll(sectionIdForTab(next));
  };
  // One page: ?tab= values are aliases landing on their section of
  // the same page; navigation pushes so browser Back returns here.
  useEffect(() => {
    if (tab === "plan") return;
    if (tab === "history") setHistoryOpen(true);
    const id = sectionIdForTab(tab);
    const t = setTimeout(() => document.getElementById(id)?.scrollIntoView?.({ behavior: "smooth", block: "start" }), 50);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab]);
  // P1 real tabs (was anchor chips): status + next action stay above
  // the tabs; each tab is one job. Panel CTAs switch tabs.
  const audit = useQuery({
    queryKey: qk.subscriptionAudit,
    queryFn: subscriptionApi.audit,
    // The activity list loads when History is opened, not on every visit.
    enabled: canView && tab === "history",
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
  // Bills/Payments/History search + chips + numbered pages over the
  // loaded lists (derivations need every row; rendering pages).
  const [billTools, setBillTools] = useState({ search: "", chip: "all", page: 1, size: 5 });
  const [payTools, setPayTools] = useState({ search: "", chip: "all", page: 1, size: 5 });
  const [histTools, setHistTools] = useState({ search: "", chip: "all", page: 1, size: 6, allTime: false });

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
    senderName: "",
    senderMobile: "",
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
  // While a receipt uploads, the bill is LOCKED: changing bill clears
  // proofUrl, but the in-flight upload would then attach its receipt
  // to the NEW bill — proof for the wrong payment.
  const [proofUploading, setProofUploading] = useState(false);
  /** Facts of the payment just sent, shown as sent-not-confirmed. */
  const [lastSubmitted, setLastSubmitted] = useState<{
    billNumber: string; amount: string; method: string; reference: string; paidDate: string;
    submissionReference: string; senderName: string; senderMobile: string;
  } | null>(null);
  // Auto-select the bill to pay (plan bill before commission, oldest
  // due first among those not already waiting for checking), so the
  // form is ready without hunting. Waits for BOTH bills and
  // payments: selecting before payments load could pick a bill
  // already waiting for checking. If the auto-selected bill later
  // gains a waiting payment (sent from another device, poll), move
  // to the next payable bill instead of stranding the form on a
  // bill that cannot be sent. Never overrides a restored draft or
  // a choice the merchant made themselves.
  const autoSelectedRef = useRef<string | null>(null);
  useEffect(() => {
    if (restoredPayDraft || proofUploading) return;
    if (!invoices.data || !payments.data) return;
    const pending = pendingReviewInvoiceIds(payments.data);
    const currentId = payForm.invoiceId;
    const stranded =
      !!currentId && autoSelectedRef.current === currentId && pending.has(currentId);
    if (currentId && !stranded) return;
    if (!currentId && autoSelectedRef.current) return;
    const first = autoSelectPayableInvoice(invoices.data, payments.data);
    if (first) {
      autoSelectedRef.current = first.id;
      setPayForm((f) =>
        f.invoiceId && f.invoiceId !== currentId
          ? f
          : { ...f, invoiceId: first.id, amount: String(first.outstanding), reference: "", remarks: "" },
      );
      if (stranded) setProofUrl(null);
    } else if (stranded) {
      autoSelectedRef.current = null;
      setPayForm((f) =>
        f.invoiceId === currentId ? { ...f, invoiceId: "", amount: "", reference: "", remarks: "" } : f,
      );
      setProofUrl(null);
    }
  }, [invoices.data, payments.data, payForm.invoiceId, restoredPayDraft, proofUploading]);
  // The billing cycle is locked to the shop's own cycle: the backend
  // refuses a cycle change with a plan change, so no toggle is offered
  // and every price/direction below is that cycle only.
  const cycle = billingCycleIndex(sub?.billingCycle);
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
  if (permissionsLoading || (canView && current.isLoading)) return <SkeletonPage />;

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
  // error/retry. Your-plan / change-plan stay hidden:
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
  const minPaidDate = todayInputValue(new Date(Date.now() - 364 * 86_400_000));

  // G3: the pay form exists only when the backend gave real account
  // details for a tenant-submittable method. No hardcoded fallback —
  // nobody is invited to pay blind.
  const activeInstructions = configuredPaymentInstructions(instructions.data);
  // Cash-only setup: no transfer method is configured, but cash in
  // person is — that is a real way to pay, not "do not pay yet".
  const cashOnly =
    instructions.isSuccess &&
    activeInstructions.length === 0 &&
    hasActiveCashInstruction(instructions.data);
  const offeredMethods = [...new Set(activeInstructions.map((i) => i.method))];
  const payMethod = effectivePaymentMethod(payForm.method, offeredMethods);
  const referenceError = payForm.reference ? paymentReferenceError(payForm.reference) : null;
  const senderNameErr = payForm.senderName ? senderNameError(payForm.senderName) : null;
  const senderMobileErr = payForm.senderMobile ? senderMobileError(payForm.senderMobile) : null;
  const dateError = paidDateError(payForm.paidDate);

  // Pending upgrade (2027-01-01): current plan keeps working
  // normally; only the new plan waits for confirmed full payment
  // of the difference bill. Direction from backend, else price.
  const planChangeInvoices = unpaidInvoices.filter(
    (i) => (i.purpose ?? "").toLowerCase() === "planchange",
  );
  const pendingDirection = sub?.pendingPlanChangeStatus
    ? planChangeDirection(sub.agreedPrice, sub.pendingChangePrice, sub.pendingChangeDirection)
    : "same";
  const isPendingUpgrade = Boolean(
    sub?.pendingPlanChangeStatus && pendingDirection === "upgrade",
  );
  const upgradeBill = planChangeInvoices[0] ?? null;
  const upgradeCalc = pendingUpgradeCalc(
    sub as unknown as Record<string, unknown> | null,
    upgradeBill as unknown as Record<string, unknown> | null,
  );
  const upgradeAwaitingVerification =
    isPendingUpgrade && planChangeInvoices.some((i) => pendingInvoices.has(i.id));
  const latestPlanPayment = latestPaymentsByPurpose(paymentItems).plan;
  const upgradeRejected =
    isPendingUpgrade &&
    latestPlanPayment &&
    isRejected(latestPlanPayment.status) &&
    ((latestPlanPayment.purpose ?? "").toLowerCase() === "planchange" ||
      (upgradeBill != null && latestPlanPayment.invoiceId === upgradeBill.id))
      ? latestPlanPayment
      : null;
  const overpayCredit = commissionSummary.data?.overpaymentCreditBalance ?? 0;
  const commissionCredit = commissionSummary.data?.commissionCreditBalance ?? 0;
  const creditCurrency = commissionSummary.data?.currency ?? sub?.currency ?? "PKR";
  const pendingTargetPlan = sub?.pendingPlanChangeStatus
    ? (allPlans.find((plan) =>
        sub.pendingPlanId
          ? plan.id === sub.pendingPlanId
          : !!sub.pendingPlanVersionId && plan.publishedVersionId === sub.pendingPlanVersionId,
      ) ?? null)
    : null;
  const pendingDowngradeImpact =
    sub?.pendingPlanChangeStatus && pendingDirection === "downgrade"
      ? downgradeImpactLines({
          newPlanName: sub.pendingPlanName ?? "The new plan",
          effectiveAtUtc: sub.pendingChangeAtUtc ?? sub.currentPeriodEndsAtUtc ?? null,
          serverImpact: (sub.pendingChangeImpact ?? sub.downgradeImpact ?? sub.planChangeImpact) as
            | (Record<string, unknown> | string)[]
            | null
            | undefined,
          warnings: sub.planChangeWarnings,
          currentEntitlements: sub.entitlements,
          targetEntitlements: pendingTargetPlan?.entitlements,
        })
      : [];

  const panel = deriveStatusPanel({
    sub,
    loadError: currentLoadError,
    payments: paymentItems,
    hasPayableBill: unpaidInvoices.length > 0,
    payableAmount: (() => {
      const planBill = unpaidInvoices.find((i) => !isCommissionPurpose(i.purpose));
      return planBill ? { amount: Number(planBill.outstanding), currency: planBill.currency } : null;
    })(),
    endedEpisode: noSubscription && historyItems.length > 0,
    noPlansAvailable: null,
    canView,
    canManage,
    canSubmitPayment: canSubmit,
    supportAvailable,
    pendingUpgrade: isPendingUpgrade
      ? {
          awaitingVerification: upgradeAwaitingVerification,
          awaitingAdminAcceptance: upgradeCalc.awaitingAdminAcceptance,
          balance: upgradeCalc.balance,
          amountPaid: upgradeCalc.amountPaid,
          currency: upgradeCalc.currency ?? sub?.currency,
          rejectedReason: upgradeRejected?.rejectionReason ?? null,
        }
      : null,
  });
  // Avoid a wrong first heading while history/plans settle the no-plan rows.
  const panelSettling = noSubscription && history.isLoading;

  const scrollTo = (id: string) => {
    // Pay flow is a sheet (prototype): opens over any tab.
    if (id === "how-to-pay") { setPaySheetOpen(true); return; }
    if (id === "latest-payment") { setTab("payments"); scheduleScroll(id, 80); return; }
    document.getElementById(id)?.scrollIntoView?.({ behavior: "smooth", block: "start" });
  };
  const retrySetup = () =>
    run("retry-setup", async () => {
      const result = await subscriptionApi.retryDefaultAssignment();
      if (result.assignmentState === "setup_pending")
        return result.message?.trim()
          ? result.message
          : "Your plan is still being set up. Please try again in a little while, or contact support.";
      return result.planName
        ? `Your plan is set up: ${result.planName}. ${result.message?.trim() ?? ""}`.trim()
        : "Your plan is set up.";
    });
  /** Rejected/expired/withdrawn recovery: preselect the same bill
   *  (when still payable) with amount refilled; reference, remarks
   *  and proof never carry over. */
  const onResubmit = (invoiceId: string) => {
    if (proofUploading) return;
    const inv = unpaidInvoices.find((i) => i.id === invoiceId);
    if (inv && !pendingInvoices.has(inv.id)) {
      setPayForm((f) => ({
        ...f, invoiceId: inv.id, amount: String(inv.outstanding),
        reference: "", remarks: "", paidDate: todayInputValue(),
      }));
      setProofUrl(null);
    }
    setPaySheetOpen(true);
  };
  const onPanelCta = (action: StatusPanelCtaAction) => {
    if (action === "retry") void current.refetch();
    else if (action === "retry-setup") void retrySetup();
    else if (action === "view-plans") { if (secondaryTab !== "plan") goToSection("plan"); scheduleScroll("change-plan", 80); }
    else if (action === "how-to-pay") scrollTo("how-to-pay");
    else if (action === "tell-again") {
      const rejected = latestPaymentsByPurpose(paymentItems).plan;
      if (rejected) onResubmit(rejected.invoiceId);
      else scrollTo("how-to-pay");
    } else if (action === "see-payment") scrollTo("latest-payment");
    else if (action === "view-plan") { if (secondaryTab !== "plan") goToSection("plan"); scheduleScroll("your-plan", 80); }
  };

  // Commission tab pay buttons reuse this page's Pay-a-bill flow:
  // preselect the exact bill (commission or plan) and switch tabs.
  // A named bill that is not in the loaded list (settled since, or
  // not loaded yet) clears any earlier selection instead of silently
  // keeping a stale bill the user did not just choose.
  const onPayBill = (invoiceId: string | null) => {
    if (proofUploading) return;
    const inv = invoiceId ? unpaidInvoices.find((i) => i.id === invoiceId) : null;
    if (inv)
      setPayForm((f) => ({
        ...f, invoiceId: inv.id, amount: String(inv.outstanding), reference: "", remarks: "",
      }));
    else if (invoiceId) setPayForm((f) => ({ ...f, invoiceId: "", amount: "" }));
    setProofUrl(null);
    setPaySheetOpen(true);
  };

  const cycleLockedNote = (
    <p className="mb-3 text-sm font-medium" role="note">
      Your billing cycle stays {cycle === 1 ? "yearly" : "monthly"} — contact support to change
      it. Prices below are {cycle === 1 ? "per year" : "per month"}.
    </p>
  );

  // Change/upgrade cards only. Initial plan selection is retired —
  // new shops are given the default plan, so there is no selector
  // and no trial tick anywhere on this page.
  const planCards = () => {
    if (plans.isPending) return <SectionSkeleton label="plans" />;
    if (plans.isError)
      return <ErrorState message={problemMessage(plans.error)} onRetry={() => void plans.refetch()} />;
    if (allPlans.length === 0)
      return (
        <p className="text-sm text-warning">
          No other plan is available right now. Please contact Dastarkhwan if you need to change.
        </p>
      );
    return (
      <>
      {purchasablePlans.length === 0 && anyPlanPurchasable(allPlans) ? (
        <p className="mb-3 text-sm text-warning">
          No plan can be changed to paying {cycle === 1 ? "yearly" : "monthly"} right now — the
          plans below are only offered paying {cycle === 1 ? "monthly" : "yearly"}, and your
          billing cycle stays {cycle === 1 ? "yearly" : "monthly"}. Please contact support if
          you need to change.
        </p>
      ) : null}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {sortPlansStartHereFirst(allPlans).map((plan) => {
          const isCurrent = !!sub && plan.id === sub.planId;
          // Match the pending target by ID, never by name — two plans
          // can share a name. Version ID is only the fallback for older
          // backend payloads without pendingPlanId.
          const isPendingTarget =
            !!sub?.pendingPlanChangeStatus &&
            (sub.pendingPlanId
              ? plan.id === sub.pendingPlanId
              : !!sub.pendingPlanVersionId && plan.publishedVersionId === sub.pendingPlanVersionId);
          return (
            <PlanCard
              key={plan.id}
              plan={plan}
              cycle={cycle}
              isCurrent={isCurrent}
              isPendingTarget={isPendingTarget}
              note={
                planPriceForCycle(plan, cycle) === 0
                  ? (plan.commissionRatePercent ?? 0) > 0
                    ? "No plan price — you pay commission on completed orders instead, unless Dastarkhwan sets a special rate for your shop or a branch."
                    : "No plan price."
                  : null
              }
              busy={busy !== null}
              ctaLabel={
                !canManage || isPendingTarget || isCurrent || !!sub?.pendingPlanChangeStatus
                  ? null
                  : `Change to ${plan.name}`
              }
              onChoose={(p) => openConfirm({ kind: "change", plan: p })}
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

  const noPlanSection = (
    <SectionCard ariaLabel="Your plan" id="your-plan" className="scroll-mt-20">
      <h2 className="mb-2 text-base font-semibold">{t("sub.yourPlan")}</h2>
      {latestEpisodeCanRenew(historyItems) ? (
        <p className="text-sm">
          Your plan has ended, so your shop is paused for new orders. Get a renewal bill below,
          pay it and send us the transaction details — your shop opens again once we confirm.
          Orders already placed can still be finished and their cash collected.
        </p>
      ) : (
        <AssignedPlanNotice
          facts={{ assignmentState: "setup_pending" }}
          onRetry={canManage ? () => void retrySetup() : undefined}
          retryBusy={busy === "retry-setup"}
          showPayLink={false}
        />
      )}
      {!canManage ? (
        <p className="mt-3 text-sm text-muted">
          Ask the shop owner to retry setup — your job does not include managing the plan.
        </p>
      ) : null}
      {latestEpisodeCanRenew(historyItems) ? (
        <div className="mt-4 border-t border-line pt-3">
          <p className="mb-2 text-sm text-muted">
            Had a plan before that ended? You can get a renewal bill for it instead. The bill is
            priced at the plan&apos;s current price.
          </p>
          <Button
            variant="outline"
            disabled={busy !== null || !canManage}
            onClick={() =>
              void run("renew", async () => {
                await subscriptionApi.renew();
                return "Your renewal bill is ready below — pay the exact amount on it and tell us, and we will confirm.";
              })
            }
          >
            {busy === "renew" ? "Please wait…" : "Get my renewal bill"}
          </Button>
        </div>
      ) : null}
    </SectionCard>
  );

  const planSection = sub ? (
    <SectionCard ariaLabel="Your plan" id="your-plan" className="scroll-mt-20">
      <h2 className="mb-2 break-words text-base font-semibold">{t("sub.yourPlanNamed", { name: sub.planName })}</h2>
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
          <dd>{sub.agreedPrice === 0 ? "Free — no payment due" : `${money(sub.agreedPrice, sub.currency)} ${Number(sub.billingCycle) === 1 ? "per year" : "per month"}`}</dd>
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
                <dt>{status === "Active" && sub.agreedPrice !== 0 ? "Paid until" : status === "Active" ? "Plan runs until" : "Current period ends"}</dt>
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
      {status === "Trialing" ? (
        <p className="mt-3 rounded-control bg-brand-soft/60 px-3 py-2 text-sm">
          {trialCommissionLine(commissionSummary.data?.effectiveRatePercent, commissionSummary.data?.effectiveRateSource)}{" "}
          After the trial, {sub.planName} is {money(sub.agreedPrice, sub.currency)} {cycle === 1 ? "per year" : "per month"}.
          We never charge you automatically — you pay manually and send us the transaction details.
        </p>
      ) : null}
      {sub.agreedPrice === 0 && status === "Active" ? (
        <p className="mt-3 text-sm font-medium">Free plan — no payment due. Commission on completed orders may still apply if Dastarkhwan has set a rate for your shop.</p>
      ) : null}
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
          {pendingDirection === "upgrade" ? (
            <>
              <p className="break-words font-semibold">
                Upgrade to {sub.pendingPlanName ?? "another plan"} —{" "}
                {upgradeRejected
                  ? "corrected details needed"
                  : upgradeCalc.awaitingAdminAcceptance
                    ? "waiting for Dastarkhwan to accept"
                    : upgradeAwaitingVerification
                      ? "payment under review"
                      : "waiting for payment"}
              </p>
              <p className="mt-1 break-words">
                Your shop is working normally on {sub.planName}.{" "}
                {upgradeCalc.awaitingAdminAcceptance ? (
                  <>
                    {sub.pendingPlanName ?? "The new plan"} is not active yet. Nothing is left
                    to pay for this upgrade — it starts as soon as Dastarkhwan accepts your
                    request.
                  </>
                ) : (
                  <>
                    {sub.pendingPlanName ?? "The new plan"} is not active yet — it starts as soon
                    as we confirm the full difference
                    {upgradeCalc.amountDue != null
                      ? ` of ${money(upgradeCalc.amountDue, upgradeCalc.currency ?? sub.currency)}`
                      : ""}
                    .
                  </>
                )}
                {upgradeCalc.currentPrice != null && upgradeCalc.newPrice != null
                  ? ` ${sub.pendingPlanName ?? "New plan"} is ${money(upgradeCalc.newPrice, upgradeCalc.currency ?? sub.currency)} every ${cycle === 1 ? "year" : "month"}, ${sub.planName} is ${money(upgradeCalc.currentPrice, upgradeCalc.currency ?? sub.currency)}${upgradeCalc.daysLeft != null ? `, and ${upgradeCalc.daysLeft} ${upgradeCalc.daysLeft === 1 ? "day was" : "days were"} left` : ""} — so you pay only the difference for the days left.`
                  : ""}
                {(sub.pendingChangeAtUtc ?? sub.currentPeriodEndsAtUtc)
                  ? ` Renewal date stays ${formatDate(sub.pendingChangeAtUtc ?? sub.currentPeriodEndsAtUtc)}. If ${upgradeCalc.awaitingAdminAcceptance ? "it is not accepted" : "the difference is not paid and confirmed"} by then, this upgrade request ends and renewal stays on ${sub.planName}.`
                  : ""}
              </p>
              {upgradeAwaitingVerification ? (
                <p className="mt-1 break-words">
                  Payment under review — telling us you paid is not the same as us checking
                  it. We will confirm here. You do not need to pay again.
                </p>
              ) : upgradeCalc.amountPaid != null && upgradeCalc.amountPaid > 0 && upgradeCalc.balance != null && upgradeCalc.balance > 0 ? (
                <p className="mt-1 break-words">
                  We confirmed {money(upgradeCalc.amountPaid, upgradeCalc.currency ?? sub.currency)} so
                  far. <strong>{money(upgradeCalc.balance, upgradeCalc.currency ?? sub.currency)} is still
                  left to pay</strong> — the new plan starts when the full difference is paid and
                  confirmed.
                </p>
              ) : upgradeCalc.balance != null && upgradeCalc.balance > 0 ? (
                <p className="mt-1 break-words">
                  <strong>{money(upgradeCalc.balance, upgradeCalc.currency ?? sub.currency)} is left to
                  pay</strong> on the bill below.
                </p>
              ) : null}
              {upgradeRejected ? (
                <p className="mt-1 break-words text-danger">
                  We could not confirm that payment
                  {upgradeRejected.rejectionReason ? `: ${upgradeRejected.rejectionReason}` : ""}.
                  Please send corrected details below.
                </p>
              ) : null}
              {overpayCredit > 0 ? (
                <p className="mt-1 break-words">
                  Extra money you paid is saved as credit:{" "}
                  <strong>{money(overpayCredit, creditCurrency)}</strong> — it will be taken off
                  your next bill.
                </p>
              ) : null}
            </>
          ) : (
            <>
              <p className="break-words">
                You asked to change to <strong>{sub.pendingPlanName ?? "another plan"}</strong> (
                {Number(sub.pendingBillingCycle ?? 0) === 1 ? "yearly" : "monthly"}) at renewal
                {(sub.pendingChangeAtUtc ?? sub.currentPeriodEndsAtUtc)
                  ? ` on ${formatDate(sub.pendingChangeAtUtc ?? sub.currentPeriodEndsAtUtc)}`
                  : ""}
                . {sub.planName} keeps working normally until then. No money is returned for{" "}
                {sub.planName} time left. Nothing you already have is deleted.
              </p>
              {pendingDowngradeImpact.length > 0 ? (
                <ul className="mt-2 list-disc space-y-1 ps-5">
                  {pendingDowngradeImpact.map((line) => (
                    <li key={line} className="break-words">{line}</li>
                  ))}
                </ul>
              ) : null}
              <p className="mt-1 break-words">
                You can cancel this downgrade before
                {(sub.pendingChangeAtUtc ?? sub.currentPeriodEndsAtUtc)
                  ? ` ${formatDate(sub.pendingChangeAtUtc ?? sub.currentPeriodEndsAtUtc)}`
                  : " the renewal date"}
                .
              </p>
            </>
          )}
          <span className="mt-2 flex flex-wrap gap-2">
            {upgradeRejected && canSubmit && upgradeBill && !pendingInvoices.has(upgradeBill.id) ? (
              <Button variant="outline" disabled={busy !== null} onClick={() => onResubmit(upgradeBill.id)}>
                Send corrected details
              </Button>
            ) : unpaidInvoices.length > 0 && canSubmit ? (
              <Button variant="outline" disabled={busy !== null} onClick={() => scrollTo("how-to-pay")}>
                See how to pay
              </Button>
            ) : null}
            {canManage ? (
              <Button
                variant="outline"
                disabled={busy !== null}
                onClick={() => openConfirm({ kind: "withdraw" })}
              >
                {pendingDirection === "upgrade"
                  ? "Cancel upgrade — keep my current plan"
                  : pendingDirection === "downgrade"
                    ? "Cancel downgrade — keep my current plan"
                    : "Cancel pending change — keep my current plan"}
              </Button>
            ) : null}
          </span>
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
                    return "Your renewal bill is ready below — pay the exact amount on it and tell us, and we will confirm.";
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

  // Owner only (subscription.manage): branch manager / cashier never
  // see plan-change controls — contextual absence, not disabled UI.
  const changePlanSection =
    sub && canManage && canChangePlan(displaySubscriptionStatus(sub)) && !sub.cancelAtUtc ? (
      <SectionCard ariaLabel="Change your plan" id="change-plan" className="mt-4 scroll-mt-20">
        <h2 className="mb-2 text-base font-semibold">{t("sub.changePlan")}</h2>
        <p className="mb-3 text-sm text-muted">
          Dastarkhwan gave your shop its starting plan — new shops do not choose a plan and do
          not start with a free trial.{" "}
          {sub.pendingPlanChangeStatus
            ? "One plan change at a time: a change is already waiting — cancel it above before asking for another."
            : "Upgrading: you pay only the difference for the days left in this period. Your shop keeps working on your current plan, the new plan starts as soon as we confirm your payment, and your renewal date stays the same. Downgrading starts at renewal"}
          {!sub.pendingPlanChangeStatus
            ? (sub.currentPeriodEndsAtUtc ?? sub.trialEndsAtUtc)
              ? ` on ${formatDate(sub.currentPeriodEndsAtUtc ?? sub.trialEndsAtUtc)}, with no refund for the difference.`
              : ", with no refund for the difference."
            : ""}{" "}
          {sub.pendingPlanChangeStatus && unpaidInvoices.length > 0
            ? "The bill for your new plan is ready below."
            : ""}
        </p>
        {cycleLockedNote}
        {plans.isSuccess && !anyPlanPurchasable(allPlans) ? (
          <p className="mb-3 text-sm text-warning">No other plan can be chosen right now. Please contact Dastarkhwan if you need to change.</p>
        ) : null}
        {planCards()}
      </SectionCard>
    ) : null;


  const planBillDue = unpaidInvoices.find((i) => !isCommissionPurpose(i.purpose)) ?? null;
  const commissionBillDue = unpaidInvoices.find((i) => isCommissionPurpose(i.purpose)) ?? null;
  /** One-glance truth under the status panel: plan, price, plain
   *  status, amount + date, credit — the panel CTA is the one next
   *  action. Credit shows here, not only in Commission. */
  const summarySection = sub ? (
    <SectionCard ariaLabel="Plan and amount summary" className="mb-4">
      <dl className="space-y-1 text-base">
        <div className="flex flex-wrap justify-between gap-x-3">
          <dt className="text-muted">Plan</dt>
          <dd className="font-semibold">{sub.planName}</dd>
        </div>
        <div className="flex flex-wrap justify-between gap-x-3">
          <dt className="text-muted">Price</dt>
          <dd>{sub.agreedPrice === 0 ? "Free — no plan price" : `${money(sub.agreedPrice, sub.currency)} ${cycle === 1 ? "per year" : "per month"}`}</dd>
        </div>
        <div className="flex flex-wrap justify-between gap-x-3">
          <dt className="text-muted">Status</dt>
          <dd>{subscriptionStatusLabel(displaySubscriptionStatus(sub))}</dd>
        </div>
        {invoices.isError ? (
          <p className="pt-1 text-sm text-warning">
            We could not load your bills, so please do not pay yet.{" "}
            <button type="button" className="font-semibold underline" onClick={() => void invoices.refetch()}>Try again</button>
          </p>
        ) : planBillDue ? (
          <div className="flex flex-wrap justify-between gap-x-3 font-semibold">
            <dt>Amount to pay</dt>
            <dd><bdi>{money(planBillDue.outstanding, planBillDue.currency)}</bdi> by {formatDate(planBillDue.dueAtUtc)}{pendingInvoices.has(planBillDue.id) ? " · payment waiting for checking" : ""}</dd>
          </div>
        ) : !invoices.isSuccess ? null
        : sub.agreedPrice === 0 && status === "Active" ? (
          <p className="pt-1 font-medium">Free plan — no payment due.</p>
        ) : status === "Trialing" ? (
          <p className="pt-1">Free trial — no plan price to pay now. After the trial: {money(sub.agreedPrice, sub.currency)} {cycle === 1 ? "per year" : "per month"}. We never charge you automatically.</p>
        ) : unpaidInvoices.length === 0 ? (
          <p className="pt-1">No bill is waiting to be paid right now.</p>
        ) : null}
        {commissionBillDue ? (
          <div className="flex flex-wrap justify-between gap-x-3">
            <dt className="text-muted">Commission bill</dt>
            <dd><bdi>{money(commissionBillDue.outstanding, commissionBillDue.currency)}</bdi> by {formatDate(commissionBillDue.dueAtUtc)}</dd>
          </div>
        ) : null}
        {overpayCredit > 0 ? (
          <p className="pt-1 text-sm">
            Credit saved up: <strong>{money(overpayCredit, creditCurrency)}</strong> extra money you paid — it will be taken off your next bill.
          </p>
        ) : null}
        {commissionCredit > 0 ? (
          <p className="pt-1 text-sm">
            Commission credit saved up: <strong>{money(commissionCredit, creditCurrency)}</strong> — it will reduce your next commission bill. It cannot pay plan bills.
          </p>
        ) : null}
        {commissionSummary.isError ? (
          <p className="pt-1 text-sm text-warning">
            We could not load your credit balance just now, so it is not shown above.{" "}
            <button type="button" className="font-semibold underline" onClick={() => void commissionSummary.refetch()}>Try again</button>
          </p>
        ) : null}
      </dl>
    </SectionCard>
  ) : null;

  const latest = latestPaymentsByPurpose(paymentItems);
  const latestRow = (label: string, pay: (typeof paymentItems)[number] | null) => {
    if (!pay) return null;
    const bill = invoiceItems.find((i) => i.id === pay.invoiceId);
    const billNumber = pay.invoiceNumber ?? bill?.number ?? null;
    const stillPayable = unpaidInvoices.some((i) => i.id === pay.invoiceId) && !pendingInvoices.has(pay.invoiceId);
    return (
      <li key={pay.id} className="py-2 text-sm">
        <p className="font-semibold">{label}</p>
        <p className="mt-0.5">
          {money(pay.amount, pay.currency)} · {paymentMethodLabel(pay.method)}
          {billNumber ? <> · Bill <bdi>{billNumber}</bdi></> : null}
          {" · "}<bdi>{submissionReference(pay)}</bdi>
          {" · "}paid {formatDate(pay.paidAtUtc)} · sent {formatDate(pay.submittedAtUtc)}
          {pay.senderName ? <> · from {pay.senderName}{pay.senderMobile ? ` (${pay.senderMobile})` : ""}</> : null}
        </p>
        <p className="mt-0.5">{latestPaymentStatusText(pay.status)}</p>
        {isRejected(pay.status) && pay.rejectionReason ? (
          <p className="mt-0.5 text-danger">Why: {pay.rejectionReason}</p>
        ) : null}
        {isPlatformRecorded(pay.source) ? <p className="mt-0.5 text-muted">Recorded by our team.</p> : null}
        <span className="mt-1 flex flex-wrap gap-2">
          {canSubmit && stillPayable && (isRejected(pay.status) || paymentStatusLabel(pay.status) !== "Confirmed") && !isPendingReview(pay.status) ? (
            <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => onResubmit(pay.invoiceId)}>
              {isRejected(pay.status) ? "Send corrected details" : "Send payment details again"}
            </Button>
          ) : null}
          {canSubmit && isPendingReview(pay.status) && !isPlatformRecorded(pay.source) ? (
            <Button
              size="sm" variant="outline" disabled={busy !== null}
              onClick={() => openConfirm({ kind: "withdraw-payment", paymentId: pay.id, amount: money(pay.amount, pay.currency), purpose: pay.purpose })}
            >
              Withdraw this payment
            </Button>
          ) : null}
        </span>
      </li>
    );
  };
  const latestSection = (
    <SectionCard ariaLabel="Latest payment" id="latest-payment" className="mb-4 scroll-mt-20">
      <h2 className="mb-1 text-base font-semibold">Latest payment</h2>
      {lastSubmitted ? (
        <p className="mb-2 rounded-control bg-brand-soft/60 px-3 py-2 text-sm" role="status">
          Submitted: {lastSubmitted.amount} by {lastSubmitted.method} for bill{" "}
          <bdi>{lastSubmitted.billNumber}</bdi>
          {lastSubmitted.submissionReference ? <>, reference <bdi className="font-semibold">{lastSubmitted.submissionReference}</bdi></> : null}
          , transaction ID <bdi className="break-all">{lastSubmitted.reference}</bdi>,
          paid {lastSubmitted.paidDate} from {lastSubmitted.senderName} ({lastSubmitted.senderMobile}).
          Status: <strong>Under review</strong> (waiting for confirmation) — <strong>not confirmed yet</strong>.
        </p>
      ) : null}
      {payments.isLoading ? (
        <SectionSkeleton label="latest payment" />
      ) : payments.isError ? (
        <ErrorState inCard message={problemMessage(payments.error)} onRetry={() => void payments.refetch()} />
      ) : !latest.plan && !latest.commission ? (
        <p className="text-sm text-muted">No payment sent yet.</p>
      ) : (
        <ul className="divide-y divide-line">
          {latestRow("Plan payment", latest.plan)}
          {latestRow("Commission payment", latest.commission)}
        </ul>
      )}
    </SectionCard>
  );

  const duplicateRef = duplicateReferenceState(payForm.reference, paymentItems, payMethod);
  // Free plan / nothing owed: no pay form and no account details to
  // pay into — inviting a payment with no bill is how money gets
  // sent for nothing. Only once bills have actually loaded.
  const noBillToPay = invoices.isSuccess && unpaidInvoices.length === 0;
  const amountConsequence = selectedInvoice
    ? paymentAmountConsequence(Number(payForm.amount), Number(selectedInvoice.outstanding), selectedInvoice.currency, selectedInvoice.purpose)
    : null;
  const howToPaySection = (
    <SectionCard ariaLabel="How to pay" id="how-to-pay" className="scroll-mt-20">
      <h2 className="mb-2 text-base font-semibold">{t("sub.howToPay")}</h2>
      <p className="mb-3 text-sm text-muted">1. Pay the bill · 2. Submit details · 3. We check and confirm</p>
      {/* D2: the bill truth stands on its own — amount and due date
          show even when payment instructions are not set up yet, so
          "pay the full bill in Pay a bill" never lands on a tab that
          hides what is owed. Do-not-pay-yet lives below. */}
      {invoices.isLoading ? (
        <SectionSkeleton label="your bills" />
      ) : invoices.isError ? (
        <div className="mb-3">
          <ErrorState
            message="We could not load your bills, so please do not pay yet. Check your connection and try again."
            onRetry={() => void invoices.refetch()}
          />
        </div>
      ) : unpaidInvoices.length === 0 ? (
        <p className="mb-3 text-sm text-muted">No bill is waiting to be paid right now.</p>
      ) : (
        <div className="mb-4">
          <h3 className="mb-2 font-semibold">
            {unpaidInvoices.length === 1 ? "Bill to pay" : "Bills to pay"}
          </h3>
          <ul className="space-y-2">
            {unpaidInvoices.map((i) => (
              <li
                key={i.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-control border border-line px-3 py-2 text-sm"
              >
                <span className="min-w-0 break-words">
                  Bill <bdi className="font-semibold">{i.number}</bdi>
                  {invoicePurposeLabel(i.purpose) ? ` (${invoicePurposeLabel(i.purpose)})` : ""}
                  {" · "}bill due {formatDate(i.dueAtUtc)}
                  {pendingInvoices.has(i.id) ? " · payment waiting for checking" : ""}
                </span>
                <span className="font-semibold">
                  <bdi>{money(i.outstanding, i.currency)}</bdi> to pay
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {noBillToPay ? null : instructions.isLoading ? (
        <SectionSkeleton label="payment details" />
      ) : instructions.isError ? (
        <div className="mb-3">
          <ErrorState
            message="We could not load the payment details, so please do not pay yet. Check your connection and try again."
            onRetry={() => void instructions.refetch()}
          />
        </div>
      ) : cashOnly ? (
        <p className="mb-3 text-sm text-muted">
          Only cash payment is set up right now — paying cash in person? Our team will record
          it for you, so you don&apos;t need to tell us here.
          {contactHref ? (
            <>
              {" "}
              <a
                href={contactHref}
                target="_blank"
                rel="noreferrer"
                className="inline-flex min-h-touch items-center font-semibold text-brand underline lg:min-h-control"
              >
                Contact Dastarkhwan
              </a>
            </>
          ) : null}
        </p>
      ) : activeInstructions.length === 0 ? (
        <p className="mb-3 text-sm text-muted">
          Payment details are not available right now, so please do not pay yet.
          {unpaidInvoices.length > 0
            ? " The bill above is still yours to pay once we tell you how — it does not go away."
            : ""}{" "}
          {contactHref ? "Please contact Dastarkhwan and we will tell you how to pay." : "We will add the payment details here — please check again later."}
          {contactHref ? (
            <>
              {" "}
              <a
                href={contactHref}
                target="_blank"
                rel="noreferrer"
                className="inline-flex min-h-touch items-center font-semibold text-brand underline lg:min-h-control"
              >
                Contact Dastarkhwan
              </a>
            </>
          ) : null}
        </p>
      ) : (
        <>
        {selectedInvoice ? (
          <p className="mb-2 text-base">
            Pay exactly{" "}
            <strong><bdi>{money(selectedInvoice.outstanding, selectedInvoice.currency)}</bdi></strong>{" "}
            for bill <bdi className="font-semibold">{selectedInvoice.number}</bdi> to one of these:
          </p>
        ) : (
          <h3 className="mb-2 font-semibold">Pay to</h3>
        )}
        <ul className="mb-4 space-y-2">
          {activeInstructions.map((i) => (
            <li key={i.id} className="rounded-control bg-brand-soft/60 px-3 py-2 text-sm">
              <span className="font-semibold">{paymentMethodLabel(i.method)}</span>
              {i.accountTitle.trim() ? <> — <span className="break-words">{i.accountTitle}</span></> : null}
              {i.accountNumber.trim() ? (
                <span className="mt-1 flex flex-wrap items-center gap-2">
                  <span className="text-muted">{accountNumberLabel(i.method)}:</span>
                  <bdi className="break-all font-medium">{i.accountNumber}</bdi>
                  <CopyButton value={i.accountNumber} label={`${paymentMethodLabel(i.method)} ${accountNumberLabel(i.method).toLowerCase()}`} />
                </span>
              ) : null}
              {i.instructions ? <span className="mt-1 block break-words text-muted">{i.instructions}</span> : null}
            </li>
          ))}
        </ul>
        </>
      )}
      {noBillToPay ? null : !canSubmit ? (
        <p className="text-sm text-muted">Ask the shop owner to pay bills — your job does not include paying.</p>
      ) : !sub && unpaidInvoices.length === 0 ? (
        <p className="text-sm text-muted">There is no bill to pay yet — your plan is being set up first.</p>
      ) : instructions.isLoading || instructions.isError || offeredMethods.length === 0 ? (
        /* G3: no account details, no pay form. The honest message above
           (or the error with retry) is the whole story until the backend
           provides real payment details. */
        null
      ) : (
        <>
          <h3 className="mb-2 font-semibold">I&apos;ve paid — Submit details</h3>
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
                  setPayForm({ invoiceId: "", method: "BankTransfer", reference: "", remarks: "", senderName: "", senderMobile: "", paidDate: todayInputValue(), amount: "" });
                  clearFormDraft(payDraftKeyRef.current);
                }}
              >
                Discard kept choices
              </Button>
            </div>
          ) : null}
          <p className="mb-3 text-sm text-muted">
            {selectedInvoice && isCommissionPurpose(selectedInvoice.purpose)
              ? "Tell us here after paying — this commission bill still shows as unpaid until we confirm."
              : "Tell us here after paying — your plan is not active until we confirm."}
          </p>
          {invoices.isLoading ? <SectionSkeleton label="your bills" /> : null}
          <Field label="Which bill?" htmlFor="payInvoice" helper="Pick the bill this payment is for.">
            <Select id="payInvoice" value={payForm.invoiceId} disabled={busy !== null || proofUploading} onChange={(e) => { if (proofUploading) return; const inv = unpaidInvoices.find((i) => i.id === e.target.value); setPayForm((f) => ({ ...f, invoiceId: e.target.value, amount: inv ? String(inv.outstanding) : "", reference: "", remarks: "" })); setProofUrl(null); }}>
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
          {amountConsequence ? (
            <p className="mb-3 rounded-control bg-brand-soft/60 px-3 py-2 text-sm" role="note">{amountConsequence}</p>
          ) : null}
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Transaction ID" htmlFor="payRef" helper="Copy it exactly from your bank, JazzCash or Easypaisa receipt." error={referenceError ?? undefined}>
              <Input id="payRef" maxLength={120} placeholder="e.g. TID 123456789" disabled={busy !== null} value={payForm.reference} onChange={(e) => setPayForm((f) => ({ ...f, reference: e.target.value }))} />
            </Field>
            <Field label="Payment date" htmlFor="payDate" helper="The day you sent the money." error={dateError ?? undefined}>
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
          {duplicateRef ? (
            <p className={`mb-3 text-sm font-medium ${duplicateRef.kind === "block" ? "text-danger" : "text-warning"}`} role="alert">
              {duplicateRef.message}
            </p>
          ) : null}
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Sender name" htmlFor="paySenderName" helper="Name on the bank account or wallet you sent from." error={senderNameErr ?? undefined}>
              <Input id="paySenderName" maxLength={160} autoComplete="name" placeholder="e.g. Ahmed Khan" disabled={busy !== null} value={payForm.senderName} onChange={(e) => setPayForm((f) => ({ ...f, senderName: e.target.value }))} />
            </Field>
            <Field label="Sender mobile number" htmlFor="paySenderMobile" helper="Pakistani mobile, like 0300 1234567." error={senderMobileErr ?? undefined}>
              <Input id="paySenderMobile" type="tel" inputMode="tel" autoComplete="tel" placeholder="0300 1234567" disabled={busy !== null} value={payForm.senderMobile} onChange={(e) => setPayForm((f) => ({ ...f, senderMobile: e.target.value }))} />
            </Field>
          </div>
          <Field label="Note" htmlFor="payRemarks" optional helper="Anything else that helps us find your payment.">
            <Input id="payRemarks" maxLength={1000} placeholder="e.g. Paid from my JazzCash" disabled={busy !== null} value={payForm.remarks} onChange={(e) => setPayForm((f) => ({ ...f, remarks: e.target.value }))} />
          </Field>
          <div className="mb-4">
            <p className="mb-1 text-sm font-medium text-ink">
              Receipt screenshot or PDF <span className="font-normal text-muted">(optional)</span>
            </p>
            <ImageUpload id="payProof" purpose="payment-proof" value={proofUrl} onChange={setProofUrl} disabled={busy !== null} onUploadingChange={setProofUploading} />
          </div>
          {selectedInvoice ? (
            <p className="mb-3 rounded-control border border-line px-3 py-2 text-sm" aria-label="Check before sending">
              <span className="font-semibold">Check:</span> Bill <bdi>{selectedInvoice.number}</bdi>
              {invoicePurposeLabel(selectedInvoice.purpose) ? ` (${invoicePurposeLabel(selectedInvoice.purpose)})` : ""}
              {" · "}{Number(payForm.amount) > 0 ? money(Number(payForm.amount), selectedInvoice.currency) : "—"}
              {" · "}{paymentMethodLabel(payMethod)}
              {" · "}Transaction ID <bdi className="break-all">{payForm.reference.trim() || "—"}</bdi>
              {" · "}{payForm.paidDate || "—"}
              {payForm.senderName.trim() ? <>{" · "}From {payForm.senderName.trim()}{payForm.senderMobile.trim() ? ` (${payForm.senderMobile.trim()})` : ""}</> : null}
              {" · "}Receipt {proofUrl ? "attached" : "not attached (optional)"}
            </p>
          ) : null}
          <Button
            className="w-full"
            disabled={busy !== null || proofUploading || !selectedInvoice || pendingInvoices.has(selectedInvoice.id) || !!paymentReferenceError(payForm.reference) || !!senderNameError(payForm.senderName) || !!senderMobileError(payForm.senderMobile) || !!dateError || !(Number(payForm.amount) > 0) || duplicateRef?.kind === "block"}
            onClick={() => {
              if (!selectedInvoice) return;
              const invoice = selectedInvoice;
              void run("pay", async () => {
                const submittedPayment = await subscriptionApi.submitPayment({
                  invoiceId: invoice.id,
                  method: payMethod,
                  reference: payForm.reference.trim(),
                  paidAtUtc: paidAtUtcFromInput(payForm.paidDate),
                  amount: Number(payForm.amount),
                  remarks: payForm.remarks || null,
                  idempotencyKey: payKey.current,
                  proofUrl,
                  senderName: payForm.senderName.trim(),
                  senderMobile: payForm.senderMobile.trim(),
                });
                // S-6: reset everything so a second click cannot re-submit
                // into the one-pending-payment refusal.
                setPayForm({ invoiceId: "", method: "BankTransfer", reference: "", remarks: "", senderName: "", senderMobile: "", paidDate: todayInputValue(), amount: "" });
                setRestoredPayDraft(false);
                clearFormDraft(payDraftKeyRef.current);
                setProofUrl(null);
                payKey.current = newIdempotencyKey();
                const payRef = submittedPayment?.id
                  ? submissionReference(submittedPayment)
                  : "";
                setLastSubmitted({
                  billNumber: invoice.number,
                  amount: money(Number(payForm.amount), invoice.currency),
                  method: paymentMethodLabel(payMethod),
                  reference: payForm.reference.trim(),
                  paidDate: payForm.paidDate,
                  submissionReference: payRef,
                  senderName: payForm.senderName.trim(),
                  senderMobile: payForm.senderMobile.trim(),
                });
                setPaySheetOpen(false);
                setTab("payments");
                return `Payment details submitted${payRef ? ` — reference ${payRef}` : ""}. Status: Under review (waiting for confirmation) — not confirmed yet. You do not need to pay again.`;
              });
            }}
          >
            {busy === "pay" ? "Please wait…" : proofUploading ? "Please wait — receipt uploading…" : "I've paid — Submit details"}
          </Button>
        </>
      )}
    </SectionCard>
  );

  const confirmConfig = (() => {
    if (!confirm) return null;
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
      const direction = planChangeDirection(sub?.agreedPrice, price);
      const priceText = price === 0 ? "no plan price" : `${money(price, plan.currency)} every ${cycleWord}`;
      const days = periodDays(from, cycle, sub?.startsAtUtc);
      const amountDue =
        direction === "upgrade" && price != null && sub?.agreedPrice != null && days
          ? upgradeDifferenceAmount(sub.agreedPrice, price, days.daysLeft, days.daysInPeriod)
          : null;
      const impact =
        direction === "downgrade"
          ? downgradeImpactLines({
              newPlanName: plan.name,
              effectiveAtUtc: from ?? null,
              currentEntitlements: sub?.entitlements,
              targetEntitlements: plan.entitlements,
            })
          : [];
      return {
        title:
          direction === "upgrade"
            ? `Upgrade to ${plan.name}?`
            : direction === "downgrade"
              ? `Downgrade to ${plan.name}?`
              : `Change to ${plan.name}?`,
        body:
          direction === "upgrade"
            ? upgradeConfirmCopy({
                currentPlanName: sub?.planName ?? "your current plan",
                newPlanName: plan.name,
                currentPrice: sub?.agreedPrice ?? null,
                newPrice: price,
                amountDue,
                daysLeft: days?.daysLeft ?? null,
                renewalAtUtc: from ?? null,
                cycleWord,
                currency: plan.currency ?? sub?.currency,
              }) + commissionSuffix
            : direction === "downgrade"
              ? `${plan.name} starts ${from ? `on ${formatDate(from)}` : "at your next renewal"} (${priceText}). Until then ${sub?.planName ?? "your current plan"} keeps working normally. No money is returned for ${sub?.planName ?? "your current plan"} time left.${impact.length > 0 ? ` ${impact.join(" ")}` : " Nothing you already have is deleted if the new plan allows less."} You can cancel this downgrade before ${from ? formatDate(from) : "the renewal date"}. No charge today.${commissionSuffix}`
              : `From ${from ? formatDate(from) : "your next renewal"}, your plan is ${plan.name} (${priceText}). No charge today.${commissionSuffix}`,
        confirmLabel:
          direction === "upgrade"
            ? "Ask for upgrade"
            : direction === "downgrade"
              ? "Ask for downgrade"
              : "Save plan change",
        reasonLabel: "Why are you changing?" as string | null,
        destructive: false,
        action: "change",
        run: async (): Promise<string> => {
          const saved = await subscriptionApi.planChange(String(plan.publishedVersionId), cycle, reason.trim() || null);
          // J-08: losses the change does not block are named by the
          // server on this response — repeat them plainly now.
          const warnings = saved?.planChangeWarnings ?? [];
          const savedCalc = pendingUpgradeCalc(
            saved as unknown as Record<string, unknown> | null,
            null,
          );
          const due = savedCalc.amountDue ?? amountDue;
          const awaitingAcceptance =
            savedCalc.awaitingAdminAcceptance || (due != null && due <= 0);
          return (
            (direction === "upgrade" && awaitingAcceptance
              ? `Upgrade asked for. Nothing is left to pay — your shop keeps working on ${sub?.planName ?? "your current plan"}, and ${plan.name} starts as soon as Dastarkhwan accepts your request. Your renewal date stays${from ? ` ${formatDate(from)}` : " the same"}. You can cancel the upgrade before it is accepted.${commissionSuffix}`
              : direction === "upgrade"
              ? `Upgrade asked for. ${due != null ? `Pay the difference of ${money(due, savedCalc.currency ?? plan.currency ?? sub?.currency)} on the bill below` : "Pay the difference bill below"} and send us the details — your shop keeps working on ${sub?.planName ?? "your current plan"}, and ${plan.name} starts as soon as we confirm your payment. Your renewal date stays${from ? ` ${formatDate(from)}` : " the same"}. You can cancel the upgrade before we confirm.${commissionSuffix}`
              : `Plan change saved. ${plan.name} will start ${from ? `on ${formatDate(from)}` : "at your next renewal"} — ${sub?.planName ?? "your current plan"} keeps working until then, no money is returned for time left, and there is no charge today. You can cancel it before then.${commissionSuffix}`) +
            (warnings.length > 0 ? ` Please note: ${warnings.join(" ")}` : "")
          );
        },
      };
    }
    if (confirm.kind === "withdraw") {
      return {
        title:
          pendingDirection === "upgrade"
            ? "Cancel this upgrade?"
            : pendingDirection === "downgrade"
              ? "Cancel this downgrade?"
              : "Keep your current plan?",
        body: `Your plan stays ${sub?.planName ?? "as it is"}. Nothing changes.${pendingDirection === "upgrade" ? " Any money already confirmed stays as credit on your account and will be taken off your next bill." : ""}`,
        confirmLabel: "Yes, keep my current plan",
        reasonLabel: null as string | null,
        destructive: false,
        action: "withdraw",
        run: async (): Promise<string> => {
          await subscriptionApi.withdrawPlanChange();
          return `Done — the plan change is cancelled. ${sub?.planName ?? "Your current plan"} stays your plan and keeps working normally.`;
        },
      };
    }
    if (confirm.kind === "withdraw-payment") {
      const paymentId = confirm.paymentId;
      const commission = isCommissionPurpose(confirm.purpose);
      return {
        title: "Withdraw this payment?",
        body: commission
          ? `The payment of ${confirm.amount} will be withdrawn and not checked. The commission bill stays unpaid — this payment will not settle it. If you already sent the money, withdrawing here does not return it — please contact Dastarkhwan.`
          : `The payment of ${confirm.amount} will be withdrawn and not checked. The bill stays unpaid, and your plan does not start or continue from this payment. If you already sent the money, withdrawing here does not return it — please contact Dastarkhwan.`,
        confirmLabel: "Yes, withdraw it",
        reasonLabel: null as string | null,
        destructive: false,
        action: "withdraw-payment",
        run: async (): Promise<string> => {
          await subscriptionApi.withdrawPayment(paymentId);
          return commission
            ? "Done — that payment is withdrawn. The commission bill is still unpaid."
            : "Done — that payment is withdrawn. The bill is still unpaid.";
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

  const activeTabValue: SubTab = tab;
  // ---- Bills / Payments / History tools (prototype) ----
  const billState = (i: (typeof invoiceItems)[number]) =>
    pendingInvoices.has(i.id)
      ? "checking"
      : isPayableInvoice(i)
        ? "to-pay"
        : invoiceStatusLabel(i.status) === "Paid"
          ? "paid"
          : "other";
  const billCounts = {
    all: invoiceItems.length,
    "to-pay": invoiceItems.filter((i) => billState(i) === "to-pay").length,
    checking: invoiceItems.filter((i) => billState(i) === "checking").length,
    paid: invoiceItems.filter((i) => billState(i) === "paid").length,
  };
  const filteredBills = invoiceItems.filter((i) => {
    if (billTools.chip !== "all" && billState(i) !== billTools.chip) return false;
    const q = billTools.search.trim().toLowerCase();
    if (!q) return true;
    return [i.number, invoicePurposeLabel(i.purpose) ?? "", invoiceStatusLabel(i.status), String(i.total)]
      .join(" ").toLowerCase().includes(q);
  });
  const payState = (pay: (typeof paymentItems)[number]) =>
    isPendingReview(pay.status) ? "checking" : isRejected(pay.status) ? "fix" : "accepted";
  const payCounts = {
    all: paymentItems.length,
    checking: paymentItems.filter((x) => payState(x) === "checking").length,
    accepted: paymentItems.filter((x) => payState(x) === "accepted").length,
    fix: paymentItems.filter((x) => payState(x) === "fix").length,
  };
  const filteredPayments = paymentItems.filter((pay) => {
    if (payTools.chip !== "all" && payState(pay) !== payTools.chip) return false;
    const q = payTools.search.trim().toLowerCase();
    if (!q) return true;
    const billNo = pay.invoiceNumber ?? invoiceItems.find((i) => i.id === pay.invoiceId)?.number ?? "";
    return [submissionReference(pay), pay.reference, billNo, pay.senderName ?? "", paymentMethodLabel(pay.method), String(pay.amount)]
      .join(" ").toLowerCase().includes(q);
  });
  type TimelineItem = { id: string; kind: string; title: string; sub: string; date: string };
  const timeline: TimelineItem[] = [
    ...invoiceItems.map((i) => ({
      id: `bill-${i.id}`, kind: "bills",
      title: `Bill ${i.number}${invoicePurposeLabel(i.purpose) ? ` (${invoicePurposeLabel(i.purpose)})` : ""} — ${money(i.total, i.currency)}`,
      sub: `${invoiceStatusLabel(i.status)} · due ${formatDate(i.dueAtUtc)}${Number(i.paid) > 0 ? ` · ${money(i.paid, i.currency)} paid` : ""}`,
      date: i.periodStartUtc ?? i.dueAtUtc,
    })),
    ...paymentItems.map((pay) => ({
      id: `pay-${pay.id}`, kind: "payments",
      title: `${submissionReference(pay)} — ${money(pay.amount, pay.currency)} by ${paymentMethodLabel(pay.method)}`,
      sub: `${paymentStatusLabel(pay.status)}${pay.senderName ? ` · from ${pay.senderName}` : ""}${isRejected(pay.status) && pay.rejectionReason ? ` · ${pay.rejectionReason}` : ""}`,
      date: pay.submittedAtUtc,
    })),
    ...auditItems.map((a) => ({
      id: `audit-${a.id}`,
      kind: /commission/i.test(a.operation) ? "commission" : /plan/i.test(a.operation) ? "plan" : "bills",
      title: auditOperationLabel(a.operation),
      sub: a.reason ? `Note: ${a.reason}` : "Recorded by Dastarkhwan",
      date: a.occurredAtUtc,
    })),
    ...historyItems.filter((h) => h.id !== sub?.id).map((h) => ({
      id: `ep-${h.id}`, kind: "plan",
      title: `${h.planName} — ${subscriptionStatusLabel(h.status)}`,
      sub: `${money(h.agreedPrice, h.currency)} ${Number(h.billingCycle) === 1 ? "per year" : "per month"}`,
      date: h.startsAtUtc,
    })),
  ].sort((a, b) => +new Date(b.date) - +new Date(a.date));
  const monthAgo = Date.now() - 31 * 86_400_000;
  const histInRange = histTools.allTime ? timeline : timeline.filter((x) => +new Date(x.date) >= monthAgo);
  const histCounts = {
    all: histInRange.length,
    bills: histInRange.filter((x) => x.kind === "bills").length,
    payments: histInRange.filter((x) => x.kind === "payments").length,
    plan: histInRange.filter((x) => x.kind === "plan").length,
    commission: histInRange.filter((x) => x.kind === "commission").length,
  };
  const filteredTimeline = histInRange.filter((x) => {
    if (histTools.chip !== "all" && x.kind !== histTools.chip) return false;
    const q = histTools.search.trim().toLowerCase();
    return !q || `${x.title} ${x.sub}`.toLowerCase().includes(q);
  });
  const selectedBill = invoiceItems.find((i) => i.id === selectedBillId) ?? null;
  const termsRows = [
    { label: "Plan", value: sub ? `${sub.planName} — ${sub.agreedPrice === 0 ? "Free" : `${money(sub.agreedPrice, sub.currency)} ${cycle === 1 ? "per year" : "per month"}`}` : "No active plan" },
    { label: "Renewal", value: sub?.currentPeriodEndsAtUtc ? formatDate(sub.currentPeriodEndsAtUtc) : "—" },
    { label: "Price change", value: "Only at renewal" },
    { label: "Commission", value: showCommissionTab ? (commissionSummary.data?.consentRecorded ? "Accepted — separate bill" : "See Commission tab") : "Not charged" },
    { label: "How you pay", value: "Bank / wallet transfer, or cash in person" },
    { label: "Online payment", value: "None — never asked" },
  ];
  const termsCopy = [
    "Dastarkhwan Plan & bills",
    ...termsRows.map((r) => `${r.label}: ${r.value}`),
    planBillDue ? `Bill due: ${planBillDue.number} ${money(planBillDue.outstanding, planBillDue.currency)} by ${formatDate(planBillDue.dueAtUtc)}` : "No plan bill due",
    latest.plan ? `Latest payment: ${submissionReference(latest.plan)}` : "No payment sent yet",
  ].join("\n");
  const downloadStatement = () => {
    const text = ["Dastarkhwan — money history", `Made ${new Date().toLocaleString()}`, "",
      ...filteredTimeline.map((x) => `${formatDate(x.date)} — ${x.title} — ${x.sub}`)].join("\n");
    const url = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
    const a = document.createElement("a");
    a.href = url; a.download = "dastarkhwan-money-history.txt"; a.click();
    URL.revokeObjectURL(url);
  };
  return (
    <div>
      <PageHeader
        compact
        title={t("sub.title")}
        subtitle="What you pay Dastarkhwan, what you already paid, and what happens next — in plain words."
        chip={
          sub ? (
            <>
              <span aria-hidden className={`h-2 w-2 rounded-full ${planBillDue ? "bg-warning" : "bg-success"}`} />
              {sub.planName}
              {planBillDue
                ? invoiceStatusLabel(planBillDue.status) === "Overdue"
                  ? " · Overdue"
                  : " · Bill due"
                : ` · ${subscriptionStatusLabel(displaySubscriptionStatus(sub))}`}
            </>
          ) : planBillDue ? (
            <>
              <span aria-hidden className="h-2 w-2 rounded-full bg-warning" />
              Bill due
            </>
          ) : undefined
        }
        action={
          canView && planBillDue ? (
            <Button
              size="tool"
              className="lg:min-h-[40px]"
              aria-label={`Pay bill ${money(planBillDue.outstanding, planBillDue.currency)}`}
              onClick={() => (pendingInvoices.has(planBillDue.id) ? setPaySheetOpen(true) : onPayBill(planBillDue.id))}
            >
              <Wallet className="h-[18px] w-[18px] shrink-0" aria-hidden />
              <span className="max-sm:hidden" aria-hidden>Pay bill</span>
              <span aria-hidden><bdi>{money(planBillDue.outstanding, planBillDue.currency)}</bdi></span>
            </Button>
          ) : undefined
        }
      />
      {canView ? (
        panelSettling ? (
          <SectionCard ariaLabel="Loading your plan status" role="status" className="mb-3">
            <Skeleton className="h-6 w-1/2" />
            <Skeleton className="mt-2 h-5 w-3/4" />
          </SectionCard>
        ) : (
          <SubscriptionStatusPanel panel={panel} contactHref={contactHref} onCta={onPanelCta} />
        )
      ) : null}
      {canView ? (
        <Tabs
          idPrefix="subscription"
          label="Plan and bills sections"
          variant="app"
          fitAll
          className="mb-3"
          value={activeTabValue}
          onChange={(next) => {
            if (next === "history") setHistoryOpen(true);
            setTab(next);
          }}
          items={[
            { value: "plan" as const, label: "Plan", icon: Crown },
            {
              value: "bills" as const,
              label: "Bills",
              icon: Receipt,
              count: unpaidInvoices.length,
              countTone: "action" as const,
              countLabel: "to pay",
            },
            { value: "payments" as const, label: "Payments", icon: Wallet },
            ...(showCommissionTab
              ? [{ value: "commission" as const, label: "Commission", icon: Percent }]
              : []),
            { value: "history" as const, label: "History", icon: History },
            { value: "details" as const, label: "Details", icon: IdCard },
          ]}
        />
      ) : null}
      {!canView ? (
        panelSettling ? (
          <SectionCard ariaLabel="Loading your plan status" role="status" className="mb-4">
            <Skeleton className="h-6 w-1/2" />
            <Skeleton className="mt-2 h-5 w-3/4" />
          </SectionCard>
        ) : (
          <SubscriptionStatusPanel panel={panel} contactHref={contactHref} onCta={onPanelCta} />
        )
      ) : null}
      <TabPanel idPrefix="subscription" value={activeTabValue}>
      {msg ? <div className="mb-4"><SuccessNote>{msg}</SuccessNote></div> : null}
      {err ? <div className="mb-4"><ErrorState message={err} /></div> : null}
      {canView ? (
        <>
          {secondaryTab === "plan" && !currentLoadError ? (
            sub ? (
              <div className="mb-4">
                <div className="mb-4 grid items-stretch gap-4 lg:grid-cols-2">
                  <section aria-label="Your plan now" className="rounded-card bg-brand-deep p-4 text-white">
                    <p className="text-caption font-bold uppercase tracking-wide text-white/80">Your plan now</p>
                    <h2 className="mt-1 break-words text-2xl font-bold">{sub.planName}</h2>
                    <p className="mt-1 text-lg">
                      {sub.agreedPrice === 0 ? "Free — no plan price" : `${money(sub.agreedPrice, sub.currency)} ${cycle === 1 ? "per year" : "per month"}`}
                      {" · "}{subscriptionStatusLabel(displaySubscriptionStatus(sub))}
                    </p>
                    {sub.currentPeriodEndsAtUtc ? (
                      <p className="mt-1 text-white/90">
                        {status === "Trialing" ? "Free trial ends" : status === "Active" && sub.agreedPrice !== 0 ? "Paid until" : "Current period ends"}{" "}
                        {formatDate(sub.currentPeriodEndsAtUtc)}
                        {daysLeftText(sub.currentPeriodEndsAtUtc) ? ` · ${daysLeftText(sub.currentPeriodEndsAtUtc)}` : ""}
                      </p>
                    ) : null}
                    <p className="mt-1 text-sm text-white/80">Extra time to pay (grace) counts inside the period — it does not add free days after.</p>
                    {(sub.entitlements ?? []).length > 0 ? (
                      <ul className="mt-3 grid gap-x-4 gap-y-1 text-sm sm:grid-cols-2">
                        {(sub.entitlements ?? []).map((e) => {
                          const v = entitlementView(e);
                          const off = v.state === "not-included";
                          return (
                            <li key={e.featureKey} className="flex min-w-0 items-start gap-1.5">
                              <span aria-hidden className={off ? "text-white/50" : "text-white"}>{off ? "✕" : "✓"}</span>
                              <span className="min-w-0 break-words">{v.label}{v.state === "limit" || v.state === "unlimited" ? ` — ${v.text}` : off ? " — not included" : ""}</span>
                            </li>
                          );
                        })}
                      </ul>
                    ) : null}
                    <p className="mt-3 text-sm text-white/80">Your price stays the same until renewal. It can only change at renewal, and we tell you before.</p>
                  </section>
                  <SectionCard ariaLabel="What you are using" className="flex flex-col">
                    <h2 className="mb-3 text-base font-semibold">What you are using</h2>
                    <div className="flex flex-1 flex-col justify-between gap-4">
                      <UsageMeter
                        label="Branches"
                        text={branchesUsage.data ? `${branchesUsage.data.branchCount} of ${branchesUsage.data.isUnlimited ? "unlimited" : branchesUsage.data.branchLimit ?? "—"} branches` : "Loading…"}
                        state={branchesUsage.data?.isOverLimit ? "Over limit" : "Within plan"}
                        used={branchesUsage.data?.branchCount ?? null}
                        limit={branchesUsage.data?.isUnlimited ? null : branchesUsage.data?.branchLimit ?? null}
                      />
                      {(() => {
                        const people = (sub.entitlements ?? []).find((e) => e.featureKey === "store.max_employees_per_branch");
                        const v = people ? entitlementView(people) : null;
                        return (
                          <UsageMeter
                            label="People per branch"
                            text={v ? v.text : "Not set up yet"}
                            state={v && v.state !== "not-included" ? "Within plan" : "Not included"}
                            used={null}
                            limit={null}
                          />
                        );
                      })()}
                      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
                        <span className="text-muted">Commission</span>
                        <span className="flex items-center gap-2 font-semibold">
                          {showCommissionTab ? "On — separate bill" : "Not charged"}
                          {showCommissionTab ? (
                            <Button size="sm" variant="outline" onClick={() => setTab("commission")}>See commission</Button>
                          ) : null}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
                        <span className="text-muted">Terms accepted</span>
                        <span className="font-semibold">{agreement.data ? "Yes — see Details" : "Plan terms at signup"}</span>
                      </div>
                      {overpayCredit > 0 ? <p className="text-sm">Credit saved up: <strong>{money(overpayCredit, creditCurrency)}</strong> — taken off your next bill.</p> : null}
                      {commissionCredit > 0 ? <p className="text-sm">Commission credit: <strong>{money(commissionCredit, creditCurrency)}</strong> — reduces your next commission bill.</p> : null}
                    </div>
                  </SectionCard>
                </div>
                {alerts.isError || unreadAlerts.length > 0 ? alertsSection : null}
                {showConsentRecovery ? (
                  <div className="mb-4">
                    <Suspense fallback={null}>
                      <CommissionDisclosureCard />
                    </Suspense>
                  </div>
                ) : null}
                {summarySection}
                {planSection}
                {changePlanSection}
              </div>
            ) : (
              <div className="mb-4">
                {alerts.isError || unreadAlerts.length > 0 ? alertsSection : null}
                {noPlanSection}
              </div>
            )
          ) : null}
          {secondaryTab === "details" ? (
            <div id="billing-details" className="mb-4 scroll-mt-20">
              <BillingDetailsTab
                canManage={canManage}
                terms={termsRows}
                copyText={termsCopy}
                billDetail={selectedBill ? (
                  <SectionCard ariaLabel="Bill details" className="mb-4">
                    <h2 className="mb-2 text-base font-semibold">
                      Bill <bdi>{selectedBill.number}</bdi>
                      {invoicePurposeLabel(selectedBill.purpose) ? ` (${invoicePurposeLabel(selectedBill.purpose)})` : ""}
                    </h2>
                    <dl className="space-y-1 text-base">
                      <div className="flex flex-wrap justify-between gap-x-3"><dt className="text-muted">What for</dt><dd>{invoicePurposeLabel(selectedBill.purpose) ?? "Plan"} · {formatDate(selectedBill.periodStartUtc)} – {formatDate(selectedBill.periodEndUtc)}</dd></div>
                      <div className="flex flex-wrap justify-between gap-x-3"><dt className="text-muted">Amount</dt><dd className="font-semibold"><bdi>{money(selectedBill.total, selectedBill.currency)}</bdi>{Number(selectedBill.paid) > 0 ? ` · ${money(selectedBill.paid, selectedBill.currency)} paid` : ""}</dd></div>
                      <div className="flex flex-wrap justify-between gap-x-3"><dt className="text-muted">Pay by</dt><dd>{formatDate(selectedBill.dueAtUtc)}</dd></div>
                      <div className="flex flex-wrap justify-between gap-x-3"><dt className="text-muted">Status</dt><dd>{pendingInvoices.has(selectedBill.id) ? "Payment waiting for checking — do not pay again" : invoiceStatusLabel(selectedBill.status)}</dd></div>
                      <div className="flex flex-wrap justify-between gap-x-3"><dt className="text-muted">Next step</dt><dd>{isPayableInvoice(selectedBill) && !pendingInvoices.has(selectedBill.id) ? "Pay this bill, then tell us" : pendingInvoices.has(selectedBill.id) ? "Wait — we are checking" : "Nothing to do"}</dd></div>
                    </dl>
                    {(selectedBill.lines ?? []).length > 0 ? (
                      <ul className="mt-2 space-y-0.5 text-sm text-muted">
                        {selectedBill.lines.map((l, idx) => (
                          <li key={idx} className="flex flex-wrap justify-between gap-2">
                            <span className="min-w-0 break-words">{l.description}{l.quantity !== 1 ? ` × ${l.quantity}` : ""}</span>
                            <bdi>{money(l.amount, selectedBill.currency)}</bdi>
                          </li>
                        ))}
                      </ul>
                    ) : null}
                    <span className="mt-3 flex flex-wrap gap-2">
                      {isPayableInvoice(selectedBill) && canSubmit && !pendingInvoices.has(selectedBill.id) ? (
                        <Button onClick={() => onPayBill(selectedBill.id)}>Pay this bill</Button>
                      ) : null}
                      <Button variant="outline" onClick={() => setTab("bills")}>Back to bills</Button>
                    </span>
                  </SectionCard>
                ) : undefined}
              />
            </div>
          ) : null}
        </>
      ) : null}
      {canView && showCommissionTab && secondaryTab === "commission" ? (
        <div id="commission" className="mb-4 scroll-mt-20">
        <Suspense
          fallback={
            <SectionCard ariaLabel="Commission">
              <h2 className="mb-2 text-base font-semibold">{t("sub.commission")}</h2>
              <SectionSkeleton label="commission" />
            </SectionCard>
          }
        >
          <CommissionTab
            canPay={canSubmit}
            isAnnual={cycle === 1}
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
      </div>
      ) : null}

      {canView && secondaryTab === "bills" ? (
      <div id="bills" className="mb-4 scroll-mt-20">
      {unpaidInvoices.length > 0 ? (
        <SectionCard ariaLabel="To pay now" className="mb-4">
          <h2 className="mb-2 text-base font-semibold">To pay now</h2>
          <ul className="divide-y divide-line">
            {unpaidInvoices.map((i) => (
              <li key={i.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span className="min-w-0 break-words">
                  <strong>{isCommissionPurpose(i.purpose) ? "Commission bill" : "Plan bill"}</strong>{" "}
                  <bdi>{i.number}</bdi> · pay by {formatDate(i.dueAtUtc)}
                  {pendingInvoices.has(i.id) ? " · payment waiting for checking — do not pay again" : ""}
                  {isCommissionPurpose(i.purpose) ? <span className="block text-sm text-muted">Separate from your plan bill. Unpaid commission never stops ordering.</span> : null}
                </span>
                <span className="flex items-center gap-2">
                  <bdi className="font-semibold">{money(i.outstanding, i.currency)}</bdi>
                  {canSubmit && !pendingInvoices.has(i.id) ? (
                    <Button size="sm" onClick={() => onPayBill(i.id)}>Pay this bill</Button>
                  ) : null}
                </span>
              </li>
            ))}
          </ul>
        </SectionCard>
      ) : null}
      <SectionCard ariaLabel="If a bill is late" className="mb-4">
        <h2 className="mb-2 text-base font-semibold">If a bill is late</h2>
        <ol className="grid gap-2 text-sm sm:grid-cols-3">
          <li className="rounded-control bg-brand-soft/60 px-3 py-2"><strong>Due date</strong><span className="block text-muted">Pay by this date. Extra time to pay counts inside the period.</span></li>
          <li className="rounded-control bg-brand-soft/60 px-3 py-2"><strong>Checking</strong><span className="block text-muted">You paid and told us — shop keeps working while we check. Do not pay again.</span></li>
          <li className="rounded-control bg-brand-soft/60 px-3 py-2"><strong>Overdue</strong><span className="block text-muted">Ordering pauses until payment is accepted. Your menu, orders and customers stay saved.</span></li>
        </ol>
      </SectionCard>
      <SectionCard ariaLabel="Bills">
        <h2 className="mb-3 text-base font-semibold">{t("sub.bills")}</h2>
        <ListTools
          search={billTools.search}
          onSearch={(v) => setBillTools((x) => ({ ...x, search: v, page: 1 }))}
          searchLabel="Search bills"
          searchPlaceholder="Search bill number…"
          chips={[
            { value: "all", label: "All", count: billCounts.all },
            { value: "to-pay", label: "To pay", count: billCounts["to-pay"] },
            { value: "checking", label: "Checking", count: billCounts.checking },
            { value: "paid", label: "Paid", count: billCounts.paid },
          ]}
          chip={billTools.chip}
          onChip={(v) => setBillTools((x) => ({ ...x, chip: v, page: 1 }))}
          onClear={() => setBillTools((x) => ({ ...x, search: "", chip: "all", page: 1 }))}
        />
        {invoices.isLoading ? (
          <SectionSkeleton label="bills" />
        ) : invoices.isError ? (
          <ErrorState inCard message={problemMessage(invoices.error)} onRetry={() => void invoices.refetch()} />
        ) : invoiceItems.length === 0 ? (
          <EmptyState inCard kind="waiting" title="No bills yet" body="When a bill is made for your shop, it will show here with what to pay and by when." />
        ) : (
          <>
            <ul className="divide-y divide-line">
              {pageSlice(filteredBills, billTools.page, billTools.size).map((i) => (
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
                      {Number(i.paid) > 0 ? <span className="text-sm text-muted">{money(i.paid, i.currency)} paid</span> : null}
                      {isPayableInvoice(i) ? <span className="text-sm text-warning">{money(i.outstanding, i.currency)} still to pay</span> : null}
                      {isPayableInvoice(i) && canSubmit && !pendingInvoices.has(i.id) ? (
                        <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => onPayBill(i.id)}>
                          Pay this bill
                        </Button>
                      ) : isPayableInvoice(i) && pendingInvoices.has(i.id) ? (
                        <span className="text-sm text-muted">Payment waiting for confirmation</span>
                      ) : null}
                      <Button size="sm" variant="outline" onClick={() => { setSelectedBillId(i.id); setTab("details"); }}>
                        Details
                      </Button>
                      <Badge tone={pendingInvoices.has(i.id) ? "warning" : invoiceStatusLabel(i.status) === "Paid" ? "success" : invoiceStatusLabel(i.status) === "Overdue" ? "danger" : "neutral"}>
                        {pendingInvoices.has(i.id) ? "Checking" : invoiceStatusLabel(i.status)}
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
            {filteredBills.length === 0 ? (
              <p className="py-3 text-sm text-muted">No bills match — clear the search or filter to see all bills.</p>
            ) : null}
            <NumberedPager
              page={billTools.page} pageSize={billTools.size} total={filteredBills.length} noun="bills"
              onPage={(pg) => setBillTools((x) => ({ ...x, page: pg }))}
              onPageSize={(sz) => setBillTools((x) => ({ ...x, size: sz, page: 1 }))}
            />
            <ol className="mt-4 grid gap-2 text-sm sm:grid-cols-3">
              <li className="rounded-control border border-line px-3 py-2"><strong>1. Pay</strong><span className="block text-muted">Bank or wallet transfer, or cash in person.</span></li>
              <li className="rounded-control border border-line px-3 py-2"><strong>2. Tell us</strong><span className="block text-muted">Sender name, mobile and transaction ID.</span></li>
              <li className="rounded-control border border-line px-3 py-2"><strong>3. We check</strong><span className="block text-muted">We confirm here — submitting alone does not start the plan.</span></li>
            </ol>
          </>
        )}
      </SectionCard>
      </div>
      ) : null}
      {canView && secondaryTab === "payments" ? (
      <div id="payments" className="mb-4 scroll-mt-20">
      {latestSection}
      <div className="mb-4 grid items-stretch gap-4 lg:grid-cols-2">
        <SectionCard ariaLabel="Payments you sent">
          <h2 className="mb-2 text-base font-semibold">Payments you sent</h2>
          <div className="grid grid-cols-3 gap-2 text-center">
            <div className="rounded-control bg-brand-soft/60 px-2 py-3"><p className="text-xl font-bold">{payCounts.checking}</p><p className="text-sm text-muted">Checking</p></div>
            <div className="rounded-control bg-brand-soft/60 px-2 py-3"><p className="text-xl font-bold">{payCounts.accepted}</p><p className="text-sm text-muted">Accepted</p></div>
            <div className="rounded-control bg-brand-soft/60 px-2 py-3"><p className="text-xl font-bold">{payCounts.fix}</p><p className="text-sm text-muted">Fix details</p></div>
          </div>
        </SectionCard>
        <SectionCard ariaLabel="How checking works">
          <h2 className="mb-2 text-base font-semibold">How checking works</h2>
          <ol className="space-y-1 text-sm">
            <li><strong>1. You tell us</strong> <span className="text-muted">— PAY- number is made. You do not need to pay again.</span></li>
            <li><strong>2. We check</strong> <span className="text-muted">— amount, sender and transaction ID against our account.</span></li>
            <li><strong>3. Accepted or fix details</strong> <span className="text-muted">— accepted starts/continues the plan; fix details shows the reason and Send again.</span></li>
          </ol>
        </SectionCard>
      </div>
      <SectionCard ariaLabel="Payments you told us about">
        <h2 className="mb-3 text-base font-semibold">Payments</h2>
        <ListTools
          search={payTools.search}
          onSearch={(v) => setPayTools((x) => ({ ...x, search: v, page: 1 }))}
          searchLabel="Search payments"
          searchPlaceholder="Search PAY- number, sender…"
          chips={[
            { value: "all", label: "All", count: payCounts.all },
            { value: "checking", label: "Checking", count: payCounts.checking },
            { value: "accepted", label: "Accepted", count: payCounts.accepted },
            { value: "fix", label: "Fix details", count: payCounts.fix },
          ]}
          chip={payTools.chip}
          onChip={(v) => setPayTools((x) => ({ ...x, chip: v, page: 1 }))}
          onClear={() => setPayTools((x) => ({ ...x, search: "", chip: "all", page: 1 }))}
        />
        {payments.isLoading ? (
          <SectionSkeleton label="payments" />
        ) : payments.isError ? (
          <ErrorState inCard message={problemMessage(payments.error)} onRetry={() => void payments.refetch()} />
        ) : paymentItems.length === 0 ? (
          <p className="text-sm text-muted">None yet.</p>
        ) : (
          <>
            <ul className="divide-y divide-line">
              {pageSlice(filteredPayments, payTools.page, payTools.size).map((p) => (
                <li key={p.id} className="py-2 text-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="min-w-0 break-words">
                      {money(p.amount, p.currency)} · {paymentMethodLabel(p.method)}
                      {(p.invoiceNumber ?? invoiceItems.find((i) => i.id === p.invoiceId)?.number) ? (
                        <> · Bill <bdi>{p.invoiceNumber ?? invoiceItems.find((i) => i.id === p.invoiceId)?.number}</bdi></>
                      ) : null}
                      {" "}· paid {formatDate(p.paidAtUtc)} · sent {formatDate(p.submittedAtUtc)}
                      <span className="mt-1 flex flex-wrap items-center gap-2">
                        <span><bdi className="font-semibold">{submissionReference(p)}</bdi></span>
                        <CopyButton value={submissionReference(p)} label="submission reference" />
                        <span>Transaction ID <bdi className="break-all">{p.reference}</bdi></span>
                        {p.senderName ? <span>From {p.senderName}{p.senderMobile ? ` (${p.senderMobile})` : ""}</span> : null}
                        {p.verifiedAtUtc ? <span>Checked {formatDate(p.verifiedAtUtc)}</span> : null}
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
                  {isPendingReview(p.status) && canSubmit && !isPlatformRecorded(p.source) ? (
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
                            purpose: p.purpose,
                          })
                        }
                      >
                        Withdraw this payment
                      </Button>
                    </span>
                  ) : null}
                  {isRejected(p.status) && p.rejectionReason ? (
                    <p className="mt-1 text-danger">Why it could not be confirmed: {p.rejectionReason}.</p>
                  ) : null}
                  {isRejected(p.status) && canSubmit && unpaidInvoices.some((i) => i.id === p.invoiceId) && !pendingInvoices.has(p.invoiceId) ? (
                    <span className="mt-1 block">
                      <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => onResubmit(p.invoiceId)}>
                        Send again
                      </Button>
                    </span>
                  ) : null}
                </li>
              ))}
            </ul>
            {filteredPayments.length === 0 ? (
              <p className="py-3 text-sm text-muted">No payments match — clear the search or filter to see all payments.</p>
            ) : null}
            <NumberedPager
              page={payTools.page} pageSize={payTools.size} total={filteredPayments.length} noun="payments"
              onPage={(pg) => setPayTools((x) => ({ ...x, page: pg }))}
              onPageSize={(sz) => setPayTools((x) => ({ ...x, size: sz, page: 1 }))}
            />
          </>
        )}
      </SectionCard>
      </div>
      ) : null}
      {/* G11: History tab — past plan episodes and what happened, in
          plain words. No "audit" jargon; a backend reason is labelled
          as a note from our team. */}
      {canView && secondaryTab === "history" ? (
      <SectionCard ariaLabel="History" id="history" className="mb-4 scroll-mt-20">
        <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-semibold">History</h2>
          <Button size="sm" variant="outline" disabled={filteredTimeline.length === 0} onClick={downloadStatement}>
            <Download className="h-4 w-4" aria-hidden /> Download statement
          </Button>
        </div>
        <p className="mb-3 text-sm text-muted">Everything about money, in order. Last 1 month is shown first — older history loads with All time.</p>
        <ListTools
          search={histTools.search}
          onSearch={(v) => setHistTools((x) => ({ ...x, search: v, page: 1 }))}
          searchLabel="Search history"
          searchPlaceholder="Search bills, PAY- numbers…"
          chips={[
            { value: "all", label: "All", count: histCounts.all },
            { value: "bills", label: "Bills", count: histCounts.bills },
            { value: "payments", label: "Payments", count: histCounts.payments },
            { value: "plan", label: "Plan changes", count: histCounts.plan },
            { value: "commission", label: "Commission", count: histCounts.commission },
          ]}
          chip={histTools.chip}
          onChip={(v) => setHistTools((x) => ({ ...x, chip: v, page: 1 }))}
          onClear={() => setHistTools((x) => ({ ...x, search: "", chip: "all", page: 1 }))}
          extra={(
            <span className="flex gap-1.5" role="group" aria-label="History time range">
              <Button size="sm" variant={histTools.allTime ? "outline" : undefined} aria-pressed={!histTools.allTime} onClick={() => setHistTools((x) => ({ ...x, allTime: false, page: 1 }))}>Last 1 month</Button>
              <Button size="sm" variant={histTools.allTime ? undefined : "outline"} aria-pressed={histTools.allTime} onClick={() => setHistTools((x) => ({ ...x, allTime: true, page: 1 }))}>All time</Button>
            </span>
          )}
        />
        {history.isLoading || audit.isLoading ? (
          <SectionSkeleton label="history" />
        ) : history.isError || audit.isError ? (
          <ErrorState inCard message={problemMessage(history.error ?? audit.error)} onRetry={() => { void history.refetch(); void audit.refetch(); }} />
        ) : filteredTimeline.length === 0 ? (
          <p className="py-3 text-sm text-muted">
            {histTools.search || histTools.chip !== "all"
              ? "Nothing matches — clear the search or filter."
              : histTools.allTime
                ? "Nothing recorded yet."
                : "Nothing in the last 1 month — tap All time to see older history."}
          </p>
        ) : (
          <>
            <ul className="divide-y divide-line">
              {pageSlice(filteredTimeline, histTools.page, histTools.size).map((x) => (
                <li key={x.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                  <span className="min-w-0 break-words">
                    <span className="font-medium text-ink">{x.title}</span>
                    <span className="block text-muted">{x.sub}</span>
                  </span>
                  <span className="text-muted">{formatDate(x.date)}</span>
                </li>
              ))}
            </ul>
            <NumberedPager
              page={histTools.page} pageSize={histTools.size} total={filteredTimeline.length} noun="history items"
              perPageOptions={[6, 12, 24]}
              onPage={(pg) => setHistTools((x) => ({ ...x, page: pg }))}
              onPageSize={(sz) => setHistTools((x) => ({ ...x, size: sz, page: 1 }))}
            />
          </>
        )}
      </SectionCard>
      ) : null}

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

      </TabPanel>
      <Sheet open={paySheetOpen && canView} onClose={() => setPaySheetOpen(false)} title="Pay bill" size="lg">
        {howToPaySection}
      </Sheet>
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
