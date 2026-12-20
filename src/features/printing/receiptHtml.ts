import { PAYMENT_INTENT } from "@/lib/enums";
import { resolveMediaUrl } from "@/lib/mediaUrl";
import { enumName } from "@/lib/utils";
import { paymentStatusLabel } from "@/features/orders/model";
import type { ReceiptDto } from "@/features/orders/api";
import { DEFAULT_RECEIPT_FOOTER, type BranchPrintSettingsBody } from "./api";
import { escapeHtml, printHtmlDocument, printNumber } from "./printDocument";
import type { PaperWidthMm } from "./printerPrefs";
import {
  isDeliveryOrder,
  printDateTime,
  printMoney,
  printOrderTypeLabel,
  receiptItemFromOrderItem,
  trimmedOrNull,
  type ReceiptItem,
} from "./ticket";

/**
 * Customer receipt template (audit §6): snapshot identity and money
 * only. Omission rules are structural — this shape has no field for
 * the discount reason, item prep notes, internal ids or tokens, so
 * they cannot reach paper even if the DTO carries them. Discount is
 * the amount only. Reprint is the same render from the same snapshot:
 * no DUPLICATE stamp is claimed (no print-event record exists).
 */

export interface ReceiptPrintData {
  storeName: string;
  logoUrl: string | null;
  branchName: string | null;
  branchPhone: string | null;
  branchAddress: string | null;
  orderNumber: string;
  createdAtUtc: string;
  branchTimezone: string | null;
  orderType: string | number;
  tableName: string | null;
  sectionName: string | null;
  customerName: string | null;
  customerPhone: string | null;
  deliveryAddress: string | null;
  deliveryInstructions: string | null;
  notes: string | null;
  items: ReceiptItem[];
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
  paymentStatus: string | number;
  paymentIntent: string | number | null;
  footerText: string;
  /** Test prints only: a banner no real order can carry. */
  testBanner: boolean;
}

const INTENT_LABEL: Record<string, string> = {
  CashAtCounter: "Cash at counter",
  CashOnDelivery: "Cash on delivery",
  ManualTransfer: "Bank transfer",
};

/** Map the staff receipt payload + branch policy to the printed
 *  receipt. Logo/footer come from policy; identity and money from
 *  the order snapshot projection. */
export function receiptPrintData(
  receipt: ReceiptDto,
  settings: BranchPrintSettingsBody,
): ReceiptPrintData {
  return {
    storeName: trimmedOrNull(receipt.storeName) ?? trimmedOrNull(receipt.branchName) ?? "Receipt",
    logoUrl: settings.showLogoOnReceipt
      ? resolveMediaUrl(trimmedOrNull(receipt.storeLogoUrl))
      : null,
    branchName: trimmedOrNull(receipt.branchName),
    branchPhone: trimmedOrNull(receipt.branchPhone) ?? trimmedOrNull(receipt.storePhone),
    branchAddress: trimmedOrNull(receipt.branchAddress),
    orderNumber: receipt.orderNumber,
    createdAtUtc: receipt.createdAtUtc,
    branchTimezone: trimmedOrNull(receipt.branchTimezone),
    orderType: receipt.orderType,
    tableName: trimmedOrNull(receipt.tableName),
    sectionName: trimmedOrNull(receipt.sectionName),
    customerName: trimmedOrNull(receipt.customerName),
    customerPhone: trimmedOrNull(receipt.customerPhone),
    deliveryAddress: trimmedOrNull(receipt.deliveryAddress),
    deliveryInstructions: trimmedOrNull(receipt.deliveryInstructions),
    notes: trimmedOrNull(receipt.notes),
    items: (receipt.items ?? []).map(receiptItemFromOrderItem),
    subtotal: receipt.subtotal,
    discountAmount: receipt.discountAmount,
    taxRatePercent: receipt.taxRatePercent,
    taxAmount: receipt.taxAmount,
    serviceChargeRatePercent: receipt.serviceChargeRatePercent,
    serviceChargeAmount: receipt.serviceChargeAmount,
    deliveryCharge: receipt.deliveryCharge,
    total: receipt.total,
    currency: receipt.currency || "PKR",
    amountPaid: receipt.amountPaid,
    amountRefunded: receipt.amountRefunded,
    outstandingAmount: receipt.outstandingAmount,
    paymentStatus: receipt.paymentStatus,
    paymentIntent: receipt.paymentIntent ?? null,
    footerText: trimmedOrNull(settings.receiptFooterText) ?? DEFAULT_RECEIPT_FOOTER,
    testBanner: false,
  };
}

function itemHtml(item: ReceiptItem, currency: string): string {
  const name = item.variantName ? `${item.name} (${item.variantName})` : item.name;
  const lines: string[] = [
    `<div class="item-head"><span dir="auto">${printNumber(item.quantity)} × ${escapeHtml(name)}</span>` +
      `<span class="amount">${escapeHtml(printMoney(item.lineTotal, currency))}</span></div>`,
    `<div class="sub small muted">${escapeHtml(printMoney(item.unitPrice, currency))} each</div>`,
  ];
  if (item.dealComponents.length > 0) {
    const contents = item.dealComponents
      .map((c) => `${c.name} ×${printNumber(c.quantity)}`)
      .join(" · ");
    lines.push(
      `<div class="sub" dir="auto">In this deal${item.quantity > 1 ? " (each)" : ""}: ${escapeHtml(contents)}</div>`,
    );
  }
  for (const modifier of item.modifiers) {
    const delta =
      modifier.priceDelta !== 0
        ? ` ${modifier.priceDelta > 0 ? "+" : "−"}${printMoney(Math.abs(modifier.priceDelta), currency)}`
        : "";
    lines.push(`<div class="sub" dir="auto">+ ${escapeHtml(modifier.name + delta)}</div>`);
  }
  if (item.notes) {
    lines.push(`<div class="sub" dir="auto">Note: ${escapeHtml(item.notes)}</div>`);
  }
  return `<div class="item">${lines.join("")}</div>`;
}

function moneyRow(label: string, amount: string, className = ""): string {
  return (
    `<div class="row ${className}"><span>${escapeHtml(label)}</span>` +
    `<span class="amount">${escapeHtml(amount)}</span></div>`
  );
}

/** Receipt body HTML (the print document wrapper adds @page/CSS). */
export function receiptHtml(data: ReceiptPrintData): string {
  const currency = data.currency;
  const delivery = isDeliveryOrder(data.orderType);
  const typeLabel = printOrderTypeLabel(data.orderType);
  const intentName =
    data.paymentIntent != null ? enumName(data.paymentIntent, PAYMENT_INTENT) : null;
  const intentLabel = intentName ? (INTENT_LABEL[intentName] ?? intentName) : null;

  const parts: string[] = [];
  if (data.testBanner) {
    parts.push('<div class="test-banner">TEST PRINT — not a real order</div>');
  }
  if (data.logoUrl) {
    parts.push(`<img class="logo" src="${escapeHtml(data.logoUrl)}" alt="">`);
  }
  parts.push(`<div class="store-name center" dir="auto">${escapeHtml(data.storeName)}</div>`);
  if (data.branchName && data.branchName !== data.storeName) {
    parts.push(`<div class="center" dir="auto">${escapeHtml(data.branchName)}</div>`);
  }
  if (data.branchAddress) {
    parts.push(`<div class="center small" dir="auto">${escapeHtml(data.branchAddress)}</div>`);
  }
  if (data.branchPhone) {
    parts.push(`<div class="center small">${escapeHtml(data.branchPhone)}</div>`);
  }
  parts.push('<div class="rule"></div>');
  parts.push(
    `<div class="center">Order <span class="order-number">${escapeHtml(data.orderNumber)}</span></div>`,
  );
  parts.push(
    `<div class="center small">${escapeHtml(printDateTime(data.createdAtUtc, data.branchTimezone))}</div>`,
  );
  if (data.tableName) {
    parts.push(
      `<div class="table-line center" dir="auto">Dine-in · ${escapeHtml(data.tableName)}</div>`,
    );
    if (data.sectionName && data.sectionName !== data.tableName) {
      parts.push(`<div class="center" dir="auto">${escapeHtml(data.sectionName)}</div>`);
    }
  } else {
    parts.push(`<div class="type-line center">${escapeHtml(typeLabel)}</div>`);
  }
  if (data.customerName || data.customerPhone) {
    const customer = [data.customerName, data.customerPhone].filter(Boolean).join(" · ");
    parts.push(`<div class="center" dir="auto">${escapeHtml(customer)}</div>`);
  }
  if (delivery && data.deliveryAddress) {
    parts.push(`<div dir="auto">Deliver to: ${escapeHtml(data.deliveryAddress)}</div>`);
  }
  if (delivery && data.deliveryInstructions) {
    parts.push(
      `<div dir="auto">Delivery instructions: ${escapeHtml(data.deliveryInstructions)}</div>`,
    );
  }
  if (data.notes) {
    parts.push(`<div dir="auto">Note: ${escapeHtml(data.notes)}</div>`);
  }

  parts.push('<div class="rule"></div>');
  if (data.items.length === 0) {
    parts.push('<div class="center">No items on this bill.</div>');
  } else {
    parts.push(data.items.map((item) => itemHtml(item, currency)).join(""));
  }
  parts.push('<div class="rule"></div>');

  parts.push(moneyRow("Items total", printMoney(data.subtotal, currency)));
  if (data.discountAmount > 0) {
    // Amount only — the discount reason never reaches the customer copy.
    parts.push(moneyRow("Discount", `−${printMoney(data.discountAmount, currency)}`));
  }
  if (data.taxAmount > 0) {
    parts.push(
      moneyRow(
        `Tax (${printNumber(data.taxRatePercent)}%)`,
        printMoney(data.taxAmount, currency),
      ),
    );
  }
  if (data.serviceChargeAmount > 0) {
    parts.push(
      moneyRow(
        `Service charge (${printNumber(data.serviceChargeRatePercent)}%)`,
        printMoney(data.serviceChargeAmount, currency),
      ),
    );
  }
  if (data.deliveryCharge > 0) {
    parts.push(moneyRow("Delivery", printMoney(data.deliveryCharge, currency)));
  }
  parts.push('<div class="rule-solid"></div>');
  parts.push(moneyRow("TOTAL", printMoney(data.total, currency), "total-row"));
  parts.push(moneyRow("Paid", printMoney(data.amountPaid, currency)));
  if (data.amountRefunded > 0) {
    parts.push(moneyRow("Refunded", `−${printMoney(data.amountRefunded, currency)}`));
  }
  parts.push(
    moneyRow("Still to pay", printMoney(data.outstandingAmount, currency), "type-line"),
  );
  parts.push(
    `<div>Payment: ${escapeHtml(paymentStatusLabel(data.paymentStatus))}` +
      (intentLabel && data.outstandingAmount > 0
        ? ` · To pay: ${escapeHtml(intentLabel)}`
        : intentLabel
          ? ` · ${escapeHtml(intentLabel)}`
          : "") +
      "</div>",
  );
  parts.push(`<div class="footer" dir="auto">${escapeHtml(data.footerText)}</div>`);
  return parts.join("\n");
}

/** Open the print window for a customer receipt. No API mutation —
 *  printing never changes the order. */
export function printReceipt(
  receipt: ReceiptDto,
  settings: BranchPrintSettingsBody,
  paperWidthMm: PaperWidthMm,
): Promise<void> {
  return printHtmlDocument(
    receiptHtml(receiptPrintData(receipt, settings)),
    paperWidthMm,
    `Receipt ${receipt.orderNumber}`,
  );
}
