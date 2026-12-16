import { polygonProblem, serializePolygon, type LatLngPair } from "@/components/shared/polygon";
import { PERM } from "@/lib/permissions";
import { amountError, radiusError } from "@/features/store-admin/validate";
import type { DeliveryAreaType, DeliverySettings, DeliverySettingsBody } from "./api";

/**
 * Pure delivery helpers (display/validation only — the server decides).
 * Plain words everywhere: staff see "Ready to send", never status codes.
 */

export const DELIVERY_TABS = [
  { status: 2, label: "Ready to send", empty: "No delivery orders are waiting to be sent." },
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
      return "Ready to send";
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

/** Open the customer's place in Google Maps (only when a pin exists). */
export function mapsLink(latitude: number | null, longitude: number | null): string | null {
  if (latitude == null || longitude == null) return null;
  return `https://www.google.com/maps/search/?api=1&query=${latitude},${longitude}`;
}

/**
 * Is a customer map pin required for delivery at this branch? Mirrors the
 * backend geo-validation opt-in: a drawn area, or a set distance. The
 * area type defaults to "radius" even with no distance (null = no
 * restriction), so the type alone must never force a pin. Unknown
 * settings (could not be read) never force one either — the server
 * still checks at save and its refusal is shown plainly.
 */
export function deliveryPinRequired(
  settings:
    | (Pick<DeliverySettings, "deliveryAreaType" | "deliveryRadiusKm"> & {
        zones?: { isActive: boolean }[] | null;
      })
    | null
    | undefined,
): boolean {
  if (!settings) return false;
  if (settings.zones && settings.zones.length > 0)
    return settings.zones.some((z) => z.isActive);
  return settings.deliveryAreaType === "polygon" || settings.deliveryRadiusKm != null;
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
