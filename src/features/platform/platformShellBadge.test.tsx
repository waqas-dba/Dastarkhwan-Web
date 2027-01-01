/**
 * BILL-11 nav badge: Money waiting-work badge takes commission queue
 * counts from queue-counts with EITHER money key; payments/dues legs
 * stay subscriptions-key-only; neither key fires nothing and shows no
 * badge. APIs MOCKED at the client boundary.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import PlatformShell from "./PlatformShell";
import * as apiModule from "./api";
import { setPlatformToken } from "@/lib/auth/session";

vi.mock("./api", () => ({
  countDues: vi.fn(),
  countPendingPayments: vi.fn(),
  getCommissionQueueCounts: vi.fn(),
  getPlatformAttention: vi.fn(async () => ({ pendingPayments: 0, ageingPendingPayments: 0 })),
  listPendingPayments: vi.fn(async () => ({ items: [], totalCount: 0 })),
  listSubscriptions: vi.fn(async () => ({ items: [], totalCount: 0 })),
  listTenantSubscriptions: vi.fn(async () => ({ items: [], totalCount: 0 })),
  getPlatformNotificationReadState: vi.fn(async () => ({ readKeys: [] })),
  markPlatformNotificationRead: vi.fn(async () => undefined),
  markAllPlatformNotificationsRead: vi.fn(async () => undefined),
  getPlatformMe: vi.fn(async () => ({
    id: "me1", email: "a@b.c", displayName: "A", mobile: null,
  })),
  platformLogout: vi.fn(async () => true),
  updatePlatformProfile: vi.fn(async () => undefined),
}));
const api = apiModule as unknown as {
  countDues: Mock; countPendingPayments: Mock; getCommissionQueueCounts: Mock;
  getPlatformAttention: Mock;
};

let granted = new Set<string>();
vi.mock("./platformAccess", () => ({
  P: {
    subscriptionsManage: "platform.subscriptions.manage",
    commissionManage: "platform.commission.manage",
  },
  firstAllowedPath: () => "/platform/money?view=commission",
  platformRouteAllowed: () => true,
  usePlatformAccess: () => ({
    isSuccess: true,
    isLoading: false,
    isError: false,
    can: (p: string) => granted.has(p),
    roles: ["Ops"],
    data: { isMember: true },
    refetch: vi.fn(),
  }),
  visiblePlatformNav: () => [
    { to: "/platform", label: "Overview", end: true },
    { to: "/platform/money", label: "Money", end: false },
  ],
}));

function renderShell() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={["/platform/money?view=commission"]}>
        <Routes>
          <Route path="/platform" element={<PlatformShell />}>
            <Route path="money" element={<div>Money body</div>} />
          </Route>
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { ...view, qc };
}

beforeEach(() => {
  vi.clearAllMocks();
  setPlatformToken("test-token");
  api.countPendingPayments.mockResolvedValue(1);
  api.countDues.mockResolvedValue(1);
  api.getCommissionQueueCounts.mockResolvedValue({
    openExceptions: 3, pendingFinalStatements: 2,
  });
  api.getPlatformAttention.mockResolvedValue({
    pendingPayments: 0, ageingPendingPayments: 0,
  });
});

describe("Money nav badge (BILL-11, mock API)", () => {
  it("commission-only: badge is queue counts only; payments/dues legs never fire", async () => {
    granted = new Set(["platform.commission.manage"]);
    renderShell();
    const badge = await screen.findByLabelText(
      /5 waiting on Money \(3 order\(s\) waiting for a commission rate · 2 final commission bill\(s\) waiting\)/,
    );
    expect(badge.textContent).toBe("5");
    expect(api.getCommissionQueueCounts).toHaveBeenCalledTimes(1);
    expect(api.countPendingPayments).not.toHaveBeenCalled();
    expect(api.countDues).not.toHaveBeenCalled();
    expect(api.getPlatformAttention).not.toHaveBeenCalled();
  });

  it("subscriptions-only: badge adds queue counts to payments/dues", async () => {
    granted = new Set(["platform.subscriptions.manage"]);
    renderShell();
    const badge = await screen.findByLabelText(/7 waiting on Money/);
    expect(badge.textContent).toBe("7");
    expect(api.getCommissionQueueCounts).toHaveBeenCalledTimes(1);
  });

  it("badge breakdown splits pending payments by purpose, ageing included", async () => {
    granted = new Set(["platform.subscriptions.manage"]);
    api.countPendingPayments.mockResolvedValue(3);
    api.getPlatformAttention.mockResolvedValue({
      pendingPayments: 3, ageingPendingPayments: 1,
      pendingPlanPayments: 2, pendingCommissionPayments: 1,
      ageingPendingPlanPayments: 1, ageingPendingCommissionPayments: 0,
    });
    renderShell();
    const badge = await screen.findByLabelText(
      /3 payment\(s\) to review \(2 plan, 1 commission\); 1 waiting over 3 days \(1 plan, 0 commission\)/,
    );
    expect(badge.getAttribute("title")).toMatch(/2 plan, 1 commission/);
  });

  it("neither key: no count calls, no badge", async () => {
    granted = new Set();
    renderShell();
    expect(await screen.findByText("Money body")).toBeTruthy();
    await waitFor(() => expect(api.getCommissionQueueCounts).not.toHaveBeenCalled());
    expect(api.countPendingPayments).not.toHaveBeenCalled();
    expect(api.countDues).not.toHaveBeenCalled();
    expect(screen.queryByLabelText(/waiting on Money/)).toBeNull();
  });

  it("subscriptions-only + queue-counts error: badge is n+ and itemises the missing leg (P2-2)", async () => {
    granted = new Set(["platform.subscriptions.manage"]);
    api.getCommissionQueueCounts.mockRejectedValue(new Error("down"));
    renderShell();
    const badge = await screen.findByLabelText(
      /At least 2 waiting on Money \(1 payment\(s\) to review · 1 open due\(s\) · commission counts could not be loaded, so the total may be higher\)/,
    );
    expect(badge.textContent).toBe("2+");
    expect(badge.getAttribute("title")).toMatch(
      /commission counts could not be loaded/,
    );
  });

  it("subscriptions-only + queue-counts loading: badge is n+ and says still loading (P2-2)", async () => {
    granted = new Set(["platform.subscriptions.manage"]);
    api.getCommissionQueueCounts.mockReturnValue(new Promise(() => {}));
    renderShell();
    const badge = await screen.findByLabelText(
      /At least 2 waiting on Money \(.*commission counts are still loading, so the total may be higher\)/,
    );
    expect(badge.textContent).toBe("2+");
    expect(badge.getAttribute("title")).toMatch(/still loading/);
  });

  it("subscriptions-only, known legs zero + queue-counts error: ? badge, never silent zero (P2-2)", async () => {
    granted = new Set(["platform.subscriptions.manage"]);
    api.countPendingPayments.mockResolvedValue(0);
    api.countDues.mockResolvedValue(0);
    api.getCommissionQueueCounts.mockRejectedValue(new Error("down"));
    renderShell();
    const badge = await screen.findByLabelText(
      /Waiting count on Money is not complete \(.*commission counts could not be loaded/,
    );
    expect(badge.textContent).toBe("?");
  });

  it("payments error + commission known: badge is n+ and itemises the payments leg (P2-2 symmetric)", async () => {
    granted = new Set(["platform.subscriptions.manage"]);
    api.countPendingPayments.mockRejectedValue(new Error("down"));
    renderShell();
    const badge = await screen.findByLabelText(
      /At least 6 waiting on Money \(1 open due\(s\) · 3 order\(s\) waiting for a commission rate · 2 final commission bill\(s\) waiting · payment counts could not be loaded, so the total may be higher\)/,
    );
    expect(badge.textContent).toBe("6+");
    expect(badge.getAttribute("title")).toMatch(
      /payment counts could not be loaded/,
    );
  });

  it("dues loading + commission known: badge is n+ and says dues still loading (P2-2 symmetric)", async () => {
    granted = new Set(["platform.subscriptions.manage"]);
    api.countDues.mockReturnValue(new Promise(() => {}));
    renderShell();
    const badge = await screen.findByLabelText(
      /At least 6 waiting on Money \(.*due counts are still loading, so the total may be higher\)/,
    );
    expect(badge.textContent).toBe("6+");
    expect(badge.getAttribute("title")).toMatch(/due counts are still loading/);
  });

  it("payments error, other known legs zero: ? badge, never silent zero (P2-2 symmetric)", async () => {
    granted = new Set(["platform.subscriptions.manage"]);
    api.countPendingPayments.mockRejectedValue(new Error("down"));
    api.countDues.mockResolvedValue(0);
    api.getCommissionQueueCounts.mockResolvedValue({
      openExceptions: 0, pendingFinalStatements: 0,
    });
    renderShell();
    const badge = await screen.findByLabelText(
      /Waiting count on Money is not complete \(.*payment counts could not be loaded/,
    );
    expect(badge.textContent).toBe("?");
  });

  it("refetch error with stale data keeps the + qualifier (P2-2)", async () => {
    granted = new Set(["platform.subscriptions.manage"]);
    const { qc } = renderShell();
    const badge = await screen.findByLabelText(/7 waiting on Money/);
    expect(badge.textContent).toBe("7");
    api.countPendingPayments.mockRejectedValue(new Error("down"));
    await act(async () => {
      await qc.invalidateQueries({
        queryKey: ["platform", "payments", "pending-count"],
      });
    });
    const qualified = await screen.findByLabelText(
      /At least 7 waiting on Money \(.*payment counts could not be refreshed, so the total may have changed\)/,
    );
    expect(qualified.textContent).toBe("7+");
    expect(qualified.getAttribute("title")).toMatch(
      /payment counts could not be refreshed/,
    );
  });

  it("queue-counts error: commission-only shows ? badge itemising the leg, never silent absence (BILL-12 P2-3)", async () => {
    granted = new Set(["platform.commission.manage"]);
    api.getCommissionQueueCounts.mockRejectedValue(new Error("down"));
    renderShell();
    const badge = await screen.findByLabelText(
      /Waiting count on Money is not complete \(commission counts could not be loaded, so the total may be higher\)/,
    );
    expect(badge.textContent).toBe("?");
    expect(badge.getAttribute("title")).toMatch(
      /commission counts could not be loaded/,
    );
    expect(api.countPendingPayments).not.toHaveBeenCalled();
    expect(api.countDues).not.toHaveBeenCalled();
  });

  it("all legs error with no data: ? badge itemises every leg (BILL-12 P2-3)", async () => {
    granted = new Set(["platform.subscriptions.manage"]);
    api.countPendingPayments.mockRejectedValue(new Error("down"));
    api.countDues.mockRejectedValue(new Error("down"));
    api.getCommissionQueueCounts.mockRejectedValue(new Error("down"));
    renderShell();
    const badge = await screen.findByLabelText(
      /Waiting count on Money is not complete \(payment counts could not be loaded.*due counts could not be loaded.*commission counts could not be loaded/,
    );
    expect(badge.textContent).toBe("?");
    expect(badge.getAttribute("title")).toMatch(/payment counts could not be loaded/);
    expect(badge.getAttribute("title")).toMatch(/due counts could not be loaded/);
    expect(badge.getAttribute("title")).toMatch(/commission counts could not be loaded/);
  });

  it("commission-only still loading, nothing known: no badge yet, no claim (BILL-12 P2-3)", async () => {
    granted = new Set(["platform.commission.manage"]);
    api.getCommissionQueueCounts.mockReturnValue(new Promise(() => {}));
    renderShell();
    expect(await screen.findByText("Money body")).toBeTruthy();
    await waitFor(() =>
      expect(api.getCommissionQueueCounts).toHaveBeenCalledTimes(1),
    );
    expect(screen.queryByLabelText(/waiting on Money|Waiting count on Money/)).toBeNull();
  });
});
