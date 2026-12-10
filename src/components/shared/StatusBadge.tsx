import { Badge } from "@/components/ui/misc";
import { enumName } from "@/lib/utils";
import { FULFILLMENT_STATUS, ORDER_STATUS, PAYMENT_STATUS } from "@/lib/enums";

/** One status → (plain words + colour + tone) mapping for the whole app.
 *  Status is never communicated by colour alone: the words always show. */
const ORDER_LABELS: Record<string, { label: string; tone: "neutral" | "success" | "warning" | "danger" | "info" | "brand" }> = {
  PendingConfirmation: { label: "New — needs your answer", tone: "warning" },
  Confirmed: { label: "Accepted", tone: "info" },
  Preparing: { label: "Being prepared", tone: "info" },
  Ready: { label: "Ready", tone: "brand" },
  Completed: { label: "Completed", tone: "success" },
  Rejected: { label: "Refused", tone: "danger" },
  Cancelled: { label: "Cancelled", tone: "neutral" },
};
const PAYMENT_LABELS: Record<string, { label: string; tone: "neutral" | "success" | "warning" | "danger" | "info" | "brand" }> = {
  Unpaid: { label: "Not paid yet", tone: "warning" },
  Pending: { label: "Payment pending", tone: "warning" },
  Paid: { label: "Paid", tone: "success" },
  Failed: { label: "Payment failed", tone: "danger" },
  Refunded: { label: "Refunded", tone: "neutral" },
};
const FULFILLMENT_LABELS: Record<string, string> = {
  AwaitingPickup: "Waiting for pickup",
  HandedOver: "Handed over",
  AwaitingDispatch: "Waiting to send out",
  Dispatched: "On the way",
  Delivered: "Delivered",
  DeliveryFailed: "Delivery failed",
};

export function OrderStatusBadge({ status }: { status: unknown }) {
  const name = enumName(status, ORDER_STATUS);
  const m = ORDER_LABELS[name] ?? { label: name, tone: "neutral" as const };
  return <Badge tone={m.tone}>{m.label}</Badge>;
}

export function PaymentStatusBadge({ status }: { status: unknown }) {
  const name = enumName(status, PAYMENT_STATUS);
  const m = PAYMENT_LABELS[name] ?? { label: name, tone: "neutral" as const };
  return <Badge tone={m.tone}>{m.label}</Badge>;
}

export function FulfillmentBadge({ status }: { status: unknown }) {
  const name = enumName(status, FULFILLMENT_STATUS);
  return <Badge tone="neutral">{FULFILLMENT_LABELS[name] ?? name}</Badge>;
}

export function orderStatusName(status: unknown): string {
  const name = enumName(status, ORDER_STATUS);
  return ORDER_LABELS[name]?.label ?? name;
}
