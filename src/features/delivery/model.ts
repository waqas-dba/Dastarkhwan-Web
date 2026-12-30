import { polygonProblem, serializePolygon, type LatLngPair } from "@/components/shared/polygon";
import { PERM } from "@/lib/permissions";
import { amountError, radiusError } from "@/features/store-admin/validate";
import type { DeliveryAreaType, DeliveryCheck, DeliverySettings, DeliverySettingsBody } from "./api";

/**
 * Pure delivery helpers (display/validation only — the server decides).
 * Plain words everywhere: staff see "Ready to send", never status codes.
 */

export const DELIVERY_TABS = [
  // Status 2 holds every not-yet-sent delivery order, including ones
  // the kitchen has not finished — "Ready to send" would lie about
  // those; each card says waiting-for-kitchen until it is ready.
  { status: 2, label: "To send out", empty: "No delivery orders are waiting to be sent." },
  { status: 3, label: "On its way", empty: "No orders are out for delivery right now." },
  { status: 5, label: "Failed", empty: "No failed deliveries. Good." },
  { status: 4, label: "Delivered", empty: "No delivered orders yet." },
] as const;

/**
 * Who may READ a branch's delivery settings (GET …/settings): the
 * backend allows anyOf(store.manage, orders.view) so order-taking staff
 * get the fee / pin-required / delivery-off hints. Editing stays
 * store.manage-only — never use this to show the settings editor.
 */
export function canReadDeliverySettings(can: (permission: string) => boolean): boolean {
  return can(PERM.storeManage) || can(PERM.ordersView);
}

export function deliveryStatusLabel(status: number): string {
  switch (status) {
    case 2:
      return "Waiting to send out";
    case 3:
      return "On its way";
    case 4:
      return "Delivered";
    case 5:
      return "Delivery failed";
    default:
      return "Delivery";
  }
}

/** Backend only allows a delivery step once the kitchen marked the order
 *  Ready (order status 3). Anything else is "waiting for kitchen". */
export function isOrderReady(orderStatus: string | number): boolean {
  return orderStatus === 3 || orderStatus === "Ready";
}

/** Which step buttons a card may offer (before the Ready check). */
export function deliveryActions(status: number): { sendOut: boolean; delivered: boolean; failed: boolean } {
  return {
    sendOut: status === 2 || status === 5,
    delivered: status === 3,
    failed: status === 2 || status === 3,
  };
}

/** Plain pick-list for a failed delivery; the chosen words (plus an
 *  optional note) are what is saved in the order history. */
export const FAILURE_REASONS = [
  "Customer not available",
  "Wrong address",
  "Phone not answering",
  "Customer refused",
  "Other",
] as const;

export function failureReasonText(picked: string, note: string): string {
  const trimmed = note.trim();
  if (!trimmed) return picked;
  return picked === "Other" ? trimmed : `${picked} — ${trimmed}`;
}

/** Open directions to the customer's place in OpenStreetMap (only when
 *  a pin exists) — the binding Leaflet + OSM rule, no Google; same URL
 *  shape as the storefront directions link (shopInfo.tsx). */
export function mapsLink(latitude: number | null, longitude: number | null): string | null {
  if (latitude == null || longitude == null) return null;
  return `https://www.openstreetmap.org/directions?to=${latitude}%2C${longitude}`;
}

/** The legacy single area, judged by its OWN mode (backend quote
 *  parity): polygon mode needs a drawn ring of at least 3 points — a
 *  malformed ring is no area and never falls through to a stale saved
 *  distance; radius mode needs a distance. */
function hasActiveLegacyArea(
  settings: Pick<DeliverySettings, "deliveryAreaType" | "deliveryRadiusKm" | "deliveryPolygon">,
): boolean {
  return settings.deliveryAreaType === "polygon"
    ? (settings.deliveryPolygon?.length ?? 0) >= 3
    : settings.deliveryRadiusKm != null;
}

/** E-04: delivery is on but no area is live (zones saved all off, or
 *  no zone and no legacy geometry) - delivery orders will always be
 *  refused, so staff must see that before composing one. Unknown
 *  settings never claim unavailable; the server verdict wins. */
export function deliveryAreaUnavailable(
  settings:
    | (Pick<DeliverySettings, "enabled" | "deliveryAreaType" | "deliveryRadiusKm" | "deliveryPolygon"> & {
        zones?: { isActive: boolean }[] | null;
      })
    | null
    | undefined,
): boolean {
  if (!settings?.enabled) return false;
  if (settings.zones && settings.zones.length > 0)
    return !settings.zones.some((z) => z.isActive);
  if (settings.zones && settings.zones.length === 0) {
    // No zones saved: the legacy geometry echo decides.
    return !hasActiveLegacyArea(settings);
  }
  return false;
}

/**
 * Is a customer map pin required for delivery at this branch? True only
 * when an ACTIVE area exists for a pin to match (active zone, drawn
 * legacy area, or set distance). No area live = delivery unavailable
 * (deliveryAreaUnavailable), never "pin optional, order anyway".
 * Unknown settings never force one; the server still checks at save.
 */
export function deliveryPinRequired(
  settings:
    | (Pick<DeliverySettings, "deliveryAreaType" | "deliveryRadiusKm" | "deliveryPolygon"> & {
        zones?: { isActive: boolean }[] | null;
      })
    | null
    | undefined,
): boolean {
  if (!settings) return false;
  if (settings.zones && settings.zones.length > 0)
    return settings.zones.some((z) => z.isActive);
  // Polygon mode alone is not an area: the ring needs >= 3 points,
  // else no pin could ever match (and a stale distance behind a
  // malformed ring does not revive one).
  return hasActiveLegacyArea(settings);
}

/** Plain guidance for a refused delivery check, by the backend's
 *  canonical reasonCode (DeliveryQuoteDto). `no_delivery_area` means
 *  delivery is on but no area is live (fail closed, D-165) — that is
 *  a shop setup problem, never "this place is outside the area".
 *  Unknown codes fall back to the server message, then generic. */
export function deliveryCheckReason(
  check: Pick<DeliveryCheck, "reasonCode" | "message">,
): string {
  switch (check.reasonCode) {
    case "no_delivery_area":
    case "delivery_area_not_set":
      return "This branch has no delivery area turned on, so delivery orders cannot be saved. Turn on a delivery area in the branch's Delivery areas part, or save this as pickup.";
    case "out_of_area":
      return "This place is outside the delivery area, so this order cannot be saved as delivery. Check the pin, or save it as pickup.";
    case "pin_required":
      return "Mark the delivery place on the map so the delivery area can be checked.";
    case "cash_on_delivery_off":
      return "Cash on delivery is off at this branch, so delivery orders cannot be saved. Save this as pickup, or turn cash on delivery on.";
    case "delivery_disabled":
      return "Delivery is turned off at this branch, so this order cannot be saved as delivery.";
    case "delivery_not_entitled":
      return "Delivery is not included in the current plan, so this order cannot be saved as delivery.";
    default:
      return (
        check.message ||
        "This order cannot be saved as delivery right now. Save it as pickup instead."
      );
  }
}

export interface DeliverySettingsForm {
  enabled: boolean;
  fee: string;
  areaType: DeliveryAreaType;
  radiusKm: number | null;
  polygon: LatLngPair[] | null;
  hasBranchPin: boolean;
}

/** One plain-words problem, or null when the form may save. Same rules
 *  the old branch delivery editor enforced (validate.ts mirrors). */
export function deliverySettingsProblem(form: DeliverySettingsForm): string | null {
  const feeProblem = amountError("delivery fee", form.fee);
  if (feeProblem) return feeProblem;
  if (form.areaType === "polygon") {
    const problem = polygonProblem(form.polygon);
    if (problem) return problem;
    return null;
  }
  const radiusProblem = radiusError(form.radiusKm);
  if (radiusProblem) return radiusProblem;
  if (form.radiusKm != null && !form.hasBranchPin)
    return "Please put the pin on your branch on the map first — a delivery distance needs the branch place to measure from.";
  return null;
}

/** The exact PUT body. Switching to a drawn area keeps the saved
 *  distance (and back), so changing your mind loses nothing — the same
 *  preservation the old branch editor had. */
export function deliverySettingsBody(
  form: DeliverySettingsForm,
  saved: Pick<DeliverySettings, "deliveryRadiusKm"> | null | undefined,
): DeliverySettingsBody {
  return {
    enabled: form.enabled,
    deliveryFeeAmount: Number(form.fee),
    deliveryRadiusKm: form.areaType === "radius" ? form.radiusKm : (saved?.deliveryRadiusKm ?? null),
    deliveryAreaType: form.areaType,
    deliveryPolygon: form.areaType === "polygon" ? serializePolygon(form.polygon) : null,
  };
}
