import type { KitchenOrder, ReceiptDto } from "@/features/orders/api";
import type { KitchenPrintDocument } from "./api";
import { escapeHtml, printHtmlDocument, printNumber } from "./printDocument";
import type { PaperWidthMm } from "./printerPrefs";
import {
  kitchenItemFromDocument,
  kitchenItemFromOrderItem,
  printDateTime,
  printOrderTypeLabel,
  trimmedOrNull,
  type KitchenItem,
} from "./ticket";

/**
 * Kitchen ticket template (audit §6): what to cook, for which order
 * and table — nothing else. The shape has no field for phone,
 * address, delivery instructions or money, so they cannot reach the
 * kitchen copy. Customer name stays (already on the kitchen board;
 * needed to call pickup orders). Item prep notes print here only.
 */

export interface KitchenTicketData {
  orderNumber: string;
  branchName: string | null;
  createdAtUtc: string;
  branchTimezone: string | null;
  orderType: string | number;
  tableName: string | null;
  sectionName: string | null;
  customerName: string | null;
  notes: string | null;
  items: KitchenItem[];
  /** Test prints only: a banner no real order can carry. */
  testBanner: boolean;
}

/** From the staff receipt payload (order detail print). Money and
 *  contact fields on the DTO are deliberately not copied across. */
export function kitchenTicketFromReceipt(receipt: ReceiptDto): KitchenTicketData {
  return {
    orderNumber: receipt.orderNumber,
    branchName: trimmedOrNull(receipt.branchName),
    createdAtUtc: receipt.createdAtUtc,
    branchTimezone: trimmedOrNull(receipt.branchTimezone),
    orderType: receipt.orderType,
    tableName: trimmedOrNull(receipt.tableName),
    sectionName: trimmedOrNull(receipt.sectionName),
    customerName: trimmedOrNull(receipt.customerName),
    notes: trimmedOrNull(receipt.notes),
    items: (receipt.items ?? []).map(kitchenItemFromOrderItem),
    testBanner: false,
  };
}

/** From the Printing kitchen document (D-173) — the kitchen.view
 *  path: no orders.view needed, timezone from the branch identity. */
export function kitchenTicketFromDocument(
  doc: KitchenPrintDocument,
): KitchenTicketData {
  return {
    orderNumber: doc.orderNumber,
    branchName: trimmedOrNull(doc.branchName),
    createdAtUtc: doc.createdAtUtc,
    branchTimezone: trimmedOrNull(doc.branchTimezone),
    orderType: doc.orderType,
    tableName: trimmedOrNull(doc.tableName),
    sectionName: trimmedOrNull(doc.sectionName),
    customerName: trimmedOrNull(doc.customerName),
    notes: trimmedOrNull(doc.notes),
    items: (doc.items ?? []).map(kitchenItemFromDocument),
    testBanner: false,
  };
}

/** From the kitchen queue DTO + the board's active branch name — no
 *  extra fetch, and the queue projection is already need-to-know. */
export function kitchenTicketFromQueue(
  order: KitchenOrder,
  branchName: string | null,
): KitchenTicketData {
  return {
    orderNumber: order.orderNumber,
    branchName: trimmedOrNull(branchName),
    createdAtUtc: order.createdAtUtc,
    branchTimezone: null,
    orderType: order.orderType,
    tableName: trimmedOrNull(order.tableName),
    sectionName: null,
    customerName: trimmedOrNull(order.customerName),
    notes: trimmedOrNull(order.notes),
    items: (order.items ?? []).map(kitchenItemFromOrderItem),
    testBanner: false,
  };
}

function itemHtml(item: KitchenItem): string {
  const name = item.variantName ? `${item.name} (${item.variantName})` : item.name;
  const lines: string[] = [
    `<div dir="auto">${printNumber(item.quantity)} × ${escapeHtml(name)}</div>`,
  ];
  if (item.dealComponents.length > 0) {
    // Cook counts food, not deals: total make-quantity per component.
    const make = item.dealComponents
      .map((c) => `${printNumber(c.quantity * item.quantity)} × ${c.name}`)
      .join(" · ");
    lines.push(`<div class="kitchen-sub" dir="auto">In this deal — make: ${escapeHtml(make)}</div>`);
  }
  for (const modifier of item.modifiers) {
    lines.push(`<div class="kitchen-sub" dir="auto">+ ${escapeHtml(modifier.name)}</div>`);
  }
  if (item.notes) {
    lines.push(`<div class="kitchen-sub" dir="auto">Note: ${escapeHtml(item.notes)}</div>`);
  }
  if (item.prepNotes) {
    lines.push(
      `<div class="kitchen-sub prep" dir="auto">Prep: ${escapeHtml(item.prepNotes)}</div>`,
    );
  }
  return `<div class="kitchen-item">${lines.join("")}</div>`;
}

/** Kitchen ticket body HTML (wrapper adds @page/CSS). */
export function kitchenTicketHtml(data: KitchenTicketData): string {
  const parts: string[] = [];
  if (data.testBanner) {
    parts.push('<div class="test-banner">TEST PRINT — not a real order</div>');
  }
  parts.push('<div class="center type-line">KITCHEN</div>');
  parts.push(`<div class="kitchen-order">${escapeHtml(data.orderNumber)}</div>`);
  if (data.branchName) {
    parts.push(`<div class="center" dir="auto">${escapeHtml(data.branchName)}</div>`);
  }
  parts.push(
    `<div class="center">${escapeHtml(printDateTime(data.createdAtUtc, data.branchTimezone))}</div>`,
  );
  if (data.tableName) {
    parts.push(
      `<div class="kitchen-table" dir="auto">Dine-in · ${escapeHtml(data.tableName)}</div>`,
    );
    if (data.sectionName && data.sectionName !== data.tableName) {
      parts.push(`<div class="center" dir="auto">${escapeHtml(data.sectionName)}</div>`);
    }
  } else {
    parts.push(
      `<div class="kitchen-type">${escapeHtml(printOrderTypeLabel(data.orderType))}</div>`,
    );
  }
  if (data.customerName) {
    parts.push(`<div class="center" dir="auto">${escapeHtml(data.customerName)}</div>`);
  }
  parts.push('<div class="rule-solid"></div>');
  if (data.items.length === 0) {
    parts.push('<div class="center">No items on this order.</div>');
  } else {
    parts.push(data.items.map(itemHtml).join(""));
  }
  if (data.notes) {
    parts.push('<div class="rule"></div>');
    parts.push(
      `<div class="kitchen-item" dir="auto">Order note: ${escapeHtml(data.notes)}</div>`,
    );
  }
  return parts.join("\n");
}

/** Open the print window for a kitchen ticket from the receipt
 *  payload (order detail). No API mutation. */
export function printKitchenTicketFromReceipt(
  receipt: ReceiptDto,
  paperWidthMm: PaperWidthMm,
): Promise<void> {
  return printHtmlDocument(
    kitchenTicketHtml(kitchenTicketFromReceipt(receipt)),
    paperWidthMm,
    `Kitchen ticket ${receipt.orderNumber}`,
  );
}

/** Open the print window for a kitchen ticket from the board card.
 *  No API mutation — the order status never changes on print. */
/** Open the print window for a kitchen ticket from the Printing
 *  document. No API mutation — the order status never changes. */
export function printKitchenTicketDocument(
  doc: KitchenPrintDocument,
  paperWidthMm: PaperWidthMm,
): Promise<void> {
  return printHtmlDocument(
    kitchenTicketHtml(kitchenTicketFromDocument(doc)),
    paperWidthMm,
    `Kitchen ticket ${doc.orderNumber}`,
  );
}

export function printKitchenTicketFromQueue(
  order: KitchenOrder,
  branchName: string | null,
  paperWidthMm: PaperWidthMm,
): Promise<void> {
  return printHtmlDocument(
    kitchenTicketHtml(kitchenTicketFromQueue(order, branchName)),
    paperWidthMm,
    `Kitchen ticket ${order.orderNumber}`,
  );
}
