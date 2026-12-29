/**
 * FE ROUND 2 contract tests (J-07/J-09): publish completeness
 * (complete explicit values required, no acknowledgement path),
 * pinned-version counts, and the Commercial Terms
 * card. The platform API is MOCKED at the ./api boundary — these prove
 * the UI wiring against the backend contract shapes, never the real
 * backend.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import PlansPage from "./PlansPage";
import CommercialTermsCard from "./CommercialTermsCard";
import type { PlanDto } from "./planContract";

const listPlansPageMock = vi.fn();
const listFeaturesMock = vi.fn();
const listPlanVersionsMock = vi.fn();
const listPlanPinnedCountsMock = vi.fn();
const publishPlanMock = vi.fn();
const getTenantAgreementMock = vi.fn();
const listTenantAgreementHistoryMock = vi.fn();
const recordTenantAgreementMock = vi.fn();
const endTenantAgreementMock = vi.fn();

vi.mock("./api", () => ({
  createPlan: vi.fn(),
  createPlanDraft: vi.fn(),
  listFeatures: (...a: unknown[]) => listFeaturesMock(...a),
  listPlanPinnedCounts: (...a: unknown[]) => listPlanPinnedCountsMock(...a),
  listPlanVersions: (...a: unknown[]) => listPlanVersionsMock(...a),
  listPlans: vi.fn(),
  listPlansPage: (...a: unknown[]) => listPlansPageMock(...a),
  publishPlan: (...a: unknown[]) => publishPlanMock(...a),
  setPlanStatus: vi.fn(),
  updatePlanDraft: vi.fn(),
  createFeature: vi.fn(),
  updateFeature: vi.fn(),
  listKnownEntitlementKeys: vi.fn(async () => []),
  getTenantAgreement: (...a: unknown[]) => getTenantAgreementMock(...a),
  listTenantAgreementHistory: (...a: unknown[]) => listTenantAgreementHistoryMock(...a),
  recordTenantAgreement: (...a: unknown[]) => recordTenantAgreementMock(...a),
  endTenantAgreement: (...a: unknown[]) => endTenantAgreementMock(...a),
  getDefaultPlan: vi.fn(async () => ({
    current: null, eligiblePlans: [], history: [],
    attention: { assignmentFailures: [], planLessTenantCount: 0 },
  })),
  setDefaultPlan: vi.fn(),
}));
vi.mock("./CommissionShared", () => ({
  CommissionRateCard: () => null,
}));

function wrap(ui: React.ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>,
  );
}

const features = [
  { key: "ordering.delivery", name: "Delivery ordering", type: 0, publiclyDisplayed: true, unlimitedAllowed: false, active: true },
  { key: "store.max_branches", name: "Branches", type: 1, unit: "branches", publiclyDisplayed: true, unlimitedAllowed: true, active: true },
];

function planWithIncompleteDraft(): PlanDto {
  return {
    id: "plan1", code: "BASIC", name: "Basic", visibility: 0, status: 1,
    displayOrder: 0, recommended: false, publishedVersionId: "v1",
    publishedVersionNumber: 1, monthlyPrice: 1000, annualPrice: 10000,
    currency: "PKR", trialDays: 14, gracePeriodDays: 7,
    entitlements: [{ featureKey: "ordering.delivery", booleanValue: false, unlimited: false }],
    draftVersion: {
      id: "v2", versionNumber: 2, name: "Basic", status: 0,
      monthlyPrice: 1200, annualPrice: 12000, currency: "PKR",
      trialDays: 14, gracePeriodDays: 7,
      // Explicit off saved; the numeric limit was never set.
      entitlements: [{ featureKey: "ordering.delivery", booleanValue: false, unlimited: false }],
    },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  listPlansPageMock.mockResolvedValue({ items: [planWithIncompleteDraft()], totalCount: 1 });
  listFeaturesMock.mockResolvedValue({ items: features, totalCount: features.length });
  listPlanVersionsMock.mockResolvedValue([
    {
      id: "v1", versionNumber: 1, name: "Basic", status: 1, monthlyPrice: 1000,
      annualPrice: 10000, currency: "PKR", trialDays: 14, gracePeriodDays: 7,
      effectiveAtUtc: "2026-12-01T00:00:00Z",
      entitlements: [{ featureKey: "ordering.delivery", booleanValue: false, unlimited: false }],
    },
    {
      id: "v2", versionNumber: 2, name: "Basic", status: 0, monthlyPrice: 1200,
      annualPrice: 12000, currency: "PKR", trialDays: 14, gracePeriodDays: 7,
      effectiveAtUtc: null, entitlements: [],
    },
  ]);
  listPlanPinnedCountsMock.mockResolvedValue([
    {
      planId: "plan1", planVersionId: "v1", versionNumber: 1, status: 1,
      effectiveAtUtc: "2026-12-01T00:00:00Z", isCurrentEffective: true,
      subscriptionCount: 7,
    },
  ]);
  publishPlanMock.mockResolvedValue(planWithIncompleteDraft());
});

describe("J-07 publish completeness + pinned counts (Manage)", () => {
  it("names missing settings, shows pinned shops, incomplete publish is blocked with no ack path", async () => {
    wrap(<PlansPage />);
    fireEvent.click(await screen.findByRole("button", { name: /Manage/ }));

    // Missing numeric setting named plainly before any publish attempt.
    expect(
      await screen.findByText(/plan settings with no value yet: Branches/),
    ).toBeInTheDocument();
    // Pinned count on the published version, with the renewal truth.
    expect(await screen.findByText("7")).toBeInTheDocument();
    expect(screen.getByText(/Renewals use this version/)).toBeInTheDocument();
    expect(screen.queryByText(/New shops and renewals use this version/)).not.toBeInTheDocument();
    expect(screen.getByText(/does not move those shops/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Publish draft/ }));
    expect(await screen.findByText(/cannot be published yet/)).toBeInTheDocument();
    expect(screen.getByText(/Not set: Branches/)).toBeInTheDocument();
    // No acknowledgement / "publish anyway" path exists.
    expect(screen.queryByRole("checkbox", { name: /Publish anyway/ })).not.toBeInTheDocument();
    expect(screen.queryByText(/partial or private/)).not.toBeInTheDocument();
    const publishNow = screen.getByRole("button", { name: "Publish now" });
    expect(publishNow).toBeDisabled();
    expect(publishPlanMock).not.toHaveBeenCalled();
  });

  it("a complete draft (every setting explicit) publishes", async () => {
    const complete = planWithIncompleteDraft();
    complete.draftVersion!.entitlements = [
      { featureKey: "ordering.delivery", booleanValue: false, unlimited: false },
      { featureKey: "store.max_branches", numericValue: 1, unlimited: false },
    ];
    listPlansPageMock.mockResolvedValue({ items: [complete], totalCount: 1 });
    wrap(<PlansPage />);
    fireEvent.click(await screen.findByRole("button", { name: /Manage/ }));
    fireEvent.click(await screen.findByRole("button", { name: /Publish draft/ }));
    const publishNow = await screen.findByRole("button", { name: "Publish now" });
    expect(publishNow).not.toBeDisabled();
    fireEvent.click(publishNow);
    await waitFor(() =>
      expect(publishPlanMock).toHaveBeenCalledWith("plan1", expect.any(String)),
    );
  });
});

const agreement = {
  id: "a1", tenantId: "t1", subscriptionId: "s1", planId: "plan1",
  planVersionId: "v1", agreedPrice: 1000, currency: "PKR", billingCycle: 0,
  terms: "Rs. 1,000 a month fixed while this agreement runs.",
  validFromUtc: "2026-12-01T00:00:00Z", validUntilUtc: null,
  renewalBehaviour: 0, status: 0, createdAtUtc: "2026-12-01T00:00:00Z",
  endedAtUtc: null, endReason: null,
};

describe("J-09 Commercial Terms card", () => {
  it("shows current agreement + history; record needs terms and reason", async () => {
    getTenantAgreementMock.mockResolvedValue(agreement);
    listTenantAgreementHistoryMock.mockResolvedValue([
      agreement,
      { ...agreement, id: "a0", status: 2, agreedPrice: 900, endedAtUtc: "2026-12-01T00:00:00Z", endReason: "Renegotiated" },
    ]);
    recordTenantAgreementMock.mockResolvedValue({ ...agreement, id: "a2", agreedPrice: 1100 });
    const notify = vi.fn();
    wrap(
      <CommercialTermsCard
        tenantId="t1"
        tenantName="Khan Foods"
        hasCurrentSubscription
        active
        notify={notify}
        onChanged={vi.fn()}
      />,
    );
    // Summary first: status/price/validity/renewal, terms behind manage.
    expect(await screen.findByText("Current agreement")).toBeInTheDocument();
    expect(screen.getByText(/agreed price stays at renewal/)).toBeInTheDocument();
    expect(screen.queryByText(/Rs\. 1,000 a month fixed/)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "View / manage agreement" }));
    expect(await screen.findByText(/Rs\. 1,000 a month fixed/)).toBeInTheDocument();
    expect(await screen.findByText("Replaced")).toBeInTheDocument();
    expect(screen.getByText(/Renegotiated/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Replace agreement" }));
    const save = await screen.findByRole("button", { name: "Replace agreement" });
    // Terms + reason required before saving is possible.
    expect(save).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/What was agreed/), {
      target: { value: "Rs. 1,100 a month fixed." },
    });
    expect(save).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/^Reason/), {
      target: { value: "Owner agreed on call" },
    });
    fireEvent.change(screen.getByLabelText(/Agreed price/), { target: { value: "1100" } });
    expect(save).not.toBeDisabled();
    fireEvent.click(save);
    await waitFor(() =>
      expect(recordTenantAgreementMock).toHaveBeenCalledWith(
        "t1",
        expect.objectContaining({
          agreedPrice: 1100,
          terms: "Rs. 1,100 a month fixed.",
          reason: "Owner agreed on call",
          renewalBehaviour: 0,
        }),
      ),
    );
    await waitFor(() => expect(notify).toHaveBeenCalledWith("success", expect.stringMatching(/next invoice/)));
  });

  it("end agreement requires a reason; no subscription explains record block", async () => {
    getTenantAgreementMock.mockResolvedValue(agreement);
    endTenantAgreementMock.mockResolvedValue({ ...agreement, status: 1 });
    wrap(
      <CommercialTermsCard
        tenantId="t1"
        tenantName="Khan Foods"
        hasCurrentSubscription={false}
        active
        notify={vi.fn()}
        onChanged={vi.fn()}
      />,
    );
    expect(await screen.findByText(/assign a plan first/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "View / manage agreement" }));
    // Record/replace is absent (not a disabled button) without a
    // current subscription; ending the existing agreement still works.
    expect(screen.queryByRole("button", { name: "Replace agreement" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "End agreement" }));
    const confirm = await screen.findByRole("button", { name: "End agreement" });
    expect(confirm).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/^Reason/), {
      target: { value: "Agreement finished" },
    });
    expect(confirm).not.toBeDisabled();
    fireEvent.click(confirm);
    await waitFor(() =>
      expect(endTenantAgreementMock).toHaveBeenCalledWith("t1", "Agreement finished"),
    );
  });

  it("no agreement + no price facts never claims the normal price applies", async () => {
    getTenantAgreementMock.mockResolvedValue(null);
    listTenantAgreementHistoryMock.mockResolvedValue([]);
    wrap(
      <CommercialTermsCard
        tenantId="t1"
        tenantName="Khan Foods"
        hasCurrentSubscription
        active
        notify={vi.fn()}
        onChanged={vi.fn()}
      />,
    );
    expect(await screen.findByText(/No private agreement is recorded/)).toBeInTheDocument();
    expect(screen.getByText(/that price still applies and stays at renewal/)).toBeInTheDocument();
    expect(screen.queryByText(/normal price applies/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "View / manage agreement" }));
    expect(screen.getByRole("button", { name: "Record agreement" })).not.toBeDisabled();
  });

  const priceFacts = {
    subscriptionId: "s1", planId: "plan1", planVersionId: "v1",
    billingCycle: 0, agreedPrice: 1000, currency: "PKR",
  };

  it("legacy inferred deal: price differs from pinned catalogue, older price stays at renewal", async () => {
    getTenantAgreementMock.mockResolvedValue(null);
    listTenantAgreementHistoryMock.mockResolvedValue([]);
    // Pinned v1 catalogue is Rs 1,500/mo in this fixture; they pay 1,000.
    listPlanVersionsMock.mockResolvedValue([
      { id: "v1", versionNumber: 1, name: "Basic", status: 1, monthlyPrice: 1500, annualPrice: 15000, currency: "PKR", trialDays: 14, gracePeriodDays: 7, effectiveAtUtc: null, entitlements: [] },
    ]);
    wrap(
      <CommercialTermsCard
        tenantId="t1" tenantName="Khan Foods" hasCurrentSubscription
        subscriptionPrice={priceFacts} active notify={vi.fn()} onChanged={vi.fn()}
      />,
    );
    expect(await screen.findByText(/That older price still applies and stays at renewal/)).toBeInTheDocument();
    expect(screen.queryByText(/normal price applies, including at renewal/)).not.toBeInTheDocument();
  });

  it("price equal to pinned catalogue: normal price wording is true", async () => {
    getTenantAgreementMock.mockResolvedValue(null);
    listTenantAgreementHistoryMock.mockResolvedValue([]);
    listPlanVersionsMock.mockResolvedValue([
      { id: "v1", versionNumber: 1, name: "Basic", status: 1, monthlyPrice: 1000, annualPrice: 10000, currency: "PKR", trialDays: 14, gracePeriodDays: 7, effectiveAtUtc: null, entitlements: [] },
    ]);
    wrap(
      <CommercialTermsCard
        tenantId="t1" tenantName="Khan Foods" hasCurrentSubscription
        subscriptionPrice={priceFacts} active notify={vi.fn()} onChanged={vi.fn()}
      />,
    );
    expect(await screen.findByText(/they pay the plan's normal price/)).toBeInTheDocument();
  });

  it("ended agreement record governs over legacy inference", async () => {
    getTenantAgreementMock.mockResolvedValue(null);
    listTenantAgreementHistoryMock.mockResolvedValue([
      { ...agreement, status: 1, endedAtUtc: "2026-12-20T00:00:00Z", endReason: "Finished" },
    ]);
    listPlanVersionsMock.mockResolvedValue([
      { id: "v1", versionNumber: 1, name: "Basic", status: 1, monthlyPrice: 1500, annualPrice: 15000, currency: "PKR", trialDays: 14, gracePeriodDays: 7, effectiveAtUtc: null, entitlements: [] },
    ]);
    wrap(
      <CommercialTermsCard
        tenantId="t1" tenantName="Khan Foods" hasCurrentSubscription
        subscriptionPrice={priceFacts} active notify={vi.fn()} onChanged={vi.fn()}
      />,
    );
    expect(await screen.findByText(/renewals follow the plan's normal price/)).toBeInTheDocument();
    expect(screen.queryByText(/older price still applies/)).not.toBeInTheDocument();
  });
});
