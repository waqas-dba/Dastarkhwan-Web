import { useQuery } from "@tanstack/react-query";
import { apiRequest } from "@/lib/api/client";
import { qk } from "@/lib/api/queryKeys";

/**
 * Branch printer policy (printer MVP, audit §5.3): what this branch
 * allows printing, whether the logo shows, and the receipt footer.
 * Backend-owned (CoreKit.Store columns on the branch); paper width is
 * per-device (printerPrefs.ts). Read is store.view|orders.view|
 * kitchen.view so cashier/kitchen can honour the on/off flags; write
 * is store.manage|branches.manage on the own branch. The server
 * re-checks every call — UI hiding is never the enforcement.
 */

export interface BranchPrintSettings {
  branchId: string;
  receiptPrintingEnabled: boolean;
  kitchenPrintingEnabled: boolean;
  showLogoOnReceipt: boolean;
  receiptFooterText: string | null;
}

export type BranchPrintSettingsBody = Omit<BranchPrintSettings, "branchId">;

/** Genuine defaults (backend column defaults): printing on, logo on,
 *  footer "Thank you!" (null). Used only when the policy read fails
 *  at a consuming surface, with a plain notice — never faked as a
 *  loaded record in the settings form. */
export const DEFAULT_PRINT_SETTINGS: BranchPrintSettingsBody = {
  receiptPrintingEnabled: true,
  kitchenPrintingEnabled: true,
  showLogoOnReceipt: true,
  receiptFooterText: null,
};

export const RECEIPT_FOOTER_MAX_LENGTH = 120;
export const DEFAULT_RECEIPT_FOOTER = "Thank you!";

function normalizePrintSettings(
  branchId: string,
  raw: Partial<BranchPrintSettings> | null | undefined,
): BranchPrintSettings {
  return {
    branchId: raw?.branchId ?? branchId,
    receiptPrintingEnabled: raw?.receiptPrintingEnabled !== false,
    kitchenPrintingEnabled: raw?.kitchenPrintingEnabled !== false,
    showLogoOnReceipt: raw?.showLogoOnReceipt !== false,
    receiptFooterText:
      typeof raw?.receiptFooterText === "string" && raw.receiptFooterText.trim()
        ? raw.receiptFooterText
        : null,
  };
}

export const printingApi = {
  getPrintSettings: (branchId: string) =>
    apiRequest<Partial<BranchPrintSettings>>(
      `/store/branches/${branchId}/print-settings`,
    ).then((raw) => normalizePrintSettings(branchId, raw)),
  updatePrintSettings: (branchId: string, body: BranchPrintSettingsBody) =>
    apiRequest<Partial<BranchPrintSettings>>(
      `/store/branches/${branchId}/print-settings`,
      { method: "PUT", body },
    ).then((raw) => normalizePrintSettings(branchId, raw)),
};

/** Footer validation mirroring the backend (≤120 chars; empty =
 *  default footer). Returns a plain-language problem or null. */
export function receiptFooterProblem(footer: string): string | null {
  if (footer.trim().length > RECEIPT_FOOTER_MAX_LENGTH)
    return `Receipt footer is too long (${RECEIPT_FOOTER_MAX_LENGTH} letters at most).`;
  return null;
}

export interface BranchPrintPolicy {
  settings: BranchPrintSettings;
  /** True until the policy read settles; print actions stay hidden
   *  so a disabled document never flashes on screen. */
  isLoading: boolean;
  /** The read failed (e.g. migration not applied yet): defaults are
   *  in force and the surface must say so plainly (audit §9.7). */
  degraded: boolean;
  error: unknown;
  refetch: () => void;
}

/** Branch print policy for a consuming surface (order detail,
 *  kitchen board, receipt page). Keyed by the ORDER's branch, never
 *  the selected working branch. */
export function useBranchPrintPolicy(
  branchId: string,
  enabled = true,
): BranchPrintPolicy {
  const query = useQuery({
    queryKey: qk.printSettings(branchId),
    queryFn: () => printingApi.getPrintSettings(branchId),
    enabled: enabled && !!branchId,
    retry: false,
  });
  return {
    settings: query.data ?? { branchId, ...DEFAULT_PRINT_SETTINGS },
    isLoading: enabled && !!branchId && query.isLoading,
    degraded: query.isError,
    error: query.error,
    refetch: () => void query.refetch(),
  };
}

/** Plain notice for the degraded state (defaults in force). */
export const PRINT_POLICY_DEGRADED_NOTE =
  "Printer settings for this branch could not be loaded, so printing is shown as on. If printing was turned off for this branch, it may still show here until settings load again.";
