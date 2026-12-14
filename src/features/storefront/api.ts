import { apiRequest } from "@/lib/api/client";
import { whatsAppContactLink } from "@/lib/whatsapp";
import type {
  PublicBranch,
  PublicMenu,
  PublicOrderPlaced,
  PublicOrderRequest,
  PublicOrderStatus,
  PublicReceipt,
  StoreProfile,
  TableBill,
  TableContext,
} from "./types";

const enc = encodeURIComponent;

export function getProfile(slug: string): Promise<StoreProfile> {
  return apiRequest<StoreProfile>(`/s/${enc(slug)}`, { auth: "none" });
}

/** GET /s/{slug}/branches — the store's live branch list (address, open
 *  state, channels, delivery economics) without any menu or other UI data.
 *  Cities are derived from each branch's address. */
export function getBranches(slug: string): Promise<PublicBranch[]> {
  return apiRequest<PublicBranch[]>(`/s/${enc(slug)}/branches`, { auth: "none" });
}

/** Menu for the whole store, or for one branch when branchCode is given.
 *  `channel` is a CATALOG_CHANNEL enum NAME (query string), e.g. "Delivery". */
export function getMenu(
  slug: string,
  branchCode?: string | null,
  channel?: string | null,
): Promise<PublicMenu> {
  const base = branchCode
    ? `/s/${enc(slug)}/branches/${enc(branchCode)}/menu`
    : `/s/${enc(slug)}/menu`;
  const path = channel ? `${base}?channel=${enc(channel)}` : base;
  return apiRequest<PublicMenu>(path, { auth: "none" });
}

export function placeOrder(
  slug: string,
  branchCode: string | null | undefined,
  body: PublicOrderRequest,
): Promise<PublicOrderPlaced> {
  const path = branchCode
    ? `/s/${enc(slug)}/branches/${enc(branchCode)}/orders`
    : `/s/${enc(slug)}/orders`;
  return apiRequest<PublicOrderPlaced>(path, { auth: "none", body });
}

export function getOrderStatus(
  slug: string,
  orderNumber: string,
  phone: string,
): Promise<PublicOrderStatus> {
  return apiRequest<PublicOrderStatus>(`/s/${enc(slug)}/orders/${enc(orderNumber)}/status`, {
    auth: "none",
    body: { phone },
  });
}

export function getReceipt(
  slug: string,
  orderNumber: string,
  phone: string,
): Promise<PublicReceipt> {
  return apiRequest<PublicReceipt>(`/s/${enc(slug)}/orders/${enc(orderNumber)}/receipt`, {
    auth: "none",
    body: { phone },
  });
}

/** POST /s/{slug}/orders/{orderNumber}/whatsapp-link — the server composes
 *  a wa.me link with the order written out, so the customer just presses
 *  send in WhatsApp themselves. Nothing is sent automatically. */
export function getOrderWhatsAppLink(
  slug: string,
  orderNumber: string,
  phone: string,
): Promise<{ url: string }> {
  return apiRequest<{ url: string }>(`/s/${enc(slug)}/orders/${enc(orderNumber)}/whatsapp-link`, {
    auth: "none",
    body: { phone },
  });
}

export function cancelOrder(
  slug: string,
  orderNumber: string,
  phone: string,
  reason?: string,
): Promise<unknown> {
  return apiRequest<unknown>(`/s/${enc(slug)}/orders/${enc(orderNumber)}/cancel`, {
    auth: "none",
    body: { phone, reason: reason || undefined },
  });
}

export function validateTable(token: string): Promise<TableContext> {
  return apiRequest<TableContext>(`/qr/table/validate`, { auth: "none", body: { token } });
}

export interface TableGuestDetails {
  customerName: string;
  customerPhone: string;
  /** One key per attempt content; edited retries mint a new key (S-6). */
  idempotencyKey: string;
  notes?: string | null;
  /** The total the guest saw (food + tax + service charge). The backend
   *  honours it exactly like public placement: a mismatch answers
   *  orders.price_changed and creates nothing. Omitted only when the
   *  rates could not be read. */
  expectedTotal?: number | null;
}

/** POST /qr/table/orders — adds an order to the table session staff already
 *  opened. The backend contract (PublicDineInOrderRequest) REQUIRES
 *  customerName, customerPhone and idempotencyKey; omitting any of them
 *  fails the order (audit D gap 1). */
export function placeTableOrder(
  token: string,
  lines: PublicOrderRequest["lines"],
  guest: TableGuestDetails,
): Promise<PublicOrderPlaced> {
  return apiRequest<PublicOrderPlaced>(`/qr/table/orders`, {
    auth: "none",
    body: {
      token,
      lines,
      customerName: guest.customerName,
      customerPhone: guest.customerPhone,
      idempotencyKey: guest.idempotencyKey,
      ...(guest.expectedTotal != null ? { expectedTotal: guest.expectedTotal } : {}),
      ...(guest.notes?.trim() ? { notes: guest.notes.trim() } : {}),
    },
  });
}

export function getTableBill(token: string): Promise<TableBill> {
  return apiRequest<TableBill>(`/qr/table/bill`, { auth: "none", body: { token } });
}

/** wa.me contact link from a stored number, normalized to international
 *  form (0300… → 92300…); null when missing/unusable so the action is
 *  hidden instead of broken. Plain chat link for contact only — never
 *  an ordering path, never prefilled with cart text. */
export function whatsAppLink(number: string | null | undefined): string | null {
  return whatsAppContactLink(number);
}
