import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useMutation } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { MessageCircle, Printer, ReceiptText, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Textarea } from "@/components/ui/input";
import { ConfirmDialog, Field } from "@/components/shared";
import { FULFILLMENT_STATUS, ORDER_STATUS, PAYMENT_STATUS } from "@/lib/enums";
import { formatDateTime, pkr } from "@/lib/format";
import { enumName } from "@/lib/utils";
import { cancelOrder, getOrderStatus, getOrderWhatsAppLink, getReceipt } from "./api";
import type { PublicOrderStatus, PublicReceipt } from "./types";

/** One identical message for a wrong phone and an unknown order — the lookup
 *  must never reveal which one was wrong. */
const NOT_FOUND_KEY = "storefront.orderLookupFailed";
const NOT_FOUND_DEFAULT =
  "We could not find this order. Please check the order number and your mobile number, then try again.";

function orderStatusText(name: string, t: (k: string, d: string) => string): string {
  switch (name) {
    case "PendingConfirmation":
      return t("storefront.statusWaiting", "Waiting — the shop has your order");
    case "Confirmed":
      return t("storefront.statusAccepted", "Accepted — the shop said yes");
    case "Preparing":
      return t("storefront.statusPreparing", "Your food is being made");
    case "Ready":
      return t("storefront.statusReady", "Ready — please come and collect it");
    case "Completed":
      return t("storefront.statusCompleted", "Done — order finished");
    case "Rejected":
      return t("storefront.statusRefused", "The shop could not take this order");
    case "Cancelled":
      return t("storefront.statusCancelled", "This order was cancelled");
    default:
      return name;
  }
}

function paymentStatusText(name: string, t: (k: string, d: string) => string): string {
  switch (name) {
    case "Unpaid":
      return t("storefront.payNotPaid", "Not paid yet");
    case "Pending":
      return t("storefront.payPending", "Payment is being checked");
    case "Paid":
      return t("storefront.payPaid", "Paid");
    case "Failed":
      return t("storefront.payFailed", "Payment did not go through");
    case "Refunded":
      return t("storefront.payRefunded", "Money was returned to you");
    default:
      return name;
  }
}

function fulfillmentText(name: string, t: (k: string, d: string) => string): string {
  switch (name) {
    case "AwaitingPickup":
      return t("storefront.fulWaitingPickup", "Waiting for you to collect");
    case "HandedOver":
      return t("storefront.fulHandedOver", "Given to you");
    case "AwaitingDispatch":
      return t("storefront.fulWaitingRider", "Waiting for the rider");
    case "Dispatched":
      return t("storefront.fulOnWay", "On its way to you");
    case "Delivered":
      return t("storefront.fulDelivered", "Delivered");
    case "DeliveryFailed":
      return t("storefront.fulFailed", "Delivery could not be completed");
    default:
      return name;
  }
}

function ReceiptView({ receipt }: { receipt: PublicReceipt }) {
  const { t } = useTranslation();
  const rows: { label: string; value: number }[] = [];
  if (receipt.discountAmount) rows.push({ label: t("storefront.discount", "Discount"), value: -receipt.discountAmount });
  if (receipt.taxAmount) rows.push({ label: t("storefront.tax", "Tax"), value: receipt.taxAmount });
  if (receipt.serviceChargeAmount)
    rows.push({ label: t("storefront.serviceCharge", "Service charge"), value: receipt.serviceChargeAmount });
  if (receipt.deliveryCharge)
    rows.push({ label: t("storefront.deliveryFee", "Delivery fee"), value: receipt.deliveryCharge });
  return (
    <section className="rounded-xl border border-line bg-surface p-4" aria-label="Receipt">
      <h2 className="text-lg font-bold text-ink">{receipt.storeName ?? ""}</h2>
      {receipt.branchName ? <p className="text-sm text-muted">{receipt.branchName}</p> : null}
      <p className="text-sm text-muted">
        {t("storefront.orderNumber")}: <bdi>{receipt.orderNumber}</bdi>
      </p>
      <ul className="mt-3 divide-y divide-line">
        {receipt.items.map((item, i) => (
          <li key={`${item.productName}-${i}`} className="py-2">
            <div className="flex justify-between gap-3 text-base">
              <span>
                {item.productName} × {item.quantity}
                {item.productNameUrdu ? (
                  <span className="ms-2 font-urdu text-sm text-muted">
                    <bdi>{item.productNameUrdu}</bdi>
                  </span>
                ) : null}
              </span>
              <span className="font-semibold">{pkr(item.lineTotal)}</span>
            </div>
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
          <dt className="text-muted">{t("storefront.subtotal", "Food total")}</dt>
          <dd>{pkr(receipt.subtotal)}</dd>
        </div>
        {rows.map((row) => (
          <div key={row.label} className="flex justify-between">
            <dt className="text-muted">{row.label}</dt>
            <dd>{pkr(row.value)}</dd>
          </div>
        ))}
        <div className="flex justify-between text-lg font-bold text-ink">
          <dt>{t("storefront.total")}</dt>
          <dd>{pkr(receipt.total)}</dd>
        </div>
      </dl>
      <Button variant="outline" className="mt-4 w-full" onClick={() => window.print()}>
        <Printer className="h-5 w-5" aria-hidden /> {t("storefront.printReceipt", "Print receipt")}
      </Button>
    </section>
  );
}

export default function OrderStatusPage() {
  const { slug = "", orderNumber = "" } = useParams<{ slug: string; orderNumber: string }>();
  const { t } = useTranslation();
  const tt = (k: string, d: string) => t(k, d);
  const [phone, setPhone] = useState("");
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
      setLookupError(t(NOT_FOUND_KEY, NOT_FOUND_DEFAULT));
    },
  });

  const receiptMutation = useMutation({
    mutationFn: () => getReceipt(slug, orderNumber, phone.trim()),
    onSuccess: (res) => {
      setReceipt(res);
      setReceiptError(null);
    },
    onError: () => setReceiptError(t(NOT_FOUND_KEY, NOT_FOUND_DEFAULT)),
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
      setCancelError(t("storefront.cancelFailed", "We could not cancel this order. Please call the shop.")),
  });

  const submitLookup = (e: React.FormEvent) => {
    e.preventDefault();
    if (phone.trim().length < 10) {
      setPhoneError(t("storefront.phoneRequired", "Please write your mobile number"));
      return;
    }
    setPhoneError(null);
    setReceipt(null);
    statusMutation.mutate();
  };

  const statusName = status ? enumName(status.status, ORDER_STATUS) : "";
  const canCancel = status !== null && statusName === "PendingConfirmation" && !cancelDone;

  return (
    <main className="mx-auto max-w-3xl p-4 pb-10">
      <h1 className="mb-1 text-2xl font-bold text-ink">{t("storefront.checkOrder")}</h1>
      <p className="mb-4 text-base text-muted">
        {t("storefront.orderNumber")}: <bdi className="font-semibold text-ink">{orderNumber}</bdi>
      </p>

      <form onSubmit={submitLookup} noValidate>
        <Field label={t("storefront.yourPhone")} htmlFor="os-phone" error={phoneError ?? undefined}>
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
          {statusMutation.isPending ? t("common.loading") : t("storefront.checkOrder")}
        </Button>
      </form>

      {lookupError ? (
        <p role="alert" className="mt-4 rounded-lg bg-danger/10 px-3 py-2 text-base font-medium text-danger">
          {lookupError}
        </p>
      ) : null}

      {status ? (
        <section className="mt-5 rounded-xl border border-line bg-surface p-4" aria-label={t("storefront.checkOrder")}>
          <p className="text-xl font-bold text-brand-deep">{orderStatusText(statusName, tt)}</p>
          <dl className="mt-3 space-y-1 text-base">
            <div className="flex justify-between">
              <dt className="text-muted">{t("storefront.total")}</dt>
              <dd className="font-semibold">{pkr(status.total)}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-muted">{t("storefront.payment", "Payment")}</dt>
              <dd>{paymentStatusText(enumName(status.paymentStatus, PAYMENT_STATUS), tt)}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-muted">{t("storefront.deliveryStatus", "Delivery")}</dt>
              <dd>{fulfillmentText(enumName(status.fulfillmentStatus, FULFILLMENT_STATUS), tt)}</dd>
            </div>
            {status.createdAtUtc ? (
              <div className="flex justify-between">
                <dt className="text-muted">{t("storefront.orderedAt", "Ordered at")}</dt>
                <dd>{formatDateTime(status.createdAtUtc)}</dd>
              </div>
            ) : null}
          </dl>

          <div className="mt-4 flex flex-col gap-2">
            <Button variant="accent" onClick={() => whatsAppMutation.mutate()} disabled={whatsAppMutation.isPending}>
              <MessageCircle className="h-5 w-5" aria-hidden />{" "}
              {whatsAppMutation.isPending
                ? t("common.loading")
                : t("storefront.sendOnWhatsApp", "Send order on WhatsApp")}
            </Button>
            {whatsAppMutation.isError ? (
              <p role="alert" className="text-sm font-medium text-danger">
                {t("storefront.whatsAppFailed", "WhatsApp could not open. Please try again, or call the shop.")}
              </p>
            ) : null}
            <Button variant="outline" onClick={() => receiptMutation.mutate()} disabled={receiptMutation.isPending}>
              <ReceiptText className="h-5 w-5" aria-hidden />{" "}
              {t("storefront.viewReceipt", "See my bill")}
            </Button>
            {receiptError ? (
              <p role="alert" className="text-sm font-medium text-danger">
                {receiptError}
              </p>
            ) : null}
            {canCancel ? (
              <>
                <Field label={t("storefront.cancelReason", "Why do you want to cancel?")} htmlFor="os-cancel-reason" optional>
                  <Textarea
                    id="os-cancel-reason"
                    value={cancelReason}
                    onChange={(e) => setCancelReason(e.target.value)}
                  />
                </Field>
                <Button variant="destructive" onClick={() => setConfirmCancel(true)}>
                  <XCircle className="h-5 w-5" aria-hidden />{" "}
                  {t("storefront.cancelOrder", "Cancel this order")}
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
                {t("storefront.cancelDone", "Your order is cancelled.")}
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
          {t("storefront.backToMenu", "Back to the menu")}
        </Link>
      </p>

      <ConfirmDialog
        open={confirmCancel}
        title={t("storefront.cancelOrder", "Cancel this order")}
        body={t("storefront.cancelConfirmBody", "Are you sure? The shop will stop making your order.")}
        confirmLabel={t("storefront.cancelOrder", "Cancel this order")}
        destructive
        busy={cancelMutation.isPending}
        onConfirm={() => cancelMutation.mutate()}
        onClose={() => setConfirmCancel(false)}
      />
    </main>
  );
}
