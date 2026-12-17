/**
 * B7 (UX-020) guest name/mobile capture-once helpers.
 *
 * The guest's name/mobile are optional when a table is opened, are used
 * for the table's bill and for food staff add, and are never required
 * to open a table. Two remembers, both plain about where the details
 * live:
 *  - Per table session (sessionStorage): details typed when adding food
 *    to a table opened without them are kept for that table only, so
 *    staff are not re-asked on every round or after a reload. Cleared
 *    when the table closes/cancels.
 *  - On this device (localStorage), ONLY when staff tick the opt-in box
 *    at table-open, and scoped to the signed-in person AND business:
 *    a shared counter device must never prefill one business's (or one
 *    staff member's) guest into another's table. Expires after 30 days.
 *    No scope (signed out / no business selected) = nothing remembered
 *    and nothing prefilled. The old unscoped key is purged on sight.
 *    (The guest's own phone remember belongs to the QR table page, not
 *    this staff floor screen.)
 */

export interface GuestDetails {
  name: string;
  phone: string;
}

/** Who the device remember belongs to: one person in one business. */
export interface GuestScope {
  userId: string;
  tenantId: string;
}

const LEGACY_DEVICE_KEY = "dastarkhwan.rememberedGuest";
const deviceKey = (scope: GuestScope) =>
  `dastarkhwan.rememberedGuest.${scope.tenantId}.${scope.userId}`;
const sessionKey = (sessionId: string) => `dastarkhwan.tableGuest.${sessionId}`;
export const GUEST_REMEMBER_DAYS = 30;

function parse(raw: string | null): (GuestDetails & { expiresAt?: number }) | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<GuestDetails> & { expiresAt?: unknown };
    const name = typeof value.name === "string" ? value.name.trim() : "";
    const phone = typeof value.phone === "string" ? value.phone.trim() : "";
    if (!name && !phone) return null;
    return {
      name,
      phone,
      expiresAt: typeof value.expiresAt === "number" ? value.expiresAt : undefined,
    };
  } catch {
    return null;
  }
}

type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function safe(storage: () => StorageLike): StorageLike | null {
  try {
    return storage();
  } catch {
    return null; // private mode / storage off — remembering is optional
  }
}

const validScope = (scope: GuestScope | null): scope is GuestScope =>
  !!scope && !!scope.userId.trim() && !!scope.tenantId.trim();

export function rememberedGuest(
  scope: GuestScope | null,
  storage: StorageLike | null = safe(() => window.localStorage),
  now: number = Date.now(),
): GuestDetails | null {
  if (!storage) return null;
  storage.removeItem(LEGACY_DEVICE_KEY); // unscoped PII from before scoping
  if (!validScope(scope)) return null;
  const found = parse(storage.getItem(deviceKey(scope)));
  if (!found) return null;
  if (found.expiresAt === undefined || found.expiresAt <= now) {
    storage.removeItem(deviceKey(scope));
    return null;
  }
  return { name: found.name, phone: found.phone };
}

/** Remember on this device for this person+business, or forget when
 *  `guest` is null/empty. Without a scope nothing is stored. */
export function rememberGuestOnDevice(
  scope: GuestScope | null,
  guest: GuestDetails | null,
  storage: StorageLike | null = safe(() => window.localStorage),
  now: number = Date.now(),
): void {
  if (!storage) return;
  storage.removeItem(LEGACY_DEVICE_KEY);
  if (!validScope(scope)) return;
  const name = guest?.name.trim() ?? "";
  const phone = guest?.phone.trim() ?? "";
  if (!name && !phone) storage.removeItem(deviceKey(scope));
  else
    storage.setItem(
      deviceKey(scope),
      JSON.stringify({
        name,
        phone,
        expiresAt: now + GUEST_REMEMBER_DAYS * 24 * 60 * 60 * 1000,
      }),
    );
}

export function sessionGuest(
  sessionId: string,
  storage: StorageLike | null = safe(() => window.sessionStorage),
): GuestDetails | null {
  const found = storage ? parse(storage.getItem(sessionKey(sessionId))) : null;
  return found ? { name: found.name, phone: found.phone } : null;
}

export function rememberSessionGuest(
  sessionId: string,
  guest: GuestDetails,
  storage: StorageLike | null = safe(() => window.sessionStorage),
): void {
  if (!storage) return;
  const name = guest.name.trim();
  const phone = guest.phone.trim();
  if (!name && !phone) storage.removeItem(sessionKey(sessionId));
  else storage.setItem(sessionKey(sessionId), JSON.stringify({ name, phone }));
}

export function forgetSessionGuest(
  sessionId: string,
  storage: StorageLike | null = safe(() => window.sessionStorage),
): void {
  storage?.removeItem(sessionKey(sessionId));
}
