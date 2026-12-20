import { ORDER_TYPE } from "@/lib/enums";
import { formatDateTime, money } from "@/lib/format";
import { enumName } from "@/lib/utils";
import type { OrderItem } from "@/features/orders/api";
import type { KitchenPrintItem, ReceiptPrintItem } from "./api";

/**
 * Normalised item shapes for the two printed documents (audit §5.2):
 * the receipt renders from the staff receipt payload, the kitchen
 * ticket from the receipt payload (order detail) or the kitchen
 * queue DTO + active branch name (board). The shapes are split on
 * purpose so omission is structural, not render-level (review F-1):
 * `ReceiptItem` has no field for the kitchen-only prep note, and
 * `KitchenItem` has no money field at all — a template edit cannot
 * leak what the shape never carries. Everything here is an
 * order-time snapshot; nothing is invented.
 */

interface PrintItemBase {
  quantity: number;
  name: string;
  variantName: string | null;
  /** Deal contents per deal, as sold; empty on a standard line. */
  dealComponents: { name: string; quantity: number }[];
  notes: string | null;
}

/** Customer receipt line: money, never prep notes. */
export interface ReceiptItem extends PrintItemBase {
  unitPrice: number;
  lineTotal: number;
  modifiers: { name: string; priceDelta: number }[];
}

/** Kitchen ticket line: prep notes, never money. */
export interface KitchenItem extends PrintItemBase {
  modifiers: { name: string }[];
  /** Kitchen-only preparation note. NEVER on the customer receipt. */
  prepNotes: string | null;
}

function printItemBase(item: OrderItem): PrintItemBase {
  return {
    quantity: item.quantity,
    name: item.productName,
    variantName: item.variantName?.trim() ? item.variantName : null,
    dealComponents: (item.dealComponents ?? []).map((c) => ({
      name: c.componentName,
      quantity: c.quantity,
    })),
    notes: item.notes?.trim() ? item.notes : null,
  };
}

export function receiptItemFromOrderItem(item: OrderItem): ReceiptItem {
  return {
    ...printItemBase(item),
    unitPrice: item.unitPrice,
    lineTotal: item.lineTotal,
    modifiers: (item.modifiers ?? []).map((m) => ({
      name: m.modifierName,
      priceDelta: m.priceDelta,
    })),
  };
}

/** From the Printing receipt document line (D-173). The document
 *  shape is already split server-side; this only normalises. */
export function receiptItemFromDocument(item: ReceiptPrintItem): ReceiptItem {
  return {
    quantity: item.quantity,
    name: item.productName,
    variantName: item.variantName?.trim() ? item.variantName : null,
    dealComponents: (item.dealComponents ?? []).map((c) => ({
      name: c.name,
      quantity: c.quantity,
    })),
    notes: item.notes?.trim() ? item.notes : null,
    unitPrice: item.unitPrice,
    lineTotal: item.lineTotal,
    modifiers: (item.modifiers ?? []).map((m) => ({
      name: m.name,
      priceDelta: m.priceDelta,
    })),
  };
}

/** From the Printing kitchen document line (D-173). */
export function kitchenItemFromDocument(item: KitchenPrintItem): KitchenItem {
  return {
    quantity: item.quantity,
    name: item.productName,
    variantName: item.variantName?.trim() ? item.variantName : null,
    dealComponents: (item.dealComponents ?? []).map((c) => ({
      name: c.name,
      quantity: c.quantity,
    })),
    notes: item.notes?.trim() ? item.notes : null,
    modifiers: (item.modifiers ?? []).map((m) => ({ name: m.name })),
    prepNotes: item.prepNotes?.trim() ? item.prepNotes : null,
  };
}

export function kitchenItemFromOrderItem(item: OrderItem): KitchenItem {
  return {
    ...printItemBase(item),
    modifiers: (item.modifiers ?? []).map((m) => ({ name: m.modifierName })),
    prepNotes: item.prepNotes?.trim() ? item.prepNotes : null,
  };
}

/** Printed order-type words: Takeaway and Walk-in are both collected
 *  by the customer, so paper says "Pickup" (owner-approved label);
 *  Delivery and Dine-in keep their names. */
export function printOrderTypeLabel(orderType: unknown): string {
  switch (enumName(orderType, ORDER_TYPE)) {
    case "Takeaway":
    case "WalkIn":
      return "Pickup";
    case "Delivery":
      return "Delivery";
    case "DineIn":
      return "Dine-in";
    default:
      return enumName(orderType, ORDER_TYPE);
  }
}

export function isDeliveryOrder(orderType: unknown): boolean {
  return enumName(orderType, ORDER_TYPE) === "Delivery";
}

export function isDineInOrder(orderType: unknown): boolean {
  return enumName(orderType, ORDER_TYPE) === "DineIn";
}

/** Order time in the branch's timezone when the payload carries one
 *  (receipt), device time otherwise (kitchen queue). */
export function printDateTime(
  createdAtUtc: string,
  branchTimezone?: string | null,
): string {
  return formatDateTime(createdAtUtc, "en-PK", branchTimezone ?? null);
}

/** Money exactly as the server snapshot carries it (display only). */
export function printMoney(amount: number, currency?: string | null): string {
  return money(amount, currency ?? "PKR");
}

export function trimmedOrNull(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}
