import type { CartLine } from "./cart";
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

/* ---- Remembered choice (per store + branch, on this device) ------------ */

function storageKey(slug: string, branchCode?: string | null): string {
  return `dk.orderType.${slug}.${branchCode || "default"}`;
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

export function formatClock(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const time = new Intl.DateTimeFormat("en-PK", { hour: "numeric", minute: "2-digit" }).format(d);
  const today = new Date();
  const sameDay =
    d.getFullYear() === today.getFullYear() &&
    d.getMonth() === today.getMonth() &&
    d.getDate() === today.getDate();
  if (sameDay) return time;
  const day = new Intl.DateTimeFormat("en-PK", { weekday: "short" }).format(d);
  return `${day} ${time}`;
}

export function closedReason(branch: PublicBranch | undefined): string {
  const opens = formatClock(branch?.availability?.nextOpeningUtc);
  return opens ? `Closed now · Opens ${opens}` : "Closed now";
}

export function isBranchClosed(branch: PublicBranch | undefined): boolean {
  return branch?.availability != null && branch.availability.isOpen === false;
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
  if (channels.delivery) options.push({ choice: "delivery", available: true });
  if (channels.takeaway) options.push({ choice: "pickup", available: true });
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

/** Cart lines the given (channel) menu cannot sell. The customer decides:
 *  remove them or switch type — nothing is silently dropped. */
export function unavailableLines(lines: CartLine[], menu: PublicMenu): CartLine[] {
  const sellable = new Set<string>();
  for (const section of menu.sections) {
    for (const item of section.items) {
      if (item.isAvailable !== false) sellable.add(item.orderCode);
    }
  }
  return lines.filter((line) => !sellable.has(line.orderCode));
}
