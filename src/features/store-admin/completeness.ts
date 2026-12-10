import type { BranchDto, BranchHours, StoreDto } from "./api";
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
): ChecklistItem[] {
  const a = b.address ?? {};
  const deliveryAreaDone =
    !b.deliveryEnabled ||
    (b.deliveryAreaType === "polygon"
      ? (b.deliveryPolygon?.length ?? 0) >= 3
      : b.deliveryRadiusKm != null && b.deliveryRadiusKm > 0);
  return [
    {
      id: "address",
      label: "Branch address (province, district, city, street)",
      done: nonEmpty(a.province) && nonEmpty(a.district) && nonEmpty(a.city) && nonEmpty(a.street),
      fixTab: "Address & place",
    },
    {
      id: "pin",
      label: "Branch place on the map (the pin)",
      done: b.latitude != null && b.longitude != null,
      fixTab: "Address & place",
    },
    {
      id: "contact",
      label: "Phone or WhatsApp number customers can reach",
      done:
        nonEmpty(b.phone) ||
        nonEmpty(b.whatsAppNumber) ||
        nonEmpty(store?.phone) ||
        nonEmpty(store?.whatsAppNumber),
      fixTab: "Basics",
    },
    {
      id: "hours",
      label: "Opening hours (at least one day with open times)",
      // Unknown until the hours read lands — never claim done on no data.
      done: !!hours && hours.weekly.some((d) => d.intervals.length > 0),
      fixTab: "Opening hours",
    },
    {
      id: "channel",
      label: "At least one way to order (takeaway, delivery, dine-in or WhatsApp)",
      done: b.dineInEnabled || b.takeawayEnabled || b.whatsAppOrderingEnabled || b.deliveryEnabled,
      fixTab: "Ways to order",
    },
    {
      id: "delivery-area",
      label:
        b.deliveryAreaType === "polygon"
          ? "Your drawn delivery area on the map"
          : "How far you deliver (distance, or draw your delivery area)",
      done: deliveryAreaDone,
      fixTab: "Delivery & payment",
    },
    {
      id: "payment",
      label: "At least one way for customers to pay",
      done: b.cashAtCounterEnabled || b.cashOnDeliveryEnabled || b.manualTransferEnabled,
      fixTab: "Delivery & payment",
    },
  ];
}

export interface StoreChecklistExtras {
  /** Published menu with at least one item; undefined = could not read. */
  menuReady?: boolean;
  /** Trialing/Active plan; undefined = could not read (no permission). */
  planActive?: boolean;
}

export function storeChecklist(
  s: StoreDto,
  branches: BranchDto[],
  extras: StoreChecklistExtras = {},
): ChecklistItem[] {
  const items: ChecklistItem[] = [
    {
      id: "business-type",
      label: "Kind of business chosen and saved",
      done: s.businessType != null,
    },
    {
      id: "contact",
      label: "Phone or WhatsApp number customers can reach",
      done: nonEmpty(s.phone) || nonEmpty(s.whatsAppNumber),
    },
    {
      id: "branch",
      label: "At least one branch added",
      done: branches.some((b) => enumName(b.status, STORE_STATUS) !== "Closed"),
      fixHref: "/app/store/branches",
      fixLabel: "Go to branches",
    },
    {
      id: "branch-open",
      label: "At least one branch finished and open",
      done: branches.some((b) => enumName(b.status, STORE_STATUS) === "Active"),
      fixHref: "/app/store/branches",
      fixLabel: "Finish and open a branch",
    },
  ];
  if (extras.menuReady !== undefined) {
    items.push({
      id: "menu",
      label: "Menu published with at least one food item",
      done: extras.menuReady,
      fixHref: "/app/menu/builder",
      fixLabel: "Go to menu",
    });
  }
  if (extras.planActive !== undefined) {
    items.push({
      id: "plan",
      label: "Plan active (trial or paid)",
      done: extras.planActive,
      fixHref: "/app/subscription",
      fixLabel: "See plans",
    });
  }
  items.push({
    id: "public",
    label: "“Customers can see my shop online” turned on and saved",
    done: !!s.isPublic,
  });
  return items;
}

export const checklistComplete = (items: ChecklistItem[]) => items.every((i) => i.done);
