import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { OrderAlertToasts, resetClaimedAlertKeys, useOrderAlerts } from "./orderAlerts";
import { OrderSoundSection } from "@/features/settings/OrderSoundSection";

/** Mock WebAudio (jsdom has none): count oscillators as "beeped". */
const audio = vi.hoisted(() => ({ oscillators: 0 }));
class MockAudioContext {
  state = "running";
  currentTime = 0;
  destination = {};
  resume() {
    return Promise.resolve();
  }
  createOscillator() {
    audio.oscillators += 1;
    return {
      frequency: { value: 0 },
      type: "sine",
      connect: () => ({ connect: () => {} }),
      start: () => {},
      stop: () => {},
    };
  }
  createGain() {
    return {
      gain: { setValueAtTime: () => {}, exponentialRampToValueAtTime: () => {} },
      connect: () => ({}),
    };
  }
}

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

function Harness({ withSettings = false }: { withSettings?: boolean }) {
  const alerts = useOrderAlerts(true);
  return (
    <>
      {withSettings ? <OrderSoundSection /> : null}
      <OrderAlertToasts
        toasts={alerts.toasts}
        dismiss={alerts.dismiss}
        soundMode={alerts.soundMode}
        setSound={alerts.setSound}
        onOpen={() => {}}
      />
    </>
  );
}

async function renderAndNewOrder(withSettings = false) {
  feed.queue = [
    { items: [], nextCursor: "c1", serverTimeUtc: "", hasMore: false },
    { items: [newOrder], nextCursor: "c2", serverTimeUtc: "", hasMore: false },
  ];
  const qc = new QueryClient();
  render(
    <QueryClientProvider client={qc}>
      <Harness withSettings={withSettings} />
    </QueryClientProvider>,
  );
  await waitFor(() => expect(feed.calls).toEqual([null]));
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
    // The poll/push dedupe registry is session-persistent in the app;
    // each journey starts with a clean claim set.
    resetClaimedAlertKeys();
    localStorage.clear();
    audio.oscillators = 0;
    vi.stubGlobal("AudioContext", MockAudioContext);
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

  it("beeps on a new order when the saved choice is on", async () => {
    localStorage.setItem("dk.orderSound", "on");
    await renderAndNewOrder();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_000);
    });
    expect(await screen.findByText("New order A-101")).toBeTruthy();
    expect(audio.oscillators).toBeGreaterThan(0);
    vi.useRealTimers();
  });

  it("stays silent on a new order when the saved choice is muted", async () => {
    localStorage.setItem("dk.orderSound", "muted");
    await renderAndNewOrder();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_000);
    });
    expect(await screen.findByText("New order A-101")).toBeTruthy();
    expect(audio.oscillators).toBe(0);
    vi.useRealTimers();
  });

  it("turning sound on in Settings applies to the next alert without reload (B8)", async () => {
    localStorage.setItem("dk.orderSound", "muted");
    await renderAndNewOrder(true);
    // The Settings toggle is reachable before any toast exists.
    fireEvent.click(screen.getByRole("button", { name: /Sound on/ }));
    expect(localStorage.getItem("dk.orderSound")).toBe("on");
    const afterToggle = audio.oscillators; // the tap itself plays once
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_000);
    });
    expect(await screen.findByText("New order A-101")).toBeTruthy();
    expect(audio.oscillators).toBeGreaterThan(afterToggle);
    vi.useRealTimers();
  });

  it("turning sound off in Settings silences the next alert without reload (B8)", async () => {
    localStorage.setItem("dk.orderSound", "on");
    await renderAndNewOrder(true);
    fireEvent.click(screen.getByRole("button", { name: /Sound off/ }));
    expect(localStorage.getItem("dk.orderSound")).toBe("muted");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_000);
    });
    expect(await screen.findByText("New order A-101")).toBeTruthy();
    expect(audio.oscillators).toBe(0);
    vi.useRealTimers();
  });
});
