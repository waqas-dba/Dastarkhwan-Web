import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { SessionDetailPage, TablesPage } from "./TablesPage";

/** B7 (UX-018/020): pay-whole-table from the session bill (per-order
 *  settlement, partial failure honest, close only when all settled)
 *  and guest capture-once at table open with opt-in device remember.
 *  Mock-API only — backend close/COD/state rules still decide. */

const state = vi.hoisted(() => ({
  permissions: [
    "orders.view", "orders.create", "orders.update", "payments.confirm",
    "tables.view", "store.view", "catalog.view",
  ] as string[],
  calls: [] as { path: string; body?: Record<string, unknown> }[],
  // o1 Ready unpaid 1000, o2 Ready unpaid 500 (payment fails when set),
  // o3 Preparing 300 when present.
  failPaymentFor: null as string | null,
  includePreparing: false,
  sessionStatus: 1 as number, // BillRequested
  totalChanged: false,
  sessionGets: 0,
  openedBody: null as Record<string, unknown> | null,
}));

vi.mock("@/lib/auth/useSession", () => ({
  usePermissions: () => ({
    can: (p: string) => state.permissions.includes(p),
    canTenant: (p: string) => state.permissions.includes(p),
    canInBranch: (p: string) => state.permissions.includes(p),
  }),
  useTenantSession: () => ({ user: { id: "u1" } }),
  useHasTenantScope: () => true,
}));
vi.mock("@/lib/auth/session", () => ({
  getSessionTenantId: () => "t1",
}));
vi.mock("@/lib/branch/BranchContext", () => ({
  useBranch: () => ({
    isBranchOnly: false,
    branches: [{ branchId: "b1", name: "Main" }],
    selectedBranchId: "b1",
    selectedBranch: { branchId: "b1", name: "Main" },
    selectBranch: vi.fn(),
    hasTenantWideAccess: true,
  }),
}));
vi.mock("@/components/shared/TeamMemberPicker", () => ({
  TeamMemberPicker: ({ id }: { id: string }) => <select id={id} aria-label="Waiter" />,
}));

const billOrders = () => [
  { orderId: "o1", orderNumber: "1001", status: 3, paymentStatus: 0, subtotal: 1000, discountAmount: 0, taxAmount: 0, serviceChargeAmount: 0, total: state.totalChanged && state.sessionGets > 1 ? 1200 : 1000, amountPaid: 0, amountRefunded: 0 },
  { orderId: "o2", orderNumber: "1002", status: 3, paymentStatus: 0, subtotal: 500, discountAmount: 0, taxAmount: 0, serviceChargeAmount: 0, total: 500, amountPaid: 0, amountRefunded: 0 },
  ...(state.includePreparing
    ? [{ orderId: "o3", orderNumber: "1003", status: 2, paymentStatus: 0, subtotal: 300, discountAmount: 0, taxAmount: 0, serviceChargeAmount: 0, total: 300, amountPaid: 0, amountRefunded: 0 }]
    : []),
];
const sessionDetail = () => ({
  session: {
    id: "s1", branchId: "b1", tableId: "t1", tableName: "Table 4",
    status: state.sessionStatus, waiterUserId: null,
    customerName: "Ali", customerPhone: "03001234567",
    openedAtUtc: "2026-12-17T10:00:00Z", concurrencyStamp: "sess-stamp",
    expiresAtUtc: null,
  },
  bill: {
    sessionId: "s1", status: state.sessionStatus, orders: billOrders(),
    subtotal: 1500, discountAmount: 0, taxAmount: 0, serviceChargeAmount: 0,
    deliveryCharge: 0, total: 1500, amountPaid: 0, amountRefunded: 0,
    outstandingAmount: 1500,
  },
});
const orderDetail = (id: string) => {
  const totals: Record<string, number> = { o1: state.totalChanged ? 1200 : 1000, o2: 500, o3: 300 };
  return {
    id, orderNumber: id === "o1" ? "1001" : id === "o2" ? "1002" : "1003",
    branchId: "b1", tenantId: "t1", storeId: "s1", channel: 0, orderType: 3,
    status: id === "o3" ? 2 : 3, paymentStatus: 0, fulfillmentStatus: 1,
    customerName: "Ali", customerPhone: "03001234567",
    subtotal: totals[id], deliveryCharge: 0, discountType: 0, discountValue: 0,
    discountAmount: 0, taxRatePercent: 0, taxAmount: 0, serviceChargeRatePercent: 0,
    serviceChargeAmount: 0, total: totals[id], currency: "PKR",
    amountPaid: 0, amountRefunded: 0, concurrencyStamp: `stamp-${id}`,
    createdAtUtc: "2026-12-17T10:05:00Z", items: [], history: [], payments: [],
  };
};

vi.mock("@/lib/api/client", () => ({
  apiRequest: vi.fn(async (path: string, options?: { method?: string; body?: Record<string, unknown> }) => {
    state.calls.push({ path, body: options?.body });
    if (path === "/orders/table-sessions/s1") { state.sessionGets += 1; return sessionDetail(); }
    if (path === "/orders/table-sessions/s1/reopen") {
      state.sessionStatus = 0;
      return sessionDetail().session;
    }
    if (path === "/orders/table-sessions/s1/close") {
      state.sessionStatus = 2;
      return sessionDetail().session;
    }
    if (path === "/orders/table-sessions" && options?.method === "POST") {
      state.openedBody = options.body ?? null;
      return { ...sessionDetail().session, id: "s9", status: 0 };
    }
    if (path.startsWith("/orders/table-sessions?")) return { items: [], totalCount: 0 };
    if (path === "/store/branches") {
      return { items: [{ id: "b1", name: "Main", dineInEnabled: true }], totalCount: 1 };
    }
    if (path === "/store/branches/b1/tables") {
      return [{ id: "t1", branchId: "b1", sectionId: null, name: "Table 4", capacity: 4, notes: null, isActive: true, hasActiveQr: true }];
    }
    if (path === "/store/branches/b1/sections") return [];
    if (path.startsWith("/catalog/") || path.includes("published-menu")) {
      return { branchId: "b1", sections: [], items: [] };
    }
    const detail = path.match(/^\/orders\/(o\d)$/);
    if (detail) return orderDetail(detail[1]!);
    const payment = path.match(/^\/orders\/(o\d)\/payments$/);
    if (payment) {
      if (state.failPaymentFor === payment[1]) {
        const { ApiProblem } = await import("@/lib/api/problem");
        throw new ApiProblem(409, "orders.invalid_amount", "The amount exceeds the order's outstanding balance.");
      }
      return { ...orderDetail(payment[1]!), amountPaid: options?.body?.amount, concurrencyStamp: "stamp-paid" };
    }
    if (/^\/orders\/o\d\/(fulfillment|transition)$/.test(path)) return orderDetail("o1");
    throw new Error(`unexpected ${path}`);
  }),
}));

function renderSession() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={["/app/tables/sessions/s1"]}>
        <Routes>
          <Route path="/app/tables/sessions/:sessionId" element={<SessionDetailPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
function renderFloor() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={["/app/tables"]}>
        <Routes>
          <Route path="/app/tables" element={<TablesPage />} />
          <Route path="/app/tables/sessions/:sessionId" element={<SessionDetailPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  state.calls = [];
  state.failPaymentFor = null;
  state.includePreparing = false;
  state.sessionStatus = 1;
  state.totalChanged = false;
  state.sessionGets = 0;
  state.openedBody = null;
  window.localStorage.clear();
  window.sessionStorage.clear();
});

describe("pay whole table (UX-018)", () => {
  it("takes cash once, settles each order, then closes the table", async () => {
    renderSession();
    fireEvent.click(await screen.findByRole("button", { name: /Take payment for whole table/ }));
    expect(await screen.findByText(/Take .* cash once/)).toBeInTheDocument();
    expect(screen.getAllByText(/Take .* and finish it/)).toHaveLength(2);
    fireEvent.change(screen.getByLabelText(/Cash the guest gave/), { target: { value: "2000" } });
    expect(await screen.findByText(/Change to give back/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Cash taken/ }));
    expect(await screen.findByText(/Whole table paid/)).toBeInTheDocument();
    const payments = state.calls.filter((c) => c.path.endsWith("/payments"));
    expect(payments.map((c) => [c.path, c.body?.amount])).toEqual([
      ["/orders/o1/payments", 1000],
      ["/orders/o2/payments", 500],
    ]);
    // Each order completed on its own record before the close.
    const paths = state.calls.map((c) => c.path);
    expect(paths.filter((p) => p.endsWith("/transition"))).toHaveLength(2);
    expect(paths).toContain("/orders/table-sessions/s1/close");
    expect(paths.indexOf("/orders/table-sessions/s1/close")).toBeGreaterThan(
      paths.lastIndexOf("/orders/o2/transition"),
    );
  });

  it("partial failure: settled order stays settled, table stays open, exact cash named", async () => {
    state.failPaymentFor = "o2";
    renderSession();
    fireEvent.click(await screen.findByRole("button", { name: /Take payment for whole table/ }));
    fireEvent.click(await screen.findByRole("button", { name: /Cash taken/ }));
    expect(await screen.findByText(/Not the whole table yet/)).toBeInTheDocument();
    expect(screen.getByText(/cash was taken and is recorded/)).toBeInTheDocument();
    expect(screen.getByText(/Cash taken in this payment/)).toBeInTheDocument();
    expect(screen.queryByText(/Whole table paid/)).not.toBeInTheDocument();
    expect(state.calls.some((c) => c.path.endsWith("/close"))).toBe(false);
  });

  it("a still-preparing order is named and never paid early", async () => {
    state.includePreparing = true;
    renderSession();
    expect((await screen.findAllByText(/still being prepared/)).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("button", { name: /Take payment for whole table/ }));
    expect(await screen.findByText(/table stays open for the orders that cannot finish yet/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Cash taken/ }));
    expect(await screen.findByText(/Not the whole table yet/)).toBeInTheDocument();
    expect(state.calls.some((c) => c.path === "/orders/o3/payments")).toBe(false);
    expect(state.calls.some((c) => c.path.endsWith("/close"))).toBe(false);
  });

  it("fresh total changed: takes nothing, asks to re-confirm the new amount", async () => {
    state.totalChanged = true; // order o1 is really 1200, bill showed 1000
    renderSession();
    fireEvent.click(await screen.findByRole("button", { name: /Take payment for whole table/ }));
    fireEvent.click(await screen.findByRole("button", { name: /Cash taken/ }));
    expect(await screen.findByText(/The amount changed/)).toBeInTheDocument();
    expect(screen.getByText(/No cash was taken\. Check the bill and confirm again/)).toBeInTheDocument();
    expect(state.calls.some((c) => c.path.endsWith("/payments"))).toBe(false);
    // Dialog reopens on the refreshed bill; confirming the new amount settles.
    fireEvent.click(await screen.findByRole("button", { name: /Cash taken/ }));
    expect(await screen.findByText(/Whole table paid/)).toBeInTheDocument();
    const payments = state.calls.filter((c) => c.path.endsWith("/payments"));
    expect(payments.map((c) => [c.path, c.body?.amount])).toEqual([
      ["/orders/o1/payments", 1200],
      ["/orders/o2/payments", 500],
    ]);
  });
});

describe("reopen bill-asked table (MVP-08)", () => {
  it("BillRequested offers reopen; tapping it reopens ordering on the same bill", async () => {
    renderSession(); // sessionStatus = 1 (BillRequested)
    fireEvent.click(
      await screen.findByRole("button", { name: /Guests want more — reopen table/ }),
    );
    expect(
      await screen.findByText(/Table reopened\. Guests can order more on the same bill\./),
    ).toBeInTheDocument();
    expect(state.calls.some((c) => c.path === "/orders/table-sessions/s1/reopen")).toBe(true);
    // Back to Open: the bill-asked button returns, reopen is gone.
    expect(
      await screen.findByRole("button", { name: /Guests asked for the bill/ }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /reopen table/ }),
    ).not.toBeInTheDocument();
  });
});

describe("guest capture once at table open (UX-020)", () => {
  it("optional details, opt-in remember only, prefilled with a check-me note next time", async () => {
    renderFloor();
    fireEvent.click(await screen.findByRole("button", { name: /Start order \(staff\)/ }));
    expect(await screen.findByText(/Guest name and mobile are optional/)).toBeInTheDocument();
    expect(screen.getByText(/you will not be asked again for this table/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/Guest name/), { target: { value: "Ali" } });
    fireEvent.change(screen.getByLabelText(/Guest mobile/), { target: { value: "03001234567" } });
    // Not remembered unless ticked.
    expect(window.localStorage.length).toBe(0);
    fireEvent.click(screen.getByLabelText(/Remember this guest on this device/));
    fireEvent.click(screen.getAllByRole("button", { name: /^Open table$/ }).at(-1)!);
    await waitFor(() => expect(state.openedBody).not.toBeNull());
    expect(state.openedBody).toMatchObject({ customerName: "Ali", customerPhone: "03001234567" });
    // Scoped to this person (u1) in this business (t1), with expiry —
    // never the old unscoped global key.
    expect(window.localStorage.getItem("dastarkhwan.rememberedGuest")).toBeNull();
    const stored = JSON.parse(
      window.localStorage.getItem("dastarkhwan.rememberedGuest.t1.u1")!,
    );
    expect(stored).toMatchObject({ name: "Ali", phone: "03001234567" });
    expect(stored.expiresAt).toBeGreaterThan(Date.now());
  });

  it("opening with no guest details at all still works and remembers nothing", async () => {
    renderFloor();
    fireEvent.click(await screen.findByRole("button", { name: /Start order \(staff\)/ }));
    fireEvent.click((await screen.findAllByRole("button", { name: /^Open table$/ })).at(-1)!);
    await waitFor(() => expect(state.openedBody).not.toBeNull());
    expect(state.openedBody).toMatchObject({ customerName: null, customerPhone: null });
    expect(window.localStorage.length).toBe(0);
  });
});

describe("ops dashboard header + tile tracking (prototype-ops-dashboards)", () => {
  it("Next/KPIs from the real floor; tile has stepper, Now line and green next step", async () => {
    renderFloor();
    expect(await screen.findByText(/Seat the next guests — 1 of 1 tables free/)).toBeInTheDocument();
    for (const step of ["Open table", "Add food rounds", "Bill asked", "Take cash + close"])
      expect(screen.getAllByText(step).length).toBeGreaterThan(0);
    expect(screen.getByText("Total tables")).toBeInTheDocument();
    expect(screen.getByText(/nobody waiting to pay/)).toBeInTheDocument();
    expect(screen.getByLabelText(/Order progress: step 1 of 5, New/)).toBeInTheDocument();
    expect(screen.getByText(/Free and ready — open the table/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Start order \(staff\)/ })).toBeEnabled();
  });

  it("session detail: Now line names bill-asked cash, each bill order has a stepper", async () => {
    renderSession();
    expect(
      await screen.findByText(/Bill asked — take .*1,500.* cash \+ close to free this table/),
    ).toBeInTheDocument();
    expect(screen.getAllByLabelText(/Order progress: step 4 of 5, Ready/)).toHaveLength(2);
  });
});
