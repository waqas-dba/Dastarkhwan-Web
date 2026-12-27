import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, XCircle } from "lucide-react";
import { EmptyState, ErrorState, Field, PageHeader } from "@/components/shared";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/input";
import { Badge, Skeleton } from "@/components/ui/misc";
import { invoicePurposeLabel } from "./dues";
import { formatDate, formatDateTime } from "@/lib/format";
import { money, paymentMethodLabel, subscriptionStatusLabel } from "@/features/subscription/model";
import { listPendingPayments, rejectPayment, verifyPayment, type PaymentDto } from "./api";
import { Feedback, Pager, TableShell, TenantCell, errText, tdCls, thCls } from "./shared";
import { ProofLink } from "@/features/media/ProofLink";

/** Pending payment review queue. Shows the proof link, invoice, plan,
 *  paid-at and remarks the backend sends for exactly this screen (P-8);
 *  tenant name joined from tenants list (DTO has tenantId only, P-7). */
export default function PaymentsPage() {
  const qc = useQueryClient();
  const [success, setSuccess] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<{ payment: PaymentDto; mode: "verify" | "reject" } | null>(null);
  const [reason, setReason] = useState("");
  const query = useQuery({ queryKey: ["platform", "payments", "pending"], queryFn: listPendingPayments });
  const items = query.data?.items ?? [];
  const [page, setPage] = useState(1);
  const PAGE_SIZE = 50;
  const pageItems = items.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  function done(msg: string) {
    setSuccess(msg); setError(null); setDialog(null); setReason("");
    void qc.invalidateQueries({ queryKey: ["platform", "payments", "pending"] });
    void qc.invalidateQueries({ queryKey: ["platform", "payments", "due"] });
    void qc.invalidateQueries({ queryKey: ["platform", "payments", "pending-count"] });
    void qc.invalidateQueries({ queryKey: ["platform", "payments", "due-count"] });
    void qc.invalidateQueries({ queryKey: ["platform", "subscriptions"] });
    void qc.invalidateQueries({ queryKey: ["platform", "subscriptions", "attention"] });
  }
  const verifyMut = useMutation({
    mutationFn: (args: { id: string; reason: string }) => verifyPayment(args.id, args.reason),
    onSuccess: () => done("Payment verified and recorded on the bill. A part payment leaves the rest owed; an overpayment extra is held as credit."),
    onError: (e) => setError(errText(e)),
  });
  const rejectMut = useMutation({
    mutationFn: (args: { id: string; reason: string }) => rejectPayment(args.id, args.reason),
    onSuccess: () => done("Payment rejected."),
    onError: (e) => setError(errText(e)),
  });
  const busy = verifyMut.isPending || rejectMut.isPending;
  function submit(e: FormEvent) {
    e.preventDefault();
    if (!dialog) return;
    if (dialog.mode === "verify") verifyMut.mutate({ id: dialog.payment.id, reason: reason.trim() });
    else rejectMut.mutate({ id: dialog.payment.id, reason: reason.trim() });
  }
  // Proof media requires platform-reviewer auth — fetch as blob, never
  // a bare link (that carries no token and only ever 404s).
  const proofLink = (p: PaymentDto) =>
    p.proofUrl ? <ProofLink proofUrl={p.proofUrl} auth="platform" /> : <span className="text-muted">No proof</span>;

  return (
    <div className="space-y-4">
      <PageHeader title="Payments to review" subtitle="Transfers tenants told us about. Open the proof and verify only when the money has actually arrived." />
      <Feedback success={success} error={error} />
      {query.isLoading ? (
        <Skeleton className="h-24 w-full" />
      ) : query.isError ? (
        <ErrorState message="Pending payments could not be loaded." onRetry={() => void query.refetch()} />
      ) : items.length === 0 ? (
        <EmptyState kind="waiting" title="Nothing waiting" body="No payments are waiting for review." />
      ) : (
        <>
        {/* Mobile stacked cards (<768px) — desktop table below is unchanged. */}
        <ul className="space-y-3 md:hidden">
          {pageItems.map((p) => (
            <li key={p.id} className="rounded-card border border-line bg-surface p-3.5 shadow-card">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 font-semibold text-ink">
                  <TenantCell tenantId={p.tenantId} tenantName={p.tenantName} />
                </div>
                <span className="shrink-0 font-bold text-ink">{money(p.amount, p.currency)}</span>
              </div>
              <dl className="mt-2.5 space-y-1.5 border-t border-line/60 pt-2.5 text-sm">
                <div className="flex flex-wrap justify-between gap-x-3">
                  <dt className="text-muted">Method / ref</dt>
                  <dd className="min-w-0 break-all text-end text-ink">
                    {paymentMethodLabel(p.method)} · <span className="font-mono text-xs">{p.reference}</span>
                  </dd>
                </div>
                <div className="flex flex-wrap justify-between gap-x-3">
                  <dt className="text-muted">Invoice</dt>
                  <dd className="text-end text-ink">
                    <span className="font-mono text-xs">{p.invoiceNumber ?? "—"}</span>
                    {invoicePurposeLabel(p.purpose) ? (
                      <Badge tone={p.purpose === "Commission" ? "warning" : "info"} className="ms-2">
                        {invoicePurposeLabel(p.purpose)}
                      </Badge>
                    ) : null}
                    {p.planName ? <span className="block text-xs text-muted">{p.planName}</span> : null}
                    {p.subscriptionStatus != null ? (
                      <span className="block text-xs text-muted">Subscription: {subscriptionStatusLabel(p.subscriptionStatus)}</span>
                    ) : null}
                  </dd>
                </div>
                {p.invoiceOutstanding != null ? (
                  <div className="flex flex-wrap justify-between gap-x-3">
                    <dt className="text-muted">Still owed</dt>
                    <dd className="text-ink">
                      {money(p.invoiceOutstanding, p.currency)}
                      {p.invoiceTotal != null ? ` of ${money(p.invoiceTotal, p.currency)}` : ""}
                    </dd>
                  </div>
                ) : null}
                <div className="flex flex-wrap justify-between gap-x-3">
                  <dt className="text-muted">Paid / sent</dt>
                  <dd className="text-end text-xs text-muted">
                    Paid {formatDate(p.paidAtUtc)} · Sent {formatDateTime(p.submittedAtUtc)}
                  </dd>
                </div>
                <div className="flex flex-wrap justify-between gap-x-3">
                  <dt className="text-muted">Proof</dt>
                  <dd>{proofLink(p)}</dd>
                </div>
              </dl>
              {p.nextStep ? <p className="mt-2 rounded-control bg-warning/10 px-2.5 py-1.5 text-xs font-medium text-warning">{p.nextStep}</p> : null}
              {p.remarks ? <p className="mt-1.5 text-xs text-muted">{p.remarks}</p> : null}
              <div className="mt-3 flex flex-col gap-2 border-t border-line/60 pt-2.5 sm:flex-row">
                <Button className="flex-1" onClick={() => { setDialog({ payment: p, mode: "verify" }); setReason(""); setError(null); }}>
                  <CheckCircle2 className="h-4 w-4" aria-hidden /> Verify
                </Button>
                <Button variant="destructive" className="flex-1" onClick={() => { setDialog({ payment: p, mode: "reject" }); setReason(""); setError(null); }}>
                  <XCircle className="h-4 w-4" aria-hidden /> Reject
                </Button>
              </div>
            </li>
          ))}
        </ul>
        <TableShell className="hidden md:block" minWidthClassName="min-w-[740px]">
          <thead><tr className="border-b border-line">
            <th className={thCls}>Tenant</th><th className={thCls}>Amount</th><th className={thCls}>Method / reference</th>
            <th className={thCls}>Invoice / plan</th><th className={thCls}>Paid / submitted</th>
            <th className={thCls}>Proof / remarks</th><th className={thCls}>Review</th>
          </tr></thead>
          <tbody>
            {pageItems.map((p) => (
              <tr key={p.id} className="border-b border-line/60 last:border-0">
                <td className={tdCls}><TenantCell tenantId={p.tenantId} tenantName={p.tenantName} /></td>
                <td className={tdCls}>{money(p.amount, p.currency)}</td>
                <td className={tdCls}>{paymentMethodLabel(p.method)}<span className="block font-mono text-xs text-muted">{p.reference}</span></td>
                <td className={tdCls}><span className="font-mono text-xs">{p.invoiceNumber ?? "—"}</span>
                  {invoicePurposeLabel(p.purpose) ? (
                    <Badge tone={p.purpose === "Commission" ? "warning" : "info"} className="ms-2">
                      {invoicePurposeLabel(p.purpose)}
                    </Badge>
                  ) : null}
                  <span className="block text-xs text-muted">{p.planName ?? ""}</span>
                  {p.subscriptionStatus != null ? (
                    <span className="block text-xs text-muted">
                      Subscription: {subscriptionStatusLabel(p.subscriptionStatus)}
                    </span>
                  ) : null}
                  {p.invoiceOutstanding != null ? (
                    <span className="block text-xs text-muted">
                      {money(p.invoiceOutstanding, p.currency)} still owed
                      {p.invoiceTotal != null ? ` of ${money(p.invoiceTotal, p.currency)}` : ""}
                    </span>
                  ) : null}
                  {p.nextStep ? (
                    <span className="block text-xs font-medium text-warning">{p.nextStep}</span>
                  ) : null}</td>
                <td className={tdCls}>Paid {formatDate(p.paidAtUtc)}<span className="block text-xs text-muted">Sent {formatDateTime(p.submittedAtUtc)}</span></td>
                <td className={tdCls}>{proofLink(p)}{p.remarks ? <span className="block text-xs text-muted">{p.remarks}</span> : null}</td>
                <td className={tdCls}>
                  <div className="flex gap-2">
                    <Button size="sm" onClick={() => { setDialog({ payment: p, mode: "verify" }); setReason(""); setError(null); }}>
                      <CheckCircle2 className="h-4 w-4" aria-hidden /> Verify
                    </Button>
                    <Button size="sm" variant="destructive" onClick={() => { setDialog({ payment: p, mode: "reject" }); setReason(""); setError(null); }}>
                      <XCircle className="h-4 w-4" aria-hidden /> Reject
                    </Button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </TableShell>
        <Pager page={page} pageSize={PAGE_SIZE} totalCount={items.length} onPage={setPage} noun="payments waiting" />
        </>
      )}
      <Dialog open={!!dialog} onClose={() => setDialog(null)} title={dialog?.mode === "verify" ? "Verify this payment?" : "Reject this payment?"}>
        {dialog ? (
          <form onSubmit={submit}>
            <div className="mb-4 space-y-1 text-base text-ink">
              <p>{money(dialog.payment.amount, dialog.payment.currency)} from{" "}
                {dialog.payment.tenantId ? (dialog.payment.tenantName ?? "this tenant") : "this tenant"}
                {dialog.mode === "verify" ? ". Verifying records it on the bill — full settlement activates the subscription, a part payment leaves the rest owed, and any extra is held as credit." : ". The tenant will see your reason and can submit again."}
              </p>
              <p className="text-sm text-muted">
                {paymentMethodLabel(dialog.payment.method)} · ref <span className="font-mono">{dialog.payment.reference}</span>
                {dialog.payment.invoiceNumber ? <> · invoice <span className="font-mono">{dialog.payment.invoiceNumber}</span></> : null}
                {invoicePurposeLabel(dialog.payment.purpose) ? <> · {invoicePurposeLabel(dialog.payment.purpose)}</> : null}
                {dialog.payment.planName ? <> · {dialog.payment.planName}</> : null}
                {" "}· paid {formatDate(dialog.payment.paidAtUtc)}
              </p>
              <p className="text-sm">{proofLink(dialog.payment)}</p>
              {dialog.payment.nextStep ? (
                <p className="rounded-control bg-warning/10 px-3 py-2 text-sm font-medium text-ink">{dialog.payment.nextStep}</p>
              ) : null}
              {dialog.payment.remarks ? <p className="text-sm text-muted">Tenant remarks: {dialog.payment.remarks}</p> : null}
            </div>
            {/* Refusal must surface inside the dialog: the page-level
                Feedback sits behind the inert modal background. */}
            {error ? <div className="mb-3"><Feedback error={error} /></div> : null}
            <Field label={dialog.mode === "verify" ? "Note" : "Reason for rejecting"} htmlFor="pay-reason"
              optional={dialog.mode === "verify"}
              helper={dialog.mode === "reject" ? "Required — write it in simple words the tenant will understand." : undefined}>
              <Textarea id="pay-reason" maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} required={dialog.mode === "reject"} />
            </Field>
            <div className="flex flex-col-reverse gap-2 sm:flex-row">
              <Button type="button" variant="outline" className="flex-1" onClick={() => setDialog(null)}>Go back</Button>
              <Button type="submit" variant={dialog.mode === "reject" ? "destructive" : "primary"} className="flex-1"
                disabled={busy || (dialog.mode === "reject" && !reason.trim())}>
                {busy ? "Please wait…" : dialog.mode === "verify" ? "Verify payment" : "Reject payment"}
              </Button>
            </div>
          </form>
        ) : null}
      </Dialog>
    </div>
  );
}
