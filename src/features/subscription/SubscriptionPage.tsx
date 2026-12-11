import { useRef, useState } from "react";
import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { BellRing, Check, Copy } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { Badge, Skeleton, SkeletonPage } from "@/components/ui/misc";
import { Field, PageHeader, ErrorState, EmptyState, SuccessNote, ConfirmDialog, problemMessage } from "@/components/shared";
import { formatDate } from "@/lib/format";
import { newIdempotencyKey } from "@/lib/idempotency";
import { usePermissions } from "@/lib/auth/useSession";
import { qk } from "@/lib/api/queryKeys";
import { SUPPORT_CONTACT } from "@/lib/siteConfig";
import { ImageUpload } from "@/features/media/ImageUpload";
import { subscriptionApi, type PlanDto } from "./api";
import { EntitlementList, PlanCard } from "./PlanCard";
import { SubscriptionStatusPanel } from "./SubscriptionStatusPanel";
import {
  alertBillPaid,
  auditOperationLabel,
  canChangePlan,
  canRequestRenewalBill,
  daysLeftText,
  deriveStatusPanel,
  effectivePaymentMethod,
  invoiceStatusLabel,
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
  return (
    <span className="inline-flex items-center gap-2">
      <Button
        size="sm"
        variant="outline"
        className="min-h-touch"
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
        {state === "failed" ? "Copy did not work — please press and hold the number to copy it." : ""}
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

/** "Show more" paging driven by the backend totalCount (G5). */
function ShowMore({
  shown,
  total,
  hasMore,
  busy,
  onMore,
  what,
}: {
  shown: number;
  total: number;
  hasMore: boolean;
  busy: boolean;
  onMore: () => void;
  what: string;
}) {
  if (!hasMore) return null;
  return (
    <div className="mt-3 flex flex-wrap items-center gap-3">
      <Button variant="outline" disabled={busy} onClick={onMore}>
        {busy ? "Please wait…" : `Show more ${what}`}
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
  | { kind: "undo-cancel" }
  | { kind: "cancel" }
  | null;

export default function SubscriptionPage() {
  const queryClient = useQueryClient();
  const { can, isLoading: permissionsLoading } = usePermissions();
  const canManage = can("subscription.manage");
  const canSubmit = can("subscription.payments.submit");
  const canView = can("subscription.view");

  // Payments first: while one is waiting for checking, the page quietly
  // re-checks every 30s so approval appears without a revisit (G13) —
  // and only then, never as standing polling.
  const payments = useInfiniteQuery({
    queryKey: qk.subscriptionPayments,
    queryFn: ({ pageParam }) => subscriptionApi.payments(pageParam),
    initialPageParam: 1,
    getNextPageParam: (last, all) =>
      all.reduce((n, p) => n + p.items.length, 0) < last.totalCount ? last.page + 1 : undefined,
    refetchInterval: (query) =>
      query.state.data?.pages.some((p) => p.items.some((pay) => isPendingReview(pay.status)))
        ? 30_000
        : false,
  });
  const paymentItems = payments.data?.pages.flatMap((p) => p.items) ?? [];
  const paymentPending = paymentItems.some((p) => isPendingReview(p.status));
  const pollWhilePending = paymentPending ? 30_000 : false;

  const current = useQuery({
    queryKey: qk.subscriptionCurrent,
    queryFn: subscriptionApi.current,
    refetchInterval: pollWhilePending,
  });
  const noSubscription = current.isError && isNoCurrentSubscription(current.error);
  const sub = noSubscription ? null : (current.data ?? null);
  const status = sub ? subscriptionStatusName(sub.status) : "";

  const plans = useQuery({
    queryKey: qk.plans,
    queryFn: subscriptionApi.plans,
    // Only fetched where cards can actually be offered (G14).
    enabled: !current.isLoading && (noSubscription || (!!sub && canChangePlan(sub.status) && !sub.cancelAtUtc)),
  });
  const invoices = useInfiniteQuery({
    queryKey: qk.subscriptionInvoices,
    queryFn: ({ pageParam }) => subscriptionApi.invoices(pageParam),
    initialPageParam: 1,
    getNextPageParam: (last, all) =>
      all.reduce((n, p) => n + p.items.length, 0) < last.totalCount ? last.page + 1 : undefined,
    refetchInterval: pollWhilePending,
  });
  const instructions = useQuery({
    queryKey: qk.subscriptionInstructions,
    queryFn: subscriptionApi.instructions,
  });
  const alerts = useInfiniteQuery({
    queryKey: qk.subscriptionAlerts,
    queryFn: ({ pageParam }) => subscriptionApi.alerts(pageParam),
    initialPageParam: 1,
    getNextPageParam: (last, all) =>
      all.reduce((n, p) => n + p.items.length, 0) < last.totalCount ? last.page + 1 : undefined,
    refetchInterval: pollWhilePending,
  });
  const history = useInfiniteQuery({
    queryKey: qk.subscriptionHistory,
    queryFn: ({ pageParam }) => subscriptionApi.history(pageParam),
    initialPageParam: 1,
    getNextPageParam: (last, all) =>
      all.reduce((n, p) => n + p.items.length, 0) < last.totalCount ? last.page + 1 : undefined,
  });
  const [historyOpen, setHistoryOpen] = useState(false);
  const audit = useInfiniteQuery({
    queryKey: qk.subscriptionAudit,
    queryFn: ({ pageParam }) => subscriptionApi.audit(pageParam),
    initialPageParam: 1,
    getNextPageParam: (last, all) =>
      all.reduce((n, p) => n + p.items.length, 0) < last.totalCount ? last.page + 1 : undefined,
    // The activity list loads when History is opened, not on every visit.
    enabled: historyOpen,
  });

  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  /** One action at a time (G4): every action button disables while any
   *  action runs, so a double-tap can never send twice. */
  const [busy, setBusy] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<ConfirmState>(null);
  const [payForm, setPayForm] = useState({
    invoiceId: "",
    method: "BankTransfer",
    reference: "",
    remarks: "",
    paidDate: todayInputValue(),
  });
  const [proofUrl, setProofUrl] = useState<string | null>(null);
  const [startTrial, setStartTrial] = useState(true);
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
      // Prefix invalidation covers every section plus the shell gate's
      // ["subscription","current"] key, so the banner clears at once.
      await queryClient.invalidateQueries({ queryKey: ["subscription"] });
      return true;
    } catch (e) {
      setErr(problemMessage(e));
      return false;
    } finally {
      setBusy(null);
    }
  };

  // G8: never flash "ask the owner" / a missing pay form at a manager
  // while /access/me is still answering.
  if (current.isLoading || permissionsLoading) return <SkeletonPage />;

  const supportAvailable = Boolean(SUPPORT_CONTACT.phone || SUPPORT_CONTACT.whatsApp);
  const contactHref = SUPPORT_CONTACT.whatsApp
    ? `https://wa.me/${SUPPORT_CONTACT.whatsApp}`
    : SUPPORT_CONTACT.phone
      ? `tel:${SUPPORT_CONTACT.phone.replace(/\s/g, "")}`
      : null;

  if (current.isError && !noSubscription) {
    const panel = deriveStatusPanel({
      sub: null, loadError: true, canView, canManage, canSubmitPayment: canSubmit, supportAvailable,
    });
    return (
      <div>
        <PageHeader title="Plan & bills" subtitle="Your Dastarkhwan plan, what it includes, and your bills." />
        <SubscriptionStatusPanel panel={panel} contactHref={contactHref} onCta={() => void current.refetch()} />
        <ErrorState message={problemMessage(current.error)} onRetry={() => void current.refetch()} />
      </div>
    );
  }

  const invoiceItems = invoices.data?.pages.flatMap((p) => p.items) ?? [];
  const alertItems = alerts.data?.pages.flatMap((p) => p.items) ?? [];
  const historyItems = history.data?.pages.flatMap((p) => p.items) ?? [];
  const auditItems = audit.data?.pages.flatMap((p) => p.items) ?? [];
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
    payments: paymentItems,
    hasPayableBill: unpaidInvoices.length > 0,
    payableAmount: unpaidInvoices[0]
      ? { amount: Number(unpaidInvoices[0].outstanding), currency: unpaidInvoices[0].currency }
      : null,
    endedEpisode: noSubscription && (history.data?.pages[0]?.totalCount ?? 0) > 0,
    noPlansAvailable: plans.isSuccess ? purchasablePlans.length === 0 : null,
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
  const onPanelCta = (action: StatusPanelCtaAction) => {
    if (action === "retry") void current.refetch();
    else if (action === "choose-plan" || action === "view-plans") scrollTo(noSubscription ? "choose-plan" : "change-plan");
    else if (action === "how-to-pay" || action === "tell-again") scrollTo("how-to-pay");
    else if (action === "see-payment") scrollTo("payments");
    else if (action === "view-plan") scrollTo("your-plan");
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
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {allPlans.map((plan) => {
          const isCurrent = mode === "change" && !!sub && plan.id === sub.planId;
          const sameCycle = isCurrent && cycle === Number(sub?.billingCycle ?? 0);
          const isPendingTarget =
            mode === "change" && !!sub?.pendingPlanChangeStatus && plan.name === sub.pendingPlanName;
          const note =
            mode === "choose"
              ? plan.trialDays
                ? trialAlreadyUsed
                  ? "Your shop already had its free trial, so payment is due first."
                  : `Free for ${plan.trialDays} days first — no payment now.`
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
              onChoose={(p) => setConfirm(mode === "choose" ? { kind: "choose", plan: p } : { kind: "change", plan: p })}
            />
          );
        })}
      </div>
    );
  };

  const alertsSection = (
    <section className="mb-6 rounded-xl border border-warning/50 bg-warning/10 p-5" aria-label="Important messages">
      <h2 className="mb-2 flex items-center gap-2 font-semibold text-warning">
        <BellRing className="h-5 w-5" aria-hidden /> Important messages
      </h2>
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
                    {a.planName}: {money(a.amountDue, a.currency)} {paid ? "— this bill is now paid" : "due"}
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
              <summary className="flex min-h-touch cursor-pointer items-center text-sm font-medium">
                Earlier messages ({readAlerts.length})
              </summary>
              <ul className="mt-1 space-y-1 text-sm text-muted">
                {readAlerts.map((a) => (
                  <li key={a.id}>
                    {isGraceEndingAlert(a.kind) ? "Last chance to pay — " : ""}
                    {a.planName}: {money(a.amountDue, a.currency)} due
                    {a.invoiceNumber ? ` · Bill ${a.invoiceNumber}` : ""}
                    {a.graceEndsAtUtc ? ` · pay by ${formatDate(a.graceEndsAtUtc)}` : ""}
                    {` · ${formatDate(a.createdAtUtc)}`}
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
          <ShowMore
            shown={alertItems.length}
            total={alerts.data?.pages[0]?.totalCount ?? alertItems.length}
            hasMore={alerts.hasNextPage}
            busy={alerts.isFetchingNextPage}
            onMore={() => void alerts.fetchNextPage()}
            what="messages"
          />
        </>
      )}
    </section>
  );

  const choosePlanSection = (
    <section id="choose-plan" className="scroll-mt-20 rounded-xl border border-line bg-surface p-5" aria-label="Choose your plan">
      <h2 className="mb-2 text-lg font-semibold">Choose your plan</h2>
      <p className="mb-3 text-sm text-muted">
        Your shop does not have an active plan right now. Choose a plan below — if it starts with a
        free trial you can begin at once; otherwise we will make a bill, and your plan starts when
        we confirm your payment.
      </p>
      {canManage ? (
        <div className="space-y-3">
          {cycleToggle}
          {planCards("choose")}
          {allPlans.some((p) => p.trialDays) && !trialAlreadyUsed ? (
            <label className="flex min-h-touch items-center gap-2 text-sm">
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
          {historyItems.some((h) =>
            ["Pending", "Trialing", "Active", "PastDue", "Expired"].includes(subscriptionStatusName(h.status)),
          ) ? (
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
                    return "Your renewal bill is ready below — pay the exact amount on it and tell us, and we will confirm.";
                  })
                }
              >
                {busy === "renew" ? "Please wait…" : "Get my renewal bill"}
              </Button>
            </div>
          ) : null}
        </div>
      ) : (
        <p className="text-sm text-muted">Ask the shop owner to choose a plan — your job does not include managing the plan.</p>
      )}
    </section>
  );

  const planSection = sub ? (
    <section id="your-plan" className="scroll-mt-20 rounded-xl border border-line bg-surface p-5" aria-label="Your plan">
      <h2 className="mb-2 text-lg font-semibold">Your plan: {sub.planName}</h2>
      <dl className="space-y-1 text-base">
        <div className="flex flex-wrap items-center justify-between gap-x-3">
          <dt>Status</dt>
          <dd>
            <Badge tone={status === "Active" || status === "Trialing" ? "success" : status === "PastDue" || status === "Pending" ? "warning" : "danger"}>
              {subscriptionStatusLabel(sub.status)}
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
      {sub.pendingPlanChangeStatus ? (
        <div className="mt-4 rounded-lg bg-brand-soft/60 px-3 py-2 text-sm">
          <p>
            You asked to change to <strong>{sub.pendingPlanName ?? "another plan"}</strong> ({Number(sub.pendingBillingCycle ?? 0) === 1 ? "yearly" : "monthly"})
            at renewal{(sub.pendingChangeAtUtc ?? sub.currentPeriodEndsAtUtc) ? ` on ${formatDate(sub.pendingChangeAtUtc ?? sub.currentPeriodEndsAtUtc)}` : ""}. It will start then — never in the middle of a paid period.
          </p>
          {canManage ? (
            <Button
              variant="outline"
              className="mt-2"
              disabled={busy !== null}
              onClick={() => setConfirm({ kind: "withdraw" })}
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
            {canManage ? " Changed your mind? You can keep your plan." : " If you want to keep your shop running, please ask the shop owner."}
          </p>
          {canManage ? (
            <Button
              variant="outline"
              className="mt-2"
              disabled={busy !== null}
              onClick={() => setConfirm({ kind: "undo-cancel" })}
            >
              Keep my plan
            </Button>
          ) : null}
        </div>
      ) : null}
      {canManage && !sub.cancelAtUtc ? (
        <div className="mt-4 space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            {canRequestRenewalBill(sub.status) ? (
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
            <Button variant="ghost" disabled={busy !== null} onClick={() => setConfirm({ kind: "cancel" })}>
              Cancel my plan
            </Button>
          </div>
          {canRequestRenewalBill(sub.status) ? (
            <p className="text-sm text-muted">
              The renewal bill is priced at the plan&apos;s current price, which may differ from the
              price shown above. Nothing renews until the bill is paid and we confirm it.
            </p>
          ) : null}
        </div>
      ) : null}
    </section>
  ) : null;

  const changePlanSection =
    sub && canManage && canChangePlan(sub.status) && !sub.cancelAtUtc ? (
      <section id="change-plan" className="mt-4 scroll-mt-20 rounded-xl border border-line bg-surface p-5" aria-label="Change your plan">
        <h2 className="mb-2 text-lg font-semibold">Change your plan</h2>
        <p className="mb-3 text-sm text-muted">
          A change starts when your current paid time ends
          {(sub.pendingChangeAtUtc ?? sub.currentPeriodEndsAtUtc ?? sub.trialEndsAtUtc)
            ? ` — from ${formatDate(sub.pendingChangeAtUtc ?? sub.currentPeriodEndsAtUtc ?? sub.trialEndsAtUtc)}`
            : " — at your next renewal"}
          , never in the middle. There is no charge today. You can also keep the same plan and
          only change monthly/yearly.
        </p>
        {cycleToggle}
        {plans.isSuccess && purchasablePlans.length === 0 ? (
          <p className="mb-3 text-sm text-warning">No other plan can be chosen right now. Please contact Dastarkhwan if you need to change.</p>
        ) : null}
        {planCards("change")}
      </section>
    ) : null;

  const howToPaySection = (
    <section id="how-to-pay" className="scroll-mt-20 rounded-xl border border-line bg-surface p-5" aria-label="How to pay">
      <h2 className="mb-2 text-lg font-semibold">How to pay your bill</h2>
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
            <li key={i.id} className="rounded-lg bg-brand-soft/60 px-3 py-2 text-sm">
              <span className="font-semibold">{paymentMethodLabel(i.method)}</span> — {i.accountTitle}
              <span className="mt-1 flex flex-wrap items-center gap-2">
                <bdi className="break-all font-medium">{i.accountNumber}</bdi>
                <CopyButton value={i.accountNumber} label={`${paymentMethodLabel(i.method)} account number`} />
              </span>
              {i.instructions ? <span className="mt-1 block text-muted">{i.instructions}</span> : null}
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
          <p className="mb-3 text-sm text-muted">After you send the money, tell us here. We will check and confirm — your plan is not active until we confirm.</p>
          {invoices.isLoading ? <SectionSkeleton label="your bills" /> : null}
          <Field label="Which bill?" htmlFor="payInvoice">
            <Select id="payInvoice" value={payForm.invoiceId} disabled={busy !== null} onChange={(e) => setPayForm((f) => ({ ...f, invoiceId: e.target.value }))}>
              <option value="">Choose a bill…</option>
              {unpaidInvoices.map((i) => {
                const waiting = pendingInvoices.has(i.id);
                return (
                  <option key={i.id} value={i.id} disabled={waiting}>
                    Bill {i.number} — {money(i.outstanding, i.currency)} to pay{waiting ? " (waiting for checking)" : ""}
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
            <Field label="How did you pay?" htmlFor="payMethod">
              <Select id="payMethod" value={payMethod} disabled={busy !== null} onChange={(e) => setPayForm((f) => ({ ...f, method: e.target.value }))}>
                {offeredMethods.map((m) => (
                  <option key={m} value={m}>{paymentMethodLabel(m)}</option>
                ))}
              </Select>
            </Field>
            {/* S-6: the amount must equal the bill's exact outstanding, so it
                is filled from the bill and locked. */}
            <Field label="Amount to pay" htmlFor="payAmount" helper="This is the exact amount of the bill — please pay this amount.">
              <Input
                id="payAmount"
                readOnly
                value={selectedInvoice ? money(selectedInvoice.outstanding, selectedInvoice.currency) : ""}
                placeholder="Choose a bill first"
              />
            </Field>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Transaction reference" htmlFor="payRef" helper="The number your bank or app gave you." error={referenceError ?? undefined}>
              <Input id="payRef" maxLength={120} disabled={busy !== null} value={payForm.reference} onChange={(e) => setPayForm((f) => ({ ...f, reference: e.target.value }))} />
            </Field>
            <Field label="When did you pay?" htmlFor="payDate" error={dateError ?? undefined}>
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
          <Field label="Anything else?" htmlFor="payRemarks" optional>
            <Input id="payRemarks" maxLength={1000} disabled={busy !== null} value={payForm.remarks} onChange={(e) => setPayForm((f) => ({ ...f, remarks: e.target.value }))} />
          </Field>
          <div className="mb-4">
            <p className="mb-1 text-sm font-medium text-ink">
              Picture or PDF of your payment receipt <span className="font-normal text-muted">(optional — it helps us confirm faster)</span>
            </p>
            <ImageUpload id="payProof" purpose="payment-proof" value={proofUrl} onChange={setProofUrl} />
          </div>
          <Button
            className="w-full"
            disabled={busy !== null || !selectedInvoice || pendingInvoices.has(selectedInvoice.id) || !!paymentReferenceError(payForm.reference) || !!dateError}
            onClick={() => {
              if (!selectedInvoice) return;
              const invoice = selectedInvoice;
              void run("pay", async () => {
                await subscriptionApi.submitPayment({
                  invoiceId: invoice.id,
                  method: payMethod,
                  reference: payForm.reference.trim(),
                  paidAtUtc: paidAtUtcFromInput(payForm.paidDate),
                  amount: Number(invoice.outstanding),
                  remarks: payForm.remarks || null,
                  idempotencyKey: payKey.current,
                  proofUrl,
                });
                // S-6: reset everything so a second click cannot re-submit
                // into the one-pending-payment refusal.
                setPayForm({ invoiceId: "", method: "BankTransfer", reference: "", remarks: "", paidDate: todayInputValue() });
                setProofUrl(null);
                payKey.current = newIdempotencyKey();
                return "Sent for checking. We will confirm your payment soon — it is not confirmed yet.";
              });
            }}
          >
            {busy === "pay" ? "Please wait…" : "Tell us I paid"}
          </Button>
        </>
      )}
    </section>
  );

  const confirmConfig = (() => {
    if (!confirm) return null;
    if (confirm.kind === "choose") {
      const plan = confirm.plan;
      const price = planPriceForCycle(plan, cycle);
      const cycleWord = cycle === 1 ? "year" : "month";
      const trial = Boolean(plan.trialDays) && startTrial && !trialAlreadyUsed;
      return {
        title: `Start ${plan.name}?`,
        body: trial
          ? `${plan.name} is free for ${plan.trialDays} days first — no payment now. After that it is ${money(price, plan.currency)} every ${cycleWord}. Nothing is charged online; when payment is due you pay by bank transfer, JazzCash or Easypaisa and tell us here.`
          : plan.trialDays && trialAlreadyUsed
            ? `Your shop already had its free trial, so there is no trial this time. We will make a bill for ${money(price, plan.currency)} every ${cycleWord}. Pay the bill and tell us — ${plan.name} starts when we confirm your payment.`
            : `We will make a bill for ${money(price, plan.currency)} every ${cycleWord}. Pay the bill and tell us — ${plan.name} starts when we confirm your payment. Nothing is charged online.`,
        confirmLabel: "Start this plan",
        destructive: false,
        action: "choose",
        run: async (): Promise<string> => {
          const created = await subscriptionApi.choosePlan(String(plan.publishedVersionId), cycle, startTrial);
          const createdStatus = subscriptionStatusName(created.status);
          return createdStatus === "Trialing"
            ? `Your free trial of ${created.planName} has started${created.trialEndsAtUtc ? ` — it ends on ${formatDate(created.trialEndsAtUtc)}` : ""}.`
            : createdStatus === "Active"
              ? `Your ${created.planName} plan is active.`
              : created.trialAlreadyUsed
                ? `Plan chosen. Your shop already had its free trial, so there is no trial this time — pay the bill below and tell us, and your ${created.planName} plan starts when we confirm your payment.`
                : `Plan chosen. Pay the bill below and tell us — your ${created.planName} plan starts when we confirm your payment.`;
        },
      };
    }
    if (confirm.kind === "change") {
      const plan = confirm.plan;
      const price = planPriceForCycle(plan, cycle);
      const cycleWord = cycle === 1 ? "year" : "month";
      const from = sub?.pendingChangeAtUtc ?? sub?.currentPeriodEndsAtUtc ?? sub?.trialEndsAtUtc;
      return {
        title: `Change to ${plan.name}?`,
        body: `Your plan changes to ${plan.name} (${money(price, plan.currency)} every ${cycleWord}) from ${from ? formatDate(from) : "your next renewal"}. No charge today — ${sub?.planName ?? "your current plan"} stays your plan until then, and the new price starts at renewal.`,
        confirmLabel: "Save plan change",
        destructive: false,
        action: "change",
        run: async (): Promise<string> => {
          await subscriptionApi.planChange(String(plan.publishedVersionId), cycle, null);
          return `Plan change saved. ${plan.name} will start ${from ? `on ${formatDate(from)}` : "at your next renewal"} — no charge today.`;
        },
      };
    }
    if (confirm.kind === "withdraw") {
      return {
        title: "Keep your current plan?",
        body: `The change to ${sub?.pendingPlanName ?? "the other plan"} will be withdrawn. ${sub?.planName ?? "Your current plan"} stays your plan, just as it is now.`,
        confirmLabel: "Yes, keep my current plan",
        destructive: false,
        action: "withdraw",
        run: async (): Promise<string> => {
          await subscriptionApi.withdrawPlanChange();
          return `Done — the plan change is withdrawn. ${sub?.planName ?? "Your current plan"} stays your plan.`;
        },
      };
    }
    if (confirm.kind === "undo-cancel") {
      return {
        title: "Keep your plan?",
        body: `Your plan will no longer cancel${sub?.cancelAtUtc ? ` on ${formatDate(sub.cancelAtUtc)}` : ""}. ${sub?.planName ?? "Your plan"} stays on as normal.`,
        confirmLabel: "Yes, keep my plan",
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
          ? "This plan has not started because it is not paid yet. Cancelling ends it straight away and cancels its bill — nothing is due. You can choose a plan again whenever you are ready."
          : status === "Trialing"
            ? `Your free trial will end on ${formatDate(sub?.trialEndsAtUtc ?? sub?.currentPeriodEndsAtUtc)} and will not turn into a paid plan. Your shop will stop taking orders after that.`
            : status === "PastDue"
              ? `Your plan will end on ${formatDate(sub?.currentPeriodEndsAtUtc)}. The bill that is already due still has to be paid. Your shop will stop taking orders after that date.`
              : status === "Suspended"
                ? `Your plan is paused. Cancelling sets it to end on ${formatDate(sub?.currentPeriodEndsAtUtc)} instead of restarting.`
                : `Your plan will end when your current paid time ends${sub?.currentPeriodEndsAtUtc ? ` on ${formatDate(sub.currentPeriodEndsAtUtc)}` : ""}. Your shop will stop taking orders after that.`,
      confirmLabel: "Yes, cancel my plan",
      destructive: true,
      action: "cancel",
      run: async (): Promise<string> => {
        await subscriptionApi.cancel(null);
        return status === "Pending"
          ? "Cancelled. The plan and its bill are closed — nothing is due."
          : "Cancellation saved — the end date is shown on your plan above.";
      },
    };
  })();

  return (
    <div>
      <PageHeader title="Plan & bills" subtitle="Your Dastarkhwan plan, what it includes, and your bills." />
      {msg ? <div className="mb-4"><SuccessNote>{msg}</SuccessNote></div> : null}
      {err ? <div className="mb-4"><ErrorState message={err} /></div> : null}
      {panelSettling ? (
        <div role="status" aria-label="Loading your plan status" className="mb-4 rounded-xl border border-line bg-surface p-5">
          <Skeleton className="h-6 w-1/2" />
          <Skeleton className="mt-2 h-5 w-3/4" />
        </div>
      ) : (
        <SubscriptionStatusPanel panel={panel} contactHref={contactHref} onCta={onPanelCta} />
      )}
      {alerts.isLoading || alerts.isError || alertItems.length > 0 ? alertsSection : null}

      {sub ? (
        <>
          <div className="grid gap-4 lg:grid-cols-2">
            {planSection}
            {howToPaySection}
          </div>
          {changePlanSection}
        </>
      ) : (
        <div className="space-y-4">
          {choosePlanSection}
          {howToPaySection}
        </div>
      )}

      <section className="mt-6 rounded-xl border border-line bg-surface p-5" aria-label="Bills">
        <h2 className="mb-3 text-lg font-semibold">Bills</h2>
        {invoices.isLoading ? (
          <SectionSkeleton label="bills" />
        ) : invoices.isError ? (
          <ErrorState message={problemMessage(invoices.error)} onRetry={() => void invoices.refetch()} />
        ) : invoiceItems.length === 0 ? (
          <EmptyState title="No bills yet" />
        ) : (
          <>
            <ul className="divide-y divide-line">
              {invoiceItems.map((i) => (
                <li key={i.id} className="py-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="min-w-0 break-words">
                      Bill <bdi className="font-semibold">{i.number}</bdi>{" "}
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
              shown={invoiceItems.length}
              total={invoices.data?.pages[0]?.totalCount ?? invoiceItems.length}
              hasMore={invoices.hasNextPage}
              busy={invoices.isFetchingNextPage}
              onMore={() => void invoices.fetchNextPage()}
              what="bills"
            />
          </>
        )}
      </section>

      <section id="payments" className="mt-6 scroll-mt-20 rounded-xl border border-line bg-surface p-5" aria-label="Payments you told us about">
        <h2 className="mb-3 text-lg font-semibold">Payments</h2>
        {payments.isLoading ? (
          <SectionSkeleton label="payments" />
        ) : payments.isError ? (
          <ErrorState message={problemMessage(payments.error)} onRetry={() => void payments.refetch()} />
        ) : paymentItems.length === 0 ? (
          <p className="text-sm text-muted">None yet.</p>
        ) : (
          <>
            <ul className="divide-y divide-line">
              {paymentItems.map((p) => (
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
                        <a
                          className="inline-flex min-h-touch items-center font-medium text-brand underline"
                          href={p.proofUrl}
                          target="_blank"
                          rel="noreferrer"
                        >
                          See receipt (picture or PDF)
                        </a>
                      ) : null}
                    </span>
                    <Badge tone={paymentStatusLabel(p.status) === "Confirmed" ? "success" : isRejected(p.status) ? "danger" : "warning"}>
                      {paymentStatusLabel(p.status)}
                    </Badge>
                  </div>
                  {isRejected(p.status) && p.rejectionReason ? (
                    <p className="mt-1 text-danger">Why it was not accepted: {p.rejectionReason}. Please check and tell us again.</p>
                  ) : null}
                </li>
              ))}
            </ul>
            <ShowMore
              shown={paymentItems.length}
              total={payments.data?.pages[0]?.totalCount ?? paymentItems.length}
              hasMore={payments.hasNextPage}
              busy={payments.isFetchingNextPage}
              onMore={() => void payments.fetchNextPage()}
              what="payments"
            />
          </>
        )}
      </section>

      {/* G11: one collapsed History — past plan episodes and what happened,
          in plain words. No "audit" jargon; a backend reason is labelled
          as a note from our team. */}
      <section className="mt-6 rounded-xl border border-line bg-surface p-5" aria-label="History">
        <details
          onToggle={(e) => setHistoryOpen((e.target as HTMLDetailsElement).open)}
        >
          <summary className="flex min-h-touch cursor-pointer items-center text-lg font-semibold">
            History
          </summary>
          <p className="mb-3 text-sm text-muted">Your past plans, and everything recorded about your plan — payments checked, changes made, and when.</p>
          <h3 className="mb-2 font-semibold">Past plans</h3>
          {history.isLoading ? (
            <SectionSkeleton label="past plans" />
          ) : history.isError ? (
            <ErrorState message={problemMessage(history.error)} onRetry={() => void history.refetch()} />
          ) : historyItems.length === 0 ? (
            <p className="text-sm text-muted">Nothing yet.</p>
          ) : (
            <>
              <ul className="space-y-1 text-sm text-muted">
                {historyItems.map((h) => (
                  <li key={h.id} className="break-words">
                    <span className="font-medium text-ink">{h.planName}</span> — {subscriptionStatusLabel(h.status)} ·{" "}
                    {formatDate(h.startsAtUtc)}
                    {h.currentPeriodEndsAtUtc ? ` – ${formatDate(h.currentPeriodEndsAtUtc)}` : ""} ·{" "}
                    {money(h.agreedPrice, h.currency)} {Number(h.billingCycle) === 1 ? "per year" : "per month"}
                  </li>
                ))}
              </ul>
              <ShowMore
                shown={historyItems.length}
                total={history.data?.pages[0]?.totalCount ?? historyItems.length}
                hasMore={history.hasNextPage}
                busy={history.isFetchingNextPage}
                onMore={() => void history.fetchNextPage()}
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
                {auditItems.map((a) => (
                  <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                    <span className="min-w-0 break-words">
                      <span className="font-medium text-ink">{auditOperationLabel(a.operation)}</span>
                      {a.reason ? <span className="block text-muted">Note from our team: {a.reason}</span> : null}
                    </span>
                    <span className="text-muted">{formatDate(a.occurredAtUtc)}</span>
                  </li>
                ))}
              </ul>
              <ShowMore
                shown={auditItems.length}
                total={audit.data?.pages[0]?.totalCount ?? auditItems.length}
                hasMore={audit.hasNextPage}
                busy={audit.isFetchingNextPage}
                onMore={() => void audit.fetchNextPage()}
                what="history"
              />
            </>
          )}
        </details>
      </section>

      {supportAvailable ? (
        <p className="mt-6 flex flex-wrap items-center gap-x-2 text-sm text-muted">
          Need help with your plan or a bill?
          {SUPPORT_CONTACT.phone ? (
            <a className="inline-flex min-h-touch items-center font-semibold text-brand underline" href={`tel:${SUPPORT_CONTACT.phone.replace(/\s/g, "")}`}>
              Call <bdi>{SUPPORT_CONTACT.phone}</bdi>
            </a>
          ) : null}
          {SUPPORT_CONTACT.whatsApp ? (
            <a
              className="inline-flex min-h-touch items-center font-semibold text-brand underline"
              href={`https://wa.me/${SUPPORT_CONTACT.whatsApp}`}
              target="_blank"
              rel="noreferrer"
            >
              WhatsApp us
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
            if (!busy) setConfirm(null);
          }}
          onConfirm={() => {
            void (async () => {
              const ok = await run(confirmConfig.action, confirmConfig.run);
              if (ok) setConfirm(null);
            })();
          }}
        />
      ) : null}
    </div>
  );
}
