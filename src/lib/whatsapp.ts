/**
 * WhatsApp number handling for plain contact links. wa.me needs the full
 * international number, digits only — a stored local Pakistani mobile
 * ("0300 1234567") must become "923001234567", never "wa.me/0300…"
 * (public-ordering audit 2026-12-11).
 *
 * Only Pakistani-mobile spellings are usable, mirroring the backend save
 * rule and its compose-time normalization (review L3, 2026-12-11):
 * 03XXXXXXXXX, 923XXXXXXXXX or +923XXXXXXXXX, with space/-/( )/. as
 * separators. A landline, a foreign number, or a string containing
 * letters is NOT usable — callers hide the action / warn the admin
 * instead of rendering a link WhatsApp cannot deliver to. Plain contact
 * phone fields are a different rule (landlines allowed there); this
 * module is WhatsApp only.
 */
export function normalizeWhatsAppDigits(number: string | null | undefined): string | null {
  if (!number) return null;
  const trimmed = number.trim();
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
  // 923XXXXXXXXX / +92 3XX XXXXXXX (separators already stripped).
  if (digits.length === 12 && digits.startsWith("923")) return digits;
  // Local form 03XXXXXXXXX (a leading + makes it not-local, e.g. +0300…).
  if (!hasPlus && digits.length === 11 && digits.startsWith("03"))
    return `92${digits.slice(1)}`;
  return null;
}

/** Plain wa.me contact link (empty chat) from a stored number, or null
 *  when the number is missing/unusable. Contact only — order messages
 *  always come from the server-composed link for a placed order. */
export function whatsAppContactLink(number: string | null | undefined): string | null {
  const digits = normalizeWhatsAppDigits(number);
  return digits ? `https://wa.me/${digits}` : null;
}

/** True when a stored number is a Pakistani mobile that can actually
 *  receive a WhatsApp message (see the spellings above). */
export function hasUsableWhatsAppNumber(number: string | null | undefined): boolean {
  return normalizeWhatsAppDigits(number) !== null;
}

/** Popup-safe window mechanics shared by staff WhatsApp actions (D-06):
 *  pre-open synchronously inside the tap gesture, then navigate the
 *  pre-opened window once the server-composed link arrives. */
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

export function navigateWhatsAppWindow(win: Window | null | undefined, url: string): boolean {
  if (!win || win.closed) return false;
  try {
    win.location.href = url;
    return true;
  } catch {
    return false;
  }
}

export type StaffWhatsAppOutcome = "opened" | "blocked" | "failed";

/** Staff "message customer" flow: pre-open in the gesture, fetch the
 *  server-composed link (the endpoint normalizes legacy 0300… phones),
 *  navigate; on fetch failure fall back to the plain contact link from
 *  the normalized phone. "blocked" = popup blocker ate the window; the
 *  caller shows a retry message — nothing was sent either way. */
export async function openStaffWhatsApp(args: {
  fetchLink: () => Promise<{ url: string }>;
  customerPhone: string | null | undefined;
  customerWhatsAppUrl?: string | null;
  preOpen?: () => Window | null;
}): Promise<StaffWhatsAppOutcome> {
  const win = (args.preOpen ?? preOpenWhatsAppWindow)();
  let url: string | null = null;
  try {
    url = (await args.fetchLink()).url;
  } catch {
    url = whatsAppContactLink(args.customerPhone) ?? args.customerWhatsAppUrl ?? null;
  }
  if (!url) {
    closeWhatsAppWindow(win);
    return "failed";
  }
  return navigateWhatsAppWindow(win, url) ? "opened" : "blocked";
}


/** WhatsApp share link carrying prefilled text: to the person's own number
 *  when it is a usable Pakistani mobile, otherwise the generic share
 *  picker (wa.me/?text=…) so the sender chooses the chat. The person
 *  still presses send — manual share only, no automation. */
export function whatsAppShareLink(number: string | null | undefined, text: string): string {
  const digits = normalizeWhatsAppDigits(number);
  const encoded = encodeURIComponent(text);
  return digits ? `https://wa.me/${digits}?text=${encoded}` : `https://wa.me/?text=${encoded}`;
}
