import { apiRequest } from "@/lib/api/client";
import { isServerDown } from "@/lib/api/circuit";

/** WS-11 P0: first-paint public queries (profile/branches/menu) get
 *  an 8s bound instead of the ordinary 30s — see firstPaintRetry. */
export const FIRST_PAINT_TIMEOUT_MS = 8_000;
import { ApiProblem } from "@/lib/api/problem";

/** WS-11 P0 first-paint retry bound: at most ONE retry for the public
 *  profile/branches/menu queries, and none while the server-down
 *  circuit is open or the server already refused (4xx). With
 *  FIRST_PAINT_TIMEOUT_MS this caps a hanging first paint near 17s
 *  instead of the measured ~97s (30s × 3 attempts + backoff). */
export function firstPaintRetry(failureCount: number, error: unknown): boolean {
  return (
    failureCount < 1 &&
    !isServerDown() &&
    !(error instanceof ApiProblem && [400, 401, 403, 404, 409, 422].includes(error.status))
  );
}
import { whatsAppContactLink } from "@/lib/whatsapp";
import type {
  PublicMenu,
  PublicOrderPlaced,
  PublicOrderRequest,
  PublicOrderStatus,
  PublicReceipt,
  StoreProfile,
  TableBill,
  TableContext,
  TablePolicy,
} from "./types";

const enc = encodeURIComponent;

export function getProfile(slug: string, signal?: AbortSignal): Promise<StoreProfile> {
  return apiRequest<StoreProfile>(`/s/${enc(slug)}`, {
    auth: "none",
    signal,
    timeoutMs: FIRST_PAINT_TIMEOUT_MS,
  });
}

/** Menu for the whole store, or for one branch when branchCode is given.
 *  `channel` is a CATALOG_CHANNEL enum NAME (query string), e.g. "Delivery". */
export function getMenu(
  slug: string,
  branchCode?: string | null,
  channel?: string | null,
  signal?: AbortSignal,
): Promise<PublicMenu> {
  const base = branchCode
    ? `/s/${enc(slug)}/branches/${enc(branchCode)}/menu`
    : `/s/${enc(slug)}/menu`;
  const path = channel ? `${base}?channel=${enc(channel)}` : base;
  return apiRequest<PublicMenu>(path, {
    auth: "none",
    signal,
    timeoutMs: FIRST_PAINT_TIMEOUT_MS,
  });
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

/* S-01 (L4-01): status / receipt / WhatsApp-link / cancel require the
 * per-order access token issued at placement, sent with the phone in
 * the POST body — never in a URL (URLs are logged; the token is a
 * credential and the phone is PII). Order number + phone alone now
 * answer the same generic orders.not_found as a wrong token. */
export function getOrderStatus(
  slug: string,
  orderNumber: string,
  phone: string,
  accessToken: string | null,
): Promise<PublicOrderStatus> {
  return apiRequest<PublicOrderStatus>(`/s/${enc(slug)}/orders/${enc(orderNumber)}/status`, {
    auth: "none",
    body: { phone, accessToken },
  });
}

export function getReceipt(
  slug: string,
  orderNumber: string,
  phone: string,
  accessToken: string | null,
): Promise<PublicReceipt> {
  return apiRequest<PublicReceipt>(`/s/${enc(slug)}/orders/${enc(orderNumber)}/receipt`, {
    auth: "none",
    body: { phone, accessToken },
  });
}

/** POST /s/{slug}/orders/{orderNumber}/whatsapp-link — the server composes
 *  a wa.me link with the order written out, so the customer just presses
 *  send in WhatsApp themselves. Nothing is sent automatically. */
export function getOrderWhatsAppLink(
  slug: string,
  orderNumber: string,
  phone: string,
  accessToken: string | null,
): Promise<{ url: string }> {
  return apiRequest<{ url: string }>(`/s/${enc(slug)}/orders/${enc(orderNumber)}/whatsapp-link`, {
    auth: "none",
    body: { phone, accessToken },
  });
}

export function cancelOrder(
  slug: string,
  orderNumber: string,
  phone: string,
  accessToken: string | null,
  reason?: string,
): Promise<PublicOrderStatus> {
  // Q-17 (L12-10): BE returns the status DTO; typed as such.
  return apiRequest<PublicOrderStatus>(`/s/${enc(slug)}/orders/${enc(orderNumber)}/cancel`, {
    auth: "none",
    body: { phone, accessToken, reason: reason || undefined },
  });
}

export function validateTable(token: string, freshScan = true): Promise<TableContext> {
  // S-03: freshScan=true only for the first validate after arriving
  // via the printed QR link (may auto-open the sitting in scan
  // mode); polls/rechecks send false — join-only, so a page left
  // open after staff close the table never reopens it.
  return apiRequest<TableContext>(`/qr/table/validate`, {
    auth: "none",
    body: { token, freshScan },
  });
}

/** POST /qr/table/menu { token } — the dine-in menu for this table's
 *  branch, addressed by the QR token alone (same payload shape as the
 *  public menu fetch). The table page reads the menu from here, not
 *  from the slug/branch public route. */
export function getTableMenu(token: string): Promise<PublicMenu> {
  return apiRequest<PublicMenu>(`/qr/table/menu`, { auth: "none", body: { token } });
}

/** POST /qr/table/policy { token, kind } — the shop's published
 *  Ordering Terms / Privacy Policy, addressed by the QR token alone
 *  (the store may not be public, so the slug policy route cannot
 *  serve the table guest). Unpublished answers a plain 404. */
export function getTablePolicy(
  token: string,
  kind: TablePolicy["kind"],
): Promise<TablePolicy> {
  return apiRequest<TablePolicy>(`/qr/table/policy`, {
    auth: "none",
    body: { token, kind },
  });
}

/** One location fix the guest chose to share at send time. The
 *  backend judges it against the branch verification area and the
 *  accuracy limit — the frontend never decides inside/outside. */
export interface TableOrderLocation {
  latitude: number;
  longitude: number;
  accuracyMeters: number;
}

/** What happened when the guest was asked for location. `granted`
 *  travels with `location`; the others explain its absence. */
export type TableLocationStatus = "granted" | "denied" | "unavailable" | "unsupported";

export interface TableGuestDetails {
  /** E-02: both optional — the table is the identity. Send only
   *  what the guest chose to give (either may be given alone). */
  customerName?: string;
  customerPhone?: string;
  /** One key per attempt content; edited retries mint a new key (S-6). */
  idempotencyKey: string;
  notes?: string | null;
  /** The total the guest saw (food + tax + service charge). Required:
   *  the backend validator rejects a missing expectedTotal, and a
   *  mismatch answers orders.price_changed and creates nothing, so the
   *  guest reconfirms the corrected total. */
  expectedTotal: number;
  /** Dine-in verification (only when the branch policy asks): the
   *  fix the guest shared, and/or what happened when asked. Both
   *  omitted entirely under QR-only, so that payload is unchanged. */
  location?: TableOrderLocation;
  locationStatus?: TableLocationStatus;
  /** Ordering Terms consent, always explicit (checkout parity):
   *  true + the content hash the guest read and agreed to when the
   *  shop has published terms; false + null when it has not. A
   *  stale hash answers orders.terms_changed (409), a missing
   *  agreement orders.terms_acceptance_required (400). */
  acceptOrderingTerms: boolean;
  acceptedTermsContentSha256: string | null;
}

/** POST /qr/table/orders — sends an order for this table. In
 *  scan-and-order mode (default) the scan opened the session; in
 *  waiter mode staff opened it. Guest name/mobile are optional
 *  (E-02) and omitted from the body when not given. */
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
      ...(guest.customerName?.trim() ? { customerName: guest.customerName.trim() } : {}),
      ...(guest.customerPhone?.trim() ? { customerPhone: guest.customerPhone.trim() } : {}),
      idempotencyKey: guest.idempotencyKey,
      expectedTotal: guest.expectedTotal,
      ...(guest.notes?.trim() ? { notes: guest.notes.trim() } : {}),
      ...(guest.location ? { location: guest.location } : {}),
      ...(guest.locationStatus ? { locationStatus: guest.locationStatus } : {}),
      // Consent is never omitted: false/null is the honest
      // unpublished state, true + hash the agreed snapshot.
      acceptOrderingTerms: guest.acceptOrderingTerms,
      acceptedTermsContentSha256: guest.acceptedTermsContentSha256,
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
