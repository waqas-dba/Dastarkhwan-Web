import type { OnboardingReadiness } from "@/features/onboarding/api";

/**
 * P1 Today setup checklist: six tasks, flexible order, real status.
 * Backend readiness (OB-03) is the authority when it answers for this
 * business; each task groups its readiness legs. Without readiness
 * (older backend) the caller passes the same saved-record facts the
 * resume derivation uses, with unknown explicit — a failed read is
 * "Could not check", never done and never missing. No tutorial, no
 * invented progress: a task is done only when every leg is satisfied
 * (or not applicable).
 */
export type TodaySetupState = "done" | "blocked" | "unknown";

export interface TodaySetupTask {
  id: "shop" | "plan" | "branch" | "ordering" | "menu" | "open";
  label: string;
  /** Why it matters, one plain line. */
  why: string;
  state: TodaySetupState;
  actionLabel: string;
  /** Exact place that fixes it; null when no safe link exists yet. */
  to: string | null;
}

export interface TodaySetupFacts {
  /** null = could not check. */
  shopContact: boolean | null;
  planOn: boolean | null;
  branchAddressHours: boolean | null;
  orderingWays: boolean | null;
  menuFoods: boolean | null;
  menuLiveShopOpen: boolean | null;
  mainBranchId?: string | null;
}

const TASK_DEFS: {
  id: TodaySetupTask["id"];
  label: string;
  why: string;
  actionLabel: string;
  keys: string[];
  fact: keyof Omit<TodaySetupFacts, "mainBranchId">;
  to: (branchId: string | null | undefined) => string;
}[] = [
  {
    id: "shop",
    label: "Shop name & contact",
    why: "Customers need your shop name and a number they can reach.",
    actionLabel: "Add contact",
    keys: ["business.created", "store.created", "store.contact"],
    fact: "shopContact",
    to: () => "/app/store?tab=details",
  },
  {
    id: "plan",
    label: "Plan & payment",
    why: "Your shop needs a plan that is on before it can take orders.",
    actionLabel: "See Plan & bills",
    keys: ["plan.entitled"],
    fact: "planOn",
    to: () => "/app/subscription",
  },
  {
    id: "branch",
    label: "Branch address & hours",
    why: "Customers need to find you and know when you are open.",
    actionLabel: "Finish branch",
    keys: ["branch.exists", "branch.address", "branch.pin", "branch.contact", "branch.hours"],
    fact: "branchAddressHours",
    to: (b) => (b ? `/app/store/branches/${b}/details` : "/app/store?tab=branches"),
  },
  {
    id: "ordering",
    label: "Ways to order",
    why: "Choose how customers order — delivery, takeaway, tables or WhatsApp.",
    actionLabel: "Set ways to order",
    keys: ["branch.channel", "branch.delivery_coverage", "branch.payment_method"],
    fact: "orderingWays",
    to: (b) => (b ? `/app/store/branches/${b}/ordering#part-ways-to-order` : "/app/store?tab=branches"),
  },
  {
    id: "menu",
    label: "Menu foods",
    why: "Add groups and foods with prices so customers can order.",
    actionLabel: "Build menu",
    keys: ["menu.category", "menu.sellable_item"],
    fact: "menuFoods",
    to: () => "/app/menu/builder",
  },
  {
    id: "open",
    label: "Menu live & shop open",
    why: "Put the menu live and open the shop so customers can see you.",
    actionLabel: "Put menu live",
    keys: ["menu.published", "store.active", "branch.active", "storefront.visible"],
    fact: "menuLiveShopOpen",
    to: () => "/app/menu/builder",
  },
];

function readinessState(
  readiness: OnboardingReadiness,
  keys: string[],
  planLegSatisfied: boolean,
  taskId: TodaySetupTask["id"],
): TodaySetupState | null {
  const legs = readiness.requirements.filter((r) => keys.includes(r.key));
  if (legs.length === 0) return null;
  // Restricted (unpaid upgrade): plan is on, setup leg satisfied —
  // the payment issue is named separately, never as setup missing.
  if (taskId === "plan" && planLegSatisfied) return "done";
  const applicable = legs.filter((r) => r.state !== "not_applicable");
  if (applicable.length === 0) return "done";
  // A known missing/blocked leg blocks. But partial legs (some keys
  // absent from the answer) or an unrecognised state are unknown —
  // never counted done on the satisfied subset alone.
  if (applicable.some((r) => r.state === "missing" || r.state === "blocked" || r.state === "pending_review"))
    return "blocked";
  const present = new Set(legs.map((r) => r.key));
  if (keys.some((k) => !present.has(k))) return "unknown";
  if (applicable.every((r) => r.state === "satisfied")) return "done";
  return "unknown";
}

export function todaySetupTasks(
  readiness: OnboardingReadiness | null | undefined,
  businessId: string | null | undefined,
  facts: TodaySetupFacts,
  options: { planLegSatisfied?: boolean } = {},
): TodaySetupTask[] {
  const usable =
    readiness && readiness.scope === "tenant" && businessId && readiness.tenantId === businessId
      ? readiness
      : null;
  return TASK_DEFS.map((def) => {
    const fromReadiness = usable
      ? readinessState(usable, def.keys, options.planLegSatisfied === true, def.id)
      : null;
    const fact = facts[def.fact];
    const state: TodaySetupState =
      fromReadiness ?? (fact === null ? "unknown" : fact ? "done" : "blocked");
    return {
      id: def.id,
      label: def.label,
      why: def.why,
      state,
      actionLabel: def.actionLabel,
      to: def.to(facts.mainBranchId),
    };
  });
}

export function todaySetupComplete(tasks: readonly TodaySetupTask[]): boolean {
  return tasks.every((t) => t.state === "done");
}
