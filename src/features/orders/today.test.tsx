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
  summary: vi.fn(async (..._args: unknown[]) => ({ salesTotal: 8200, totalOrders: 9, collectedAmount: 7000, outstandingAmount: 1200 })),
  listCalls: [] as { status?: string; branchId?: string }[],
  countsCalls: [] as (string | undefined)[],
  planBlocked: false,
  branchStatus: "Active",
  detailFails: false,
  accessKnown: true,
  storeCalls: 0,
  selectedBranchId: "b1",
  unreadCalls: [] as (string | undefined)[],
}));

vi.mock("@/lib/auth/useSession", () => ({
  usePermissions: () => ({
    can: (p: string) => state.permissions.includes(p),
    canTenant: (p: string) => state.permissions.includes(p),
    access: state.accessKnown
      ? { isMember: true, isOwner: true, permissions: state.permissions, roles: ["Owner"], branches: [] }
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
    data: [{ tenantId: "t1", name: "Test Foods", isOwner: true, isDefault: true }],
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
  },
}));

vi.mock("@/features/store-admin/api", () => ({
  storeApi: {
    getStore: vi.fn(async () => {
      state.storeCalls += 1;
      return { id: "s1", name: "Test Foods", slug: "test-foods", isPublic: true, status: 1 };
    }),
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
  catalogApi: {
    getDefaultMenu: vi.fn(async () => ({ id: "menu1", name: "Main", isPublished: true, status: 1 })),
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
      id: "sub1", planId: "plan1", planName: "Starter", status: 1, entitlements: [],
    })),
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
});

describe("Today home", () => {
  it("renders a new order inline with type, item count and total", async () => {
    renderToday();
    expect(
      await screen.findByText((_, el) => el?.tagName === "BDI" && el.textContent === "A-101"),
    ).toBeInTheDocument();
    // Customer · type · item count (type is its own bold span since the
    // dine-in table label landed, so match the parts, not one string).
    expect(await screen.findByText(/Ali Raza/)).toBeInTheDocument();
    expect(screen.getByText("Delivery")).toBeInTheDocument();
    expect(await screen.findByText(/3 items/)).toBeInTheDocument();
    expect(screen.getByText(/1,450/)).toBeInTheDocument();
    expect(screen.getByText(/Working branch:/)).toBeInTheDocument();
    expect(screen.getByText(/Working branch: Main Branch/)).toBeInTheDocument();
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
    expect(screen.getByText(/checks for new orders every 30 seconds/)).toBeInTheDocument();
  });

  it("hides sales (and never calls summary) without billing/manager permission", async () => {
    renderToday();
    await screen.findByText("A-101");
    expect(screen.queryByText(/Today so far/)).not.toBeInTheDocument();
    expect(state.summary).not.toHaveBeenCalled();
  });

  it("shows one sales line with billing permission", async () => {
    state.permissions = [...state.permissions, "billing.view"];
    renderToday();
    expect(await screen.findByText(/8,200/)).toBeInTheDocument();
    expect(screen.getByText(/Today so far/)).toBeInTheDocument();
    expect(
      screen.getByText((_, el) => el?.tagName === "P" && /9 orders/.test(el.textContent ?? "")),
    ).toBeInTheDocument();
  });

  it("filters counts, list and sales to the selected branch named in the header", async () => {
    state.permissions = [...state.permissions, "billing.view"];
    renderToday();
    expect(await screen.findByText(/Working branch:/)).toBeInTheDocument();
    expect(screen.getByText(/Working branch: Main Branch/)).toBeInTheDocument();
    await waitFor(() => expect(state.listCalls.length).toBeGreaterThan(0));
    expect(state.listCalls.every((f) => f.branchId === "b1")).toBe(true);
    await waitFor(() => expect(state.summary).toHaveBeenCalled());
    expect(state.summary.mock.calls[0]?.[2]).toBe("b1");
  });

  it("keeps Accept/Refuse disabled with a retry note when order details fail to load", async () => {
    state.detailFails = true;
    renderToday();
    const accept = await screen.findByRole("button", { name: "Accept order A-101" });
    expect(await screen.findByText(/Order details could not be loaded/)).toBeInTheDocument();
    expect(accept).toBeDisabled();
    expect(screen.getByRole("button", { name: "Refuse order A-101" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
    fireEvent.click(accept);
    expect(state.transition).not.toHaveBeenCalled();
  });

  it("sold-out shortcut does not promise marking sold out when the plan blocks menu changes", async () => {
    state.planBlocked = true;
    renderToday();
    expect(await screen.findByText(/Menu changes are paused by your plan/)).toBeInTheDocument();
    expect(screen.queryByText(/Mark it sold out so customers stop ordering it/)).not.toBeInTheDocument();
  });

  it("tiles come from the one counts query, not three filtered lists (PERF-04)", async () => {
    renderToday();
    expect(await screen.findByRole("link", { name: "Accepted: 4 orders" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Preparing: 5 orders" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Ready: 6 orders" })).toBeInTheDocument();
    expect(state.countsCalls).toEqual(["b1"]);
    // Only the new-orders list (status 0) is fetched; 1/2/3 lists are gone.
    expect(state.listCalls.every((f) => f.status === "0")).toBe(true);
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
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });

  it("has no page-level New order button — the shell owns the one action (owner 2026-12-17)", async () => {
    renderToday();
    await screen.findByText("A-101");
    expect(screen.queryByRole("link", { name: /^New order$/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^New order$/ })).not.toBeInTheDocument();
  });

  it("hides Accept/Refuse without orders.update", async () => {
    state.permissions = ["orders.view"];
    renderToday();
    await screen.findByText("A-101");
    expect(screen.queryByRole("button", { name: "Accept order A-101" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Refuse order A-101" })).not.toBeInTheDocument();
    expect(screen.getByText(/does not include accepting or refusing/)).toBeInTheDocument();
  });
});

describe("Today P1 attention and honest sales", () => {
  it("attention first: only what needs an answer, no duplicated totals", async () => {
    renderToday();
    const attention = await screen.findByLabelText("Needs attention");
    await waitFor(() => expect(attention.textContent).toContain("1 new order waiting for your answer"));
    // Shop-open sits in the header badge; active totals sit in
    // Working orders — neither repeats in the attention row.
    expect(attention.textContent).not.toContain("Main Branch: Open");
    expect(attention.textContent).not.toContain("being made or ready");
  });

  it("nothing waiting: one plain line instead of duplicated zero chips", async () => {
    state.pending = [];
    // Orders-only job: no shop/setup cards, shop open, nothing waiting.
    state.permissions = ["orders.view", "orders.update"];
    renderToday();
    const attention = await screen.findByLabelText("Needs attention");
    await waitFor(() =>
      expect(attention.textContent).toContain("Nothing needs your answer right now."),
    );
    expect(attention.textContent).not.toContain("No new orders waiting");
  });

  it("sales summary with missing fields is Could not check, never fake zero", async () => {
    state.permissions = [...state.permissions, "billing.view"];
    state.summary.mockResolvedValueOnce({ salesTotal: 0 } as never);
    renderToday();
    expect(await screen.findByText(/Could not check today's sales/)).toBeInTheDocument();
    expect(screen.queryByText(/Today so far/)).not.toBeInTheDocument();
  });

  it("sales failure is Could not check with retry", async () => {
    state.permissions = [...state.permissions, "billing.view"];
    state.summary.mockRejectedValueOnce(new Error("down"));
    renderToday();
    expect(await screen.findByText(/Could not check today's sales/)).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Try again" }).length).toBeGreaterThan(0);
  });
});

describe("Today unread alerts branch scope (regression hardening)", () => {
  it("switching branch refetches the unread count for that branch, never stale cache", async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const tree = () => (
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={["/app"]}>
          <DashboardPage />
        </MemoryRouter>
      </QueryClientProvider>
    );
    const { rerender } = render(tree());
    expect(await screen.findByText(/Order alerts not seen yet:/)).toBeInTheDocument();
    await waitFor(() => expect(state.unreadCalls).toContain("b1"));
    state.selectedBranchId = "b2";
    rerender(tree());
    await waitFor(() => expect(state.unreadCalls).toContain("b2"));
    expect(await screen.findByText("7")).toBeInTheDocument();
  });
});
