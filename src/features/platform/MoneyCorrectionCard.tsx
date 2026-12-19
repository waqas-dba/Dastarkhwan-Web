import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ConfirmDialog, EmptyState, ErrorState, Field } from "@/components/shared";
import { Button } from "@/components/ui/button";
import { Input, Select, Textarea } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/misc";
import { formatDateTime } from "@/lib/format";
import { money, paymentMethodLabel, paymentStatusLabel } from "@/features/subscription/model";
import type { InvoiceDto } from "./api";
import { invoiceStatusName, isPayableInvoice } from "./contract";
import { Card, errText } from "./shared";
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

type Action = "void-invoice" | "credit" | "void-payment" | "refund" | "extend";

const ACTION_LABELS: Record<Action, string> = {
  "void-invoice": "Cancel an unpaid invoice",
  credit: "Give credit on an invoice",
  "void-payment": "Cancel a payment record",
  refund: "Record money handed back (refund)",
  extend: "Extend the paid period",
};

/**
 * MVP-05 money corrections on the tenant billing tab (platform admin
 * only — the parent only mounts this for canSubs). One plain form:
 * choose what to fix, pick the invoice/payment, amount or days, and a
 * required reason. History below shows every correction with its
 * before/after facts. No online payment anywhere.
 */
export default function MoneyCorrectionCard({
  tenantId,
  tenantName,
  invoices,
  active,
  notify,
}: {
  tenantId: string;
  tenantName: string;
  invoices: InvoiceDto[];
  active: boolean;
  notify: (kind: "success" | "error", message: string) => void;
}) {
  const qc = useQueryClient();
  const [action, setAction] = useState<Action>("credit");
  const [invoiceId, setInvoiceId] = useState("");
  const [paymentId, setPaymentId] = useState("");
  const [amount, setAmount] = useState("");
  const [days, setDays] = useState("");
  const [reason, setReason] = useState("");
  const [confirmOpen, setConfirmOpen] = useState(false);

  const payments = useQuery({
    queryKey: ["platform", "tenant", tenantId, "payments"],
    queryFn: () => listTenantPayments(tenantId),
    enabled: active,
  });
  const history = useQuery({
    queryKey: ["platform", "tenant", tenantId, "corrections"],
    queryFn: () => listMoneyCorrections(tenantId),
    enabled: active,
  });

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
  const unpaidInvoices = invoices.filter(
    (inv) =>
      invoiceStatusName(inv.status) !== "Void" &&
      inv.paid <= (appliedCreditByInvoice.get(inv.id) ?? 0),
  );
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
  const valid =
    reason.trim().length > 0 &&
    (!needsInvoice || invoiceId !== "") &&
    (!needsPayment || paymentId !== "") &&
    (!needsAmount || (Number.isFinite(amountNum) && amountNum > 0)) &&
    (action !== "extend" || (Number.isInteger(daysNum) && daysNum >= 1 && daysNum <= 365));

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
      setConfirmOpen(false);
      setInvoiceId("");
      setPaymentId("");
      setReason("");
      setAmount("");
      setDays("");
      void qc.invalidateQueries({ queryKey: ["platform", "tenant", tenantId] });
      void qc.invalidateQueries({ queryKey: ["platform", "subscriptions"] });
      void qc.invalidateQueries({ queryKey: ["platform", "subscriptions", "attention"] });
      void qc.invalidateQueries({ queryKey: ["platform", "payments", "pending"] });
      void qc.invalidateQueries({ queryKey: ["platform", "payments", "due"] });
      void qc.invalidateQueries({ queryKey: ["platform", "payments", "pending-count"] });
      void qc.invalidateQueries({ queryKey: ["platform", "payments", "due-count"] });
    },
    onError: (e) => {
      setConfirmOpen(false);
      notify("error", errText(e));
    },
  });

  function changeAction(next: Action) {
    setAction(next);
    setInvoiceId("");
    setPaymentId("");
    setAmount("");
    setDays("");
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    if (valid) setConfirmOpen(true);
  }

  const invoiceOptions = action === "void-invoice" ? unpaidInvoices : payableInvoices;
  const paymentOptions = action === "refund" ? approvedPayments : voidablePayments;
  const chosenInvoice = invoiceOptions.find((inv) => inv.id === invoiceId);
  const chosenPayment = paymentOptions.find((p) => p.id === paymentId);
  const confirmBody = (() => {
    const why = reason.trim() ? ` Reason: "${reason.trim()}".` : "";
    switch (action) {
      case "void-invoice":
        return `Cancel invoice ${chosenInvoice?.number ?? ""} (${chosenInvoice ? money(chosenInvoice.total, chosenInvoice.currency) : ""}) for ${tenantName}? Any credit applied returns to their balance; waiting payments are rejected.${why}`;
      case "credit":
        return `Apply ${chosenInvoice ? money(amountNum, chosenInvoice.currency) : amountNum} credit to invoice ${chosenInvoice?.number ?? ""} for ${tenantName}?${why}`;
      case "void-payment":
        return `Cancel payment of ${chosenPayment ? money(chosenPayment.amount, chosenPayment.currency) : ""} (${chosenPayment ? paymentMethodLabel(chosenPayment.method) : ""}) for ${tenantName}? An approved payment's amount is removed from the bill.${why}`;
      case "refund":
        return `Record a refund of ${chosenPayment ? money(amountNum, chosenPayment.currency) : amountNum} for ${tenantName}? Extra held as credit is handed back first; the bill reopens only after that.${why}`;
      case "extend":
        return `Extend ${tenantName}'s current paid period by ${daysNum} day(s)?${why}`;
    }
  })();

  return (
    <Card title="Fix a money mistake">
      <p className="mb-3 text-sm text-muted">
        For wrong amounts, wrong periods and duplicate proofs. Every fix needs a reason and is
        kept in the history below with before/after facts. Part payments and overpayments can
        also be verified or recorded as cash — the extra is held as credit, used on the next bill automatically or handed back, never lost.
      </p>
      <form onSubmit={submit} className="space-y-3">
        <Field label="What needs fixing?" htmlFor="mc-action">
          <Select
            id="mc-action"
            value={action}
            onChange={(e) => changeAction(e.target.value as Action)}
            className="w-full min-h-touch sm:min-h-[38px]"
          >
            {(Object.keys(ACTION_LABELS) as Action[]).map((a) => (
              <option key={a} value={a}>
                {ACTION_LABELS[a]}
              </option>
            ))}
          </Select>
        </Field>
        {needsInvoice ? (
          <Field
            label="Invoice"
            htmlFor="mc-invoice"
            helper={
              action === "void-invoice"
                ? "Only invoices with no real money recorded can be cancelled (credit used on it returns to the balance). A waiting payment on it is rejected with your reason."
                : "Credit settles like a payment, clearly labelled. It cannot be more than the amount still owed."
            }
          >
            <Select
              id="mc-invoice"
              value={invoiceId}
              required
              onChange={(e) => setInvoiceId(e.target.value)}
              className="w-full min-h-touch sm:min-h-[38px]"
            >
              <option value="">Choose an invoice…</option>
              {invoiceOptions.map((inv) => (
                <option key={inv.id} value={inv.id}>
                  {inv.number} — {money(inv.outstanding, inv.currency)} still owed of{" "}
                  {money(inv.total, inv.currency)}
                </option>
              ))}
            </Select>
          </Field>
        ) : null}
        {needsPayment ? (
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
              className="w-full min-h-touch sm:min-h-[38px]"
            >
              <option value="">Choose a payment…</option>
              {paymentOptions.map((p) => (
                <option key={p.id} value={p.id}>
                  {money(p.amount, p.currency)} · {paymentMethodLabel(p.method)} ·{" "}
                  {paymentStatusLabel(p.status)}
                  {p.invoiceNumber ? ` · invoice ${p.invoiceNumber}` : ""}
                </option>
              ))}
            </Select>
          </Field>
        ) : null}
        {needsAmount ? (
          <Field label="Amount" htmlFor="mc-amount">
            <Input
              id="mc-amount"
              type="number"
              min="0"
              step="0.01"
              value={amount}
              required
              onChange={(e) => setAmount(e.target.value)}
              className="min-h-touch sm:min-h-[38px]"
            />
          </Field>
        ) : null}
        {action === "extend" ? (
          <Field
            label="Extra days"
            htmlFor="mc-days"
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
              className="min-h-touch sm:min-h-[38px]"
            />
          </Field>
        ) : null}
        <Field
          label="Reason"
          htmlFor="mc-reason"
          helper="Required — kept on the record in plain words."
        >
          <Textarea
            id="mc-reason"
            maxLength={500}
            value={reason}
            required
            onChange={(e) => setReason(e.target.value)}
          />
        </Field>
        <Button type="submit" disabled={!valid || mut.isPending} className="min-h-touch sm:min-h-[38px]">
          {mut.isPending ? "Saving…" : ACTION_LABELS[action]}
        </Button>
      </form>

      <h3 className="mb-2 mt-5 text-sm font-semibold text-ink">Correction history</h3>
      {history.isLoading ? (
        <Skeleton className="h-16 w-full" />
      ) : history.isError ? (
        <ErrorState message="Correction history could not be loaded." onRetry={() => void history.refetch()} />
      ) : (history.data?.items.length ?? 0) === 0 ? (
        <EmptyState title="No corrections yet" body="Money fixes for this business will appear here." />
      ) : (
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
      )}
      <ConfirmDialog
        open={confirmOpen}
        title={`${ACTION_LABELS[action]}?`}
        body={confirmBody}
        confirmLabel={ACTION_LABELS[action]}
        destructive={action === "void-invoice" || action === "void-payment" || action === "refund"}
        busy={mut.isPending}
        onClose={() => setConfirmOpen(false)}
        onConfirm={() => mut.mutate()}
      />
    </Card>
  );
}
