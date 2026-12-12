import type { BranchDto, DayHours } from "@/features/store-admin/api";
import type { DeliverySettings } from "@/features/delivery/api";

/**
 * Which branch-setup step (5 branch, 6 hours, 7 ordering ways) is the
 * first one the saved records do not yet satisfy — the same completeness
 * legs the backend's store.incomplete gate checks before a branch may
 * open (full address + map pin, opening hours, at least one ordering
 * way, and a delivery distance/area when delivery is on).
 *
 * Resume must land here, not jump straight to the first-item step just
 * because a branch row exists: leaving the wizard at step 7 with the
 * channels never saved used to resume at step 8 and the finish step was
 * then refused store.incomplete for pieces the wizard never re-asked.
 *
 * `weekly` is null while the hours answer is still unknown; callers wait
 * for it (or its error) before deciding, exactly like the menu queries.
 * Returns null when every branch leg is complete.
 */
export function firstIncompleteBranchStep(
  branch: BranchDto,
  weekly: DayHours[] | null,
  // Delivery facts from the Delivery module; null = could not read
  // (treated as unknown, landing on step 7 where Save re-asks).
  delivery: DeliverySettings | null = null,
): 5 | 6 | 7 | null {
  const a = branch.address ?? {};
  const addressComplete = [a.province, a.district, a.city, a.street].every(
    (part) => !!part?.trim(),
  );
  if (!addressComplete || branch.latitude == null || branch.longitude == null) return 5;
  if (weekly !== null && !weekly.some((d) => d.intervals.length > 0)) return 6;
  const anyChannel =
    branch.takeawayEnabled ||
    delivery?.enabled === true ||
    branch.dineInEnabled ||
    branch.whatsAppOrderingEnabled;
  if (!anyChannel) return 7;
  if (delivery === null) return 7;
  if (
    delivery.enabled &&
    delivery.deliveryAreaType !== "polygon" &&
    !(delivery.deliveryRadiusKm != null && delivery.deliveryRadiusKm > 0)
  )
    return 7;
  return null;
}
