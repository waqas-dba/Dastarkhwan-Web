import { act, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { OrderAlertToasts, useOrderAlerts } from "./orderAlerts";

const feed = vi.hoisted(() => ({
  calls: [] as (string | null)[],
  queue: [] as unknown[],
}));

vi.mock("@/features/orders/api", () => ({
  ordersApi: {
    changes: vi.fn(async (cursor: string | null) => {
      feed.calls.push(cursor);
      return feed.queue.shift() ?? { items: [], nextCursor: cursor, serverTimeUtc: "", hasMore: false };
    }),
  },
}));

function Harness() {
  const alerts = useOrderAlerts(true);
  return (
    <OrderAlertToasts
      toasts={alerts.toasts}
      dismiss={alerts.dismiss}
      soundMode={alerts.soundMode}
      setSound={alerts.setSound}
      onOpen={() => {}}
    />
  );
}

const newOrder = {
  id: "o1",
  orderNumber: "A-101",
  branchId: "b1",
  channel: 0,
  orderType: 2,
  status: 0, // PendingConfirmation
  paymentStatus: 0,
  fulfillmentStatus: 0,
  customerName: "Ali",
  total: 900,
  currency: "PKR",
  amountPaid: 0,
  createdAtUtc: new Date().toISOString(),
};

describe("order alerts polling", () => {
  beforeEach(() => {
    feed.calls = [];
    feed.queue = [];
    localStorage.clear();
    vi.useFakeTimers({ shouldAdvanceTime: true });
  });

  it("seeds without toasting history, then toasts a new order once", async () => {
    feed.queue = [
      { items: [], nextCursor: "c1", serverTimeUtc: "", hasMore: false },
      { items: [newOrder], nextCursor: "c2", serverTimeUtc: "", hasMore: false },
      // Overlapping cursor replays the same change: must not re-toast.
      { items: [newOrder], nextCursor: "c2", serverTimeUtc: "", hasMore: false },
    ];
    const qc = new QueryClient();
    render(
      <QueryClientProvider client={qc}>
        <Harness />
      </QueryClientProvider>,
    );
    await waitFor(() => expect(feed.calls).toEqual([null]));
    expect(screen.queryByText(/New order/)).toBeNull();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_000);
    });
    expect(await screen.findByText("New order A-101")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Enable sound/ })).toBeTruthy();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_000);
    });
    expect(screen.getAllByText("New order A-101")).toHaveLength(1);
    expect(feed.calls).toEqual([null, "c1", "c2"]);
    vi.useRealTimers();
  });
});
