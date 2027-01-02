import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ReportsPage from "./ReportsPage";
import { ApiProblem } from "@/lib/api/problem";
import { PERM } from "@/lib/permissions";

const state = vi.hoisted(() => ({
  planKnown: true,
  planHasAdvanced: true,
  gateState: "entitled" as string,
  perms: null as string[] | null, // null = all
  summary: vi.fn(),
  report: vi.fn(),
  paged: vi.fn(),
}));

vi.mock("@/features/orders/api", () => ({
  ordersApi: {
    summary: (...args: unknown[]) => state.summary(...args),
    report: (...args: unknown[]) => state.report(...args),
  },
}));
vi.mock("@/lib/api/client", () => ({
  apiRequest: (...args: unknown[]) => state.paged(...args),
}));
vi.mock("@/features/store-admin/api", () => ({
  downloadCsv: vi.fn(),
  storeApi: {
    listBranches: vi.fn(async () => ({
      items: [
        { id: "b1", name: "Main" },
        { id: "b2", name: "City" },
      ],
    })),
  },
}));
vi.mock("@/features/store-admin/planEntitlements", () => ({
  usePlanEntitlements: () => ({
    known: state.planKnown,
    has: (key: string) => key === "reports.advanced" && state.planHasAdvanced,
  }),
}));
vi.mock("@/features/subscription/gate", () => ({
  usePlanGate: () => ({
    state: state.gateState,
    entitled: state.gateState === "entitled",
    subscription: state.gateState === "entitled" ? { planName: "Premium" } : null,
    refetch: vi.fn(),
  }),
}));
vi.mock("@/features/team/api", () => ({
  teamApi: { members: vi.fn(async () => ({ items: [] })) },
}));
vi.mock("@/lib/auth/useSession", () => ({
  usePermissions: () => {
    const can = (p: string) => state.perms === null || state.perms.includes(p);
    return { can, canTenant: can };
  },
  useCurrentTenant: () => ({ tenantId: "11111111-1111-1111-1111-111111111111", isOwner: true }),
  useHasTenantScope: () => true,
}));
vi.mock("@/lib/branch/BranchContext", () => ({
  useBranch: () => ({
    hasTenantWideAccess: state.perms === null || state.perms.includes(PERM.tenantsMembersRead),
    isBranchOnly: !(state.perms === null || state.perms.includes(PERM.tenantsMembersRead)),
    branches: [
      { branchId: "b1", name: "Main" },
      { branchId: "b2", name: "City" },
    ],
    selectedBranchId: "b1",
    selectedBranch: { branchId: "b1", name: "Main" },
  }),
}));

const summaryDto = {
  totalOrders: 3,
  salesTotal: 1500,
  collectedAmount: 1200,
  outstandingAmount: 300,
  outstandingDueAmount: 300,
  outstandingUnfinishedAmount: 0,
  heldOnCancelledAmount: 0,
  refundedAmount: 0,
  subtotalTotal: 1500,
  discountAmountTotal: 0,
  taxAmountTotal: 0,
  deliveryChargeTotal: 0,
  serviceChargeAmountTotal: 0,
  countByStatus: { Completed: 3 },
  countByType: { Delivery: 2, Takeaway: 1 },
  countByChannel: { Website: 3 },
};

function wrap(path = "/app/reports") {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[path]}>
        <ReportsPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  state.planKnown = true;
  state.planHasAdvanced = true;
  state.gateState = "entitled";
  state.perms = null;
  state.summary.mockReset().mockResolvedValue(summaryDto);
  state.report.mockReset().mockResolvedValue([]);
  state.paged.mockReset().mockResolvedValue({ items: [], totalCount: 0, page: 1, pageSize: 5 });
});

describe("Reports & customers prototype anatomy", () => {
  it("entitled: hero, breakdown, daily, food, branch and staff cards render", async () => {
    wrap();
    expect(await screen.findByText("Sales — last 7 days")).toBeTruthy();
    expect(screen.getByText("Reports & customers")).toBeTruthy();
    expect(screen.getByText("Where the sales money came from")).toBeTruthy();
    expect(screen.getByText("How customers ordered")).toBeTruthy();
    expect(await screen.findByText("Sales each day")).toBeTruthy();
    expect(screen.getByText("Best-selling food")).toBeTruthy();
    expect(screen.getByText("By branch")).toBeTruthy();
    expect(screen.getByText("Staff work")).toBeTruthy();
    // daily + payment-methods via ordersApi, three paged cards via apiRequest
    await waitFor(() => expect(state.report).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(state.paged).toHaveBeenCalledTimes(3));
    expect(state.summary).toHaveBeenCalled();
  });

  it("basic, ordinary page: quiet Detailed reports button, no lock, summary + download stay", async () => {
    state.planHasAdvanced = false;
    wrap();
    expect(await screen.findByText("Sales — last 7 days")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Detailed reports/ })).toBeTruthy();
    expect(screen.queryByText(/Detailed reports are in the Premium plan/)).toBeNull();
    expect(screen.queryByText("Sales each day")).toBeNull();
    expect(screen.getByRole("button", { name: /Download orders/ })).toBeTruthy();
    expect(state.report).not.toHaveBeenCalled();
    expect(state.paged).not.toHaveBeenCalled();
  });

  it("basic, attempt: Premium lock card with See plans", async () => {
    state.planHasAdvanced = false;
    wrap("/app/reports?advanced=1");
    expect(await screen.findByText(/Detailed reports are in the Premium plan/)).toBeTruthy();
    expect(screen.getByRole("link", { name: /See plans/ })).toBeTruthy();
    expect(screen.queryByText("Sales each day")).toBeNull();
    expect(await screen.findByText("Sales — last 7 days")).toBeTruthy();
    expect(state.report).not.toHaveBeenCalled();
  });

  it("plan unreadable + server 403: same lock card instead of error boxes", async () => {
    state.planKnown = false;
    state.report.mockRejectedValue(
      new ApiProblem(403, "orders.reports_not_entitled", "Advanced reports are not included."),
    );
    state.paged.mockRejectedValue(
      new ApiProblem(403, "orders.reports_not_entitled", "Advanced reports are not included."),
    );
    wrap();
    expect(await screen.findByText(/Detailed reports are in the Premium plan/)).toBeTruthy();
    expect(screen.queryByText("Sales each day")).toBeNull();
    expect(await screen.findByText("Sales — last 7 days")).toBeTruthy();
  });

  it("cashier: no download, no branch comparison, My work only", async () => {
    state.perms = [PERM.ordersView, PERM.billingView, PERM.storeView];
    wrap();
    expect(await screen.findByText("My work")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Download orders/ })).toBeNull();
    expect(screen.queryByText("By branch")).toBeNull();
    expect(screen.queryByText("Staff work")).toBeNull();
  });

  it("waiter: role lock card, no numbers fetched", async () => {
    state.perms = [PERM.ordersView];
    wrap();
    expect(
      await screen.findByText(/Reports & customers are for the owner, managers and cashiers/),
    ).toBeTruthy();
    expect(state.summary).not.toHaveBeenCalled();
  });

  it("no active plan: paused lock with Pay bill for the owner", async () => {
    state.gateState = "no-plan";
    wrap();
    expect(await screen.findByText("Pay the bill to see reports again")).toBeTruthy();
    expect(screen.getByRole("link", { name: /Pay bill/ })).toBeTruthy();
    expect(state.summary).not.toHaveBeenCalled();
  });

  it("period segmented control refetches the summary", async () => {
    wrap();
    expect(await screen.findByText("Sales — last 7 days")).toBeTruthy();
    const before = state.summary.mock.calls.length;
    fireEvent.click(screen.getByRole("button", { name: "Today" }));
    await waitFor(() => expect(state.summary.mock.calls.length).toBeGreaterThan(before));
    expect(await screen.findByText("Sales — today")).toBeTruthy();
  });
});
