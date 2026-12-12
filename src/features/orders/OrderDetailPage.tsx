import { useRef, useState } from "react";
import { PERM } from "@/lib/permissions";
import { Link, useParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, MessageCircle, Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SkeletonPage } from "@/components/ui/misc";
import { Field, PageHeader, ErrorState, SuccessNote, problemMessage } from "@/components/shared";
import { Dialog } from "@/components/ui/dialog";
import { FulfillmentBadge, OrderStatusBadge, PaymentStatusBadge } from "@/components/shared/StatusBadge";
import { formatDateTime, pkr } from "@/lib/format";
import { enumName } from "@/lib/utils";
import { FULFILLMENT_STATUS, ORDER_CHANNEL, ORDER_STATUS, ORDER_TYPE, PAYMENT_INTENT, PAYMENT_STATUS } from "@/lib/enums";
import { newIdempotencyKey } from "@/lib/idempotency";
import { usePermissions } from "@/lib/auth/useSession";
import { ordersApi } from "./api";
import { codState, codStatusName } from "./cod";
import { PaymentForm } from "./PaymentForm";
import { hasUsableWhatsAppNumber, openStaffWhatsApp } from "@/lib/whatsapp";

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
  // Cash state lives in Payments, not on the order DTO.
  const codQuery = useQuery({
    queryKey: ["payments", "cod", "order", id],
    queryFn: () => ordersApi.getCod(id),
    enabled: !!order.data && enumName(order.data.orderType, ORDER_TYPE) === "Delivery",
    retry: false,
  });
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [pendingAction, setPendingAction] = useState<{ to: number; label: string; reason?: boolean } | null>(null);
  const [reason, setReason] = useState("");
  const [waBusy, setWaBusy] = useState(false);
  const paymentKey = useRef<string>(newIdempotencyKey());
  const refundKey = useRef<string>(newIdempotencyKey());

  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: ["orders", id] });
    await queryClient.invalidateQueries({ queryKey: ["orders", "list"] });
    await queryClient.invalidateQueries({ queryKey: ["payments", "cod"] });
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
  const statusName = enumName(o.status, ORDER_STATUS);
  const typeName = enumName(o.orderType, ORDER_TYPE);
  const outstanding = Math.max(0, o.total - o.amountPaid + o.amountRefunded);
  const canUpdate = can(PERM.ordersUpdate);
  const canKitchen = can(PERM.kitchenUpdate);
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
          {o.customerWhatsAppUrl || hasUsableWhatsAppNumber(o.customerPhone) ? (
            <span className="mt-3 inline-block">
              <Button
                variant="accent"
                disabled={waBusy}
                onClick={() => {
                  // D-06: gate on a usable (incl. legacy 0300…) phone, not
                  // only the DTO URL; pre-open inside the tap so popup
                  // blockers cannot silently eat it; honest retry text
                  // when blocked. A person presses send in WhatsApp —
                  // nothing is sent automatically.
                  setWaBusy(true);
                  setErr(null);
                  void openStaffWhatsApp({
                    fetchLink: () => ordersApi.whatsAppLink(o.id),
                    customerPhone: o.customerPhone,
                    customerWhatsAppUrl: o.customerWhatsAppUrl,
                  })
                    .then((outcome) => {
                      if (outcome === "blocked")
                        setErr("Your browser blocked the WhatsApp window. Please allow pop-ups for this site, then tap the WhatsApp button again.");
                      else if (outcome === "failed")
                        setErr("We could not open WhatsApp for this customer. Please check the phone number and try again.");
                    })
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
                      ? "Mark the order delivered in the Delivery area first, then it can be completed."
                      : "Hand the food to the customer below first, then the order can be completed."}
                  </p>
                ) : null}
                {refundable > 0 && !terminal ? (
                  <p className="text-sm text-muted">
                    Money was taken for this order ({pkr(refundable)}). Give a refund{" "}
                    {can(PERM.paymentsConfirm) ? "below" : "(ask a team member who can take payments)"}{" "}
                    before refusing or cancelling — the system will not cancel a paid order.
                  </p>
                ) : null}
              </div>
            </section>
          ) : null}

          {canUpdate &&
          statusName === "Ready" &&
          (typeName === "Takeaway" || typeName === "WalkIn" || typeName === "DineIn") &&
          fulfillmentName === "AwaitingPickup" ? (
            <section className="rounded-xl border border-line bg-surface p-5" aria-label="Hand over">
              <h2 className="mb-3 text-lg font-semibold">Hand over</h2>
              <Button className="w-full" variant="outline" onClick={() => void run(() => ordersApi.fulfillment(o.id, 1), "Handed over.")}>
                Handed to customer
              </Button>
            </section>
          ) : null}

          {typeName === "Delivery" ? (
            <section className="rounded-xl border border-line bg-surface p-5" aria-label="Delivery">
              <h2 className="mb-2 text-lg font-semibold">Delivery</h2>
              <p className="mb-1 text-base text-ink">
                {
                  {
                    AwaitingDispatch: "Ready to send",
                    Dispatched: "On its way",
                    Delivered: "Delivered",
                    DeliveryFailed: "Delivery failed",
                  }[fulfillmentName] ?? fulfillmentName
                }
              </p>
              <p className="mb-3 text-sm text-muted">
                {o.assignedRiderUserId ? "A rider is assigned." : "No rider yet."}
                {o.dispatchedAtUtc ? ` Sent out ${formatDateTime(o.dispatchedAtUtc)}.` : ""}
                {o.deliveredAtUtc ? ` Delivered ${formatDateTime(o.deliveredAtUtc)}.` : ""}{" "}
                Rider and delivery steps are managed in the Delivery area.
              </p>
              <Link to="/app/delivery">
                <Button variant="outline" className="w-full">
                  Open Delivery
                </Button>
              </Link>
            </section>
          ) : null}

          {typeName === "Delivery" && statusName !== "Cancelled" && statusName !== "Rejected" ? (
            <section className="rounded-xl border border-line bg-surface p-5" aria-label="Cash on delivery">
              <h2 className="mb-2 text-lg font-semibold">Cash on delivery</h2>
              {(() => {
                const cod = codState(o, codQuery.data ?? null);
                return (
                  <>
                    <dl className="mb-3 space-y-1 text-base">
                      <div className="flex justify-between"><dt>Cash to collect</dt><dd className="font-bold">{pkr(cod.due)}</dd></div>
                      {o.deliveryCharge > 0 ? (
                        <div className="flex justify-between text-sm text-muted"><dt>Includes delivery fee</dt><dd>{pkr(o.deliveryCharge)}</dd></div>
                      ) : null}
                      <div className="flex justify-between"><dt>Collected</dt><dd>{pkr(cod.collected)}</dd></div>
                    </dl>
                    {cod.collected > 0 ? (
                      <p className="mb-3 text-sm text-muted">
                        Collected{cod.collectedByName ? ` by ${cod.collectedByName}` : ""}
                        {cod.collectedAtUtc ? ` · ${formatDateTime(cod.collectedAtUtc)}` : ""}.
                      </p>
                    ) : null}
                    {cod.status === "failed" ? (
                      <p className="mb-3 rounded-lg bg-warning/10 px-3 py-2 text-sm font-medium text-ink" role="note">
                        Collecting the cash did not work{cod.failureReason ? `: ${cod.failureReason}` : ""}. You can collect it when the customer pays.
                      </p>
                    ) : null}
                    {cod.status === "cancelled" ? (
                      <p className="mb-3 text-sm font-medium text-ink">Cash on delivery cancelled — nothing to collect.</p>
                    ) : cod.due > 0 ? (
                      can(PERM.paymentsConfirm) ? (
                        <Button
                          className="w-full"
                          onClick={() =>
                            void run(async () => {
                              // Exact amount + stamp from a fresh COD
                              // read; payments.confirm is checked fresh
                              // by the server on collect.
                              const row = await ordersApi.getCod(o.id);
                              if (codStatusName(row.status) !== "Collected") {
                                await ordersApi.collectCod(
                                  o.id,
                                  codState(o, row).due,
                                  paymentKey.current,
                                  row.isSynthetic ? null : row.concurrencyStamp,
                                );
                                paymentKey.current = newIdempotencyKey();
                              }
                            }, "Cash collected. Thank you.")
                          }
                        >
                          Cash collected — {pkr(cod.due)}
                        </Button>
                      ) : (
                        <p className="text-sm text-muted">You do not have permission to take payments. Ask a team member who can take payments to collect and record the cash.</p>
                      )
                    ) : (
                      <p className="text-sm font-medium text-ink">All cash collected.</p>
                    )}
                    <p className="mt-2 text-sm text-muted">Cash on delivery only — there is no card or online payment.</p>
                  </>
                );
              })()}
            </section>
          ) : null}

          {typeName !== "Delivery" && can(PERM.paymentsConfirm) && outstanding > 0 && statusName !== "Cancelled" && statusName !== "Rejected" ? (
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

          {can(PERM.paymentsConfirm) && refundable > 0 ? (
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
                      {p.collectedByName || p.recordedByName ? ` · by ${p.collectedByName ?? p.recordedByName}` : ""}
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

    </div>
  );
}

