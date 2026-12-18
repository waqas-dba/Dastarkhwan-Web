import type { BranchDto, DayHours, StoreDto } from "@/features/store-admin/api";
import type { DeliverySettings } from "@/features/delivery/api";
import type { OnboardingReadiness } from "./api";

/** Plain step names, shared by the wizard progress bar and the dashboard
 *  "Continue setup — Step N of 9" card so both always say the same thing. */
export const ONBOARDING_STEP_NAMES = [
  "Your business",
  "Your restaurant",
  "Contact numbers",
  "Choose your plan",
  "Your main branch",
  "Opening hours",
  "Ways to order",
  "Your first food",
  "Open your shop",
] as const;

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
 * Which branch-setup step (5 branch, 6 hours, 7 ordering ways) is the
 * first one the saved records do not yet satisfy — the same completeness
 * legs the backend's store.incomplete gate checks before a branch may
 * open (full address + map pin, opening hours, at least one ordering
 * way, and a delivery distance/area when delivery is on).
 *
 * Resume must land here, not jump straight to the first-item step just
 * because a branch row exists: leaving the wizard at step 7 with the
 * channels never saved used to resume at step 8 and the finish step was
 * then refused store.incomplete for pieces the wizard never re-asked.
 *
 * `weekly` is null while the hours answer is still unknown; callers wait
 * for it (or its error) before deciding, exactly like the menu queries.
 * Returns null when every branch leg is complete.
 */
/** Full address set + map pin — the step-5 completeness leg. */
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
  // (treated as unknown, landing on step 7 where Save re-asks).
  delivery: DeliverySettings | null = null,
): 5 | 6 | 7 | null {
  if (!branchAddressComplete(branch)) return 5;
  if (weekly !== null && !weekly.some((d) => d.intervals.length > 0)) return 6;
  const anyChannel =
    branch.takeawayEnabled ||
    delivery?.enabled === true ||
    branch.dineInEnabled ||
    branch.whatsAppOrderingEnabled;
  if (!anyChannel) return 7;
  if (delivery === null) return 7;
  if (
    delivery.enabled &&
    delivery.deliveryAreaType !== "polygon" &&
    !(delivery.deliveryRadiusKm != null && delivery.deliveryRadiusKm > 0)
  )
    return 7;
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
 *    delivery null = read failed (step 7 re-asks, as before);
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
 * step the saved records do not yet satisfy. Contacts (3) come before
 * plan (4) so leaving after step 2 never skips them. "Ready" is the
 * truthful finish test (UX-002/008): entitled plan + contacts + main
 * branch complete + menu live with food on it + shop and main branch
 * open and public. Anything short of that resumes at its fixing step;
 * step 9 is where the remaining legs are named with their actions.
 */
export function deriveResumeStep(facts: ResumeFacts): ResumeResult {
  if (facts.hasBusiness === null) return UNKNOWN;
  if (!facts.hasBusiness) return step(1);
  if (facts.store === undefined) return UNKNOWN;
  if (facts.store === null) return step(2);
  // Backend store completeness: a public phone OR WhatsApp number.
  if (!facts.store.phone?.trim() && !facts.store.whatsAppNumber?.trim()) return step(3);
  if (facts.entitled === null) return UNKNOWN;
  if (!facts.entitled) return step(4);
  if (facts.branches === null) return UNKNOWN;
  const branch = mainBranch(facts.branches);
  if (!branch) return step(5);
  // A known-broken address/pin is step 5 even while hours/delivery load.
  if (!branchAddressComplete(branch)) return step(5);
  if (facts.weekly === undefined || facts.delivery === undefined) return UNKNOWN;
  const branchStep = firstIncompleteBranchStep(branch, facts.weekly, facts.delivery);
  if (branchStep !== null) return step(branchStep);
  if (facts.menu === undefined) return UNKNOWN;
  if (facts.menu === null || facts.menu.itemCount === 0) return step(8);
  const ready =
    facts.menu.isPublished &&
    lifecycleState(facts.store.status) === "active" &&
    facts.store.isPublic === true &&
    lifecycleState(branch.status) === "active";
  return ready ? { kind: "ready" } : step(9);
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
 * Step 9's per-leg truth (UX-002/008): every leg that must pass before
 * "ready" may be said, each missing leg naming its fixing step. The
 * menu leg distinguishes empty (add food, step 8) from unpublished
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
    ? 5
    : !branchAddressComplete(branch)
      ? 5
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
          : "Your shop needs a plan that is on before it can open and take orders.",
      fixStep: 4,
      actionLabel: "Choose a plan",
    },
    {
      id: "contacts",
      ok: !!store && (!!store.phone?.trim() || !!store.whatsAppNumber?.trim()),
      title: "Contact numbers",
      detail:
        store && (store.phone?.trim() || store.whatsAppNumber?.trim())
          ? "Customers can reach you."
          : "Customers need a phone or WhatsApp number they can reach.",
      fixStep: 3,
      actionLabel: "Add contact numbers",
    },
    {
      id: "branch",
      ok: !!branch && branchSettled && branchStep === null,
      title: "Your main branch",
      detail: !branch
        ? "Add your main branch — its address and its place on the map."
        : branchStep === 5
          ? "Your main branch still needs its full address and its place on the map."
          : branchStep === 6
            ? "Your main branch still needs opening hours."
            : branchStep === 7
              ? "Your main branch still needs a way for customers to order."
              : branchSettled
                ? "Address, map pin, hours and ordering ways are set."
                : "We could not check your branch hours and ordering ways just now.",
      fixStep: branchStep,
      actionLabel:
        branch && branchAddressComplete(branch) && !branchSettled
          ? "Try again"
          : branchStep === 6
            ? "Set opening hours"
            : branchStep === 7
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
      fixStep: facts.menu === undefined ? null : !menu || menu.itemCount === 0 ? 8 : null,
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

/** Ready means every leg passes — the only state Step 9 may call ready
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
  "store.created": 2,
  "store.contact": 3,
  "plan.entitled": 4,
  "branch.exists": 5,
  "branch.address": 5,
  "branch.pin": 5,
  "branch.contact": 5,
  "branch.hours": 6,
  "branch.channel": 7,
  "branch.delivery_coverage": 7,
  "branch.payment_method": 7,
  "menu.category": 8,
  "menu.sellable_item": 8,
  "menu.published": 9,
  "store.active": 9,
  "branch.active": 9,
  "storefront.visible": 9,
};

export function readinessResumeStep(
  readiness: OnboardingReadiness | null | undefined,
  businessId: string | null | undefined,
): ResumeResult | null {
  if (!readiness || readiness.scope !== "tenant") return null;
  // No business yet: readiness describes the account leg only.
  if (!businessId) {
    return readiness.nextStep === "business.created" ? step(1) : null;
  }
  if (readiness.tenantId !== businessId) return null;
  if (readiness.nextStep == null) {
    // Setup complete (activation legs satisfied too, or only trading
    // legs remain): land on the finish step, which says ready truthfully.
    return readiness.setupComplete ? { kind: "ready" } : null;
  }
  const mapped = READINESS_STEP[readiness.nextStep];
  return mapped ? step(mapped) : null;
}

/** Suspended lifecycle (store/branch status 2): paused by the owner or
 *  platform — Step 9 must offer reactivation, never loop (MVP-02). */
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
  "store.created": 2,
  "store.contact": 3,
  "plan.entitled": 4,
  "branch.exists": 5,
  "branch.address": 5,
  "branch.pin": 5,
  "branch.contact": 5,
  "branch.hours": 6,
  "branch.channel": 7,
  "branch.delivery_coverage": 7,
  "branch.payment_method": 7,
  "menu.category": 8,
  "menu.sellable_item": 8,
  "menu.published": 9,
  "store.active": 9,
  "branch.active": 9,
  "storefront.visible": 9,
};

/**
 * MVP-03: progress from completed legs, not step number — going Back
 * to step 2 of a nearly-finished shop must not claim "22% done", and
 * landing on step 9 with legs missing must not claim 100%. Backend
 * readiness (OB-03) is the authority when it answers for this
 * business; otherwise the same saved-record facts resume uses.
 * not_applicable legs (e.g. delivery coverage with delivery off) and
 * the account/trading legs never count against setup progress.
 */
export function setupProgress(
  readiness: OnboardingReadiness | null | undefined,
  businessId: string | null | undefined,
  facts: ResumeFacts,
): SetupProgress {
  if (readiness && readiness.scope === "tenant" && (!businessId || readiness.tenantId === businessId)) {
    const legs = readiness.requirements.filter(
      (r) => REQUIREMENT_STEP[r.key] !== undefined && r.state !== "not_applicable",
    );
    if (legs.length > 0) {
      const done = legs.filter((r) => r.state === "satisfied");
      const byStep = new Map<number, boolean>();
      for (const leg of legs) {
        const stepNo = REQUIREMENT_STEP[leg.key]!;
        byStep.set(stepNo, (byStep.get(stepNo) ?? true) && leg.state === "satisfied");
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
    1: facts.hasBusiness === true,
    2: !!facts.store,
    3: !!facts.store && (!!facts.store.phone?.trim() || !!facts.store.whatsAppNumber?.trim()),
    4: facts.entitled === true,
    5: !!branch && branchAddressComplete(branch),
    6: !!branch && branchStep !== undefined && branchStep !== 5 && branchStep !== 6,
    7: !!branch && branchStep === null,
    8: !!facts.menu && facts.menu.itemCount > 0,
    9:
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
    percent: Math.round((doneSteps.size / 9) * 100),
    doneCount: doneSteps.size,
    totalCount: 9,
  };
}
