import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiProblem } from "@/lib/api/problem";
import TenantDetailPage from "./TenantDetailPage";
import TenantsPage from "./TenantsPage";

/**
 * A7 (UX-013/UX-014) + B4 (UX-015 tabs, UX-044 assign-plan pre-check,
 * UX-045 money confirm + read-back, UX-066 feature keys hidden,
 * UX-067 back preserves list state + visible disabled reasons).
 */

const deleteTenantMock = vi.fn();
const assignPlanMock = vi.fn();
const acceptPlanChangeMock = vi.fn();
const extendGraceMock = vi.fn();
const reactivateMock = vi.fn();
const recordCashMock = vi.fn();
const suspendSubscriptionMock = vi.fn();
const tenantLifecycleMock = vi.fn();
const getTenantOrdersMock = vi.fn();
const getTenantInvoicesMock = vi.fn();
const listSubscriptionAuditMock = vi.fn();
const listTenantsMock = vi.fn();
const setOverridesMock = vi.fn();
const extendTrialMock = vi.fn();
const commissionMocks = {
  getEffectiveRate: vi.fn(),
  previewCommission: vi.fn(),
  listCommissionStatements: vi.fn(),
  listCommissionAdjustments: vi.fn(),
  listCommissionAccruals: vi.fn(),
  listCommissionBranches: vi.fn(),
  getCommissionRate: vi.fn(),
  getCommissionRateHistory: vi.fn(),
};
const listDomainsMock = vi.fn();
const listPaymentsMock = vi.fn();
const listCorrectionsMock = vi.fn();
let granted = new Set<string>();
let detailFixture: unknown;
let plansFixture: unknown;
let versionsFixture: unknown;
let featuresFixture: unknown;
let invoicesFixture: unknown;

const TENANT_ID = "11111111-1111-1111-1111-111111111111";

function archivedDetail() {
  return {
    tenant: {
      id: TENANT_ID,
      name: "Chai House",
      status: "Archived",
      statusReason: "Closed down",
      createdAt: "2026-01-01T00:00:00Z",
      statusChangedAt: "2026-12-01T00:00:00Z",
    },
    subscription: null,
    store: {
      storeId: "s1",
      slug: "chai-house",
      status: "Archived",
      isPublic: false,
      branches: [
        { branchId: "b1", code: "MAIN", name: "Main branch", status: "Archived", isMain: true },
      ],
    },
  };
}

function activeDetail(subscription: Record<string, unknown> | null) {
  return {
    tenant: {
      id: TENANT_ID,
      name: "Chai House",
      status: "Active",
      statusReason: null,
      createdAt: "2026-01-01T00:00:00Z",
      statusChangedAt: "2026-12-01T00:00:00Z",
    },
    subscription,
    store: {
      storeId: "s1",
      slug: "chai-house",
      status: "Active",
      isPublic: true,
      branches: [
        { branchId: "b1", code: "MAIN", name: "Main branch", status: "Active", isMain: true },
      ],
    },
  };
}

function subscriptionFixture(patch: Record<string, unknown> = {}) {
  return {
    id: "sub1",
    tenantId: TENANT_ID,
    planId: "plan1",
    planVersionId: "ver1",
    planName: "Growth",
    planVersion: 2,
    status: "Active",
    billingCycle: 0,
    agreedPrice: 5000,
    currency: "PKR",
    startsAtUtc: "2026-12-01T00:00:00Z",
    currentPeriodEndsAtUtc: "2027-01-01T00:00:00Z",
    trialEndsAtUtc: null,
    graceEndsAtUtc: null,
    graceExtensionDays: 0,
    cancelAtUtc: null,
    entitlements: [
      { featureKey: "store.max_branches", booleanValue: null, numericValue: 3, unlimited: false, source: "Plan" },
      { featureKey: "orders.custom_thing", booleanValue: true, numericValue: null, unlimited: false, source: "Override" },
    ],
    ...patch,
  };
}

function defaultInvoices() {
  return {
    items: [
      {
        id: "inv1", number: "INV-2026-001", subscriptionId: "sub1",
        issuedAtUtc: "2026-11-01T00:00:00Z", dueAtUtc: "2026-11-08T00:00:00Z",
        periodStartUtc: "2026-11-01T00:00:00Z", periodEndUtc: "2026-12-01T00:00:00Z",
        currency: "PKR", subtotal: 5000, total: 5000, paid: 5000, outstanding: 0,
        status: "Paid", lines: [],
      },
      {
        id: "inv2", number: "INV-2026-002", subscriptionId: "sub1",
        issuedAtUtc: "2026-12-01T00:00:00Z", dueAtUtc: "2026-12-08T00:00:00Z",
        periodStartUtc: "2026-12-01T00:00:00Z", periodEndUtc: "2027-01-01T00:00:00Z",
        currency: "PKR", subtotal: 5000, total: 5000, paid: 2000, outstanding: 3000,
        status: "Issued", lines: [],
      },
    ],
    totalCount: 2, page: 1, pageSize: 100,
  };
}

vi.mock("./api", () => ({
  acceptPlanChange: (...args: unknown[]) => acceptPlanChangeMock(...args),
  assignPlan: (...args: unknown[]) => assignPlanMock(...args),
  createTenant: vi.fn(),
  deleteTenant: (...args: unknown[]) => deleteTenantMock(...args),
  extendGrace: (...args: unknown[]) => extendGraceMock(...args),
  extendTrial: (...args: unknown[]) => extendTrialMock(...args),
  getTenant: vi.fn(async () => detailFixture),
  getTenantInvoices: (...args: unknown[]) => getTenantInvoicesMock(...args),
  getTenantOrder: vi.fn(),
  getTenantOrders: (...args: unknown[]) => getTenantOrdersMock(...args),
  listAllPlatformDomains: (...args: unknown[]) => listDomainsMock(...args),
  listFeatures: vi.fn(async () => featuresFixture),
  listPlanVersions: vi.fn(async () => versionsFixture),
  listPlans: vi.fn(async () => plansFixture),
  listSubscriptionAuditPage: (...args: unknown[]) => listSubscriptionAuditMock(...args),
  listTenants: (...args: unknown[]) => listTenantsMock(...args),
  listUsers: vi.fn(async () => ({ items: [], totalCount: 0, page: 1, pageSize: 50 })),
  reactivateSubscription: (...args: unknown[]) => reactivateMock(...args),
  recordCashPayment: (...args: unknown[]) => recordCashMock(...args),
  setOverrides: (...args: unknown[]) => setOverridesMock(...args),
  getTenantAgreement: vi.fn(async () => null),
  listTenantAgreementHistory: vi.fn(async () => []),
  recordTenantAgreement: vi.fn(),
  endTenantAgreement: vi.fn(),
  suspendSubscription: (...args: unknown[]) => suspendSubscriptionMock(...args),
  tenantLifecycle: (...args: unknown[]) => tenantLifecycleMock(...args),
}));

vi.mock("./moneyCorrections", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./moneyCorrections")>();
  return {
    ...actual,
    listTenantPayments: (...args: unknown[]) => listPaymentsMock(...args),
    listMoneyCorrections: (...args: unknown[]) => listCorrectionsMock(...args),
  };
});

vi.mock("./commission", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./commission")>();
  return {
    ...actual,
    getEffectiveRate: (...args: unknown[]) => commissionMocks.getEffectiveRate(...args),
    previewCommission: (...args: unknown[]) => commissionMocks.previewCommission(...args),
    listCommissionStatements: (...args: unknown[]) => commissionMocks.listCommissionStatements(...args),
    listCommissionAdjustments: (...args: unknown[]) => commissionMocks.listCommissionAdjustments(...args),
    listCommissionAccruals: (...args: unknown[]) => commissionMocks.listCommissionAccruals(...args),
    listCommissionBranches: (...args: unknown[]) => commissionMocks.listCommissionBranches(...args),
    getCommissionRate: (...args: unknown[]) => commissionMocks.getCommissionRate(...args),
    getCommissionRateHistory: (...args: unknown[]) => commissionMocks.getCommissionRateHistory(...args),
  };
});

vi.mock("./platformAccess", () => ({
  P: {
    supportRead: "platform.support.read",
    subscriptionsManage: "platform.subscriptions.manage",
    commissionManage: "platform.commission.manage",
    subscriptionsAudit: "platform.subscriptions.audit",
    tenantsManageStatus: "tenants.manage_status",
    tenantsDelete: "tenants.delete",
    tenantsPlatform: "tenants.platform",
    tenantsCreate: "tenants.create",
    usersRead: "identity.users.read",
  },
  usePlatformAccess: () => ({ can: (p: string) => granted.has(p) }),
  tenantNameError: (name: string) => (name.trim() ? null : "Write the business name."),
}));

const ALL = [
  "platform.support.read",
  "platform.subscriptions.manage",
  "platform.subscriptions.audit",
  "tenants.manage_status",
  "tenants.delete",
  "tenants.platform",
];

function LocationProbe() {
  const location = useLocation();
  return <p data-testid="location">{location.pathname}{location.search}</p>;
}

function wrap(entry: string | { pathname: string; search?: string; state?: unknown } = `/platform/tenants/${TENANT_ID}`) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[entry as never]}>
        <LocationProbe />
        <Routes>
          <Route path="/platform/tenants/:id" element={<TenantDetailPage />} />
          <Route path="/platform/tenants" element={<TenantsPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

async function openTab(name: RegExp) {
  const tab = await screen.findByRole("tab", { name });
  fireEvent.click(tab);
  return tab;
}

async function openSection(name: RegExp) {
  const tab = await screen.findByRole("tab", { name });
  fireEvent.click(tab);
  return tab;
}

async function openDeleteDialog() {
  const button = await screen.findByRole("button", { name: "Delete tenant" });
  fireEvent.click(button);
  return screen.findByRole("dialog");
}

beforeEach(() => {
  granted = new Set(ALL);
  detailFixture = archivedDetail();
  plansFixture = { items: [], totalCount: 0, page: 1, pageSize: 100 };
  versionsFixture = [];
  featuresFixture = { items: [], totalCount: 0, page: 1, pageSize: 100 };
  invoicesFixture = defaultInvoices();
  acceptPlanChangeMock.mockReset();
  acceptPlanChangeMock.mockResolvedValue({ planName: "Premium", currentPeriodEndsAtUtc: "2027-01-01T00:00:00Z" });
  for (const m of [deleteTenantMock, assignPlanMock, extendGraceMock, reactivateMock,
    recordCashMock, suspendSubscriptionMock, tenantLifecycleMock]) {
    m.mockReset();
    m.mockResolvedValue({});
  }
  getTenantOrdersMock.mockReset();
  getTenantOrdersMock.mockResolvedValue({ items: [], totalCount: 0, page: 1, pageSize: 20 });
  getTenantInvoicesMock.mockReset();
  getTenantInvoicesMock.mockImplementation(async () => invoicesFixture);
  listSubscriptionAuditMock.mockReset();
  listSubscriptionAuditMock.mockResolvedValue({
    items: [{
      id: "a1", tenantId: TENANT_ID, operation: "subscription.grace_extended",
      entityType: "subscription", entityId: "sub1", actorId: "abcdef12-3456-7890-abcd-ef1234567890",
      reason: "Owner travelling", occurredAtUtc: "2026-12-10T00:00:00Z",
    }],
    totalCount: 1, page: 1, pageSize: 50,
  });
  listDomainsMock.mockReset();
  listDomainsMock.mockResolvedValue({ items: [], totalCount: 0, page: 1, pageSize: 100 });
  setOverridesMock.mockReset();
  setOverridesMock.mockResolvedValue({});
  extendTrialMock.mockReset();
  extendTrialMock.mockResolvedValue({});
  commissionMocks.getEffectiveRate.mockReset();
  commissionMocks.getEffectiveRate.mockResolvedValue({
    tenantId: TENANT_ID, atUtc: "2026-12-25T00:00:00Z",
    legs: [
      { level: "Branch", state: "Inherit", ratePercent: null },
      { level: "Tenant", state: "Inherit", ratePercent: null },
      { level: "PlanVersion", state: "Inherit", ratePercent: null },
      { level: "Platform", state: "Set", ratePercent: 1 },
    ],
    resolvedRatePercent: 1, resolvedSource: "Platform",
    exampleOrderTotal: 1000, exampleCommission: 10,
    enablementMode: "None", openExceptionCount: 0, planVersionSource: "CurrentPinned",
  });
  commissionMocks.previewCommission.mockReset();
  commissionMocks.previewCommission.mockResolvedValue({
    tenantId: TENANT_ID, mode: "Live", previewKind: "Canonical",
    periodStartUtc: null, periodEndUtc: null, currency: "PKR",
    grossCommission: 0, reversalTotal: 0, manualAdjustmentNet: 0,
    preCreditNetAmount: 0, accrualCount: 0, adjustmentCount: 0,
    openExceptionCount: 0, eligibleOrderTotal: 0, branchBands: [],
    commissionCreditBalance: 0, overpaymentCreditBalance: 0,
    estimatedCreditApplied: 0, estimatedAmountDue: 0,
    pendingFinalState: null, flagOn: false,
  });
  commissionMocks.listCommissionStatements.mockReset();
  commissionMocks.listCommissionStatements.mockResolvedValue({ items: [], totalCount: 0, page: 1, pageSize: 5 });
  commissionMocks.listCommissionAdjustments.mockReset();
  commissionMocks.listCommissionAdjustments.mockResolvedValue({ items: [], totalCount: 0, page: 1, pageSize: 10 });
  commissionMocks.listCommissionAccruals.mockReset();
  commissionMocks.listCommissionAccruals.mockResolvedValue({ items: [], totalCount: 0, page: 1, pageSize: 10 });
  commissionMocks.listCommissionBranches.mockReset();
  commissionMocks.listCommissionBranches.mockResolvedValue([]);
  commissionMocks.getCommissionRate.mockReset();
  commissionMocks.getCommissionRate.mockResolvedValue({ scope: "Tenant", current: null, scheduled: null });
  commissionMocks.getCommissionRateHistory.mockReset();
  commissionMocks.getCommissionRateHistory.mockResolvedValue({ items: [], totalCount: 0, page: 1, pageSize: 20 });
  listPaymentsMock.mockReset();
  listPaymentsMock.mockResolvedValue({ items: [], totalCount: 0, page: 1, pageSize: 50 });
  listCorrectionsMock.mockReset();
  listCorrectionsMock.mockResolvedValue({ items: [], totalCount: 0, page: 1, pageSize: 50 });
  listTenantsMock.mockReset();
  listTenantsMock.mockResolvedValue({
    items: [{
      id: TENANT_ID, name: "Chai House", status: "Active",
      createdAt: "2026-01-01T00:00:00Z", statusReason: null,
    }],
    totalCount: 1, page: 1, pageSize: 50,
  });
});

describe("TenantDetailPage tabs (UX-015)", () => {
  it("renders the five tabs, loads only the summary up front, lazy-loads per tab", async () => {
    wrap();
    for (const name of [/Overview/, /Store & branches/, /^Subscription/, /Orders \(support\)/, /Activity & Audit/]) {
      expect(await screen.findByRole("tab", { name })).toBeInTheDocument();
    }
    // Nothing tab-scoped fetched before its tab opens.
    expect(getTenantInvoicesMock).not.toHaveBeenCalled();
    expect(getTenantOrdersMock).not.toHaveBeenCalled();
    expect(listSubscriptionAuditMock).not.toHaveBeenCalled();

    await openTab(/Orders \(support\)/);
    expect(await screen.findByText("No orders yet")).toBeInTheDocument();
    expect(getTenantOrdersMock).toHaveBeenCalled();
    expect(getTenantInvoicesMock).not.toHaveBeenCalled();

    await openTab(/Activity & Audit/);
    // Plain action words, not the raw operation code.
    expect((await screen.findAllByText("Grace period extended")).length).toBeGreaterThan(0);
    expect(screen.queryByText("subscription.grace_extended")).not.toBeInTheDocument();
    expect(listSubscriptionAuditMock).toHaveBeenCalledWith(1, 50, TENANT_ID);
  });

  it("deep-links a tab + section via ?tab=subscription&section=billing and badges tabs that need attention", async () => {
    detailFixture = activeDetail(subscriptionFixture({ status: "PastDue", graceEndsAtUtc: "2026-12-20T00:00:00Z" }));
    wrap(`/platform/tenants/${TENANT_ID}?tab=subscription&section=billing`);
    expect(await screen.findByRole("heading", { name: "Invoices" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Billing" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByTestId("location")).toHaveTextContent("section=billing");
    const billingTab = screen.getByRole("tab", { name: /^Subscription/ });
    expect(billingTab).toHaveAttribute("aria-selected", "true");
    expect(billingTab.getAttribute("aria-label")).toMatch(/need attention/);
  });

  it("permission matrix: support-read only sees read views, no Activity tab, no actions, no admin fetches", async () => {
    granted = new Set(["platform.support.read"]);
    detailFixture = activeDetail(subscriptionFixture());
    wrap();
    expect(await screen.findByRole("tab", { name: /Overview/ })).toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: /Activity & Audit/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Suspend business/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Delete tenant" })).not.toBeInTheDocument();

    await openTab(/^Subscription/);
    // Support-read: Plan + Features sections only, read-only summary.
    expect(await screen.findByRole("heading", { name: "Plan" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Plan" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Features" })).toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: "Billing" })).not.toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: "Commission" })).not.toBeInTheDocument();
    expect(screen.getByText(/Read-only for your role/)).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Invoices" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Assign a plan/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Manage subscription/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Record cash/ })).not.toBeInTheDocument();
    expect(getTenantInvoicesMock).not.toHaveBeenCalled();
    expect(commissionMocks.getEffectiveRate).not.toHaveBeenCalled();
  });

  it("feature keys never show in read views — plain names only (UX-066)", async () => {
    detailFixture = activeDetail(subscriptionFixture());
    wrap(`/platform/tenants/${TENANT_ID}?tab=subscription&section=features`);
    await screen.findByRole("heading", { name: "Features" });
    expect(screen.queryByText(/store\.max_branches/)).not.toBeInTheDocument();
    expect(screen.queryByText(/orders\.custom_thing/)).not.toBeInTheDocument();
    // Unknown key humanised, known key plain-named.
    expect((await screen.findAllByText("Custom thing")).length).toBeGreaterThan(0);
  });
});


  it("Overview does not declare nothing-needs-attention before invoice/domain checks have run (MF4)", async () => {
    detailFixture = activeDetail(subscriptionFixture());
    // All invoices paid, so once Billing has loaded the verdict is clean.
    invoicesFixture = {
      items: [{ ...defaultInvoices().items[0] }],
      totalCount: 1, page: 1, pageSize: 100,
    };
    wrap();
    // Summary is clean but Billing/Business never opened: qualified claim.
    expect(await screen.findByText(/Nothing in the summary needs attention/)).toBeInTheDocument();
    expect(screen.getByText(/checked when you open Subscription → Billing and Store & branches/)).toBeInTheDocument();
    expect(screen.queryByText(/^Nothing needs attention:/)).not.toBeInTheDocument();

    await openTab(/^Subscription/);
    // Plan section alone does not load invoices.
    await screen.findByRole("heading", { name: "Plan" });
    expect(getTenantInvoicesMock).not.toHaveBeenCalled();
    await openSection(/^Billing$/);
    await screen.findByRole("heading", { name: "Invoices" });
    await openTab(/Store & branches/);
    await screen.findByRole("heading", { name: "Custom domains" });
    await openTab(/Overview/);
    // Both checks have now run and found nothing: full claim is honest.
    expect(await screen.findByText(/^Nothing needs attention:/)).toBeInTheDocument();
    expect(screen.queryByText(/checked when you open/)).not.toBeInTheDocument();
  });


  it("visited-but-errored invoices still block the full nothing-needs-attention claim (MF4)", async () => {
    detailFixture = activeDetail(subscriptionFixture());
    getTenantInvoicesMock.mockRejectedValue(new Error("boom"));
    wrap();
    expect(await screen.findByText(/Nothing in the summary needs attention/)).toBeInTheDocument();

    await openTab(/^Subscription/);
    await openSection(/^Billing$/);
    expect((await screen.findAllByText("Invoices could not be loaded.")).length).toBeGreaterThan(0);
    await openTab(/Store & branches/);
    await screen.findByRole("heading", { name: "Custom domains" });
    await openTab(/Overview/);
    // Billing was visited but its query errored: check never ran.
    expect(await screen.findByText(/Invoices could not be loaded, so money still owed could not be checked/)).toBeInTheDocument();
    expect(screen.queryByText(/^Nothing needs attention:/)).not.toBeInTheDocument();
  });

  it("visited-but-errored domains still block the full nothing-needs-attention claim (MF4)", async () => {
    detailFixture = activeDetail(subscriptionFixture());
    invoicesFixture = {
      items: [{ ...defaultInvoices().items[0] }],
      totalCount: 1, page: 1, pageSize: 100,
    };
    listDomainsMock.mockRejectedValue(new Error("boom"));
    wrap();
    await openTab(/^Subscription/);
    await openSection(/^Billing$/);
    await screen.findByRole("heading", { name: "Invoices" });
    await openTab(/Store & branches/);
    expect(await screen.findByText("Custom domains could not be loaded.")).toBeInTheDocument();
    await openTab(/Overview/);
    expect(await screen.findByText(/Custom domains could not be loaded, so domains waiting for DNS proof could not be checked/)).toBeInTheDocument();
    expect(screen.queryByText(/^Nothing needs attention:/)).not.toBeInTheDocument();
  });

describe("TenantDetailPage invoices (UX-013)", () => {
  it("renders exactly one invoices table with the merged columns, in the Billing section", async () => {
    wrap();
    await openTab(/^Subscription/);
    await openSection(/^Billing$/);
    expect(await screen.findByText("INV-2026-001")).toBeInTheDocument();
    expect(screen.getAllByText("INV-2026-001")).toHaveLength(1);
    expect(screen.getAllByText("INV-2026-002")).toHaveLength(1);
    expect(screen.getAllByRole("heading", { name: "Invoices" })).toHaveLength(1);
    for (const col of ["Invoice", "Type", "Total", "Paid", "Outstanding", "Status", "Due", "Actions"]) {
      expect(screen.getByRole("columnheader", { name: col })).toBeInTheDocument();
    }
    expect(screen.getByText("All 2 invoice(s) for this business.")).toBeInTheDocument();
    // Outstanding summary + recently paid + part-paid row truth.
    expect(screen.getByText("Outstanding balance")).toBeInTheDocument();
    expect(screen.getByText(/INV-2026-001 ·/)).toBeInTheDocument();
  });
});

describe("accept plan change (zero-due upgrade)", () => {
  it("offers Accept only when awaiting acceptance and calls the endpoint", async () => {
    detailFixture = activeDetail(subscriptionFixture({
      pendingPlanChangeStatus: "Pending", pendingPlanName: "Premium",
      pendingBillingCycle: 0, pendingChangeDirection: "Upgrade",
      pendingChangeCurrentPrice: 5000, pendingChangeNewPrice: 8000,
      pendingChangeDaysLeft: 1, pendingChangeDaysInPeriod: 31,
      pendingChangeAmountDue: 0, pendingChangeAmountPaid: 0,
      pendingChangeAmountOutstanding: 0,
      pendingChangeAwaitingAdminAcceptance: true,
    }));
    wrap(`/platform/tenants/${TENANT_ID}?tab=subscription&section=plan`);
    expect(await screen.findByText(/waiting for admin acceptance/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Accept plan change" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/Nothing is outstanding/)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Accept plan change" }));
    await waitFor(() => expect(acceptPlanChangeMock).toHaveBeenCalledWith(TENANT_ID, ""));
    expect(await screen.findByText(/Plan change accepted — Premium starts now/)).toBeInTheDocument();
  });

  it("no Accept button while money is outstanding", async () => {
    detailFixture = activeDetail(subscriptionFixture({
      pendingPlanChangeStatus: "Pending", pendingPlanName: "Premium",
      pendingBillingCycle: 0, pendingChangeDirection: "Upgrade",
      pendingChangeAmountDue: 1500, pendingChangeAmountPaid: 1000,
      pendingChangeAmountOutstanding: 500,
      pendingChangeAwaitingAdminAcceptance: false,
    }));
    wrap(`/platform/tenants/${TENANT_ID}?tab=subscription&section=plan`);
    expect(await screen.findByRole("heading", { name: "Plan" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Accept plan change" })).not.toBeInTheDocument();
    expect(screen.getByText(/until the full difference is confirmed/)).toBeInTheDocument();
  });
});

describe("assign-plan pre-check (UX-044)", () => {
  it("never offers assignment while a current subscription exists (Active)", async () => {
    detailFixture = activeDetail(subscriptionFixture());
    wrap(`/platform/tenants/${TENANT_ID}?tab=subscription&section=plan`);
    expect(await screen.findByRole("heading", { name: "Plan" })).toBeInTheDocument();
    expect(screen.getByText("Growth v2")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Assign a plan" })).not.toBeInTheDocument();
    // Manage offers only Active-valid actions: grace + suspend, never
    // trial extension or reactivate.
    fireEvent.click(screen.getByRole("button", { name: "Manage subscription" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("button", { name: /Extend grace period/ })).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: /Suspend subscription/ })).toBeInTheDocument();
    expect(within(dialog).queryByRole("button", { name: /Extend trial/ })).not.toBeInTheDocument();
    expect(within(dialog).queryByRole("button", { name: /Reactivate/ })).not.toBeInTheDocument();
    expect(assignPlanMock).not.toHaveBeenCalled();
  });

  it("enables assignment when the last subscription expired, with confirm read-back", async () => {
    detailFixture = activeDetail(subscriptionFixture({ status: "Expired" }));
    plansFixture = {
      items: [{ id: "plan1", name: "Growth", status: "Published" }],
      totalCount: 1, page: 1, pageSize: 100,
    };
    versionsFixture = [{
      id: "ver2", planId: "plan1", versionNumber: 3, status: "Published",
      effectiveAtUtc: "2026-01-01T00:00:00Z", monthlyPrice: 5000, annualPrice: 50000,
      currency: "PKR", trialDays: 14, entitlements: [],
    }];
    wrap(`/platform/tenants/${TENANT_ID}?tab=subscription&section=plan`);
    fireEvent.click(await screen.findByRole("button", { name: "Assign a plan" }));
    const dialog = await screen.findByRole("dialog");
    const planSelect = within(dialog).getByLabelText(/^Plan/);
    await within(dialog).findByRole("option", { name: "Growth" });
    fireEvent.change(planSelect, { target: { value: "plan1" } });
    const check = await within(dialog).findByRole("button", { name: "Check and assign" });
    await waitFor(() => expect(check).toBeEnabled());
    fireEvent.click(check);
    expect(within(dialog).getByText(/subscribed to Growth version v3, monthly \(30 days\)/)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Assign plan" }));
    await waitFor(() => expect(assignPlanMock).toHaveBeenCalledTimes(1));
    expect(assignPlanMock).toHaveBeenCalledWith(TENANT_ID, expect.objectContaining({ planVersionId: "ver2", billingCycle: 0 }));
    // Feedback lands in the billing tab.
    expect(await screen.findByText(/Plan assigned to Chai House/)).toBeInTheDocument();
  });


  it("mandatory boolean switched off (or unset) blocks assignment, mirroring the backend predicate (MF3)", async () => {
    detailFixture = activeDetail(subscriptionFixture({ status: "Expired" }));
    plansFixture = {
      items: [{ id: "plan1", name: "Growth", status: "Published" }],
      totalCount: 1, page: 1, pageSize: 100,
    };
    featuresFixture = {
      items: [
        { key: "orders.online_ordering", name: "Online ordering", type: "Boolean", active: true, mandatory: true, unlimitedAllowed: false, publiclyDisplayed: true },
        { key: "store.max_branches", name: "Branches", type: "Numeric", active: true, mandatory: true, unlimitedAllowed: true, publiclyDisplayed: true },
      ],
      totalCount: 2, page: 1, pageSize: 100,
    };
    // Boolean mandatory present but OFF, numeric mandatory satisfied:
    // backend SatisfiesMandatory refuses (boolean must be true).
    versionsFixture = [{
      id: "ver2", planId: "plan1", versionNumber: 3, status: "Published",
      effectiveAtUtc: "2026-01-01T00:00:00Z", monthlyPrice: 5000, annualPrice: 50000,
      currency: "PKR", trialDays: 14,
      entitlements: [
        { featureKey: "orders.online_ordering", booleanValue: false, numericValue: null, unlimited: false },
        { featureKey: "store.max_branches", booleanValue: null, numericValue: 3, unlimited: false },
      ],
    }];
    wrap(`/platform/tenants/${TENANT_ID}?tab=subscription&section=plan`);
    fireEvent.click(await screen.findByRole("button", { name: "Assign a plan" }));
    const assignDialog = await screen.findByRole("dialog");
    const planSelect = within(assignDialog).getByLabelText(/^Plan/);
    await within(assignDialog).findByRole("option", { name: "Growth" });
    fireEvent.change(planSelect, { target: { value: "plan1" } });
    expect(await screen.findByText(/missing required feature\(s\): Online ordering/)).toBeInTheDocument();
    expect(screen.getByText(/Assigning it would be refused/)).toBeInTheDocument();
    // Plain name only — the raw key never shows.
    expect(screen.queryByText(/orders\.online_ordering/)).not.toBeInTheDocument();
    expect(within(assignDialog).getByRole("button", { name: "Check and assign" })).toBeDisabled();
    expect(assignPlanMock).not.toHaveBeenCalled();
  });

  it("mandatory boolean on + numeric unlimited satisfies the pre-check (MF3)", async () => {
    detailFixture = activeDetail(subscriptionFixture({ status: "Expired" }));
    plansFixture = {
      items: [{ id: "plan1", name: "Growth", status: "Published" }],
      totalCount: 1, page: 1, pageSize: 100,
    };
    featuresFixture = {
      items: [
        { key: "orders.online_ordering", name: "Online ordering", type: "Boolean", active: true, mandatory: true, unlimitedAllowed: false, publiclyDisplayed: true },
        { key: "store.max_branches", name: "Branches", type: "Numeric", active: true, mandatory: true, unlimitedAllowed: true, publiclyDisplayed: true },
      ],
      totalCount: 2, page: 1, pageSize: 100,
    };
    versionsFixture = [{
      id: "ver2", planId: "plan1", versionNumber: 3, status: "Published",
      effectiveAtUtc: "2026-01-01T00:00:00Z", monthlyPrice: 5000, annualPrice: 50000,
      currency: "PKR", trialDays: 14,
      entitlements: [
        { featureKey: "orders.online_ordering", booleanValue: true, numericValue: null, unlimited: false },
        { featureKey: "store.max_branches", booleanValue: null, numericValue: null, unlimited: true },
      ],
    }];
    wrap(`/platform/tenants/${TENANT_ID}?tab=subscription&section=plan`);
    fireEvent.click(await screen.findByRole("button", { name: "Assign a plan" }));
    const assignDialog = await screen.findByRole("dialog");
    const planSelect = within(assignDialog).getByLabelText(/^Plan/);
    await within(assignDialog).findByRole("option", { name: "Growth" });
    fireEvent.change(planSelect, { target: { value: "plan1" } });
    const assign = await within(assignDialog).findByRole("button", { name: "Check and assign" });
    await waitFor(() => expect(assign).toBeEnabled());
    expect(screen.queryByText(/missing required feature/)).not.toBeInTheDocument();
  });

  it("cash entry is absent with a visible reason when no invoice is payable", async () => {
    detailFixture = activeDetail(subscriptionFixture());
    invoicesFixture = {
      items: [{ ...defaultInvoices().items[0] }],
      totalCount: 1, page: 1, pageSize: 100,
    };
    wrap(`/platform/tenants/${TENANT_ID}?tab=subscription&section=billing`);
    expect(await screen.findByText(/No invoice is waiting for payment/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Record cash payment" })).not.toBeInTheDocument();
  });
});

describe("money confirm + read-back and distinct Suspend labels (UX-045)", () => {
  it("grace extension confirms with the new grace end read back before calling", async () => {
    detailFixture = activeDetail(subscriptionFixture({
      status: "PastDue", graceEndsAtUtc: "2026-12-20T00:00:00Z", graceExtensionDays: 7,
    }));
    wrap(`/platform/tenants/${TENANT_ID}?tab=subscription&section=plan`);
    // PastDue attention + one Manage entry; reactivate is never offered.
    expect(await screen.findByText(/Payment is overdue/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Manage subscription" }));
    let dialog = await screen.findByRole("dialog");
    expect(within(dialog).queryByRole("button", { name: /Reactivate/ })).not.toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: /Go to outstanding invoices/ })).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: /Manage grace period/ }));
    dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText(/Extra grace days/), { target: { value: "14" } });
    fireEvent.change(within(dialog).getByLabelText(/^Reason/), { target: { value: "Owner travelling" } });
    expect(within(dialog).getByText(/Grace end moves from/)).toBeInTheDocument();
    expect(within(dialog).getByText(/Total grace days granted becomes 21/)).toBeInTheDocument();
    expect(extendGraceMock).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Extend grace period" }));
    await waitFor(() => expect(extendGraceMock).toHaveBeenCalledWith(TENANT_ID, 14, "Owner travelling"));
    expect(await screen.findByText(/Grace period extended by 14 day\(s\) for Chai House/)).toBeInTheDocument();
  });

  it("record cash reads back invoice, amount and business before recording", async () => {
    detailFixture = activeDetail(subscriptionFixture());
    wrap(`/platform/tenants/${TENANT_ID}?tab=subscription&section=billing`);
    const cash = await screen.findByRole("button", { name: "Record cash payment" });
    fireEvent.click(cash);
    const dialog = await screen.findByRole("dialog");
    const d = within(dialog);
    fireEvent.change(d.getByLabelText(/^Invoice/), { target: { value: "inv2" } });
    fireEvent.click(d.getByRole("button", { name: "Check and record" }));
    expect(d.getByText(/Check this cash payment before recording it/)).toBeInTheDocument();
    expect(d.getByText("INV-2026-002")).toBeInTheDocument();
    expect(recordCashMock).not.toHaveBeenCalled();
    fireEvent.click(d.getByRole("button", { name: "Record this cash payment" }));
    await waitFor(() => expect(recordCashMock).toHaveBeenCalledWith(
      TENANT_ID, expect.objectContaining({ invoiceId: "inv2", amount: 3000 }),
    ));
    expect(await screen.findByText(/Cash payment recorded for Chai House: .* against invoice INV-2026-002/)).toBeInTheDocument();
  });

  it("Suspended: Manage offers reactivate only, with read-back before confirming", async () => {
    detailFixture = activeDetail(subscriptionFixture({ status: "Suspended" }));
    wrap(`/platform/tenants/${TENANT_ID}?tab=subscription&section=plan`);
    expect(await screen.findByText(/Paid plan access is off/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Manage subscription" }));
    const dialog = await screen.findByRole("dialog");
    // Unavailable actions are absent, never disabled buttons.
    expect(within(dialog).queryByRole("button", { name: /Suspend subscription/ })).not.toBeInTheDocument();
    expect(within(dialog).queryByRole("button", { name: /Extend trial/ })).not.toBeInTheDocument();
    expect(within(dialog).queryByRole("button", { name: /grace/i })).not.toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: /Reactivate subscription/ }));
    expect(within(dialog).getByText(/Growth subscription \(Suspended\) becomes active again/)).toBeInTheDocument();
    expect(reactivateMock).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Reactivate subscription" }));
    await waitFor(() => expect(reactivateMock).toHaveBeenCalledTimes(1));
  });

  it("Expired: assign + grace revival offered, reactivate absent when the period has ended", async () => {
    detailFixture = activeDetail(subscriptionFixture({
      status: "Expired", currentPeriodEndsAtUtc: "2026-01-01T00:00:00Z",
    }));
    wrap(`/platform/tenants/${TENANT_ID}?tab=subscription&section=plan`);
    expect(await screen.findByRole("button", { name: "Assign a plan" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Extend grace to revive" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Reactivate/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Manage subscription" })).not.toBeInTheDocument();
  });

  it("business suspend and subscription suspend are distinctly labelled with unequal consequences", async () => {
    detailFixture = activeDetail(subscriptionFixture());
    wrap();
    const suspendBusiness = await screen.findByRole("button", { name: "Suspend business" });
    fireEvent.click(suspendBusiness);
    let dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/suspends the whole business/)).toBeInTheDocument();
    expect(within(dialog).getByText(/stronger than “Suspend subscription”/)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Go back" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

    await openTab(/^Subscription/);
    fireEvent.click(await screen.findByRole("button", { name: "Manage subscription" }));
    dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: /Suspend subscription/ }));
    expect(within(dialog).getByText(/only the paid plan — it does not suspend the whole business/)).toBeInTheDocument();
    expect(suspendSubscriptionMock).not.toHaveBeenCalled();
    expect(tenantLifecycleMock).not.toHaveBeenCalled();
  });
});

describe("back preserves tenant list state (UX-067)", () => {
  it("list state lives in the URL and the detail back link returns to it", async () => {
    detailFixture = activeDetail(null);
    wrap("/platform/tenants?q=chai&status=Active&page=2");
    // List opened with the URL state applied to the server query.
    await waitFor(() => expect(listTenantsMock).toHaveBeenCalledWith(
      expect.objectContaining({ search: "chai", status: "Active", page: 2 }),
    ));
    fireEvent.click(await screen.findByRole("link", { name: "View" }));
    expect(await screen.findByRole("tab", { name: /Overview/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("link", { name: /All tenants/ }));
    // Back on the list with search/filter/page intact.
    expect(await screen.findByLabelText("Search tenants")).toHaveValue("chai");
    expect(screen.getByLabelText("Filter by status")).toHaveValue("Active");
    expect(screen.getByTestId("location")).toHaveTextContent("/platform/tenants?q=chai&status=Active&page=2");
  });

  it("typing in list search updates the URL (replace) and resets page", async () => {
    wrap("/platform/tenants?page=3");
    const search = await screen.findByLabelText("Search tenants");
    fireEvent.change(search, { target: { value: "chai" } });
    await waitFor(() => expect(screen.getByTestId("location")).toHaveTextContent("/platform/tenants?q=chai"));
  });
});


describe("UX-PLATFORM-01 sections and state-valid actions", () => {
  it("Trialing: Manage offers extend trial + suspend, never grace/reactivate/assign", async () => {
    detailFixture = activeDetail(subscriptionFixture({
      status: "Trialing", trialEndsAtUtc: "2027-01-10T00:00:00Z",
    }));
    wrap(`/platform/tenants/${TENANT_ID}?tab=subscription&section=plan`);
    expect(await screen.findByText(/Free trial ends/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Assign a plan" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Manage subscription" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).queryByRole("button", { name: /grace/i })).not.toBeInTheDocument();
    expect(within(dialog).queryByRole("button", { name: /Reactivate/ })).not.toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: /Extend trial/ }));
    fireEvent.change(within(dialog).getByLabelText(/Extra trial days/), { target: { value: "7" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Extend trial" }));
    await waitFor(() => expect(extendTrialMock).toHaveBeenCalledWith(TENANT_ID, 7, ""));
  });

  it("no subscription: assign is the entry, no Manage, Features explains itself", async () => {
    detailFixture = activeDetail(null);
    wrap(`/platform/tenants/${TENANT_ID}?tab=subscription&section=plan`);
    expect(await screen.findByRole("button", { name: "Assign a plan" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Manage subscription" })).not.toBeInTheDocument();
    await openSection(/^Features$/);
    expect(await screen.findByText(/No subscription yet — features come with a plan/)).toBeInTheDocument();
    expect(screen.getByTestId("location")).toHaveTextContent("section=features");
  });

  it("old links keep working: ?tab=billing lands on Plan, ?tab=store on Store & branches", async () => {
    detailFixture = activeDetail(subscriptionFixture());
    wrap(`/platform/tenants/${TENANT_ID}?tab=billing`);
    expect(await screen.findByRole("heading", { name: "Plan" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Plan" })).toHaveAttribute("aria-selected", "true");
    expect(getTenantInvoicesMock).not.toHaveBeenCalled();
  });

  it("commission permission without subscription permission: Commission open, Billing absent, no invoice fetch", async () => {
    granted = new Set(["platform.support.read", "platform.commission.manage"]);
    detailFixture = activeDetail(subscriptionFixture());
    wrap(`/platform/tenants/${TENANT_ID}?tab=subscription&section=commission`);
    expect(await screen.findByText(/1% commission applies/)).toBeInTheDocument();
    expect(screen.getByText(/Source: Standard Dastarkhwan rate/)).toBeInTheDocument();
    expect(screen.getByText(/Rs 10 commission on a Rs 1,000 eligible order/)).toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: "Billing" })).not.toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Commission" })).toHaveAttribute("aria-selected", "true");
    expect(getTenantInvoicesMock).not.toHaveBeenCalled();
    // One branch: no branch dropdown in the summary.
    expect(screen.queryByLabelText(/^Branch/)).not.toBeInTheDocument();
  });

  it("editing one feature preserves every unrelated override in the full-replacement payload", async () => {
    detailFixture = activeDetail(subscriptionFixture({
      entitlements: [
        { featureKey: "store.max_branches", booleanValue: null, numericValue: 5, unlimited: false, source: "Override" },
        { featureKey: "catalog.deals", booleanValue: true, numericValue: null, unlimited: false, source: "Override" },
        { featureKey: "ordering.takeaway", booleanValue: true, numericValue: null, unlimited: false, source: "Plan" },
      ],
    }));
    featuresFixture = {
      items: [
        { key: "store.max_branches", name: "Branches", type: "Numeric", active: true, mandatory: true, unlimitedAllowed: true, unit: "branches" },
        { key: "catalog.deals", name: "Deals", type: "Boolean", active: true, mandatory: false, unlimitedAllowed: false },
        { key: "ordering.takeaway", name: "Takeaway ordering", type: "Boolean", active: true, mandatory: false, unlimitedAllowed: false },
      ],
      totalCount: 3, page: 1, pageSize: 100,
    };
    versionsFixture = [{
      id: "ver1", planId: "plan1", versionNumber: 2, status: "Published",
      effectiveAtUtc: "2026-01-01T00:00:00Z", monthlyPrice: 5000, annualPrice: 50000,
      currency: "PKR", trialDays: 14,
      entitlements: [
        { featureKey: "store.max_branches", booleanValue: null, numericValue: 1, unlimited: false },
        { featureKey: "catalog.deals", booleanValue: false, numericValue: null, unlimited: false },
        { featureKey: "ordering.takeaway", booleanValue: true, numericValue: null, unlimited: false },
      ],
    }];
    wrap(`/platform/tenants/${TENANT_ID}?tab=subscription&section=features`);
    // Override rows name the plan value they replace.
    expect(await screen.findByText(/plan value: 1 branches/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Edit Branches" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/Effective now/)).toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText(/Limit/), { target: { value: "3" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save feature" }));
    await waitFor(() => expect(setOverridesMock).toHaveBeenCalledTimes(1));
    const payload = setOverridesMock.mock.calls[0]![1] as { featureKey: string }[];
    // Deals override rides through untouched; only Branches changed.
    expect(payload).toContainEqual({ featureKey: "catalog.deals", booleanValue: true, numericValue: null, unlimited: false });
    expect(payload).toContainEqual({ featureKey: "store.max_branches", booleanValue: null, numericValue: 3, unlimited: false });
    expect(payload).toHaveLength(2);
  });

  it("resetting a feature to the plan value removes only that override", async () => {
    detailFixture = activeDetail(subscriptionFixture({
      entitlements: [
        { featureKey: "catalog.deals", booleanValue: true, numericValue: null, unlimited: false, source: "Override" },
        { featureKey: "store.max_branches", booleanValue: null, numericValue: 5, unlimited: false, source: "Override" },
      ],
    }));
    featuresFixture = {
      items: [
        { key: "catalog.deals", name: "Deals", type: "Boolean", active: true, mandatory: false, unlimitedAllowed: false },
        { key: "store.max_branches", name: "Branches", type: "Numeric", active: true, mandatory: true, unlimitedAllowed: true, unit: "branches" },
      ],
      totalCount: 2, page: 1, pageSize: 100,
    };
    versionsFixture = [{
      id: "ver1", planId: "plan1", versionNumber: 2, status: "Published",
      effectiveAtUtc: "2026-01-01T00:00:00Z", monthlyPrice: 5000, annualPrice: 50000,
      currency: "PKR", trialDays: 14,
      entitlements: [
        { featureKey: "catalog.deals", booleanValue: false, numericValue: null, unlimited: false },
        { featureKey: "store.max_branches", booleanValue: null, numericValue: 1, unlimited: false },
      ],
    }];
    wrap(`/platform/tenants/${TENANT_ID}?tab=subscription&section=features`);
    fireEvent.click(await screen.findByRole("button", { name: "Edit Deals" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByLabelText(/Use plan value \(Off\)/));
    fireEvent.click(within(dialog).getByRole("button", { name: "Save feature" }));
    await waitFor(() => expect(setOverridesMock).toHaveBeenCalledTimes(1));
    expect(setOverridesMock.mock.calls[0]![1]).toEqual([
      { featureKey: "store.max_branches", booleanValue: null, numericValue: 5, unlimited: false },
    ]);
  });

  it("Billing row actions: view, record cash only when payable, overpayment becomes credit in review", async () => {
    detailFixture = activeDetail(subscriptionFixture());
    wrap(`/platform/tenants/${TENANT_ID}?tab=subscription&section=billing`);
    expect(await screen.findByText("INV-2026-002")).toBeInTheDocument();
    // Paid invoice has no Record cash row action; the payable one does.
    expect(screen.getAllByRole("button", { name: "Record cash" })).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Record cash" }));
    const dialog = await screen.findByRole("dialog");
    const d = within(dialog);
    expect(d.getByLabelText(/^Invoice/)).toHaveValue("inv2");
    fireEvent.change(d.getByLabelText(/Amount received/), { target: { value: "4000" } });
    expect(d.getByText(/extra .* will be held as credit/)).toBeInTheDocument();
    fireEvent.click(d.getByRole("button", { name: "Check and record" }));
    expect(d.getByText("Extra held as credit")).toBeInTheDocument();
    expect(recordCashMock).not.toHaveBeenCalled();
  });
});

describe("TenantDetailPage delete tenant (UX-014, preserved in Overview danger section)", () => {
  it("echoes identity, lists scope, and gates on typed echo + reason", async () => {
    wrap();
    expect(await screen.findByText("Danger section")).toBeInTheDocument();
    const dialog = await openDeleteDialog();
    const d = within(dialog);

    expect(d.getByText(/permanently delete the archived business/)).toBeInTheDocument();
    expect(d.getAllByText(/chai-house/).length).toBeGreaterThan(0);
    expect(d.getByText(/What will be removed:/)).toBeInTheDocument();
    expect(d.getByText(/menu, orders, customer details/i)).toBeInTheDocument();
    expect(d.getByText(/kept for the books/)).toBeInTheDocument();
    expect(d.getByText(/not suspending or archiving/i)).toBeInTheDocument();
    expect(d.getByText(/cannot be undone/i)).toBeInTheDocument();

    const confirm = d.getByRole("button", { name: 'Delete "Chai House" permanently' });
    const echo = d.getByLabelText(/Type the shop address "chai-house" to confirm/);
    const reason = d.getByLabelText(/Why is this business being deleted\?/);

    expect(confirm).toBeDisabled();

    fireEvent.change(reason, { target: { value: "Owner asked to close the account" } });
    fireEvent.change(echo, { target: { value: "chai-hous" } });
    expect(confirm).toBeDisabled();
    expect(d.getByText(/does not match "chai-house"/)).toBeInTheDocument();

    fireEvent.change(echo, { target: { value: "chai-house" } });
    fireEvent.change(reason, { target: { value: "   " } });
    expect(confirm).toBeDisabled();

    fireEvent.change(reason, { target: { value: "Owner asked to close the account" } });
    expect(confirm).toBeEnabled();
    fireEvent.click(confirm);
    await waitFor(() => expect(deleteTenantMock).toHaveBeenCalledTimes(1));
    expect(deleteTenantMock).toHaveBeenCalledWith(TENANT_ID, "Owner asked to close the account");
    // Success leaves for the list (this tenant no longer exists).
    expect(await screen.findByLabelText("Search tenants")).toBeInTheDocument();
  });

  it("keeps the dialog open with the error inside it when delete fails", async () => {
    deleteTenantMock.mockRejectedValue(
      new ApiProblem(409, "tenant.conflict", "Archive the tenant before deleting it."),
    );
    wrap();
    const dialog = await openDeleteDialog();
    const d = within(dialog);
    fireEvent.change(d.getByLabelText(/Why is this business being deleted\?/), {
      target: { value: "Duplicate account" },
    });
    fireEvent.change(d.getByLabelText(/Type the shop address "chai-house" to confirm/), {
      target: { value: "chai-house" },
    });
    fireEvent.click(d.getByRole("button", { name: 'Delete "Chai House" permanently' }));
    expect(await d.findByRole("alert")).toHaveTextContent(/could not|Archive|delete/i);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.queryByLabelText("Search tenants")).not.toBeInTheDocument();
  });

  it("resets the gate on reopen — a typed echo never carries over", async () => {
    wrap();
    let dialog = await openDeleteDialog();
    let d = within(dialog);
    fireEvent.change(d.getByLabelText(/Why is this business being deleted\?/), {
      target: { value: "Owner request" },
    });
    fireEvent.change(d.getByLabelText(/Type the shop address "chai-house" to confirm/), {
      target: { value: "chai-house" },
    });
    expect(d.getByRole("button", { name: 'Delete "Chai House" permanently' })).toBeEnabled();
    fireEvent.click(d.getByRole("button", { name: "Go back" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

    dialog = await openDeleteDialog();
    d = within(dialog);
    expect(d.getByLabelText(/Type the shop address "chai-house" to confirm/)).toHaveValue("");
    expect(d.getByLabelText(/Why is this business being deleted\?/)).toHaveValue("");
    expect(d.getByRole("button", { name: 'Delete "Chai House" permanently' })).toBeDisabled();
    expect(deleteTenantMock).not.toHaveBeenCalled();
  });

  it("does not offer delete without tenants.delete", async () => {
    granted = new Set(["platform.support.read", "tenants.manage_status"]);
    wrap();
    expect(await screen.findByRole("button", { name: "Restore business" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Delete tenant" })).not.toBeInTheDocument();
    expect(screen.queryByText("Danger section")).not.toBeInTheDocument();
  });
});

describe("UX-PLATFORM-01 fix cycle 1 (mock API)", () => {
  function setupFeatures(opts: {
    entitlements: Record<string, unknown>[];
    features: Record<string, unknown>[];
    planEntitlements: Record<string, unknown>[];
    status?: string;
  }) {
    detailFixture = activeDetail(subscriptionFixture({
      status: opts.status ?? "Active",
      entitlements: opts.entitlements,
    }));
    featuresFixture = {
      items: opts.features, totalCount: opts.features.length, page: 1, pageSize: 100,
    };
    versionsFixture = [{
      id: "ver1", planId: "plan1", versionNumber: 2, status: "Published",
      effectiveAtUtc: "2026-01-01T00:00:00Z", monthlyPrice: 5000, annualPrice: 50000,
      currency: "PKR", trialDays: 14, entitlements: opts.planEntitlements,
    }];
    wrap(`/platform/tenants/${TENANT_ID}?tab=subscription&section=features`);
  }
  const branchesFeature = {
    key: "store.max_branches", name: "Branches", type: "Numeric",
    active: true, mandatory: false, unlimitedAllowed: true, unit: "branches",
  };
  const dealsFeature = {
    key: "catalog.deals", name: "Deals", type: "Boolean",
    active: true, mandatory: false, unlimitedAllowed: false,
  };

  it("downgrade: unlimited to a finite limit offers force + reason", async () => {
    setupFeatures({
      entitlements: [
        { featureKey: "store.max_branches", booleanValue: null, numericValue: null, unlimited: true, source: "Override" },
      ],
      features: [branchesFeature],
      planEntitlements: [
        { featureKey: "store.max_branches", booleanValue: null, numericValue: 1, unlimited: false },
      ],
    });
    fireEvent.click(await screen.findByRole("button", { name: "Edit Branches" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByLabelText(/Set a limit/));
    fireEvent.change(within(dialog).getByLabelText(/Limit/), { target: { value: "3" } });
    expect(within(dialog).getByText(/This gives the business less than it has now/)).toBeInTheDocument();
    expect(within(dialog).getByLabelText(/Force this downgrade/)).toBeInTheDocument();
  });

  it("downgrade: unlimited reset to the plan limit offers force + reason", async () => {
    setupFeatures({
      entitlements: [
        { featureKey: "store.max_branches", booleanValue: null, numericValue: null, unlimited: true, source: "Override" },
      ],
      features: [branchesFeature],
      planEntitlements: [
        { featureKey: "store.max_branches", booleanValue: null, numericValue: 1, unlimited: false },
      ],
    });
    fireEvent.click(await screen.findByRole("button", { name: "Edit Branches" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByLabelText(/Use plan value \(1 branches\)/));
    expect(within(dialog).getByText(/This gives the business less than it has now/)).toBeInTheDocument();
    expect(within(dialog).getByLabelText(/Force this downgrade/)).toBeInTheDocument();
  });

  it("downgrade: Boolean On reset to plan Off offers force + reason", async () => {
    setupFeatures({
      entitlements: [
        { featureKey: "catalog.deals", booleanValue: true, numericValue: null, unlimited: false, source: "Override" },
      ],
      features: [dealsFeature],
      planEntitlements: [
        { featureKey: "catalog.deals", booleanValue: false, numericValue: null, unlimited: false },
      ],
    });
    fireEvent.click(await screen.findByRole("button", { name: "Edit Deals" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByLabelText(/Use plan value \(Off\)/));
    expect(within(dialog).getByText(/This gives the business less than it has now/)).toBeInTheDocument();
    expect(within(dialog).getByLabelText(/Force this downgrade/)).toBeInTheDocument();
  });

  it("mandatory Boolean cannot be switched Off, directly or via plan reset", async () => {
    setupFeatures({
      entitlements: [
        { featureKey: "catalog.deals", booleanValue: true, numericValue: null, unlimited: false, source: "Override" },
      ],
      features: [{ ...dealsFeature, mandatory: true }],
      planEntitlements: [
        { featureKey: "catalog.deals", booleanValue: false, numericValue: null, unlimited: false },
      ],
    });
    fireEvent.click(await screen.findByRole("button", { name: "Edit Deals" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByLabelText(/^Off$/));
    expect(within(dialog).getByText(/required in every plan, so it cannot be switched off/)).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Save feature" })).toBeDisabled();
    fireEvent.click(within(dialog).getByLabelText(/Use plan value \(Off\)/));
    expect(within(dialog).getByText(/required in every plan, so it cannot be switched off/)).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Save feature" })).toBeDisabled();
    expect(setOverridesMock).not.toHaveBeenCalled();
  });

  it("feature not in the plan reads Not included, never From the plan", async () => {
    setupFeatures({
      entitlements: [],
      features: [dealsFeature],
      planEntitlements: [],
    });
    expect((await screen.findAllByText("Deals")).length).toBeGreaterThan(0);
    expect(screen.getByText("Not included in this plan")).toBeInTheDocument();
    expect(screen.queryByText("From the plan")).not.toBeInTheDocument();
    expect(screen.getAllByText("Not included").length).toBeGreaterThan(0);
  });

  it("Expired subscription: feature editing stays blocked (base behaviour)", async () => {
    setupFeatures({
      entitlements: [
        { featureKey: "catalog.deals", booleanValue: true, numericValue: null, unlimited: false, source: "Plan" },
      ],
      features: [dealsFeature],
      planEntitlements: [
        { featureKey: "catalog.deals", booleanValue: true, numericValue: null, unlimited: false },
      ],
      status: "Expired",
    });
    expect(await screen.findByText(/This subscription has ended, so its features cannot be changed/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Edit Deals" })).not.toBeInTheDocument();
  });

  it("Draft invoice is not counted as owed", async () => {
    detailFixture = activeDetail(subscriptionFixture());
    const base = defaultInvoices().items[1]!;
    invoicesFixture = {
      items: [
        { ...base, id: "inv-draft", number: "INV-DRAFT", status: "Draft", outstanding: 9000, total: 9000, paid: 0, purpose: "Renewal" },
        { ...base, purpose: "Renewal" },
      ],
      totalCount: 2, page: 1, pageSize: 100,
    };
    wrap(`/platform/tenants/${TENANT_ID}?tab=subscription&section=billing`);
    expect(await screen.findByText("INV-DRAFT")).toBeInTheDocument();
    // Only the issued Rs 3,000 counts; the draft's Rs 9,000 does not.
    expect(screen.getByText("Unpaid invoices")).toBeInTheDocument();
    const summary = screen.getByText("Outstanding balance").closest("div")!;
    expect(summary.textContent).toMatch(/3,000/);
    expect(summary.textContent).not.toMatch(/12,000|9,000/);
    fireEvent.click(screen.getByRole("button", { name: "Still owed" }));
    expect(screen.queryByText("INV-DRAFT")).not.toBeInTheDocument();
    expect(screen.getByText("INV-2026-002")).toBeInTheDocument();
  });

  it("commission invoice row Correct hidden without the commission key", async () => {
    detailFixture = activeDetail(subscriptionFixture());
    const base = defaultInvoices().items[1]!;
    invoicesFixture = {
      items: [
        { ...base, id: "inv-plan", number: "INV-PLAN", purpose: "Renewal" },
        { ...base, id: "inv-comm", number: "INV-COMM", purpose: "Commission" },
      ],
      totalCount: 2, page: 1, pageSize: 100,
    };
    // ALL holds subscriptions.manage but not commission.manage.
    wrap(`/platform/tenants/${TENANT_ID}?tab=subscription&section=billing`);
    expect(await screen.findByText("INV-COMM")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Correct" })).toHaveLength(1);
  });

  it("section the role cannot open: shown Plan and URL normalized to it", async () => {
    granted = new Set(["platform.support.read"]);
    detailFixture = activeDetail(subscriptionFixture());
    wrap(`/platform/tenants/${TENANT_ID}?tab=subscription&section=billing`);
    expect(await screen.findByRole("heading", { name: "Plan" })).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByTestId("location")).toHaveTextContent("section=plan"),
    );
    expect(screen.getByTestId("location")).not.toHaveTextContent("section=billing");
    expect(getTenantInvoicesMock).not.toHaveBeenCalled();
  });

  it("invalid section without a tab does not force Subscription open", async () => {
    detailFixture = activeDetail(subscriptionFixture());
    wrap(`/platform/tenants/${TENANT_ID}?section=banana`);
    expect(await screen.findByRole("tab", { name: /Overview/ })).toHaveAttribute("aria-selected", "true");
    await waitFor(() =>
      expect(screen.getByTestId("location")).not.toHaveTextContent("section="),
    );
    expect(screen.queryByRole("heading", { name: "Plan" })).not.toBeInTheDocument();
  });

  it("payment and correction history say latest N of total when truncated", async () => {
    detailFixture = activeDetail(subscriptionFixture());
    listPaymentsMock.mockResolvedValue({
      items: [{
        id: "pay1", invoiceId: "inv2", invoiceNumber: "INV-2026-002",
        amount: 2000, currency: "PKR", method: "Cash", status: "Approved",
        purpose: "Renewal", paidAtUtc: "2026-12-02T00:00:00Z", remarks: null,
      }],
      totalCount: 73, page: 1, pageSize: 50,
    });
    listCorrectionsMock.mockResolvedValue({
      items: [{
        id: "cor1", tenantId: TENANT_ID, invoiceId: "inv2", paymentId: null,
        kind: "Credit", amount: 100, currency: "PKR", days: 0,
        reason: "goodwill", before: "owed 3000", after: "owed 2900",
        createdAtUtc: "2026-12-03T00:00:00Z",
      }],
      totalCount: 61, page: 1, pageSize: 50,
    });
    wrap(`/platform/tenants/${TENANT_ID}?tab=subscription&section=billing`);
    expect(await screen.findByText(/Showing the latest 1 of 73 payments/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Correction history" }));
    expect(await screen.findByText(/Showing the latest 1 of 61 corrections/)).toBeInTheDocument();
  });
});
