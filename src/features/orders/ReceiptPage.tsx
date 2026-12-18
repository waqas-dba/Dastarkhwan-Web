import { Link, useParams } from "react-router-dom";
import { PERM } from "@/lib/permissions";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SkeletonPage } from "@/components/ui/misc";
import { ErrorState, problemMessage } from "@/components/shared";
import { OrderStatusBadge, PaymentStatusBadge } from "@/components/shared/StatusBadge";
import { formatDateTime, pkr } from "@/lib/format";
import { enumName } from "@/lib/utils";
import { DISCOUNT_TYPE, PAYMENT_INTENT } from "@/lib/enums";
import { orderChannelLabel, orderTypeLabel, paymentStatusLabel } from "./model";
import { usePermissions } from "@/lib/auth/useSession";
import { storeApi } from "@/features/store-admin/api";
import { ordersApi } from "./api";
import { DealComponentsLine } from "./DealComponents";

const INTENT_LABEL: Record<string, string> = {
  CashAtCounter: "Cash at the counter",
  CashOnDelivery: "Cash on delivery",
  ManualTransfer: "Bank transfer",
};

/** Itemized bill / receipt from the backend's receipt projection (M11:
 *  every field the DTO carries is printed — rates, refunded, still-to-pay,
 *  payments, payment intent — so a printed bill never claims paid-in-full
 *  after a refund). The staff DTO carries storeSlug, not the store name;
 *  the name comes from the store read the app already holds. */
export default function ReceiptPage() {
  const { id = "" } = useParams();
  const { can } = usePermissions();
  const receipt = useQuery({ queryKey: ["orders", id, "receipt"], queryFn: () => ordersApi.receipt(id) });
  const store = useQuery({
    queryKey: ["store"],
    queryFn: storeApi.getStore,
    enabled: can(PERM.storeView),
  });
  if (receipt.isLoading) return <SkeletonPage />;
  if (receipt.isError || !receipt.data)
    return <ErrorState message={problemMessage(receipt.error)} onRetry={() => void receipt.refetch()} />;
  const r = receipt.data;
  const discountKind = enumName(r.discountType, DISCOUNT_TYPE);
  return (
    <div>
      <div className="no-print mb-4 flex items-center justify-between">
        <Link to={`/app/orders/${id}`} className="inline-flex min-h-touch items-center gap-1 font-semibold text-brand">
          <ArrowLeft className="h-5 w-5" aria-hidden /> Back to order
        </Link>
        <Button onClick={() => window.print()}>
          <Printer className="h-5 w-5" aria-hidden /> Print bill
        </Button>
      </div>
      <div className="mx-auto max-w-md rounded-card border border-line bg-surface p-4">
        <h1 className="text-center text-xl font-bold">{store.data?.name ?? r.branchName ?? "Receipt"}</h1>
        {store.data?.name && r.branchName ? <p className="text-center text-sm text-muted">{r.branchName}</p> : null}
        <p className="text-center text-sm">
          Order <bdi className="font-bold">{r.orderNumber}</bdi> · {formatDateTime(r.createdAtUtc)}
        </p>
        <p className="mb-2 text-center text-sm text-muted">
          {r.customerName} · <bdi>{r.customerPhone}</bdi> · {orderTypeLabel(r.orderType)} · {orderChannelLabel(r.channel)}
        </p>
        <div className="no-print mb-3 flex justify-center gap-2">
          <OrderStatusBadge status={r.status} />
          <PaymentStatusBadge status={r.paymentStatus} />
        </div>
        {r.deliveryAddress ? <p className="mb-2 text-sm">Deliver to: {r.deliveryAddress}</p> : null}
        {r.notes ? <p className="mb-2 text-sm">Note: {r.notes}</p> : null}
        {(r.items ?? []).length === 0 ? (
          <p className="py-3 text-base text-muted">No items on this bill.</p>
        ) : null}
        <ul className="divide-y divide-line">
          {(r.items ?? []).map((item, i) => (
            <li key={item.id ?? i} className="py-2">
              <div className="flex justify-between">
                <span>
                  {item.quantity} × {item.productName}
                  {item.variantName ? ` (${item.variantName})` : ""}
                  <span className="block text-sm text-muted">{pkr(item.unitPrice)} each</span>
                </span>
                <bdi>{pkr(item.lineTotal)}</bdi>
              </div>
              <DealComponentsLine item={item} mode="contents" />
              {(item.modifiers ?? []).length > 0 ? (
                <p className="text-sm text-muted">
                  {item.modifiers.map((m) => `${m.modifierName}${m.priceDelta > 0 ? ` +${pkr(m.priceDelta)}` : ""}`).join(", ")}
                </p>
              ) : null}
              {item.notes ? <p className="text-sm text-muted">Note: {item.notes}</p> : null}
            </li>
          ))}
        </ul>
        <dl className="mt-4 space-y-1 border-t border-line pt-3">
          <div className="flex justify-between"><dt>Items total</dt><dd>{pkr(r.subtotal)}</dd></div>
          {r.discountAmount > 0 ? (
            <div className="flex justify-between">
              <dt>
                Discount
                {discountKind === "Percent" ? ` (${r.discountValue}%)` : discountKind === "FixedAmount" ? ` (${pkr(r.discountValue)} off)` : ""}
                {r.discountReason ? ` — ${r.discountReason}` : ""}
              </dt>
              <dd>−{pkr(r.discountAmount)}</dd>
            </div>
          ) : null}
          {r.taxAmount > 0 ? <div className="flex justify-between"><dt>Tax ({r.taxRatePercent}%)</dt><dd>{pkr(r.taxAmount)}</dd></div> : null}
          {r.serviceChargeAmount > 0 ? (
            <div className="flex justify-between"><dt>Service charge ({r.serviceChargeRatePercent}%)</dt><dd>{pkr(r.serviceChargeAmount)}</dd></div>
          ) : null}
          {r.deliveryCharge > 0 ? <div className="flex justify-between"><dt>Delivery</dt><dd>{pkr(r.deliveryCharge)}</dd></div> : null}
          <div className="flex justify-between text-base font-bold"><dt>Total</dt><dd>{pkr(r.total)}</dd></div>
          <div className="flex justify-between"><dt>Paid</dt><dd>{pkr(r.amountPaid)}</dd></div>
          {r.amountRefunded > 0 ? (
            <div className="flex justify-between"><dt>Refunded</dt><dd>−{pkr(r.amountRefunded)}</dd></div>
          ) : null}
          <div className="flex justify-between font-semibold"><dt>Still to pay</dt><dd>{pkr(r.outstandingAmount)}</dd></div>
        </dl>
        {r.paymentIntent != null && r.outstandingAmount > 0 ? (
          <p className="mt-3 text-sm">
            <span className="font-semibold">To pay:</span>{" "}
            {INTENT_LABEL[enumName(r.paymentIntent, PAYMENT_INTENT)] ?? enumName(r.paymentIntent, PAYMENT_INTENT)}
          </p>
        ) : null}
        {(r.payments ?? []).length > 0 ? (
          <div className="mt-3 border-t border-line pt-2">
            <h2 className="text-sm font-semibold">Payments</h2>
            <ul className="space-y-1 text-sm">
              {r.payments.map((p) => (
                <li key={p.id} className="flex justify-between gap-2">
                  <span>
                    {Number(p.method) === 0 ? "Cash" : "Bank transfer"} · {paymentStatusLabel(p.status)} · {formatDateTime(p.createdAtUtc)}
                    {p.reference ? ` · Ref: ${p.reference}` : ""}
                  </span>
                  <bdi>{pkr(p.amount)}</bdi>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        <p className="mt-4 text-center text-sm text-muted">Thank you!</p>
      </div>
    </div>
  );
}
