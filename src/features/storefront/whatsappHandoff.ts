import { ApiProblem } from "@/lib/api/problem";
import {
  closeWhatsAppWindow,
  hasUsableWhatsAppNumber,
  navigateWhatsAppWindow,
} from "@/lib/whatsapp";

/* Window mechanics live in ONE helper (src/lib/whatsapp.ts), shared with
 * staff WhatsApp actions; re-exported here so checkout/status/table keep
 * one import site. Behaviour is unchanged: pre-open in the tap gesture,
 * navigate only after the order is saved, close on failure — the
 * customer presses Send in WhatsApp; a link is never "sent". */
export { closeWhatsAppWindow, navigateWhatsAppWindow, preOpenWhatsAppWindow } from "@/lib/whatsapp";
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
  /** Q-02 (D-171): server-composed handoff eligibility
   *  (ordering.whatsapp entitlement + branch toggle). false = no
   *  handoff even with a number; undefined/null = older backend,
   *  unknown — the number rule decides and the server has the
   *  final word on tap. Contact buttons are NOT gated by this. */
  handoffEnabled?: boolean | null,
): boolean {
  if (handoffEnabled === false) return false;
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

/**
 * Fetch the credential-verified link for an ALREADY PLACED order and
 * open it in the pre-opened window. Never places or resubmits an
 * order. A 404 here means the shop has no usable WhatsApp number on
 * the server (the phone + access token are the ones the order was
 * placed/verified with — S-01 — so the oracle-free not-found cannot
 * be a wrong-credential answer in this flow).
 */
export async function openWhatsAppForPlacedOrder(args: {
  slug: string;
  orderNumber: string;
  phone: string;
  accessToken: string | null;
  preOpened: Window | null;
}): Promise<WhatsAppHandoffState> {
  let url: string;
  try {
    const res = await getOrderWhatsAppLink(
      args.slug,
      args.orderNumber,
      args.phone,
      args.accessToken,
    );
    url = res.url;
  } catch (err) {
    closeWhatsAppWindow(args.preOpened);
    if (err instanceof ApiProblem && err.code === "orders.not_found") return "no-number";
    return "failed";
  }
  return navigateWhatsAppWindow(args.preOpened, url) ? "opened" : "blocked";
}
