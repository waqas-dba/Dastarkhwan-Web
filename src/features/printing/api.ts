import { useQuery } from "@tanstack/react-query";
import { apiRequest } from "@/lib/api/client";
import { qk } from "@/lib/api/queryKeys";

/**
 * Branch printer policy + print documents (D-173): what this branch
 * allows printing, whether the logo shows, and the receipt footer,
 * plus the customer-receipt / kitchen-ticket documents paper is
 * rendered from. Backend-owned by CoreKit.Printing
 * (/printing/...); paper width is per-device (printerPrefs.ts).
 * Settings read is store.view|orders.view|kitchen.view so
 * cashier/kitchen can honour the on/off flags; write is
 * store.manage|branches.manage on the own branch. The receipt
 * document is orders.view; the kitchen document is
 * kitchen.view|orders.view, so kitchen-only staff can print. The
 * server re-checks every call — UI hiding is never the enforcement.
 * Policy gates the print ACTION (button visibility), never the
 * document read.
 */

export interface BranchPrintSettings {
  branchId: string;
  receiptPrintingEnabled: boolean;
  kitchenPrintingEnabled: boolean;
  showLogoOnReceipt: boolean;
  receiptFooterText: string | null;
}

export type BranchPrintSettingsBody = Omit<BranchPrintSettings, "branchId">;

/** Genuine defaults (backend no-row defaults): printing on, logo on,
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
      `/printing/branches/${branchId}/settings`,
    ).then((raw) => normalizePrintSettings(branchId, raw)),
  updatePrintSettings: (branchId: string, body: BranchPrintSettingsBody) =>
    apiRequest<Partial<BranchPrintSettings>>(
      `/printing/branches/${branchId}/settings`,
      { method: "PUT", body },
    ).then((raw) => normalizePrintSettings(branchId, raw)),
  getReceiptDocument: (orderId: string) =>
    apiRequest<ReceiptPrintDocument>(
      `/printing/orders/${orderId}/receipt-document`,
    ),
  getKitchenDocument: (orderId: string) =>
    apiRequest<KitchenPrintDocument>(
      `/printing/orders/${orderId}/kitchen-document`,
    ),
};

/** One modifier on a printed customer line (name + price delta). */
export interface ReceiptPrintModifier {
  name: string;
  priceDelta: number;
}

/** One deal component on a printed line. */
export interface PrintDealComponent {
  name: string;
  quantity: number;
}

/** One customer-receipt line: money, never prep notes. */
export interface ReceiptPrintItem {
  productName: string;
  variantName: string | null;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
  notes: string | null;
  modifiers: ReceiptPrintModifier[];
  isDeal: boolean;
  dealComponents: PrintDealComponent[];
  originalUnitPrice?: number | null;
  savingsAmount?: number | null;
}

/**
 * The customer receipt print document (GET
 * /printing/orders/{id}/receipt-document): order-time snapshot
 * identity + money plus the branch policy paper honours. No prep
 * notes, no discount reason — structurally absent.
 */
export interface ReceiptPrintDocument {
  orderId: string;
  branchId: string;
  orderNumber: string;
  storeName: string | null;
  branchName: string;
  storeLogoUrl: string | null;
  storePhone: string | null;
  branchPhone: string | null;
  branchAddress: string | null;
  branchTimezone: string | null;
  orderType: string;
  orderStatus: string;
  paymentStatus: string;
  paymentIntent: string | null;
  tableName: string | null;
  sectionName: string | null;
  customerName: string;
  customerPhone: string;
  deliveryAddress: string | null;
  deliveryInstructions: string | null;
  notes: string | null;
  items: ReceiptPrintItem[];
  subtotal: number;
  discountAmount: number;
  taxRatePercent: number;
  taxAmount: number;
  serviceChargeRatePercent: number;
  serviceChargeAmount: number;
  deliveryCharge: number;
  total: number;
  currency: string;
  amountPaid: number;
  amountRefunded: number;
  outstandingAmount: number;
  createdAtUtc: string;
  settings: BranchPrintSettings;
}

/** One kitchen-ticket line: prep notes, never money. */
export interface KitchenPrintItem {
  productName: string;
  variantName: string | null;
  quantity: number;
  notes: string | null;
  prepNotes: string | null;
  modifiers: { name: string }[];
  isDeal: boolean;
  dealComponents: PrintDealComponent[];
}

/**
 * The kitchen ticket print document (GET
 * /printing/orders/{id}/kitchen-document): what to cook, for which
 * order and table. Phone, address and every money figure are
 * structurally absent; customer name stays for pickup calls.
 */
export interface KitchenPrintDocument {
  orderId: string;
  branchId: string;
  orderNumber: string;
  branchName: string;
  branchTimezone: string | null;
  orderType: string;
  tableName: string | null;
  sectionName: string | null;
  customerName: string;
  notes: string | null;
  items: KitchenPrintItem[];
  createdAtUtc: string;
  kitchenPrintingEnabled: boolean;
}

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
