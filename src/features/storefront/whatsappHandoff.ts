import { ApiProblem } from "@/lib/api/problem";
import { getOrderWhatsAppLink } from "./api";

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
