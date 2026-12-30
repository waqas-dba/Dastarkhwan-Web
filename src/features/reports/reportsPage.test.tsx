import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ReportsPage from "./ReportsPage";
import { ApiProblem } from "@/lib/api/problem";

const state = vi.hoisted(() => ({
  planKnown: true,
  planHasAdvanced: true,
  summary: vi.fn(),
  report: vi.fn(),
}));

vi.mock("./ReportCharts", () => ({ default: () => null }));
vi.mock("@/features/orders/api", () => ({
  ordersApi: {
    summary: (...args: unknown[]) => state.summary(...args),
    report: (...args: unknown[]) => state.report(...args),
  },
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
vi.mock("@/features/team/api", () => ({
  teamApi: { members: vi.fn(async () => ({ items: [] })) },
}));
vi.mock("@/lib/auth/useSession", () => ({
  usePermissions: () => ({ can: () => true, canTenant: () => true }),
  useCurrentTenant: () => ({ tenantId: "11111111-1111-1111-1111-111111111111" }),
}));
vi.mock("@/lib/branch/BranchContext", () => ({
  useBranch: () => ({
    hasTenantWideAccess: true,
    isBranchOnly: false,
    branches: [
      { branchId: "b1", name: "Main" },
      { branchId: "b2", name: "City" },
    ],
    selectedBranchId: null,
    selectedBranch: null,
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
  countByStatus: [],
  countByType: [],
  countByChannel: [],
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
  state.summary.mockReset().mockResolvedValue(summaryDto);
  state.report.mockReset().mockResolvedValue([]);
});

describe("advanced reports entitlement (reports.advanced)", () => {
  it("entitled: detailed sections render and all five reports are fetched", async () => {
    wrap();
    expect(await screen.findByText("Sales each day")).toBeTruthy();
    expect(screen.getByText("Best-selling food (top 10)")).toBeTruthy();
    await waitFor(() => expect(state.report).toHaveBeenCalledTimes(5));
    expect(state.summary).toHaveBeenCalled();
  });

  it("known not entitled, ordinary page: upsell card absent, summary + download stay", async () => {
    state.planHasAdvanced = false;
    wrap();
    expect(await screen.findByText("Orders")).toBeTruthy();
    expect(screen.queryByRole("link", { name: /Advanced reports below/ })).toBeNull();
    expect(screen.queryByText(/Advanced reports are not included in your plan/)).toBeNull();
    expect(screen.queryByText("Sales each day")).toBeNull();
    expect(screen.getByRole("button", { name: /Download orders/ })).toBeTruthy();
    expect(state.report).not.toHaveBeenCalled();
  });

  it("known not entitled, attempt deep link: explains with the upgrade path", async () => {
    state.planHasAdvanced = false;
    wrap("/app/reports?advanced=1");
    expect(await screen.findByText(/Advanced reports are not included in your plan/)).toBeTruthy();
    expect(screen.getByText(/basic summary above and downloading your orders keep working/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "See plans" })).toBeTruthy();
    expect(screen.queryByText("Sales each day")).toBeNull();
    expect(screen.queryByText("Team activity")).toBeNull();
    // Summary (basic) still loads; download button untouched.
    expect(await screen.findByText("Orders")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Download orders/ })).toBeTruthy();
    expect(state.summary).toHaveBeenCalled();
    expect(state.report).not.toHaveBeenCalled();
  });

  it("no advanced link before the verdict; link appears once included is known", async () => {
    state.planKnown = false;
    let releaseReports: (rows: unknown[]) => void = () => undefined;
    state.report.mockImplementation(
      () => new Promise((resolve) => { releaseReports = resolve; }),
    );
    wrap();
    // Basic summary settles, but the advanced verdict is still unknown:
    // no link to a section that may be about to vanish.
    expect(await screen.findByText("Orders")).toBeTruthy();
    expect(screen.queryByRole("link", { name: /Advanced reports below/ })).toBeNull();
    releaseReports([]);
    expect(
      await screen.findByRole("link", { name: /Advanced reports below/ }),
    ).toBeTruthy();
  });

  it("attempt deep link focuses the advanced heading once only", async () => {
    // Fresh summary object per fetch, so a refetch really is new data.
    state.summary.mockImplementation(async () => ({ ...summaryDto }));
    wrap("/app/reports?advanced=1");
    const heading = await screen.findByRole("heading", { name: "Advanced reports" });
    await waitFor(() => expect(document.activeElement).toBe(heading));
    // A later filter change refetches the summary; focus must stay
    // where the person put it, never be stolen back to the heading.
    const preset = screen.getByLabelText("Time period");
    preset.focus();
    fireEvent.change(preset, { target: { value: "today" } });
    await waitFor(() => expect(state.summary.mock.calls.length).toBeGreaterThan(1));
    await screen.findByText("Orders");
    expect(document.activeElement).toBe(preset);
  });

  it("plan unreadable + server 403: same plain note instead of five error boxes", async () => {
    state.planKnown = false;
    state.report.mockRejectedValue(
      new ApiProblem(403, "orders.reports_not_entitled", "Advanced reports are not included."),
    );
    wrap();
    expect(await screen.findByText(/Advanced reports are not included in your plan/)).toBeTruthy();
    expect(screen.queryByText("Sales each day")).toBeNull();
    expect(await screen.findByText("Orders")).toBeTruthy();
    expect(state.summary).toHaveBeenCalled();
  });
});
