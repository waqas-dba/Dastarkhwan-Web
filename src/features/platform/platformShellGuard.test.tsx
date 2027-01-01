import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import PlatformShell from "./PlatformShell";
import { setPlatformToken } from "@/lib/auth/session";

/** H2 pin: a transient platform probe outcome (server unreachable)
 *  shows the plain server-down state with a retry — it must NOT
 *  bounce staff to the login form. Only a definitive rejection
 *  redirects. */

const mockState = vi.hoisted(() => ({ probeOutcomes: [] as string[] }));

vi.mock("@/lib/api/client", () => ({
  probePlatformSession: vi.fn(async () => mockState.probeOutcomes.shift() ?? "rejected"),
  probeTenantSession: vi.fn(async () => "rejected"),
  refreshSession: vi.fn(async () => "ok"),
  isServerDown: vi.fn(() => false),
  serverDownRetryAt: vi.fn(() => 0),
  subscribeServerDown: vi.fn(() => () => undefined),
  resetServerDownCircuit: vi.fn(),
}));

vi.mock("./api", () => ({
  countDues: vi.fn(async () => 0),
  countPendingPayments: vi.fn(async () => 0),
  getCommissionQueueCounts: vi.fn(async () => ({ openExceptions: 0, pendingFinalStatements: 0 })),
  getPlatformAttention: vi.fn(async () => ({ pendingPayments: 0, ageingPendingPayments: 0 })),
  listPendingPayments: vi.fn(async () => ({ items: [], totalCount: 0 })),
  listSubscriptions: vi.fn(async () => ({ items: [], totalCount: 0 })),
  listTenantSubscriptions: vi.fn(async () => ({ items: [], totalCount: 0 })),
  getPlatformNotificationReadState: vi.fn(async () => ({ readKeys: [] })),
  markPlatformNotificationRead: vi.fn(async () => undefined),
  markAllPlatformNotificationsRead: vi.fn(async () => undefined),
  getPlatformMe: vi.fn(async () => ({ email: "a@b.c", displayName: "A" })),
  platformLogout: vi.fn(async () => true),
  updatePlatformProfile: vi.fn(async () => undefined),
}));

vi.mock("./platformAccess", () => ({
  P: { subscriptionsManage: "subscriptions.manage", commissionManage: "commission.manage" },
  firstAllowedPath: () => "/platform",
  platformRouteAllowed: () => true,
  usePlatformAccess: () => ({
    isSuccess: false,
    isLoading: false,
    isError: false,
    can: () => false,
    roles: [],
    data: undefined,
    refetch: vi.fn(),
  }),
  visiblePlatformNav: () => [],
}));

function renderShell() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={["/platform"]}>
        <Routes>
          <Route path="/platform/login" element={<div>Platform login screen</div>} />
          <Route path="/platform" element={<PlatformShell />}>
            <Route index element={<div>Platform body</div>} />
          </Route>
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  mockState.probeOutcomes = [];
  setPlatformToken(null);
  localStorage.clear();
  sessionStorage.clear();
});

describe("PlatformShell guard (H2)", () => {
  it("transient probe shows server-down + retry, never the login form", async () => {
    mockState.probeOutcomes = ["transient", "rejected"];
    renderShell();
    expect(await screen.findByText(/cannot reach the server/i)).toBeInTheDocument();
    expect(screen.queryByText("Platform login screen")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Platform login screen")).toBeInTheDocument();
  });

  it("definitive rejection redirects to platform login", async () => {
    mockState.probeOutcomes = ["rejected"];
    renderShell();
    expect(await screen.findByText("Platform login screen")).toBeInTheDocument();
  });
});
