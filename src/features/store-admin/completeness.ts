import type { BranchDto, BranchHours, StoreDto } from "./api";
import type { DeliverySettings } from "@/features/delivery/api";
import { enumName } from "@/lib/utils";

/**
 * "Before you open" completeness (owner directive 2026-12-10): mirrors the
 * backend activation gate (StoreService.Completeness, store.incomplete) so
 * the owner sees exactly what is missing — with a link to fix it — instead
 * of discovering it as a refused Open. The server stays the authority;
 * this list must never promise "ready" for a Draft/incomplete shop.
 *
 * Menu-published and plan-active are shown here too: the backend enforces
 * them at order placement / channel-enable time (Catalog and Subscription
 * own those facts), but the owner must see them before opening.
 */
export interface ChecklistItem {
  id: string;
  label: string;
  done: boolean;
  /**
   * The signed-in user cannot read the fact behind this item (e.g. no
   * store.manage and no orders.view for delivery settings), so it must
   * not be claimed incomplete — shown as "could not check" instead.
   * done stays false so completeness gating never promises ready on
   * unknown facts (the Open button itself needs store.manage, whose
   * holders can always read).
   */
  unknown?: boolean;
  /** Where to fix it; omitted when done or when there is nowhere to go. */
  fixHref?: string;
  fixLabel?: string;
  /** Branch tab that fixes it (BranchDetailPage). */
  fixTab?: string;
}

const STORE_STATUS = ["Draft", "Active", "Suspended", "Closed"] as const;
const nonEmpty = (v: string | null | undefined) => !!v?.trim();

export function branchChecklist(
  store: StoreDto | undefined,
  b: BranchDto,
  hours: BranchHours | undefined,
  // Delivery facts come from the Delivery module now (GET
  // /delivery/branches/{id}/settings), not the branch record.
  // undefined/null = not read yet / could not read: never claim done.
  delivery?: DeliverySettings | null,
  // What the signed-in user may do with delivery settings. Reading is
  // anyOf(store.manage, orders.view); editing is store.manage only.
  // Defaults preserve the owner view (read + manage).
  deliveryAccess: { canRead: boolean; canManage: boolean } = { canRead: true, canManage: true },
  // OB-07 dine-in leg: true/false when the tables read landed, null
  // when unknown (never claim missing on no data).
  hasActiveTable: boolean | null = null,
): ChecklistItem[] {
  const a = b.address ?? {};
  // No read access + no data = unknown, not incomplete.
  // M1: loading/error/no-access all mean unknown, never false-missing.
  const deliveryUnknown = delivery == null;
  const deliveryAreaDone =
    delivery != null &&
    (!delivery.enabled ||
      // Zones are the geometry truth once any exist (OB-06): an area
      // must be turned ON; all-off fails closed.
      (delivery.zones && delivery.zones.length > 0
        ? delivery.zones.some((z) => z.isActive)
        : delivery.deliveryAreaType === "polygon"
          ? (delivery.deliveryPolygon?.length ?? 0) >= 3
          : delivery.deliveryRadiusKm != null && delivery.deliveryRadiusKm > 0));
  const otherChannelOn = b.dineInEnabled || b.takeawayEnabled || b.whatsAppOrderingEnabled;
  return [
    {
      id: "address",
      label: "Branch address (province, district, city, street)",
      done: nonEmpty(a.province) && nonEmpty(a.district) && nonEmpty(a.city) && nonEmpty(a.street),
      fixHref: `/app/store/branches/${b.id}/address`,
      fixLabel: "Fix address",
    },
    {
      id: "pin",
      label: "Branch place on the map (the pin)",
      done: b.latitude != null && b.longitude != null,
      fixHref: `/app/store/branches/${b.id}/address`,
      fixLabel: "Fix address",
    },
    {
      id: "contact",
      // Branch-own only: the shop's number no longer covers a branch
      // (no store fallback anywhere), so completeness needs the
      // branch's own phone or WhatsApp.
      label: "This branch's own phone or WhatsApp number",
      done: nonEmpty(b.phone) || nonEmpty(b.whatsAppNumber),
      fixHref: `/app/store/branches/${b.id}/basics`,
      fixLabel: "Add number",
    },
    {
      id: "hours",
      label: "Opening hours (at least one day with open times)",
      // Unknown until the hours read lands — never claim done on no data.
      done: !!hours && hours.weekly.some((d) => d.intervals.length > 0),
      // A-03: hours not read yet is unknown, never false-"missing".
      unknown: !hours,
      fixHref: `/app/store/branches/${b.id}/hours`,
      fixLabel: "Set hours",
    },
    {
      id: "channel",
      label: "At least one way to order (takeaway, delivery, dine-in or WhatsApp)",
      done: otherChannelOn || delivery?.enabled === true,
      // Delivery might be the one channel on — unreadable means unknown.
      unknown: deliveryUnknown && !otherChannelOn,
      fixHref: `/app/store/branches/${b.id}/ways-to-order`,
      fixLabel: "Choose ways to order",
    },
    {
      id: "delivery-area",
      label:
        delivery?.deliveryAreaType === "polygon"
          ? "Your drawn delivery area on the map"
          : "How far you deliver (distance, or draw your delivery area)",
      done: deliveryAreaDone,
      unknown: deliveryUnknown,
      // The settings editor is store.manage-only; readers without it
      // get no link into a tab they cannot use.
      ...(deliveryAccess.canManage
        ? { fixHref: `/app/store/branches/${b.id}/delivery`, fixLabel: "Set up delivery" }
        : {}),
    },
    {
      id: "payment",
      // E-03: delivery on requires cash on delivery (its only payment).
      label:
        delivery?.enabled && !b.cashOnDeliveryEnabled
          ? "Cash on delivery turned on (delivery orders are paid when they arrive)"
          : "At least one way for customers to pay",
      done:
        (b.cashAtCounterEnabled || b.cashOnDeliveryEnabled) &&
        (!delivery?.enabled || b.cashOnDeliveryEnabled),
      unknown: deliveryUnknown && !b.cashOnDeliveryEnabled,
      fixHref: `/app/store/branches/${b.id}/orders-payments`,
      fixLabel: "Set payment ways",
    },
    // OB-07 channel-orderability legs: shown only when that channel
    // is on — a shown channel must actually be orderable.
    ...(b.dineInEnabled
      ? [
          {
            id: "dine-in-tables",
            label: "At least one table for dine-in customers",
            done: hasActiveTable === true,
            unknown: hasActiveTable === null,
            fixHref: `/app/store/branches/${b.id}/tables-qr`,
            fixLabel: "Add a table",
          },
        ]
      : []),
    ...(b.whatsAppOrderingEnabled
      ? [
          {
            id: "whatsapp-number",
            label: "This branch's WhatsApp number for WhatsApp orders",
            done: nonEmpty(b.whatsAppNumber),
            fixHref: `/app/store/branches/${b.id}/basics`,
            fixLabel: "Add number",
          },
        ]
      : []),
    ...(delivery?.enabled
      ? [
          {
            id: "delivery-payment",
            label: "Cash on delivery turned on for delivery orders",
            done: b.cashOnDeliveryEnabled,
            fixHref: `/app/store/branches/${b.id}/orders-payments`,
            fixLabel: "Set payment ways",
          },
        ]
      : []),
    ...(b.takeawayEnabled || b.dineInEnabled
      ? [
          {
            id: "counter-payment",
            label: "Cash at the counter turned on for takeaway and dine-in",
            done: b.cashAtCounterEnabled,
            fixHref: `/app/store/branches/${b.id}/orders-payments`,
            fixLabel: "Set payment ways",
          },
        ]
      : []),
  ];
}

export interface StoreChecklistExtras {
  /** Published menu with at least one item. "unknown" = still loading or
   *  could not read: shown as could-not-check and blocks Start (A-03) —
   *  never false-"missing", never silently ready. Omit only when the
   *  caller genuinely has no menu fact to show. */
  menuReady?: boolean | "unknown";
  planActive?: boolean | "unknown";
  /** False while the branch list is loading/unreadable (A-03). */
  branchesKnown?: boolean;
}

export function storeChecklist(
  s: StoreDto,
  branches: BranchDto[],
  extras: StoreChecklistExtras = {},
): ChecklistItem[] {
  // No business-type item: it is not a required field (owner directive
  // 2026-12-13) and must never block completeness or activation.
  const items: ChecklistItem[] = [
    {
      id: "contact",
      label: "Phone or WhatsApp number customers can reach",
      done: nonEmpty(s.phone) || nonEmpty(s.whatsAppNumber),
      fixHref: "/app/store?tab=details",
      fixLabel: "Add in Details & pictures",
    },
    {
      id: "branch",
      label: "At least one branch added",
      done: branches.some((b) => enumName(b.status, STORE_STATUS) !== "Closed"),
      unknown: extras.branchesKnown === false,
      fixHref: "/app/store/branches",
      fixLabel: "Go to branches",
    },
    {
      id: "branch-open",
      label: "At least one branch finished and open",
      done: branches.some((b) => enumName(b.status, STORE_STATUS) === "Active"),
      unknown: extras.branchesKnown === false,
      fixHref: "/app/store/branches",
      fixLabel: "Finish and open a branch",
    },
  ];
  if (extras.menuReady !== undefined) {
    items.push({
      id: "menu",
      label: "Menu published with at least one food item",
      done: extras.menuReady === true,
      unknown: extras.menuReady === "unknown",
      fixHref: "/app/menu/builder",
      fixLabel: "Go to menu",
    });
  }
  if (extras.planActive !== undefined) {
    items.push({
      id: "plan",
      label: "Plan active (trial or paid)",
      done: extras.planActive === true,
      unknown: extras.planActive === "unknown",
      fixHref: "/app/subscription",
      fixLabel: "See plans",
    });
  }
  items.push({
    id: "public",
    label: "“Customers can see my shop online” turned on and saved",
    done: !!s.isPublic,
    fixHref: "/app/store?tab=details",
    fixLabel: "Turn on in Details & pictures",
  });
  return items;
}

export const checklistComplete = (items: ChecklistItem[]) => items.every((i) => i.done);
