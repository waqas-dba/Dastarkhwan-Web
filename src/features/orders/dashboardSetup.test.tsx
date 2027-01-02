import { describe, expect, it, vi, beforeEach } from "vitest";
import { act, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import DashboardPage from "./DashboardPage";
import { ApiProblem } from "@/lib/api/problem";

/** Dashboard Continue-setup card (UX-003): driven by the wizard's own
 *  resume derivation, so stopping at any step shows the correct next
 *  step and a ready shop (or a staff member) never sees it. APIs are
 *  mocked at the module boundary — mock-API limits: no live backend,
 *  no real session/bootstrap. */

const state = vi.hoisted(() => ({
  tenants: [{ tenantId: "t1", name: "Test Foods", isOwner: true, isDefault: true }] as unknown[],
  store: null as null | Record<string, unknown>,
  branches: [] as Record<string, unknown>[],
  subscription: null as unknown,
  invoices: [] as unknown[],
  menu: { id: "menu1", name: "Main", isPublished: true, status: 1 } as Record<string, unknown>,
  menuItems: [{ id: "item1", productId: "p1", sectionId: "sec1" }] as unknown[],
  hoursError: false,
  deliveryError: false,
  readiness: null as null | Record<string, unknown>,
  selectedBranch: null as null | Record<string, unknown>,
}));

const completeBranch = (extra: Record<string, unknown> = {}) => ({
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
  status: 1,
  ...extra,
});

const readyStore = (extra: Record<string, unknown> = {}) => ({
  id: "s1",
  name: "Test Foods",
  slug: "test-foods",
  phone: "0300 1234567",
  whatsAppNumber: null,
  isPublic: true,
  status: 1,
  ...extra,
});

vi.mock("@/lib/auth/useSession", () => ({
  // Full usePermissions shape (src/lib/auth/useSession.ts): the real hook
  // always returns effectivePermissions as a Set (empty before access
  // answers) plus the access query state. A partial mock crashed
  // DashboardPage on effectivePermissions.size.
  usePermissions: () => {
    const permissions = [
      "orders.view",
      "store.view",
      "store.manage",
      "catalog.view",
      "catalog.manage",
      "subscription.view",
    ];
    const effectivePermissions = new Set(permissions);
    return {
      can: (p: string) => effectivePermissions.has(p),
      canTenant: (p: string) =>
        ["store.manage", "catalog.manage", "subscription.view"].includes(p),
      canInBranch: (p: string) => effectivePermissions.has(p),
      canAny: (ps: readonly string[]) => ps.some((p) => effectivePermissions.has(p)),
      canAll: (ps: readonly string[]) => ps.every((p) => effectivePermissions.has(p)),
      effectivePermissions,
      selectedBranchId: null,
      access: {
        isMember: true,
        isOwner: true,
        permissions,
        roles: ["Owner"],
        branches: [],
      },
      isLoading: false,
      isError: false,
      error: null,
      refetch: vi.fn(async () => undefined),
    };
  },
  useHasTenantScope: () => true,
  useMyTenants: () => ({ isSuccess: true, isLoading: false, data: state.tenants }),
}));

vi.mock("@/lib/auth/session", () => ({
  getSessionTenantId: () => "t1",
  getTenantSession: () => null,
  onSessionStartedObserved: () => () => {},
}));

vi.mock("@/lib/branch/BranchContext", () => ({
  useBranch: () => ({
    branches: [],
    selectedBranch: state.selectedBranch,
    selectedBranchId: (state.selectedBranch?.id as string | undefined) ?? null,
    selectBranch: vi.fn(),
    hasTenantWideAccess: true,
    isBranchOnly: false,
    isLoading: false,
    branchesUnavailable: false,
    refetch: vi.fn(),
  }),
}));

vi.mock("./api", () => ({
  ordersApi: {
    list: vi.fn(async () => ({ items: [], totalCount: 0, page: 1, pageSize: 30 })),
    get: vi.fn(async () => ({})),
    transition: vi.fn(async () => ({})),
    counts: vi.fn(async () => ({
      pendingConfirmation: 0,
      confirmed: 0,
      preparing: 0,
      ready: 0,
      completed: 0,
      rejected: 0,
      cancelled: 0,
    })),
    unreadCount: vi.fn(async () => 0),
    summary: vi.fn(async () => ({})),
    hourlyIncome: vi.fn(async () => ({ salesTotal: 0, totalOrders: 0, collectedAmount: 0, outstandingAmount: 0, hours: [] })),
    topProducts: vi.fn(async () => []),
  },
}));

vi.mock("@/features/store-admin/api", () => ({
  storeApi: {
    getStore: vi.fn(async () => {
      if (!state.store)
        throw new ApiProblem(404, "store.not_found", "This tenant has no store yet.");
      return state.store;
    }),
    listBranches: vi.fn(async () => ({
      items: state.branches,
      totalCount: state.branches.length,
      branchCount: state.branches.length,
      branchLimit: null,
      isUnlimited: true,
      isOverLimit: false,
    })),
    getHours: vi.fn(async () => {
      if (state.hoursError) throw new ApiProblem(500, "server.error", "Hours read failed.");
      return {
        timezone: "Asia/Karachi",
        weekly: [0, 1, 2, 3, 4, 5, 6].map((day) => ({
          day,
          intervals: [{ opensAt: "09:00:00", closesAt: "23:00:00" }],
        })),
        specialDates: [],
      };
    }),
  },
}));

vi.mock("@/features/catalog/api", () => ({
  publishAffectedMenus: vi.fn(async () => ({ published: [], failed: [], notLive: [], warnings: [] })),
  publishOutcomeNote: () => "Customers see it now.",
  catalogApi: {
    getDefaultMenu: vi.fn(async () => state.menu),
    publishCheck: vi.fn(async () => ({ problems: [], warnings: [], sectionCount: 1, itemCount: 1, dealCount: 0, hasUnpublishedChanges: false, isPublished: true })),
    getMenu: vi.fn(async () => ({
      menu: state.menu,
      sections: [{ id: "sec1", name: "Menu", isActive: true, displayOrder: 0 }],
      items: state.menuItems,
      branchIds: [],
    })),
  },
}));

vi.mock("@/features/onboarding/api", () => ({
  onboardingApi: {
    status: vi.fn(async () => ({
      stage: "ready",
      emailConfirmed: true,
      tenants: [],
      readiness: state.readiness,
    })),
  },
}));

vi.mock("@/features/catalog/PlanMenuNote", () => ({
  useMenuPlanBlocked: () => false,
}));

vi.mock("@/features/subscription/api", () => ({
  subscriptionApi: {
    alertsUnread: vi.fn(async () => 0),
    current: vi.fn(async () => {
      if (!state.subscription)
        throw new ApiProblem(404, "subscription.not_found", "No current subscription was found.");
      return state.subscription;
    }),
    operationsEntitled: vi.fn(async () => null),
    invoices: vi.fn(async () => state.invoices),
    commissionSummaryLite: vi.fn(async () => ({
      enablementMode: "None",
      hasCommissionHistory: false,
      openExceptionCount: 0,
      currency: "PKR",
    })),
  },
}));

vi.mock("@/features/delivery/api", () => ({
  deliveryApi: {
    getSettings: vi.fn(async () => {
      if (state.deliveryError) throw new ApiProblem(500, "server.error", "Delivery read failed.");
      return {
        branchId: "b1",
        enabled: false,
        deliveryFeeAmount: 0,
        deliveryRadiusKm: null,
        deliveryAreaType: "radius",
        deliveryPolygon: null,
        branchLatitude: 31.5,
        branchLongitude: 74.3,
      };
    }),
  },
}));

function renderDashboard() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={["/app"]}>
        <DashboardPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("dashboard Continue setup (UX-003)", () => {
  beforeEach(() => {
    state.tenants = [{ tenantId: "t1", name: "Test Foods", isOwner: true, isDefault: true }];
    state.store = readyStore();
    state.branches = [completeBranch()];
    state.subscription = {
      id: "sub1",
      planId: "plan1",
      planName: "Starter",
      status: 1,
      entitlements: [],
    };
    state.invoices = [];
    state.menu = { id: "menu1", name: "Main", isPublished: true, status: 1 };
    state.menuItems = [{ id: "item1", productId: "p1", sectionId: "sec1" }];
    state.hoursError = false;
    state.deliveryError = false;
    state.readiness = null;
    state.selectedBranch = null;
  });

  it("ready shop sees no setup card", async () => {
    renderDashboard();
    expect(await screen.findByText("No new orders right now")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Continue setup" })).not.toBeInTheDocument();
  });

  it("stopped before contacts: card names step 2 of 8", async () => {
    state.store = readyStore({ phone: null, status: 0 });
    renderDashboard();
    expect(await screen.findByText(/Step 2 of 8 — Contact numbers\./)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Continue setup" })).toBeInTheDocument();
  });

  it("stopped before plan: card names step 3 of 8", async () => {
    state.subscription = null;
    renderDashboard();
    expect(await screen.findByText(/Step 3 of 8 — Your plan\./)).toBeInTheDocument();
  });

  it("stopped before first food: card names step 7 of 8", async () => {
    state.menu = { id: "menu1", name: "Main", isPublished: false, status: 1 };
    state.menuItems = [];
    renderDashboard();
    expect(await screen.findByText(/Step 7 of 8 — Your first food\./)).toBeInTheDocument();
  });

  it("everything done but shop not open: card names step 8 of 8", async () => {
    state.store = readyStore({ status: 0 });
    state.branches = [completeBranch({ status: 0 })];
    renderDashboard();
    expect(await screen.findByText(/Step 8 of 8 — Open your shop\./)).toBeInTheDocument();
  });

  it("no store yet: card names step 1 of 8", async () => {
    state.store = null;
    renderDashboard();
    expect(await screen.findByText(/Step 1 of 8 — Your shop\./)).toBeInTheDocument();
  });

  it("staff member is never sent into owner setup", async () => {
    state.tenants = [{ tenantId: "t1", name: "Test Foods", isOwner: false, isDefault: true }];
    state.store = readyStore({ phone: null, status: 0 });
    renderDashboard();
    expect(await screen.findByText("No new orders right now")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Continue setup" })).not.toBeInTheDocument();
  });

  it("MF1: failed hours read never nags a ready shop", async () => {
    state.hoursError = true;
    renderDashboard();
    expect(await screen.findByText("No new orders right now")).toBeInTheDocument();
    // Give the failed read time to settle into the derivation.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    expect(screen.queryByRole("link", { name: "Continue setup" })).not.toBeInTheDocument();
  });

  it("MVP-02: backend readiness drives the card over local derivation", async () => {
    // Local facts look ready, but the backend says the menu leg is
    // missing (e.g. no sellable item) — the card must follow readiness.
    state.readiness = {
      tenantId: "t1",
      scope: "tenant",
      setupComplete: false,
      nextStep: "menu.sellable_item",
      requirements: [
        {
          key: "menu.sellable_item",
          state: "missing",
          label: "Add a food customers can order",
          missingCodes: [],
        },
      ],
      warnings: [],
      branches: [],
    };
    renderDashboard();
    expect(
      await screen.findByText(/Step 7 of 8 — Your first food\./),
    ).toBeInTheDocument();
    expect(screen.getByText(/Next task: Add a food customers can order\./)).toBeInTheDocument();
  });

  it("MF1: failed delivery read never nags a ready shop", async () => {
    state.deliveryError = true;
    renderDashboard();
    expect(await screen.findByText("No new orders right now")).toBeInTheDocument();
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    expect(screen.queryByRole("link", { name: "Continue setup" })).not.toBeInTheDocument();
  });

  it("downgrade bill open: renewal copy, never a false upgrade restriction", async () => {
    state.subscription = {
      id: "sub1", planId: "plan-growth", planName: "Growth", status: "Active",
      agreedPrice: 2999, currency: "PKR", billingCycle: 0,
      currentPeriodEndsAtUtc: new Date(Date.now() + 10 * 86_400_000).toISOString(),
      pendingPlanChangeStatus: "Pending", pendingPlanName: "Starter",
      pendingChangeDirection: "Downgrade", operationsRestricted: false,
      entitlements: [],
    };
    state.invoices = [
      { id: "inv1", number: "INV-1", purpose: "PlanChange", outstanding: 1500, currency: "PKR", status: "Issued" },
    ];
    renderDashboard();
    expect(await screen.findByText(/Plan change waiting: Starter starts at renewal/)).toBeInTheDocument();
    expect(screen.queryByText(/Normal shop work is restricted/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Upgrade to Starter/)).not.toBeInTheDocument();
  });

  it("upgrade direction pending: shop works normally, new plan not active", async () => {
    state.subscription = {
      id: "sub1", planId: "plan-starter", planName: "Starter", status: "Active",
      agreedPrice: 1500, currency: "PKR", billingCycle: 0,
      currentPeriodEndsAtUtc: new Date(Date.now() + 10 * 86_400_000).toISOString(),
      pendingPlanChangeStatus: "Pending", pendingPlanName: "Growth",
      pendingChangeDirection: "Upgrade", operationsRestricted: false,
      entitlements: [],
    };
    state.invoices = [
      { id: "inv1", number: "INV-1", purpose: "PlanChange", outstanding: 2999, currency: "PKR", status: "Issued" },
    ];
    renderDashboard();
    expect(await screen.findByText(/Upgrade to Growth is not active yet/)).toBeInTheDocument();
    expect(screen.getByText(/working normally on/)).toBeInTheDocument();
    expect(screen.queryByText(/Normal shop work is restricted/)).not.toBeInTheDocument();
  });

  it("D1: pending-upgrade open shop gets no setup story, even when readiness names the plan leg", async () => {
    // Fully set-up open shop, upgrade difference unpaid: dashboard
    // must not turn it into "Finish setting up / Choose a plan".
    state.subscription = {
      id: "sub1", planId: "plan-basic", planName: "Basic", status: "Active",
      agreedPrice: 1000, currency: "PKR", billingCycle: 0,
      currentPeriodEndsAtUtc: new Date(Date.now() + 10 * 86_400_000).toISOString(),
      pendingPlanChangeStatus: "Pending", pendingPlanName: "Pro",
      pendingChangeDirection: "Upgrade", operationsRestricted: true,
      entitlements: [],
    };
    state.invoices = [
      { id: "inv1", number: "INV-1", purpose: "PlanChange", outstanding: 2000, currency: "PKR", status: "Issued" },
    ];
    state.selectedBranch = completeBranch();
    const req = (key: string, reqState: string, label: string) => ({
      key, state: reqState, label, missingCodes: [],
    });
    state.readiness = {
      tenantId: "t1",
      scope: "tenant",
      setupComplete: false,
      nextStep: "plan.entitled",
      requirements: [
        req("store.contact", "satisfied", "Contact numbers"),
        req("plan.entitled", "missing", "Choose a plan that is on"),
        req("branch.exists", "satisfied", "Your main branch"),
        req("menu.published", "satisfied", "Menu live"),
        req("store.active", "satisfied", "Shop open"),
        req("branch.active", "satisfied", "Branch open"),
      ],
      warnings: [],
      branches: [],
    };
    renderDashboard();
    expect(await screen.findByText(/active — upgrade waiting/)).toBeInTheDocument();
    expect(screen.getByText(/working normally on/)).toBeInTheDocument();
    expect(screen.queryByText(/Normal shop work is restricted/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Finish setting up your restaurant/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Step 3 of 8/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Choose a plan/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Paused — plan needed/)).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Continue setup" })).not.toBeInTheDocument();
  });

  it("pending upgrade: plan reads active — upgrade waiting, never ended", async () => {
    state.subscription = {
      id: "sub1", planId: "plan-starter", planName: "Starter", status: "Active",
      agreedPrice: 1500, currency: "PKR", billingCycle: 0,
      currentPeriodEndsAtUtc: new Date(Date.now() + 10 * 86_400_000).toISOString(),
      pendingPlanChangeStatus: "Pending", pendingPlanName: "Growth",
      pendingChangeDirection: "Upgrade", operationsRestricted: true,
      entitlements: [],
    };
    state.invoices = [
      { id: "inv1", number: "INV-1", purpose: "PlanChange", outstanding: 2999, currency: "PKR", status: "Issued" },
    ];
    renderDashboard();
    expect(await screen.findByText(/active — upgrade waiting/)).toBeInTheDocument();
    expect(screen.getByText(/working normally on/)).toBeInTheDocument();
    expect(screen.queryByText(/Normal shop work is restricted/)).not.toBeInTheDocument();
    expect(screen.queryByText(/— ended/)).not.toBeInTheDocument();
  });
});
