import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { FeatureFormDialog } from "./FeatureFormDialog";
import { PlanWizard } from "./PlansPage";
import type { FeatureDto } from "./planContract";

const createFeatureMock = vi.fn();
vi.mock("./api", () => ({
  createFeature: (...args: unknown[]) => createFeatureMock(...args),
  updateFeature: vi.fn(),
  setFeatureActive: vi.fn(),
  createPlan: vi.fn(),
  createPlanDraft: vi.fn(),
  listFeatures: vi.fn(),
  listPlanVersions: vi.fn(),
  listPlans: vi.fn(),
  publishPlan: vi.fn(),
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
  fireEvent.change(screen.getByLabelText(/Category/), { target: { value: "Restaurant" } });
  fireEvent.click(screen.getByRole("button", { name: /Next: Price/ }));
  fireEvent.change(screen.getByLabelText(/Monthly price/), { target: { value: "2999" } });
  fireEvent.change(screen.getByLabelText(/Yearly price/), { target: { value: "29990" } });
  fireEvent.click(screen.getByRole("button", { name: /Next: Features/ }));
}

beforeEach(() => {
  createFeatureMock.mockReset();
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
    // Picker: delivery already exists, WhatsApp is pickable.
    expect((screen.getByRole("button", { name: /Delivery ordering/ }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: /WhatsApp ordering/ }));
    fireEvent.click(screen.getByRole("switch", { name: /Required in every plan/ }));
    fireEvent.click(screen.getByRole("button", { name: /Create feature/ }));

    await waitFor(() =>
      expect(screen.getByText(/Feature "WhatsApp ordering" created/)).toBeTruthy(),
    );
    expect(createFeatureMock).toHaveBeenCalledWith({
      feature: expect.objectContaining({ key: "ordering.whatsapp", type: 0, mandatory: true }),
    });
    // Still on the features step of the same wizard.
    expect(screen.getByText(/Switch on what this plan includes/)).toBeTruthy();
    expect(screen.getByText(/Your plan details are unchanged/)).toBeTruthy();
  });
});

describe("feature key picker", () => {
  it("picking a known key fills name and locks the kind; existing keys are disabled", () => {
    wrap(
      <FeatureFormDialog existingFeatures={[delivery]} onClose={vi.fn()} onSaved={vi.fn()} />,
    );
    expect(screen.getByText(/Already created/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Branches/ }));
    expect((screen.getByLabelText(/^Name/) as HTMLInputElement).value).toBe("Branches");
    const kind = screen.getByLabelText(/^Kind/) as HTMLSelectElement;
    expect(kind.value).toBe("Numeric");
    expect(kind.disabled).toBe(true);
  });

  it("custom keys warn they do nothing, and duplicates fail live", () => {
    wrap(
      <FeatureFormDialog existingFeatures={[delivery]} onClose={vi.fn()} onSaved={vi.fn()} />,
    );
    fireEvent.click(screen.getByRole("button", { name: /Use a custom key instead/ }));
    const key = screen.getByLabelText(/Feature key/);
    fireEvent.change(key, { target: { value: "loyalty.points" } });
    expect(screen.getByText(/does nothing unless the system reads it/)).toBeTruthy();
    fireEvent.change(key, { target: { value: "ordering.delivery" } });
    expect(screen.getByText(/already exists/)).toBeTruthy();
    // Typing a known key locks its kind too.
    expect((screen.getByLabelText(/^Kind/) as HTMLSelectElement).disabled).toBe(true);
  });

  it("server errors render inside the dialog", async () => {
    createFeatureMock.mockRejectedValue(new Error("Key already taken"));
    wrap(
      <FeatureFormDialog existingFeatures={[]} onClose={vi.fn()} onSaved={vi.fn()} />,
    );
    fireEvent.click(screen.getByRole("button", { name: /Delivery ordering/ }));
    fireEvent.click(screen.getByRole("button", { name: /Create feature/ }));
    await waitFor(() => expect(screen.getByText(/Something went wrong/)).toBeTruthy());
    const dialog = screen.getByRole("dialog", { name: /New feature/ });
    expect(dialog.contains(screen.getByText(/Something went wrong/))).toBe(true);
  });
});
