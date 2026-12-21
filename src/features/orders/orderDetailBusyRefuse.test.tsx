import { describe, expect, it, vi, beforeEach } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import OrderDetailPage from "./OrderDetailPage";
import { composeReason, reasonReady, OTHER_REASON } from "./ReasonPicker";

/** A6 (UX-017 + UX-043): one busy state disables every order-detail
 *  transition/collect action while any is pending (double-tap does
 *  nothing, no error-after-success), and refuse/cancel use the same
 *  chips + optional note pattern as Today. Mock-API only: the backend
 *  still decides legality, COD gating and permissions. */

const state = vi.hoisted(() => ({
  status: 0 as number, // PendingConfirmation
  orderType: 0 as number, // Takeaway
  fulfillmentStatus: 0 as number,
  calls: [] as { path: string; body?: unknown }[],
  holdTransition: false,
  holdCollect: false,
  release: null as null | (() => void),
}));

vi.mock("@/lib/auth/useSession", () => ({
  useHasTenantScope: () => true,
  usePermissions: () => ({
    can: () => true,
    canTenant: () => true,
    canInBranch: () => true,
  }),
}));

const order = () => ({
  id: "o1", orderNumber: "1001", branchId: "b1", tenantId: "t1", storeId: "s1",
  channel: 0, orderType: state.orderType, status: state.status,
  paymentStatus: 0, fulfillmentStatus: state.fulfillmentStatus,
  customerName: "Ali", customerPhone: "03001234567",
  deliveryAddress: null, deliveryInstructions: null, notes: null,
  subtotal: 1100, deliveryCharge: state.orderType === 2 ? 150 : 0,
  discountType: 0, discountValue: 0, discountAmount: 0,
  taxRatePercent: 0, taxAmount: 0, serviceChargeRatePercent: 0,
  serviceChargeAmount: 0, total: state.orderType === 2 ? 1250 : 1100,
  currency: "PKR", amountPaid: 0, amountRefunded: 0,
  concurrencyStamp: "order-stamp", createdAtUtc: "2026-12-12T08:00:00Z",
  items: [{ id: "i1", menuItemId: "m1", productName: "Burger", quantity: 1, unitPrice: 1100, lineTotal: 1100, modifiers: [] }],
  history: [], payments: [], assignedRiderUserId: null,
});

const codRow = (status = 0) => ({
  id: "c1", orderId: "o1", branchId: "b1", status,
  expectedAmount: 1250, collectedAmount: status === 1 ? 1250 : null,
  currency: "PKR", collectedByUserId: null, collectedAtUtc: null,
  failureReason: null, createdAtUtc: "2026-12-12T08:00:00Z",
  updatedAtUtc: null, concurrencyStamp: "cod-stamp", isSynthetic: false,
});

vi.mock("@/lib/api/client", () => ({
  apiRequest: vi.fn(async (path: string, options?: { method?: string; body?: unknown }) => {
    state.calls.push({ path, body: options?.body });
    if (path === "/feature-flags/evaluated")
      return { tenantId: "t1", environment: "Production", generation: 1, flags: { "printing.enabled": true } };
    if (path === "/orders/o1") return order();
    if (path === "/orders/o1/transition") {
      if (state.holdTransition)
        await new Promise<void>((resolve) => { state.release = resolve; });
      return order();
    }
    if (path === "/payments/cod/orders/o1") return codRow();
    if (path === "/payments/cod/orders/o1/collect") {
      if (state.holdCollect)
        await new Promise<void>((resolve) => { state.release = resolve; });
      return codRow(1);
    }
    throw new Error(`unexpected ${path}`);
  }),
}));

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={["/app/orders/o1"]}>
        <Routes>
          <Route path="/app/orders/:id" element={<OrderDetailPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const transitions = () => state.calls.filter((c) => c.path.endsWith("/transition"));

beforeEach(() => {
  state.status = 0;
  state.orderType = 0;
  state.fulfillmentStatus = 0;
  state.calls = [];
  state.holdTransition = false;
  state.holdCollect = false;
  state.release = null;
});

describe("order detail busy-disable (UX-017)", () => {
  it("double-tap Accept fires once; every other action is disabled while pending", async () => {
    state.holdTransition = true;
    renderPage();
    const accept = await screen.findByRole("button", { name: "Accept order" });
    fireEvent.click(accept);
    fireEvent.click(accept); // double-tap before/without re-render
    await waitFor(() => expect(accept).toBeDisabled());
    expect(screen.getByRole("button", { name: "Refuse order" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Cancel order" })).toBeDisabled();
    expect(screen.getAllByText("Please wait…").length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("button", { name: "Refuse order" }));
    expect(screen.queryByRole("group", { name: "Reason for refusing" })).not.toBeInTheDocument();
    await act(async () => state.release?.());
    expect(await screen.findByText("Order accepted.")).toBeInTheDocument();
    expect(transitions()).toHaveLength(1);
    // No error-after-success from the second tap.
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("COD collect disables transitions and cannot double-fire", async () => {
    state.status = 3; // Ready
    state.orderType = 2; // Delivery
    state.fulfillmentStatus = 2; // AwaitingDispatch — not sent out yet
    state.holdCollect = true;
    renderPage();
    const collect = await screen.findByRole("button", { name: /Cash collected —/ });
    // B7: no standalone Complete at Ready — the Finish checklist owns
    // it, and it stays blocked until sent out + cash collected (COD rule).
    expect(screen.queryByRole("button", { name: "Complete order" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Finish order/ })).toBeDisabled();
    expect(screen.getAllByText(/Send it out from the Delivery area first/).length).toBeGreaterThan(0);
    fireEvent.click(collect);
    fireEvent.click(collect);
    await waitFor(() => expect(collect).toBeDisabled());
    expect(screen.getByRole("button", { name: "Cancel order" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Cash not collected" })).toBeDisabled();
    await act(async () => state.release?.());
    expect(await screen.findByText("Cash collected. Thank you.")).toBeInTheDocument();
    expect(state.calls.filter((c) => c.path.endsWith("/collect"))).toHaveLength(1);
  });
});

describe("refuse/cancel chips + optional note (UX-043)", () => {
  it("refuse needs a chip; chip + optional note is the sent reason", async () => {
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Refuse order" }));
    const submit = screen.getAllByRole("button", { name: "Refuse order" }).at(-1)!;
    expect(submit).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Kitchen is too busy right now" }));
    expect(submit).not.toBeDisabled();
    fireEvent.change(screen.getByLabelText("Add a note (optional)"), {
      target: { value: "20 orders waiting" },
    });
    fireEvent.click(submit);
    fireEvent.click(submit);
    expect(await screen.findByText("Order refused.")).toBeInTheDocument();
    expect(transitions()).toHaveLength(1);
    expect(transitions()[0]!.body).toMatchObject({
      targetStatus: 5,
      reason: "Kitchen is too busy right now — 20 orders waiting",
    });
  });

  it("Other requires the written reason", async () => {
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Refuse order" }));
    const submit = screen.getAllByRole("button", { name: "Refuse order" }).at(-1)!;
    fireEvent.click(screen.getByRole("button", { name: OTHER_REASON }));
    expect(submit).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Write the reason"), {
      target: { value: "Gas is off" },
    });
    expect(submit).not.toBeDisabled();
    fireEvent.click(submit);
    await waitFor(() => expect(transitions()).toHaveLength(1));
    expect(transitions()[0]!.body).toMatchObject({ targetStatus: 5, reason: "Gas is off" });
  });

  it("cancel after accept uses cancel chips, same pattern", async () => {
    state.status = 1; // Confirmed
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Cancel order" }));
    expect(screen.getByRole("group", { name: "Reason for cancelling" })).toBeInTheDocument();
    const submit = screen.getAllByRole("button", { name: "Cancel order" }).at(-1)!;
    expect(submit).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Customer asked to cancel" }));
    fireEvent.click(submit);
    expect(await screen.findByText("Order cancelled.")).toBeInTheDocument();
    expect(transitions()[0]!.body).toMatchObject({
      targetStatus: 6,
      reason: "Customer asked to cancel",
    });
  });

  it("composeReason/reasonReady mirror the backend ≤500 rule", () => {
    expect(composeReason("", "note")).toBe("");
    expect(composeReason("We are closing now", "")).toBe("We are closing now");
    expect(reasonReady("We are closing now", "x".repeat(500))).toBe(false);
    expect(reasonReady(OTHER_REASON, "  ")).toBe(false);
  });
});
