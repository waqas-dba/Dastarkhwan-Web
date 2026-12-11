import { useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useMutation, useQuery } from "@tanstack/react-query";
import { MessageCircle, Printer, ReceiptText, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Textarea } from "@/components/ui/input";
import { ConfirmDialog, Field } from "@/components/shared";
import { FULFILLMENT_STATUS, ORDER_STATUS, PAYMENT_INTENT, PAYMENT_STATUS } from "@/lib/enums";
import { formatDateTime, pkr } from "@/lib/format";
import { enumName } from "@/lib/utils";
import { cancelOrder, getOrderStatus, getOrderWhatsAppLink, getProfile, getReceipt } from "./api";
import { sanitizeConfig, themeCssVars } from "@/features/storefront-theme/theme";
import type { CSSProperties } from "react";
import { isValidPkMobile } from "./orderType";
import type { PublicOrderStatus, PublicReceipt } from "./types";

/** One identical message for a wrong phone and an unknown order — the lookup
 *  must never reveal which one was wrong. */
const NOT_FOUND_DEFAULT =
  "We could not find this order. Please check the order number and your mobile number, then try again.";

function orderStatusText(name: string, fulfillmentName?: string): string {
  switch (name) {
    case "PendingConfirmation":
      return "Waiting — the shop has your order";
    case "Confirmed":
      return "Accepted — the shop said yes";
    case "Preparing":
      return "Your food is being made";
    case "Ready":
      return fulfillmentName === "AwaitingDispatch" || fulfillmentName === "Dispatched"
        ? "Ready — the rider will bring it to you"
        : "Ready — please come and collect it";
    case "Completed":
      return "Done — order finished";
    case "Rejected":
      return "The shop could not take this order";
    case "Cancelled":
      return "This order was cancelled";
    default:
      return name;
  }
}

function paymentStatusText(name: string): string {
  switch (name) {
    case "Unpaid":
      return "Not paid yet";
    case "Pending":
      return "Payment is being checked";
    case "Paid":
      return "Paid";
    case "Failed":
      return "Payment did not go through";
    case "Refunded":
      return "Money was returned to you";
    default:
      return name;
  }
}

function paymentIntentText(name: string): string {
  switch (name) {
    case "CashAtCounter": return "Cash at the counter";
    case "CashOnDelivery": return "Cash when the order arrives";
    case "ManualTransfer": return "Bank transfer";
    default: return name;
  }
}

function fulfillmentText(name: string): string {
  switch (name) {
    case "AwaitingPickup":
      return "Waiting for you to collect";
    case "HandedOver":
      return "Given to you";
    case "AwaitingDispatch":
      return "Waiting for the rider";
    case "Dispatched":
      return "On its way to you";
    case "Delivered":
      return "Delivered";
    case "DeliveryFailed":
      return "Delivery could not be completed";
    default:
      return name;
  }
}

function ReceiptView({ receipt }: { receipt: PublicReceipt }) {
  const rows: { label: string; value: number }[] = [];
  if (receipt.discountAmount) rows.push({ label: "Discount", value: -receipt.discountAmount });
  if (receipt.taxAmount)
    rows.push({
      label: receipt.taxRatePercent ? `Tax (${receipt.taxRatePercent}%)` : "Tax",
      value: receipt.taxAmount,
    });
  if (receipt.serviceChargeAmount)
    rows.push({
      label: receipt.serviceChargeRatePercent
        ? `Service charge (${receipt.serviceChargeRatePercent}%)`
        : "Service charge",
      value: receipt.serviceChargeAmount,
    });
  if (receipt.deliveryCharge)
    rows.push({ label: "Delivery fee", value: receipt.deliveryCharge });
  return (
    <section className="rounded-xl border border-line bg-surface p-4" aria-label="Receipt">
      <h2 className="text-lg font-bold text-ink">{receipt.storeName ?? ""}</h2>
      {receipt.branchName ? <p className="text-sm text-muted">{receipt.branchName}</p> : null}
      <p className="text-sm text-muted">
        {"Your order number"}: <bdi>{receipt.orderNumber}</bdi>
        {receipt.createdAtUtc ? <> · {formatDateTime(receipt.createdAtUtc)}</> : null}
      </p>
      <ul className="mt-3 divide-y divide-line">
        {receipt.items.map((item, i) => (
          <li key={`${item.productName}-${i}`} className="py-2">
            <div className="flex justify-between gap-3 text-base">
              <span>
                {item.productName}
                {item.variantName ? ` (${item.variantName})` : ""} × {item.quantity}
              </span>
              <span className="font-semibold">{pkr(item.lineTotal)}</span>
            </div>
            {item.notes ? <p className="text-sm text-muted">\u201c{item.notes}\u201d</p> : null}
            {item.modifiers && item.modifiers.length > 0 ? (
              <p className="text-sm text-muted">
                {item.modifiers
                  .map((m) => `${m.modifierName}${m.priceDelta ? ` (+ ${pkr(m.priceDelta)})` : ""}`)
                  .join(", ")}
              </p>
            ) : null}
          </li>
        ))}
      </ul>
      <dl className="mt-3 space-y-1 border-t border-line pt-3 text-base">
        <div className="flex justify-between">
          <dt className="text-muted">Food total</dt>
          <dd>{pkr(receipt.subtotal)}</dd>
        </div>
        {rows.map((row) => (
          <div key={row.label} className="flex justify-between">
            <dt className="text-muted">{row.label}</dt>
            <dd>{row.value < 0 ? `−${pkr(-row.value)}` : pkr(row.value)}</dd>
          </div>
        ))}
        <div className="flex justify-between text-lg font-bold text-ink">
          <dt>Total</dt>
          <dd>{pkr(receipt.total)}</dd>
        </div>
        {receipt.status != null ? (
          <div className="flex justify-between">
            <dt className="text-muted">Order status</dt>
            <dd>{orderStatusText(enumName(receipt.status, ORDER_STATUS))}</dd>
          </div>
        ) : null}
        {receipt.paymentStatus != null ? (
          <div className="flex justify-between">
            <dt className="text-muted">Payment</dt>
            <dd>{paymentStatusText(enumName(receipt.paymentStatus, PAYMENT_STATUS))}</dd>
          </div>
        ) : null}
        {receipt.paymentIntent != null ? (
          <div className="flex justify-between">
            <dt className="text-muted">Paying by</dt>
            <dd>{paymentIntentText(enumName(receipt.paymentIntent, PAYMENT_INTENT))}</dd>
          </div>
        ) : null}
        {receipt.amountPaid != null && receipt.amountPaid > 0 ? (
          <div className="flex justify-between">
            <dt className="text-muted">Paid</dt>
            <dd>{pkr(receipt.amountPaid)}</dd>
          </div>
        ) : null}
        {receipt.outstandingAmount != null && receipt.outstandingAmount > 0 ? (
          <div className="flex justify-between font-semibold">
            <dt>Still to pay</dt>
            <dd>{pkr(receipt.outstandingAmount)}</dd>
          </div>
        ) : null}
        {receipt.amountRefunded != null && receipt.amountRefunded > 0 ? (
          <div className="flex justify-between">
            <dt className="text-muted">Refunded</dt>
            <dd>{pkr(receipt.amountRefunded)}</dd>
          </div>
        ) : null}
      </dl>
      <Button variant="outline" className="mt-4 w-full" onClick={() => window.print()}>
        <Printer className="h-5 w-5" aria-hidden /> {"Print receipt"}
      </Button>
    </section>
  );
}

export default function OrderStatusPage() {
  const { slug = "", orderNumber = "" } = useParams<{ slug: string; orderNumber: string }>();
  const profileQuery = useQuery({ queryKey: ["public", "profile", slug], queryFn: () => getProfile(slug), enabled: !!slug });
  // S-10: checkout already asked for the phone — carry it over (same tab,
  // sessionStorage) instead of asking again.
  const [phone, setPhone] = useState(() => {
    try { return sessionStorage.getItem(`dk.orderPhone.${slug}.${orderNumber}`) ?? ""; }
    catch { return ""; }
  });
  const [phoneError, setPhoneError] = useState<string | null>(null);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [status, setStatus] = useState<PublicOrderStatus | null>(null);
  const [receipt, setReceipt] = useState<PublicReceipt | null>(null);
  const [receiptError, setReceiptError] = useState<string | null>(null);
  const [cancelReason, setCancelReason] = useState("");
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [cancelDone, setCancelDone] = useState(false);
  const [cancelError, setCancelError] = useState<string | null>(null);

  const statusMutation = useMutation({
    mutationFn: () => getOrderStatus(slug, orderNumber, phone.trim()),
    onSuccess: (res) => {
      setStatus(res);
      setLookupError(null);
    },
    onError: () => {
      setStatus(null);
      setLookupError(NOT_FOUND_DEFAULT);
    },
  });

  const receiptMutation = useMutation({
    mutationFn: () => getReceipt(slug, orderNumber, phone.trim()),
    onSuccess: (res) => {
      setReceipt(res);
      setReceiptError(null);
    },
    onError: () => setReceiptError(NOT_FOUND_DEFAULT),
  });

  // Uses the phone number the customer already typed for the lookup above —
  //  they are never asked for it twice. The shop composes the message;
  //  WhatsApp opens and the customer presses send themselves.
  const whatsAppMutation = useMutation({
    mutationFn: () => getOrderWhatsAppLink(slug, orderNumber, phone.trim()),
    onSuccess: (res) => window.open(res.url, "_blank", "noreferrer"),
  });

  const cancelMutation = useMutation({
    mutationFn: () => cancelOrder(slug, orderNumber, phone.trim(), cancelReason.trim() || undefined),
    onSuccess: () => {
      setConfirmCancel(false);
      setCancelDone(true);
      setCancelError(null);
      statusMutation.mutate(); // refresh the status with the same phone
    },
    onError: () =>
      setCancelError("We could not cancel this order. Please call the shop."),
  });

  const submitLookup = (e: React.FormEvent) => {
    e.preventDefault();
    if (!isValidPkMobile(phone)) {
      setPhoneError("Please write a Pakistani mobile number, for example 0300 1234567");
      return;
    }
    setPhoneError(null);
    setReceipt(null);
    statusMutation.mutate();
  };

  const statusName = status ? enumName(status.status, ORDER_STATUS) : "";
  const fulfillmentName = status
    ? enumName(status.fulfillmentStatus, FULFILLMENT_STATUS)
    : "";
  // Tracking: refresh every 30s while the order is still moving, so the
  // customer does not have to keep tapping. Stops at a terminal status;
  // well inside the public rate limit.
  const statusRef = useRef(status);
  statusRef.current = status;
  const refreshStatus = statusMutation.mutate;
  useEffect(() => {
    if (!status) return;
    if (["Completed", "Rejected", "Cancelled"].includes(statusName)) return;
    const id = setInterval(() => {
      if (statusRef.current) refreshStatus();
    }, 30_000);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [statusName, status !== null]);
  const canCancel = status !== null && statusName === "PendingConfirmation" && !cancelDone;

  return (
    <main className="sf-root mx-auto max-w-3xl p-4 pb-10" style={themeCssVars(sanitizeConfig(profileQuery.data?.theme)) as CSSProperties}>
      <h1 className="mb-1 text-2xl font-bold text-ink">Check my order</h1>
      <p className="mb-4 text-base text-muted">
        {"Your order number"}: <bdi className="font-semibold text-ink">{orderNumber}</bdi>
      </p>

      <form onSubmit={submitLookup} noValidate>
        <Field label="Your mobile number" htmlFor="os-phone" error={phoneError ?? undefined}>
          <Input
            id="os-phone"
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            placeholder="03XX XXXXXXX"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
          />
        </Field>
        <Button type="submit" size="lg" className="w-full" disabled={statusMutation.isPending}>
          {statusMutation.isPending ? "Loading…" : "Check my order"}
        </Button>
      </form>

      {lookupError ? (
        <p role="alert" className="mt-4 rounded-lg bg-danger/10 px-3 py-2 text-base font-medium text-danger">
          {lookupError}
        </p>
      ) : null}

      {status ? (
        <section className="mt-5 rounded-xl border border-line bg-surface p-4" aria-label="Check my order">
          <p className="text-xl font-bold text-brand-deep">{orderStatusText(statusName, fulfillmentName)}</p>
          <dl className="mt-3 space-y-1 text-base">
            <div className="flex justify-between">
              <dt className="text-muted">Total</dt>
              <dd className="font-semibold">{pkr(status.total)}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-muted">Payment</dt>
              <dd>{paymentStatusText(enumName(status.paymentStatus, PAYMENT_STATUS) )}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-muted">Progress</dt>
              <dd>{fulfillmentText(enumName(status.fulfillmentStatus, FULFILLMENT_STATUS) )}</dd>
            </div>
            {status.createdAtUtc ? (
              <div className="flex justify-between">
                <dt className="text-muted">Ordered at</dt>
                <dd>{formatDateTime(status.createdAtUtc)}</dd>
              </div>
            ) : null}
          </dl>

          <div className="mt-4 flex flex-col gap-2">
            {statusName !== "Cancelled" && statusName !== "Rejected" ? (
            <>
            <Button variant="accent" onClick={() => whatsAppMutation.mutate()} disabled={whatsAppMutation.isPending}>
              <MessageCircle className="h-5 w-5" aria-hidden />{" "}
              {whatsAppMutation.isPending
                ? "Loading…"
                : "Send order on WhatsApp"}
            </Button>
            {whatsAppMutation.isError ? (
              <p role="alert" className="text-sm font-medium text-danger">
                {"WhatsApp could not open. Please try again, or call the shop."}
              </p>
            ) : null}
            </>) : null}
            <Button variant="outline" onClick={() => receiptMutation.mutate()} disabled={receiptMutation.isPending}>
              <ReceiptText className="h-5 w-5" aria-hidden />{" "}
              {"See my bill"}
            </Button>
            {receiptError ? (
              <p role="alert" className="text-sm font-medium text-danger">
                {receiptError}
              </p>
            ) : null}
            {canCancel ? (
              <>
                <Field label="Why do you want to cancel?" htmlFor="os-cancel-reason" optional>
                  <Textarea
                    id="os-cancel-reason"
                    maxLength={500}
                    value={cancelReason}
                    onChange={(e) => setCancelReason(e.target.value)}
                  />
                </Field>
                <Button variant="destructive" onClick={() => setConfirmCancel(true)}>
                  <XCircle className="h-5 w-5" aria-hidden />{" "}
                  {"Cancel this order"}
                </Button>
                {cancelError ? (
                  <p role="alert" className="text-sm font-medium text-danger">
                    {cancelError}
                  </p>
                ) : null}
              </>
            ) : null}
            {cancelDone ? (
              <p role="status" className="text-base font-medium text-success">
                {"Your order is cancelled."}
              </p>
            ) : null}
          </div>
        </section>
      ) : null}

      {receipt ? (
        <div className="mt-5">
          <ReceiptView receipt={receipt} />
        </div>
      ) : null}

      <p className="mt-6 text-center">
        <Link to={`/s/${slug}`} className="text-base font-semibold text-brand underline">
          {"Back to the menu"}
        </Link>
      </p>

      <ConfirmDialog
        open={confirmCancel}
        title="Cancel this order"
        body="Are you sure? The shop will stop making your order."
        confirmLabel="Cancel this order"
        destructive
        busy={cancelMutation.isPending}
        onConfirm={() => cancelMutation.mutate()}
        onClose={() => setConfirmCancel(false)}
      />
    </main>
  );
}
