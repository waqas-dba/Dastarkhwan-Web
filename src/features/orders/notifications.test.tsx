import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";

const branchState = vi.hoisted(() => ({ selectedBranchId: null as string | null }));
vi.mock("@/lib/branch/BranchContext", () => ({
  useBranch: () => ({ selectedBranchId: branchState.selectedBranchId }),
}));

const notifications = vi.fn(async (...args: unknown[]) => ({
  items: [
    {
      id: "n1",
      orderId: "o1",
      orderNumber: args[1] ? `DK-${String(args[1])}` : "DK-1",
      kind: 0,
      orderType: 3,
      tableName: "Table 4",
      total: 500,
      createdAtUtc: "2026-12-13T00:00:00Z",
      isRead: false,
    },
  ],
  totalCount: 120,
  page: 1,
  pageSize: 50,
}));
const markRead = vi.fn(async (..._args: unknown[]) => ({}));
const markAllRead = vi.fn(async () => 7);

vi.mock("./api", () => ({
  ordersApi: {
    notifications: (...args: unknown[]) => notifications(...(args as [])),
    markRead: (...args: unknown[]) => markRead(...(args as [string])),
    markAllRead: () => markAllRead(),
  },
}));

import NotificationsPage from "./NotificationsPage";

describe("order alerts mark-all", () => {
  afterEach(() => {
    branchState.selectedBranchId = null;
    vi.clearAllMocks();
    vi.unstubAllGlobals();
  });

  it("uses the set-based read-all endpoint once, never a page walk", async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <NotificationsPage />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    // Dine-in alert names the table, not just "Dine-in".
    expect(await screen.findByText(/New order DK-1 — Dine-in · Table 4/)).toBeTruthy();
    fireEvent.click(await screen.findByRole("button", { name: /Mark all as seen/ }));
    await waitFor(() => expect(markAllRead).toHaveBeenCalledTimes(1));
    expect(markRead).not.toHaveBeenCalled();
    // List loads/refetches stay on page 1 — mark-all never walks pages.
    for (const call of notifications.mock.calls) expect(call[0] ?? 1).toBe(1);
  });

  it("mark-all failure says so plainly instead of looking like success", async () => {
    markAllRead.mockRejectedValueOnce(new Error("server down"));
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <NotificationsPage />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    fireEvent.click(await screen.findByRole("button", { name: /Mark all as seen/ }));
    expect(await screen.findByText(/Could not mark as seen\. Please try again\./)).toBeTruthy();
  });

});

describe("order alerts overdue truth (current order status)", () => {
  const renderPage = () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <NotificationsPage />
        </MemoryRouter>
      </QueryClientProvider>,
    );
  };
  const alertWith = (orderStatus: unknown) => ({
    items: [{
      id: "n1", orderId: "o1", orderNumber: "DK-9", kind: 0, orderType: 0,
      total: 500, createdAtUtc: new Date(Date.now() - 60 * 60000).toISOString(),
      isRead: false, orderStatus,
    }],
    totalCount: 1, page: 1, pageSize: 50,
  });

  it("still-unanswered order says waiting too long", async () => {
    notifications.mockResolvedValueOnce(alertWith(0) as never);
    renderPage();
    expect(await screen.findByText(/still not accepted/)).toBeTruthy();
  });

  it("answered order never claims waiting just because the alert is unread", async () => {
    notifications.mockResolvedValueOnce(alertWith(1) as never);
    renderPage();
    expect(await screen.findByText(/New order DK-9/)).toBeTruthy();
    expect(screen.queryByText(/Waiting too long|still not accepted|Not seen by you/)).toBeNull();
  });

  it("unknown status says only what is known", async () => {
    notifications.mockResolvedValueOnce(alertWith(null) as never);
    renderPage();
    expect(await screen.findByText(/may already have been answered/)).toBeTruthy();
  });
});

describe("order alerts branch scope (regression hardening)", () => {
  it("switching branch refetches that branch's alerts instead of serving stale cache", async () => {
    branchState.selectedBranchId = "b1";
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const tree = () => (
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <NotificationsPage />
        </MemoryRouter>
      </QueryClientProvider>
    );
    const { rerender } = render(tree());
    expect(await screen.findByText(/New order DK-b1/)).toBeTruthy();
    expect(notifications).toHaveBeenCalledWith(1, "b1");
    branchState.selectedBranchId = "b2";
    rerender(tree());
    expect(await screen.findByText(/New order DK-b2/)).toBeTruthy();
    expect(notifications).toHaveBeenCalledWith(1, "b2");
    expect(screen.queryByText(/New order DK-b1/)).toBeNull();
  });
});
