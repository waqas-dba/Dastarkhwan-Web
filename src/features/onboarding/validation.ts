/**
 * Wizard field validation — validate-first-then-advance: every step's
 * Continue runs these checks and blocks with a field-level message instead
 * of letting the user proceed and fail later on the server.
 *
 * The phone rule mirrors the backend's plausible-contact rule verbatim
 * (CoreKit.Store StoreService.IsPlausibleContactNumber): only digits and
 * the separators + space - ( ) are allowed, 7–15 digits, at most 32
 * characters — so anything the wizard accepts, the server accepts too.
 */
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

export const PHONE_REQUIRED_MESSAGE = "Please write a phone number customers can call.";
export const PHONE_INVALID_MESSAGE = "That number does not look right — use digits like 0300 1234567.";
export const WHATSAPP_INVALID_MESSAGE = "That WhatsApp number does not look right — use digits like 0300 1234567.";
