import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import AuditPage from "./AuditPage";
import OverviewPage from "./OverviewPage";
import TenantsPage from "./TenantsPage";

/**
 * B9 (UX-033/047/048/062): overview attention completeness, tenant
 * owner/slug/plan columns + sort, audit plain labels/filters.
 * Mock-API component tests — backend contract is covered BE-side.
 */
const api = vi.hoisted(() => ({
  listPendingPayments: vi.fn(),
  listDues: vi.fn(),
  listTenantSubscriptions: vi.fn(),
  getPlatformAttention: vi.fn(),
  listDeletionRequests: vi.fn(),
  listAllPlatformDomains: vi.fn(),
  listTenants: vi.fn(),
  getOperationsHealth: vi.fn(),
  getLaunchReadiness: vi.fn(),
  acknowledgePlanPrices: vi.fn(),
  listSubscriptionAuditPage: vi.fn(),
  listAccessAuditPage: vi.fn(),
  listIdentityAuditPage: vi.fn(),
  listUsers: vi.fn(async () => ({ items: [], totalCount: 0, page: 1, pageSize: 10 })),
  createTenant: vi.fn(),
  // MVP-01/05 overview legs (mock predated them; without these the
  // overview render throws on the missing mock exports).
  getServerBuild: vi.fn(async () => ({
    service: "dastarkhwan-web", version: "1.0.0", commit: "abc1234", builtAtUtc: null,
  })),
  getPlatformOverview: vi.fn(async () => null),
  currencyTotalsLine: () => "PKR 0",
  // BILL-11 overview leg: commission queue counts (either money key).
  getCommissionQueueCounts: vi.fn(async () => ({
    openExceptions: 0, pendingFinalStatements: 0,
    openExceptionsOver24h: 0, oldestOpenExceptionAgeHours: null,
    waitingRefunds: 0, oldestWaitingRefundAgeHours: null,
    reconciliationIssues: 0, sweepFailures: 0,
    statementGenerationStale: 0,
    oldestUnstatementedAccrualAgeHours: null,
    reconciliationScannedAtUtc: new Date().toISOString(),
  })),
}));
vi.mock("./api", () => api);

let granted = new Set<string>();
vi.mock("./platformAccess", () => ({
  P: {
    tenantsPlatform: "tenants.platform",
    tenantsCreate: "tenants.create",
    supportRead: "platform.support.read",
    subscriptionsManage: "platform.subscriptions.manage",
    commissionManage: "platform.commission.manage",
    subscriptionsAudit: "platform.subscriptions.audit",
    accessAuditRead: "access.audit.read",
    usersRead: "identity.users.read",
  },
  tenantNameError: () => null,
  usePlatformAccess: () => ({ can: (p: string) => granted.has(p) }),
}));

const ADMIN = [
  "tenants.platform", "platform.support.read", "platform.subscriptions.manage",
  "platform.subscriptions.audit", "access.audit.read", "identity.users.read",
];
const page = <T,>(items: T[], totalCount = items.length) =>
  ({ items, totalCount, page: 1, pageSize: 50 });

function wrap(ui: React.ReactNode, route = "/platform") {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[route]}>{ui}</MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  granted = new Set(ADMIN);
  api.listPendingPayments.mockResolvedValue(page([], 2));
  api.listDues.mockResolvedValue(page([
    { tenantId: "t1", invoiceId: "i1", invoiceNumber: "INV-1", purpose: "plan", issuedAtUtc: "2026-12-01", dueAtUtc: "2026-12-10", currency: "PKR", total: 1000, paid: 0, amountDue: 1000, isOverdue: true, daysOverdue: 7 },
  ]));
  api.listTenantSubscriptions.mockResolvedValue(page([
    { id: "s1", tenantId: "t1", planId: "p1", planVersionId: "v1", planName: "Basic", planVersion: 1, status: 1, billingCycle: 0, agreedPrice: 1000, currency: "PKR", startsAtUtc: "2026-12-01", trialEndsAtUtc: new Date(Date.now() + 2 * 86400000).toISOString(), graceExtensionDays: 0, entitlements: [], tenantName: "Green Grocers" },
  ]));
  // Overview attention counts come from the attention endpoint now
  // (one trial/grace ending soon; no renewals/ageing rows).
  api.getPlatformAttention.mockResolvedValue({
    pendingPayments: 2, ageingPendingPayments: 1, overdueDues: 1,
    trialOrGraceEndingSoon: 1, activeRenewalsDueSoon: 0, suspended: 3,
    pendingPlanPayments: 1, pendingCommissionPayments: 1,
    ageingPendingPlanPayments: 0, ageingPendingCommissionPayments: 1,
  });
  api.listDeletionRequests.mockResolvedValue([{ id: "d1", userId: "u1", status: 0, requestedAtUtc: "2026-12-16" }]);
  api.listAllPlatformDomains.mockResolvedValue(page([
    { id: "dom1", tenantId: "t1", storeId: "st1", storeSlug: "green", host: "green.example.com", status: 0, isPrimary: false, createdAtUtc: new Date(Date.now() - 20 * 86400000).toISOString() },
  ]));
  api.listTenants.mockImplementation(async (params: { status?: string }) =>
    params?.status === "Suspended" ? page([], 3) : page([], 12));
  api.getOperationsHealth.mockResolvedValue({ outboxes: [], subscriptionLifecycle: { lastSweepSucceeded: true } });
  api.getLaunchReadiness.mockResolvedValue({
    ready: false, checkedAtUtc: "2026-12-17T12:00:00Z",
    checks: [
      { code: "features.catalogue", title: "All 10 plan features created", passed: true, detail: "All 10 features the app reads exist and are switched on." },
      { code: "plan.STARTER.price", title: "Plan \u201cStarter\u201d price", passed: false, detail: "Not ready: placeholder prices.", acknowledgePlanCode: "STARTER" },
      { code: "payment-instructions.JazzCash", title: "Payment instructions: JazzCash", passed: false, detail: "Switched off. Another payment method is active, so this does not block launch.", warning: true },
    ],
  });
  api.acknowledgePlanPrices.mockResolvedValue({
    ready: false, checkedAtUtc: "2026-12-17T12:05:00Z",
    checks: [
      { code: "plan.STARTER.price", title: "Plan \u201cStarter\u201d price", passed: true, detail: "PKR 2999/month — confirmed as the real prices." },
    ],
  });
});

describe("overview attention (UX-047)", () => {
  it("shows every attention kind once, with freshness", async () => {
    wrap(<OverviewPage />);
    expect(await screen.findByText(/2 payment submissions need a decision/)).toBeTruthy();
    // Purpose-split pending counts surface in the attention rows.
    expect(screen.getByText(/Of these: 1 plan, 1 commission/)).toBeTruthy();
    expect(screen.getByText(/1 payment submission\(s\) waiting over 3 days/)).toBeTruthy();
    expect(screen.getByText(/Of these: 0 plan, 1 commission/)).toBeTruthy();
    expect(screen.getByText(/1 invoice overdue/)).toBeTruthy();
    expect(screen.getByText(/1 trial\/grace period ending within 7 days/)).toBeTruthy();
    expect(screen.getByText(/1 account deletion request waiting/)).toBeTruthy();
    expect(screen.getByText(/1 custom domain stuck waiting for DNS proof/)).toBeTruthy();
    expect(screen.getByText(/3 suspended businesses/)).toBeTruthy();
    // No duplicate payments stat: the count appears in exactly one row.
    expect(screen.getAllByText(/payment submissions need a decision/)).toHaveLength(1);
    expect(screen.queryByText("Payments waiting for review")).toBeNull();
    expect(screen.getByText(/Updated/)).toBeTruthy();
    expect(screen.getByRole("button", { name: /Refresh/ })).toBeTruthy();
    // MVP-01 launch checker: attention row + plain pass/fail card
    // (support phone/WhatsApp are unset in siteConfig, so not ready).
    expect(screen.getByText(/Launch data not ready/)).toBeTruthy();
    expect(screen.getByText("Launch readiness")).toBeTruthy();
    expect(screen.getByText("Not ready yet")).toBeTruthy();
    expect(screen.getByText(/placeholder prices/)).toBeTruthy();
    expect(screen.getByText("Support phone")).toBeTruthy();
    // Extra payment method off = Warning badge, not Fail.
    expect(screen.getByText("Warning")).toBeTruthy();
    // MVP-01 acknowledgement path: confirm seed prices are real.
    fireEvent.click(screen.getByRole("button", { name: "These prices are correct" }));
    expect(await screen.findByText(/confirmed as the real prices/)).toBeTruthy();
    expect(api.acknowledgePlanPrices).toHaveBeenCalledWith("STARTER");
  });

  it("narrow role gets the honest empty state and fires no money requests", async () => {
    granted = new Set();
    wrap(<OverviewPage />);
    expect(await screen.findByText(/Your role has no daily screens yet/)).toBeTruthy();
    expect(api.listPendingPayments).not.toHaveBeenCalled();
    expect(api.listDeletionRequests).not.toHaveBeenCalled();
    expect(api.listAllPlatformDomains).not.toHaveBeenCalled();
  });

  it("a failed leg reads as could-not-load, never zero", async () => {
    api.listDeletionRequests.mockRejectedValue(new Error("boom"));
    wrap(<OverviewPage />);
    expect(await screen.findByText(/Account deletion requests could not be loaded/)).toBeTruthy();
  });
});

describe("tenant list columns + sort (UX-048)", () => {
  it("shows owner, shop slug and plan; sort goes to the server", async () => {
    api.listTenants.mockResolvedValue(page([
      { id: "t1", name: "Green Grocers", status: "Active", createdAt: "2026-11-01", storeSlug: "green-grocers", ownerDisplayName: "Ali Raza", ownerEmail: "ali@example.com", planName: "Basic" },
      { id: "t2", name: "Blue Books", status: "Pending", createdAt: "2026-12-01", storeSlug: null, ownerDisplayName: null, ownerEmail: null, planName: null },
    ]));
    wrap(<TenantsPage />, "/platform/tenants");
    // Mobile cards + desktop table both render (CSS shows one), so
    // column assertions scope to the table.
    const table = within(await screen.findByRole("table"));
    expect(table.getByText("Green Grocers")).toBeTruthy();
    expect(table.getByText("Ali Raza")).toBeTruthy();
    expect(table.getByText("ali@example.com")).toBeTruthy();
    expect(table.getByText("green-grocers")).toBeTruthy();
    expect(table.getByText("Basic")).toBeTruthy();
    expect(table.getByText("No owner yet")).toBeTruthy();
    expect(table.getByText("No shop yet")).toBeTruthy();

    fireEvent.change(screen.getByLabelText("Sort tenants"), { target: { value: "joined-desc" } });
    await waitFor(() =>
      expect(api.listTenants).toHaveBeenCalledWith(
        expect.objectContaining({ sort: "joined", desc: true }),
      ),
    );
  });
});

describe("audit plain labels + filters (UX-048)", () => {
  it("subscription tab: plain operation, actor name, tenant name link, operation filter", async () => {
    api.listSubscriptionAuditPage.mockResolvedValue(page([
      { id: "a1", tenantId: "t1", tenantName: "Green Grocers", operation: "payment.submitted", entityType: "payment", entityId: "e1", actorId: "u1", actorName: "Ali Raza", reason: null, occurredAtUtc: "2026-12-16T10:00:00Z" },
    ]));
    wrap(<AuditPage />, "/platform/audit");
    // Anchor on the row (the plain label also exists as a filter option).
    expect(await screen.findByText("Ali Raza")).toBeTruthy();
    expect(screen.getAllByText("Payment submitted for review").length).toBeGreaterThanOrEqual(1);
    const tenantLink = screen.getByRole("link", { name: "Green Grocers" });
    expect(tenantLink.getAttribute("href")).toBe("/platform/tenants/t1?tab=activity");

    fireEvent.change(screen.getByLabelText("Filter by operation"), {
      target: { value: "subscription.grace_extended" },
    });
    await waitFor(() =>
      expect(api.listSubscriptionAuditPage).toHaveBeenCalledWith(
        1, 50, undefined, "subscription.grace_extended",
      ),
    );
  });

  it("identity tab: plain event, account name, acting admin", async () => {
    granted = new Set(["identity.users.read"]);
    api.listIdentityAuditPage.mockResolvedValue(page([
      { id: "a1", eventType: "identity.admin_user_updated", userId: "u2", userDisplayName: "Staff Member", userEmail: "staff@example.com", actorDisplayName: "Owner", detail: "actor:u1", occurredAtUtc: "2026-12-16T10:00:00Z" },
    ]));
    wrap(<AuditPage />, "/platform/audit");
    expect(await screen.findByText("Staff Member")).toBeTruthy();
    expect(screen.getAllByText("User account updated by admin").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText("by Owner")).toBeTruthy();
    expect(screen.queryByText(/actor:/)).toBeNull();
  });
});
