import { useEffect, useRef, useState, type FormEvent } from "react";
import { useSearchParams } from "react-router-dom";
import { EmptyState, ErrorState, Field, PageHeader, Pager, TableShell, tdCls, thCls, ListCard } from "@/components/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Banknote, CheckCircle2, ChevronLeft, Clock, Inbox, Layers, Link2, RefreshCw, Search, XCircle } from "lucide-react";
import { visibleRefetchInterval } from "@/lib/polling";
import { useTimers } from "@/lib/useTimers";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs } from "@/components/ui/tabs";
import {
  buildRequests, isOverdueRequest, requestMatches, requestsForTab, waitingLabel,
  type PlatformRequest, type RequestTab,
} from "./requests";
import { Dialog } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/input";
import { Badge, Skeleton } from "@/components/ui/misc";
import { invoicePurposeLabel } from "./dues";
import { formatDate, formatDateTime } from "@/lib/format";
import { money, paymentMethodLabel, pendingUpgradeCalc, submissionReference, subscriptionStatusLabel } from "@/features/subscription/model";
import {
  acceptPlanChange, listPendingPayments, listTenantSubscriptions, rejectPayment,
  verifyPayment, type PaymentDto, type TenantSubscriptionDto,
} from "./api";
import { Feedback, TenantCell, errText } from "./shared";
import { ProofLink } from "@/features/media/ProofLink";


/** Plan-change row truth: from → to plan, difference due / already
 *  paid / balance left. The payment DTO itself carries none of
 *  these (ManualPaymentDto) — the exact facts come from the
 *  tenant's subscription summary (pendingChange* fields, list
 *  projection included); invoice total/outstanding is the fallback. */
function planChangeFacts(p: PaymentDto, sub?: TenantSubscriptionDto | null) {
  const isPlanChange = (p.purpose ?? "").toLowerCase() === "planchange";
  if (!isPlanChange) return null;
  const calc = pendingUpgradeCalc(
    (sub ?? p) as unknown as Record<string, unknown>,
    { total: p.invoiceTotal ?? undefined, outstanding: p.invoiceOutstanding ?? undefined, currency: p.currency },
  );
  const from = sub?.planName ?? p.currentPlanName ?? p.fromPlanName ?? null;
  const to = sub?.pendingPlanName ?? p.pendingPlanName ?? p.targetPlanName ?? p.toPlanName ?? p.planName ?? null;
  const due = calc.amountDue ?? p.amountDue ?? p.invoiceTotal ?? null;
  const paid = calc.amountPaid ?? p.amountPaid ?? p.paidAmount ?? null;
  const balance = calc.balance ?? p.balance ?? p.balanceDue ?? p.invoiceOutstanding ?? null;
  return { from, to, due, paid, balance };
}
const isPartPayment = (p: PaymentDto) =>
  p.invoiceOutstanding != null && p.amount < p.invoiceOutstanding - 0.005;

/** Pending payment review queue. Shows the proof link, invoice, plan,
 *  paid-at and remarks the backend sends for exactly this screen (P-8);
 *  tenant name joined from tenants list (DTO has tenantId only, P-7). */
export default function PaymentsPage({ variant = "payments" }: { variant?: "payments" | "requests" } = {}) {
  const qc = useQueryClient();
  const [success, setSuccess] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<{ payment: PaymentDto; mode: "verify" | "reject" | "correct" } | null>(null);
  const [reason, setReason] = useState("");
  const [attested, setAttested] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [searchParams, setSearchParams] = useSearchParams();
  // Requests inbox state: tab, search, selected request, and
  // decided-in-session entries (status updates in place, count
  // drops, next request opens — prototype).
  const [requestTab, setRequestTab] = useState<RequestTab>("needs");
  const [requestSearch, setRequestSearch] = useState("");
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [decided, setDecided] = useState<{ request: PlatformRequest; status: string }[]>([]);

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
  // Zero-due / fully-verified upgrades have NO payment to review, so
  // they never appear in the payments queue: their visibility comes
  // from the subscriptions list projection, which carries
  // pendingChangeAwaitingAdminAcceptance (impact is single-read
  // only and is not needed here). Same poll as the payments queue.
  const subsQuery = useQuery({
    queryKey: ["platform", "subscriptions", "plan-change-acceptance"],
    queryFn: () => listTenantSubscriptions(),
    refetchInterval: visibleRefetchInterval(30_000),
    refetchOnWindowFocus: true,
  });
  const pendingSubByTenant = new Map<string, TenantSubscriptionDto>();
  for (const s of subsQuery.data?.items ?? [])
    if (s.pendingPlanChangeStatus && !pendingSubByTenant.has(s.tenantId))
      pendingSubByTenant.set(s.tenantId, s);
  const awaitingAcceptance = [...pendingSubByTenant.values()].filter(
    (s) => s.pendingChangeAwaitingAdminAcceptance === true,
  );
  const factsFor = (p: PaymentDto) =>
    planChangeFacts(p, p.tenantId ? pendingSubByTenant.get(p.tenantId) : null);
  const allRequests = buildRequests(items, subsQuery.data?.items ?? []);
  const decidedKeys = new Set(decided.map((d) => d.request.key));
  const liveRequests = allRequests.filter((r) => !decidedKeys.has(r.key));
  const needsCount = liveRequests.filter((r) => r.needsAction).length;
  const requestParam = searchParams.get("request");
  const deepRequestKey =
    requestParam ?? (deepLinkId ? `payment:${deepLinkId}` : null);
  const visibleRequests = requestsForTab(liveRequests, requestTab).filter((r) =>
    requestMatches(r, requestSearch),
  );
  const allTabRequests =
    requestTab === "all"
      ? [
          ...visibleRequests,
          ...decided
            .map((d) => d.request)
            .filter((r) => requestMatches(r, requestSearch)),
        ]
      : visibleRequests;
  const selectedRequest =
    allTabRequests.find((r) => r.key === selectedKey) ??
    liveRequests.find((r) => r.key === deepRequestKey) ??
    allTabRequests[0] ??
    null;
  const selectedDecided = selectedRequest
    ? decided.find((d) => d.request.key === selectedRequest.key)
    : undefined;
  const selectRequest = (r: PlatformRequest) => {
    setSelectedKey(r.key);
    const params = new URLSearchParams(searchParams);
    params.set("request", r.key);
    if (r.payment) params.set("payment", r.payment.id);
    else params.delete("payment");
    setSearchParams(params, { replace: true });
  };

  const [acceptTarget, setAcceptTarget] = useState<TenantSubscriptionDto | null>(null);
  const [acceptReason, setAcceptReason] = useState("");
  const [acceptError, setAcceptError] = useState<string | null>(null);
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
  const schedule = useTimers();
  useEffect(() => {
    if (deepIndex < 0 || !deepLinkId || jumpedRef.current === deepLinkId) return;
    jumpedRef.current = deepLinkId;
    const targetPage = Math.floor(deepIndex / PAGE_SIZE) + 1;
    if (targetPage !== page) setPage(targetPage);
    schedule(() => {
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

  function done(msg: string, decidedRequest?: PlatformRequest, decidedStatus?: string) {
    setSuccess(msg); setError(null); setDialog(null); setReason("");
    if (decidedRequest && decidedStatus) {
      setDecided((d) => [...d.filter((x) => x.request.key !== decidedRequest.key), { request: decidedRequest, status: decidedStatus }]);
      const next = liveRequests.find((r) => r.needsAction && r.key !== decidedRequest.key);
      if (next) {
        setSelectedKey(next.key);
        const params = new URLSearchParams(searchParams);
        params.set("request", next.key);
        if (next.payment) params.set("payment", next.payment.id);
        else params.delete("payment");
        setSearchParams(params, { replace: true });
      } else {
        setSelectedKey(decidedRequest.key);
      }
    }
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
    mutationFn: (args: { id: string; reason: string; payment: PaymentDto }) => verifyPayment(args.id, args.reason),
    onSuccess: (p, args) => {
      const facts = factsFor(args.payment);
      const req = liveRequests.find((r) => r.payment?.id === args.payment.id);
      done(
        facts && !isPartPayment(args.payment)
          ? `Payment accepted (${decidedBy(p)}) — ${facts.to ?? "the new plan"} starts now. Any extra paid is held as credit for the next bill.`
          : facts
            ? `Part payment accepted (${decidedBy(p)}). Balance still left: ${money(Math.max(0, (args.payment.invoiceOutstanding ?? 0) - args.payment.amount), args.payment.currency)}. The new plan does not start until the full difference is paid and confirmed — accepting a part payment does not start it; the current plan keeps working normally.`
            : `Payment confirmed (${decidedBy(p)}) and recorded on the bill. A part payment leaves the rest owed; an overpayment extra is held as credit.`,
        req,
        "Done — payment accepted",
      );
    },
    onError: (e) => setError(errText(e)),
  });
  const rejectMut = useMutation({
    mutationFn: (args: { id: string; reason: string; correct: boolean }) => rejectPayment(args.id, args.reason),
    onSuccess: (p, args) => done(
      args.correct
        ? `Corrected details requested (${decidedBy(p)}). The payment is marked not accepted with your reason, and the business can submit corrected details.`
        : `Payment rejected (${decidedBy(p)}).`,
      liveRequests.find((r) => r.payment?.id === args.id),
      args.correct ? "Correction asked" : "Done — payment rejected",
    ),
    onError: (e) => setError(errText(e)),
  });
  const acceptMut = useMutation({
    mutationFn: (args: { sub: TenantSubscriptionDto; reason: string }) =>
      acceptPlanChange(args.sub.tenantId, args.reason),
    onSuccess: (saved, args) => {
      setAcceptTarget(null); setAcceptReason(""); setAcceptError(null);
      done(
        `Plan change accepted — ${saved.planName ?? args.sub.pendingPlanName ?? "the new plan"} starts now for ${args.sub.tenantName ?? "this business"}. Renewal date stays ${formatDate(saved.currentPeriodEndsAtUtc ?? args.sub.currentPeriodEndsAtUtc ?? undefined)}.`,
        liveRequests.find((r) => r.key === `plan:${args.sub.tenantId}`),
        "Done — plan change accepted",
      );
    },
    // Refusal (409 outstanding / no pending) stays in the dialog.
    onError: (e) => setAcceptError(errText(e)),
  });
  const busy = verifyMut.isPending || rejectMut.isPending || acceptMut.isPending;
  function submit(e: FormEvent) {
    e.preventDefault();
    if (!dialog) return;
    if (dialog.mode === "verify") verifyMut.mutate({ id: dialog.payment.id, reason: reason.trim(), payment: dialog.payment });
    else rejectMut.mutate({ id: dialog.payment.id, reason: reason.trim(), correct: dialog.mode === "correct" });
  }
  // Proof media requires platform-reviewer auth — fetch as blob, never
  // a bare link (that carries no token and only ever 404s).
  const planChangeLine = (p: PaymentDto) => {
    const f = factsFor(p);
    if (!f) return null;
    return (
      <span className="block text-xs font-medium text-ink">
        Plan change{f.from || f.to ? `: ${f.from ?? "current plan"} → ${f.to ?? "new plan"}` : ""}
        {f.due != null ? ` · difference due ${money(f.due, p.currency)}` : ""}
        {f.paid != null && f.paid > 0 ? ` · already paid ${money(f.paid, p.currency)}` : ""}
        {f.balance != null ? ` · balance ${money(f.balance, p.currency)}` : ""}
        {" · "}current plan keeps working until the full difference is confirmed
      </span>
    );
  };
  const verifyLabel = (p: PaymentDto) =>
    factsFor(p)
      ? isPartPayment(p)
        ? "Accept part payment"
        : "Accept payment & start plan"
      : "Verify";
  const proofLink = (p: PaymentDto) =>
    p.proofUrl ? <ProofLink proofUrl={p.proofUrl} auth="platform" /> : <span className="text-muted">No proof</span>;

  const dialogs = (
    <>
      <Dialog open={!!dialog} onClose={() => { if (!busy) setDialog(null); }} title={dialog?.mode === "verify" ? (factsFor(dialog.payment) ? (isPartPayment(dialog.payment) ? "Accept this part payment?" : "Accept payment & start plan?") : "Confirm this payment?") : dialog?.mode === "correct" ? "Ask for corrected details?" : "Reject this payment?"}>
        {dialog ? (
          <form onSubmit={submit}>
            <div className="mb-4 space-y-1 text-base text-ink">
              <p>{money(dialog.payment.amount, dialog.payment.currency)} from{" "}
                {dialog.payment.tenantId ? (dialog.payment.tenantName ?? "this tenant") : "this tenant"}
                {dialog.mode === "verify" ? (factsFor(dialog.payment) ? (isPartPayment(dialog.payment) ? ". Accepting records this part payment — the new plan does NOT start yet, and the current plan keeps working normally until the full difference is paid and confirmed. Accepting this part payment does not start the new plan." : ". Accepting this payment starts the new plan now. There is no way to start it without verified full payment.") : ". Confirming records it on the bill — the plan activates only on this confirmation (when the bill is fully settled).") : dialog.mode === "correct" ? ". This marks the payment not accepted with your reason; the business sees it and submits corrected details as a new payment." : ". The business will see your reason and can submit corrected details."}
              </p>
              {dialog.payment.invoiceOutstanding != null ? (
                <p className="text-sm">
                  Still owed on this bill before confirming:{" "}
                  <strong>{money(dialog.payment.invoiceOutstanding, dialog.payment.currency)}</strong>
                  {dialog.payment.invoiceTotal != null ? ` of ${money(dialog.payment.invoiceTotal, dialog.payment.currency)}` : ""}.{" "}
                  {dialog.payment.amount < dialog.payment.invoiceOutstanding - 0.005 ? (
                    <>After confirming, <strong>{money(dialog.payment.invoiceOutstanding - dialog.payment.amount, dialog.payment.currency)} will still be owed</strong> — this part payment does not {dialog.payment.purpose === "Commission" ? "settle the commission bill" : factsFor(dialog.payment) ? "start the new plan" : "activate the plan"} until the full bill is paid and confirmed.{factsFor(dialog.payment) ? " The current plan keeps working normally." : ""}</>
                  ) : dialog.payment.amount > dialog.payment.invoiceOutstanding + 0.005 ? (
                    <>After confirming, the bill is paid in full and the extra <strong>{money(dialog.payment.amount - dialog.payment.invoiceOutstanding, dialog.payment.currency)}</strong> is held as credit for the next bill. Remaining balance: <strong>{money(0, dialog.payment.currency)}</strong>.</>
                  ) : (
                    <>After confirming, the bill is paid in full. Remaining balance: <strong>{money(0, dialog.payment.currency)}</strong>{dialog.payment.purpose === "Commission" ? "." : factsFor(dialog.payment) ? ` and ${factsFor(dialog.payment)?.to ?? "the new plan"} starts now.` : " and the plan activates or continues."}</>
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
              {planChangeLine(dialog.payment) ? <p className="text-sm">{planChangeLine(dialog.payment)}</p> : null}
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
              <Button type="button" variant="outline" className="w-11 shrink-0 px-0" disabled={busy} onClick={() => setDialog(null)} aria-label="Back" title="Back"><ChevronLeft className="h-5 w-5" aria-hidden /></Button>
              <Button type="submit" variant={dialog.mode === "reject" ? "destructive" : "primary"} className="flex-1"
                disabled={busy || (dialog.mode !== "verify" && !reason.trim()) || (dialog.mode === "verify" && !attested)}>
                {busy ? "Please wait…" : dialog.mode === "verify" ? (factsFor(dialog.payment) ? verifyLabel(dialog.payment) : "Confirm payment") : dialog.mode === "correct" ? "Send correction request" : "Reject payment"}
              </Button>
            </div>
          </form>
        ) : null}
      </Dialog>
      <Dialog
        open={!!acceptTarget}
        onClose={() => { if (!acceptMut.isPending) setAcceptTarget(null); }}
        title="Accept this plan change?"
      >
        {acceptTarget ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              acceptMut.mutate({ sub: acceptTarget, reason: acceptReason.trim() });
            }}
          >
            <div className="mb-4 space-y-1 text-base text-ink">
              <p>
                {acceptTarget.tenantName ?? "This business"}: {acceptTarget.planName} →{" "}
                {acceptTarget.pendingPlanName ?? "new plan"}. Nothing is outstanding on the
                upgrade difference
                {acceptTarget.pendingChangeAmountDue != null
                  ? ` (difference due ${money(acceptTarget.pendingChangeAmountDue, acceptTarget.currency)}`
                  : ""}
                {acceptTarget.pendingChangeAmountPaid != null && acceptTarget.pendingChangeAmountPaid > 0
                  ? `, already paid ${money(acceptTarget.pendingChangeAmountPaid, acceptTarget.currency)}`
                  : ""}
                {acceptTarget.pendingChangeAmountDue != null ? ")" : ""} — accepting starts{" "}
                {acceptTarget.pendingPlanName ?? "the new plan"} now. Acceptance cannot replace
                payment: if money is still owed, the server will refuse.
              </p>
              <p className="text-sm text-muted">
                Renewal date stays {formatDate(acceptTarget.currentPeriodEndsAtUtc ?? undefined)}
                {acceptTarget.pendingChangeNewPrice != null
                  ? `, and the bill then is ${money(acceptTarget.pendingChangeNewPrice, acceptTarget.currency)}`
                  : ""}
                . The current plan keeps working until you accept.
              </p>
            </div>
            {acceptError ? <div className="mb-3"><Feedback error={acceptError} /></div> : null}
            <Field label="Note" htmlFor="accept-plan-change-reason" optional
              helper="Recorded in the audit log.">
              <Textarea id="accept-plan-change-reason" maxLength={500} value={acceptReason}
                onChange={(e) => setAcceptReason(e.target.value)} />
            </Field>
            <div className="flex flex-col-reverse gap-2 sm:flex-row">
              <Button type="button" variant="outline" className="w-11 shrink-0 px-0" disabled={acceptMut.isPending}
                onClick={() => setAcceptTarget(null)} aria-label="Back" title="Back"><ChevronLeft className="h-5 w-5" aria-hidden /></Button>
              <Button type="submit" className="flex-1" disabled={acceptMut.isPending}>
                {acceptMut.isPending ? "Please wait…" : "Accept plan change"}
              </Button>
            </div>
          </form>
        ) : null}
      </Dialog>
    </>
  );

  if (variant === "requests") {
    const kindIcon = (r: PlatformRequest) =>
      r.kind === "payment" ? Banknote : Layers;
    const detail = selectedRequest;
    const detailPayment = detail?.payment;
    const detailSub = detail?.subscription;
    const history: { label: string; at?: string | null }[] = detail
      ? [
          ...(detailSub?.pendingChangeRequestedAtUtc
            ? [{ label: "Plan change asked", at: detailSub.pendingChangeRequestedAtUtc }]
            : []),
          ...(detailPayment
            ? [
                { label: `Bill ${detailPayment.invoiceNumber ?? ""} payment sent`, at: detailPayment.submittedAtUtc },
                { label: `Paid ${formatDate(detailPayment.paidAtUtc)}`, at: detailPayment.paidAtUtc },
              ]
            : []),
          ...(detail.kind === "plan-scheduled" && detailSub?.pendingChangeAtUtc
            ? [{ label: "Starts at renewal", at: detailSub.pendingChangeAtUtc }]
            : []),
          ...(selectedDecided ? [{ label: selectedDecided.status }] : []),
          ...(!selectedDecided && detail.needsAction
            ? [{ label: `Waiting for platform — ${waitingLabel(detail).toLowerCase()}` }]
            : []),
        ]
      : [];
    return (
      <div className="space-y-3">
        <PageHeader icon={<Inbox />}
          compact
          title="Requests"
          subtitle="Plan and payment requests from businesses, waiting longest first. Accept a payment only when the money has actually arrived."
          chip={
            needsCount > 0 ? (
              <>
                <span aria-hidden className="h-2 w-2 rounded-full bg-danger" />
                {needsCount} need{needsCount === 1 ? "s" : ""} action
              </>
            ) : (
              <>
                <span aria-hidden className="h-2 w-2 rounded-full bg-success" />
                Nothing waiting
              </>
            )
          }
          action={
            <Button variant="outline" size="tool" disabled={query.isFetching || subsQuery.isFetching} onClick={() => { void query.refetch(); void subsQuery.refetch(); }}>
              <RefreshCw className="h-4 w-4" aria-hidden /> {query.isFetching ? "Refreshing…" : "Refresh"}
            </Button>
          }
        />
        <Tabs
          idPrefix="platform-requests"
          label="Request types"
          variant="app"
          value={requestTab}
          onChange={setRequestTab}
          items={[
            { value: "needs" as const, label: "Needs action", shortLabel: "Needs", icon: Inbox, count: needsCount, countTone: "action" as const, countLabel: "need action" },
            { value: "plan" as const, label: "Plan changes", shortLabel: "Plan", icon: Layers },
            { value: "payments" as const, label: "Payments", icon: Banknote },
            { value: "all" as const, label: "All", icon: Clock },
          ]}
        />
        <div className="relative max-w-md">
          <Search className="absolute start-3 top-1/2 h-5 w-5 -translate-y-1/2 text-muted" aria-hidden />
          <Input
            aria-label="Search requests by shop or PAY reference"
            placeholder="Search shop or PAY reference…"
            value={requestSearch}
            onChange={(e) => setRequestSearch(e.target.value)}
            className="ps-10"
          />
        </div>
        <Feedback success={success} error={error} />
        {query.isError && !query.data ? (
          <ErrorState message="Requests could not be loaded." onRetry={() => void query.refetch()} />
        ) : subsQuery.isError && !subsQuery.data ? (
          <p className="rounded-control bg-warning/10 px-3 py-2 text-sm font-medium text-ink" role="alert">
            Plan changes could not be loaded — a plan change may be waiting and not shown here.{" "}
            <button type="button" className="font-semibold underline" onClick={() => void subsQuery.refetch()}>
              Try again
            </button>
          </p>
        ) : null}
        {query.isLoading || subsQuery.isLoading ? (
          <Skeleton className="h-40 w-full" />
        ) : allTabRequests.length === 0 ? (
          <EmptyState
            kind="waiting"
            title={requestSearch ? "No request matches" : "Nothing waiting here"}
            body={requestSearch ? "Check the shop name or PAY reference, or clear the search." : "New plan and payment requests will appear here, waiting longest first."}
          />
        ) : (
          <div className="grid items-start gap-3 lg:grid-cols-[minmax(300px,420px)_minmax(0,1fr)]">
            <ul aria-label="Requests, waiting longest first" className="overflow-hidden rounded-card border border-line bg-surface">
              {allTabRequests.map((r) => {
                const Icon = kindIcon(r);
                const overdue = isOverdueRequest(r);
                const doneEntry = decided.find((d) => d.request.key === r.key);
                const selected = detail?.key === r.key;
                return (
                  <li key={r.key} className="border-b border-line/60 last:border-b-0">
                    <button
                      type="button"
                      aria-current={selected ? "true" : undefined}
                      onClick={() => selectRequest(r)}
                      className={`flex min-h-[56px] w-full items-center gap-2.5 px-3 py-2 text-start ${selected ? "bg-brand-soft" : "hover:bg-warm/70"}`}
                    >
                      <Icon className={`h-[18px] w-[18px] shrink-0 ${overdue ? "text-danger" : "text-brand"}`} aria-hidden />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[15px] font-bold text-ink">{r.tenantName}</span>
                        <span className="block text-[12.5px] text-muted">
                          {r.typeLabel}
                          {r.payment ? ` · ${submissionReference(r.payment)}` : ""}
                          {r.subscription?.pendingPlanName ? ` · to ${r.subscription.pendingPlanName}` : ""}
                        </span>
                      </span>
                      <span className="shrink-0 text-end">
                        {r.amount != null ? (
                          <span className="block text-[15px] font-bold text-ink">{money(r.amount, r.currency)}</span>
                        ) : null}
                        {doneEntry ? (
                          <span className="block text-[12px] font-bold text-brand-deep">{doneEntry.status}</span>
                        ) : overdue ? (
                          <span className="block text-[12px] font-bold text-danger">Overdue · {waitingLabel(r)}</span>
                        ) : (
                          <span className="block text-[12px] text-muted">{waitingLabel(r)}</span>
                        )}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
            {detail ? (
              <section aria-label={`Request from ${detail.tenantName}`} className="rounded-card border border-line bg-surface p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h2 className="text-lg font-bold text-ink">
                      <TenantCell tenantId={detail.tenantId} tenantName={detail.tenantName} />
                    </h2>
                    <p className="text-sm text-muted">
                      {detail.typeLabel}
                      {detailPayment ? ` · ${submissionReference(detailPayment)}` : ""}
                      {detail.submittedAtUtc ? ` · sent ${formatDateTime(detail.submittedAtUtc)}` : ""}
                    </p>
                  </div>
                  {detail.amount != null ? (
                    <p className="text-xl font-extrabold text-ink">{money(detail.amount, detail.currency)}</p>
                  ) : null}
                </div>
                {selectedDecided ? (
                  <p className="mt-3 rounded-control bg-brand-soft px-3 py-2 text-sm font-bold text-brand-deep" role="status">
                    {selectedDecided.status}. The next waiting request is open.
                  </p>
                ) : isOverdueRequest(detail) ? (
                  <p className="mt-3 rounded-control bg-danger-soft px-3 py-2 text-sm font-bold text-danger" role="status">
                    Overdue — {waitingLabel(detail).toLowerCase()} (over 24 hours).
                  </p>
                ) : null}
                <dl className="mt-3 grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
                  {detailPayment ? (
                    <>
                      <div><dt className="text-muted">Sender</dt><dd className="font-medium text-ink">{detailPayment.senderName ? `${detailPayment.senderName}${detailPayment.senderMobile ? ` · ${detailPayment.senderMobile}` : ""}` : "Not given (older payment)"}</dd></div>
                      <div><dt className="text-muted">Method / transaction ID</dt><dd className="font-medium text-ink">{paymentMethodLabel(detailPayment.method)} · <span className="font-mono text-xs">{detailPayment.reference}</span></dd></div>
                      <div><dt className="text-muted">Invoice</dt><dd className="font-medium text-ink"><span className="font-mono text-xs">{detailPayment.invoiceNumber ?? "—"}</span>{invoicePurposeLabel(detailPayment.purpose) ? ` · ${invoicePurposeLabel(detailPayment.purpose)}` : ""}{detailPayment.planName ? ` · ${detailPayment.planName}` : ""}</dd></div>
                      <div><dt className="text-muted">Receipt</dt><dd>{proofLink(detailPayment)}</dd></div>
                      {detailPayment.invoiceOutstanding != null ? (
                        <div><dt className="text-muted">Still owed</dt><dd className="font-medium text-ink">{money(detailPayment.invoiceOutstanding, detailPayment.currency)}{detailPayment.invoiceTotal != null ? ` of ${money(detailPayment.invoiceTotal, detailPayment.currency)}` : ""}</dd></div>
                      ) : null}
                      {factsFor(detailPayment) ? (
                        <div className="sm:col-span-2"><dt className="text-muted">Plan change</dt><dd>{planChangeLine(detailPayment)}</dd></div>
                      ) : null}
                      {detailPayment.nextStep ? (
                        <div className="sm:col-span-2"><dt className="text-muted">Next step</dt><dd className="font-medium text-warning">{detailPayment.nextStep}</dd></div>
                      ) : null}
                      {detailPayment.remarks ? (
                        <div className="sm:col-span-2"><dt className="text-muted">Business note</dt><dd className="text-ink">{detailPayment.remarks}</dd></div>
                      ) : null}
                    </>
                  ) : detailSub ? (
                    <>
                      <div><dt className="text-muted">Plan change</dt><dd className="font-medium text-ink">{detailSub.planName} → {detailSub.pendingPlanName ?? "new plan"}</dd></div>
                      <div><dt className="text-muted">Renewal</dt><dd className="font-medium text-ink">{formatDate(detailSub.currentPeriodEndsAtUtc ?? undefined)}</dd></div>
                      {detail.kind === "plan-scheduled" ? (
                        <div className="sm:col-span-2"><dt className="text-muted">What happens</dt><dd className="text-ink">This change is scheduled and starts at renewal. No platform action is needed.</dd></div>
                      ) : (
                        <div className="sm:col-span-2"><dt className="text-muted">What happens</dt><dd className="text-ink">Nothing is left to pay. Accepting starts the new plan now; the renewal date does not move.</dd></div>
                      )}
                    </>
                  ) : null}
                </dl>
                <h3 className="mt-4 text-sm font-bold text-ink">History</h3>
                <ol className="mt-1.5 space-y-1.5 border-s-2 border-line ps-4 text-sm">
                  {history.map((h, i) => (
                    <li key={`${h.label}-${i}`} className="relative text-ink">
                      <span aria-hidden className="absolute -start-[21px] top-1.5 h-2 w-2 rounded-full bg-brand" />
                      {h.label}
                      {h.at ? <span className="block text-xs text-muted">{formatDateTime(h.at)}</span> : null}
                    </li>
                  ))}
                </ol>
                {!selectedDecided && detail.needsAction ? (
                  <div className="mt-4 flex flex-col gap-2 border-t border-line/60 pt-3 sm:flex-row sm:flex-wrap">
                    {detailPayment ? (
                      <>
                        <Button className="flex-1 sm:flex-none" disabled={busy} onClick={() => openDialog(detailPayment, "verify")}>
                          <CheckCircle2 className="h-[18px] w-[18px]" aria-hidden /> {verifyLabel(detailPayment)}
                        </Button>
                        <Button variant="outline" className="flex-1 sm:flex-none" disabled={busy} onClick={() => openDialog(detailPayment, "correct")}>
                          Ask for corrected details
                        </Button>
                        <Button variant="ghost" className="flex-1 text-danger hover:bg-danger-soft sm:flex-none" disabled={busy} onClick={() => openDialog(detailPayment, "reject")}>
                          <XCircle className="h-[18px] w-[18px]" aria-hidden /> Reject
                        </Button>
                        <Button variant="outline" className="flex-1 sm:flex-none" onClick={() => copyDeepLink(detailPayment.id)}>
                          <Link2 className="h-[18px] w-[18px]" aria-hidden /> {copiedId === detailPayment.id ? "Link copied" : "Copy link"}
                        </Button>
                      </>
                    ) : detailSub ? (
                      <Button disabled={busy} onClick={() => { setAcceptTarget(detailSub); setAcceptReason(""); setAcceptError(null); setError(null); }}>
                        <CheckCircle2 className="h-[18px] w-[18px]" aria-hidden /> Accept plan change
                      </Button>
                    ) : null}
                  </div>
                ) : null}
              </section>
            ) : null}
          </div>
        )}
        {dialogs}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <PageHeader icon={<Banknote />} title="Payment verification" subtitle="Transfers businesses told us about. Open the receipt and confirm only when the money has actually arrived." />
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
      {/* Plan changes with nothing to pay: no payment exists to
          review, so acceptance is the reviewed act that starts
          the new plan. Sourced from the subscriptions list. */}
      {subsQuery.isError && !subsQuery.data ? (
        <p className="rounded-control bg-warning/10 px-3 py-2 text-sm font-medium text-ink" role="alert">
          Plan changes waiting for acceptance could not be loaded — an upgrade with nothing
          to pay may be waiting and not shown here.{" "}
          <button type="button" className="font-semibold underline" onClick={() => void subsQuery.refetch()}>
            Try again
          </button>
        </p>
      ) : awaitingAcceptance.length > 0 ? (
        <section aria-label="Plan changes waiting for acceptance" className="space-y-2">
          <h2 className="text-base font-bold text-ink">
            Plan changes waiting for acceptance ({awaitingAcceptance.length})
          </h2>
          <p className="text-sm text-muted">
            Nothing is left to pay on these upgrades, so there is no payment to check.
            Accepting starts the new plan now; the renewal date does not move.
          </p>
          <ul className="space-y-2">
            {awaitingAcceptance.map((s) => {
              const calc = pendingUpgradeCalc(s as unknown as Record<string, unknown>, null);
              return (
                <ListCard key={s.id} as="li" divide={false} className="p-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0 text-sm">
                      <p className="font-semibold text-ink">
                        <TenantCell tenantId={s.tenantId} tenantName={s.tenantName} />
                      </p>
                      <p className="mt-0.5 text-ink">
                        Plan change: {s.planName} → {s.pendingPlanName ?? "new plan"}
                        {calc.amountDue != null ? ` · difference due ${money(calc.amountDue, s.currency)}` : ""}
                        {calc.amountPaid != null && calc.amountPaid > 0 ? ` · already paid ${money(calc.amountPaid, s.currency)}` : ""}
                        {calc.balance != null ? ` · balance ${money(calc.balance, s.currency)}` : ""}
                        {calc.daysLeft != null && calc.daysInPeriod != null
                          ? ` · ${calc.daysLeft} of ${calc.daysInPeriod} days left when asked`
                          : ""}
                      </p>
                      <p className="text-muted">
                        Current plan keeps working until accepted · renewal{" "}
                        {formatDate(s.currentPeriodEndsAtUtc ?? undefined)}
                        {calc.newPrice != null
                          ? ` · then ${money(calc.newPrice, s.currency)}`
                          : ""}
                      </p>
                    </div>
                    <Button
                      className="shrink-0"
                      disabled={busy}
                      onClick={() => { setAcceptTarget(s); setAcceptReason(""); setAcceptError(null); setError(null); }}
                    >
                      <CheckCircle2 className="h-4 w-4" aria-hidden /> Accept plan change
                    </Button>
                  </div>
                </ListCard>
              );
            })}
          </ul>
        </section>
      ) : null}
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
        <EmptyState kind="waiting" title="No payments waiting" body="No payments are waiting for review." />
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
                {factsFor(p) ? (
                  <div className="flex flex-wrap justify-between gap-x-3">
                    <dt className="text-muted">Plan change</dt>
                    <dd className="text-end">{planChangeLine(p)}</dd>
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
                  <CheckCircle2 className="h-4 w-4" aria-hidden /> {verifyLabel(p)}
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
                  {planChangeLine(p)}
                  {p.nextStep ? (
                    <span className="block text-xs font-medium text-warning">{p.nextStep}</span>
                  ) : null}</td>
                <td className={tdCls}>Paid {formatDate(p.paidAtUtc)}<span className="block text-xs text-muted">Sent {formatDateTime(p.submittedAtUtc)}</span></td>
                <td className={tdCls}>{proofLink(p)}{p.remarks ? <span className="block text-xs text-muted">{p.remarks}</span> : null}</td>
                <td className={tdCls}>
                  <div className="flex gap-2">
                    <Button size="sm" onClick={() => openDialog(p, "verify")}>
                      <CheckCircle2 className="h-4 w-4" aria-hidden /> {verifyLabel(p)}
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
      {dialogs}
    </div>
  );
}
