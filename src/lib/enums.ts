/** Canonical enum name lists, in the exact declaration order of the backend
 *  contracts (Q-17: re-verified against current backend). The API serializes enums as numbers by default, so the
 *  client normalizes number|string → name with `enumName` and SENDS numbers. */
export const ORDER_STATUS = [
  "PendingConfirmation",
  "Confirmed",
  "Preparing",
  "Ready",
  "Completed",
  "Rejected",
  "Cancelled",
] as const;
export const PAYMENT_STATUS = ["Unpaid", "Pending", "Paid", "Failed", "Refunded"] as const;
export const FULFILLMENT_STATUS = [
  "AwaitingPickup",
  "HandedOver",
  "AwaitingDispatch",
  "Dispatched",
  "Delivered",
  "DeliveryFailed",
] as const;
export const ORDER_TYPE = ["Takeaway", "WalkIn", "Delivery", "DineIn"] as const;
export const ORDER_CHANNEL = ["Website", "Staff", "WhatsApp"] as const;
/** ManualTransfer is historical display only (D-149: COD-only;
 *  placement refuses it) — kept so old orders still label honestly. */
export const PAYMENT_INTENT = ["CashAtCounter", "CashOnDelivery", "ManualTransfer"] as const;
export const DISCOUNT_TYPE = ["None", "Percent", "FixedAmount"] as const;
export const SESSION_STATUS = ["Open", "BillRequested", "Closed", "Cancelled"] as const;
export const CATALOG_CHANNEL = ["DineIn", "Takeaway", "WhatsAppOrdering", "Delivery"] as const;
export const BUSINESS_TYPES = [
  "Restaurant",
  "Cafe",
  "FastFood",
  "Bakery",
  "DessertShop",
  "PizzaShop",
  "CloudKitchen",
  "TakeawayOutlet",
  "OtherFoodBusiness",
] as const;

export function enumIndex(names: readonly string[], name: string): number {
  const i = names.findIndex((n) => n.toLowerCase() === name.toLowerCase());
  return i < 0 ? 0 : i;
}
