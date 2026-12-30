import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import OrderDetailPage from "./OrderDetailPage";

/** B7 (UX-018) guided Finish on the order page: handed → cash →
 *  completed in one checklist, busy-guarded, partial failure honest.
 *  Mock-API only — the backend state machine/COD gate still decide. */

const state = vi.hoisted(() => ({
  permissions: ["orders.view", "orders.update", "payments.confirm"] as string[],
  fulfillmentStatus: 0 as number, // AwaitingPickup
  amountPaid: 0,
  status: 3 as number, // Ready
  calls: [] as string[],
  failComplete: false,
}));

vi.mock("@/lib/auth/useSession", () => ({
  useHasTenantScope: () => true,
  usePermissions: () => ({
    can: (p: string) => state.permissions.includes(p),
    canTenant: (p: string) => state.permissions.includes(p),
    canInBranch: (p: string) => state.permissions.includes(p),
  }),
}));

const order = () => ({
  id: "o1", orderNumber: "1001", branchId: "b1", tenantId: "t1", storeId: "s1",
  channel: 0, orderType: 3, status: state.status, paymentStatus: state.amountPaid > 0 ? 2 : 0,
  fulfillmentStatus: state.fulfillmentStatus,
  customerName: "Ali", customerPhone: "03001234567",
  deliveryAddress: null, deliveryInstructions: null, notes: null,
  subtotal: 1000, deliveryCharge: 0, discountType: 0, discountValue: 0,
  discountAmount: 0, taxRatePercent: 0, taxAmount: 0,
  serviceChargeRatePercent: 0, serviceChargeAmount: 0,
  total: 1000, currency: "PKR", amountPaid: state.amountPaid, amountRefunded: 0,
  concurrencyStamp: "stamp-1", createdAtUtc: "2026-12-12T08:00:00Z",
  items: [{ id: "i1", menuItemId: "m1", productName: "Burger", quantity: 1, unitPrice: 1000, lineTotal: 1000, modifiers: [] }],
  history: [], payments: [], assignedRiderUserId: null, tableName: "Table 4", tableSessionId: "s1",
});

vi.mock("@/lib/api/client", () => ({
  apiRequest: vi.fn(async (path: string, options?: { body?: { targetStatus?: number; amount?: number } }) => {
    state.calls.push(path);
    if (path === "/feature-flags/evaluated")
      return { tenantId: "t1", environment: "Production", generation: 1, flags: { "printing.enabled": true } };
    if (path === "/orders/o1") return order();
    // Printer MVP: header print actions read branch policy (a read).
    if (path === "/printing/branches/b1/settings")
      return { branchId: "b1", receiptPrintingEnabled: true, kitchenPrintingEnabled: true, showLogoOnReceipt: true, receiptFooterText: null };
    if (path === "/orders/o1/fulfillment") {
      state.fulfillmentStatus = 1;
      return { ...order(), concurrencyStamp: "stamp-2" };
    }
    if (path === "/orders/o1/payments") {
      state.amountPaid = options?.body?.amount ?? 0;
      return { ...order(), concurrencyStamp: "stamp-3" };
    }
    if (path === "/orders/o1/transition") {
      if (state.failComplete) {
        const { ApiProblem } = await import("@/lib/api/problem");
        throw new ApiProblem(409, "orders.concurrency_conflict", "The order was changed by someone else; reload and retry.");
      }
      state.status = options?.body?.targetStatus ?? state.status;
      return order();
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

beforeEach(() => {
  state.permissions = ["orders.view", "orders.update", "payments.confirm"];
  state.fulfillmentStatus = 0;
  state.amountPaid = 0;
  state.status = 3;
  state.calls = [];
  state.failComplete = false;
});

describe("guided Finish checklist (UX-018)", () => {
  it("shows handed → cash → completed and runs them in order, with change helper", async () => {
    renderPage();
    expect(await screen.findByRole("heading", { name: "Next step — finish this order" })).toBeInTheDocument();
    expect(screen.getByText("Food given to the table")).toBeInTheDocument();
    expect(screen.getByText(/Take .* cash/)).toBeInTheDocument();
    expect(screen.getByText("Order completed")).toBeInTheDocument();
    // No fragmented standalone Complete / Hand over buttons at Ready.
    expect(screen.queryByRole("button", { name: "Complete order" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Handed to customer" })).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/Cash the customer gave/), { target: { value: "1500" } });
    expect(await screen.findByText(/Change to give back/)).toBeInTheDocument();

    const finish = screen.getByRole("button", { name: /Finish order — take/ });
    fireEvent.click(finish);
    fireEvent.click(finish); // double-tap does nothing extra
    expect(await screen.findByText(/Order 1001 is finished/)).toBeInTheDocument();
    const writes = state.calls.filter(
      (c) =>
        c !== "/orders/o1" &&
        c !== "/printing/branches/b1/settings" &&
        c !== "/feature-flags/evaluated",
    );
    expect(writes).toEqual([
      "/orders/o1/fulfillment",
      "/orders/o1/payments",
      "/orders/o1/transition",
    ]);
  });

  it("cash short blocks Finish with the exact shortfall", async () => {
    renderPage();
    fireEvent.change(await screen.findByLabelText(/Cash the customer gave/), {
      target: { value: "900" },
    });
    expect(screen.getByRole("button", { name: /Finish order/ })).toBeDisabled();
    expect(screen.getByText(/must be taken before the order can finish/)).toBeInTheDocument();
  });

  it("partial failure names the failed step and the cash taken; never claims finished", async () => {
    state.failComplete = true;
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: /Finish order — take/ }));
    expect(await screen.findByText(/Order 1001 is not finished yet/)).toBeInTheDocument();
    expect(screen.getByText(/cash was taken and is recorded/)).toBeInTheDocument();
    expect(screen.queryByText(/Order 1001 is finished/)).not.toBeInTheDocument();
    await waitFor(() =>
      expect(state.calls).toContain("/orders/o1/payments"),
    );
  });

  it("without payments.confirm, Finish is disabled with the reason", async () => {
    state.permissions = ["orders.view", "orders.update"];
    renderPage();
    expect(await screen.findByRole("button", { name: /Finish order/ })).toBeDisabled();
    expect(screen.getByText(/do not have permission to take payments/)).toBeInTheDocument();
  });

  it("cashier split (payments.confirm only): Take payment stays visible and works", async () => {
    state.permissions = ["orders.view", "payments.confirm"];
    renderPage();
    expect(await screen.findByRole("button", { name: /Finish order/ })).toBeDisabled();
    expect(screen.getByText(/you can take the cash below/)).toBeInTheDocument();
    // Their permitted step is present; the update-only step is not.
    expect(screen.getByRole("heading", { name: "Take payment" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Handed to customer" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Payment taken" }));
    expect(await screen.findByText("Payment recorded. Thank you.")).toBeInTheDocument();
    expect(state.calls).toContain("/orders/o1/payments");
    expect(state.calls).not.toContain("/orders/o1/fulfillment");
  });

  it("update-only split: Hand over stays visible and works, no Take payment", async () => {
    state.permissions = ["orders.view", "orders.update"];
    renderPage();
    expect(await screen.findByRole("button", { name: /Finish order/ })).toBeDisabled();
    expect(screen.getByText(/You can hand the food over below/)).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Take payment" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Handed to customer" }));
    expect(await screen.findByText("Handed over.")).toBeInTheDocument();
    expect(state.calls).toContain("/orders/o1/fulfillment");
    expect(state.calls).not.toContain("/orders/o1/payments");
  });

  it("one Next step only: cashier at Ready sees Finish, not a duplicate card", async () => {
    state.permissions = ["orders.view", "payments.confirm"];
    renderPage();
    expect(await screen.findByRole("heading", { name: "Next step — finish this order" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Next step" })).not.toBeInTheDocument();
  });

  it("one Next step only: kitchen at Ready sees Finish, not a duplicate card", async () => {
    state.permissions = ["orders.view", "kitchen.view", "kitchen.update"];
    renderPage();
    expect(await screen.findByRole("heading", { name: "Next step — finish this order" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Next step" })).not.toBeInTheDocument();
  });

  it("one Next step only: completed with cash due is not called finished", async () => {
    state.status = 4;
    state.fulfillmentStatus = 1;
    renderPage();
    expect(await screen.findByRole("heading", { name: "Next step — finish this order" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Next step" })).not.toBeInTheDocument();
    expect(screen.queryByText(/Nothing more to do/)).not.toBeInTheDocument();
  });
});
