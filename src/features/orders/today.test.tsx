import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import DashboardPage from "./DashboardPage";
import type { OrderSummary } from "./api";

/** Today home: new orders answerable inline, refuse needs a reason, honest
 *  empty state, sales only for billing/manager eyes. APIs are mocked at the
 *  module boundary (same style as mobileNav.test.tsx). */

const pendingOrder: OrderSummary = {
  id: "o1",
  orderNumber: "A-101",
  branchId: "b1",
  channel: 0,
  orderType: 2, // Delivery
  status: 0, // PendingConfirmation
  paymentStatus: 0,
  fulfillmentStatus: 0,
  customerName: "Ali Raza",
  total: 1450,
  currency: "PKR",
  amountPaid: 0,
  createdAtUtc: new Date(Date.now() - 4 * 60_000).toISOString(),
};

const state = vi.hoisted(() => ({
  permissions: [] as string[],
  pending: [] as unknown[],
  transition: vi.fn(async () => ({})),
  summary: vi.fn(async (..._args: unknown[]) => ({ salesTotal: 8200, totalOrders: 9, completedOrders: 8, collectedAmount: 7000, outstandingAmount: 1200 })),
  listCalls: [] as { status?: string; branchId?: string }[],
  countsCalls: [] as (string | undefined)[],
  planBlocked: false,
  branchStatus: "Active",
  detailFails: false,
  accessKnown: true,
  storeCalls: 0,
  selectedBranchId: "b1",
  unreadCalls: [] as (string | undefined)[],
  hourlyFails: false,
  hourlyCalls: [] as unknown[][],
  topCalls: 0,
  planEntitlements: [] as unknown[],
  kitchenState: "included",
  accessBranches: [] as { branchId: string; roles: string[]; permissions: string[] }[],
  liveSummaryCalls: 0,
  activityCalls: 0,
  activityData: { items: [] as unknown[], unseenCount: 0, checkCount: 0 },
  bulkAvailability: vi.fn(async () => ({ changed: 1 })),
  publishOutcome: { published: ["Main"], failed: [] as unknown[], notLive: [], warnings: [] },
  publishCalls: [] as unknown[],
  isOwner: true,
  roles: ["Owner"] as string[],
  commissionCalls: 0,
  commissionData: { enablementMode: "None", hasCommissionHistory: false, openExceptionCount: 0, currency: "PKR" } as Record<string, unknown>,
}));

vi.mock("@/lib/auth/useSession", () => ({
  usePermissions: () => ({
    can: (p: string) => state.permissions.includes(p),
    canTenant: (p: string) => state.permissions.includes(p),
    access: state.accessKnown
      ? { isMember: true, isOwner: state.isOwner, permissions: state.permissions, roles: state.roles, branches: state.accessBranches }
      : undefined,
    effectivePermissions: new Set(state.permissions),
    isLoading: false,
    isError: false,
    error: null,
    refetch: vi.fn(async () => ({})),
  }),
  useHasTenantScope: () => true,
  useMyTenants: () => ({
    isSuccess: true,
    isLoading: false,
    data: [{ tenantId: "t1", name: "Test Foods", isOwner: state.isOwner, isDefault: true }],
  }),
}));

vi.mock("@/lib/branch/BranchContext", () => ({
  useBranch: () => ({
    branches: [
      { branchId: "b1", name: "Main Branch", status: state.branchStatus, isMain: true, accessLevel: "tenant", roles: [], permissions: [] },
    ],
    selectedBranch: { branchId: "b1", name: "Main Branch", status: state.branchStatus, isMain: true, accessLevel: "tenant", roles: [], permissions: [] },
    selectedBranchId: state.selectedBranchId,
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
    list: vi.fn(async (f: { status?: string; branchId?: string }) => {
      state.listCalls.push(f);
      const items = f.status === "0" ? state.pending : [];
      return { items, totalCount: items.length, page: 1, pageSize: 30 };
    }),
    get: vi.fn(async (id: string) => {
      if (state.detailFails) throw new Error("detail down");
      return {
      ...pendingOrder,
      id,
      concurrencyStamp: "stamp-1",
      items: [
        { id: "i1", menuItemId: "m1", productName: "Burger", quantity: 2, unitPrice: 500, lineTotal: 1000, modifiers: [] },
        { id: "i2", menuItemId: "m2", productName: "Fries", quantity: 1, unitPrice: 450, lineTotal: 450, modifiers: [] },
      ],
      };
    }),
    transition: (...args: unknown[]) => state.transition(...(args as [])),
    counts: vi.fn(async (branchId?: string) => {
      state.countsCalls.push(branchId);
      return { pendingConfirmation: 1, confirmed: 4, preparing: 5, ready: 6, completed: 7, rejected: 0, cancelled: 0 };
    }),
    unreadCount: vi.fn(async (branchId?: string) => {
      state.unreadCalls.push(branchId);
      return branchId === "b2" ? 7 : 1;
    }),
    summary: (...args: unknown[]) => state.summary(...(args as [])),
    hourlyIncome: vi.fn(async (...args: unknown[]) => {
      state.hourlyCalls.push(args);
      if (state.hourlyFails) throw new Error("hourly down");
      return {
        date: args[0], branchId: args[1] ?? null, timeZoneId: "Asia/Karachi", currency: "PKR",
        totalOrders: 9, completedOrders: 8, salesTotal: 8200, collectedAmount: 7000, outstandingAmount: 1200,
        hours: Array.from({ length: 24 }, (_, h) => ({
          hour: h, totalOrders: h === 20 ? 4 : 0, completedOrders: h === 20 ? 4 : 0,
          salesTotal: h === 19 ? 2000 : h === 20 ? 3500 : h === 21 ? 2700 : 0,
          collectedAmount: 0, outstandingAmount: 0,
        })),
      };
    }),
    todayLiveSummary: vi.fn(async () => {
      state.liveSummaryCalls += 1;
      return { deliveryToSend: 0, deliveryOnWay: 0, tablesBillAsked: 0, tablesEating: 0, codOrderCount: 0, cashCollected: 5900, bankCollected: 1100 };
    }),
    topProducts: vi.fn(async () => {
      state.topCalls += 1;
      return [{ menuItemId: "m1", productName: "Chicken Biryani", quantitySold: 18, revenue: 6300, orderCount: 15 }];
    }),
  },
}));

vi.mock("@/features/store-admin/api", () => ({
  storeApi: {
    getStore: vi.fn(async () => {
      state.storeCalls += 1;
      return { id: "s1", name: "Test Foods", slug: "test-foods", isPublic: true, status: 1 };
    }),
    getHours: vi.fn(async () => ({ timezone: "Asia/Karachi", weekly: [], specialDates: [], status: null })),
    listBranches: vi.fn(async () => ({
      items: [{ id: "b1", name: "Main Branch", timezone: "Asia/Karachi", status: 1 }],
      totalCount: 1,
      branchCount: 1,
      branchLimit: null,
      isUnlimited: true,
      isOverLimit: false,
    })),
  },
}));

vi.mock("@/features/catalog/api", () => ({
  publishAffectedMenus: vi.fn(async (opts: unknown) => {
    state.publishCalls.push(opts);
    return state.publishOutcome;
  }),
  publishOutcomeNote: (outcome: { published: string[] }) =>
    outcome.published.length ? "Customers see it now." : "It is not live for customers yet.",
  catalogApi: {
    bulkAvailability: (...args: unknown[]) => state.bulkAvailability(...(args as [])),
    activityToday: vi.fn(async () => {
      state.activityCalls += 1;
      return state.activityData;
    }),
    getDefaultMenu: vi.fn(async () => ({ id: "menu1", name: "Main", isPublished: true, hasUnpublishedChanges: false, status: 1 })),
    getMenu: vi.fn(async () => ({
      menu: { id: "menu1", isPublished: true },
      sections: [{ id: "sec1", name: "Mains" }],
      items: [
        { id: "i1", productName: "Burger", isAvailable: true },
        { id: "i2", productName: "Fries", isAvailable: false },
      ],
      branchIds: ["b1"],
    })),
    publishCheck: vi.fn(async () => ({ problems: [], warnings: [], sectionCount: 1, itemCount: 2, dealCount: 1, hasUnpublishedChanges: false, isPublished: true })),
  },
}));

vi.mock("@/features/catalog/PlanMenuNote", () => ({
  useMenuPlanBlocked: () => state.planBlocked,
}));

vi.mock("@/features/subscription/api", () => ({
  subscriptionApi: {
    alertsUnread: vi.fn(async () => 0),
    // Continue-setup derivation reads the plan gate (UX-003).
    current: vi.fn(async () => ({
      id: "sub1", planId: "plan1", planName: "Starter", status: 1,
      agreedPrice: 2000, currency: "PKR",
      currentPeriodEndsAtUtc: new Date(Date.now() + 27 * 86400000).toISOString(),
      entitlements: state.planEntitlements,
    })),
    invoices: vi.fn(async () => []),
    kitchenBoardAccess: vi.fn(async () => ({ state: state.kitchenState })),
    commissionSummaryLite: vi.fn(async () => {
      state.commissionCalls += 1;
      return state.commissionData;
    }),
    operationsEntitled: vi.fn(async () => null),
  },
}));

function renderToday() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={["/app"]}>
        <DashboardPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  state.permissions = ["orders.view", "orders.update", "orders.create", "store.view", "store.manage", "catalog.view", "catalog.manage"];
  state.pending = [pendingOrder];
  state.transition.mockClear();
  state.summary.mockClear();
  state.listCalls = [];
  state.countsCalls = [];
  state.planBlocked = false;
  state.branchStatus = "Active";
  state.detailFails = false;
  state.accessKnown = true;
  state.storeCalls = 0;
  state.selectedBranchId = "b1";
  state.unreadCalls = [];
  state.hourlyFails = false;
  state.hourlyCalls = [];
  state.topCalls = 0;
  state.planEntitlements = [];
  state.kitchenState = "included";
  state.accessBranches = [];
  state.liveSummaryCalls = 0;
  state.activityCalls = 0;
  state.activityData = { items: [], unseenCount: 0, checkCount: 0 };
  state.bulkAvailability.mockClear();
  state.publishCalls = [];
  state.publishOutcome = { published: ["Main"], failed: [], notLive: [], warnings: [] };
  state.isOwner = true;
  state.roles = ["Owner"];
  state.commissionCalls = 0;
  state.commissionData = { enablementMode: "None", hasCommissionHistory: false, openExceptionCount: 0, currency: "PKR" };
});

describe("Today home", () => {
  it("renders a new order inline with type, item count and total", async () => {
    renderToday();
    expect(
      (await screen.findAllByText((_, el) => el?.tagName === "BDI" && el.textContent === "A-101")).length,
    ).toBeGreaterThan(0);
    // Customer · type · item count (type is its own bold span since the
    // dine-in table label landed, so match the parts, not one string).
    expect(await screen.findByText(/Ali Raza/)).toBeInTheDocument();
     expect(screen.getAllByText(/Delivery/).length).toBeGreaterThan(0);
    expect(await screen.findByText(/3 items/)).toBeInTheDocument();
    expect(screen.getAllByText(/1,450/).length).toBeGreaterThan(0);
    expect(screen.queryByLabelText("Working branch: Main Branch")).toBeNull(); // single branch: no selector in title
    expect(screen.getByText("Open")).toBeInTheDocument();
  });

  it("badge uses the one status vocabulary: owner-paused is not bare 'Paused' (UX-010)", async () => {
    state.branchStatus = "Suspended";
    renderToday();
    expect(await screen.findByText("Paused by you")).toBeInTheDocument();
    expect(screen.queryByText("Paused")).toBeNull();
    expect(screen.queryByText("Open")).toBeNull();
  });

  it("badge names a closed branch 'Closed forever', not bare 'Closed' (UX-010)", async () => {
    state.branchStatus = "Closed";
    renderToday();
    expect(await screen.findByText("Closed forever")).toBeInTheDocument();
    expect(screen.queryByText("Closed")).toBeNull();
  });

  it("Accept calls the transition API once with targetStatus 1", async () => {
    renderToday();
    const accept = await screen.findByRole("button", { name: "Accept order A-101" });
    // Disabled until the detail read (with its concurrency stamp) lands.
    await waitFor(() => expect(accept).not.toBeDisabled());
    fireEvent.click(accept);
    await waitFor(() => expect(state.transition).toHaveBeenCalledTimes(1));
    expect(state.transition).toHaveBeenCalledWith("o1", 1, null, "stamp-1");
    expect(await screen.findByText("Order A-101 accepted.")).toBeInTheDocument();
  });

  it("Refuse cannot submit until a reason is chosen, then sends it", async () => {
    renderToday();
    const refuse = await screen.findByRole("button", { name: "Refuse order A-101" });
    await waitFor(() => expect(refuse).not.toBeDisabled());
    fireEvent.click(refuse);
    const submit = await screen.findByRole("button", { name: "Refuse order" });
    expect(submit).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Kitchen is too busy right now" }));
    expect(submit).not.toBeDisabled();
    fireEvent.click(submit);
    await waitFor(() => expect(state.transition).toHaveBeenCalledTimes(1));
    expect(state.transition).toHaveBeenCalledWith(
      "o1",
      5,
      "Kitchen is too busy right now",
      "stamp-1",
    );
    expect(await screen.findByText("Order A-101 refused.")).toBeInTheDocument();
  });

  it("Refuse chip plus optional note sends both, same pattern as detail (UX-043)", async () => {
    renderToday();
    const refuse = await screen.findByRole("button", { name: "Refuse order A-101" });
    await waitFor(() => expect(refuse).not.toBeDisabled());
    fireEvent.click(refuse);
    fireEvent.click(screen.getByRole("button", { name: "We are closing now" }));
    fireEvent.change(screen.getByLabelText("Add a note (optional)"), {
      target: { value: "last order at 10" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Refuse order" }));
    await waitFor(() => expect(state.transition).toHaveBeenCalledTimes(1));
    expect(state.transition).toHaveBeenCalledWith(
      "o1",
      5,
      "We are closing now — last order at 10",
      "stamp-1",
    );
  });

  it("shows the plain empty state when no orders are waiting", async () => {
    state.pending = [];
    // Orders-only job: no shop/setup cards, shop open, nothing waiting.
    state.permissions = ["orders.view", "orders.update"];
    renderToday();
    expect(await screen.findByText("No new orders right now")).toBeInTheDocument();
    expect(screen.getByText(/Checks every 30 seconds/)).toBeInTheDocument();
  });

  it("hides sales (and never calls summary) without billing/manager permission", async () => {
    renderToday();
    await screen.findAllByText("A-101");
    expect(screen.queryByText(/Income today/)).not.toBeInTheDocument();
    expect(state.summary).not.toHaveBeenCalled();
    expect(state.hourlyCalls).toHaveLength(0);
  });

  it("income trimmed: total, finished/orders, Cash/Bank/still due — no hourly graph/peak/average", async () => {
    state.permissions = [...state.permissions, "billing.view"];
    renderToday();
    expect(await screen.findByText(/8,200/)).toBeInTheDocument();
    expect(screen.getByText(/Income today/)).toBeInTheDocument();
    expect(screen.getByText("8 finished of 9 orders")).toBeInTheDocument();
    expect(screen.getAllByText("Cash").length).toBeGreaterThan(0);
    expect(screen.getByText(/5,900/)).toBeInTheDocument();
    expect(screen.getByText("Bank")).toBeInTheDocument();
    expect(screen.getByText(/1,100/)).toBeInTheDocument();
    expect(screen.getByText(/Still due/)).toBeInTheDocument();
    expect(screen.queryByText(/Peak/)).not.toBeInTheDocument();
    expect(screen.queryByRole("img", { name: /Income by hour/ })).not.toBeInTheDocument();
    expect(screen.queryByText("Average")).not.toBeInTheDocument();
    expect(screen.queryByText("Discounts")).not.toBeInTheDocument();
    expect(state.hourlyCalls).toHaveLength(0);
  });

  it("filters counts, list and sales to the selected branch named in the header", async () => {
    state.permissions = [...state.permissions, "billing.view"];
    renderToday();
    expect(screen.queryByLabelText(/Working branch/)).toBeNull(); // single branch: no selector
    await waitFor(() => expect(state.listCalls.length).toBeGreaterThan(0));
    expect(state.listCalls.every((f) => f.branchId === "b1")).toBe(true);
    await waitFor(() => expect(state.summary).toHaveBeenCalled());
    expect(state.summary.mock.calls[0]?.[2]).toBe("b1");
    expect(state.hourlyCalls).toHaveLength(0); // graph removed: no hourly read
  });

  it("keeps Accept/Refuse disabled with a retry note when order details fail to load", async () => {
    state.detailFails = true;
    renderToday();
    const accept = await screen.findByRole("button", { name: "Accept order A-101" });
    expect(await screen.findByText(/Order details could not be loaded/)).toBeInTheDocument();
    expect(accept).toBeDisabled();
    expect(screen.getByRole("button", { name: "Refuse order A-101" })).toBeDisabled();
    expect(screen.getAllByRole("button", { name: "Try again" }).length).toBeGreaterThan(0);
    fireEvent.click(accept);
    expect(state.transition).not.toHaveBeenCalled();
  });

  it("sold-out shortcut does not promise marking sold out when the plan blocks menu changes", async () => {
    state.planBlocked = true;
    renderToday();
    expect(await screen.findByText(/Menu changes are paused by your plan/)).toBeInTheDocument();
    expect(screen.queryByText(/Mark it sold out so customers stop ordering it/)).not.toBeInTheDocument();
  });

  it("orders-now counts come from the one counts query (PERF-04)", async () => {
    renderToday();
    expect(await screen.findByRole("link", { name: "Accepted 4" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Preparing 5" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Ready 6" })).toBeInTheDocument();
    expect(state.countsCalls).toEqual(["b1"]);
    // Waiting queue (0) + bounded oldest-first active lists (1/2/3).
    expect(new Set(state.listCalls.map((f) => f.status))).toEqual(new Set(["0", "1", "2", "3"]));
  });

  it("does not fire GET /store before access is known (02 §4.9)", async () => {
    state.accessKnown = false;
    state.permissions = [];
    renderToday();
    // Give queries a chance to fire; the store read must stay gated.
    await new Promise((r) => setTimeout(r, 50));
    expect(state.storeCalls).toBe(0);
  });

  it("empty permissions say so plainly instead of a silently empty Today (owner 2026-12-18)", async () => {
    state.permissions = [];
    renderToday();
    expect(await screen.findByText(/No work is assigned to your account yet/)).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Try again" }).length).toBeGreaterThan(0);
  });

  it("frequent tools row never duplicates New order (shell header/centre owns the one)", async () => {
    renderToday();
    await screen.findAllByText("A-101");
    const tools = screen.getByLabelText("Frequent tools");
    expect(tools.querySelectorAll('a[href="/app/orders/new"]')).toHaveLength(0);
  });

  it("hides Accept/Refuse without orders.update", async () => {
    state.permissions = ["orders.view"];
    renderToday();
    await screen.findAllByText("A-101");
    expect(screen.queryByRole("button", { name: "Accept order A-101" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Refuse order A-101" })).not.toBeInTheDocument();
    expect(screen.getByText(/does not include accepting or refusing/)).toBeInTheDocument();
  });
});

describe("Today Do-now queue and honest sales", () => {
  it("do now first: waiting badge, oldest queue, no attention duplication", async () => {
    renderToday();
    const doNow = await screen.findByLabelText("Do now");
    await waitFor(() => expect(doNow.textContent).toContain("1 waiting"));
    expect(screen.queryByLabelText("Needs attention")).not.toBeInTheDocument();
  });

  it("nothing waiting: All clear instead of duplicated zero chips", async () => {
    state.pending = [];
    // Orders-only job: no shop/setup cards, shop open, nothing waiting.
    state.permissions = ["orders.view", "orders.update"];
    renderToday();
    const doNow = await screen.findByLabelText("Do now");
    await waitFor(() => expect(doNow.textContent).toContain("All clear"));
    expect(doNow.textContent).toContain("No new orders right now");
  });

  it("sales summary with missing fields is Could not check, never fake zero", async () => {
    state.permissions = [...state.permissions, "billing.view"];
    state.hourlyFails = true;
    state.summary.mockResolvedValueOnce({ salesTotal: 0 } as never);
    renderToday();
    expect(await screen.findByText(/Could not check today's sales/)).toBeInTheDocument();
    expect(screen.queryByText(/Peak/)).not.toBeInTheDocument();
  });

  it("sales failure is Could not check with retry", async () => {
    state.permissions = [...state.permissions, "billing.view"];
    state.hourlyFails = true;
    state.summary.mockRejectedValueOnce(new Error("down"));
    renderToday();
    expect(await screen.findByText(/Could not check today's sales/)).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Try again" }).length).toBeGreaterThan(0);
  });
});

describe("Today priority order (owner 2027-01-02)", () => {
  it("Live, Money, Menu in masonry, then Shop; no duplicate Menu Live/Alerts rows", async () => {
    renderToday();
    const shopPlan = await screen.findByLabelText("Shop and plan");
    const menu = await screen.findByLabelText("Menu");
    const doNow = await screen.findByLabelText("Do now");
    const ordersNow = await screen.findByLabelText("Orders now");
    // Urgent > Live > Money > Menu > Branches > Team > Shop.
    expect(doNow.compareDocumentPosition(ordersNow) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(menu.compareDocumentPosition(shopPlan) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(menu.closest("[data-masonry]")).not.toBeNull();
    expect(shopPlan.textContent).not.toContain("unread");
    expect(shopPlan.textContent).not.toContain("Live");
    expect(menu.textContent).toContain("Live");
  });
});

describe("Today prototype contextual cards", () => {
  it("queue shows 3 oldest with +more View all, late in red words", async () => {
    state.pending = [30, 20, 10, 5, 1].map((mins, i) => ({
      ...pendingOrder,
      id: `o${i + 1}`,
      orderNumber: `A-10${i + 1}`,
      createdAtUtc: new Date(Date.now() - mins * 60_000).toISOString(),
    }));
    renderToday();
    const doNow = await screen.findByLabelText("Do now");
    await waitFor(() => expect(doNow.textContent).toContain("5 waiting"));
    expect(doNow.textContent).toContain("+2 more · See all");
    expect(doNow.textContent).toContain("late");
    expect(screen.getAllByRole("button", { name: /^Accept order/ })).toHaveLength(3);
  });

  it("Basic: top-food line absent when reports.advanced known-absent, query never fires", async () => {
    state.permissions = [...state.permissions, "billing.view", "subscription.view"];
    renderToday();
    await screen.findByText(/Income today/);
    expect(screen.queryByText(/Top food today/)).not.toBeInTheDocument();
    expect(state.topCalls).toBe(0);
  });

  it("Premium: one top-food line inside Income, no Top foods card/revenue/share", async () => {
    state.permissions = [...state.permissions, "billing.view", "subscription.view"];
    state.planEntitlements = [{ featureKey: "reports.advanced", booleanValue: true }];
    renderToday();
    const income = await screen.findByLabelText("Income today");
    await waitFor(() => expect(income.textContent).toContain("Top food today"));
    expect(income.textContent).toContain("Chicken Biryani");
    expect(income.textContent).toContain("18 sold");
    expect(income.textContent).not.toContain("6,300");
    expect(screen.queryByLabelText("Top foods today")).not.toBeInTheDocument();
  });

  it("Basic: kitchen tool absent when kitchen board not included; collect/share contextual", async () => {
    state.permissions = [...state.permissions, "kitchen.view", "billing.view"];
    state.kitchenState = "not_included";
    renderToday();
    const tools = await screen.findByLabelText("Frequent tools");
    await waitFor(() => expect(tools.textContent).toContain("Share menu"));
    expect(tools.textContent).not.toContain("Kitchen ready");
    // No payments.confirm -> no Collect cash even with outstanding.
    expect(tools.textContent).not.toContain("Collect cash");
    expect(tools.textContent).toContain("Pickup ready");
  });

  it("collect cash appears with payments.confirm and outstanding money", async () => {
    state.permissions = [...state.permissions, "billing.view", "payments.confirm"];
    renderToday();
    const tools = await screen.findByLabelText("Frequent tools");
    await waitFor(() => expect(tools.textContent).toContain("Collect cash"));
    expect(tools.textContent).toContain("1,200");
  });

  it("menu and shop-plan cards show real counts and plan", async () => {
    state.permissions = [...state.permissions, "subscription.view"];
    renderToday();
    const menu = await screen.findByLabelText("Menu");
    await waitFor(() => expect(menu.textContent).toContain("Live"));
    expect(menu.textContent).toContain("Sold out");
    expect(menu.textContent).toContain("Draft changes");
    expect(menu.textContent).toContain("To check");
    expect(menu.textContent).not.toContain("Foods");
    expect(menu.textContent).not.toContain("Groups");
    expect(menu.textContent).not.toContain("Add food");
    expect(menu.textContent).not.toContain("Mark sold out");
    expect(menu.textContent).not.toContain("See as customer");
    const shopPlan = screen.getByLabelText("Shop and plan");
    await waitFor(() => expect(shopPlan.textContent).toContain("Starter · active"));
    expect(shopPlan.textContent).toContain("27 days left");
    expect(menu.closest("[data-masonry]")).not.toBeNull();
    expect(shopPlan.textContent).not.toContain("unread");
  });
});

describe("Today review fixes 2027-01-02 (live summary gate, manager changes, sold-out republish)", () => {
  it("branch manager (branch-scoped catalog.manage, no tenant store.manage) sees Changes today with unseen/check counts", async () => {
    state.permissions = ["orders.view", "catalog.view"];
    state.accessBranches = [
      { branchId: "b1", roles: ["Branch Manager"], permissions: ["catalog.manage", "catalog.view", "orders.view"] },
    ];
    state.activityData = {
      items: [{
        id: "a1", occurredAtUtc: new Date().toISOString(), actorName: "Ali", actorRole: "Manager",
        title: "Price changed — Burger", oldValue: "Rs 500", newValue: "Rs 550", isLive: true, risk: true,
      }],
      unseenCount: 2,
      checkCount: 1,
    };
    renderToday();
    expect(await screen.findByText("Changes today")).toBeInTheDocument();
    expect(screen.getByText("2 new")).toBeInTheDocument();
    expect(screen.getByText("1 to check")).toBeInTheDocument();
    expect(screen.queryByLabelText("Menu")).not.toBeInTheDocument();
  });

  it("cashier (orders.view only): no Changes today, no activity or live-summary polling", async () => {
    state.permissions = ["orders.view", "catalog.view"];
    state.accessBranches = [
      { branchId: "b1", roles: ["Cashier"], permissions: ["orders.view", "catalog.view"] },
    ];
    renderToday();
    await screen.findByLabelText("Frequent tools");
    await waitFor(() => expect(state.countsCalls.length).toBeGreaterThan(0));
    expect(screen.queryByText("Changes today")).not.toBeInTheDocument();
    expect(state.activityCalls).toBe(0);
    expect(state.liveSummaryCalls).toBe(0);
  });

  it("Mark sold out republishes the menu before claiming customers see it; failure is a plain retry in the sheet", async () => {
    state.publishOutcome = {
      published: [],
      failed: [{ name: "Main", error: new Error("down"), wasPublished: true }],
      notLive: [],
      warnings: [],
    };
    renderToday();
    const tools = await screen.findByLabelText("Frequent tools");
    await waitFor(() => expect(tools.textContent).toContain("Mark sold out"));
    const { within } = await import("@testing-library/react");
    fireEvent.click(within(tools).getByRole("button", { name: "Mark sold out" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: /Burger/ }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Mark sold out" }));
    expect(await within(dialog).findByText(/customers do not see it yet/)).toBeInTheDocument();
    expect(state.bulkAvailability).toHaveBeenCalledWith(
      expect.objectContaining({ menuId: "menu1", menuItemIds: ["i1"], target: 0, isAvailable: false, branchId: null }),
    );
    expect(state.publishCalls).toEqual([{ onlyMenuIds: ["menu1"] }]);
    // Retry from the same sheet: same write + republish, now live.
    state.publishOutcome = { published: ["Main"], failed: [], notLive: [], warnings: [] };
    fireEvent.click(within(dialog).getByRole("button", { name: "Mark sold out" }));
    expect(
      await screen.findByText(/Burger is sold out today\. It comes back tomorrow morning by itself\. Customers see it now\./),
    ).toBeInTheDocument();
    expect(state.publishCalls).toHaveLength(2);
  });
});

describe("Dashboard commission strip (owner-only, born-dark absent)", () => {
  const liveAccepted = {
    enablementMode: "Live", hasCommissionHistory: false, openExceptionCount: 0,
    currency: "PKR", effectiveRatePercent: 2, consentRecorded: true,
    accruedUnbilled: 4280, outstandingCommission: 0, commissionCreditBalance: 0,
    nextStatementAtUtc: new Date(Date.now() + 20 * 86400000).toISOString(),
    currentPeriod: {
      periodStartUtc: new Date().toISOString(), periodEndUtc: new Date(Date.now() + 20 * 86400000).toISOString(),
      eligibleOrderTotal: 214000, orderCount: 312, accruedCommission: 4280,
    },
  };

  it("born-dark None and ShadowHidden: no commission card, amount or urgent anywhere", async () => {
    state.permissions = [...state.permissions, "billing.view", "subscription.view"];
    state.commissionData = { ...liveAccepted, enablementMode: "ShadowHidden" };
    renderToday();
    await screen.findByText(/Income today/);
    await waitFor(() => expect(state.commissionCalls).toBeGreaterThan(0));
    expect(screen.queryByText(/Commission/)).not.toBeInTheDocument();
    expect(screen.queryByText(/4,280/)).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Needs attention")).not.toBeInTheDocument();
  });

  it("live + accepted: strip beside Income with amount/rate/sales, tap opens Commission tab", async () => {
    state.permissions = [...state.permissions, "billing.view", "subscription.view"];
    state.commissionData = liveAccepted;
    renderToday();
    const strip = await screen.findByRole("link", { name: "Open commission billing" });
    expect(strip.textContent).toContain("Commission");
    expect(strip.textContent).toContain("4,280");
    expect(strip.textContent).toContain("2% on");
    expect(strip.textContent).toContain("214,000");
    expect(strip.textContent).toContain("312 orders");
    expect(strip.getAttribute("href")).toBe("/app/subscription?tab=commission");
    expect(screen.queryByLabelText("Needs attention")).not.toBeInTheDocument();
  });

  it("live but not accepted: no amount shown, urgent Review only", async () => {
    state.permissions = [...state.permissions, "billing.view", "subscription.view"];
    state.commissionData = { ...liveAccepted, consentRecorded: false, accruedUnbilled: 9999,
      currentPeriod: { ...liveAccepted.currentPeriod, accruedCommission: 9999 } };
    renderToday();
    const strip = await screen.findByRole("link", { name: "Open commission billing" });
    expect(strip.textContent).toContain("Not accepted");
    expect(strip.textContent).not.toContain("9,999");
    const urgent = await screen.findByLabelText("Needs attention");
    expect(urgent.textContent).toContain("Commission terms not accepted");
  });

  it("rate missing exceptions: Not known yet (never Rs. 0), urgent strip, no partial amount", async () => {
    state.permissions = [...state.permissions, "billing.view", "subscription.view"];
    state.commissionData = { ...liveAccepted, openExceptionCount: 14, effectiveRatePercent: null };
    renderToday();
    const strip = await screen.findByRole("link", { name: "Open commission billing" });
    expect(strip.textContent).toContain("Not known yet");
    expect(strip.textContent).not.toContain("4,280");
    expect(await screen.findByText(/Commission rate missing for 14 orders/)).toBeInTheDocument();
  });

  it("manager/cashier never query or see commission amounts", async () => {
    state.isOwner = false;
    state.roles = ["Manager"];
    state.permissions = [...state.permissions, "billing.view"];
    state.commissionData = liveAccepted;
    renderToday();
    await screen.findByText(/Income today/);
    expect(state.commissionCalls).toBe(0);
    expect(screen.queryByText(/Commission/)).not.toBeInTheDocument();
    expect(screen.queryByText(/4,280/)).not.toBeInTheDocument();
  });

  it("cashier collected-only: Collected today, Cash/Bank/still due, no sales total or top food", async () => {
    state.isOwner = false;
    state.roles = ["Cashier"];
    state.permissions = ["orders.view", "orders.update", "orders.create", "store.view", "catalog.view", "billing.view", "payments.confirm"];
    state.commissionData = liveAccepted;
    renderToday();
    const card = await screen.findByLabelText("Collected today");
    await waitFor(() => expect(card.textContent).toContain("7,000"));
    expect(card.textContent).toContain("Cash");
    expect(card.textContent).toContain("Bank");
    expect(card.textContent).toContain("Still due");
    expect(card.textContent).not.toContain("8,200");
    expect(card.textContent).not.toContain("Top food");
    expect(state.topCalls).toBe(0);
    expect(state.commissionCalls).toBe(0);
  });
});
