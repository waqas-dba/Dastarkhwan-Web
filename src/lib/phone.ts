/**
 * Q-16 (L10-14): the ONE mobile-number validator on the frontend,
 * mirroring the backend's shared CoreKit.Shared.PhoneNumbers rule.
 * WhatsApp links and storefront phone checks previously carried two
 * verbatim copies; both now delegate here, so a future country is one
 * config entry, not a multi-place edit.
 *
 * Behaviour is unchanged: a Pakistani mobile as 03XXXXXXXXX (11
 * digits) or +92/92 3XXXXXXXXX, separators space/-/( )/. — normalized
 * to E.164 (+92 plus the ten-digit national number). Landlines,
 * foreign numbers, letters and misplaced '+' are rejected.
 */

export interface CountryPhoneConfig {
  diallingCode: string;
  trunkPrefix: string;
  nationalDigits: number;
  nationalFirstDigit: string;
  /** Plain-words example shown in form copy. */
  example: string;
}

export const PAKISTAN_PHONE: CountryPhoneConfig = {
  diallingCode: "92",
  trunkPrefix: "0",
  nationalDigits: 10,
  nationalFirstDigit: "3",
  example: "0300 1234567",
};

/** E.164 form (+92…) or null when not a valid mobile for the country. */
export function normalizeMobile(
  raw: string | null | undefined,
  country: CountryPhoneConfig = PAKISTAN_PHONE,
): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 50) return null;
  let hasPlus = false;
  let digitSeen = false;
  let digits = "";
  for (const c of trimmed) {
    if (c >= "0" && c <= "9") {
      digits += c;
      digitSeen = true;
      continue;
    }
    if (c === "+") {
      if (hasPlus || digitSeen) return null;
      hasPlus = true;
      continue;
    }
    if (c === " " || c === "-" || c === "(" || c === ")" || c === ".") continue;
    return null; // letters or anything else: not a number we can trust
  }
  const internationalLength = country.diallingCode.length + country.nationalDigits;
  const localLength = country.trunkPrefix.length + country.nationalDigits;
  let national: string | null = null;
  if (digits.length === internationalLength && digits.startsWith(country.diallingCode))
    national = digits.slice(country.diallingCode.length);
  else if (!hasPlus && digits.length === localLength && digits.startsWith(country.trunkPrefix))
    national = digits.slice(country.trunkPrefix.length);
  if (
    national === null ||
    national.length !== country.nationalDigits ||
    national[0] !== country.nationalFirstDigit
  )
    return null;
  return `+${country.diallingCode}${national}`;
}

export function isValidMobile(
  raw: string | null | undefined,
  country: CountryPhoneConfig = PAKISTAN_PHONE,
): boolean {
  return normalizeMobile(raw, country) !== null;
}
