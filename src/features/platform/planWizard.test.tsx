import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { FeatureFormDialog } from "./FeatureFormDialog";
import { PlanWizard } from "./PlansPage";
import type { FeatureDto } from "./planContract";

const createFeatureMock = vi.fn();
const updateFeatureMock = vi.fn();
const knownKeysMock = vi.fn();
const KNOWN_ROWS = [
  { key: "store.max_branches", type: 1, purpose: "How many branches a plan allows.", group: "Store" },
  { key: "store.digital_menu", type: 0, purpose: "Online menu.", group: "Store" },
  { key: "ordering.dine_in", type: 0, purpose: "Order at the table.", group: "Ordering" },
  { key: "ordering.takeaway", type: 0, purpose: "Order ahead.", group: "Ordering" },
  { key: "ordering.whatsapp", type: 0, purpose: "Order on WhatsApp.", group: "Ordering" },
  { key: "ordering.delivery", type: 0, purpose: "Home delivery.", group: "Ordering" },
  { key: "storefront.customization", type: 0, purpose: "Shop page style.", group: "Storefront" },
  { key: "store.custom_domain", type: 0, purpose: "Own web address.", group: "Store" },
  { key: "store.max_employees_per_branch", type: 1, purpose: "Employees per branch allowed.", group: "Store" },
];
vi.mock("./api", () => ({
  createFeature: (...args: unknown[]) => createFeatureMock(...args),
  updateFeature: (...args: unknown[]) => updateFeatureMock(...args),
  listKnownEntitlementKeys: (...args: unknown[]) => knownKeysMock(...args),
  setFeatureActive: vi.fn(),
  createPlan: vi.fn(),
  createPlanDraft: vi.fn(),
  listFeatures: vi.fn(),
  listPlanVersions: vi.fn(),
  listPlans: vi.fn(),
  publishPlan: vi.fn(),
  listPlanPinnedCounts: vi.fn(async () => []),
  setPlanStatus: vi.fn(),
  updatePlanDraft: vi.fn(),
}));

const delivery: FeatureDto = {
  key: "ordering.delivery", name: "Delivery ordering", type: 0,
  publiclyDisplayed: true, unlimitedAllowed: false, active: true, mandatory: true,
};
const branches: FeatureDto = {
  key: "store.max_branches", name: "Branches", type: 1, unit: "branches",
  publiclyDisplayed: true, unlimitedAllowed: true, active: true, mandatory: true,
};

function wrap(ui: React.ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>,
  );
}

function renderWizard(props: Partial<Parameters<typeof PlanWizard>[0]> = {}) {
  return wrap(
    <PlanWizard
      mode={{ kind: "create" }}
      features={[delivery, branches]}
      featuresLoading={false}
      onClose={vi.fn()}
      onDone={vi.fn()}
      {...props}
    />,
  );
}

/** Fill steps 1–2 with valid values and land on Features & limits. */
function goToFeaturesStep() {
  fireEvent.change(screen.getByLabelText(/Plan name/), { target: { value: "Growth" } });
  fireEvent.click(screen.getByRole("button", { name: /Next: Price/ }));
  fireEvent.change(screen.getByLabelText(/Monthly price/), { target: { value: "2999" } });
  fireEvent.change(screen.getByLabelText(/Yearly price/), { target: { value: "29990" } });
  fireEvent.click(screen.getByRole("button", { name: /Next: Features/ }));
}

beforeEach(() => {
  createFeatureMock.mockReset();
  updateFeatureMock.mockReset();
  knownKeysMock.mockReset();
  knownKeysMock.mockResolvedValue(KNOWN_ROWS);
});

describe("plan wizard required-feature blocking", () => {
  it("blocks Next while a required limit is missing or 0, allows 1+", () => {
    renderWizard();
    goToFeaturesStep();
    // Required on/off feature arrives pre-checked and locked on.
    expect(screen.getByText(/Required — always included/)).toBeTruthy();
    const next = screen.getByRole("button", { name: /Next: Check/ }) as HTMLButtonElement;
    expect(next.disabled).toBe(true);
    expect(screen.getByText(/Required feature\(s\) not yet included: Branches/)).toBeTruthy();

    const limit = screen.getByLabelText(/Limit for Branches/);
    fireEvent.change(limit, { target: { value: "0" } });
    expect(next.disabled).toBe(true);
    expect(screen.getByText(/limit of 0 gives shops none of this/)).toBeTruthy();

    fireEvent.change(limit, { target: { value: "2" } });
    expect(next.disabled).toBe(false);
  });

  it("no category, no editable plan code; basics advance on name alone (2026-12-13)", () => {
    renderWizard();
    expect(screen.queryByLabelText(/Category/)).not.toBeInTheDocument();
    // Code is system-generated: read-only words, no textbox to type in.
    expect(screen.queryByLabelText(/Plan code/)).not.toBeInTheDocument();
    expect(screen.getByText(/Generated when you save, from the plan name/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/Plan name/), { target: { value: "Growth" } });
    fireEvent.click(screen.getByRole("button", { name: /Next: Price/ }));
    expect(screen.getByLabelText(/Monthly price/)).toBeTruthy();
  });

  it("existing custom-key feature is display-only in the plan builder, kind shown", () => {
    const custom: FeatureDto = {
      key: "loyalty.points", name: "Points", type: 0, publiclyDisplayed: true,
      unlimitedAllowed: false, active: true, mandatory: false, isKnownKey: false,
    };
    renderWizard({ features: [delivery, branches, custom] });
    goToFeaturesStep();
    expect(screen.getByText(/Custom key — display only/)).toBeTruthy();
    expect(screen.getByText(/system does not read this key/)).toBeTruthy();
    // Kind is shown in plain words for every selectable feature.
    expect(screen.getAllByText("On / off").length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText("Number limit")).toBeTruthy();
    const switches = screen.getAllByRole("switch", { name: /Not included|Included/ }) as HTMLButtonElement[];
    // Delivery (required, locked on) + Points (custom, read-only off).
    expect(switches.some((sw) => sw.disabled)).toBe(true);
    expect(switches.filter((sw) => sw.disabled).length).toBe(2);
  });

  it("blocks Next while features load", () => {
    renderWizard({ features: [], featuresLoading: true });
    goToFeaturesStep();
    expect(screen.getByText(/Loading features/)).toBeTruthy();
    expect((screen.getByRole("button", { name: /Next: Check/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("blocks Next when features fail to load, with a retry", () => {
    const onRetry = vi.fn();
    renderWizard({ features: [], featuresError: true, onRetryFeatures: onRetry });
    goToFeaturesStep();
    expect(screen.getByText(/Features could not be loaded/)).toBeTruthy();
    expect((screen.getByRole("button", { name: /Next: Check/ }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: /Try loading features again/ }));
    expect(onRetry).toHaveBeenCalled();
  });

  it("empty catalogue explains the New feature path instead of reassuring", () => {
    renderWizard({ features: [] });
    goToFeaturesStep();
    expect(screen.getByText(/No features in the catalogue yet/)).toBeTruthy();
    expect(screen.getByText(/Use New feature above/)).toBeTruthy();
    expect(screen.queryByText(/You can still save this plan without features/)).toBeNull();
  });

  it("step pills cannot jump past an invalid step", () => {
    renderWizard();
    fireEvent.click(screen.getByRole("button", { name: /3\. Features/ }));
    // Still on step 1, with its errors shown.
    expect(screen.getByLabelText(/Plan name/)).toBeTruthy();
    expect(screen.getByText(/Plan name is needed/)).toBeTruthy();
  });

  it("asks before discarding typed plan details", () => {
    const onClose = vi.fn();
    renderWizard({ onClose });
    fireEvent.change(screen.getByLabelText(/Plan name/), { target: { value: "Growth" } });
    fireEvent.click(screen.getByRole("button", { name: /Cancel/ }));
    expect(screen.getByText(/Discard this plan\?/)).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /Discard plan details/ }));
    expect(onClose).toHaveBeenCalled();
  });

  it("creates a feature inline and returns to the same wizard step", async () => {
    createFeatureMock.mockResolvedValue({
      key: "ordering.whatsapp", name: "WhatsApp ordering", type: 0,
      publiclyDisplayed: true, unlimitedAllowed: false, active: true, mandatory: true,
    });
    renderWizard();
    goToFeaturesStep();
    fireEvent.click(screen.getByRole("button", { name: /New feature/ }));
    // Picker (from the server catalogue): delivery already exists, WhatsApp is pickable.
    const deliveryBtn = await screen.findByRole("button", { name: /Delivery ordering/ });
    expect((deliveryBtn as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText("Ordering")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /WhatsApp ordering/ }));
    fireEvent.click(screen.getByRole("switch", { name: /Required in every plan/ }));
    fireEvent.click(screen.getByRole("button", { name: /Create feature/ }));

    await waitFor(() =>
      expect(screen.getByText(/Feature "WhatsApp ordering" created/)).toBeTruthy(),
    );
    expect(createFeatureMock).toHaveBeenCalledWith({
      acknowledgeUnknownKey: false,
      feature: expect.objectContaining({ key: "ordering.whatsapp", type: 0, mandatory: true }),
    });
    // Still on the features step of the same wizard.
    expect(screen.getByText(/Switch on what this plan includes/)).toBeTruthy();
    expect(screen.getByText(/Your plan details are unchanged/)).toBeTruthy();
  });
});

describe("plan wizard draft-vs-existing-shops warning (2026-12-24 employee-limit trap)", () => {
  const existingPlan = {
    id: "plan-1", code: "PREMIUM-PLAN-01", name: "Premium Plan 01", description: null,
    visibility: 0, status: 1, displayOrder: 0, recommended: false,
    entitlements: [],
    draftVersion: {
      id: "ver-2", versionNumber: 2, name: "Premium Plan 01", status: 0,
      monthlyPrice: 4999, annualPrice: 49990, currency: "PKR", trialDays: 14, gracePeriodDays: 7,
      entitlements: [
        { featureKey: "ordering.delivery", booleanValue: true, unlimited: false },
        { featureKey: "store.max_branches", numericValue: 3, unlimited: false },
        { featureKey: "store.max_employees_per_branch", numericValue: 5, unlimited: false },
      ],
    },
  };

  it("edit draft: Features step warns existing shops keep current limits until renewal", () => {
    renderWizard({ mode: { kind: "edit", plan: existingPlan } as never });
    fireEvent.click(screen.getByRole("button", { name: /Features & limits/ }));
    expect(screen.getByText(/You are editing a draft/)).toBeTruthy();
    expect(screen.getByText(/keep their current features and limits/)).toBeTruthy();
    expect(screen.getByText(/move to these new terms only at renewal/)).toBeTruthy();
    expect(screen.getByText(/Custom feature overrides for this business/)).toBeTruthy();
    // Check & save repeats it at the publish decision.
    fireEvent.click(screen.getByRole("button", { name: /Next: Check/ }));
    expect(screen.getByText(/keep their current features and limits until renewal/)).toBeTruthy();
    expect(screen.getByText(/Publishing changes what renewals move to/)).toBeTruthy();
    expect(screen.getByText(/does not change the default/)).toBeTruthy();
  });

  it("create: no existing-shops warning (nobody is on a new plan yet)", () => {
    renderWizard();
    goToFeaturesStep();
    expect(screen.queryByText(/You are editing a draft/)).toBeNull();
    expect(screen.queryByText(/Custom feature overrides for this business/)).toBeNull();
  });
});

describe("feature key picker", () => {
  it("picking a known key fills name and locks the kind; existing keys are disabled", async () => {
    wrap(
      <FeatureFormDialog existingFeatures={[delivery]} onClose={vi.fn()} onSaved={vi.fn()} />,
    );
    expect(await screen.findByText(/Already created/)).toBeTruthy();
    // Server purpose and group are shown, not a hand-kept copy.
    expect(screen.getByText(/How many branches a plan allows/)).toBeTruthy();
    expect(screen.getByText("Storefront")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Branches/ }));
    expect((screen.getByLabelText(/^Name/) as HTMLInputElement).value).toBe("Branches");
    const kind = screen.getByLabelText(/^Kind/) as HTMLSelectElement;
    expect(kind.value).toBe("Numeric");
    expect(kind.disabled).toBe(true);
  });

  it("no custom-key creation is offered; only registry keys, by plain name with kind", async () => {
    wrap(
      <FeatureFormDialog existingFeatures={[delivery]} onClose={vi.fn()} onSaved={vi.fn()} />,
    );
    expect(await screen.findByRole("button", { name: /Employees per branch/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Your own web address/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /custom key/i })).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/Feature key/)).not.toBeInTheDocument();
    expect(screen.getAllByText("Number limit").length).toBeGreaterThanOrEqual(2);
    expect(screen.getAllByText("On / off").length).toBeGreaterThanOrEqual(2);
    // Saving without picking cannot create anything.
    fireEvent.click(screen.getByRole("button", { name: /Create feature/ }));
    expect(await screen.findByText(/Pick a feature from the list above first/)).toBeTruthy();
    expect(createFeatureMock).not.toHaveBeenCalled();
  });

  it("server errors render inside the dialog", async () => {
    createFeatureMock.mockRejectedValue(new Error("Key already taken"));
    wrap(
      <FeatureFormDialog existingFeatures={[]} onClose={vi.fn()} onSaved={vi.fn()} />,
    );
    fireEvent.click(await screen.findByRole("button", { name: /Delivery ordering/ }));
    fireEvent.click(screen.getByRole("button", { name: /Create feature/ }));
    await waitFor(() => expect(screen.getByText(/Something went wrong/)).toBeTruthy());
    const dialog = screen.getByRole("dialog", { name: /New feature/ });
    expect(dialog.contains(screen.getByText(/Something went wrong/))).toBe(true);
  });
});

describe("existing custom key (display-only) and wrong-kind edit", () => {
  it("editing an existing custom key labels it display-only and cannot make it required", async () => {
    const custom: FeatureDto = {
      key: "loyalty.points", name: "Points", type: 1, unit: "points",
      publiclyDisplayed: true, unlimitedAllowed: false, active: true,
      mandatory: false, isKnownKey: false,
    };
    wrap(
      <FeatureFormDialog existingFeatures={[custom]} editing={custom} onClose={vi.fn()} onSaved={vi.fn()} />,
    );
    expect(await screen.findByText(/Existing custom key — display only/)).toBeTruthy();
    expect((screen.getByLabelText(/Feature key/) as HTMLInputElement).disabled).toBe(true);
    const mandatory = screen.getByRole("switch", { name: /Required in every plan/ }) as HTMLButtonElement;
    expect(mandatory.disabled).toBe(true);
    expect(screen.getByText(/cannot be made required/)).toBeTruthy();
    // Display facts stay editable so old data does not break.
    expect((screen.getByLabelText(/^Name/) as HTMLInputElement).disabled).toBe(false);
  });

  it("falls back to the labelled built-in copy when the catalogue call fails", async () => {
    knownKeysMock.mockRejectedValue(new Error("down"));
    wrap(<FeatureFormDialog existingFeatures={[]} onClose={vi.fn()} onSaved={vi.fn()} />);
    expect(await screen.findByText(/built-in copy — it may be out of date/)).toBeTruthy();
    expect(screen.getByRole("button", { name: /Branches/ })).toBeTruthy();
  });

  it("legacy wrong-kind feature warns, offers delete, and asserts the expected kind on save", async () => {
    const { ApiProblem } = await import("@/lib/api/problem");
    updateFeatureMock.mockRejectedValue(
      new ApiProblem(409, "subscription.feature_kind_mismatch", "Remove it from plans, delete it, then recreate it."),
    );
    const wrongKind: FeatureDto = { ...branches, type: 0 }; // stored Boolean, system expects Numeric
    const onDeleteRequest = vi.fn();
    wrap(
      <FeatureFormDialog
        existingFeatures={[wrongKind]}
        editing={wrongKind}
        onClose={vi.fn()}
        onSaved={vi.fn()}
        onDeleteRequest={onDeleteRequest}
      />,
    );
    expect(await screen.findByText(/created with the wrong kind/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Save feature/ }));
    expect(await screen.findByText(/cannot be edited/)).toBeTruthy();
    expect(screen.getByText(/Remove it from plans, delete it, then recreate it/)).toBeTruthy();
    expect(updateFeatureMock).toHaveBeenCalledWith(
      "store.max_branches",
      expect.objectContaining({ type: 1 }),
    );
    fireEvent.click(screen.getByRole("button", { name: /Delete this feature instead/ }));
    expect(onDeleteRequest).toHaveBeenCalledWith(wrongKind);
  });
});
