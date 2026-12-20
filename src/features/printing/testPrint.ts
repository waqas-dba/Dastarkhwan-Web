import { resolveMediaUrl } from "@/lib/mediaUrl";
import { DEFAULT_RECEIPT_FOOTER } from "./api";
import { kitchenTicketHtml, type KitchenTicketData } from "./kitchenTicketHtml";
import { printHtmlDocument } from "./printDocument";
import type { PaperWidthMm } from "./printerPrefs";
import { receiptHtml, type ReceiptPrintData } from "./receiptHtml";
import { trimmedOrNull, type KitchenItem, type ReceiptItem } from "./ticket";

/**
 * Test prints (audit §6/§10.10): sample documents with a TEST banner
 * no real order can carry, so staff can verify paper width, printer
 * choice and cut behaviour before service. Identity comes from the
 * branch being set up when known; device Settings has no branch
 * context and says "Your shop" plainly instead of inventing one.
 * A test print is not proof the printer works — paper coming out is.
 */

export interface TestPrintIdentity {
  storeName?: string | null;
  branchName?: string | null;
  branchPhone?: string | null;
  branchAddress?: string | null;
  logoUrl?: string | null;
  showLogo?: boolean;
  footerText?: string | null;
}

const TEST_RECEIPT_ITEM: ReceiptItem = {
  quantity: 2,
  name: "Test item",
  variantName: "Large",
  unitPrice: 100,
  lineTotal: 200,
  modifiers: [{ name: "Extra cheese", priceDelta: 50 }],
  dealComponents: [],
  notes: "Test note",
};

const TEST_KITCHEN_ITEM: KitchenItem = {
  quantity: 2,
  name: "Test item",
  variantName: "Large",
  modifiers: [{ name: "Extra cheese" }],
  dealComponents: [],
  notes: "Test note",
  prepNotes: "Test prep note",
};

export function testReceiptData(
  identity: TestPrintIdentity = {},
  now: Date = new Date(),
): ReceiptPrintData {
  return {
    storeName: trimmedOrNull(identity.storeName) ?? "Your shop",
    logoUrl:
      identity.showLogo === false
        ? null
        : resolveMediaUrl(trimmedOrNull(identity.logoUrl)),
    branchName: trimmedOrNull(identity.branchName),
    branchPhone: trimmedOrNull(identity.branchPhone),
    branchAddress: trimmedOrNull(identity.branchAddress),
    orderNumber: "TEST-001",
    createdAtUtc: now.toISOString(),
    branchTimezone: null,
    orderType: "Takeaway",
    tableName: null,
    sectionName: null,
    customerName: "Test customer",
    customerPhone: null,
    deliveryAddress: null,
    deliveryInstructions: null,
    notes: null,
    items: [TEST_RECEIPT_ITEM],
    subtotal: 200,
    discountAmount: 0,
    taxRatePercent: 0,
    taxAmount: 0,
    serviceChargeRatePercent: 0,
    serviceChargeAmount: 0,
    deliveryCharge: 0,
    total: 200,
    currency: "PKR",
    amountPaid: 200,
    amountRefunded: 0,
    outstandingAmount: 0,
    paymentStatus: "Paid",
    paymentIntent: "CashAtCounter",
    footerText: trimmedOrNull(identity.footerText) ?? DEFAULT_RECEIPT_FOOTER,
    testBanner: true,
  };
}

export function testKitchenData(
  identity: TestPrintIdentity = {},
  now: Date = new Date(),
): KitchenTicketData {
  return {
    orderNumber: "TEST-001",
    branchName: trimmedOrNull(identity.branchName),
    createdAtUtc: now.toISOString(),
    branchTimezone: null,
    orderType: "DineIn",
    tableName: "Table 1",
    sectionName: null,
    customerName: "Test customer",
    notes: "Test order note",
    items: [TEST_KITCHEN_ITEM],
    testBanner: true,
  };
}

export function printTestReceipt(
  paperWidthMm: PaperWidthMm,
  identity: TestPrintIdentity = {},
): Promise<void> {
  return printHtmlDocument(
    receiptHtml(testReceiptData(identity)),
    paperWidthMm,
    "Test receipt",
  );
}

export function printTestKitchenTicket(
  paperWidthMm: PaperWidthMm,
  identity: TestPrintIdentity = {},
): Promise<void> {
  return printHtmlDocument(
    kitchenTicketHtml(testKitchenData(identity)),
    paperWidthMm,
    "Test kitchen ticket",
  );
}
