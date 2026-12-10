import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, XCircle } from "lucide-react";
import { EmptyState, ErrorState, Field, PageHeader } from "@/components/shared";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/misc";
import { formatDateTime, pkr } from "@/lib/format";
import { listPendingPayments, rejectPayment, verifyPayment, type PaymentDto } from "./api";
import { Feedback, TableShell, errText, num, pick, str, tdCls, thCls } from "./shared";

/** Pending payment review queue. Verify approves a tenant-submitted transfer;
 *  reject REQUIRES a reason the tenant will see. */
export default function PaymentsPage() {
  const qc = useQueryClient();
  const [success, setSuccess] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<{ payment: PaymentDto; mode: "verify" | "reject" } | null>(null);
  const [reason, setReason] = useState("");

  const query = useQuery({ queryKey: ["platform", "payments", "pending"], queryFn: listPendingPayments });

  function done(msg: string) {
    setSuccess(msg);
    setError(null);
    setDialog(null);
    setReason("");
    void qc.invalidateQueries({ queryKey: ["platform", "payments", "pending"] });
    void qc.invalidateQueries({ queryKey: ["platform", "subscriptions"] });
  }

  const verifyMut = useMutation({
    mutationFn: (args: { id: string; reason: string }) => verifyPayment(args.id, args.reason),
    onSuccess: () => done("Payment verified. The subscription is activated for the paid period."),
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

  return (
    <div className="space-y-4">
      <PageHeader title="Payment review" subtitle="Transfers tenants told us about. Verify only when the money has actually arrived." />
      <Feedback success={success} error={error} />

      {query.isLoading ? (
        <Skeleton className="h-24 w-full" />
      ) : query.isError ? (
        <ErrorState message="Pending payments could not be loaded." onRetry={() => void query.refetch()} />
      ) : (query.data?.items ?? []).length === 0 ? (
        <EmptyState title="Nothing waiting" body="No payments are waiting for review." />
      ) : (
        <TableShell>
          <thead>
            <tr className="border-b border-line">
              <th className={thCls}>Tenant</th>
              <th className={thCls}>Amount</th>
              <th className={thCls}>Method</th>
              <th className={thCls}>Reference</th>
              <th className={thCls}>Submitted</th>
              <th className={thCls}>Review</th>
            </tr>
          </thead>
          <tbody>
            {(query.data?.items ?? []).map((p) => (
              <tr key={p.id} className="border-b border-line/60 last:border-0">
                <td className={`${tdCls} font-medium`}>{str(pick(p, "tenantName", "tenant"))}</td>
                <td className={tdCls}>{pkr(num(pick(p, "amount", "total")))}</td>
                <td className={tdCls}>{str(pick(p, "method", "methodName", "channel"))}</td>
                <td className={tdCls}>{str(pick(p, "reference", "transactionReference", "proofReference"))}</td>
                <td className={tdCls}>
                  {formatDateTime(
                    str(pick(p, "submittedAtUtc", "createdAtUtc", "paidAtUtc")) === "—"
                      ? undefined
                      : String(pick(p, "submittedAtUtc", "createdAtUtc", "paidAtUtc")),
                  )}
                </td>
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

      <Dialog
        open={!!dialog}
        onClose={() => setDialog(null)}
        title={dialog?.mode === "verify" ? "Verify this payment?" : "Reject this payment?"}
      >
        {dialog ? (
          <form onSubmit={submit}>
            <p className="mb-4 text-base text-ink">
              {pkr(num(pick(dialog.payment, "amount", "total")))} from {str(pick(dialog.payment, "tenantName", "tenant"))}
              {dialog.mode === "verify"
                ? ". Verifying activates the subscription for the paid period."
                : ". The tenant will see your reason and can submit again."}
            </p>
            <Field
              label={dialog.mode === "verify" ? "Note" : "Reason for rejecting"}
              htmlFor="pay-reason"
              optional={dialog.mode === "verify"}
              helper={dialog.mode === "reject" ? "Required — write it in simple words the tenant will understand." : undefined}
            >
              <Textarea id="pay-reason" value={reason} onChange={(e) => setReason(e.target.value)} required={dialog.mode === "reject"} />
            </Field>
            <div className="flex gap-2">
              <Button type="button" variant="outline" className="flex-1" onClick={() => setDialog(null)}>
                Go back
              </Button>
              <Button
                type="submit"
                variant={dialog.mode === "reject" ? "destructive" : "primary"}
                className="flex-1"
                disabled={busy || (dialog.mode === "reject" && !reason.trim())}
              >
                {busy ? "Please wait…" : dialog.mode === "verify" ? "Verify payment" : "Reject payment"}
              </Button>
            </div>
          </form>
        ) : null}
      </Dialog>
    </div>
  );
}
