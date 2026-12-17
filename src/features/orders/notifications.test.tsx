import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";

const notifications = vi.fn(async (..._args: unknown[]) => ({
  items: [
    {
      id: "n1",
      orderId: "o1",
      orderNumber: "DK-1",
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
