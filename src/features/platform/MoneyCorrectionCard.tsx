import { ChevronLeft } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { ErrorState, Field, SectionCard } from "@/components/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input, Select, Textarea } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/misc";
import { formatDateTime } from "@/lib/format";
import { money, paymentMethodLabel, paymentStatusLabel } from "@/features/subscription/model";
import type { InvoiceDto } from "./api";
import { invoiceStatusName, isPayableInvoice } from "./contract";
import { errText } from "./shared";
import { invoicePurposeLabel, isPlanBillPurpose } from "./dues";
import {
  correctionKindLabel,
  extendPaidPeriod,
  grantCredit,
  listMoneyCorrections,
  listTenantPayments,
  recordRefund,
  voidInvoice,
  voidPayment,
} from "./moneyCorrections";

export type CorrectionAction = "void-invoice" | "credit" | "void-payment" | "refund" | "extend";

/** A row-action request from the invoice table: open the guided
 *  workflow with this correction + invoice already chosen. */
export interface CorrectionRequest {
  action: CorrectionAction;
  invoiceId?: string;
  nonce: number;
}

const ACTION_LABELS: Record<CorrectionAction, string> = {
  "void-invoice": "Cancel an unpaid invoice",
  credit: "Give credit on an invoice",
  "void-payment": "Cancel a payment record",
  refund: "Record money handed back (refund)",
  extend: "Extend the paid period",
};

const ACTION_HINTS: Record<CorrectionAction, string> = {
  "void-invoice": "For a plan bill issued by mistake, with no real money recorded on it.",
  credit: "Settles a bill already issued, like a payment, clearly labelled.",
  "void-payment": "Takes a wrongly recorded payment off its bill.",
  refund: "Records money handed back outside the system.",
  extend: "Adds days to the end of the current paid period.",
};

/**
 * Money corrections (platform admin only — the parent mounts this
 * only for canSubs) as a guided workflow behind one entry point:
 * 1 choose what to fix, 2 pick the target + amount/days, 3 reason,
 * 4 review + confirm. History is a compact expandable list with
 * before/after facts. Data loads only when the workflow or the
 * history is opened. No online payment anywhere.
 *
 * Separation of duties mirror: a commission bill can never be
 * cancelled, by anyone, so it is never offered for void. Credit,
 * cancelling a payment or a refund on a commission bill needs BOTH
 * money keys — without the commission key those options are
 * disabled and the missing key is named. Unknown/absent purpose
 * fails closed the same way the backend does. The backend re-checks
 * all of this; this mirror only stops dead-end offers.
 *
 * Invoice credit (here) settles a bill already issued; a commission
 * correction changes the next commission bill before it is made;
 * commission future credit is earned on a statement. They are
 * different acts — never two for the same mistake.
 */
export default function MoneyCorrectionCard({
  tenantId,
  tenantName,
  invoices,
  active,
  notify,
  canCommission = false,
  request = null,
}: {
  tenantId: string;
  tenantName: string;
  invoices: InvoiceDto[];
  active: boolean;
  notify: (kind: "success" | "error", message: string) => void;
  /** Second key for corrections targeting a commission bill. */
  canCommission?: boolean;
  request?: CorrectionRequest | null;
}) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  const [action, setAction] = useState<CorrectionAction>("credit");
  const [invoiceId, setInvoiceId] = useState("");
  const [paymentId, setPaymentId] = useState("");
  const [amount, setAmount] = useState("");
  const [days, setDays] = useState("");
  const [reason, setReason] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);

  const payments = useQuery({
    queryKey: ["platform", "tenant", tenantId, "payments"],
    queryFn: () => listTenantPayments(tenantId),
    enabled: active && open,
  });
  const history = useQuery({
    queryKey: ["platform", "tenant", tenantId, "corrections"],
    queryFn: () => listMoneyCorrections(tenantId),
    enabled: active && (open || historyOpen),
  });

  const handledRequest = useRef(0);
  useEffect(() => {
    if (!request || request.nonce === handledRequest.current) return;
    handledRequest.current = request.nonce;
    setAction(request.action);
    setInvoiceId(request.invoiceId ?? "");
    setPaymentId("");
    setAmount("");
    setDays("");
    setFormError(null);
    setStep(request.invoiceId ? 2 : 1);
    setOpen(true);
  }, [request]);

  // An invoice paid only by applied overpayment credit can still be
  // cancelled (the credit returns to the balance); one with real money
  // recorded cannot. Net applied credit per invoice from the history.
  const appliedCreditByInvoice = new Map<string, number>();
  for (const row of history.data?.items ?? []) {
    if (!row.invoiceId) continue;
    const sign =
      row.kind === 6 || row.kind === "CreditApplied"
        ? 1
        : row.kind === 9 || row.kind === "CreditRestored" || row.kind === 10 || row.kind === "CreditClawedBack"
          ? -1
          : 0;
    if (sign !== 0)
      appliedCreditByInvoice.set(
        row.invoiceId,
        (appliedCreditByInvoice.get(row.invoiceId) ?? 0) + sign * row.amount,
      );
  }
  // Commission bills (and unknown-purpose bills, fail-closed) are
  // never voidable — not offered at all, whoever is asking.
  const unpaidInvoices = invoices.filter(
    (inv) =>
      isPlanBillPurpose(inv.purpose) &&
      invoiceStatusName(inv.status) !== "Void" &&
      inv.paid <= (appliedCreditByInvoice.get(inv.id) ?? 0),
  );
  const unvoidableCount = invoices.filter(
    (inv) =>
      !isPlanBillPurpose(inv.purpose) &&
      invoiceStatusName(inv.status) !== "Void" &&
      inv.paid <= (appliedCreditByInvoice.get(inv.id) ?? 0),
  ).length;
  const payableInvoices = invoices.filter(isPayableInvoice);
  const paymentRows = payments.data?.items ?? [];
  const voidablePayments = paymentRows.filter((p) =>
    ["PendingReview", "Approved", 0, 1].includes(p.status as never),
  );
  // Credit payments are platform-granted value, not money paid: they
  // cannot be handed back, only cancelled (void) — so they never
  // appear in the refund list.
  const approvedPayments = paymentRows.filter(
    (p) => ["Approved", 1].includes(p.status as never) && p.method !== "Credit",
  );

  const needsInvoice = action === "void-invoice" || action === "credit";
  const needsPayment = action === "void-payment" || action === "refund";
  const needsAmount = action === "credit" || action === "refund";
  const amountNum = Number(amount);
  const daysNum = Number(days);
  const invoiceOptions = action === "void-invoice" ? unpaidInvoices : payableInvoices;
  const paymentOptions = action === "refund" ? approvedPayments : voidablePayments;
  const chosenInvoice = invoiceOptions.find((inv) => inv.id === invoiceId);
  const chosenPayment = paymentOptions.find((p) => p.id === paymentId);
  // A payment's bill purpose: its own DTO field, else the invoice it
  // settled. Absent both = unknown = closed.
  const paymentPurpose = (pay: (typeof paymentRows)[number]) =>
    pay.purpose ?? invoices.find((inv) => inv.id === pay.invoiceId)?.purpose;
  const needsCommissionKey = (purpose: string | null | undefined) =>
    !isPlanBillPurpose(purpose) && !canCommission;
  const chosenBlocked =
    (action === "credit" && !!chosenInvoice && needsCommissionKey(chosenInvoice.purpose)) ||
    ((action === "void-payment" || action === "refund") &&
      !!chosenPayment &&
      needsCommissionKey(paymentPurpose(chosenPayment)));
  const blockedOptionsPresent =
    (action === "credit" && payableInvoices.some((inv) => needsCommissionKey(inv.purpose))) ||
    ((action === "void-payment" || action === "refund") &&
      paymentOptions.some((pay) => needsCommissionKey(paymentPurpose(pay))));
  const amountError = needsAmount && amount.trim()
    && (!Number.isFinite(amountNum) || amountNum <= 0 || !/^\d+(\.\d{1,2})?$/.test(amount.trim()))
    ? "Amount must be more than 0, with at most two decimal places."
    : action === "credit" && chosenInvoice && amountNum > chosenInvoice.outstanding
      ? `Credit cannot be more than the amount still owed (${money(chosenInvoice.outstanding, chosenInvoice.currency)}).`
      : undefined;
  const daysError = action === "extend" && days.trim()
    && (!Number.isInteger(daysNum) || daysNum < 1 || daysNum > 365)
    ? "Write a whole number of days from 1 to 365." : undefined;
  const targetReady =
    !chosenBlocked &&
    (!needsInvoice || !!chosenInvoice) &&
    (!needsPayment || !!chosenPayment) &&
    (!needsAmount || (amount.trim() !== "" && !amountError)) &&
    (action !== "extend" || (days.trim() !== "" && !daysError));
  const reviewBody = (() => {
    const why = reason.trim() ? ` Reason: "${reason.trim()}".` : "";
    switch (action) {
      case "void-invoice":
        return `Cancel invoice ${chosenInvoice?.number ?? ""} (${invoicePurposeLabel(chosenInvoice?.purpose) ?? "purpose not shown"}, ${chosenInvoice ? money(chosenInvoice.total, chosenInvoice.currency) : ""}) for ${tenantName}? Any credit applied returns to their balance; waiting payments are rejected.${why}`;
      case "credit":
        return `Apply ${chosenInvoice ? money(amountNum, chosenInvoice.currency) : amountNum} credit to invoice ${chosenInvoice?.number ?? ""} (${invoicePurposeLabel(chosenInvoice?.purpose) ?? "purpose not shown"}) for ${tenantName}? This settles a bill already issued — it is not a commission correction on the next bill, and not commission credit earned on a statement. Do not also correct the same mistake there, or the shop is credited twice.${why}`;
      case "void-payment":
        return `Cancel payment of ${chosenPayment ? money(chosenPayment.amount, chosenPayment.currency) : ""} (${chosenPayment ? paymentMethodLabel(chosenPayment.method) : ""}, ${chosenPayment ? (invoicePurposeLabel(paymentPurpose(chosenPayment)) ?? "purpose not shown") : ""}) for ${tenantName}? An approved payment's amount is removed from the bill.${why}`;
      case "refund":
        return `Record a refund of ${chosenPayment ? money(amountNum, chosenPayment.currency) : amountNum} (${chosenPayment ? (invoicePurposeLabel(paymentPurpose(chosenPayment)) ?? "purpose not shown") : ""}) for ${tenantName}? Extra held as credit is handed back first; the bill reopens only after that.${why}`;
      case "extend":
        return `Extend ${tenantName}'s current paid period by ${daysNum} day(s)?${why}`;
    }
  })();

  const mut = useMutation({
    mutationFn: () => {
      switch (action) {
        case "void-invoice":
          return voidInvoice(tenantId, invoiceId, reason);
        case "credit":
          return grantCredit(tenantId, invoiceId, amountNum, reason);
        case "void-payment":
          return voidPayment(paymentId, reason);
        case "refund":
          return recordRefund(paymentId, amountNum, reason);
        case "extend":
          return extendPaidPeriod(tenantId, daysNum, reason);
      }
    },
    onSuccess: (row) => {
      notify("success", `${correctionKindLabel(row.kind)} for ${tenantName}. ${row.after}`);
      setOpen(false);
      setStep(1);
      setInvoiceId("");
      setPaymentId("");
      setReason("");
      setAmount("");
      setDays("");
      setFormError(null);
      void qc.invalidateQueries({ queryKey: ["platform", "tenant", tenantId] });
      void qc.invalidateQueries({ queryKey: ["platform", "subscriptions"] });
      void qc.invalidateQueries({ queryKey: ["platform", "subscriptions", "attention"] });
      void qc.invalidateQueries({ queryKey: ["platform", "payments", "pending"] });
      void qc.invalidateQueries({ queryKey: ["platform", "payments", "due"] });
      void qc.invalidateQueries({ queryKey: ["platform", "payments", "pending-count"] });
      void qc.invalidateQueries({ queryKey: ["platform", "payments", "due-count"] });
    },
    // Failure stays in the workflow with every field preserved.
    onError: (e) => setFormError(errText(e)),
  });

  function start() {
    setStep(1);
    setFormError(null);
    setOpen(true);
  }
  function chooseAction(next: CorrectionAction) {
    setAction(next);
    setInvoiceId("");
    setPaymentId("");
    setAmount("");
    setDays("");
    setFormError(null);
    setStep(2);
  }

  const stepLabel = ["Choose what to fix", "Pick the target", "Reason", "Check and confirm"][step - 1];

  return (
    <SectionCard title="Corrections" className="mb-0">
      <p className="mb-3 text-sm text-muted">
        For wrong amounts, wrong periods and duplicate proofs. Every fix needs a reason and is
        kept in the history with before/after facts. Credit here settles a bill already issued;
        a commission correction changes the next commission bill before it is made — never use
        both for the same mistake, or the shop is credited twice.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" onClick={start}>
          Correct a money mistake
        </Button>
        <Button size="sm" variant="outline" aria-expanded={historyOpen} onClick={() => setHistoryOpen((v) => !v)}>
          {historyOpen ? "Hide correction history" : "Correction history"}
        </Button>
      </div>

      {historyOpen ? (
        <div className="mt-3">
          {history.isLoading ? (
            <Skeleton className="h-16 w-full" />
          ) : history.isError ? (
            <ErrorState message="Correction history could not be loaded." onRetry={() => void history.refetch()} />
          ) : (history.data?.items.length ?? 0) === 0 ? (
            <p className="text-sm text-muted">No corrections yet.</p>
          ) : (
            <>
              <ul className="space-y-2">
                {history.data!.items.map((row) => (
                  <li key={row.id} className="rounded-control border border-line px-3 py-2 text-sm">
                    <span className="font-semibold text-ink">{correctionKindLabel(row.kind)}</span>
                    {row.amount > 0 ? <> · {money(row.amount, row.currency)}</> : null}
                    {row.days > 0 ? <> · +{row.days} day(s)</> : null}
                    <span className="text-muted"> · {formatDateTime(row.createdAtUtc)}</span>
                    <span className="block text-muted">Before: {row.before}</span>
                    <span className="block text-muted">After: {row.after}</span>
                    <span className="block">Reason: {row.reason}</span>
                  </li>
                ))}
              </ul>
              {history.data!.totalCount > history.data!.items.length ? (
                <p className="mt-2 text-xs text-muted" role="note">
                  Showing the latest {history.data!.items.length} of{" "}
                  {history.data!.totalCount} corrections — older corrections are not shown here.
                </p>
              ) : null}
            </>
          )}
        </div>
      ) : null}

      <Dialog
        open={open}
        onClose={() => (mut.isPending ? undefined : setOpen(false))}
        title="Correct a money mistake"
      >
        <p className="mb-3 text-sm font-medium text-muted" role="status">
          Step {step} of 4 — {stepLabel}
        </p>

        {step === 1 ? (
          <div className="space-y-2">
            {(Object.keys(ACTION_LABELS) as CorrectionAction[]).map((a) => (
              <Button key={a} variant="outline" className="w-full justify-start" onClick={() => chooseAction(a)}>
                <span className="text-start">
                  <span className="block font-semibold">{ACTION_LABELS[a]}</span>
                  <span className="block text-xs font-normal text-muted">{ACTION_HINTS[a]}</span>
                </span>
              </Button>
            ))}
          </div>
        ) : null}

        {step === 2 ? (
          <div className="space-y-2">
            <p className="text-sm font-semibold text-ink">{ACTION_LABELS[action]}</p>
            {needsInvoice ? (
              <Field
                label="Invoice"
                htmlFor="mc-invoice"
                helper={
                  action === "void-invoice"
                    ? "Only plan bills with no real money recorded can be cancelled (credit used on it returns to the balance). A waiting payment on it is rejected with your reason. A commission bill can never be cancelled, by anyone — correct it with a commission correction, credit, or a recorded refund instead, so commission bills are not listed here."
                    : "Credit settles a bill already issued, like a payment, clearly labelled. It cannot be more than the amount still owed. It is not the same as a commission correction, which changes the next commission bill before it is made — do not use both for the same mistake."
                }
              >
                <Select
                  id="mc-invoice"
                  value={invoiceId}
                  required
                  onChange={(e) => setInvoiceId(e.target.value)}
                  className="w-full min-h-touch lg:min-h-control"
                >
                  <option value="">Choose an invoice…</option>
                  {invoiceOptions.map((inv) => (
                    <option
                      key={inv.id}
                      value={inv.id}
                      disabled={action === "credit" && needsCommissionKey(inv.purpose)}
                    >
                      {inv.number} — {invoicePurposeLabel(inv.purpose) ?? "Purpose not shown"} —{" "}
                      {money(inv.outstanding, inv.currency)} still owed of{" "}
                      {money(inv.total, inv.currency)}
                      {action === "credit" && needsCommissionKey(inv.purpose)
                        ? " (needs the commission permission)"
                        : ""}
                    </option>
                  ))}
                </Select>
              </Field>
            ) : null}
            {needsPayment ? (
              payments.isLoading ? (
                <Skeleton className="h-12 w-full" />
              ) : payments.isError ? (
                <ErrorState message="Payments could not be loaded." onRetry={() => void payments.refetch()} />
              ) : (
                <Field
                  label="Payment"
                  htmlFor="mc-payment"
                  helper={
                    action === "refund"
                      ? "Record money you handed back outside the system. Extra held as credit is handed back first; the bill reopens only after that. Credit given by the platform cannot be handed back — cancel it instead."
                      : "Cancelling an approved payment takes its amount off the bill. The subscription itself is not changed."
                  }
                >
                  <Select
                    id="mc-payment"
                    value={paymentId}
                    required
                    onChange={(e) => setPaymentId(e.target.value)}
                    className="w-full min-h-touch lg:min-h-control"
                  >
                    <option value="">Choose a payment…</option>
                    {paymentOptions.map((p) => (
                      <option key={p.id} value={p.id} disabled={needsCommissionKey(paymentPurpose(p))}>
                        {money(p.amount, p.currency)} · {paymentMethodLabel(p.method)} ·{" "}
                        {paymentStatusLabel(p.status)}
                        {p.invoiceNumber ? ` · invoice ${p.invoiceNumber}` : ""} ·{" "}
                        {invoicePurposeLabel(paymentPurpose(p)) ?? "Purpose not shown"}
                        {needsCommissionKey(paymentPurpose(p))
                          ? " (needs the commission permission)"
                          : ""}
                      </option>
                    ))}
                  </Select>
                </Field>
              )
            ) : null}
            {action === "void-invoice" && unvoidableCount > 0 ? (
              <p className="text-sm text-muted" role="note">
                {unvoidableCount} bill(s) are not listed: a commission bill cannot be cancelled by
                anyone, and a bill whose purpose was not shown is treated the same safe way. Correct
                it with a commission correction, credit, or a recorded refund instead.
              </p>
            ) : null}
            {blockedOptionsPresent ? (
              <p className="text-sm text-muted" role="note">
                Options marked “needs the commission permission” target a commission bill (or a bill
                whose purpose was not shown). That act
                needs both money permissions, and your role is missing the commission permission
                (platform.commission.manage) — ask a platform admin who holds it, or have the role
                given that permission.
              </p>
            ) : null}
            {needsAmount ? (
              <Field label="Amount" htmlFor="mc-amount" error={amountError}>
                <Input
                  id="mc-amount"
                  type="text" inputMode="decimal"
                  min="0"
                  step="0.01"
                  value={amount}
                  required
                  onChange={(e) => setAmount(e.target.value)}
                  className="min-h-touch lg:min-h-control"
                />
              </Field>
            ) : null}
            {action === "extend" ? (
              <Field
                label="Extra days"
                htmlFor="mc-days"
                error={daysError}
                helper="Adds whole days to the end of the current paid period (1–365)."
              >
                <Input
                  id="mc-days"
                  type="number"
                  min="1"
                  max="365"
                  step="1"
                  value={days}
                  required
                  onChange={(e) => setDays(e.target.value)}
                  className="min-h-touch lg:min-h-control"
                />
              </Field>
            ) : null}
            {needsInvoice && invoiceOptions.length === 0 && !history.isLoading ? (
              <p className="text-sm text-muted" role="note">
                {action === "void-invoice"
                  ? "No invoice can be cancelled right now."
                  : "No invoice is waiting for payment, so there is no bill to give credit on."}
              </p>
            ) : null}
            {needsPayment && !payments.isLoading && !payments.isError && paymentOptions.length === 0 ? (
              <p className="text-sm text-muted" role="note">
                {action === "refund" ? "No approved payment can be refunded right now." : "No payment can be cancelled right now."}
              </p>
            ) : null}
          </div>
        ) : null}

        {step === 3 ? (
          <div className="space-y-2">
            <p className="text-sm font-semibold text-ink">{ACTION_LABELS[action]}</p>
            <Field
              label="Reason"
              htmlFor="mc-reason"
              helper="Required — kept on the record in plain words, with the before/after facts."
            >
              <Textarea
                id="mc-reason"
                maxLength={500}
                value={reason}
                required
                onChange={(e) => setReason(e.target.value)}
              />
            </Field>
          </div>
        ) : null}

        {step === 4 ? (
          <div className="space-y-2">
            <p className="text-sm font-semibold text-ink">Check this correction before confirming:</p>
            <p className="text-sm text-ink">{reviewBody}</p>
          </div>
        ) : null}

        {formError ? (
          <p role="alert" className="mt-3 rounded-control bg-danger/10 px-3 py-2 text-sm font-medium text-danger">
            {formError}
          </p>
        ) : null}

        {step > 1 ? (
          <div className="mt-4 flex flex-col-reverse gap-2 sm:flex-row">
            <Button variant="outline" className="w-11 shrink-0 px-0" disabled={mut.isPending}
              aria-label="Back" title="Back"
              onClick={() => { setFormError(null); setStep((s) => (s - 1) as typeof step); }}>
              <ChevronLeft className="h-5 w-5" aria-hidden />
            </Button>
            {step === 2 ? (
              <Button className="flex-1" disabled={!targetReady} onClick={() => setStep(3)}>
                Continue
              </Button>
            ) : step === 3 ? (
              <Button className="flex-1" disabled={!reason.trim()} onClick={() => setStep(4)}>
                Check and continue
              </Button>
            ) : (
              <Button
                className="flex-1"
                variant={action === "void-invoice" || action === "void-payment" || action === "refund" ? "destructive" : "primary"}
                disabled={mut.isPending || !targetReady || !reason.trim()}
                onClick={() => { setFormError(null); mut.mutate(); }}
              >
                {mut.isPending ? "Saving…" : ACTION_LABELS[action]}
              </Button>
            )}
          </div>
        ) : null}
      </Dialog>
    </SectionCard>
  );
}
