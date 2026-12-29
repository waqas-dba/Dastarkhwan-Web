import {
  Ban,
  BellRing,
  Bike,
  ChefHat,
  CircleCheck,
  CircleX,
  ClipboardCheck,
  Clock,
  ConciergeBell,
  Hourglass,
  PackageCheck,
  Truck,
  Undo2,
  type LucideIcon,
} from "lucide-react";
import { Badge } from "@/components/ui/misc";
import { enumName } from "@/lib/utils";
import { FULFILLMENT_STATUS, ORDER_STATUS, PAYMENT_STATUS } from "@/lib/enums";

/** One status → (icon + plain words + colour) mapping for the whole app.
 *  Status is never communicated by colour alone: the icon and words always
 *  show. Order chip fg/bg pairs are the `status-*` tokens in index.css,
 *  measured ≥6.5:1 in light and dark; storefront and print pin the light
 *  pairs. Distinct hues per stage: New amber, Accepted blue, Preparing
 *  orange, Ready green, Completed quiet warm grey, Refused red, Cancelled
 *  quiet cool grey. P2: one badge shape — same rounded-badge
 *  geometry as ui Badge, never a pill. */
const ORDER_LABELS: Record<string, { label: string; icon: LucideIcon; className: string }> = {
  PendingConfirmation: { label: "New — needs your answer", icon: BellRing, className: "bg-status-new-bg text-status-new" },
  Confirmed: { label: "Accepted", icon: ClipboardCheck, className: "bg-status-accepted-bg text-status-accepted" },
  Preparing: { label: "Being prepared", icon: ChefHat, className: "bg-status-preparing-bg text-status-preparing" },
  Ready: { label: "Ready", icon: ConciergeBell, className: "bg-status-ready-bg text-status-ready" },
  Completed: { label: "Completed", icon: CircleCheck, className: "bg-status-completed-bg text-status-completed" },
  Rejected: { label: "Refused", icon: CircleX, className: "bg-status-refused-bg text-status-refused" },
  Cancelled: { label: "Cancelled", icon: Ban, className: "bg-status-cancelled-bg text-status-cancelled" },
};
const PAYMENT_LABELS: Record<
  string,
  { label: string; icon: LucideIcon; tone: "neutral" | "success" | "warning" | "danger" | "info" | "brand" }
> = {
  Unpaid: { label: "Not paid yet", icon: Clock, tone: "warning" },
  Pending: { label: "Payment pending", icon: Hourglass, tone: "warning" },
  Paid: { label: "Paid", icon: CircleCheck, tone: "success" },
  Failed: { label: "Payment failed", icon: CircleX, tone: "danger" },
  Refunded: { label: "Refunded", icon: Undo2, tone: "neutral" },
};
const FULFILLMENT_LABELS: Record<string, { label: string; icon: LucideIcon }> = {
  AwaitingPickup: { label: "Waiting for pickup", icon: Clock },
  HandedOver: { label: "Handed over", icon: PackageCheck },
  AwaitingDispatch: { label: "Waiting to send out", icon: Clock },
  Dispatched: { label: "On the way", icon: Truck },
  Delivered: { label: "Delivered", icon: Bike },
  DeliveryFailed: { label: "Delivery failed", icon: CircleX },
};

export function OrderStatusBadge({ status }: { status: unknown }) {
  const name = enumName(status, ORDER_STATUS);
  const m = ORDER_LABELS[name] ?? {
    label: name,
    icon: Clock,
    className: "bg-status-cancelled-bg text-status-cancelled",
  };
  const Icon = m.icon;
  return (
    <span
      className={`inline-flex min-h-6 items-center gap-1.5 rounded-badge px-2 py-[3px] text-xs font-semibold ${m.className}`}
    >
      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden />
      {m.label}
    </span>
  );
}

export function PaymentStatusBadge({ status }: { status: unknown }) {
  const name = enumName(status, PAYMENT_STATUS);
  const m = PAYMENT_LABELS[name] ?? { label: name, icon: Clock, tone: "neutral" as const };
  const Icon = m.icon;
  return (
    <Badge tone={m.tone} size="status">
      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden />
      {m.label}
    </Badge>
  );
}

export function FulfillmentBadge({ status }: { status: unknown }) {
  const name = enumName(status, FULFILLMENT_STATUS);
  const m = FULFILLMENT_LABELS[name] ?? { label: name, icon: Clock };
  const Icon = m.icon;
  return (
    <Badge tone="neutral" size="status">
      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden />
      {m.label}
    </Badge>
  );
}

export function orderStatusName(status: unknown): string {
  const name = enumName(status, ORDER_STATUS);
  return ORDER_LABELS[name]?.label ?? name;
}
