import type { BranchDto, DayHours, StoreDto } from "@/features/store-admin/api";
import type { DeliverySettings } from "@/features/delivery/api";
import type { OnboardingReadiness } from "./api";

/** Plain step names, shared by the wizard progress bar and the dashboard
 *  "Continue setup — Step N of 8" card so both always say the same thing.
 *  D4a: business name + shop name are one screen ("Your shop"), so the
 *  wizard is 8 steps; the two records stay separate underneath. */
export const ONBOARDING_STEP_NAMES = [
  "Your shop",
  "Contact numbers",
  "Your plan",
  "Your main branch",
  "Opening hours",
  "Ways to order",
  "Your first food",
  "Open your shop",
] as const;

export const ONBOARDING_TOTAL_STEPS = ONBOARDING_STEP_NAMES.length;

/** The branch setup is about: the one flagged main, never blindly the
 *  first row the list happened to return. Falls back to the first branch
 *  only when none is flagged main (legacy rows). */
export function mainBranch<T extends { isMain?: boolean }>(
  branches: readonly T[] | null | undefined,
): T | undefined {
  if (!branches || branches.length === 0) return undefined;
  return branches.find((b) => b.isMain) ?? branches[0];
}

/**
 * Which branch-setup step (4 branch, 5 hours, 6 ordering ways) is the
 * first one the saved records do not yet satisfy — the same completeness
 * legs the backend's store.incomplete gate checks before a branch may
 * open (full address + map pin, opening hours, at least one ordering
 * way, and a delivery distance/area when delivery is on).
 *
 * Resume must land here, not jump straight to the first-item step just
 * because a branch row exists: leaving the wizard at the ways step with the
 * channels never saved used to resume at the first-food step and the finish step was
 * then refused store.incomplete for pieces the wizard never re-asked.
 *
 * `weekly` is null while the hours answer is still unknown; callers wait
 * for it (or its error) before deciding, exactly like the menu queries.
 * Returns null when every branch leg is complete.
 */
/** Full address set + map pin — the step-4 completeness leg. */
export function branchAddressComplete(branch: BranchDto): boolean {
  const a = branch.address ?? {};
  return (
    [a.province, a.district, a.city, a.street].every((part) => !!part?.trim()) &&
    branch.latitude != null &&
    branch.longitude != null
  );
}

export function firstIncompleteBranchStep(
  branch: BranchDto,
  weekly: DayHours[] | null,
  // Delivery facts from the Delivery module; null = could not read
  // (treated as unknown, landing on step 6 where Save re-asks).
  delivery: DeliverySettings | null = null,
): 4 | 5 | 6 | null {
  if (!branchAddressComplete(branch)) return 4;
  if (weekly !== null && !weekly.some((d) => d.intervals.length > 0)) return 5;
  const anyChannel =
    branch.takeawayEnabled ||
    delivery?.enabled === true ||
    branch.dineInEnabled ||
    branch.whatsAppOrderingEnabled;
  if (!anyChannel) return 6;
  if (delivery === null) return 6;
  if (
    delivery.enabled &&
    delivery.deliveryAreaType !== "polygon" &&
    !(delivery.deliveryRadiusKm != null && delivery.deliveryRadiusKm > 0)
  )
    return 6;
  return null;
}

/** Store/branch lifecycle: Draft=0, Active=1, Suspended=2, Closed=3
 *  (numeric enums; name strings tolerated). */
export function lifecycleState(status: string | number | undefined): "draft" | "active" | "other" {
  if (status === 0 || status === "Draft") return "draft";
  if (status === 1 || status === "Active") return "active";
  return "other";
}

export interface MenuFacts {
  itemCount: number;
  isPublished: boolean;
}

/**
 * Everything resume/ready derivation is allowed to look at. Unknown is
 * always explicit so a slow or failed read can never be mistaken for
 * "not done" (dashboard would nag a finished shop) or for "done"
 * (wizard would skip a step):
 *  - hasBusiness / entitled: null = not known yet
 *  - store: undefined = not known yet, null = known to not exist
 *  - branches: null = not known yet
 *  - weekly / delivery / menu: undefined = not known yet;
 *    delivery null = read failed (step 6 re-asks, as before);
 *    menu null = known to not exist / unreadable in the wizard
 */
export interface ResumeFacts {
  hasBusiness: boolean | null;
  store: Pick<StoreDto, "phone" | "whatsAppNumber" | "status" | "isPublic"> | null | undefined;
  entitled: boolean | null;
  branches: readonly BranchDto[] | null;
  weekly: DayHours[] | undefined;
  delivery: DeliverySettings | null | undefined;
  menu: MenuFacts | null | undefined;
}

export type ResumeResult = { kind: "ready" } | { kind: "step"; step: number } | { kind: "unknown" };

const step = (n: number): ResumeResult => ({ kind: "step", step: n });
const UNKNOWN: ResumeResult = { kind: "unknown" };

/**
 * The one resume derivation (UX-003/004): wizard entry, the dashboard
 * Continue-setup card and PlanStep's Continue all land on the first
 * step the saved records do not yet satisfy. Contacts (2) come before
 * your plan (3) so leaving after step 1 never skips them. "Ready" is the
 * truthful finish test (UX-002/008): entitled plan + contacts + main
 * branch complete + menu live with food on it + shop and main branch
 * open and public. Anything short of that resumes at its fixing step;
 * step 8 is where the remaining legs are named with their actions.
 */
export function deriveResumeStep(facts: ResumeFacts): ResumeResult {
  if (facts.hasBusiness === null) return UNKNOWN;
  if (!facts.hasBusiness) return step(1);
  if (facts.store === undefined) return UNKNOWN;
  if (facts.store === null) return step(1);
  // Backend store completeness: a public phone OR WhatsApp number.
  if (!facts.store.phone?.trim() && !facts.store.whatsAppNumber?.trim()) return step(2);
  if (facts.entitled === null) return UNKNOWN;
  if (!facts.entitled) return step(3);
  if (facts.branches === null) return UNKNOWN;
  const branch = mainBranch(facts.branches);
  if (!branch) return step(4);
  // A known-broken address/pin is step 4 even while hours/delivery load.
  if (!branchAddressComplete(branch)) return step(4);
  if (facts.weekly === undefined || facts.delivery === undefined) return UNKNOWN;
  const branchStep = firstIncompleteBranchStep(branch, facts.weekly, facts.delivery);
  if (branchStep !== null) return step(branchStep);
  if (facts.menu === undefined) return UNKNOWN;
  if (facts.menu === null || facts.menu.itemCount === 0) return step(7);
  const ready =
    facts.menu.isPublished &&
    lifecycleState(facts.store.status) === "active" &&
    facts.store.isPublic === true &&
    lifecycleState(branch.status) === "active";
  return ready ? { kind: "ready" } : step(8);
}

export type FinishLegId = "plan" | "contacts" | "branch" | "menu" | "open";

export interface FinishLeg {
  id: FinishLegId;
  ok: boolean;
  /** Plain words for what this leg is and, when missing, what to do. */
  title: string;
  detail: string;
  /** Wizard step that fixes this leg, when one exists. */
  fixStep: number | null;
  actionLabel: string | null;
  /** The read behind this leg failed: neither done nor missing may be
   *  claimed — the UI offers a retry, never ready/Open. */
  unknown?: boolean;
}

/**
 * Step 8's per-leg truth (UX-002/008): every leg that must pass before
 * "ready" may be said, each missing leg naming its fixing step. The
 * menu leg distinguishes empty (add food, step 7) from unpublished
 * (put it live — no wizard step publishes an existing menu, so the
 * finish step offers that tap itself; fixStep stays null).
 * Callers pass settled facts; unknown weekly/delivery/menu read as
 * not-yet-proven, never as passed.
 */
export function finishLegs(facts: ResumeFacts): FinishLeg[] {
  const store = facts.store ?? null;
  const branch = mainBranch(facts.branches ?? []);
  const branchSettled = facts.weekly !== undefined && facts.delivery !== undefined;
  const branchStep = !branch
    ? 4
    : !branchAddressComplete(branch)
      ? 4
      : branchSettled
        ? firstIncompleteBranchStep(branch, facts.weekly!, facts.delivery!)
        : null;
  const menu = facts.menu ?? null;
  const menuOk = !!menu && menu.itemCount > 0 && menu.isPublished;
  const openOk =
    !!store &&
    lifecycleState(store.status) === "active" &&
    store.isPublic === true &&
    !!branch &&
    lifecycleState(branch.status) === "active";
  return [
    {
      id: "plan",
      ok: facts.entitled === true,
      title: "Your plan",
      detail:
        facts.entitled === true
          ? "Your plan is on."
          : "Your shop needs a plan that is on before it can open and take orders. If payment is pending, opening waits until it is confirmed; if your plan is still being set up, retry setup or contact support.",
      fixStep: 3,
      actionLabel: "See your plan",
    },
    {
      id: "contacts",
      ok: !!store && (!!store.phone?.trim() || !!store.whatsAppNumber?.trim()),
      title: "Contact numbers",
      detail:
        store && (store.phone?.trim() || store.whatsAppNumber?.trim())
          ? "Customers can reach you."
          : "Customers need a phone or WhatsApp number they can reach.",
      fixStep: 2,
      actionLabel: "Add contact numbers",
    },
    {
      id: "branch",
      ok: !!branch && branchSettled && branchStep === null,
      title: "Your main branch",
      detail: !branch
        ? "Add your main branch — its address and its place on the map."
        : branchStep === 4
          ? "Your main branch still needs its full address and its place on the map."
          : branchStep === 5
            ? "Your main branch still needs opening hours."
            : branchStep === 6
              ? "Your main branch still needs a way for customers to order."
              : branchSettled
                ? "Address, map pin, hours and ordering ways are set."
                : "We could not check your branch hours and ordering ways just now.",
      fixStep: branchStep,
      actionLabel:
        branch && branchAddressComplete(branch) && !branchSettled
          ? "Try again"
          : branchStep === 5
            ? "Set opening hours"
            : branchStep === 6
              ? "Set ways to order"
              : "Finish branch details",
      unknown: !!branch && branchAddressComplete(branch) && !branchSettled,
    },
    {
      id: "menu",
      ok: menuOk,
      title: "Your menu",
      detail: menuOk
        ? "Your menu is live with food customers can order."
        : facts.menu === undefined
          ? "We could not check your menu just now."
          : !menu || menu.itemCount === 0
            ? "Your menu has no food on it yet — customers would see an empty menu."
            : "Your menu has food on it, but it is not live yet — customers cannot see it.",
      fixStep: facts.menu === undefined ? null : !menu || menu.itemCount === 0 ? 7 : null,
      actionLabel:
        facts.menu === undefined
          ? "Try again"
          : !menu || menu.itemCount === 0
            ? "Add your first food"
            : "Put menu live",
      unknown: facts.menu === undefined,
    },
    {
      id: "open",
      ok: openOk,
      title: "Shop open to customers",
      detail: openOk
        ? "Your shop and main branch are open, and customers can see you online."
        : isSuspended(store?.status) || isSuspended(branch?.status)
          ? "Your shop is paused (suspended), so customers cannot order. When every step above is done, press Open my shop to turn it back on."
          : "Your shop is not open to customers yet. Open it when every step above is done.",
      fixStep: null,
      actionLabel: "Open my shop",
    },
  ];
}

/** Ready means every leg passes — the only state Step 8 may call ready
 *  and the dashboard may stop showing Continue setup for. */
export function isReady(facts: ResumeFacts): boolean {
  return deriveResumeStep(facts).kind === "ready";
}

/**
 * OB-03: map the backend's derived readiness to a wizard step. The
 * backend is the authority when it answers for THIS business in tenant
 * scope — the wizard then stops re-deriving completeness from module
 * reads (the drift OB-03 exists to remove). Anything else (older
 * backend, branch-partial scope, a different tenant, an unknown
 * nextStep) returns null and the caller falls back to deriveResumeStep.
 */
const READINESS_STEP: Record<string, number> = {
  "business.created": 1,
  "store.created": 1,
  "store.contact": 2,
  "plan.entitled": 3,
  "branch.exists": 4,
  "branch.address": 4,
  "branch.pin": 4,
  "branch.contact": 4,
  "branch.hours": 5,
  "branch.channel": 6,
  "branch.delivery_coverage": 6,
  "branch.payment_method": 6,
  "menu.category": 7,
  "menu.sellable_item": 7,
  "menu.published": 8,
  "store.active": 8,
  "branch.active": 8,
  "storefront.visible": 8,
};

export interface ReadinessOptions {
  /**
   * The caller knows the plan leg is satisfied even though backend
   * readiness reports it missing — the restricted state (plan on,
   * normal work held by an unpaid upgrade bill). Restricted must
   * not trigger the setup story: the plan leg is skipped and resume
   * follows the next genuinely missing leg, or ready when none is
   * (real-stack D1, 2026-12-28).
   */
  planLegSatisfied?: boolean;
}

/** The requirement resume should name as the next task, honouring a
 *  caller-known satisfied plan leg. Null when readiness names none. */
export function readinessNextRequirement(
  readiness: OnboardingReadiness | null | undefined,
  options: ReadinessOptions = {},
) {
  if (!readiness) return null;
  if (options.planLegSatisfied && readiness.nextStep === "plan.entitled") {
    return (
      readiness.requirements.find(
        (r) =>
          r.key !== "plan.entitled" &&
          READINESS_STEP[r.key] !== undefined &&
          r.state !== "satisfied" &&
          r.state !== "not_applicable",
      ) ?? null
    );
  }
  return readiness.requirements.find((r) => r.key === readiness.nextStep) ?? null;
}

export function readinessResumeStep(
  readiness: OnboardingReadiness | null | undefined,
  businessId: string | null | undefined,
  options: ReadinessOptions = {},
): ResumeResult | null {
  if (!readiness || readiness.scope !== "tenant") return null;
  // No business yet: readiness describes the account leg only.
  if (!businessId) {
    return readiness.nextStep === "business.created" ? step(1) : null;
  }
  if (readiness.tenantId !== businessId) return null;
  if (options.planLegSatisfied && readiness.nextStep === "plan.entitled") {
    // Skip the plan leg only; every other leg still speaks. With no
    // requirement list to check the rest against, fall back to the
    // local derivation rather than claiming ready on a guess.
    if (readiness.requirements.length === 0) return null;
    const next = readinessNextRequirement(readiness, options);
    return next ? step(READINESS_STEP[next.key]!) : { kind: "ready" };
  }
  if (readiness.nextStep == null) {
    // Setup complete (activation legs satisfied too, or only trading
    // legs remain): land on the finish step, which says ready truthfully.
    return readiness.setupComplete ? { kind: "ready" } : null;
  }
  const mapped = READINESS_STEP[readiness.nextStep];
  return mapped ? step(mapped) : null;
}

/** Suspended lifecycle (store/branch status 2): paused by the owner or
 *  platform — Step 8 must offer reactivation, never loop (MVP-02). */
export function isSuspended(status: string | number | undefined): boolean {
  return status === 2 || status === "Suspended";
}

export interface SetupProgress {
  /** Wizard steps whose legs are all satisfied (saved-record truth,
   *  never "steps before the one on screen"). */
  doneSteps: ReadonlySet<number>;
  /** Completed legs / applicable legs, 0–100. */
  percent: number;
  doneCount: number;
  totalCount: number;
}

const REQUIREMENT_STEP: Record<string, number> = {
  "business.created": 1,
  "store.created": 1,
  "store.contact": 2,
  "plan.entitled": 3,
  "branch.exists": 4,
  "branch.address": 4,
  "branch.pin": 4,
  "branch.contact": 4,
  "branch.hours": 5,
  "branch.channel": 6,
  "branch.delivery_coverage": 6,
  "branch.payment_method": 6,
  "menu.category": 7,
  "menu.sellable_item": 7,
  "menu.published": 8,
  "store.active": 8,
  "branch.active": 8,
  "storefront.visible": 8,
};

/**
 * MVP-03: progress from completed legs, not step number — going Back
 * to step 1 of a nearly-finished shop must not claim "13% done", and
 * landing on step 8 with legs missing must not claim 100%. Backend
 * readiness (OB-03) is the authority when it answers for this
 * business; otherwise the same saved-record facts resume uses.
 * not_applicable legs (e.g. delivery coverage with delivery off) and
 * the account/trading legs never count against setup progress.
 */
export function setupProgress(
  readiness: OnboardingReadiness | null | undefined,
  businessId: string | null | undefined,
  facts: ResumeFacts,
  options: ReadinessOptions = {},
): SetupProgress {
  if (readiness && readiness.scope === "tenant" && (!businessId || readiness.tenantId === businessId)) {
    const legs = readiness.requirements.filter(
      (r) => REQUIREMENT_STEP[r.key] !== undefined && r.state !== "not_applicable",
    );
    if (legs.length > 0) {
      // Restricted: the plan leg counts done (plan is on) even when
      // readiness reports it missing — see ReadinessOptions.
      const legDone = (r: (typeof legs)[number]) =>
        r.state === "satisfied" ||
        (options.planLegSatisfied === true && r.key === "plan.entitled");
      const done = legs.filter(legDone);
      const byStep = new Map<number, boolean>();
      for (const leg of legs) {
        const stepNo = REQUIREMENT_STEP[leg.key]!;
        byStep.set(stepNo, (byStep.get(stepNo) ?? true) && legDone(leg));
      }
      return {
        doneSteps: new Set([...byStep].filter(([, ok]) => ok).map(([n]) => n)),
        percent: Math.round((done.length / legs.length) * 100),
        doneCount: done.length,
        totalCount: legs.length,
      };
    }
  }
  const branch = mainBranch(facts.branches ?? []);
  const branchStep =
    branch && facts.weekly !== undefined && facts.delivery !== undefined
      ? firstIncompleteBranchStep(branch, facts.weekly, facts.delivery)
      : undefined;
  const stepDone: Record<number, boolean> = {
    1: facts.hasBusiness === true && !!facts.store,
    2: !!facts.store && (!!facts.store.phone?.trim() || !!facts.store.whatsAppNumber?.trim()),
    3: facts.entitled === true,
    4: !!branch && branchAddressComplete(branch),
    5: !!branch && branchStep !== undefined && branchStep !== 4 && branchStep !== 5,
    6: !!branch && branchStep === null,
    7: !!facts.menu && facts.menu.itemCount > 0,
    8:
      !!facts.menu?.isPublished &&
      !!facts.store &&
      lifecycleState(facts.store.status) === "active" &&
      facts.store.isPublic === true &&
      !!branch &&
      lifecycleState(branch.status) === "active",
  };
  const doneSteps = new Set(
    Object.entries(stepDone).filter(([, ok]) => ok).map(([n]) => Number(n)),
  );
  return {
    doneSteps,
    percent: Math.round((doneSteps.size / ONBOARDING_TOTAL_STEPS) * 100),
    doneCount: doneSteps.size,
    totalCount: ONBOARDING_TOTAL_STEPS,
  };
}
