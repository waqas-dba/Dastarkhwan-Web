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
import { useLanguage, type AppLanguage } from "@/lib/i18n/language";

/** One status → (icon + plain words + colour) mapping for the whole app.
 *  Status is never communicated by colour alone: the icon and words always
 *  show. Order chip fg/bg pairs are the `status-*` tokens in index.css,
 *  measured ≥6.5:1 in light and dark; storefront and print pin the light
 *  pairs. Distinct hues per stage: New amber, Accepted blue, Preparing
 *  orange, Ready green, Completed quiet warm grey, Refused red, Cancelled
 *  quiet cool grey. P2: one badge shape — same rounded-badge
 *  geometry as ui Badge, never a pill. */
const ORDER_LABELS: Record<string, { label: { en: string; ur: string }; icon: LucideIcon; className: string }> = {
  PendingConfirmation: { label: { en: "New — needs your answer", ur: "نیا — آپ کے جواب کا منتظر" }, icon: BellRing, className: "bg-status-new-bg text-status-new" },
  Confirmed: { label: { en: "Accepted", ur: "قبول شدہ" }, icon: ClipboardCheck, className: "bg-status-accepted-bg text-status-accepted" },
  Preparing: { label: { en: "Being prepared", ur: "تیار ہو رہا ہے" }, icon: ChefHat, className: "bg-status-preparing-bg text-status-preparing" },
  Ready: { label: { en: "Ready", ur: "تیار ہے" }, icon: ConciergeBell, className: "bg-status-ready-bg text-status-ready" },
  Completed: { label: { en: "Completed", ur: "مکمل" }, icon: CircleCheck, className: "bg-status-completed-bg text-status-completed" },
  Rejected: { label: { en: "Refused", ur: "مسترد" }, icon: CircleX, className: "bg-status-refused-bg text-status-refused" },
  Cancelled: { label: { en: "Cancelled", ur: "منسوخ" }, icon: Ban, className: "bg-status-cancelled-bg text-status-cancelled" },
};
const PAYMENT_LABELS: Record<
  string,
  { label: { en: string; ur: string }; icon: LucideIcon; tone: "neutral" | "success" | "warning" | "danger" | "info" | "brand" }
> = {
  Unpaid: { label: { en: "Not paid yet", ur: "ابھی ادائیگی نہیں ہوئی" }, icon: Clock, tone: "warning" },
  Pending: { label: { en: "Payment pending", ur: "ادائیگی زیر التوا" }, icon: Hourglass, tone: "warning" },
  Paid: { label: { en: "Paid", ur: "ادا شدہ" }, icon: CircleCheck, tone: "success" },
  Failed: { label: { en: "Payment failed", ur: "ادائیگی ناکام" }, icon: CircleX, tone: "danger" },
  Refunded: { label: { en: "Refunded", ur: "رقم واپس" }, icon: Undo2, tone: "neutral" },
};
const FULFILLMENT_LABELS: Record<string, { label: { en: string; ur: string }; icon: LucideIcon }> = {
  AwaitingPickup: { label: { en: "Waiting for pickup", ur: "پک اپ کا انتظار" }, icon: Clock },
  HandedOver: { label: { en: "Handed over", ur: "حوالے کر دیا گیا" }, icon: PackageCheck },
  AwaitingDispatch: { label: { en: "Waiting to send out", ur: "بھیجنے کا انتظار" }, icon: Clock },
  Dispatched: { label: { en: "On the way", ur: "راستے میں ہے" }, icon: Truck },
  Delivered: { label: { en: "Delivered", ur: "پہنچا دیا گیا" }, icon: Bike },
  DeliveryFailed: { label: { en: "Delivery failed", ur: "ڈیلیوری ناکام" }, icon: CircleX },
};

export function OrderStatusBadge({ status }: { status: unknown }) {
  const { lang } = useLanguage();
  const name = enumName(status, ORDER_STATUS);
  const m = ORDER_LABELS[name] ?? {
    label: { en: name, ur: name },
    icon: Clock,
    className: "bg-status-cancelled-bg text-status-cancelled",
  };
  const Icon = m.icon;
  return (
    <span
      className={`inline-flex min-h-6 items-center gap-1.5 rounded-badge px-2 py-[3px] text-xs font-semibold ${m.className}`}
    >
      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden />
      {m.label[lang]}
    </span>
  );
}

export function PaymentStatusBadge({ status }: { status: unknown }) {
  const { lang } = useLanguage();
  const name = enumName(status, PAYMENT_STATUS);
  const m = PAYMENT_LABELS[name] ?? { label: { en: name, ur: name }, icon: Clock, tone: "neutral" as const };
  const Icon = m.icon;
  return (
    <Badge tone={m.tone} size="status">
      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden />
      {m.label[lang]}
    </Badge>
  );
}

export function FulfillmentBadge({ status }: { status: unknown }) {
  const { lang } = useLanguage();
  const name = enumName(status, FULFILLMENT_STATUS);
  const m = FULFILLMENT_LABELS[name] ?? { label: { en: name, ur: name }, icon: Clock };
  const Icon = m.icon;
  return (
    <Badge tone="neutral" size="status">
      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden />
      {m.label[lang]}
    </Badge>
  );
}

export function orderStatusName(status: unknown, lang: AppLanguage = "en"): string {
  const name = enumName(status, ORDER_STATUS);
  return ORDER_LABELS[name]?.label[lang] ?? name;
}
