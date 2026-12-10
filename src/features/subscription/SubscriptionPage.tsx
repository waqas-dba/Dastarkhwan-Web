import { useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { BellRing, CheckCircle2, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { Badge, SkeletonPage } from "@/components/ui/misc";
import { Field, PageHeader, ErrorState, EmptyState, SuccessNote, ConfirmDialog, problemMessage } from "@/components/shared";
import { formatDate, pkr } from "@/lib/format";
import { enumName } from "@/lib/utils";
import { newIdempotencyKey } from "@/lib/idempotency";
import { usePermissions } from "@/lib/auth/useSession";
import { ImageUpload } from "@/features/media/ImageUpload";
import { subscriptionApi } from "./api";

const SUB_STATUS = ["Pending", "Trialing", "Active", "PastDue", "Suspended", "Expired", "Cancelled"] as const;
const INVOICE_STATUS = ["Draft", "Issued", "Paid", "Overdue", "Void"] as const;
const PAYMENT_STATUS = ["PendingReview", "Approved", "Rejected", "Expired"] as const;
const FEATURE_LABELS: Record<string, string> = {
  "store.max_branches": "Branches",
  "ordering.dine_in": "Dine-in ordering",
  "ordering.takeaway": "Takeaway ordering",
  "ordering.whatsapp": "WhatsApp ordering",
  "ordering.delivery": "Delivery ordering",
  "store.digital_menu": "Online menu for customers",
};

function EntitlementState({ e }: { e: { featureKey: string; booleanValue?: boolean | null; numericValue?: number | null; unlimited?: boolean } }) {
  let state: React.ReactNode;
  if (e.unlimited) state = <Badge tone="success">Unlimited</Badge>;
  else if (e.booleanValue != null)
    state = e.booleanValue ? (
      <Badge tone="success"><CheckCircle2 className="h-3.5 w-3.5" aria-hidden /> Included</Badge>
    ) : (
      <Badge tone="neutral"><XCircle className="h-3.5 w-3.5" aria-hidden /> Not included</Badge>
    );
  else if (e.numericValue != null) state = <Badge tone="info">Up to {e.numericValue}</Badge>;
  else state = <Badge tone="warning">Not set up yet</Badge>;
  return (
    <li className="flex items-center justify-between gap-2 py-1.5">
      <span>{FEATURE_LABELS[e.featureKey] ?? e.featureKey}</span>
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
  const [payForm, setPayForm] = useState({ invoiceId: "", method: "BankTransfer", reference: "", amount: "", remarks: "" });
  const [proofUrl, setProofUrl] = useState<string | null>(null);
  const [changePlanId, setChangePlanId] = useState("");
  const [cycle, setCycle] = useState("0");
  const [cancelOpen, setCancelOpen] = useState(false);
  const payKey = useRef<string>(newIdempotencyKey());

  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setErr(null);
    setMsg(null);
    try {
      await fn();
      setMsg(ok);
      await queryClient.invalidateQueries({ queryKey: ["subscription"] });
    } catch (e) {
      setErr(problemMessage(e));
    }
  };

  if (current.isLoading) return <SkeletonPage />;
  if (current.isError || !current.data)
    return (
      <div>
        <PageHeader title="Plan & bills" />
        <ErrorState message={problemMessage(current.error)} onRetry={() => void current.refetch()} />
      </div>
    );
  const sub = current.data;
  const status = enumName(sub.status, SUB_STATUS);
  const unreadAlerts = (alerts.data?.items ?? []).filter((a) => !a.isRead);
  const unpaidInvoices = (invoices.data?.items ?? []).filter((i) => Number(i.outstanding) > 0);

  return (
    <div>
      <PageHeader title="Plan & bills" subtitle="Your Dastarkhwan plan, what it includes, and your bills." />
      {msg ? <div className="mb-4"><SuccessNote>{msg}</SuccessNote></div> : null}
      {err ? <div className="mb-4"><ErrorState message={err} /></div> : null}

      {unreadAlerts.length > 0 ? (
        <section className="mb-6 rounded-xl border border-warning/50 bg-warning/10 p-5" aria-label="Important messages">
          <h2 className="mb-2 flex items-center gap-2 font-semibold text-warning">
            <BellRing className="h-5 w-5" aria-hidden /> Important messages
          </h2>
          <ul className="space-y-2">
            {unreadAlerts.map((a) => (
              <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <span>
                  {a.planName}: {pkr(a.amountDue, a.currency === "PKR" ? "en-PK" : undefined)} due
                  {a.invoiceNumber ? ` · Bill ${a.invoiceNumber}` : ""}
                  {a.daysRemaining != null ? ` · ${a.daysRemaining} days left` : ""}
                  {a.graceEndsAtUtc ? ` · pay by ${formatDate(a.graceEndsAtUtc)}` : ""}
                </span>
                <Button size="sm" variant="outline" onClick={() => void run(() => subscriptionApi.markAlertRead(a.id), "Marked as read.")}>
                  Mark as read
                </Button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-2">
        <section className="rounded-xl border border-line bg-surface p-5" aria-label="Your plan">
          <h2 className="mb-2 text-lg font-semibold">Your plan: {sub.planName}</h2>
          <dl className="space-y-1 text-base">
            <div className="flex justify-between"><dt>Status</dt><dd><Badge tone={status === "Active" || status === "Trialing" ? "success" : status === "PastDue" ? "warning" : "danger"}>{status === "Trialing" ? "Free trial" : status}</Badge></dd></div>
            <div className="flex justify-between"><dt>Price</dt><dd>{pkr(sub.agreedPrice)} {Number(sub.billingCycle) === 1 ? "per year" : "per month"}</dd></div>
            {sub.trialEndsAtUtc ? <div className="flex justify-between"><dt>Free trial ends</dt><dd>{formatDate(sub.trialEndsAtUtc)}</dd></div> : null}
            {sub.currentPeriodEndsAtUtc ? <div className="flex justify-between"><dt>Paid until</dt><dd>{formatDate(sub.currentPeriodEndsAtUtc)}</dd></div> : null}
            {sub.graceEndsAtUtc ? <div className="flex justify-between"><dt>Extra time to pay until</dt><dd>{formatDate(sub.graceEndsAtUtc)}</dd></div> : null}
            {sub.cancelAtUtc ? <div className="flex justify-between"><dt>Cancels on</dt><dd>{formatDate(sub.cancelAtUtc)}</dd></div> : null}
          </dl>
          <h3 className="mb-1 mt-4 font-semibold">What your plan includes</h3>
          {(sub.entitlements ?? []).length === 0 ? (
            <p className="text-sm text-warning">Your plan details are not set up yet. Please contact Dastarkhwan support — some features may show as not included until this is done.</p>
          ) : (
            <ul className="divide-y divide-line">
              {(sub.entitlements ?? []).map((e) => (
                <EntitlementState key={e.featureKey} e={e} />
              ))}
            </ul>
          )}
          {can("subscription.manage") ? (
            <div className="mt-4 space-y-3">
              <Field label="Change to another plan" htmlFor="planChange" helper="The change starts when your current paid time ends — never in the middle.">
                <div className="flex flex-wrap gap-2">
                  <Select id="planChange" value={changePlanId} onChange={(e) => setChangePlanId(e.target.value)} className="max-w-[240px]">
                    <option value="">Choose a plan…</option>
                    {(plans.data ?? []).map((p) => (
                      <option key={p.id} value={String(p.publishedVersionId ?? "")}>
                        {p.name} — {p.monthlyPrice != null ? `${pkr(p.monthlyPrice)}/month` : ""}
                      </option>
                    ))}
                  </Select>
                  <Select aria-label="Billing period" value={cycle} onChange={(e) => setCycle(e.target.value)} className="max-w-[150px]">
                    <option value="0">Monthly</option>
                    <option value="1">Yearly</option>
                  </Select>
                  <Button
                    variant="outline"
                    disabled={!changePlanId}
                    onClick={() => void run(() => subscriptionApi.planChange(changePlanId, Number(cycle), null), "Plan change saved. It will start at your next renewal.")}
                  >
                    Save plan change
                  </Button>
                </div>
              </Field>
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="outline"
                  onClick={() => {
                    const versionId = String(sub.planVersionId ?? (sub as Record<string, unknown>).planVersionId ?? "");
                    if (versionId) void run(() => subscriptionApi.renew(versionId, Number(sub.billingCycle) || 0), "Renewed.");
                  }}
                >
                  Renew this plan
                </Button>
                <Button variant="ghost" onClick={() => setCancelOpen(true)}>
                  Cancel my plan
                </Button>
              </div>
            </div>
          ) : null}
        </section>

        <section className="rounded-xl border border-line bg-surface p-5" aria-label="How to pay">
          <h2 className="mb-2 text-lg font-semibold">How to pay your bill</h2>
          {(instructions.data ?? []).filter((i) => i.active).length === 0 ? (
            <p className="text-sm text-muted">Payment details are not available right now. Please contact Dastarkhwan.</p>
          ) : (
            <ul className="mb-4 space-y-2">
              {(instructions.data ?? []).filter((i) => i.active).map((i) => (
                <li key={i.id} className="rounded-lg bg-brand-soft/60 px-3 py-2 text-sm">
                  <span className="font-semibold">{i.method}</span> — {i.accountTitle} · <bdi>{i.accountNumber}</bdi>
                  {i.instructions ? <span className="block text-muted">{i.instructions}</span> : null}
                </li>
              ))}
            </ul>
          )}
          {can("subscription.payments.submit") ? (
            <>
              <h3 className="mb-2 font-semibold">I have paid — tell us</h3>
              <p className="mb-3 text-sm text-muted">After you send the money, tell us here. We will check and confirm — your plan is not active until we confirm.</p>
              <Field label="Which bill?" htmlFor="payInvoice">
                <Select id="payInvoice" value={payForm.invoiceId} onChange={(e) => setPayForm((f) => ({ ...f, invoiceId: e.target.value }))}>
                  <option value="">Choose a bill…</option>
                  {unpaidInvoices.map((i) => (
                    <option key={i.id} value={i.id}>
                      Bill {i.number} — {pkr(i.outstanding)} to pay
                    </option>
                  ))}
                </Select>
              </Field>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="How did you pay?" htmlFor="payMethod">
                  <Select id="payMethod" value={payForm.method} onChange={(e) => setPayForm((f) => ({ ...f, method: e.target.value }))}>
                    <option value="BankTransfer">Bank transfer</option>
                    <option value="JazzCash">JazzCash</option>
                    <option value="Easypaisa">Easypaisa</option>
                    <option value="Cash">Cash (in person)</option>
                  </Select>
                </Field>
                <Field label="Amount (Rs)" htmlFor="payAmount">
                  <Input id="payAmount" type="number" inputMode="decimal" value={payForm.amount} onChange={(e) => setPayForm((f) => ({ ...f, amount: e.target.value }))} />
                </Field>
              </div>
              <Field label="Transaction reference" htmlFor="payRef" helper="The number your bank or app gave you.">
                <Input id="payRef" value={payForm.reference} onChange={(e) => setPayForm((f) => ({ ...f, reference: e.target.value }))} />
              </Field>
              <Field label="Anything else?" htmlFor="payRemarks" optional>
                <Input id="payRemarks" value={payForm.remarks} onChange={(e) => setPayForm((f) => ({ ...f, remarks: e.target.value }))} />
              </Field>
              <div className="mb-4">
                <p className="mb-1 text-sm font-medium text-ink">
                  Picture of your payment receipt <span className="font-normal text-muted">(optional — it helps us confirm faster)</span>
                </p>
                <ImageUpload id="payProof" purpose="payment-proof" value={proofUrl} onChange={setProofUrl} />
              </div>
              <Button
                className="w-full"
                disabled={!payForm.invoiceId || !payForm.reference.trim() || !payForm.amount}
                onClick={() =>
                  void run(async () => {
                    await subscriptionApi.submitPayment({
                      invoiceId: payForm.invoiceId,
                      method: payForm.method,
                      reference: payForm.reference.trim(),
                      paidAtUtc: new Date().toISOString(),
                      amount: Number(payForm.amount),
                      remarks: payForm.remarks || null,
                      idempotencyKey: payKey.current,
                      proofUrl,
                    });
                    setProofUrl(null);
                    payKey.current = newIdempotencyKey();
                  }, "Sent for checking. We will confirm your payment soon — it is not confirmed yet.")
                }
              >
                Tell us I paid
              </Button>
            </>
          ) : null}
        </section>
      </div>

      <section className="mt-6 rounded-xl border border-line bg-surface p-5" aria-label="Bills">
        <h2 className="mb-3 text-lg font-semibold">Bills</h2>
        {(invoices.data?.items ?? []).length === 0 ? <EmptyState title="No bills yet" /> : null}
        <ul className="divide-y divide-line">
          {(invoices.data?.items ?? []).map((i) => (
            <li key={i.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span>
                Bill <bdi className="font-semibold">{i.number}</bdi>{" "}
                <span className="text-sm text-muted">{formatDate(i.periodStartUtc)} – {formatDate(i.periodEndUtc)} · pay by {formatDate(i.dueAtUtc)}</span>
              </span>
              <span className="flex items-center gap-2">
                <bdi className="font-semibold">{pkr(i.total)}</bdi>
                {i.outstanding > 0 ? <span className="text-sm text-warning">{pkr(i.outstanding)} still to pay</span> : null}
                <Badge tone={enumName(i.status, INVOICE_STATUS) === "Paid" ? "success" : enumName(i.status, INVOICE_STATUS) === "Overdue" ? "danger" : "neutral"}>
                  {enumName(i.status, INVOICE_STATUS)}
                </Badge>
              </span>
            </li>
          ))}
        </ul>
      </section>

      <section className="mt-6 rounded-xl border border-line bg-surface p-5" aria-label="Payments you told us about">
        <h2 className="mb-3 text-lg font-semibold">Payments you told us about</h2>
        {(payments.data?.items ?? []).length === 0 ? <p className="text-sm text-muted">None yet.</p> : null}
        <ul className="divide-y divide-line">
          {(payments.data?.items ?? []).map((p) => (
            <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
              <span>
                {pkr(p.amount)} · {String(p.method)} · Ref <bdi>{p.reference}</bdi> · {formatDate(p.submittedAtUtc)}
              </span>
              <Badge tone={enumName(p.status, PAYMENT_STATUS) === "Approved" ? "success" : enumName(p.status, PAYMENT_STATUS) === "Rejected" ? "danger" : "warning"}>
                {enumName(p.status, PAYMENT_STATUS) === "PendingReview" ? "Waiting for checking" : enumName(p.status, PAYMENT_STATUS)}
              </Badge>
            </li>
          ))}
        </ul>
      </section>

      <section className="mt-6 rounded-xl border border-line bg-surface p-5" aria-label="Plan history">
        <h2 className="mb-3 text-lg font-semibold">Plan history</h2>
        <ul className="space-y-1 text-sm text-muted">
          {((history.data?.items ?? []) as Record<string, unknown>[]).map((h, i) => (
            <li key={String(h.id ?? i)}>
              {String(h.operation ?? h.Operation ?? "")} — {h.occurredAtUtc ? formatDate(String(h.occurredAtUtc)) : ""}
              {h.reason ? ` · ${String(h.reason)}` : ""}
            </li>
          ))}
        </ul>
        {(history.data?.items ?? []).length === 0 ? <p className="text-sm text-muted">Nothing yet.</p> : null}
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
                <span className="font-medium text-ink">{a.operation}</span>{" "}
                <span className="text-muted">· {a.entityType}</span>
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
        body="Your plan will end when your current paid time ends. Your shop will stop taking orders after that."
        confirmLabel="Yes, cancel at period end"
        destructive
        onClose={() => setCancelOpen(false)}
        onConfirm={() => {
          setCancelOpen(false);
          void run(() => subscriptionApi.cancel(null), "Your plan will end when the current period ends.");
        }}
      />
    </div>
  );
}
