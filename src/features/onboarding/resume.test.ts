import { describe, expect, it } from "vitest";
import { firstIncompleteBranchStep } from "./resume";
import type { BranchDto, DayHours } from "@/features/store-admin/api";
import type { DeliverySettings } from "@/features/delivery/api";

function branch(extra: Partial<BranchDto> = {}): BranchDto {
  return {
    id: "b1",
    name: "Main Branch",
    code: "main",
    isMain: true,
    address: { province: "Punjab", district: "Lahore", city: "Lahore", street: "Main Road" },
    latitude: 31.5,
    longitude: 74.3,
    timezone: "Asia/Karachi",
    dineInEnabled: false,
    takeawayEnabled: true,
    whatsAppOrderingEnabled: false,
    status: "Draft",
    cashAtCounterEnabled: true,
    cashOnDeliveryEnabled: false,
    manualTransferEnabled: false,
    tableSessionLifetimeHours: 4,
    ...extra,
  };
}

function delivery(extra: Partial<DeliverySettings> = {}): DeliverySettings {
  return {
    branchId: "b1",
    enabled: false,
    deliveryFeeAmount: 0,
    deliveryRadiusKm: null,
    deliveryAreaType: "radius",
    deliveryPolygon: null,
    branchLatitude: 31.5,
    branchLongitude: 74.3,
    ...extra,
  };
}

const hours: DayHours[] = [0, 1, 2, 3, 4, 5, 6].map((day) => ({
  day,
  intervals: [{ opensAt: "09:00:00", closesAt: "23:00:00" }],
}));
const noHours: DayHours[] = [0, 1, 2, 3, 4, 5, 6].map((day) => ({ day, intervals: [] }));

describe("firstIncompleteBranchStep (onboarding resume)", () => {
  it("complete branch resumes past the branch steps", () => {
    expect(firstIncompleteBranchStep(branch(), hours, delivery())).toBeNull();
  });

  it("channels never saved resumes at step 6, not the first-item step", () => {
    expect(
      firstIncompleteBranchStep(branch({ takeawayEnabled: false }), hours, delivery()),
    ).toBe(6);
  });

  it("hours never saved resumes at step 5", () => {
    expect(firstIncompleteBranchStep(branch(), noHours, delivery())).toBe(5);
    expect(firstIncompleteBranchStep(branch(), [], delivery())).toBe(5);
  });

  it("missing pin or address resumes at step 4 before hours/channels", () => {
    expect(firstIncompleteBranchStep(branch({ latitude: null }), noHours, delivery())).toBe(4);
    expect(
      firstIncompleteBranchStep(branch({ address: { city: "Lahore" } }), hours, delivery()),
    ).toBe(4);
  });

  it("delivery on without a distance resumes at step 6; polygon area satisfies it", () => {
    expect(
      firstIncompleteBranchStep(branch(), hours, delivery({ enabled: true })),
    ).toBe(6);
    expect(
      firstIncompleteBranchStep(
        branch(),
        hours,
        delivery({ enabled: true, deliveryRadiusKm: 5 }),
      ),
    ).toBeNull();
    expect(
      firstIncompleteBranchStep(
        branch(),
        hours,
        delivery({ enabled: true, deliveryAreaType: "polygon" }),
      ),
    ).toBeNull();
  });

  it("unknown delivery settings (null) resume at step 6, never silently past it", () => {
    expect(firstIncompleteBranchStep(branch(), hours, null)).toBe(6);
  });

  it("unknown hours (null) does not block on step 5 — caller waits for the answer", () => {
    expect(firstIncompleteBranchStep(branch(), null, delivery())).toBeNull();
  });
});

import {
  deriveResumeStep,
  finishLegs,
  mainBranch,
  type ResumeFacts,
} from "./resume";

const completeBranch = () => branch({ takeawayEnabled: true, status: "Active" });
const readyFacts = (extra: Partial<ResumeFacts> = {}): ResumeFacts => ({
  hasBusiness: true,
  store: { phone: "0300 1234567", whatsAppNumber: null, status: "Active", isPublic: true },
  entitled: true,
  branches: [completeBranch()],
  weekly: hours,
  delivery: delivery(),
  menu: { itemCount: 3, isPublished: true },
  ...extra,
});

describe("deriveResumeStep (one derivation for wizard + dashboard, UX-003/004)", () => {
  it("ready only when every leg passes", () => {
    expect(deriveResumeStep(readyFacts())).toEqual({ kind: "ready" });
  });

  it("stopping at each step resumes at that step", () => {
    expect(deriveResumeStep(readyFacts({ hasBusiness: false }))).toEqual({ kind: "step", step: 1 });
    expect(deriveResumeStep(readyFacts({ store: null }))).toEqual({ kind: "step", step: 1 });
    // Contacts before plan: leaving after step 1 never skips step 2,
    // even when no plan is chosen yet.
    expect(
      deriveResumeStep(
        readyFacts({
          store: { phone: null, whatsAppNumber: null, status: "Draft", isPublic: true },
          entitled: false,
        }),
      ),
    ).toEqual({ kind: "step", step: 2 });
    expect(deriveResumeStep(readyFacts({ entitled: false }))).toEqual({ kind: "step", step: 3 });
    expect(deriveResumeStep(readyFacts({ branches: [] }))).toEqual({ kind: "step", step: 4 });
    expect(deriveResumeStep(readyFacts({ weekly: noHours }))).toEqual({ kind: "step", step: 5 });
    expect(
      deriveResumeStep(readyFacts({ branches: [branch({ takeawayEnabled: false })] })),
    ).toEqual({ kind: "step", step: 6 });
    expect(deriveResumeStep(readyFacts({ menu: { itemCount: 0, isPublished: false } }))).toEqual({
      kind: "step",
      step: 7,
    });
    expect(deriveResumeStep(readyFacts({ menu: null }))).toEqual({ kind: "step", step: 7 });
    // Food on the menu but not live, or shop not open yet: finish step.
    expect(deriveResumeStep(readyFacts({ menu: { itemCount: 1, isPublished: false } }))).toEqual({
      kind: "step",
      step: 8,
    });
    expect(
      deriveResumeStep(
        readyFacts({
          store: { phone: "0300 1234567", whatsAppNumber: null, status: "Draft", isPublic: true },
        }),
      ),
    ).toEqual({ kind: "step", step: 8 });
  });

  it("an ended plan is never ready, even with an open shop and live menu", () => {
    expect(deriveResumeStep(readyFacts({ entitled: false }))).toEqual({ kind: "step", step: 3 });
  });

  it("unknown reads wait instead of guessing a step", () => {
    expect(deriveResumeStep(readyFacts({ entitled: null }))).toEqual({ kind: "unknown" });
    expect(deriveResumeStep(readyFacts({ store: undefined }))).toEqual({ kind: "unknown" });
    expect(deriveResumeStep(readyFacts({ weekly: undefined }))).toEqual({ kind: "unknown" });
    expect(deriveResumeStep(readyFacts({ menu: undefined }))).toEqual({ kind: "unknown" });
  });

  it("uses the main branch, not branches[0]", () => {
    const other = branch({ id: "b2", isMain: false, latitude: null, status: "Draft" });
    const main = completeBranch();
    expect(mainBranch([other, main])?.id).toBe("b1");
    expect(deriveResumeStep(readyFacts({ branches: [other, main] }))).toEqual({ kind: "ready" });
    // And when the main branch is the incomplete one, it decides.
    expect(
      deriveResumeStep(readyFacts({ branches: [branch({ id: "b2", isMain: false }), branch({ latitude: null })] })),
    ).toEqual({ kind: "step", step: 4 });
  });

  it("PlanStep Continue with delivery known does not loop to step 6 (UX-038)", () => {
    const facts = readyFacts({
      delivery: delivery({ enabled: true, deliveryRadiusKm: 5 }),
      menu: { itemCount: 0, isPublished: false },
    });
    expect(deriveResumeStep(facts)).toEqual({ kind: "step", step: 7 });
  });
});

describe("finishLegs (truthful Step 8, UX-002/008)", () => {
  it("empty menu: menu leg fails with the step-7 action, open leg not ready", () => {
    const legs = finishLegs(readyFacts({ menu: { itemCount: 0, isPublished: false } }));
    const menu = legs.find((l) => l.id === "menu")!;
    expect(menu.ok).toBe(false);
    expect(menu.fixStep).toBe(7);
    expect(menu.actionLabel).toBe("Add your first food");
    expect(legs.every((l) => l.ok)).toBe(false);
  });

  it("unpublished menu: put-live action, no wizard step", () => {
    const legs = finishLegs(readyFacts({ menu: { itemCount: 2, isPublished: false } }));
    const menu = legs.find((l) => l.id === "menu")!;
    expect(menu.ok).toBe(false);
    expect(menu.fixStep).toBeNull();
    expect(menu.actionLabel).toBe("Put menu live");
  });

  it("active but not public: open leg fails with the Open action", () => {
    const legs = finishLegs(
      readyFacts({
        store: { phone: "0300 1234567", whatsAppNumber: null, status: "Active", isPublic: false },
      }),
    );
    const open = legs.find((l) => l.id === "open")!;
    expect(open.ok).toBe(false);
    expect(open.actionLabel).toBe("Open my shop");
    expect(legs.filter((l) => l.id !== "open").every((l) => l.ok)).toBe(true);
  });

  it("ended plan and missing contacts each name their fixing step", () => {
    const legs = finishLegs(
      readyFacts({
        entitled: false,
        store: { phone: null, whatsAppNumber: null, status: "Active", isPublic: true },
      }),
    );
    expect(legs.find((l) => l.id === "plan")).toMatchObject({ ok: false, fixStep: 3 });
    expect(legs.find((l) => l.id === "contacts")).toMatchObject({ ok: false, fixStep: 2 });
  });
});

describe("finishLegs unknown reads (MF1)", () => {
  it("unreadable menu is unknown with retry, never empty-menu fact", () => {
    const legs = finishLegs(readyFacts({ menu: undefined }));
    const menu = legs.find((l) => l.id === "menu")!;
    expect(menu.ok).toBe(false);
    expect(menu.unknown).toBe(true);
    expect(menu.actionLabel).toBe("Try again");
    expect(menu.detail).toMatch(/could not check/);
  });

  it("unreadable hours/delivery is unknown branch leg with retry", () => {
    for (const facts of [
      readyFacts({ weekly: undefined }),
      readyFacts({ delivery: undefined }),
    ]) {
      const branchLeg = finishLegs(facts).find((l) => l.id === "branch")!;
      expect(branchLeg.ok).toBe(false);
      expect(branchLeg.unknown).toBe(true);
      expect(branchLeg.actionLabel).toBe("Try again");
      expect(branchLeg.fixStep).toBeNull();
    }
  });
});

import { readinessResumeStep } from "./resume";
import type { OnboardingReadiness } from "./api";

describe("readinessResumeStep (OB-03 backend-derived resume)", () => {
  const readiness = (extra: Partial<OnboardingReadiness> = {}): OnboardingReadiness => ({
    tenantId: "t1",
    tenantStatus: "Active",
    scope: "tenant",
    setupComplete: false,
    tradingNow: false,
    nextStep: "store.created",
    requirements: [],
    warnings: [],
    plan: null,
    branches: [],
    ...extra,
  });

  it("maps nextStep to the wizard step", () => {
    expect(readinessResumeStep(readiness(), "t1")).toEqual({ kind: "step", step: 1 });
    expect(readinessResumeStep(readiness({ nextStep: "plan.entitled" }), "t1"))
      .toEqual({ kind: "step", step: 3 });
    expect(readinessResumeStep(readiness({ nextStep: "branch.hours" }), "t1"))
      .toEqual({ kind: "step", step: 5 });
    expect(readinessResumeStep(readiness({ nextStep: "menu.published" }), "t1"))
      .toEqual({ kind: "step", step: 8 });
  });

  it("setup complete with no next step is ready", () => {
    expect(readinessResumeStep(
      readiness({ nextStep: null, setupComplete: true, tradingNow: false }), "t1"))
      .toEqual({ kind: "ready" });
  });

  it("falls back (null) for absent, partial-scope, or foreign-tenant readiness", () => {
    expect(readinessResumeStep(null, "t1")).toBeNull();
    expect(readinessResumeStep(undefined, "t1")).toBeNull();
    expect(readinessResumeStep(readiness({ scope: "branch_partial" }), "t1")).toBeNull();
    expect(readinessResumeStep(readiness(), "other-tenant")).toBeNull();
    expect(readinessResumeStep(readiness({ nextStep: "something.new" }), "t1")).toBeNull();
  });

  it("D1: plan leg satisfied (restricted) skips step 3 — ready when nothing else missing", () => {
    const req = (key: string, state: string) => ({ key, state, label: key, missingCodes: [] });
    const restricted = readiness({
      nextStep: "plan.entitled",
      requirements: [
        req("store.contact", "satisfied"),
        req("plan.entitled", "missing"),
        req("branch.exists", "satisfied"),
        req("menu.published", "satisfied"),
        req("store.active", "satisfied"),
      ],
    });
    expect(readinessResumeStep(restricted, "t1", { planLegSatisfied: true })).toEqual({
      kind: "ready",
    });
    // Without the caller fact the plan leg still speaks (unpaid etc.).
    expect(readinessResumeStep(restricted, "t1")).toEqual({ kind: "step", step: 3 });
  });

  it("D1: plan leg satisfied still lands on the next genuinely missing leg", () => {
    const req = (key: string, state: string) => ({ key, state, label: key, missingCodes: [] });
    const restricted = readiness({
      nextStep: "plan.entitled",
      requirements: [
        req("plan.entitled", "missing"),
        req("branch.hours", "missing"),
        req("menu.published", "missing"),
      ],
    });
    expect(readinessResumeStep(restricted, "t1", { planLegSatisfied: true })).toEqual({
      kind: "step",
      step: 5,
    });
  });

  it("D1: plan leg satisfied with no requirement list falls back, never claims ready", () => {
    expect(
      readinessResumeStep(readiness({ nextStep: "plan.entitled" }), "t1", {
        planLegSatisfied: true,
      }),
    ).toBeNull();
  });

  it("no business yet lands on step 1", () => {
    expect(readinessResumeStep(
      readiness({ tenantId: null, nextStep: "business.created" }), undefined))
      .toEqual({ kind: "step", step: 1 });
  });
});

import { isSuspended, setupProgress } from "./resume";

describe("setupProgress (MVP-03: completed legs, not step number)", () => {
  const facts = (extra: Partial<ResumeFacts> = {}): ResumeFacts => ({
    hasBusiness: true,
    store: { phone: "0300", whatsAppNumber: null, status: "Draft", isPublic: false },
    entitled: true,
    branches: [],
    weekly: undefined,
    delivery: undefined,
    menu: undefined,
    ...extra,
  });
  const readiness = (requirements: OnboardingReadiness["requirements"]): OnboardingReadiness => ({
    tenantId: "t1",
    scope: "tenant",
    setupComplete: false,
    nextStep: "branch.exists",
    requirements,
    warnings: [],
    branches: [],
  });
  const req = (key: string, state: string) => ({ key, state, label: key, missingCodes: [] });

  it("counts satisfied readiness legs, ignoring not-applicable and trading legs", () => {
    const p = setupProgress(
      readiness([
        req("account.verified", "satisfied"),
        req("business.created", "satisfied"),
        req("store.created", "satisfied"),
        req("store.contact", "satisfied"),
        req("plan.entitled", "satisfied"),
        req("branch.exists", "missing"),
        req("branch.delivery_coverage", "not_applicable"),
        req("ordering.eligible", "missing"),
      ]),
      "t1",
      facts(),
    );
    expect(p.doneCount).toBe(4);
    expect(p.totalCount).toBe(5);
    expect(p.percent).toBe(80);
    expect([...p.doneSteps].sort()).toEqual([1, 2, 3]);
  });

  it("falls back to saved-record facts without readiness", () => {
    const p = setupProgress(null, "t1", facts());
    expect([...p.doneSteps].sort()).toEqual([1, 2, 3]);
    expect(p.percent).toBe(38);
  });

  it("D1: restricted counts the plan leg done in progress", () => {
    const p = setupProgress(
      readiness([
        req("store.contact", "satisfied"),
        req("plan.entitled", "missing"),
        req("branch.exists", "satisfied"),
      ]),
      "t1",
      facts(),
      { planLegSatisfied: true },
    );
    expect(p.doneCount).toBe(3);
    expect(p.percent).toBe(100);
    expect([...p.doneSteps].sort()).toEqual([2, 3, 4]);
  });

  it("foreign-tenant readiness never drives progress", () => {
    const p = setupProgress(
      readiness([req("business.created", "satisfied")]),
      "other",
      facts({ hasBusiness: false, store: null, entitled: false }),
    );
    expect(p.doneCount).toBe(0);
  });
});

describe("isSuspended (MVP-02 Step 8 exit)", () => {
  it("recognizes suspended store/branch in both enum forms", () => {
    expect(isSuspended(2)).toBe(true);
    expect(isSuspended("Suspended")).toBe(true);
    expect(isSuspended(1)).toBe(false);
    expect(isSuspended("Draft")).toBe(false);
    expect(isSuspended(undefined)).toBe(false);
  });
});
