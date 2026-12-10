import { useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, MessageCircle, Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { SkeletonPage } from "@/components/ui/misc";
import { Field, PageHeader, ErrorState, SuccessNote, problemMessage } from "@/components/shared";
import { Dialog } from "@/components/ui/dialog";
import { FulfillmentBadge, OrderStatusBadge, PaymentStatusBadge } from "@/components/shared/StatusBadge";
import { formatDateTime, pkr } from "@/lib/format";
import { enumName } from "@/lib/utils";
import { FULFILLMENT_STATUS, ORDER_CHANNEL, ORDER_STATUS, ORDER_TYPE, PAYMENT_STATUS } from "@/lib/enums";
import { newIdempotencyKey } from "@/lib/idempotency";
import { usePermissions } from "@/lib/auth/useSession";
import { TeamMemberPicker } from "@/components/shared/TeamMemberPicker";
import { ordersApi } from "./api";

/** The legal next steps, mirroring the backend's transition table (display
 *  only — the server decides and refuses anything illegal). */
const NEXT: Record<string, { to: number; label: string; danger?: boolean; reason?: boolean }[]> = {
  PendingConfirmation: [
    { to: 1, label: "Accept order" },
    { to: 5, label: "Refuse order", danger: true, reason: true },
  ],
  Confirmed: [
    { to: 2, label: "Start preparing" },
    { to: 6, label: "Cancel order", danger: true, reason: true },
  ],
  Preparing: [
    { to: 3, label: "Food is ready" },
    { to: 6, label: "Cancel order", danger: true, reason: true },
  ],
  Ready: [{ to: 4, label: "Complete order" }],
  Completed: [],
  Rejected: [],
  Cancelled: [],
};

export default function OrderDetailPage() {
  const { id = "" } = useParams();
  const queryClient = useQueryClient();
  const { can } = usePermissions();
  const order = useQuery({ queryKey: ["orders", id], queryFn: () => ordersApi.get(id) });
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [pendingAction, setPendingAction] = useState<{ to: number; label: string; reason?: boolean } | null>(null);
  const [reason, setReason] = useState("");
  const [riderId, setRiderId] = useState<string | null>(null);
  const [waBusy, setWaBusy] = useState(false);
  const paymentKey = useRef<string>(newIdempotencyKey());
  const refundKey = useRef<string>(newIdempotencyKey());

  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: ["orders", id] });
    await queryClient.invalidateQueries({ queryKey: ["orders", "list"] });
  };
  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setErr(null);
    setMsg(null);
    try {
      await fn();
      setMsg(ok);
      await refresh();
    } catch (e) {
      setErr(problemMessage(e));
    }
  };

  if (order.isLoading) return <SkeletonPage />;
  if (order.isError || !order.data)
    return <ErrorState message={problemMessage(order.error)} onRetry={() => void order.refetch()} />;
  const o = order.data;
  // Rider picker: untouched = keep showing the rider already on the order.
  const riderValue = riderId ?? o.assignedRiderUserId ?? "";
  const statusName = enumName(o.status, ORDER_STATUS);
  const typeName = enumName(o.orderType, ORDER_TYPE);
  const outstanding = Math.max(0, o.total - o.amountPaid + o.amountRefunded);
  const canUpdate = can("orders.update");
  const actions = NEXT[statusName] ?? [];
  const fulfillmentName = enumName(o.fulfillmentStatus, FULFILLMENT_STATUS);

  return (
    <div>
      <Link to="/app/orders" className="mb-2 inline-flex min-h-touch items-center gap-1 font-semibold text-brand">
        <ArrowLeft className="h-5 w-5" aria-hidden /> All orders
      </Link>
      <PageHeader
        title={`Order ${o.orderNumber}`}
        subtitle={`${o.customerName} · ${o.customerPhone} · ${typeName} · ${enumName(o.channel, ORDER_CHANNEL)} · ${formatDateTime(o.createdAtUtc)}`}
        action={
          <Link to={`/app/orders/${o.id}/receipt`}>
            <Button variant="outline">
              <Printer className="h-5 w-5" aria-hidden /> Bill / receipt
            </Button>
          </Link>
        }
      />
      <div className="mb-4 flex flex-wrap gap-2">
        <OrderStatusBadge status={o.status} />
        <PaymentStatusBadge status={o.paymentStatus} />
        <FulfillmentBadge status={o.fulfillmentStatus} />
        {o.discountRequiresApproval ? <span className="text-sm font-medium text-warning">Discount needs approval</span> : null}
      </div>
      {msg ? <div className="mb-4"><SuccessNote>{msg}</SuccessNote></div> : null}
      {err ? <div className="mb-4"><ErrorState message={err} /></div> : null}

      <div className="grid gap-4 lg:grid-cols-3">
        <section className="rounded-xl border border-line bg-surface p-5 lg:col-span-2" aria-label="Items">
          <h2 className="mb-3 text-lg font-semibold">Items</h2>
          <ul className="divide-y divide-line">
            {o.items.map((item) => (
              <li key={item.id} className="py-2">
                <div className="flex justify-between gap-2">
                  <span>
                    <bdi className="font-semibold">{item.quantity} ×</bdi> {item.productName}
                    {item.variantName ? <span className="text-muted"> ({item.variantName})</span> : ""}
                    {item.productNameUrdu ? <span lang="ur" className="urdu-prose ms-1 text-muted">{item.productNameUrdu}</span> : ""}
                  </span>
                  <bdi className="font-semibold">{pkr(item.lineTotal)}</bdi>
                </div>
                {item.modifiers.length > 0 ? (
                  <p className="text-sm text-muted">
                    {item.modifiers.map((m) => `${m.modifierName}${m.priceDelta > 0 ? ` (+${pkr(m.priceDelta)})` : ""}`).join(", ")}
                  </p>
                ) : null}
                {item.notes ? <p className="text-sm text-muted">Customer note: {item.notes}</p> : null}
                {item.prepNotes ? <p className="text-sm text-warning">Kitchen note: {item.prepNotes}</p> : null}
              </li>
            ))}
          </ul>
          <dl className="mt-4 space-y-1 border-t border-line pt-3 text-base">
            <div className="flex justify-between"><dt>Items total</dt><dd>{pkr(o.subtotal)}</dd></div>
            {o.discountAmount > 0 ? (
              <div className="flex justify-between"><dt>Discount{o.discountReason ? ` (${o.discountReason})` : ""}</dt><dd>−{pkr(o.discountAmount)}</dd></div>
            ) : null}
            {o.taxAmount > 0 ? (
              <div className="flex justify-between"><dt>Tax ({o.taxRatePercent}%)</dt><dd>{pkr(o.taxAmount)}</dd></div>
            ) : null}
            {o.serviceChargeAmount > 0 ? (
              <div className="flex justify-between"><dt>Service charge ({o.serviceChargeRatePercent}%)</dt><dd>{pkr(o.serviceChargeAmount)}</dd></div>
            ) : null}
            {o.deliveryCharge > 0 ? (
              <div className="flex justify-between"><dt>Delivery</dt><dd>{pkr(o.deliveryCharge)}</dd></div>
            ) : null}
            <div className="flex justify-between text-lg font-bold"><dt>Total</dt><dd>{pkr(o.total)}</dd></div>
            <div className="flex justify-between"><dt>Paid</dt><dd>{pkr(o.amountPaid)}</dd></div>
            {o.amountRefunded > 0 ? (
              <div className="flex justify-between"><dt>Refunded</dt><dd>{pkr(o.amountRefunded)}</dd></div>
            ) : null}
            <div className="flex justify-between font-semibold"><dt>Still to collect</dt><dd>{pkr(outstanding)}</dd></div>
          </dl>
          {o.deliveryAddress ? (
            <p className="mt-3 text-sm">
              <span className="font-semibold">Deliver to:</span> {o.deliveryAddress}
              {o.deliveryInstructions ? ` — ${o.deliveryInstructions}` : ""}
            </p>
          ) : null}
          {o.notes ? <p className="mt-2 text-sm"><span className="font-semibold">Note:</span> {o.notes}</p> : null}
          {o.customerWhatsAppUrl ? (
            <span className="mt-3 inline-block">
              <Button
                variant="accent"
                disabled={waBusy}
                onClick={() => {
                  // Prefer the server-composed link (order written out for
                  // the customer); if that fails, fall back to the plain
                  // chat link the API already gave us. Either way the
                  // message opens in WhatsApp and a person presses send —
                  // nothing is sent automatically.
                  setWaBusy(true);
                  ordersApi
                    .whatsAppLink(o.id)
                    .then((r) => window.open(r.url, "_blank", "noreferrer"))
                    .catch(() => window.open(o.customerWhatsAppUrl as string, "_blank", "noreferrer"))
                    .finally(() => setWaBusy(false));
                }}
              >
                <MessageCircle className="h-5 w-5" aria-hidden /> {waBusy ? "Opening WhatsApp…" : "Message customer on WhatsApp"}
              </Button>
            </span>
          ) : null}
        </section>

        <div className="space-y-4">
          {canUpdate && actions.length > 0 ? (
            <section className="rounded-xl border border-line bg-surface p-5" aria-label="Next steps">
              <h2 className="mb-3 text-lg font-semibold">What next?</h2>
              <div className="space-y-2">
                {actions.map((a) => (
                  <Button
                    key={a.to}
                    variant={a.danger ? "destructive" : "primary"}
                    className="w-full"
                    onClick={() => {
                      if (a.reason) {
                        setReason("");
                        setPendingAction(a);
                      } else {
                        void run(() => ordersApi.transition(o.id, a.to, null, o.concurrencyStamp), "Done.");
                      }
                    }}
                  >
                    {a.label}
                  </Button>
                ))}
              </div>
            </section>
          ) : null}

          {canUpdate && statusName === "Ready" ? (
            <section className="rounded-xl border border-line bg-surface p-5" aria-label="Hand over or deliver">
              <h2 className="mb-3 text-lg font-semibold">Hand over / delivery</h2>
              <p className="mb-3 text-sm text-muted">Now: {fulfillmentName}</p>
              <div className="space-y-2">
                {(typeName === "Takeaway" || typeName === "WalkIn" || typeName === "DineIn") && fulfillmentName === "AwaitingPickup" ? (
                  <Button className="w-full" variant="outline" onClick={() => void run(() => ordersApi.fulfillment(o.id, 1), "Handed over.")}>
                    Handed to customer
                  </Button>
                ) : null}
                {typeName === "Delivery" && fulfillmentName === "AwaitingDispatch" ? (
                  <Button className="w-full" variant="outline" onClick={() => void run(() => ordersApi.fulfillment(o.id, 3), "Sent out for delivery.")}>
                    Sent out for delivery
                  </Button>
                ) : null}
                {typeName === "Delivery" && fulfillmentName === "Dispatched" ? (
                  <>
                    <Button className="w-full" variant="outline" onClick={() => void run(() => ordersApi.fulfillment(o.id, 4), "Delivered.")}>
                      Delivered
                    </Button>
                    <Button className="w-full" variant="ghost" onClick={() => void run(() => ordersApi.fulfillment(o.id, 5, "Could not deliver"), "Marked as delivery failed.")}>
                      Delivery failed
                    </Button>
                  </>
                ) : null}
              </div>
              {typeName === "Delivery" ? (
                <div className="mt-4">
                  <Field label="Who will deliver?" htmlFor="rider" helper="Pick one of your team members, or choose “No rider” to remove the rider.">
                    <TeamMemberPicker id="rider" value={riderValue} onChange={setRiderId} nobodyLabel="No rider" />
                  </Field>
                  <Button variant="outline" onClick={() => void run(() => ordersApi.assignRider(o.id, riderValue || null), "Rider updated.")}>
                    Save rider
                  </Button>
                </div>
              ) : null}
            </section>
          ) : null}

          {can("payments.confirm") && outstanding > 0 && statusName !== "Cancelled" && statusName !== "Rejected" ? (
            <section className="rounded-xl border border-line bg-surface p-5" aria-label="Take payment">
              <h2 className="mb-2 text-lg font-semibold">Take payment</h2>
              <p className="mb-3 text-sm text-muted">
                The full amount still to collect is <bdi className="font-semibold text-ink">{pkr(outstanding)}</bdi>. Part payments are not supported — collect it all at once.
              </p>
              <PaymentForm
                amount={outstanding}
                onSubmit={(method, reference) =>
                  void run(async () => {
                    await ordersApi.recordPayment(o.id, { amount: outstanding, method, idempotencyKey: paymentKey.current, reference });
                    paymentKey.current = newIdempotencyKey();
                  }, "Payment recorded. Thank you.")
                }
              />
            </section>
          ) : null}

          {can("sales.refund") && o.amountPaid > o.amountRefunded ? (
            <section className="rounded-xl border border-line bg-surface p-5" aria-label="Refund">
              <h2 className="mb-2 text-lg font-semibold">Give a refund</h2>
              <PaymentForm
                amount={o.amountPaid - o.amountRefunded}
                submitLabel="Give refund"
                onSubmit={(method, reference) =>
                  void run(async () => {
                    await ordersApi.refund(o.id, { amount: o.amountPaid - o.amountRefunded, method, idempotencyKey: refundKey.current, reference });
                    refundKey.current = newIdempotencyKey();
                  }, "Refund recorded.")
                }
              />
            </section>
          ) : null}

          <section className="rounded-xl border border-line bg-surface p-5" aria-label="History">
            <h2 className="mb-3 text-lg font-semibold">What happened</h2>
            <ol className="space-y-2 text-sm">
              {[...o.history].reverse().map((h) => (
                <li key={h.id} className="border-s-2 border-brand-soft ps-3">
                  <span className="font-medium">
                    {Number(h.kind ?? 0) === 1
                      ? `Delivery step: ${enumName(h.toFulfillmentStatus ?? "", FULFILLMENT_STATUS)}`
                      : enumName(h.toStatus, ORDER_STATUS)}
                  </span>{" "}
                  <span className="text-muted">{formatDateTime(h.createdAtUtc)}</span>
                  {h.reason ? <span className="block text-muted">Reason: {h.reason}</span> : null}
                </li>
              ))}
            </ol>
            {o.payments.length > 0 ? (
              <>
                <h3 className="pt-2 font-semibold">Payments</h3>
                <ul className="space-y-1 text-sm">
                  {o.payments.map((p) => (
                    <li key={p.id}>
                      {pkr(p.amount)} — {Number(p.method) === 0 ? "Cash" : "Bank transfer"} · {enumName(p.status, PAYMENT_STATUS)} · {formatDateTime(p.createdAtUtc)}
                      {p.reference ? ` · Ref: ${p.reference}` : ""}
                    </li>
                  ))}
                </ul>
              </>
            ) : null}
          </section>
        </div>
      </div>

      <Dialog
        open={pendingAction !== null}
        onClose={() => setPendingAction(null)}
        title={pendingAction?.label ?? ""}
      >
        <p className="mb-3 text-base">
          {pendingAction?.to === 5
            ? "The customer will see this order as refused. Please write why."
            : "This order will be cancelled. Please write why."}
        </p>
        <Field label="Reason" htmlFor="actionReason">
          <Input id="actionReason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Write the reason" />
        </Field>
        <div className="flex gap-2">
          <Button variant="outline" className="flex-1" onClick={() => setPendingAction(null)}>
            Go back
          </Button>
          <Button
            variant="destructive"
            className="flex-1"
            disabled={!reason.trim()}
            onClick={() => {
              const action = pendingAction;
              setPendingAction(null);
              if (action) void run(() => ordersApi.transition(o.id, action.to, reason.trim(), o.concurrencyStamp), "Done.");
            }}
          >
            {pendingAction?.label ?? "Confirm"}
          </Button>
        </div>
      </Dialog>
    </div>
  );
}

function PaymentForm({
  amount,
  submitLabel = "Payment taken",
  onSubmit,
}: {
  amount: number;
  submitLabel?: string;
  onSubmit: (method: number, reference: string | null) => void;
}) {
  const [method, setMethod] = useState("0");
  const [reference, setReference] = useState("");
  return (
    <div>
      <p className="mb-2 text-lg font-bold">{pkr(amount)}</p>
      <Field label="How did they pay?" htmlFor="payMethod">
        <Select id="payMethod" value={method} onChange={(e) => setMethod(e.target.value)}>
          <option value="0">Cash</option>
          <option value="1">Bank transfer</option>
        </Select>
      </Field>
      <Field label="Reference" htmlFor="payRef" optional helper="For bank transfers, the transaction reference.">
        <Input id="payRef" value={reference} onChange={(e) => setReference(e.target.value)} />
      </Field>
      <Button className="w-full" onClick={() => onSubmit(Number(method), reference || null)}>
        {submitLabel}
      </Button>
    </div>
  );
}
