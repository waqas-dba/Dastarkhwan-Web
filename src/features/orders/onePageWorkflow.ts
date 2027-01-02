/**
 * One-page job-owner order workflow (owner-approved prototype
 * prototype-order-one-page-roles.html, 2027-01-02).
 *
 * One order travels Accept → Cook → Ready → Assign rider (delivery
 * only) → Give out → Cash → Done. Each stage has ONE job-owner who
 * taps it; everyone else sees "Waiting for …" on the same page.
 * Manager supervises exceptions (refund, cancel after accept,
 * discount, pause, day close) — manager does not do every tap.
 *
 * This module is pure display/derivation over the real backend
 * contract — no new endpoint, no state machine change:
 *  - order status: 0 PendingConfirmation, 1 Confirmed,
 *    2 Preparing, 3 Ready, 4 Completed, 5 Rejected, 6 Cancelled
 *  - fulfilment: 0 AwaitingPickup, 1 HandedOver,
 *    2 AwaitingDispatch, 3 Dispatched, 4 Delivered, 5 DeliveryFailed
 *  - order type: 0 Takeaway, 1 WalkIn, 2 Delivery, 3 DineIn
 * The server still refuses anything illegal; permission words here
 * mirror the gates the endpoints check (orders.update /
 * kitchen.update / payments.confirm, branch-scoped by the caller).
 */

import { enumName } from "@/lib/utils";
import { FULFILLMENT_STATUS, ORDER_STATUS, ORDER_TYPE } from "@/lib/enums";

export type StageKey =
  | "accept"
  | "cook"
  | "ready"
  | "assign"
  | "give"
  | "cash"
  | "done";

export interface StageDef {
  key: StageKey;
  label: string;
  /** Plain-words meaning, shown in the journey on the one page. */
  meaning: string;
  /** Who taps this stage, in job words (never a permission code). */
  ownerWords: string;
}

export const STAGE_DEFS: Record<StageKey, StageDef> = {
  accept: {
    key: "accept",
    label: "Accept",
    meaning:
      "Counter promise: check items/area/load, ready time, customer told, kitchen ticket made.",
    ownerWords: "Manager / Cashier",
  },
  cook: {
    key: "cook",
    label: "Cook",
    meaning: "Start cooking → Food is ready. Food only.",
    ownerWords: "Manager / Kitchen",
  },
  ready: {
    key: "ready",
    label: "Ready",
    meaning: "Kitchen taps Ready; counter/waiter owns it after.",
    ownerWords: "Manager / Kitchen / Cashier / Waiter",
  },
  assign: {
    key: "assign",
    label: "Assign rider",
    meaning:
      "Counter picks a named rider before sending. Rider name stays on the order and the cash. Delivery only.",
    ownerWords: "Manager / Cashier",
  },
  give: {
    key: "give",
    label: "Give out",
    meaning: "Rider send / hand to customer / serve table.",
    ownerWords: "Manager / Cashier",
  },
  cash: {
    key: "cash",
    label: "Cash",
    meaning: "Rider cash back / counter cash / table bill. One tap finishes.",
    ownerWords: "Manager / Cashier",
  },
  done: {
    key: "done",
    label: "Done",
    meaning: "Automatic → History + Reports.",
    ownerWords: "System",
  },
};

/** Journey for one order kind. Pickup/Table have no rider step. */
export function stageKeysFor(typeName: string): StageKey[] {
  return typeName === "Delivery"
    ? ["accept", "cook", "ready", "assign", "give", "cash", "done"]
    : ["accept", "cook", "ready", "give", "cash", "done"];
}

export interface StageOrderLike {
  status: string | number;
  orderType: string | number;
  fulfillmentStatus: string | number;
  assignedRiderUserId?: string | null;
  total: number;
  amountPaid: number;
  amountRefunded?: number;
}

export function statusNameOf(order: { status: string | number }): string {
  return enumName(order.status, ORDER_STATUS);
}
export function typeNameOf(order: { orderType: string | number }): string {
  return enumName(order.orderType, ORDER_TYPE);
}
export function fulfillmentNameOf(order: {
  fulfillmentStatus: string | number;
}): string {
  return enumName(order.fulfillmentStatus, FULFILLMENT_STATUS);
}

/** Cash still to take, from the order totals the API sends. For
 *  delivery the exact COD due is re-read before collecting; this is
 *  the display/stage truth (already-paid skips the cash step). */
export function cashDueOf(order: StageOrderLike): number {
  return Math.max(0, order.total - order.amountPaid + (order.amountRefunded ?? 0));
}

/**
 * The stage whose tap is next for this order, or null when the order
 * is refused/cancelled (no journey — History words apply).
 *
 * Ready delivery splits three ways, which is where the old pages
 * confused people: no rider yet → Assign rider; rider named →
 * Give out (Send with …); on its way / delivered-not-completed →
 * Cash (one tap: collect + delivered + complete, already-paid
 * skips straight to finish). A failed delivery returns to
 * Assign/Give so it can go out again from the same page.
 */
export function currentStage(order: StageOrderLike): StageKey | null {
  const status = statusNameOf(order);
  const type = typeNameOf(order);
  const fulfillment = fulfillmentNameOf(order);
  switch (status) {
    case "PendingConfirmation":
      return "accept";
    case "Confirmed":
      return "cook";
    case "Preparing":
      return "ready";
    case "Completed":
      return "done";
    case "Ready":
      break;
    default:
      return null; // Rejected / Cancelled / unknown
  }
  if (type === "Delivery") {
    if (fulfillment === "Dispatched" || fulfillment === "Delivered") return "cash";
    // AwaitingDispatch or DeliveryFailed: rider first, then send.
    return order.assignedRiderUserId ? "give" : "assign";
  }
  // Pickup / walk-in / dine-in: hand over (serve), then cash.
  return fulfillment === "HandedOver" ? "cash" : "give";
}

/** Assign-rider can also happen early, while the food cooks, so the
 *  rider comes during cooking and food never waits at Ready. */
export function canAssignEarly(order: StageOrderLike): boolean {
  if (typeNameOf(order) !== "Delivery") return false;
  const stage = currentStage(order);
  return stage === "accept" || stage === "cook" || stage === "ready";
}

export interface StagePermissions {
  /** orders.update in this order's branch (counter/manager/owner). */
  ordersUpdate: boolean;
  /** kitchen.update in this order's branch. */
  kitchenUpdate: boolean;
  /** payments.confirm in this order's branch (take cash). */
  paymentsConfirm: boolean;
}

/**
 * May this person tap the current stage? Mirrors the endpoint gates:
 * Accept / Assign / Give out need orders.update; Cook / Ready accept
 * kitchen.update or orders.update (Basic counter cooks from Orders);
 * Cash finish needs payments.confirm for the money and
 * orders.update for delivered/complete — both, so the one tap never
 * half-promises. Already-paid cash stage needs only orders.update.
 */
export function canTapStage(
  order: StageOrderLike,
  perms: StagePermissions,
): boolean {
  const stage = currentStage(order);
  if (!stage || stage === "done") return false;
  switch (stage) {
    case "accept":
    case "assign":
    case "give":
      return perms.ordersUpdate;
    case "cook":
    case "ready":
      return perms.kitchenUpdate || perms.ordersUpdate;
    case "cash":
      return perms.ordersUpdate && (cashDueOf(order) <= 0 || perms.paymentsConfirm);
  }
}

/** May this person assign/change the rider (early or at Ready)?
 *  Only Cashier / Manager / Owner dispatch — Kitchen and Waiter
 *  never do. The endpoint gate is orders.update. */
export function canAssignRider(perms: StagePermissions): boolean {
  return perms.ordersUpdate;
}

/** Owner tag on a journey stage (prototype): who taps it, in job
 *  words. Table orders add Waiter where the prototype does; Basic
 *  (no kitchen board) counter does Cook. */
export function stageOwnerTag(
  key: StageKey,
  order: StageOrderLike,
  basic = false,
): string {
  const table = typeNameOf(order) === "DineIn";
  switch (key) {
    case "accept":
      return table ? "Manager / Waiter / Cashier" : "Manager / Cashier";
    case "cook":
      return basic ? "Manager / Cashier" : "Manager / Kitchen";
    case "ready":
      return "Manager / Kitchen / Cashier / Waiter";
    case "assign":
      return "Manager / Cashier";
    case "give":
      return table ? "Manager / Waiter / Cashier" : "Manager / Cashier";
    case "cash":
      return table ? "Manager / Cashier / Waiter" : "Manager / Cashier";
    case "done":
      return "System";
  }
}

/** Short owner for a queue card chip: "With Kitchen" / "With
 *  Cashier" — the job that owns the stage now (prototype). */
export function stageShortOwner(order: StageOrderLike, basic = false): string {
  const stage = currentStage(order);
  if (!stage || stage === "done") return "Done";
  const table = typeNameOf(order) === "DineIn";
  switch (stage) {
    case "cook":
      return basic ? "Cashier" : "Kitchen";
    case "ready":
      return "Kitchen / Cashier / Waiter";
    case "give":
      return table ? "Waiter / Cashier" : "Cashier";
    case "cash":
      return table ? "Cashier / Waiter" : "Cashier";
    default:
      return "Cashier";
  }
}

/** "Waiting for Owner / Manager / Cashier" — the named owners of
 *  the current stage, for everyone whose tap it is not (prototype).
 *  Never a dead button. */
export function waitingForWords(order: StageOrderLike, basic = false): string {
  const stage = currentStage(order);
  if (!stage) return "";
  if (stage === "done") return "Done";
  return `Waiting for Owner / ${stageOwnerTag(stage, order, basic)}`;
}

/**
 * The one green next-step button label for the current stage.
 * `riderName` is the named rider when known ("Send with Ahmed",
 * "Ahmed back — cash received, finish order"); pass null when the
 * name cannot be read — the label stays honest without inventing one.
 */
export function nextActionLabel(
  order: StageOrderLike,
  riderName: string | null,
  moneyLabel: (amount: number) => string,
): string | null {
  const stage = currentStage(order);
  const type = typeNameOf(order);
  const due = cashDueOf(order);
  switch (stage) {
    case "accept":
      return "Accept order";
    case "cook":
      return "Start cooking";
    case "ready":
      return "Food is ready";
    case "assign":
      return "Pick rider first";
    case "give":
      if (type === "Delivery")
        return riderName ? `Send with ${riderName}` : "Send out";
      return type === "DineIn" ? "Serve to table" : "Hand to customer";
    case "cash":
      if (due <= 0) return "Delivered — finish order";
      if (type === "Delivery")
        return riderName
          ? `${riderName} back — cash received ${moneyLabel(due)}, finish order`
          : `Cash received ${moneyLabel(due)} — finish order`;
      // Dine-in: this tap finishes THIS order; closing the table is
      // the Tables page session action (other rounds may still run),
      // so the label never promises the table closes here.
      return `Cash received ${moneyLabel(due)} — finish order`;
    default:
      return null;
  }
}

/** Plain "Now:" sentence for the current stage. */
export function nowWords(order: StageOrderLike, riderName: string | null): string {
  const stage = currentStage(order);
  const type = typeNameOf(order);
  const fulfillment = fulfillmentNameOf(order);
  switch (stage) {
    case "accept":
      return "New order — waiting for your answer.";
    case "cook":
      return "Accepted. Kitchen will start cooking.";
    case "ready":
      return "Kitchen is cooking this order.";
    case "assign":
      return fulfillment === "DeliveryFailed"
        ? "Delivery failed — pick a rider, then send it out again."
        : "Food is ready. Pick the rider, then send.";
    case "give":
      if (type === "Delivery")
        return riderName
          ? `Food is ready — send it out with ${riderName}.`
          : "Food is ready — send it out.";
      return type === "DineIn"
        ? "Food is ready. Serve it to the table."
        : "Food is ready. Hand it to the customer.";
    case "cash":
      if (type === "Delivery")
        return cashDueOf(order) > 0
          ? `On its way${riderName ? ` with ${riderName}` : ""} — tap only when the cash is in hand.`
          : "Already paid — mark delivered and finish.";
      return "Food given out — take the cash to finish.";
    case "done":
      return "Order finished — History and Reports.";
    default:
      return "";
  }
}

/** Queue stage tabs on the one page. `statuses` are the backend
 *  order statuses the tab reads; assign/cash narrow the Ready read
 *  by stage on the client (the list filter is single-status and
 *  carries no rider/fulfilment filter — the page says so honestly
 *  when the Ready page is bounded). */
export const STAGE_TABS = [
  { value: "all", label: "All", statuses: [] as readonly string[], hint: "Every order, newest first. Tap one — it opens here, same page." },
  { value: "accept", label: "New — accept", statuses: ["0"], hint: "Answer these first. Tap Accept order — the customer is told. Oldest on top." },
  { value: "cooking", label: "Cooking", statuses: ["1", "2"], hint: "Accepted and cooking — kitchen taps Start cooking, then Food is ready." },
  { value: "ready", label: "Ready", statuses: ["3"], hint: "Food is ready — assign the rider, send, serve or hand over." },
  { value: "assign", label: "Assign rider", statuses: ["3"], hint: "Ready delivery orders with no rider yet. Pick the rider here, then send." },
  { value: "give", label: "Give out", statuses: ["3"], hint: "Food is ready to go out — send with the rider, hand over, or serve the table." },
  { value: "cash", label: "Cash", statuses: ["3"], hint: "Food is out — cash still to take, or finish an already-paid order." },
  { value: "done", label: "Done", statuses: ["4", "5", "6"], hint: "Finished, refused and cancelled — newest first." },
] as const;
export type StageTab = (typeof STAGE_TABS)[number]["value"];

export function stageTab(value: string | null | undefined) {
  return STAGE_TABS.find((t) => t.value === value) ?? STAGE_TABS[1];
}

/** Legacy ?group= links keep working: they land on the stage tab
 *  that holds the same work. */
export function stageTabForLegacyGroup(group: string | null | undefined): StageTab | null {
  switch (group) {
    case "new": return "accept";
    case "preparing": return "cooking";
    case "ready": return "ready";
    case "history": return "done";
    default: return null;
  }
}

/** Does this order belong on the assign/cash stage tab? Other tabs
 *  are pure status reads and need no client narrowing. */
export function orderOnStageTab(order: StageOrderLike, tab: StageTab): boolean {
  if (tab === "assign") return currentStage(order) === "assign";
  if (tab === "give") return currentStage(order) === "give";
  if (tab === "cash") return currentStage(order) === "cash";
  return true;
}

