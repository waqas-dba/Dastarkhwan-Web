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
}

export const CHANNELS: ChannelDef[] = [
  { id: "takeaway", featureKey: "ordering.takeaway", label: "Takeaway — order and collect", short: "Takeaway" },
  { id: "delivery", featureKey: "ordering.delivery", label: "Delivery — you deliver", short: "Delivery" },
  { id: "dineIn", featureKey: "ordering.dine_in", label: "Dine-in — order at the table", short: "Dine-in" },
  { id: "whatsApp", featureKey: "ordering.whatsapp", label: "WhatsApp — customers can message you", short: "WhatsApp" },
];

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
