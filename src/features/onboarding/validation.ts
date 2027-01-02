/**
 * Wizard field validation — validate-first-then-advance: every step's
 * Continue runs these checks and blocks with a field-level message instead
 * of letting the user proceed and fail later on the server.
 *
 * The phone rule mirrors the backend's plausible-contact rule verbatim
 * (CoreKit.Store StoreService.IsPlausibleContactNumber): only digits and
 * the separators + space - ( ) are allowed, 7–15 digits, at most 32
 * characters — so anything the wizard accepts, the server accepts too.
 * That rule is for the plain contact phone (landlines allowed). The
 * WhatsApp field has its own stricter rule below.
 */
import { hasUsableWhatsAppNumber } from "@/lib/whatsapp";

export function isPlausiblePhone(value: string): boolean {
  const clean = value.trim();
  if (!clean || clean.length > 32) return false;
  let digits = 0;
  for (const ch of clean) {
    if (ch >= "0" && ch <= "9") digits += 1;
    else if (!"+ -()".includes(ch)) return false;
  }
  return digits >= 7 && digits <= 15;
}

/** Words the backend reserves for the platform itself (StoreService
 *  ReservedSlugs): a shop named "Admin" slugifies to one of these and the
 *  create fails server-side, so the wizard stops it at the field. The same
 *  list guards branch codes derived from the branch name. */
export const RESERVED_SLUGS = new Set([
  "account", "admin", "api", "app", "assets", "contact", "dashboard", "features",
  "health", "help", "login", "mail", "onboarding", "platform", "pricing", "privacy",
  "public", "qr", "register", "s", "t", "terms",
  "settings", "signup", "static", "store", "stores", "subscription",
  "subscriptions", "support", "tenants", "users", "www",
  // Clean-address page names (identical to backend ReservedSlugs /
  // shopLinks RESERVED_SLUGS): a shop slug can never shadow a page.
  "menu", "checkout", "order", "branches", "hours", "about",
  "ordering-terms", "faq", "how-it-works", "design-system", "verify-email",
  "forgot-password", "reset-password", "activate-employee", "change-password",
  "google",
]);

export function isReservedSlug(slug: string): boolean {
  return RESERVED_SLUGS.has(slug.trim().toLowerCase());
}

/** First-item price, mirroring catalog ValidateMoney: a number from zero
 *  up, at most two decimal places. A price is REQUIRED at this step — an
 *  unpriced item can never publish, so empty is a field error here, not a
 *  dead end after saving. Returns the plain-language error, or null. */
export function firstItemPriceError(value: string): string | null {
  const clean = value.trim();
  if (!clean) return "Please write the price, like 450. The item needs a price before customers can order it.";
  if (!/^\d+(\.\d{1,2})?$/.test(clean)) {
    return "Write the price as a number, like 450 or 450.50.";
  }
  const price = Number(clean);
  // Backend MaxMoney is ~10^16; anything near that is a typing mistake.
  if (!Number.isFinite(price) || price < 0 || price > 999_999_999_999)
    return "That price looks too big. Please check it, like 450.";
  return null;
}

/** WhatsApp number (review L2): mirrors the backend WhatsApp save rule —
 *  a Pakistani mobile only (0300 1234567 / 923001234567 /
 *  +92 300 1234567, separators allowed). Landlines and foreign numbers
 *  can never receive the order message. NOT for the plain contact
 *  phone, where isPlausiblePhone above stays the rule. */
export function isValidWhatsAppNumber(value: string): boolean {
  return hasUsableWhatsAppNumber(value);
}

export const PHONE_REQUIRED_MESSAGE = "Please write a phone number customers can call.";
export const PHONE_INVALID_MESSAGE = "That number does not look right — use digits like 0300 1234567.";
export const WHATSAPP_INVALID_MESSAGE =
  "WhatsApp needs a Pakistani mobile number, like 0300 1234567 or +92 300 1234567. A landline or a number from another country cannot receive WhatsApp messages.";
