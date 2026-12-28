/**
 * BILL-09 plan-wizard commission field tests. The platform API is
 * MOCKED at the ./api boundary — these prove the wizard round-trips the
 * stored draft rate (absent ≠ null, BILL-03 SoD) and gates the field
 * without platform.commission.manage, never the real backend.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PlanWizard } from "./PlansPage";
import {
  createPlanBody,
  emptyPlanForm,
  formFromPlan,
  updateDraftBody,
  type PlanDto,
} from "./planContract";

const createPlanMock = vi.fn();
const updatePlanDraftMock = vi.fn();
vi.mock("./api", () => ({
  createPlan: (...args: unknown[]) => createPlanMock(...args),
  updatePlanDraft: (...args: unknown[]) => updatePlanDraftMock(...args),
  createPlanDraft: vi.fn(),
  listFeatures: vi.fn(),
  listPlanVersions: vi.fn(),
  listPlans: vi.fn(),
  listPlansPage: vi.fn(),
  publishPlan: vi.fn(),
  listPlanPinnedCounts: vi.fn(async () => []),
  setPlanStatus: vi.fn(),
  createFeature: vi.fn(),
  updateFeature: vi.fn(),
  listKnownEntitlementKeys: vi.fn(async () => []),
  setFeatureActive: vi.fn(),
}));

function wrap(ui: React.ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>,
  );
}

function planWithDraft(commission: number | null | "absent"): PlanDto {
  const draft: Record<string, unknown> = {
    id: "v2", versionNumber: 2, name: "Growth", status: "Draft",
    monthlyPrice: 2999, annualPrice: 29990, currency: "PKR",
    trialDays: 14, gracePeriodDays: 7, entitlements: [],
  };
  if (commission !== "absent") draft.commissionRatePercent = commission;
  return {
    id: "plan1", code: "GROWTH", name: "Growth", visibility: "Public",
    status: "Published", displayOrder: 0, recommended: false,
    monthlyPrice: 2999, annualPrice: 29990, currency: "PKR",
    trialDays: 14, gracePeriodDays: 7, entitlements: [],
    commissionRatePercent: 5,
    draftVersion: draft as PlanDto["draftVersion"],
  };
}

function renderEdit(plan: PlanDto, canCommission: boolean) {
  return wrap(
    <PlanWizard
      mode={{ kind: "edit", plan }}
      features={[]}
      featuresLoading={false}
      onClose={vi.fn()}
      onDone={vi.fn()}
      canCommission={canCommission}
    />,
  );
}

function goToPricing() {
  fireEvent.click(screen.getByRole("button", { name: /Next: Price/ }));
}

beforeEach(() => {
  createPlanMock.mockReset();
  updatePlanDraftMock.mockReset();
  updatePlanDraftMock.mockResolvedValue(planWithDraft(3));
  createPlanMock.mockResolvedValue(planWithDraft(null));
});

describe("plan contract absent-vs-null (BILL-03)", () => {
  it("round-trips a stored draft rate, including explicit 0 and null", () => {
    for (const value of [3, 0, null] as const) {
      const form = formFromPlan(planWithDraft(value));
      expect(form.commissionRateKnown).toBe(true);
      expect((updateDraftBody(form, []) as { commissionRatePercent?: unknown }).commissionRatePercent).toBe(value);
    }
  });
  it("omits the field entirely when the draft payload never carried it", () => {
    const form = formFromPlan(planWithDraft("absent"));
    expect(form.commissionRateKnown).toBe(false);
    expect("commissionRatePercent" in updateDraftBody(form, [])).toBe(false);
  });
  it("create sends null for empty and the typed percent otherwise", () => {
    const form = { ...emptyPlanForm(), name: "X", monthlyPrice: "100", annualPrice: "1000" };
    expect(createPlanBody(form, []).commissionRatePercent).toBeNull();
    expect(
      createPlanBody({ ...form, commissionRatePercent: "0" }, []).commissionRatePercent,
    ).toBe(0);
  });
  it("draft value wins over the published projection", () => {
    // Published says 5, draft says 3: the wizard must show/send 3.
    expect(formFromPlan(planWithDraft(3)).commissionRatePercent).toBe("3");
  });
});

describe("wizard commission field", () => {
  it("shows the stored draft rate; saving unchanged resubmits it exactly", async () => {
    renderEdit(planWithDraft(3), true);
    goToPricing();
    const field = screen.getByLabelText(/Commission percent/) as HTMLInputElement;
    expect(field.value).toBe("3");
    expect(field.disabled).toBe(false);
    expect(screen.getAllByText(/Rs 30 on a Rs 1,000 order/).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("button", { name: /Next: Features/ }));
    fireEvent.click(screen.getByRole("button", { name: /Next: Check/ }));
    expect(screen.getByText(/3% on each completed order/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Save draft/ }));
    await waitFor(() => expect(updatePlanDraftMock).toHaveBeenCalledTimes(1));
    expect(updatePlanDraftMock.mock.calls[0]![1].commissionRatePercent).toBe(3);
  });

  it("without the commission key the field is disabled with the reason, value kept", async () => {
    renderEdit(planWithDraft(3), false);
    goToPricing();
    const field = screen.getByLabelText(/Commission percent/) as HTMLInputElement;
    expect(field.value).toBe("3");
    expect(field.disabled).toBe(true);
    expect(screen.getByText(/needs the commission permission/)).toBeTruthy();
    // Whole-form save still works and round-trips the stored rate.
    fireEvent.click(screen.getByRole("button", { name: /Next: Features/ }));
    fireEvent.click(screen.getByRole("button", { name: /Next: Check/ }));
    fireEvent.click(screen.getByRole("button", { name: /Save draft/ }));
    await waitFor(() => expect(updatePlanDraftMock).toHaveBeenCalledTimes(1));
    expect(updatePlanDraftMock.mock.calls[0]![1].commissionRatePercent).toBe(3);
  });

  it("empty vs 0 copy is explicit; changing warns shops move at renewal", () => {
    renderEdit(planWithDraft(null), true);
    goToPricing();
    expect(screen.getByText(/Empty is not 0%/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/Commission percent/), {
      target: { value: "0" },
    });
    expect(screen.getByText(/0% means free/)).toBeTruthy();
    expect(screen.getByText(/move to it only at renewal, not today/)).toBeTruthy();
  });

  it("rate field accepts 3-4dp natively: step 0.0001, 2.555 and 0.0001 valid (BILL-12 P2-1)", () => {
    renderEdit(planWithDraft(null), true);
    goToPricing();
    const field = screen.getByLabelText(/Commission percent/) as HTMLInputElement;
    expect(field.step).toBe("0.0001");
    fireEvent.change(field, { target: { value: "2.555" } });
    expect(field.validity.stepMismatch).toBe(false);
    expect(field.checkValidity()).toBe(true);
    fireEvent.change(field, { target: { value: "0.0001" } });
    expect(field.validity.stepMismatch).toBe(false);
    expect(field.checkValidity()).toBe(true);
  });

  it("0.03 trap warns in the wizard", () => {
    renderEdit(planWithDraft(null), true);
    goToPricing();
    fireEvent.change(screen.getByLabelText(/Commission percent/), {
      target: { value: "0.03" },
    });
    expect(screen.getByText(/Did you mean 3%\?/)).toBeTruthy();
  });
});

describe("wizard unknown draft rate (BILL-09 P2)", () => {
  it("absent field: disabled with explanation, never silently dropped, save omits it", async () => {
    renderEdit(planWithDraft("absent"), true);
    goToPricing();
    const field = screen.getByLabelText(/Commission percent/) as HTMLInputElement;
    expect(field.disabled).toBe(true);
    expect(field.value).toBe("");
    expect(screen.getByText(/was not shown to this screen, so it cannot be changed here/)).toBeTruthy();
    expect(screen.getByText(/does not mean “no plan rate”/)).toBeTruthy();
    expect(screen.queryByText(/Empty is not 0%/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Next: Features/ }));
    fireEvent.click(screen.getByRole("button", { name: /Next: Check/ }));
    expect(screen.getByText(/Saved draft rate not shown — kept exactly as it is/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Save draft/ }));
    await waitFor(() => expect(updatePlanDraftMock).toHaveBeenCalledTimes(1));
    expect("commissionRatePercent" in updatePlanDraftMock.mock.calls[0]![1]).toBe(false);
  });

  it("no draft version at all is also unknown, not empty", () => {
    const plan = planWithDraft(3);
    plan.draftVersion = null;
    const form = formFromPlan(plan);
    expect(form.commissionRateKnown).toBe(false);
    expect("commissionRatePercent" in updateDraftBody(form, [])).toBe(false);
  });
});
