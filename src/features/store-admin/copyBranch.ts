import type { BranchDto, DayHours } from "./api";
import type { DeliverySettings, DeliverySettingsBody } from "@/features/delivery/api";

/**
 * MVP-03 second-branch guided setup: copy the settings that are the
 * same for most branches — opening hours, ordering channels and the
 * delivery fee — from an existing branch to the new one. Address, map
 * pin, phone numbers and any drawn delivery polygon are NOT copied:
 * they belong to the new branch's own place, and the branch
 * workspace checklist ("Before you open") names exactly those
 * remaining legs. Each leg copies independently; a failed leg is
 * reported, never silently claimed copied.
 */
export interface CopyBranchDeps {
  getHours: (branchId: string) => Promise<{ weekly: DayHours[] }>;
  updateHours: (branchId: string, days: DayHours[]) => Promise<unknown>;
  updateChannels: (branchId: string, body: Record<string, boolean>) => Promise<unknown>;
  getDeliverySettings: (branchId: string) => Promise<DeliverySettings>;
  updateDeliverySettings: (branchId: string, body: DeliverySettingsBody) => Promise<unknown>;
}

export interface CopyBranchResult {
  copied: string[];
  failed: string[];
  skipped: string[];
}

export async function copyBranchSettings(
  source: BranchDto,
  newBranchId: string,
  deps: CopyBranchDeps,
): Promise<CopyBranchResult> {
  const copied: string[] = [];
  const failed: string[] = [];
  const skipped: string[] = [];
  const attempt = async (label: string, run: () => Promise<boolean | void>) => {
    try {
      const done = await run();
      if (done === false) skipped.push(label);
      else copied.push(label);
    } catch {
      failed.push(label);
    }
  };

  await attempt("opening hours", async () => {
    const hours = await deps.getHours(source.id);
    if (!hours.weekly.some((d) => d.intervals.length > 0)) return false;
    await deps.updateHours(newBranchId, hours.weekly);
    return true;
  });
  await attempt("ways to order", async () => {
    await deps.updateChannels(newBranchId, {
      dineInEnabled: source.dineInEnabled,
      takeawayEnabled: source.takeawayEnabled,
      whatsAppOrderingEnabled: source.whatsAppOrderingEnabled,
    });
  });
  await attempt("delivery fee", async () => {
    const settings = await deps.getDeliverySettings(source.id);
    await deps.updateDeliverySettings(newBranchId, {
      enabled: settings.enabled,
      deliveryFeeAmount: settings.deliveryFeeAmount,
      // A distance around the new branch's own pin copies sensibly; a
      // drawn polygon is the old branch's geography and never copies —
      // the checklist then asks for the new branch's delivery area.
      deliveryRadiusKm:
        settings.deliveryAreaType === "polygon" ? null : settings.deliveryRadiusKm,
      deliveryAreaType: settings.deliveryAreaType === "polygon" ? "radius" : settings.deliveryAreaType,
      deliveryPolygon: null,
    });
  });

  return { copied, failed, skipped };
}
