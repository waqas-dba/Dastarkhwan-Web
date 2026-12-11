import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, ExternalLink, XCircle } from "lucide-react";
import { EmptyState, ErrorState, Field, PageHeader } from "@/components/shared";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/misc";
import { formatDate, formatDateTime } from "@/lib/format";
import { money, paymentMethodLabel } from "@/features/subscription/model";
import { listPendingPayments, rejectPayment, verifyPayment, type PaymentDto } from "./api";
import { Feedback, TableShell, TenantCell, errText, tdCls, thCls } from "./shared";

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

  function done(msg: string) {
    setSuccess(msg); setError(null); setDialog(null); setReason("");
    void qc.invalidateQueries({ queryKey: ["platform", "payments", "pending"] });
    void qc.invalidateQueries({ queryKey: ["platform", "subscriptions"] });
  }
  const verifyMut = useMutation({
    mutationFn: (args: { id: string; reason: string }) => verifyPayment(args.id, args.reason),
    onSuccess: () => done("Payment verified. The bill is settled and the subscription runs for the paid period."),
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
  const proofLink = (p: PaymentDto) =>
    p.proofUrl ? (
      <a href={p.proofUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-medium text-brand underline">
        Open proof <ExternalLink className="h-3.5 w-3.5" aria-hidden />
      </a>
    ) : <span className="text-muted">No proof</span>;

  return (
    <div className="space-y-4">
      <PageHeader title="Payment review" subtitle="Transfers tenants told us about. Open the proof and verify only when the money has actually arrived." />
      <Feedback success={success} error={error} />
      {query.isLoading ? (
        <Skeleton className="h-24 w-full" />
      ) : query.isError ? (
        <ErrorState message="Pending payments could not be loaded." onRetry={() => void query.refetch()} />
      ) : items.length === 0 ? (
        <EmptyState title="Nothing waiting" body="No payments are waiting for review." />
      ) : (
        <TableShell>
          <thead><tr className="border-b border-line">
            <th className={thCls}>Tenant</th><th className={thCls}>Amount</th><th className={thCls}>Method / reference</th>
            <th className={thCls}>Invoice / plan</th><th className={thCls}>Paid / submitted</th>
            <th className={thCls}>Proof / remarks</th><th className={thCls}>Review</th>
          </tr></thead>
          <tbody>
            {items.map((p) => (
              <tr key={p.id} className="border-b border-line/60 last:border-0">
                <td className={tdCls}><TenantCell tenantId={p.tenantId} tenantName={p.tenantName} /></td>
                <td className={tdCls}>{money(p.amount, p.currency)}</td>
                <td className={tdCls}>{paymentMethodLabel(p.method)}<span className="block font-mono text-xs text-muted">{p.reference}</span></td>
                <td className={tdCls}><span className="font-mono text-xs">{p.invoiceNumber ?? "—"}</span>
                  <span className="block text-xs text-muted">{p.planName ?? ""}</span></td>
                <td className={tdCls}>Paid {formatDate(p.paidAtUtc)}<span className="block text-xs text-muted">Sent {formatDateTime(p.submittedAtUtc)}</span></td>
                <td className={tdCls}>{proofLink(p)}{p.remarks ? <span className="block text-xs text-muted">{p.remarks}</span> : null}</td>
                <td className={tdCls}>
                  <div className="flex gap-2">
                    <Button size="sm" onClick={() => { setDialog({ payment: p, mode: "verify" }); setReason(""); }}>
                      <CheckCircle2 className="h-4 w-4" aria-hidden /> Verify
                    </Button>
                    <Button size="sm" variant="destructive" onClick={() => { setDialog({ payment: p, mode: "reject" }); setReason(""); }}>
                      <XCircle className="h-4 w-4" aria-hidden /> Reject
                    </Button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </TableShell>
      )}
      <Dialog open={!!dialog} onClose={() => setDialog(null)} title={dialog?.mode === "verify" ? "Verify this payment?" : "Reject this payment?"}>
        {dialog ? (
          <form onSubmit={submit}>
            <div className="mb-4 space-y-1 text-base text-ink">
              <p>{money(dialog.payment.amount, dialog.payment.currency)} from{" "}
                {dialog.payment.tenantId ? (dialog.payment.tenantName ?? "this tenant") : "this tenant"}
                {dialog.mode === "verify" ? ". Verifying activates the subscription for the paid period." : ". The tenant will see your reason and can submit again."}
              </p>
              <p className="text-sm text-muted">
                {paymentMethodLabel(dialog.payment.method)} · ref <span className="font-mono">{dialog.payment.reference}</span>
                {dialog.payment.invoiceNumber ? <> · invoice <span className="font-mono">{dialog.payment.invoiceNumber}</span></> : null}
                {dialog.payment.planName ? <> · {dialog.payment.planName}</> : null}
                {" "}· paid {formatDate(dialog.payment.paidAtUtc)}
              </p>
              <p className="text-sm">{proofLink(dialog.payment)}</p>
              {dialog.payment.remarks ? <p className="text-sm text-muted">Tenant remarks: {dialog.payment.remarks}</p> : null}
            </div>
            <Field label={dialog.mode === "verify" ? "Note" : "Reason for rejecting"} htmlFor="pay-reason"
              optional={dialog.mode === "verify"}
              helper={dialog.mode === "reject" ? "Required — write it in simple words the tenant will understand." : undefined}>
              <Textarea id="pay-reason" maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} required={dialog.mode === "reject"} />
            </Field>
            <div className="flex gap-2">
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
