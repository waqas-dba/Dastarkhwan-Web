import { useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { BellRing, CheckCircle2, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { Badge, SkeletonPage } from "@/components/ui/misc";
import { Field, PageHeader, ErrorState, EmptyState, SuccessNote, ConfirmDialog, problemMessage } from "@/components/shared";
import { formatDate } from "@/lib/format";
import { newIdempotencyKey } from "@/lib/idempotency";
import { usePermissions } from "@/lib/auth/useSession";
import { ImageUpload } from "@/features/media/ImageUpload";
import { subscriptionApi } from "./api";
import { entitlementView, type Entitlement } from "./entitlements";
import {
  alertBillPaid,
  auditOperationLabel,
  canChangePlan,
  canRequestRenewalBill,
  daysLeftText,
  effectivePaymentMethod,
  invoiceStatusLabel,
  isGraceEndingAlert,
  isPayableInvoice,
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
} from "./model";

function EntitlementState({ e }: { e: Entitlement }) {
  const view = entitlementView(e);
  const state =
    view.state === "unlimited" || view.state === "included" ? (
      <Badge tone="success"><CheckCircle2 className="h-3.5 w-3.5" aria-hidden /> {view.text}</Badge>
    ) : view.state === "not-included" ? (
      <Badge tone="neutral"><XCircle className="h-3.5 w-3.5" aria-hidden /> {view.text}</Badge>
    ) : view.state === "limit" ? (
      <Badge tone="info">{view.text}</Badge>
    ) : (
      <Badge tone="warning">{view.text}</Badge>
    );
  return (
    <li className="flex flex-wrap items-center justify-between gap-2 py-1.5">
      <span className="min-w-0 break-words">
        {view.label}
        {view.isOverride ? (
          <span className="block text-xs text-muted">Set for your shop by our team — not part of the plan itself</span>
        ) : null}
      </span>
      {state}
    </li>
  );
}

export default function SubscriptionPage() {
  const queryClient = useQueryClient();
  const { can } = usePermissions();
  const current = useQuery({ queryKey: ["subscription", "current"], queryFn: subscriptionApi.current });
  const plans = useQuery({ queryKey: ["subscription", "plans"], queryFn: subscriptionApi.plans });
  const invoices = useQuery({ queryKey: ["subscription", "invoices"], queryFn: subscriptionApi.invoices });
  const payments = useQuery({ queryKey: ["subscription", "payments"], queryFn: subscriptionApi.payments });
  const instructions = useQuery({ queryKey: ["subscription", "instructions"], queryFn: subscriptionApi.instructions });
  const alerts = useQuery({ queryKey: ["subscription", "alerts"], queryFn: subscriptionApi.alerts });
  const history = useQuery({ queryKey: ["subscription", "history"], queryFn: subscriptionApi.history });
  const audit = useQuery({ queryKey: ["subscription", "audit"], queryFn: subscriptionApi.audit });
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [payForm, setPayForm] = useState({
    invoiceId: "",
    method: "BankTransfer",
    reference: "",
    remarks: "",
    paidDate: todayInputValue(),
  });
  const [proofUrl, setProofUrl] = useState<string | null>(null);
  const [changePlanId, setChangePlanId] = useState("");
  const [choosePlanId, setChoosePlanId] = useState("");
  const [startTrial, setStartTrial] = useState(true);
  const [cycle, setCycle] = useState("0");
  const [cancelOpen, setCancelOpen] = useState(false);
  const payKey = useRef<string>(newIdempotencyKey());

  const run = async (fn: () => Promise<unknown>, ok: string): Promise<boolean> => {
    setErr(null);
    setMsg(null);
    try {
      await fn();
      setMsg(ok);
      await queryClient.invalidateQueries({ queryKey: ["subscription"] });
      return true;
    } catch (e) {
      setErr(problemMessage(e));
      return false;
    }
  };

  if (current.isLoading) return <SkeletonPage />;
  // S-1: 404 = no current subscription (never subscribed, Expired or
  // Cancelled) — a plan-picker state with bills/payments still visible,
  // not an error dead end. Other failures keep the error + retry.
  const noSubscription = current.isError && isNoCurrentSubscription(current.error);
  if (current.isError && !noSubscription)
    return (
      <div>
        <PageHeader title="Plan & bills" />
        <ErrorState message={problemMessage(current.error)} onRetry={() => void current.refetch()} />
      </div>
    );
  const sub = noSubscription ? null : (current.data ?? null);
  const status = sub ? subscriptionStatusName(sub.status) : "";
  const allAlerts = alerts.data?.items ?? [];
  const unreadAlerts = allAlerts.filter((a) => !a.isRead);
  const readAlerts = allAlerts.filter((a) => a.isRead);
  const unpaidInvoices = (invoices.data?.items ?? []).filter(isPayableInvoice);
  const pendingInvoices = pendingReviewInvoiceIds(payments.data?.items ?? []);
  const selectedInvoice = unpaidInvoices.find((i) => i.id === payForm.invoiceId) ?? null;
  const purchasablePlans = (plans.data ?? []).filter((p) => p.publishedVersionId);
  const cycleNum = Number(cycle);
  const minPaidDate = todayInputValue(new Date(Date.now() - 364 * 86_400_000));
  const offeredMethods = (() => {
    const offered = (instructions.data ?? [])
      .filter((i) => i.active && ["BankTransfer", "JazzCash", "Easypaisa"].includes(i.method))
      .map((i) => i.method);
    return offered.length > 0 ? [...new Set(offered)] : ["BankTransfer", "JazzCash", "Easypaisa"];
  })();
  const payMethod = effectivePaymentMethod(payForm.method, offeredMethods);
  const referenceError = payForm.reference ? paymentReferenceError(payForm.reference) : null;
  const dateError = paidDateError(payForm.paidDate);
  const chosenPlan = purchasablePlans.find((pl) => String(pl.publishedVersionId) === choosePlanId) ?? null;
  const changePlan = purchasablePlans.find((pl) => String(pl.publishedVersionId) === changePlanId) ?? null;
  const samePlanSameCycle =
    !!sub && !!changePlan && changePlan.publishedVersionId === sub.planVersionId && cycleNum === Number(sub.billingCycle);

  const planOptions = (excludePlanId?: string) =>
    purchasablePlans
      .filter((p) => p.id !== excludePlanId)
      .map((p) => {
        const price = planPriceForCycle(p, cycleNum);
        return (
          <option key={p.id} value={String(p.publishedVersionId)}>
            {p.name}
            {price != null ? ` — ${money(price, p.currency)}/${cycleNum === 1 ? "year" : "month"}` : ""}
            {p.trialDays ? ` · ${p.trialDays} days free trial` : ""}
          </option>
        );
      });

  const planIncludes = (plan: (typeof purchasablePlans)[number] | null) =>
    plan ? (
      <div className="rounded-lg bg-brand-soft/60 px-3 py-2">
        <p className="text-sm font-medium">What {plan.name} includes</p>
        {(plan.entitlements ?? []).length === 0 ? (
          <p className="text-sm text-muted">The feature list for this plan is not set up yet — please ask Dastarkhwan before choosing it.</p>
        ) : (
          <ul className="divide-y divide-line">
            {(plan.entitlements ?? []).map((e) => (
              <EntitlementState key={e.featureKey} e={e} />
            ))}
          </ul>
        )}
      </div>
    ) : null;

  const alertsSection = unreadAlerts.length > 0 || readAlerts.length > 0 ? (
    <section className="mb-6 rounded-xl border border-warning/50 bg-warning/10 p-5" aria-label="Important messages">
      <h2 className="mb-2 flex items-center gap-2 font-semibold text-warning">
        <BellRing className="h-5 w-5" aria-hidden /> Important messages
      </h2>
      <ul className="space-y-2">
        {unreadAlerts.map((a) => {
          const paid = alertBillPaid(a, invoices.data?.items ?? []);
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
              <Button size="sm" variant="outline" onClick={() => void run(() => subscriptionApi.markAlertRead(a.id), "Marked as read.")}>
                Mark as read
              </Button>
            </li>
          );
        })}
      </ul>
      {readAlerts.length > 0 ? (
        <details className="mt-3">
          <summary className="cursor-pointer text-sm font-medium">Earlier messages ({readAlerts.length})</summary>
          <ul className="mt-2 space-y-1 text-sm text-muted">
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
    </section>
  ) : null;

  const choosePlanSection = (
    <section className="rounded-xl border border-line bg-surface p-5" aria-label="Choose your plan">
      <h2 className="mb-2 text-lg font-semibold">Choose your plan</h2>
      <p className="mb-3 text-sm text-muted">
        Your shop does not have an active plan right now. Choose a plan below — if it starts with a
        free trial you can begin at once; otherwise we will make a bill, and your plan starts when
        we confirm your payment.
      </p>
      {plans.isError ? (
        <div className="mb-3"><ErrorState message={problemMessage(plans.error)} onRetry={() => void plans.refetch()} /></div>
      ) : null}
      {can("subscription.manage") ? (
        <div className="space-y-3">
          {!plans.isLoading && purchasablePlans.length === 0 && !plans.isError ? (
            <p className="text-sm text-warning">
              No plan can be chosen right now — plans may still be getting ready. Please contact
              Dastarkhwan and we will set your shop up.
            </p>
          ) : null}
          <Field label="Plan" htmlFor="choosePlan">
            <div className="flex flex-wrap gap-2">
              <Select id="choosePlan" value={choosePlanId} onChange={(e) => setChoosePlanId(e.target.value)} className="max-w-[280px]">
                <option value="">Choose a plan…</option>
                {planOptions()}
              </Select>
              <Select aria-label="Billing period" value={cycle} onChange={(e) => setCycle(e.target.value)} className="max-w-[150px]">
                <option value="0">Monthly</option>
                <option value="1">Yearly</option>
              </Select>
            </div>
          </Field>
          {planIncludes(chosenPlan)}
          {chosenPlan?.trialDays ? (
            <label className="flex min-h-touch items-center gap-2 text-sm">
              <input
                type="checkbox"
                className="h-5 w-5"
                checked={startTrial}
                onChange={(e) => setStartTrial(e.target.checked)}
              />
              Start with a free trial (once per shop — if your shop already had one, the first bill is made straight away)
            </label>
          ) : null}
          <Button
            disabled={!choosePlanId}
            onClick={() => {
              void (async () => {
                setErr(null);
                setMsg(null);
                try {
                  const created = await subscriptionApi.choosePlan(choosePlanId, cycleNum, startTrial);
                  const createdStatus = subscriptionStatusName(created.status);
                  setMsg(
                    createdStatus === "Trialing"
                      ? `Your free trial of ${created.planName} has started${created.trialEndsAtUtc ? ` — it ends on ${formatDate(created.trialEndsAtUtc)}` : ""}.`
                      : createdStatus === "Active"
                        ? `Your ${created.planName} plan is active.`
                        : created.trialAlreadyUsed
                          ? `Plan chosen. Your shop already had its free trial, so there is no trial this time — pay the bill below and tell us, and your ${created.planName} plan starts when we confirm your payment.`
                          : `Plan chosen. Pay the bill below and tell us — your ${created.planName} plan starts when we confirm your payment.`,
                  );
                  await queryClient.invalidateQueries({ queryKey: ["subscription"] });
                } catch (e) {
                  setErr(problemMessage(e));
                }
              })();
            }}
          >
            Start this plan
          </Button>
          {(history.data?.items ?? []).some((h) =>
            ["Pending", "Trialing", "Active", "PastDue", "Expired"].includes(subscriptionStatusName(h.status)),
          ) ? (
          <div className="border-t border-line pt-3">
            <p className="mb-2 text-sm text-muted">
              Had a plan before that ended? You can get a renewal bill for it instead. The bill is
              priced at the plan&apos;s current price.
            </p>
            <Button
              variant="outline"
              onClick={() =>
                void run(
                  () => subscriptionApi.renew(),
                  "Your renewal bill is ready below — pay the exact amount on it and tell us, and we will confirm.",
                )
              }
            >
              Get my renewal bill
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
    <section className="rounded-xl border border-line bg-surface p-5" aria-label="Your plan">
      <h2 className="mb-2 text-lg font-semibold">Your plan: {sub.planName}</h2>
      <dl className="space-y-1 text-base">
        <div className="flex justify-between">
          <dt>Status</dt>
          <dd>
            <Badge tone={status === "Active" || status === "Trialing" ? "success" : status === "PastDue" || status === "Pending" ? "warning" : "danger"}>
              {subscriptionStatusLabel(sub.status)}
            </Badge>
          </dd>
        </div>
        <div className="flex justify-between">
          <dt>Price</dt>
          <dd>{money(sub.agreedPrice, sub.currency)} {Number(sub.billingCycle) === 1 ? "per year" : "per month"}</dd>
        </div>
        {/* S-4: period-end means different things per status. Trial: it IS
            the trial end. PastDue: grace (inside the new period) is the real
            deadline. Only Active is honestly "Paid until". */}
        {status === "Trialing" ? (
          <div className="flex justify-between">
            <dt>Free trial ends</dt>
            <dd>{formatDate(sub.trialEndsAtUtc ?? sub.currentPeriodEndsAtUtc)}</dd>
          </div>
        ) : status === "PastDue" ? (
          <>
            {sub.graceEndsAtUtc ? (
              <div className="flex justify-between font-semibold">
                <dt>Pay by</dt>
                <dd>{formatDate(sub.graceEndsAtUtc)}</dd>
              </div>
            ) : null}
            {sub.currentPeriodEndsAtUtc ? (
              <div className="flex justify-between">
                <dt>Current period ends</dt>
                <dd>{formatDate(sub.currentPeriodEndsAtUtc)}</dd>
              </div>
            ) : null}
          </>
        ) : (
          <>
            {sub.trialEndsAtUtc && status === "Pending" ? (
              <div className="flex justify-between"><dt>Free trial ends</dt><dd>{formatDate(sub.trialEndsAtUtc)}</dd></div>
            ) : null}
            {sub.currentPeriodEndsAtUtc ? (
              <div className="flex justify-between">
                <dt>{status === "Active" ? "Paid until" : "Current period ends"}</dt>
                <dd>{formatDate(sub.currentPeriodEndsAtUtc)}</dd>
              </div>
            ) : null}
          </>
        )}
        {sub.cancelAtUtc ? <div className="flex justify-between"><dt>Cancels on</dt><dd>{formatDate(sub.cancelAtUtc)}</dd></div> : null}
        {status === "Pending" && sub.trialAlreadyUsed ? (
          <p className="pt-1 text-sm text-warning">
            Your shop already had its free trial, so this plan has no trial — it starts when we
            confirm your payment.
          </p>
        ) : null}
        {sub.graceExtensionDays > 0 ? (
          <div className="flex justify-between"><dt>Extra time to pay granted</dt><dd>+{sub.graceExtensionDays} days</dd></div>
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
        <ul className="divide-y divide-line">
          {(sub.entitlements ?? []).map((e) => (
            <EntitlementState key={e.featureKey} e={e} />
          ))}
        </ul>
      )}
      {sub.pendingPlanChangeStatus ? (
        <p className="mt-4 rounded-lg bg-brand-soft/60 px-3 py-2 text-sm">
          You asked to change to <strong>{sub.pendingPlanName ?? "another plan"}</strong> ({Number(sub.pendingBillingCycle ?? 0) === 1 ? "yearly" : "monthly"})
          at renewal{(sub.pendingChangeAtUtc ?? sub.currentPeriodEndsAtUtc) ? ` on ${formatDate(sub.pendingChangeAtUtc ?? sub.currentPeriodEndsAtUtc)}` : ""}. It will start then — never in the middle of a paid period.
        </p>
      ) : null}
      {can("subscription.manage") && sub.cancelAtUtc ? (
        <p className="mt-4 text-sm text-muted">
          This plan is set to end on {formatDate(sub.cancelAtUtc)}. Renewing or changing it is
          closed — if you want to keep your shop running, please contact Dastarkhwan before that date.
        </p>
      ) : null}
      {can("subscription.manage") && !sub.cancelAtUtc ? (
        <div className="mt-4 space-y-3">
          {canChangePlan(sub.status) && !plans.isLoading && purchasablePlans.length === 0 && !plans.isError ? (
            <p className="text-sm text-warning">No other plan can be chosen right now. Please contact Dastarkhwan if you need to change.</p>
          ) : null}
          {canChangePlan(sub.status) ? (
            <Field label="Change to another plan" htmlFor="planChange" helper="The change starts when your current paid time ends — never in the middle. You can also keep the same plan and only change monthly/yearly.">
              <div className="flex flex-wrap gap-2">
                <Select id="planChange" value={changePlanId} onChange={(e) => setChangePlanId(e.target.value)} className="max-w-[240px]">
                  <option value="">Choose a plan…</option>
                  {planOptions()}
                </Select>
                <Select aria-label="Billing period" value={cycle} onChange={(e) => setCycle(e.target.value)} className="max-w-[150px]">
                  <option value="0">Monthly</option>
                  <option value="1">Yearly</option>
                </Select>
                <Button
                  variant="outline"
                  disabled={!changePlanId || samePlanSameCycle}
                  onClick={() => {
                    void run(
                      () => subscriptionApi.planChange(changePlanId, cycleNum, null),
                      "Plan change saved. It will start at your next renewal.",
                    );
                  }}
                >
                  Save plan change
                </Button>
              </div>
              {samePlanSameCycle ? (
                <p className="mt-1 text-sm text-muted">That is the plan and billing period you already have — nothing to change.</p>
              ) : null}
              <div className="mt-2">{planIncludes(changePlan)}</div>
            </Field>
          ) : null}
          <div className="flex flex-wrap items-center gap-2">
            {canRequestRenewalBill(sub.status) ? (
              <Button
                variant="outline"
                onClick={() =>
                  void run(
                    () => subscriptionApi.renew(),
                    "Your renewal bill is ready below — pay the exact amount on it and tell us, and we will confirm.",
                  )
                }
              >
                Get my renewal bill
              </Button>
            ) : null}
            {!sub.cancelAtUtc ? (
              <Button variant="ghost" onClick={() => setCancelOpen(true)}>
                Cancel my plan
              </Button>
            ) : null}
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

  const howToPaySection = (
    <section className="rounded-xl border border-line bg-surface p-5" aria-label="How to pay">
      <h2 className="mb-2 text-lg font-semibold">How to pay your bill</h2>
      {(instructions.data ?? []).filter((i) => i.active).length === 0 ? (
        <p className="text-sm text-muted">Payment details are not available right now. Please contact Dastarkhwan.</p>
      ) : (
        <ul className="mb-4 space-y-2">
          {(instructions.data ?? []).filter((i) => i.active).map((i) => (
            <li key={i.id} className="rounded-lg bg-brand-soft/60 px-3 py-2 text-sm">
              <span className="font-semibold">{paymentMethodLabel(i.method)}</span> — {i.accountTitle} · <bdi className="break-all">{i.accountNumber}</bdi>
              {i.instructions ? <span className="block text-muted">{i.instructions}</span> : null}
            </li>
          ))}
        </ul>
      )}
      {/* S-2: Cash is recorded by our team, never tenant-submitted. */}
      <p className="mb-4 text-sm text-muted">
        Paying cash in person? Our team will record it for you — you don&apos;t need to tell us here.
      </p>
      {can("subscription.payments.submit") ? (
        <>
          <h3 className="mb-2 font-semibold">I have paid — tell us</h3>
          <p className="mb-3 text-sm text-muted">After you send the money, tell us here. We will check and confirm — your plan is not active until we confirm.</p>
          <Field label="Which bill?" htmlFor="payInvoice">
            <Select id="payInvoice" value={payForm.invoiceId} onChange={(e) => setPayForm((f) => ({ ...f, invoiceId: e.target.value }))}>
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
              <Select id="payMethod" value={payMethod} onChange={(e) => setPayForm((f) => ({ ...f, method: e.target.value }))}>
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
              <Input id="payRef" maxLength={120} value={payForm.reference} onChange={(e) => setPayForm((f) => ({ ...f, reference: e.target.value }))} />
            </Field>
            <Field label="When did you pay?" htmlFor="payDate" error={dateError ?? undefined}>
              <Input
                id="payDate"
                type="date"
                max={todayInputValue()}
                min={minPaidDate}
                value={payForm.paidDate}
                onChange={(e) => setPayForm((f) => ({ ...f, paidDate: e.target.value }))}
              />
            </Field>
          </div>
          <Field label="Anything else?" htmlFor="payRemarks" optional>
            <Input id="payRemarks" maxLength={1000} value={payForm.remarks} onChange={(e) => setPayForm((f) => ({ ...f, remarks: e.target.value }))} />
          </Field>
          <div className="mb-4">
            <p className="mb-1 text-sm font-medium text-ink">
              Picture of your payment receipt <span className="font-normal text-muted">(optional — it helps us confirm faster)</span>
            </p>
            <ImageUpload id="payProof" purpose="payment-proof" value={proofUrl} onChange={setProofUrl} />
          </div>
          <Button
            className="w-full"
            disabled={!selectedInvoice || pendingInvoices.has(selectedInvoice.id) || !!paymentReferenceError(payForm.reference) || !!dateError}
            onClick={() => {
              if (!selectedInvoice) return;
              const invoice = selectedInvoice;
              void run(async () => {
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
              }, "Sent for checking. We will confirm your payment soon — it is not confirmed yet.");
            }}
          >
            Tell us I paid
          </Button>
        </>
      ) : null}
    </section>
  );

  return (
    <div>
      <PageHeader title="Plan & bills" subtitle="Your Dastarkhwan plan, what it includes, and your bills." />
      {msg ? <div className="mb-4"><SuccessNote>{msg}</SuccessNote></div> : null}
      {err ? <div className="mb-4"><ErrorState message={err} /></div> : null}
      {alertsSection}

      <div className="grid gap-4 lg:grid-cols-2">
        {sub ? planSection : choosePlanSection}
        {howToPaySection}
      </div>

      <section className="mt-6 rounded-xl border border-line bg-surface p-5" aria-label="Bills">
        <h2 className="mb-3 text-lg font-semibold">Bills</h2>
        {invoices.isError ? <ErrorState message={problemMessage(invoices.error)} onRetry={() => void invoices.refetch()} /> : null}
        {(invoices.data?.items ?? []).length === 0 && !invoices.isError ? <EmptyState title="No bills yet" /> : null}
        <ul className="divide-y divide-line">
          {(invoices.data?.items ?? []).map((i) => (
            <li key={i.id} className="py-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span>
                  Bill <bdi className="font-semibold">{i.number}</bdi>{" "}
                  <span className="text-sm text-muted">{formatDate(i.periodStartUtc)} – {formatDate(i.periodEndUtc)} · bill due {formatDate(i.dueAtUtc)}</span>
                </span>
                <span className="flex items-center gap-2">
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
                    <li key={idx} className="flex justify-between gap-2">
                      <span>{l.description}{l.quantity !== 1 ? ` × ${l.quantity}` : ""}</span>
                      <bdi>{money(l.amount, i.currency)}</bdi>
                    </li>
                  ))}
                </ul>
              ) : null}
            </li>
          ))}
        </ul>
      </section>

      <section className="mt-6 rounded-xl border border-line bg-surface p-5" aria-label="Payments you told us about">
        <h2 className="mb-3 text-lg font-semibold">Payments</h2>
        {payments.isError ? <ErrorState message={problemMessage(payments.error)} onRetry={() => void payments.refetch()} /> : null}
        {(payments.data?.items ?? []).length === 0 && !payments.isError ? <p className="text-sm text-muted">None yet.</p> : null}
        <ul className="divide-y divide-line">
          {(payments.data?.items ?? []).map((p) => (
            <li key={p.id} className="py-2 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="min-w-0 break-words">
                  {money(p.amount, p.currency)} · {paymentMethodLabel(p.method)} · Ref <bdi className="break-all">{p.reference}</bdi> · {formatDate(p.submittedAtUtc)}
                  {isPlatformRecorded(p.source) ? (
                    <span className="block text-muted">Cash recorded by our team</span>
                  ) : null}
                  {p.proofUrl ? (
                    <>
                      {" · "}
                      <a className="underline" href={p.proofUrl} target="_blank" rel="noreferrer">
                        See receipt picture
                      </a>
                    </>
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
      </section>

      <section className="mt-6 rounded-xl border border-line bg-surface p-5" aria-label="Plan history">
        <h2 className="mb-3 text-lg font-semibold">Plan history</h2>
        {history.isError ? <ErrorState message={problemMessage(history.error)} onRetry={() => void history.refetch()} /> : null}
        <ul className="space-y-1 text-sm text-muted">
          {(history.data?.items ?? []).map((h) => (
            <li key={h.id}>
              <span className="font-medium text-ink">{h.planName}</span> — {subscriptionStatusLabel(h.status)} ·{" "}
              {formatDate(h.startsAtUtc)}
              {h.currentPeriodEndsAtUtc ? ` – ${formatDate(h.currentPeriodEndsAtUtc)}` : ""} ·{" "}
              {money(h.agreedPrice, h.currency)} {Number(h.billingCycle) === 1 ? "per year" : "per month"}
            </li>
          ))}
        </ul>
        {(history.data?.items ?? []).length === 0 && !history.isError ? <p className="text-sm text-muted">Nothing yet.</p> : null}
      </section>

      <section className="mt-6 rounded-xl border border-line bg-surface p-5" aria-label="History and audit">
        <h2 className="mb-3 text-lg font-semibold">History &amp; audit</h2>
        <p className="mb-3 text-sm text-muted">Everything recorded about your plan — payments checked, changes made, and when.</p>
        {audit.isLoading ? <p className="text-sm text-muted">Loading…</p> : null}
        {audit.isError ? <p className="text-sm text-muted">The audit list could not load right now.</p> : null}
        <ul className="divide-y divide-line">
          {(audit.data?.items ?? []).map((a) => (
            <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
              <span>
                <span className="font-medium text-ink">{auditOperationLabel(a.operation)}</span>
                {a.reason ? <span className="block text-muted">{a.reason}</span> : null}
              </span>
              <span className="text-muted">{formatDate(a.occurredAtUtc)}</span>
            </li>
          ))}
        </ul>
        {audit.data && audit.data.items.length === 0 ? <p className="text-sm text-muted">Nothing recorded yet.</p> : null}
      </section>

      <ConfirmDialog
        open={cancelOpen}
        title="Cancel your plan?"
        body={
          status === "Pending"
            ? "This plan has not started because it is not paid yet. Cancelling ends it straight away and cancels its bill — nothing is due. You can choose a plan again whenever you are ready." 
            : status === "Trialing"
              ? `Your free trial will end on ${formatDate(sub?.trialEndsAtUtc ?? sub?.currentPeriodEndsAtUtc)} and will not turn into a paid plan. Your shop will stop taking orders after that.`
              : status === "PastDue"
                ? `Your plan will end on ${formatDate(sub?.currentPeriodEndsAtUtc)}. The bill that is already due still has to be paid. Your shop will stop taking orders after that date.`
                : status === "Suspended"
                  ? `Your plan is paused. Cancelling sets it to end on ${formatDate(sub?.currentPeriodEndsAtUtc)} instead of restarting.`
                  : `Your plan will end when your current paid time ends${sub?.currentPeriodEndsAtUtc ? ` on ${formatDate(sub.currentPeriodEndsAtUtc)}` : ""}. Your shop will stop taking orders after that.`
        }
        confirmLabel="Yes, cancel my plan"
        destructive
        onClose={() => setCancelOpen(false)}
        onConfirm={() => {
          setCancelOpen(false);
          void run(
            () => subscriptionApi.cancel(null),
            status === "Pending"
              ? "Cancelled. The plan and its bill are closed — nothing is due."
              : "Cancellation saved — the end date is shown on your plan above.",
          );
        }}
      />
    </div>
  );
}
