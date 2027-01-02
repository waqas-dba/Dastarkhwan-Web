/**
 * S-01 (L4-01): the per-order public access token — the unguessable
 * credential the backend issues once at placement (256-bit, 43
 * base64url chars; only its hash is stored server-side). Order number
 * + mobile number alone no longer open status / receipt / cancel:
 * the number is sequential and a phone number is shared with every
 * shop and courier, so that pair was a guessable credential.
 *
 * The token travels in the confirmation link's FRAGMENT (`#t=…`),
 * never in the path or query: browsers do not send fragments to
 * servers, so the credential stays out of server/proxy logs, and the
 * status page reads it locally and sends it in POST bodies only.
 * Same-tab convenience (checkout → status) also stashes it in
 * sessionStorage beside the phone, exactly like the phone stash
 * before it; it is never put in localStorage or a cookie.
 */

import { shopOrderPath } from "./shopLinks";

const ACCESS_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export function isAccessToken(value: string | null | undefined): value is string {
  return typeof value === "string" && ACCESS_TOKEN_PATTERN.test(value);
}

/** The customer order link: speakable number in the path, secret
 *  token in the fragment. Without a token it is the plain path —
 *  which now lands on the recovery message, never a phone-only
 *  lookup. */
export function orderStatusPath(
  /** Address base from shopLinks: "/{slug}" free, "" own domain. */
  base: string,
  orderNumber: string,
  accessToken?: string | null,
): string {
  const path = shopOrderPath(base, orderNumber);
  return isAccessToken(accessToken) ? `${path}#t=${accessToken}` : path;
}

/** Reads `#t=<token>` from a location hash; anything malformed is
 *  simply no token (the backend would refuse it identically). */
export function accessTokenFromHash(hash: string): string | null {
  if (!hash.startsWith("#")) return null;
  const token = new URLSearchParams(hash.slice(1)).get("t");
  return isAccessToken(token) ? token : null;
}

const phoneKey = (slug: string, orderNumber: string) =>
  `dk.orderPhone.${slug}.${orderNumber}`;
const tokenKey = (slug: string, orderNumber: string) =>
  `dk.orderAccessToken.${slug}.${orderNumber}`;

/** Same-tab stash from placement (checkout already asked for the
 *  phone; the token arrived in the placement response). Storage
 *  failures are silent — the link fragment still carries the token
 *  and the status page will ask for the phone again. */
export function stashOrderAccess(
  slug: string,
  orderNumber: string,
  phone: string,
  accessToken?: string | null,
): void {
  try {
    sessionStorage.setItem(phoneKey(slug, orderNumber), phone);
    if (isAccessToken(accessToken)) {
      sessionStorage.setItem(tokenKey(slug, orderNumber), accessToken);
    }
  } catch {
    /* storage blocked — the fragment link is the durable carrier */
  }
}

export function stashAccessToken(
  slug: string,
  orderNumber: string,
  accessToken: string,
): void {
  try {
    sessionStorage.setItem(tokenKey(slug, orderNumber), accessToken);
  } catch {
    /* storage blocked */
  }
}

export function stashedOrderPhone(slug: string, orderNumber: string): string {
  try {
    return sessionStorage.getItem(phoneKey(slug, orderNumber)) ?? "";
  } catch {
    return "";
  }
}

export function stashedAccessToken(
  slug: string,
  orderNumber: string,
): string | null {
  try {
    const token = sessionStorage.getItem(tokenKey(slug, orderNumber));
    return isAccessToken(token) ? token : null;
  } catch {
    return null;
  }
}
