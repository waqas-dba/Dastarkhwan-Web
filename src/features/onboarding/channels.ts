import type { Entitlement } from "@/features/subscription/entitlements";

/**
 * The four ways customers can order, and the plan feature key the
 * backend checks before each one may be turned ON (UX-007):
 *  - dine-in / takeaway / WhatsApp: StoreService.Channels.cs
 *    (StoreFeatureKeys in CoreKit.Store.Contracts)
 *  - delivery: DeliveryService settings save
 *    (DeliveryFeatureKeys.Delivery in CoreKit.Delivery.Contracts)
 * The backend grants an enable only when the key is configured with
 * boolean true — absent, false or unset all refuse, fail closed.
 * Turning a channel OFF is always allowed, and a channel that is
 * already on may stay on (only the off→on flip is checked), so the
 * UI annotates instead of hiding and never blocks a disable.
 */
export type ChannelId = "takeaway" | "delivery" | "dineIn" | "whatsApp";

export interface ChannelDef {
  id: ChannelId;
  /** The exact backend entitlement key — never invented here. */
  featureKey: string;
  /** Switch label, plain words. */
  label: string;
  /** Short name for plan-card summaries. */
  short: string;
  /** D4d picture-card title + one plain consequence sentence. */
  cardTitle: string;
  cardBody: string;
  /** Cash switch this way implies (D4d): takeaway/dine-in need cash
   *  at the counter and delivery needs cash on delivery (backend
   *  keep-complete guards). WhatsApp has NO such backend guard —
   *  counter cash is our chosen default for it (an open branch must
   *  keep at least one cash way), not a requirement, and the
   *  sentence below says so plainly. */
  cash: "counter" | "delivery";
}

export const CHANNELS: ChannelDef[] = [
  {
    id: "takeaway",
    featureKey: "ordering.takeaway",
    label: "Takeaway — order and collect",
    short: "Takeaway",
    cardTitle: "Takeaway",
    cardBody: "Customer orders, comes to your counter, pays cash and collects.",
    cash: "counter",
  },
  {
    id: "delivery",
    featureKey: "ordering.delivery",
    label: "Delivery — you deliver",
    short: "Delivery",
    cardTitle: "Delivery",
    cardBody: "Your rider takes the food. Customer pays cash when it arrives.",
    cash: "delivery",
  },
  {
    id: "dineIn",
    featureKey: "ordering.dine_in",
    label: "Dine-in — order at the table",
    short: "Dine-in",
    cardTitle: "Dine-in",
    cardBody: "Customers sit at your tables and order there. They pay cash at the counter.",
    cash: "counter",
  },
  {
    id: "whatsApp",
    featureKey: "ordering.whatsapp",
    label: "WhatsApp — customers can message you",
    short: "WhatsApp",
    cardTitle: "WhatsApp",
    cardBody: "Customer messages you on WhatsApp. The order is saved here too.",
    cash: "counter",
  },
];

export type ChannelSelection = Record<ChannelId, boolean>;

export interface CashSelection {
  cashAtCounter: boolean;
  cashOnDelivery: boolean;
}

/**
 * D4d: the cash switches a set of ways implies — delivery on ⇒ cash
 * on delivery on and takeaway/dine-in ⇒ cash at counter on are the
 * backend's keep-complete guards; WhatsApp ⇒ counter is only our
 * default (no backend guard names WhatsApp), chosen so an open
 * branch always keeps a cash way. Derived,
 * never separately toggled in onboarding; branch settings can still
 * change cash switches later.
 */
export function impliedCash(channels: ChannelSelection): CashSelection {
  return {
    cashAtCounter: channels.takeaway || channels.dineIn || channels.whatsApp,
    cashOnDelivery: channels.delivery,
  };
}

/** Plain sentence naming how customers pay for the chosen ways. */
export function cashSentence(channels: ChannelSelection): string | null {
  const cash = impliedCash(channels);
  if (cash.cashAtCounter && cash.cashOnDelivery)
    return "How customers pay: cash at the counter, and cash on delivery when food arrives.";
  if (cash.cashOnDelivery)
    return "How customers pay: cash on delivery, when the food arrives.";
  if (cash.cashAtCounter && !channels.takeaway && !channels.dineIn)
    // WhatsApp only: no backend guard forces counter cash — say it
    // is the default we will turn on, not a rule.
    return "How customers pay: we will turn on cash at the counter for WhatsApp orders.";
  if (cash.cashAtCounter) return "How customers pay: cash at the counter.";
  return null;
}

export type ChannelAvailability = "included" | "not-included" | "unknown";

/**
 * What the plan says about each channel.
 *  - `entitlements` is the list the API sent (current subscription or
 *    a plan card): a channel is included only on boolean true, exactly
 *    like the backend gate; absent/false/unset = not included.
 *  - `undefined`/`null` means the list was not readable (not sent, or
 *    the subscription read failed): every channel is "unknown" and the
 *    switches stay usable — never a false disable (UX-007).
 */
export function channelAvailability(
  entitlements: Entitlement[] | undefined | null,
): Record<ChannelId, ChannelAvailability> {
  const out = {} as Record<ChannelId, ChannelAvailability>;
  for (const channel of CHANNELS) {
    if (entitlements == null) {
      out[channel.id] = "unknown";
    } else {
      const row = entitlements.find((e) => e.featureKey === channel.featureKey);
      out[channel.id] = row?.booleanValue === true ? "included" : "not-included";
    }
  }
  return out;
}

/** Plain plan-card summary of the channel inclusions (Step 4). */
export function planChannelSummary(
  entitlements: Entitlement[] | undefined | null,
): { known: boolean; included: string[]; notIncluded: string[] } {
  const availability = channelAvailability(entitlements);
  return {
    known: entitlements != null,
    included: CHANNELS.filter((c) => availability[c.id] === "included").map((c) => c.short),
    notIncluded: CHANNELS.filter((c) => availability[c.id] === "not-included").map((c) => c.short),
  };
}
