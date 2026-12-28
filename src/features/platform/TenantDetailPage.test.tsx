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
const extendGraceMock = vi.fn();
const reactivateMock = vi.fn();
const recordCashMock = vi.fn();
const suspendSubscriptionMock = vi.fn();
const tenantLifecycleMock = vi.fn();
const getTenantOrdersMock = vi.fn();
const getTenantInvoicesMock = vi.fn();
const listSubscriptionAuditMock = vi.fn();
const listTenantsMock = vi.fn();
const listDomainsMock = vi.fn();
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
  assignPlan: (...args: unknown[]) => assignPlanMock(...args),
  createTenant: vi.fn(),
  deleteTenant: (...args: unknown[]) => deleteTenantMock(...args),
  extendGrace: (...args: unknown[]) => extendGraceMock(...args),
  extendTrial: vi.fn(async () => ({})),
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
  setOverrides: vi.fn(async () => ({})),
  getTenantAgreement: vi.fn(async () => null),
  listTenantAgreementHistory: vi.fn(async () => []),
  recordTenantAgreement: vi.fn(),
  endTenantAgreement: vi.fn(),
  suspendSubscription: (...args: unknown[]) => suspendSubscriptionMock(...args),
  tenantLifecycle: (...args: unknown[]) => tenantLifecycleMock(...args),
}));

vi.mock("./platformAccess", () => ({
  P: {
    supportRead: "platform.support.read",
    subscriptionsManage: "platform.subscriptions.manage",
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

  it("deep-links a tab via ?tab= and badges tabs that need attention", async () => {
    detailFixture = activeDetail(subscriptionFixture({ status: "PastDue", graceEndsAtUtc: "2026-12-20T00:00:00Z" }));
    wrap(`/platform/tenants/${TENANT_ID}?tab=billing`);
    expect(await screen.findByRole("heading", { name: "Invoices" })).toBeInTheDocument();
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
    expect(await screen.findByText(/Invoices and subscription changes need the subscription admin permission/)).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Invoices" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Assign plan/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Record cash/ })).not.toBeInTheDocument();
    expect(getTenantInvoicesMock).not.toHaveBeenCalled();
  });

  it("feature keys never show in read views — plain names only (UX-066)", async () => {
    detailFixture = activeDetail(subscriptionFixture());
    wrap(`/platform/tenants/${TENANT_ID}?tab=billing`);
    await screen.findByText("What their plan includes");
    expect(screen.queryByText(/store\.max_branches/)).not.toBeInTheDocument();
    expect(screen.queryByText(/orders\.custom_thing/)).not.toBeInTheDocument();
    // Unknown key humanised, known key plain-named.
    expect(screen.getAllByText("Custom thing").length).toBeGreaterThan(0);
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
    expect(screen.getByText(/checked when you open Subscription and Store & branches/)).toBeInTheDocument();
    expect(screen.queryByText(/^Nothing needs attention:/)).not.toBeInTheDocument();

    await openTab(/^Subscription/);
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
    expect(await screen.findByText("Invoices could not be loaded.")).toBeInTheDocument();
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
    await screen.findByRole("heading", { name: "Invoices" });
    await openTab(/Store & branches/);
    expect(await screen.findByText("Custom domains could not be loaded.")).toBeInTheDocument();
    await openTab(/Overview/);
    expect(await screen.findByText(/Custom domains could not be loaded, so domains waiting for DNS proof could not be checked/)).toBeInTheDocument();
    expect(screen.queryByText(/^Nothing needs attention:/)).not.toBeInTheDocument();
  });

describe("TenantDetailPage invoices (UX-013)", () => {
  it("renders exactly one invoices table with the merged columns, in the billing tab", async () => {
    wrap();
    await openTab(/^Subscription/);
    expect(await screen.findByText("INV-2026-001")).toBeInTheDocument();
    expect(screen.getAllByText("INV-2026-001")).toHaveLength(1);
    expect(screen.getAllByText("INV-2026-002")).toHaveLength(1);
    expect(screen.getAllByRole("heading", { name: "Invoices" })).toHaveLength(1);
    for (const col of ["Invoice", "Status", "Total", "Paid", "Still owed", "Issued / due"]) {
      expect(screen.getByRole("columnheader", { name: col })).toBeInTheDocument();
    }
    expect(screen.getByText("All 2 invoice(s) for this business.")).toBeInTheDocument();
  });
});

describe("assign-plan pre-check (UX-044)", () => {
  it("disables the whole form with a plain reason when a current subscription exists", async () => {
    detailFixture = activeDetail(subscriptionFixture());
    wrap(`/platform/tenants/${TENANT_ID}?tab=billing`);
    expect(await screen.findByText(/already has a current subscription \(Growth, Active\)/)).toBeInTheDocument();
    expect(screen.getByText(/assigning now would be refused/)).toBeInTheDocument();
    expect(screen.getByLabelText(/^Plan/)).toBeDisabled();
    expect(screen.getByRole("button", { name: "Assign plan" })).toBeDisabled();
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
    wrap(`/platform/tenants/${TENANT_ID}?tab=billing`);
    const planSelect = await screen.findByLabelText(/^Plan/);
    expect(planSelect).toBeEnabled();
    await screen.findByRole("option", { name: "Growth" });
    fireEvent.change(planSelect, { target: { value: "plan1" } });
    const assign = await screen.findByRole("button", { name: "Assign plan" });
    await waitFor(() => expect(assign).toBeEnabled());
    fireEvent.click(assign);
    const dialog = await screen.findByRole("dialog");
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
    wrap(`/platform/tenants/${TENANT_ID}?tab=billing`);
    const planSelect = await screen.findByLabelText(/^Plan/);
    await screen.findByRole("option", { name: "Growth" });
    fireEvent.change(planSelect, { target: { value: "plan1" } });
    expect(await screen.findByText(/missing required feature\(s\): Online ordering/)).toBeInTheDocument();
    expect(screen.getByText(/Assigning it would be refused/)).toBeInTheDocument();
    // Plain name only — the raw key never shows.
    expect(screen.queryByText(/orders\.online_ordering/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Assign plan" })).toBeDisabled();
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
    wrap(`/platform/tenants/${TENANT_ID}?tab=billing`);
    const planSelect = await screen.findByLabelText(/^Plan/);
    await screen.findByRole("option", { name: "Growth" });
    fireEvent.change(planSelect, { target: { value: "plan1" } });
    const assign = await screen.findByRole("button", { name: "Assign plan" });
    await waitFor(() => expect(assign).toBeEnabled());
    expect(screen.queryByText(/missing required feature/)).not.toBeInTheDocument();
  });

  it("cash entry is disabled with a visible reason when no invoice is payable", async () => {
    detailFixture = activeDetail(subscriptionFixture());
    invoicesFixture = {
      items: [{ ...defaultInvoices().items[0] }],
      totalCount: 1, page: 1, pageSize: 100,
    };
    wrap(`/platform/tenants/${TENANT_ID}?tab=billing`);
    const cash = await screen.findByRole("button", { name: "Record cash payment" });
    await waitFor(() => expect(cash).toBeDisabled());
    expect(screen.getByText(/no invoice is waiting for payment/)).toBeInTheDocument();
  });
});

describe("money confirm + read-back and distinct Suspend labels (UX-045)", () => {
  it("grace extension confirms with the new grace end read back before calling", async () => {
    detailFixture = activeDetail(subscriptionFixture({
      status: "PastDue", graceEndsAtUtc: "2026-12-20T00:00:00Z", graceExtensionDays: 7,
    }));
    wrap(`/platform/tenants/${TENANT_ID}?tab=billing`);
    await screen.findByRole("button", { name: "Grace extension" });
    fireEvent.change(document.getElementById("td-action-reason")!, { target: { value: "Owner travelling" } });
    fireEvent.change(document.getElementById("td-days")!, { target: { value: "14" } });
    fireEvent.click(screen.getByRole("button", { name: "Grace extension" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/Grace end moves from/)).toBeInTheDocument();
    expect(within(dialog).getByText(/Total grace days granted becomes 21/)).toBeInTheDocument();
    expect(extendGraceMock).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Extend grace period" }));
    await waitFor(() => expect(extendGraceMock).toHaveBeenCalledWith(TENANT_ID, 14, "Owner travelling"));
    expect(await screen.findByText(/Grace period extended by 14 day\(s\) for Chai House/)).toBeInTheDocument();
  });

  it("record cash reads back invoice, amount and business before recording", async () => {
    detailFixture = activeDetail(subscriptionFixture());
    wrap(`/platform/tenants/${TENANT_ID}?tab=billing`);
    const cash = await screen.findByRole("button", { name: "Record cash payment" });
    await waitFor(() => expect(cash).toBeEnabled());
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

  it("reactivate confirms with read-back; unavailable actions explain themselves in visible text", async () => {
    detailFixture = activeDetail(subscriptionFixture({ status: "Suspended" }));
    wrap(`/platform/tenants/${TENANT_ID}?tab=billing`);
    const reactivate = await screen.findByRole("button", { name: "Reactivate subscription" });
    expect(reactivate).toBeEnabled();
    // Suspend/extend-trial unavailable reasons are visible text, not title-only.
    expect(screen.getByRole("button", { name: "Suspend subscription" })).toBeDisabled();
    expect(screen.getByText(/Suspend subscription is not available while the subscription is Suspended/)).toBeInTheDocument();
    expect(screen.getByText(/Extend trial is not available/)).toBeInTheDocument();
    fireEvent.click(reactivate);
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/Growth subscription \(Suspended\) becomes active again/)).toBeInTheDocument();
    expect(reactivateMock).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Reactivate subscription" }));
    await waitFor(() => expect(reactivateMock).toHaveBeenCalledTimes(1));
  });

  it("expired-and-period-ended reactivate is pre-refused with the sanctioned alternative named", async () => {
    detailFixture = activeDetail(subscriptionFixture({
      status: "Expired", currentPeriodEndsAtUtc: "2026-01-01T00:00:00Z",
    }));
    wrap(`/platform/tenants/${TENANT_ID}?tab=billing`);
    expect(await screen.findByRole("button", { name: "Reactivate subscription" })).toBeDisabled();
    expect(screen.getByText(/cannot be reactivated directly\. Extend its grace period instead/)).toBeInTheDocument();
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
    fireEvent.click(await screen.findByRole("button", { name: "Suspend subscription" }));
    dialog = await screen.findByRole("dialog");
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
