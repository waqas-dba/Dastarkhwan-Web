import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import FeaturesPage from "./FeaturesPage";
import { errText } from "./shared";
import { ApiProblem } from "@/lib/api/problem";
import type { FeatureDto } from "./planContract";

const listFeaturesPageMock = vi.fn();
const listFeaturesMock = vi.fn();
const deleteFeatureMock = vi.fn();

vi.mock("./api", () => ({
  listFeaturesPage: (...args: unknown[]) => listFeaturesPageMock(...args),
  listFeatures: (...args: unknown[]) => listFeaturesMock(...args),
  listKnownEntitlementKeys: () =>
    Promise.resolve([
      { key: "ordering.delivery", type: 0, purpose: "Home delivery.", group: "Ordering" },
      { key: "store.max_branches", type: 1, purpose: "Branches allowed.", group: "Store" },
    ]),
  deleteFeature: (...args: unknown[]) => deleteFeatureMock(...args),
  getFeature: (key: string) => Promise.resolve(key === used.key ? used : unused),
  setFeatureActive: vi.fn(),
  createFeature: vi.fn(),
  updateFeature: vi.fn(),
}));

vi.mock("./platformAccess", () => ({
  P: { subscriptionsManage: "platform.subscriptions.manage" },
  usePlatformAccess: () => ({ can: () => true }),
}));

const used: FeatureDto = {
  key: "ordering.delivery", name: "Delivery ordering", type: 0,
  publiclyDisplayed: true, unlimitedAllowed: false, active: true, mandatory: false,
  planUsageCount: 2,
  planUsage: [
    { planId: "1", code: "STARTER", name: "Starter" },
    { planId: "2", code: "GROWTH", name: "Growth" },
  ],
  overrideUsageCount: 1,
  isKnownKey: true,
};
const unused: FeatureDto = {
  key: "loyalty.points", name: "Points", type: 1,
  publiclyDisplayed: false, unlimitedAllowed: false, active: true, mandatory: false,
  planUsageCount: 0, planUsage: [], overrideUsageCount: 0, isKnownKey: false,
};

function wrap() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <FeaturesPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  listFeaturesPageMock.mockReset();
  listFeaturesMock.mockReset();
  deleteFeatureMock.mockReset();
  listFeaturesPageMock.mockResolvedValue({
    items: [used, unused], totalCount: 42, page: 1, pageSize: 20,
  });
  listFeaturesMock.mockResolvedValue({ items: [used, unused], totalCount: 2, page: 1, pageSize: 2 });
});

describe("features list usage, delete and paging", () => {
  it("shows usage with plan names, disables delete while in use, and shows the total/pager", async () => {
    wrap();
    expect(await screen.findByText(/Used by 2 plans: Starter, Growth · 1 shop override/)).toBeTruthy();
    expect(screen.getByText(/Not used by any plan/)).toBeTruthy();
    expect(screen.getByText(/Custom key — display only, system does not read it/)).toBeTruthy();
    expect(screen.getByText(/Showing 1–20 of 42 features/)).toBeTruthy();

    const deleteButtons = screen.getAllByRole("button", { name: /Delete/ }) as HTMLButtonElement[];
    expect(deleteButtons[0]?.disabled).toBe(true); // in use
    expect(deleteButtons[1]?.disabled).toBe(false); // unused
    expect(screen.getByText(/Delete is off while it is in use/)).toBeTruthy();
  });

  it("deletes an unused feature after a confirm that shows its usage", async () => {
    deleteFeatureMock.mockResolvedValue(true);
    wrap();
    const deleteButtons = await screen.findAllByRole("button", { name: /Delete/ });
    fireEvent.click(deleteButtons[1]!);
    expect(await screen.findByText(/Delete Points\?/)).toBeTruthy();
    // Usage is repeated inside the confirm, not just on the row.
    expect(screen.getAllByText(/Not used by any plan/).length).toBeGreaterThanOrEqual(2);
    fireEvent.click(screen.getByRole("button", { name: /Delete feature/ }));
    await waitFor(() => expect(deleteFeatureMock).toHaveBeenCalledWith("loyalty.points"));
    expect(await screen.findByText(/Feature loyalty\.points deleted/)).toBeTruthy();
  });

  it("surfaces the backend detail when delete is refused as in use", async () => {
    deleteFeatureMock.mockRejectedValue(
      new ApiProblem(409, "subscription.feature_in_use", "Still used by plan Growth and 1 shop override."),
    );
    wrap();
    const deleteButtons = await screen.findAllByRole("button", { name: /Delete/ });
    fireEvent.click(deleteButtons[1]!);
    fireEvent.click(await screen.findByRole("button", { name: /Delete feature/ }));
    expect(await screen.findByText(/Still used by plan Growth/)).toBeTruthy();
  });

  it("search goes to the server (debounced) instead of filtering the page", async () => {
    wrap();
    await screen.findByText(/Delivery ordering/);
    fireEvent.change(screen.getByLabelText(/Search features/), { target: { value: "delivery" } });
    await waitFor(
      () =>
        expect(listFeaturesPageMock).toHaveBeenCalledWith(
          expect.objectContaining({ page: 1, search: "delivery" }),
        ),
      { timeout: 2000 },
    );
  });
});

describe("backend detail surfacing", () => {
  it("mandatory/invalid-override details are shown verbatim, not replaced with a generic line", () => {
    expect(
      errText(new ApiProblem(409, "subscription.mandatory_feature_missing", "Branches is required; a limit of 0 does not count.")),
    ).toMatch(/0 does not count/);
    expect(
      errText(new ApiProblem(400, "subscription.invalid_override", "Override for Branches is 0; 0 does not count as included.")),
    ).toMatch(/0 does not count/);
  });
});
