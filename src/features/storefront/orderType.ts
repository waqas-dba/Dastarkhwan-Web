import { isValidMobile } from "@/lib/phone";
import { shopStorageKey, type CartLine } from "./cart";
import type { PublicBranch, PublicMenu } from "./types";

/** The two order types a public storefront may offer. Dine-in is NEVER a
 *  storefront choice: backend truth (overhaul audit §G) is that dine-in
 *  orders exist only inside a staff-opened table session entered from the
 *  table QR code. WhatsApp is a wa.me handoff, not an order type. */
export type OrderChoice = "delivery" | "pickup";

/** Catalog channel enum NAME for the public menu `?channel=` filter. */
export function channelName(choice: OrderChoice): string {
  return choice === "delivery" ? "Delivery" : "Takeaway";
}

/** ORDER_TYPE number for placement: Takeaway=0, Delivery=2. */
export function orderTypeNumber(choice: OrderChoice): number {
  return choice === "delivery" ? 2 : 0;
}

export function choiceLabel(choice: OrderChoice): string {
  return choice === "delivery" ? "Delivery" : "Pickup";
}

/** E-07: ONE plain name for an order's type on confirmation, status
 *  and receipt (backend ORDER_TYPE: Takeaway=0, WalkIn=1, Delivery=2,
 *  DineIn=3; enum names accepted defensively). "Pickup" is the name
 *  the whole customer journey already uses; dine-in is "Table". */
export function orderTypeLabel(
  value: number | string | null | undefined,
  tableName?: string | null,
): string | null {
  const name =
    typeof value === "number"
      ? ["Takeaway", "WalkIn", "Delivery", "DineIn"][value]
      : value;
  switch (name) {
    case "Delivery":
      return "Delivery";
    case "Takeaway":
    case "WalkIn":
      return "Pickup";
    case "DineIn":
      return tableName ? `Table · ${tableName}` : "Table";
    default:
      return null;
  }
}

/* ---- Remembered choice (per store + branch, on this device) ------------ */

function storageKey(slug: string, branchCode?: string | null): string {
  return shopStorageKey("orderType", slug, branchCode);
}

export function loadChoice(slug: string, branchCode?: string | null): OrderChoice | null {
  try {
    const raw = localStorage.getItem(storageKey(slug, branchCode));
    return raw === "delivery" || raw === "pickup" ? raw : null;
  } catch {
    return null;
  }
}

export function saveChoice(
  slug: string,
  branchCode: string | null | undefined,
  choice: OrderChoice,
): void {
  try {
    localStorage.setItem(storageKey(slug, branchCode), choice);
  } catch {
    /* storage blocked — the choice still works for this visit */
  }
}

/* ---- What the popup may offer -------------------------------------------
 * The public `channels{}` booleans are the authority: entitled ∧ configured
 * ∧ open-now, already composed server-side. The individual legs are never
 * exposed, so when the branch is CLOSED every boolean is false and
 * "configured but closed" cannot be told apart from "not offered". In that
 * state both types are shown greyed with the closed reason (audit §G:
 * say "closed, opens at…" rather than "we don't offer delivery"). When the
 * branch is open, a false boolean means not offered, and the card is not
 * shown at all. */

export interface OrderOption {
  choice: OrderChoice;
  available: boolean;
  /** Plain reason when unavailable, e.g. "Closed now · Opens 5:00 pm". */
  reason?: string;
}

/** E-10: an opening/closing instant is always read in the BRANCH's
 *  timezone, never the device's — a phone set to another zone (travel,
 *  mis-set clock) must still see shop time, and the same-day/weekday
 *  decision is made in that zone too. Falls back to device time only
 *  when no zone is known (older payload) or it cannot be resolved. */
export function formatClock(
  iso: string | null | undefined,
  timeZone?: string | null,
  now: Date = new Date(),
): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const zone = timeZone?.trim() ? timeZone : undefined;
  try {
    const time = new Intl.DateTimeFormat("en-PK", {
      hour: "numeric",
      minute: "2-digit",
      timeZone: zone,
    }).format(d);
    const dayKey = (value: Date) =>
      new Intl.DateTimeFormat("en-CA", {
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        timeZone: zone,
      }).format(value);
    if (dayKey(d) === dayKey(now)) return time;
    const day = new Intl.DateTimeFormat("en-PK", {
      weekday: "short",
      timeZone: zone,
    }).format(d);
    return `${day} ${time}`;
  } catch {
    // Unresolvable zone name: device time beats no time at all.
    return zone ? formatClock(iso, null, now) : "";
  }
}

export function closedReason(branch: PublicBranch | undefined): string {
  // OB-14: a manual pause is not "closed" — say paused, and when
  // orders come back when the shop stated a resume time. Times are
  // read in the branch timezone (E-10).
  if (branch?.availability?.isPaused) {
    const back = formatClock(
      branch.availability.pausedUntilUtc,
      branch?.weeklyHours?.timezone,
    );
    return back ? `Paused for a while · Back at ${back}` : "Paused for a while";
  }
  const opens = formatClock(
    branch?.availability?.nextOpeningUtc,
    branch?.weeklyHours?.timezone,
  );
  return opens ? `Closed now · Opens ${opens}` : "Closed now";
}

export function isBranchClosed(branch: PublicBranch | undefined): boolean {
  return branch?.availability != null && branch.availability.isOpen === false;
}

/** E-03/E-04 composed delivery verdict for customer surfaces. The
 *  backend channels.delivery flag now composes cash-on-delivery-on
 *  and an active delivery area itself, so this is defence in depth
 *  for older/partial payloads that still advertise delivery while
 *  cash on delivery (the only delivery payment) is off or no
 *  delivery area is live — both make placement always refuse, so
 *  delivery must not be advertised into that refusal. Returns the
 *  plain reason, or null when delivery may be offered. Absent fields
 *  (older/partial payload) are unknown and never inferred; the server
 *  quote/placement verdict remains the authority. */
export function deliveryUnavailableReason(
  branch: PublicBranch | undefined,
): string | null {
  if (!branch?.channels?.delivery) return null;
  if (branch.paymentMethods && !branch.paymentMethods.cashOnDelivery)
    return "This shop does not take cash on delivery, so it cannot deliver your order. Choose pickup or call the shop.";
  if (branch.deliveryZones !== undefined) {
    if (branch.deliveryZones !== null && branch.deliveryZones.length === 0)
      return "This shop is not delivering right now — no delivery area is turned on. Choose pickup or call the shop.";
    if (branch.deliveryZones === null) {
      // Judged by its own mode: a malformed polygon ring (< 3
      // points) is no area and never falls through to a stale radius.
      const hasLegacyArea =
        branch.deliveryAreaType === "polygon"
          ? (branch.deliveryPolygon?.length ?? 0) >= 3
          : branch.deliveryRadiusKm != null;
      if (!hasLegacyArea)
        return "This shop is not delivering right now — no delivery area is set up. Choose pickup or call the shop.";
    }
  }
  return null;
}

/** Pickup twin (E-03): cash at the counter is the only pickup payment. */
export function pickupUnavailableReason(
  branch: PublicBranch | undefined,
): string | null {
  if (!branch?.channels?.takeaway) return null;
  if (branch.paymentMethods && !branch.paymentMethods.cashAtCounter)
    return "This shop does not take cash at the counter, so pickup orders cannot be placed. Choose delivery or call the shop.";
  return null;
}

export function orderOptions(branch: PublicBranch | undefined): OrderOption[] {
  if (!branch) return [];
  if (isBranchClosed(branch)) {
    const reason = closedReason(branch);
    return [
      { choice: "delivery", available: false, reason },
      { choice: "pickup", available: false, reason },
    ];
  }
  const channels = branch.channels;
  if (!channels) return [];
  const options: OrderOption[] = [];
  if (channels.delivery) {
    const reason = deliveryUnavailableReason(branch);
    options.push(
      reason
        ? { choice: "delivery", available: false, reason }
        : { choice: "delivery", available: true },
    );
  }
  if (channels.takeaway) {
    const reason = pickupUnavailableReason(branch);
    options.push(
      reason
        ? { choice: "pickup", available: false, reason }
        : { choice: "pickup", available: true },
    );
  }
  return options;
}

/** A remembered choice stays valid while the shop is closed (the banner
 *  explains; the pill can still switch) but not when the shop is open and
 *  no longer offers that type. */
export function choiceStillValid(
  choice: OrderChoice | null,
  branch: PublicBranch | undefined,
): choice is OrderChoice {
  if (!choice || !branch) return false;
  if (isBranchClosed(branch)) return true;
  return orderOptions(branch).some((o) => o.choice === choice && o.available);
}

/* ---- Cart revalidation ---------------------------------------------------
 * Order codes are minted from the channel-agnostic projection (backend
 * D-143), so a code from any channel menu is the code placement resolves
 * and stays stable when the customer switches delivery <-> pickup: the
 * cart survives the switch, and lines the new channel cannot sell are
 * flagged for the customer to decide on. */

/**
 * S-7: mirror the backend phone rule. Q-16 (L10-14): delegates to the
 * one shared frontend validator (lib/phone).
 */
export function isValidPkMobile(raw: string): boolean {
  return isValidMobile(raw);
}

/** Cart lines the given (channel) menu cannot sell — item, variant AND
 *  modifier combination checked (S-8). The customer decides: remove them
 *  or switch type — nothing is silently dropped. */
export function unavailableLines(lines: CartLine[], menu: PublicMenu): CartLine[] {
  const items = new Map<string, PublicMenu["sections"][number]["items"][number]>();
  for (const section of menu.sections)
    for (const item of section.items)
      items.set(item.orderCode, item);
  return lines.filter((line) => {
    const item = items.get(line.orderCode);
    if (!item) return true;
    // Sold out since the line was added (isAvailable === false): flag it
    // for the customer to remove — never silently drop or keep selling it.
    if (item.isAvailable === false) return true;
    if (line.variantOrderCode && !item.variants.some((v) => v.orderCode === line.variantOrderCode))
      return true;
    const modifierCodes = new Set(
      item.modifierGroups.flatMap((g) => g.modifiers.map((m) => m.orderCode)),
    );
    return line.modifiers.some((m) => !modifierCodes.has(m.orderCode));
  });
}

/** S-4: a branch code in the URL that the profile does not have is a
 *  not-found, never a silent fallback to the main branch. */
export function resolveBranch(
  branches: PublicBranch[],
  branchCode: string | null | undefined,
): { branch: PublicBranch | undefined; unknownBranch: boolean } {
  if (branchCode) {
    const found = branches.find((b) => b.code === branchCode);
    return { branch: found, unknownBranch: !found };
  }
  return { branch: branches.find((b) => b.isMain) ?? branches[0], unknownBranch: false };
}

/* ---- Weekly opening hours (exact BE contract, branch-level) ------------ */

export interface WeeklyHoursRow {
  dayLabel: string;
  /** "9:00 am – 11:00 pm" or "Closed". Today's row carries the
   *  EFFECTIVE hours (special-date override applied) when the
   *  availability verdict is present — never the regular week
   *  contradicting the status line (E-10). */
  hoursLabel: string;
  isClosed: boolean;
  isToday: boolean;
  /** Plain note for today only: special hours / open from last night. */
  todayNote?: string;
}

const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** Weekday number (0=Sunday) of `now` in the branch's timezone, so the
 *  "(today)" marker matches the shop's day, not the visitor's. Falls back
 *  to the visitor's local day when the zone is missing/invalid. The zone
 *  name itself is never shown to customers. */
function branchToday(timezone: string | null | undefined, now: Date): number {
  if (timezone) {
    try {
      const name = new Intl.DateTimeFormat("en-US", {
        weekday: "long",
        timeZone: timezone,
      }).format(now);
      const idx = DAY_NAMES.indexOf(name);
      if (idx >= 0) return idx;
    } catch {
      /* unknown zone — local day below */
    }
  }
  return now.getDay();
}

/** Overnight interval: closes after midnight (closesAt < opensAt,
 *  branch-local wall times "HH:mm:ss"). */
export function isOvernight(interval: {
  opensAt?: string | null;
  closesAt?: string | null;
}): boolean {
  return (
    !!interval.opensAt &&
    !!interval.closesAt &&
    interval.closesAt < interval.opensAt
  );
}

/** Monday-first weekly table from `branch.weeklyHours` ({timezone, days},
 *  exactly 7 days, 1=Mon … 6=Sat, 0=Sun, closed days explicit), or null
 *  when an older backend does not project it (caller shows today only).
 *  Intervals are branch-local wall times as stored; overnight intervals
 *  display with a "(next day)" marker, e.g. "6:00 pm – 2:00 am (next day)".
 *  Today's row uses the verdict's effective intervals (E-10). */
export function weeklyHoursOf(
  branch: PublicBranch | undefined,
  formatInterval: (raw: string | null | undefined) => string,
  today: Date = new Date(),
): WeeklyHoursRow[] | null {
  const weekly = branch?.weeklyHours;
  if (!weekly || !Array.isArray(weekly.days) || weekly.days.length === 0) return null;
  const byDay = new Map<number, { isClosed: boolean; intervals: { opensAt?: string | null; closesAt?: string | null }[] }>();
  for (const entry of weekly.days) {
    if (!entry || typeof entry.day !== "number" || entry.day < 0 || entry.day > 6) continue;
    byDay.set(entry.day, {
      isClosed: entry.isClosed === true,
      intervals: Array.isArray(entry.intervals) ? entry.intervals : [],
    });
  }
  if (byDay.size === 0) return null;
  const todayDay = branchToday(weekly.timezone, today);
  const availability = branch?.availability;
  return [1, 2, 3, 4, 5, 6, 0].map((day) => {
    const entry = byDay.get(day);
    const isToday = todayDay === day;
    // E-10: today's row is the effective set from the verdict when it
    // travels (special-date override included); other days stay the
    // regular week. Overnight closes carry a "(next day)" marker so
    // "6:00 pm – 2:00 am" is never read as same-morning.
    // Empty today set overrides only when it is a real verdict fact
    // (special-closed, or closed today); an open branch with an empty
    // set and no spill is a partial payload — keep the regular row.
    const effectiveToday =
      isToday &&
      availability?.todayIntervals &&
      (availability.todayIntervals.length > 0 ||
        availability.todayHasSpecialHours === true ||
        availability.isOpen === false)
        ? availability.todayIntervals
        : null;
    const intervals = effectiveToday ?? (entry?.intervals ?? []);
    const spill = isToday && availability?.openFromPreviousDay === true;
    const isClosed = !spill && intervals.length === 0;
    const label = (i: { opensAt?: string | null; closesAt?: string | null }) =>
      `${formatInterval(i.opensAt)} – ${formatInterval(i.closesAt)}${isOvernight(i) ? " (next day)" : ""}`;
    return {
      dayLabel: DAY_NAMES[day] as string,
      hoursLabel: spill && intervals.length === 0
        ? `Open from last night${availability?.nextClosingUtc ? ` · till ${formatClock(availability.nextClosingUtc, weekly.timezone, today)}` : ""}`
        : isClosed
          ? "Closed"
          : intervals.map(label).join(", "),
      isClosed,
      isToday,
      todayNote: !isToday
        ? undefined
        : spill
          ? "Open from last night"
          : availability?.todayHasSpecialHours
            ? intervals.length === 0
              ? "Special day — closed today"
              : "Special hours today"
            : undefined,
    };
  });
}
