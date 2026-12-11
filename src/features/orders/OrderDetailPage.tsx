import { useId, useRef, useState } from "react";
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
import { FULFILLMENT_STATUS, ORDER_CHANNEL, ORDER_STATUS, ORDER_TYPE, PAYMENT_INTENT, PAYMENT_STATUS } from "@/lib/enums";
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
    // Cancel from Pending is legal and needs no reason (backend table).
    { to: 6, label: "Cancel order", danger: true },
  ],
  Confirmed: [
    { to: 2, label: "Start preparing" },
    { to: 6, label: "Cancel order", danger: true, reason: true },
  ],
  Preparing: [
    { to: 3, label: "Food is ready" },
    { to: 6, label: "Cancel order", danger: true, reason: true },
  ],
  Ready: [
    { to: 4, label: "Complete order" },
    { to: 6, label: "Cancel order", danger: true, reason: true },
  ],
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
  const [failOpen, setFailOpen] = useState(false);
  const [failReason, setFailReason] = useState("");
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
  const canKitchen = can("kitchen.update");
  const fulfillmentName = enumName(o.fulfillmentStatus, FULFILLMENT_STATUS);
  // Kitchen moves (Preparing/Ready) are open to kitchen.update via the
  // kitchen route; every other transition needs orders.update (M15).
  const actions = (NEXT[statusName] ?? []).filter(
    (a) => canUpdate || (canKitchen && (a.to === 2 || a.to === 3)),
  );
  const terminal = ["Completed", "Rejected", "Cancelled"].includes(statusName);
  const fulfillmentDone =
    typeName === "Delivery" ? fulfillmentName === "Delivered" : fulfillmentName === "HandedOver";
  const refundable = o.amountPaid - o.amountRefunded;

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
        {o.discountApprovalExercised ? <span className="text-sm font-medium text-warning">Large discount — approved at order time{o.discountApprovalThresholdPercent != null ? ` (over ${o.discountApprovalThresholdPercent}%)` : ""}</span> : null}
        {o.isPossibleDuplicate ? <span className="text-sm font-medium text-warning">Maybe a repeat order — please check before cooking</span> : null}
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
          {o.paymentIntent != null ? (
            <p className="mt-2 text-sm">
              <span className="font-semibold">To pay:</span>{" "}
              {{ CashAtCounter: "cash at the counter", CashOnDelivery: "cash on delivery", ManualTransfer: "bank transfer" }[enumName(o.paymentIntent, PAYMENT_INTENT)] ?? enumName(o.paymentIntent, PAYMENT_INTENT)}
            </p>
          ) : null}
          {o.deliveryDistanceKm != null ? (
            <p className="mt-2 text-sm"><span className="font-semibold">Delivery distance:</span> {o.deliveryDistanceKm} km</p>
          ) : null}
          {o.dispatchedAtUtc ? <p className="mt-2 text-sm">Sent out {formatDateTime(o.dispatchedAtUtc)}{o.deliveredAtUtc ? ` · delivered ${formatDateTime(o.deliveredAtUtc)}` : ""}</p> : null}
          {o.tableSessionId ? (
            <p className="mt-2 text-sm">
              <Link to={`/app/tables/sessions/${o.tableSessionId}`} className="font-semibold text-brand">
                Open this table&apos;s bill
              </Link>
            </p>
          ) : null}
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
          {actions.length > 0 ? (
            <section className="rounded-xl border border-line bg-surface p-5" aria-label="Next steps">
              <h2 className="mb-3 text-lg font-semibold">What next?</h2>
              <div className="space-y-2">
                {actions.map((a) => {
                  const completeBlocked = a.to === 4 && !fulfillmentDone;
                  // Backend refuses refuse/cancel while collected money is
                  // unrefunded (orders.refund_required) — do not offer a
                  // button that must fail; the hint below names the step.
                  const refundBlocked = (a.to === 5 || a.to === 6) && refundable > 0;
                  return (
                    <Button
                      key={a.to}
                      variant={a.danger ? "destructive" : "primary"}
                      className="w-full"
                      disabled={completeBlocked || refundBlocked}
                      onClick={() => {
                        if (a.reason) {
                          setReason("");
                          setPendingAction(a);
                        } else if (!canUpdate && canKitchen && (a.to === 2 || a.to === 3)) {
                          void run(() => ordersApi.kitchenTransition(o.id, a.to, null), "Done.");
                        } else {
                          void run(() => ordersApi.transition(o.id, a.to, null, o.concurrencyStamp), "Done.");
                        }
                      }}
                    >
                      {a.label}
                    </Button>
                  );
                })}
                {statusName === "Ready" && !fulfillmentDone && canUpdate ? (
                  <p className="text-sm text-muted">
                    {typeName === "Delivery"
                      ? "Mark the order Delivered below first, then it can be completed."
                      : "Hand the food to the customer below first, then the order can be completed."}
                  </p>
                ) : null}
                {refundable > 0 && !terminal ? (
                  <p className="text-sm text-muted">
                    Money was taken for this order ({pkr(refundable)}). Give a refund{" "}
                    {can("payments.confirm") ? "below" : "(ask a team member who can take payments)"}{" "}
                    before refusing or cancelling — the system will not cancel a paid order.
                  </p>
                ) : null}
              </div>
            </section>
          ) : null}

          {canUpdate && (statusName === "Ready" || (typeName === "Delivery" && !terminal && fulfillmentName !== "Delivered")) ? (
            <section className="rounded-xl border border-line bg-surface p-5" aria-label="Hand over or deliver">
              <h2 className="mb-3 text-lg font-semibold">{statusName === "Ready" ? "Hand over / delivery" : "Delivery rider"}</h2>
              <p className="mb-3 text-sm text-muted">Now: {fulfillmentName}</p>
              {statusName === "Ready" ? (
              <div className="space-y-2">
                {(typeName === "Takeaway" || typeName === "WalkIn" || typeName === "DineIn") && fulfillmentName === "AwaitingPickup" ? (
                  <Button className="w-full" variant="outline" onClick={() => void run(() => ordersApi.fulfillment(o.id, 1), "Handed over.")}>
                    Handed to customer
                  </Button>
                ) : null}
                {typeName === "Delivery" && fulfillmentName === "AwaitingDispatch" ? (
                  <>
                    <Button className="w-full" variant="outline" onClick={() => void run(() => ordersApi.fulfillment(o.id, 3), "Sent out for delivery.")}>
                      Sent out for delivery
                    </Button>
                    <Button className="w-full" variant="ghost" onClick={() => { setFailReason(""); setFailOpen(true); }}>
                      Delivery failed
                    </Button>
                  </>
                ) : null}
                {typeName === "Delivery" && fulfillmentName === "DeliveryFailed" ? (
                  <Button className="w-full" variant="outline" onClick={() => void run(() => ordersApi.fulfillment(o.id, 3), "Sent out again.")}>
                    Send again
                  </Button>
                ) : null}
                {typeName === "Delivery" && fulfillmentName === "Dispatched" ? (
                  <>
                    <Button className="w-full" variant="outline" onClick={() => void run(() => ordersApi.fulfillment(o.id, 4), "Delivered.")}>
                      Delivered
                    </Button>
                    <Button className="w-full" variant="ghost" onClick={() => { setFailReason(""); setFailOpen(true); }}>
                      Delivery failed
                    </Button>
                  </>
                ) : null}
              </div>
              ) : null}
              {typeName === "Delivery" && !terminal && fulfillmentName !== "Delivered" ? (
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

          {can("payments.confirm") && refundable > 0 ? (
            <section className="rounded-xl border border-line bg-surface p-5" aria-label="Refund">
              <h2 className="mb-2 text-lg font-semibold">Give a refund</h2>
              <p className="mb-3 text-sm text-muted">
                You can give back part or all of the {pkr(refundable)} taken.
              </p>
              <PaymentForm
                key={refundable}
                amount={refundable}
                editableAmount
                submitLabel="Give refund"
                onSubmit={(method, reference, amount) =>
                  void run(async () => {
                    await ordersApi.refund(o.id, { amount, method, idempotencyKey: refundKey.current, reference });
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
          <Input id="actionReason" value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} placeholder="Write the reason" />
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

      <Dialog open={failOpen} onClose={() => setFailOpen(false)} title="Delivery failed">
        <p className="mb-3 text-base">Write what happened — it is kept in the order&apos;s history. You can send the order out again afterwards.</p>
        <Field label="What happened?" htmlFor="failReason" optional>
          <Input id="failReason" value={failReason} maxLength={500} onChange={(e) => setFailReason(e.target.value)} placeholder="For example: customer was not home" />
        </Field>
        <div className="flex gap-2">
          <Button variant="outline" className="flex-1" onClick={() => setFailOpen(false)}>Go back</Button>
          <Button
            variant="destructive"
            className="flex-1"
            onClick={() => {
              setFailOpen(false);
              void run(() => ordersApi.fulfillment(o.id, 5, failReason.trim() || null), "Marked as delivery failed.");
            }}
          >
            Delivery failed
          </Button>
        </div>
      </Dialog>
    </div>
  );
}

function PaymentForm({
  amount,
  submitLabel = "Payment taken",
  editableAmount = false,
  onSubmit,
}: {
  amount: number;
  submitLabel?: string;
  editableAmount?: boolean;
  onSubmit: (method: number, reference: string | null, amount: number) => void;
}) {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, "");
  const [method, setMethod] = useState("0");
  const [reference, setReference] = useState("");
  const [amountText, setAmountText] = useState(String(amount));
  const chosen = editableAmount ? Number(amountText) : amount;
  const amountOk = Number.isFinite(chosen) && chosen > 0 && chosen <= amount;
  return (
    <div>
      {editableAmount ? (
        <Field label="How much to give back?" htmlFor={`payAmount-${uid}`} helper={`At most ${pkr(amount)}.`}>
          <Input
            id={`payAmount-${uid}`}
            type="number"
            inputMode="decimal"
            min="0"
            max={amount}
            value={amountText}
            onChange={(e) => setAmountText(e.target.value)}
          />
        </Field>
      ) : (
        <p className="mb-2 text-lg font-bold">{pkr(amount)}</p>
      )}
      <Field label="How did they pay?" htmlFor={`payMethod-${uid}`}>
        <Select id={`payMethod-${uid}`} value={method} onChange={(e) => setMethod(e.target.value)}>
          <option value="0">Cash</option>
          <option value="1">Bank transfer</option>
        </Select>
      </Field>
      <Field label="Reference" htmlFor={`payRef-${uid}`} optional helper="For bank transfers, the transaction reference.">
        <Input id={`payRef-${uid}`} value={reference} maxLength={120} onChange={(e) => setReference(e.target.value)} />
      </Field>
      <Button className="w-full" disabled={!amountOk} onClick={() => onSubmit(Number(method), reference || null, chosen)}>
        {submitLabel}
      </Button>
    </div>
  );
}
