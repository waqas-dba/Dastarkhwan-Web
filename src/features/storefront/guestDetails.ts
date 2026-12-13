/**
 * Guest checkout details remembered on THIS device only, per store slug
 * (GloriaFood returning-customer autofill, Dastarkhwan-truthful): name,
 * mobile and delivery address prefill the next checkout so repeat
 * customers do not re-type them. Nothing extra is sent anywhere — the
 * values only ever leave the device as the order the customer places.
 * No payment detail exists to store (COD/cash only). Saving happens ONLY
 * with the customer's explicit opt-in tick at checkout (unchecked by
 * default — shared family phones must not silently keep the last
 * customer's address); checkout shows "Saved on this phone" with a clear
 * control, and unticking the box removes them in one tap. Validation is unchanged: prefilled values go through
 * the same checkout schema as typed ones.
 */
export interface GuestDetails {
  name: string;
  phone: string;
  address: string;
}

const MAX = { name: 160, phone: 50, address: 1000 } as const;

function storageKey(slug: string): string {
  return `dk.guest.${slug}`;
}

function clean(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

export function loadGuestDetails(slug: string): GuestDetails | null {
  try {
    const raw = localStorage.getItem(storageKey(slug));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<Record<keyof GuestDetails, unknown>>;
    const details: GuestDetails = {
      name: clean(parsed.name, MAX.name),
      phone: clean(parsed.phone, MAX.phone),
      address: clean(parsed.address, MAX.address),
    };
    return details.name || details.phone || details.address ? details : null;
  } catch {
    return null;
  }
}

export function saveGuestDetails(slug: string, details: GuestDetails): void {
  try {
    const cleaned: GuestDetails = {
      name: clean(details.name, MAX.name),
      phone: clean(details.phone, MAX.phone),
      address: clean(details.address, MAX.address),
    };
    if (!cleaned.name && !cleaned.phone && !cleaned.address) {
      localStorage.removeItem(storageKey(slug));
      return;
    }
    localStorage.setItem(storageKey(slug), JSON.stringify(cleaned));
  } catch {
    /* storage blocked — checkout still works, just without remembering */
  }
}

export function clearGuestDetails(slug: string): void {
  try {
    localStorage.removeItem(storageKey(slug));
  } catch {
    /* storage blocked — nothing was readable either */
  }
}
