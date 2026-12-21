import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import OrderDetailPage from "./OrderDetailPage";

/** COD-fail control (D-149): cash not collected is recorded with a reason
 *  by payments.confirm holders only; the cash stays collectable later. */

const state = vi.hoisted(() => ({
  permissions: ["orders.view", "orders.update", "payments.confirm"] as string[],
  codStatus: 0 as number,
  failureReason: null as string | null,
  calls: [] as { path: string; options?: { method?: string; body?: unknown } }[],
  failRejects: false,
}));

vi.mock("@/lib/auth/useSession", () => ({
  useHasTenantScope: () => true,
  usePermissions: () => ({
    can: (p: string) => state.permissions.includes(p),
    canTenant: (p: string) => state.permissions.includes(p),
    canInBranch: (p: string) => state.permissions.includes(p),
  }),
}));

const codRow = () => ({
  id: "c1", orderId: "o1", branchId: "b1", status: state.codStatus,
  expectedAmount: 1250, collectedAmount: null, currency: "PKR",
  collectedByUserId: null, collectedAtUtc: null,
  failureReason: state.failureReason, createdAtUtc: "2026-12-12T08:00:00Z",
  updatedAtUtc: null, concurrencyStamp: "cod-stamp", isSynthetic: false,
});

vi.mock("@/lib/api/client", () => ({
  apiRequest: vi.fn(async (path: string, options?: { method?: string; body?: unknown }) => {
    state.calls.push({ path, options });
    if (path === "/feature-flags/evaluated")
      return { tenantId: "t1", environment: "Production", generation: 1, flags: { "printing.enabled": true } };
    if (path === "/orders/o1") {
      return {
        id: "o1", orderNumber: "1001", branchId: "b1", tenantId: "t1", storeId: "s1",
        channel: 0, orderType: 2, status: 3, paymentStatus: 0, fulfillmentStatus: 2,
        customerName: "Ali", customerPhone: "03001234567",
        deliveryAddress: "House 4, Main Road", deliveryInstructions: null, notes: null,
        subtotal: 1100, deliveryCharge: 150, discountType: 0, discountValue: 0,
        discountAmount: 0, taxRatePercent: 0, taxAmount: 0,
        serviceChargeRatePercent: 0, serviceChargeAmount: 0,
        total: 1250, currency: "PKR", amountPaid: 0, amountRefunded: 0,
        concurrencyStamp: "order-stamp", createdAtUtc: "2026-12-12T08:00:00Z",
        items: [{
          id: "i1", menuItemId: "m1", productName: "Burger", quantity: 1,
          unitPrice: 1100, lineTotal: 1100, modifiers: [],
        }],
        history: [], payments: [], assignedRiderUserId: null,
      };
    }
    if (path === "/payments/cod/orders/o1") return codRow();
    if (path === "/payments/cod/orders/o1/fail") {
      if (state.failRejects) {
        const { ApiProblem } = await import("@/lib/api/problem");
        throw new ApiProblem(409, "payments.cod_fail_refused", "cod fail refused");
      }
      const body = options?.body as { reason?: string };
      state.codStatus = 2;
      state.failureReason = body?.reason ?? null;
      return codRow();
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
  state.codStatus = 0;
  state.failureReason = null;
  state.calls = [];
  state.failRejects = false;
});

describe("cash not collected (COD fail)", () => {
  it("payments.confirm records the reason; cash stays collectable", async () => {
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Cash not collected" }));
    expect(
      await screen.findByText(/cannot be marked delivered or finished until the cash is collected/),
    ).toBeInTheDocument();
    const submit = screen.getAllByRole("button", { name: "Cash not collected" }).at(-1)!;
    expect(submit).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Customer had no cash" }));
    expect(submit).not.toBeDisabled();
    fireEvent.click(submit);
    expect(
      await screen.findByText(/Marked as cash not collected\. You can collect it later/),
    ).toBeInTheDocument();
    const fail = state.calls.find((c) => c.path === "/payments/cod/orders/o1/fail");
    expect(fail?.options?.body).toEqual({
      reason: "Customer had no cash",
      expectedConcurrencyStamp: "cod-stamp",
    });
    // Failed state is shown truthfully and collecting is still offered.
    expect(await screen.findByText(/Collecting the cash did not work: Customer had no cash/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Cash collected —/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Cash not collected" })).not.toBeInTheDocument();
  });

  it("COD failure stays in the dialog and does not linger on the page", async () => {
    state.failRejects = true;
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Cash not collected" }));
    fireEvent.click(await screen.findByRole("button", { name: "Customer had no cash" }));
    fireEvent.click(screen.getAllByRole("button", { name: "Cash not collected" }).at(-1)!);
    expect(await screen.findByText(/cod fail refused/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Go back" }));
    await waitFor(() =>
      expect(screen.queryByText(/cod fail refused/)).not.toBeInTheDocument(),
    );
  });

  it("without payments.confirm there is no cash-not-collected control", async () => {
    state.permissions = ["orders.view", "orders.update"];
    renderPage();
    expect(await screen.findByText(/do not have permission to take payments/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Cash not collected" })).not.toBeInTheDocument();
    await waitFor(() =>
      expect(state.calls.some((c) => c.path.endsWith("/fail"))).toBe(false),
    );
  });
});
