import { useEffect, useRef, useState, type FormEvent } from "react";
import { useSearchParams } from "react-router-dom";
import { EmptyState, ErrorState, Field, PageHeader, Pager, TableShell, tdCls, thCls, ListCard } from "@/components/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Link2, RefreshCw, XCircle } from "lucide-react";
import { visibleRefetchInterval } from "@/lib/polling";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/input";
import { Badge, Skeleton } from "@/components/ui/misc";
import { invoicePurposeLabel } from "./dues";
import { formatDate, formatDateTime } from "@/lib/format";
import { money, paymentMethodLabel, submissionReference, subscriptionStatusLabel } from "@/features/subscription/model";
import { listPendingPayments, rejectPayment, verifyPayment, type PaymentDto } from "./api";
import { Feedback, TenantCell, errText } from "./shared";
import { ProofLink } from "@/features/media/ProofLink";

/** Pending payment review queue. Shows the proof link, invoice, plan,
 *  paid-at and remarks the backend sends for exactly this screen (P-8);
 *  tenant name joined from tenants list (DTO has tenantId only, P-7). */
export default function PaymentsPage() {
  const qc = useQueryClient();
  const [success, setSuccess] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<{ payment: PaymentDto; mode: "verify" | "reject" | "correct" } | null>(null);
  const [reason, setReason] = useState("");
  const [attested, setAttested] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [searchParams, setSearchParams] = useSearchParams();
  const deepLinkId = searchParams.get("payment");
  // New submissions must appear while the admin works: poll every
  // 30s (visible-tab aware), refetch on focus, plus Refresh below.
  const query = useQuery({
    queryKey: ["platform", "payments", "pending"],
    queryFn: listPendingPayments,
    refetchInterval: visibleRefetchInterval(30_000),
    refetchOnWindowFocus: true,
  });
  const items = query.data?.items ?? [];
  const [page, setPage] = useState(1);
  const PAGE_SIZE = 50;
  const pages = Math.max(1, Math.ceil(items.length / PAGE_SIZE));
  const effectivePage = Math.min(page, pages);
  // Pagination clamp: deciding the last row of a page must not
  // strand the admin on an empty page.
  useEffect(() => {
    if (page > pages) setPage(pages);
  }, [page, pages]);
  // Exact deep link (?payment=<id>): jump to its page and highlight
  // ONCE per link. The 30s poll must not fight the admin: after the
  // first jump, new submissions shifting the row's index (or the
  // admin paging away) never yank the page back.
  const deepIndex = deepLinkId ? items.findIndex((i) => i.id === deepLinkId) : -1;
  const deepLinkMissing = !!deepLinkId && query.isSuccess && deepIndex < 0;
  const jumpedRef = useRef<string | null>(null);
  useEffect(() => {
    if (deepIndex < 0 || !deepLinkId || jumpedRef.current === deepLinkId) return;
    jumpedRef.current = deepLinkId;
    const targetPage = Math.floor(deepIndex / PAGE_SIZE) + 1;
    if (targetPage !== page) setPage(targetPage);
    setTimeout(() => {
      (document.getElementById(`payment-${deepLinkId}`)?.offsetParent ? document.getElementById(`payment-${deepLinkId}`) : document.getElementById(`payment-card-${deepLinkId}`))?.scrollIntoView?.({ block: "center" });
    }, 50);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deepIndex, deepLinkId]);
  const pageItems = items.slice((effectivePage - 1) * PAGE_SIZE, effectivePage * PAGE_SIZE);
  const openDialog = (payment: PaymentDto, mode: "verify" | "reject" | "correct") => {
    setDialog({ payment, mode }); setReason(""); setAttested(false); setError(null);
  };
  const copyDeepLink = (id: string) => {
    const params = new URLSearchParams(searchParams);
    params.set("payment", id);
    const url = `${window.location.origin}${window.location.pathname}?${params.toString()}`;
    void navigator.clipboard?.writeText(url).then(
      () => setCopiedId(id),
      () => setCopiedId(null),
    );
    setSearchParams(params);
  };

  function done(msg: string) {
    setSuccess(msg); setError(null); setDialog(null); setReason("");
    void qc.invalidateQueries({ queryKey: ["platform", "payments", "pending"] });
    void qc.invalidateQueries({ queryKey: ["platform", "payments", "due"] });
    void qc.invalidateQueries({ queryKey: ["platform", "payments", "pending-count"] });
    void qc.invalidateQueries({ queryKey: ["platform", "payments", "due-count"] });
    void qc.invalidateQueries({ queryKey: ["platform", "subscriptions"] });
    void qc.invalidateQueries({ queryKey: ["platform", "subscriptions", "attention"] });
    void qc.invalidateQueries({ queryKey: ["platform", "commission"] });
    void qc.invalidateQueries({ queryKey: ["platform", "overview"] });
    void qc.invalidateQueries({ queryKey: ["platform", "attention"] });
  }
  const decidedBy = (p: PaymentDto) =>
    `${submissionReference(p)}${p.verifiedByName ? ` · checked by ${p.verifiedByName}` : ""}${p.verifiedAtUtc ? ` · ${formatDateTime(p.verifiedAtUtc)}` : ""}`;
  const verifyMut = useMutation({
    mutationFn: (args: { id: string; reason: string }) => verifyPayment(args.id, args.reason),
    onSuccess: (p) => done(`Payment confirmed (${decidedBy(p)}) and recorded on the bill. A part payment leaves the rest owed; an overpayment extra is held as credit.`),
    onError: (e) => setError(errText(e)),
  });
  const rejectMut = useMutation({
    mutationFn: (args: { id: string; reason: string; correct: boolean }) => rejectPayment(args.id, args.reason),
    onSuccess: (p, args) => done(args.correct
      ? `Corrected details requested (${decidedBy(p)}). The payment is marked not accepted with your reason, and the business can submit corrected details.`
      : `Payment rejected (${decidedBy(p)}).`),
    onError: (e) => setError(errText(e)),
  });
  const busy = verifyMut.isPending || rejectMut.isPending;
  function submit(e: FormEvent) {
    e.preventDefault();
    if (!dialog) return;
    if (dialog.mode === "verify") verifyMut.mutate({ id: dialog.payment.id, reason: reason.trim() });
    else rejectMut.mutate({ id: dialog.payment.id, reason: reason.trim(), correct: dialog.mode === "correct" });
  }
  // Proof media requires platform-reviewer auth — fetch as blob, never
  // a bare link (that carries no token and only ever 404s).
  const proofLink = (p: PaymentDto) =>
    p.proofUrl ? <ProofLink proofUrl={p.proofUrl} auth="platform" /> : <span className="text-muted">No proof</span>;

  return (
    <div className="space-y-4">
      <PageHeader title="Payment verification" subtitle="Transfers businesses told us about. Open the receipt and confirm only when the money has actually arrived." />
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="outline" disabled={query.isFetching} onClick={() => void query.refetch()}>
          <RefreshCw className="h-4 w-4" aria-hidden /> {query.isFetching ? "Refreshing…" : "Refresh"}
        </Button>
        <p className="text-sm text-muted" role="status">
          {query.isLoading
            ? "Loading payments waiting…"
            : query.isError && !query.data
              ? "Payment count could not be loaded."
              : `Pending / under review: ${items.length} (one waiting state — a submitted payment is under review until confirmed or rejected). Confirmed payments leave this list; see the business payment history for who checked them and when. Refreshes every 30 seconds.`}
        </p>
      </div>
      <Feedback success={success} error={error} />
      {deepLinkMissing ? (
        <p className="rounded-control bg-warning/10 px-3 py-2 text-sm font-medium text-ink" role="status">
          The payment in this link is not in the waiting list — it may already have been
          confirmed or rejected.
        </p>
      ) : null}
      {query.isError && query.data ? (
        <p className="rounded-control bg-warning/10 px-3 py-2 text-sm font-medium text-ink" role="alert">
          The list could not be refreshed just now — showing the last loaded payments.{" "}
          <button type="button" className="font-semibold underline" onClick={() => void query.refetch()}>
            Try again
          </button>
        </p>
      ) : null}
      {query.isLoading ? (
        <Skeleton className="h-24 w-full" />
      ) : query.isError && !query.data ? (
        <ErrorState message="Pending payments could not be loaded." onRetry={() => void query.refetch()} />
      ) : items.length === 0 ? (
        <EmptyState kind="waiting" title="Nothing waiting" body="No payments are waiting for review." />
      ) : (
        <>
        {/* Mobile stacked cards (<768px) — desktop table below is unchanged. */}
        <ul className="space-y-3 md:hidden">
          {pageItems.map((p) => (
            <ListCard key={p.id} id={`payment-card-${p.id}`} as="li" divide={false} className={`p-3.5 ${p.id === deepLinkId ? "ring-2 ring-brand" : ""}`}>
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 font-semibold text-ink">
                  <TenantCell tenantId={p.tenantId} tenantName={p.tenantName} />
                </div>
                <span className="shrink-0 font-bold text-ink">{money(p.amount, p.currency)}</span>
              </div>
              <dl className="mt-2.5 space-y-1.5 border-t border-line/60 pt-2.5 text-sm">
                <div className="flex flex-wrap justify-between gap-x-3">
                  <dt className="text-muted">Method / transaction ID</dt>
                  <dd className="min-w-0 break-all text-end text-ink">
                    {paymentMethodLabel(p.method)} · <span className="font-mono text-xs">{p.reference}</span>
                    <span className="block text-xs text-muted">{submissionReference(p)}</span>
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
                  <dt className="text-muted">Sender</dt>
                  <dd className="text-end text-ink">{p.senderName ? `${p.senderName}${p.senderMobile ? ` · ${p.senderMobile}` : ""}` : "Not given (older payment)"}</dd>
                </div>
                <div className="flex flex-wrap justify-between gap-x-3">
                  <dt className="text-muted">Receipt</dt>
                  <dd>{proofLink(p)}</dd>
                </div>
              </dl>
              {p.nextStep ? <p className="mt-2 rounded-control bg-warning/10 px-2.5 py-1.5 text-xs font-medium text-warning">{p.nextStep}</p> : null}
              {p.remarks ? <p className="mt-1.5 text-xs text-muted">{p.remarks}</p> : null}
              <div className="mt-3 flex flex-col gap-2 border-t border-line/60 pt-2.5 sm:flex-row">
                <Button className="flex-1" onClick={() => openDialog(p, "verify")}>
                  <CheckCircle2 className="h-4 w-4" aria-hidden /> Verify
                </Button>
                <Button variant="destructive" className="flex-1" onClick={() => openDialog(p, "reject")}>
                  <XCircle className="h-4 w-4" aria-hidden /> Reject
                </Button>
                <Button variant="outline" className="flex-1" onClick={() => openDialog(p, "correct")}>
                  Ask for corrected details
                </Button>
                <Button variant="outline" className="flex-1" onClick={() => copyDeepLink(p.id)}>
                  <Link2 className="h-4 w-4" aria-hidden /> {copiedId === p.id ? "Link copied" : "Copy link"}
                </Button>
              </div>
              {p.id === deepLinkId ? <p className="mt-2 text-xs font-semibold text-brand">Opened from link — this is the exact payment.</p> : null}
            </ListCard>
          ))}
        </ul>
        <TableShell className="hidden md:block" minWidthClassName="min-w-[740px]">
          <thead><tr className="border-b border-line">
            <th className={thCls}>Business</th><th className={thCls}>Amount</th><th className={thCls}>Method / transaction ID / sender</th>
            <th className={thCls}>Invoice / plan</th><th className={thCls}>Paid / submitted</th>
            <th className={thCls}>Receipt / note</th><th className={thCls}>Review</th>
          </tr></thead>
          <tbody>
            {pageItems.map((p) => (
              <tr key={p.id} id={`payment-${p.id}`} className={`border-b border-line/60 last:border-0 ${p.id === deepLinkId ? "bg-brand-soft/60" : ""}`}>
                <td className={tdCls}><TenantCell tenantId={p.tenantId} tenantName={p.tenantName} /></td>
                <td className={tdCls}>{money(p.amount, p.currency)}</td>
                <td className={tdCls}>{paymentMethodLabel(p.method)}<span className="block font-mono text-xs text-muted">{p.reference} · {submissionReference(p)}</span><span className="block text-xs text-muted">{p.senderName ? `From ${p.senderName}${p.senderMobile ? ` · ${p.senderMobile}` : ""}` : "Sender not given (older payment)"}</span></td>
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
                    <Button size="sm" onClick={() => openDialog(p, "verify")}>
                      <CheckCircle2 className="h-4 w-4" aria-hidden /> Verify
                    </Button>
                    <Button size="sm" variant="destructive" onClick={() => openDialog(p, "reject")}>
                      <XCircle className="h-4 w-4" aria-hidden /> Reject
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => openDialog(p, "correct")}>
                      Ask for corrected details
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => copyDeepLink(p.id)}>
                      <Link2 className="h-4 w-4" aria-hidden /> {copiedId === p.id ? "Link copied" : "Copy link"}
                    </Button>
                  </div>
                  {p.id === deepLinkId ? <span className="block text-xs font-semibold text-brand">Opened from link</span> : null}
                </td>
              </tr>
            ))}
          </tbody>
        </TableShell>
        <Pager page={effectivePage} pageSize={PAGE_SIZE} totalCount={items.length} onPage={setPage} noun="payments waiting" />
        </>
      )}
      <Dialog open={!!dialog} onClose={() => { if (!busy) setDialog(null); }} title={dialog?.mode === "verify" ? "Confirm this payment?" : dialog?.mode === "correct" ? "Ask for corrected details?" : "Reject this payment?"}>
        {dialog ? (
          <form onSubmit={submit}>
            <div className="mb-4 space-y-1 text-base text-ink">
              <p>{money(dialog.payment.amount, dialog.payment.currency)} from{" "}
                {dialog.payment.tenantId ? (dialog.payment.tenantName ?? "this tenant") : "this tenant"}
                {dialog.mode === "verify" ? ". Confirming records it on the bill — the plan activates only on this confirmation (when the bill is fully settled)." : dialog.mode === "correct" ? ". This marks the payment not accepted with your reason; the business sees it and submits corrected details as a new payment." : ". The business will see your reason and can submit corrected details."}
              </p>
              {dialog.payment.invoiceOutstanding != null ? (
                <p className="text-sm">
                  Still owed on this bill before confirming:{" "}
                  <strong>{money(dialog.payment.invoiceOutstanding, dialog.payment.currency)}</strong>
                  {dialog.payment.invoiceTotal != null ? ` of ${money(dialog.payment.invoiceTotal, dialog.payment.currency)}` : ""}.{" "}
                  {dialog.payment.amount < dialog.payment.invoiceOutstanding - 0.005 ? (
                    <>After confirming, <strong>{money(dialog.payment.invoiceOutstanding - dialog.payment.amount, dialog.payment.currency)} will still be owed</strong> — this part payment does not {dialog.payment.purpose === "Commission" ? "settle the commission bill" : "activate the plan"} until the full bill is paid and confirmed.</>
                  ) : dialog.payment.amount > dialog.payment.invoiceOutstanding + 0.005 ? (
                    <>After confirming, the bill is paid in full and the extra <strong>{money(dialog.payment.amount - dialog.payment.invoiceOutstanding, dialog.payment.currency)}</strong> is held as credit for the next bill. Remaining balance: <strong>{money(0, dialog.payment.currency)}</strong>.</>
                  ) : (
                    <>After confirming, the bill is paid in full. Remaining balance: <strong>{money(0, dialog.payment.currency)}</strong>{dialog.payment.purpose === "Commission" ? "." : " and the plan activates or continues."}</>
                  )}
                </p>
              ) : (
                <p className="text-sm text-warning">The amount still owed on this bill was not sent by the server — check the bill before confirming.</p>
              )}
              <p className="text-sm text-muted">
                {submissionReference(dialog.payment)} · {paymentMethodLabel(dialog.payment.method)} · transaction ID <span className="font-mono">{dialog.payment.reference}</span>
                {dialog.payment.senderName ? <> · from {dialog.payment.senderName}{dialog.payment.senderMobile ? ` (${dialog.payment.senderMobile})` : ""}</> : " · sender not given (older payment)"}
                {dialog.payment.invoiceNumber ? <> · invoice <span className="font-mono">{dialog.payment.invoiceNumber}</span></> : null}
                {invoicePurposeLabel(dialog.payment.purpose) ? <> · {invoicePurposeLabel(dialog.payment.purpose)}</> : null}
                {dialog.payment.planName ? <> · {dialog.payment.planName}</> : null}
                {" "}· paid {formatDate(dialog.payment.paidAtUtc)}
              </p>
              <p className="text-sm">{proofLink(dialog.payment)}</p>
              {dialog.payment.nextStep ? (
                <p className="rounded-control bg-warning/10 px-3 py-2 text-sm font-medium text-ink">{dialog.payment.nextStep}</p>
              ) : null}
              {dialog.payment.remarks ? <p className="text-sm text-muted">Business note: {dialog.payment.remarks}</p> : null}
            </div>
            {/* Refusal must surface inside the dialog: the page-level
                Feedback sits behind the inert modal background. */}
            {error ? <div className="mb-3"><Feedback error={error} /></div> : null}
            {dialog.mode === "verify" ? (
              <label className="mb-3 flex min-h-touch cursor-pointer items-start gap-2 text-sm font-medium text-ink lg:min-h-control">
                <input
                  type="checkbox"
                  className="mt-1 h-5 w-5 shrink-0"
                  checked={attested}
                  disabled={busy}
                  onChange={(e) => setAttested(e.target.checked)}
                />
                <span>
                  I checked our account and this money has actually arrived.
                  {!dialog.payment.proofUrl ? " No proof was attached — I checked the account itself, not only the tenant's word." : ""}
                </span>
              </label>
            ) : null}
            <Field label={dialog.mode === "verify" ? "Note" : dialog.mode === "correct" ? "What must they correct?" : "Reason for rejecting"} htmlFor="pay-reason"
              optional={dialog.mode === "verify"}
              helper={dialog.mode !== "verify" ? "Required — write it in simple words the business will understand. They will see this." : undefined}>
              <Textarea id="pay-reason" maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} required={dialog.mode !== "verify"} />
            </Field>
            <div className="flex flex-col-reverse gap-2 sm:flex-row">
              <Button type="button" variant="outline" className="flex-1" disabled={busy} onClick={() => setDialog(null)}>Go back</Button>
              <Button type="submit" variant={dialog.mode === "reject" ? "destructive" : "primary"} className="flex-1"
                disabled={busy || (dialog.mode !== "verify" && !reason.trim()) || (dialog.mode === "verify" && !attested)}>
                {busy ? "Please wait…" : dialog.mode === "verify" ? "Confirm payment" : dialog.mode === "correct" ? "Send correction request" : "Reject payment"}
              </Button>
            </div>
          </form>
        ) : null}
      </Dialog>
    </div>
  );
}
