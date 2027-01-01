/**
 * ONE status vocabulary for shop/branch open-paused state (UX-010).
 *
 * "Open" and "Paused" used to mean several different things on
 * different screens: a branch outside its opening hours badged
 * "Open", and a shop the owner paused shared its headline with a
 * shop paused because the plan lapsed — two states with different
 * remedies. Every surface that shows this state now takes its words
 * from here, so the same state reads the same everywhere and the
 * helper names the remedy.
 *
 * Axes, in the order they win:
 *   Closed lifecycle  -> "Closed forever" (terminal, never reopens)
 *   Draft lifecycle   -> "Not open yet"
 *   Suspended         -> "Paused by you" (the owner paused it)
 *   upgrade unpaid    -> "Upgrade waiting" (plan is on; shop works normally)
 *   no entitled plan  -> "Paused — plan needed"
 *   outside hours     -> "Closed — outside hours"
 *   inside hours      -> "Open now"
 * Active with hours unknown (still loading, unreadable, or not
 * fetched on that surface) stays the plain "Open" — never a faked
 * "Open now". The hours/plan legs come from the backend verdict
 * (Q-11); this module only chooses the words.
 */

export type ShopStatusKey =
  | "open-now"
  | "open-hours-unknown"
  | "closed-outside-hours"
  | "paused-by-you"
  | "upgrade-waiting"
  | "paused-plan"
  | "not-open-yet"
  | "closed-forever"
  | "unknown";

export interface ShopStatusWords {
  key: ShopStatusKey;
  /** Badge/headline words — identical on every surface for a state. */
  label: string;
  /** Plain sentence naming what it means and the remedy. */
  helper: string;
  tone: "success" | "warning" | "danger" | "neutral";
}

const LIFECYCLE = ["Draft", "Active", "Suspended", "Closed"] as const;
export type LifecycleStatus = (typeof LIFECYCLE)[number];

/** Backend enums arrive as name or number depending on the endpoint. */
export function lifecycleStatus(status: string | number | null | undefined): LifecycleStatus | null {
  if (typeof status === "number") return LIFECYCLE[status] ?? null;
  if (typeof status === "string") {
    if ((LIFECYCLE as readonly string[]).includes(status)) return status as LifecycleStatus;
    const n = Number(status);
    if (status.trim() !== "" && Number.isInteger(n)) return LIFECYCLE[n] ?? null;
  }
  return null;
}

export interface ShopStatusInput {
  /** Store or branch lifecycle status (name or number). */
  status: string | number | null | undefined;
  /** True only when known: no entitled plan pauses operations.
   *  Undefined = not checked on this surface, never assumed. */
  planPaused?: boolean;
  /** True only when known: an upgrade is waiting for payment
   *  confirmation while the current plan keeps working normally.
   *  Never the plan-needed story — the shop has a plan and is set up. */
  upgradeRestricted?: boolean;
  /** True/false when opening hours are known; null/undefined when
   *  they could not be checked. */
  withinHours?: boolean | null;
  /** Word for the thing itself, used in the helper sentence. */
  subject?: "shop" | "branch";
}

export function shopStatusWords({
  status,
  planPaused,
  upgradeRestricted,
  withinHours,
  subject = "shop",
}: ShopStatusInput): ShopStatusWords {
  const thing = subject === "branch" ? "This branch" : "Your shop";
  switch (lifecycleStatus(status)) {
    case "Closed":
      return {
        key: "closed-forever",
        label: "Closed forever",
        helper: `${thing} is closed for good and cannot open again.`,
        tone: "danger",
      };
    case "Draft":
      return {
        key: "not-open-yet",
        label: "Not open yet",
        helper: `${thing} is not open to customers yet. Finish the “Before you open” list, then open it.`,
        tone: "warning",
      };
    case "Suspended":
      return {
        key: "paused-by-you",
        label: "Paused by you",
        helper: `You paused ${subject === "branch" ? "this branch" : "your shop"} — customers cannot order until you open it again.`,
        tone: "warning",
      };
    case "Active":
      if (upgradeRestricted) {
        return {
          key: "upgrade-waiting",
          label: "Upgrade waiting",
          helper:
            "Your shop is working normally on your current plan. The new plan starts as soon as we confirm the difference payment — see Plan & bills.",
          tone: "warning",
        };
      }
      if (planPaused) {
        return {
          key: "paused-plan",
          label: "Paused — plan needed",
          helper:
            "Ordering is paused because there is no active plan. Choose or pay for a plan in Plan & bills to open again.",
          tone: "warning",
        };
      }
      if (withinHours === false) {
        return {
          key: "closed-outside-hours",
          label: "Closed — outside hours",
          helper: `${thing} is outside its opening hours right now. It opens again at the set hours — change them in Opening hours if needed.`,
          tone: "warning",
        };
      }
      if (withinHours === true) {
        return {
          key: "open-now",
          label: "Open now",
          helper: `${thing} is open now, inside its opening hours.`,
          tone: "success",
        };
      }
      return {
        key: "open-hours-unknown",
        label: "Open",
        helper: `${thing} is open. Opening hours could not be checked just now.`,
        tone: "success",
      };
    default:
      return {
        key: "unknown",
        label: typeof status === "string" && status ? status : "Unknown",
        helper: "This status could not be read.",
        tone: "neutral",
      };
  }
}

/** The plan-paused words on their own, for the shell banner headline. */
export const PLAN_PAUSED_WORDS: ShopStatusWords = shopStatusWords({
  status: "Active",
  planPaused: true,
});
