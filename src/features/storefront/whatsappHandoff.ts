import { ApiProblem } from "@/lib/api/problem";
import { hasUsableWhatsAppNumber } from "@/lib/whatsapp";
import { getOrderWhatsAppLink } from "./api";

/**
 * THE WhatsApp gating rule, shared by checkout, order status and the
 * table page (PS-06) — it mirrors the server exactly
 * (OrdersEndpointExtensions whatsapp-link): the ORDER's branch number
 * wins, and only when the branch has none does the store number apply
 * (`branch?.WhatsAppNumber ?? store.WhatsAppNumber`). A branch number
 * that is present but unusable (e.g. a landline) therefore means NO
 * handoff — the server does not fall through to the store number, so
 * neither does the UI. Another branch's number never counts.
 * Returns the number the server will use, or null when there is truly
 * no usable number (callers then say so honestly instead of offering
 * a button that can only 404).
 */
export function orderWhatsAppNumber(
  branchWhatsAppNumber: string | null | undefined,
  storeWhatsAppNumber: string | null | undefined,
): string | null {
  const chosen = branchWhatsAppNumber?.trim()
    ? branchWhatsAppNumber
    : storeWhatsAppNumber;
  return hasUsableWhatsAppNumber(chosen) ? (chosen ?? null) : null;
}

export function hasOrderWhatsApp(
  branchWhatsAppNumber: string | null | undefined,
  storeWhatsAppNumber: string | null | undefined,
): boolean {
  return orderWhatsAppNumber(branchWhatsAppNumber, storeWhatsAppNumber) !== null;
}

/**
 * One-order WhatsApp handoff mechanics (Phase 1 design §5.3, approved
 * 2026-12-11). The order is ALWAYS persisted first; WhatsApp only ever
 * carries the server-composed message for that placed order, and the
 * customer presses Send there themselves — nothing is sent for them.
 *
 * Popup-blocker-safe order of operations:
 *   1. inside the tap handler, after client validation, pre-open a blank
 *      window synchronously (user-gesture context);
 *   2. place the order once — on failure close the pre-opened window and
 *      never navigate it (no WhatsApp message for an unplaced order);
 *   3. on success fetch the phone-verified link and navigate the
 *      pre-opened window to it.
 * Retry fetches the link only; it never resubmits the order.
 */
export type WhatsAppHandoffState =
  "idle" | "preparing" | "opened" | "blocked" | "failed" | "no-number";

/** Synchronously pre-open the WhatsApp window inside a tap handler.
 *  Returns null when the browser blocked it — the caller keeps the
 *  placed order and offers "Try WhatsApp again" instead. */
export function preOpenWhatsAppWindow(): Window | null {
  try {
    const win = window.open("", "_blank");
    if (win) {
      try {
        win.opener = null;
        win.document.title = "WhatsApp";
      } catch {
        /* placeholder title is cosmetic only */
      }
    }
    return win;
  } catch {
    return null;
  }
}

export function closeWhatsAppWindow(win: Window | null | undefined): void {
  try {
    if (win && !win.closed) win.close();
  } catch {
    /* already gone */
  }
}

/** Navigate a pre-opened window to the composed wa.me URL. False when
 *  there is no live window to navigate (blocked or closed by the
 *  customer while the order was being placed). */
export function navigateWhatsAppWindow(win: Window | null | undefined, url: string): boolean {
  if (!win || win.closed) return false;
  try {
    win.location.href = url;
    return true;
  } catch {
    return false;
  }
}

/**
 * Fetch the phone-verified link for an ALREADY PLACED order and open it
 * in the pre-opened window. Never places or resubmits an order.
 * A 404 here means the shop has no usable WhatsApp number on the server
 * (the phone is the one the order was placed/verified with, so the
 * oracle-free not-found cannot be a wrong-phone answer in this flow).
 */
export async function openWhatsAppForPlacedOrder(args: {
  slug: string;
  orderNumber: string;
  phone: string;
  preOpened: Window | null;
}): Promise<WhatsAppHandoffState> {
  let url: string;
  try {
    const res = await getOrderWhatsAppLink(args.slug, args.orderNumber, args.phone);
    url = res.url;
  } catch (err) {
    closeWhatsAppWindow(args.preOpened);
    if (err instanceof ApiProblem && err.code === "orders.not_found") return "no-number";
    return "failed";
  }
  return navigateWhatsAppWindow(args.preOpened, url) ? "opened" : "blocked";
}
