import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import DeliveryPage from "./DeliveryPage";

const state = vi.hoisted(() => ({
  permissions: ["orders.view", "orders.update", "store.view", "store.manage"] as string[],
  board: [] as unknown[],
  boardHeaders: {} as Record<string, string>,
  codHeaders: {} as Record<string, string>,
  fee: 150,
  codCollected: false,
  calls: [] as { path: string; options?: { method?: string; body?: unknown } }[],
}));

// Leaflet needs a real browser layout; the map itself is covered by
// polygon/MapPicker tests — here only the form around it matters.
vi.mock("@/components/shared/MapPicker", () => ({
  MapPicker: () => <div>Map</div>,
}));

vi.mock("@/lib/auth/useSession", () => ({
  usePermissions: () => ({ can: (p: string) => state.permissions.includes(p), canTenant: (p: string) => state.permissions.includes(p), canInBranch: (p: string) => state.permissions.includes(p), canAny: (ps: string[]) => ps.some((p) => state.permissions.includes(p)), canAll: (ps: string[]) => ps.every((p) => state.permissions.includes(p)) }),
  useCurrentTenant: () => ({ tenantId: "t1" }),
  useTenantSession: () => ({ user: { id: "u1", email: "a@b.c" }, isSignedIn: true }),
}));

vi.mock("@/lib/api/client", () => ({
  apiRequestWithHeaders: vi.fn(async (path: string) => {
    if (path.startsWith("/delivery/board"))
      return { data: state.board, headers: new Headers(state.boardHeaders) };
    if (path.startsWith("/payments/cod")) {
      return {
        data: [{
          id: "c1", orderId: "o1", branchId: "b1", status: state.codCollected ? 1 : 0,
          expectedAmount: 1250, collectedAmount: state.codCollected ? 1250 : null,
          currency: "PKR", collectedByUserId: null, collectedAtUtc: null,
          failureReason: null, createdAtUtc: "2026-12-12T08:00:00Z",
          updatedAtUtc: null, concurrencyStamp: "cod-stamp", isSynthetic: false,
        }],
        headers: new Headers(state.codHeaders),
      };
    }
    throw new Error(`unexpected ${path}`);
  }),
  apiRequest: vi.fn(async (path: string, options?: { method?: string; body?: unknown }) => {
    state.calls.push({ path, options });
    if (path.startsWith("/delivery/board")) return state.board;
    if (path === "/delivery/branches/b1/settings") {
      if (options?.method === "PUT") return { branchId: "b1", ...(options.body as object) };
      return {
        branchId: "b1",
        enabled: true,
        deliveryFeeAmount: state.fee,
        deliveryRadiusKm: 5,
        deliveryAreaType: "radius",
        deliveryPolygon: null,
        branchLatitude: 31.5,
        branchLongitude: 74.3,
      };
    }
    if (path === "/payments/cod") {
      return [{
        id: "c1", orderId: "o1", branchId: "b1", status: state.codCollected ? 1 : 0,
        expectedAmount: 1250, collectedAmount: state.codCollected ? 1250 : null,
        currency: "PKR", collectedByUserId: null, collectedAtUtc: null,
        failureReason: null, createdAtUtc: "2026-12-12T08:00:00Z",
        updatedAtUtc: null, concurrencyStamp: "cod-stamp", isSynthetic: false,
      }];
    }
    if (path === "/payments/cod/orders/o1") {
      return {
        id: "c1", orderId: "o1", branchId: "b1", status: state.codCollected ? 1 : 0,
        expectedAmount: 1250, collectedAmount: state.codCollected ? 1250 : null,
        currency: "PKR", collectedByUserId: null, collectedAtUtc: null,
        failureReason: null, createdAtUtc: "2026-12-12T08:00:00Z",
        updatedAtUtc: null, concurrencyStamp: "cod-stamp", isSynthetic: false,
      };
    }
    if (path === "/payments/cod/orders/o1/collect") {
      state.codCollected = true;
      return { status: 1 };
    }
    if (path.startsWith("/delivery/orders/")) return {};
    if (path === "/delivery/branches/b1/zones") {
      return {
        branchId: "b1",
        zones: [{
          id: "z1", branchId: "b1", name: "Delivery area", shapeType: "circle",
          polygon: null, radiusKm: 5, isActive: true, isLegacyOrigin: true,
          concurrencyStamp: "zone-stamp",
        }],
        allowance: { configured: true, unlimited: false, limit: 3, used: 1, overLimit: false },
        maxPolygonPoints: 100,
      };
    }
    if (path.startsWith("/store/branches")) {
      return {
        items: [
          {
            id: "b1", name: "Main", code: "main", isMain: true, address: {},
            latitude: 31.5, longitude: 74.3, timezone: "Asia/Karachi",
            dineInEnabled: true, takeawayEnabled: true, whatsAppOrderingEnabled: true,
            status: 1, cashAtCounterEnabled: true, cashOnDeliveryEnabled: true,
            manualTransferEnabled: false, tableSessionLifetimeHours: 12,
          },
        ],
        totalCount: 1, branchCount: 1, branchLimit: null, isUnlimited: true, isOverLimit: false,
      };
    }
    if (path.startsWith("/tenants/t1/members")) {
      return {
        items: [{ userId: "r1", displayName: "Rider One", email: "r@b.c", isOwner: false }],
        totalCount: 1,
      };
    }
    if (path === "/subscription/current") {
      return { entitlements: [{ featureKey: "ordering.delivery", booleanValue: true }] };
    }
    throw new Error(`unexpected ${path}`);
  }),
}));

function item(extra: Record<string, unknown> = {}) {
  return {
    orderId: "o1",
    orderNumber: "1001",
    branchId: "b1",
    deliveryStatus: 2,
    orderStatus: 3,
    customerName: "Ali",
    customerPhone: "03001234567",
    deliveryAddress: "House 4, Main Road",
    deliveryInstructions: "Ring twice",
    deliveryLatitude: 31.51,
    deliveryLongitude: 74.31,
    total: 1250,
    currency: "PKR",
    deliveryCharge: 150,
    assignedRiderUserId: null,
    assignedRiderAtUtc: null,
    dispatchedAtUtc: null,
    deliveredAtUtc: null,
    createdAtUtc: "2026-12-12T10:00:00Z",
    ...extra,
  };
}

function renderPage(entry = "/app/delivery") {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[entry]}>
        <Routes>
          <Route path="/app/delivery" element={<DeliveryPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { ...view, qc };
}

beforeEach(() => {
  state.permissions = ["orders.view", "orders.update", "store.view", "store.manage"];
  state.board = [];
  state.boardHeaders = {};
  state.codHeaders = {};
  state.fee = 150;
  state.codCollected = false;
  state.calls = [];
});

describe("delivery board", () => {
  it("tabs, card facts, tap-to-call, maps and view-order links", async () => {
    state.board = [
      item(),
      item({ orderId: "o2", orderNumber: "1002", deliveryStatus: 3, assignedRiderUserId: "r1" }),
    ];
    renderPage();
    expect(await screen.findByText("Order 1001")).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /Ready to send \(1\)/ })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /On its way \(1\)/ })).toBeInTheDocument();
    expect(screen.getByText(/House 4, Main Road/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /03001234567/ }).getAttribute("href")).toBe(
      "tel:03001234567",
    );
    expect(screen.getByRole("link", { name: /Open location in maps/ }).getAttribute("href")).toContain(
      "query=31.51,74.31",
    );
    expect(screen.getByRole("link", { name: /View order/ }).getAttribute("href")).toBe("/app/orders/o1");
    expect(screen.getByRole("button", { name: /^Send out$/ })).toBeInTheDocument();
  });

  it("waiting-for-kitchen orders get no step buttons", async () => {
    state.board = [item({ orderStatus: 2 })];
    renderPage();
    expect(await screen.findByText(/Waiting for kitchen/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Send out$/ })).toBeNull();
  });

  it("view-only staff see the board without actions", async () => {
    state.permissions = ["orders.view"];
    state.board = [item()];
    renderPage();
    expect(await screen.findByText("Order 1001")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Send out$/ })).toBeNull();
    expect(screen.queryByLabelText(/Who will deliver/)).toBeNull();
    expect(screen.queryByRole("tab", { name: /Delivery settings/ })).toBeNull();
  });

  it("assign rider and send out call the delivery endpoints", async () => {
    // The rider picker reads the team list only with tenants.members.read
    // (branch staff is the fallback for branch jobs).
    state.permissions = [...state.permissions, "tenants.members.read"];
    state.board = [item()];
    renderPage();
    const picker = await screen.findByLabelText(/Who will deliver/);
    fireEvent.focus(picker);
    fireEvent.click(await screen.findByRole("option", { name: /Rider One/ }));
    fireEvent.click(screen.getByRole("button", { name: /Save rider/ }));
    await waitFor(() =>
      expect(state.calls).toContainEqual({
        path: "/delivery/orders/o1/assign",
        options: { method: "POST", body: { riderUserId: "r1" } },
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: /^Send out$/ }));
    await waitFor(() =>
      expect(state.calls).toContainEqual({
        path: "/delivery/orders/o1/transition",
        options: { method: "POST", body: { targetStatus: 3, reason: null } },
      }),
    );
  });

  it("failed delivery uses the plain reason pick-list", async () => {
    state.board = [item({ deliveryStatus: 3 })];
    renderPage();
    fireEvent.click(await screen.findByRole("tab", { name: /On its way/ }));
    fireEvent.click(await screen.findByRole("button", { name: /^Delivery failed$/ }));
    fireEvent.click(await screen.findByRole("radio", { name: "Phone not answering" }));
    fireEvent.change(screen.getByLabelText(/Anything else/), { target: { value: "tried twice" } });
    const buttons = screen.getAllByRole("button", { name: /^Delivery failed$/ });
    fireEvent.click(buttons[buttons.length - 1]!);
    await waitFor(() =>
      expect(state.calls).toContainEqual({
        path: "/delivery/orders/o1/transition",
        options: {
          method: "POST",
          body: { targetStatus: 5, reason: "Phone not answering — tried twice" },
        },
      }),
    );
  });

  it("orders.update without payments.confirm cannot collect cash", async () => {
    state.permissions = ["orders.view", "orders.update", "store.view"];
    state.board = [item({ deliveryStatus: 3 })];
    renderPage();
    fireEvent.click(await screen.findByRole("tab", { name: /On its way/ }));
    expect(await screen.findByText(/Cash to collect:/)).toBeInTheDocument();
    expect(screen.getByText(/do not have permission to take payments/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Collect .* & delivered/ })).toBeDisabled();
  });

  it("payments.confirm collects exact COD amount first, then delivered", async () => {
    state.permissions = ["orders.view", "orders.update", "payments.confirm", "store.view"];
    state.board = [item({ deliveryStatus: 3 })];
    renderPage();
    fireEvent.click(await screen.findByRole("tab", { name: /On its way/ }));
    fireEvent.click(await screen.findByRole("button", { name: /Collect .* & delivered/ }));
    fireEvent.click(await screen.findByRole("button", { name: /Cash collected — delivered/ }));
    await waitFor(() =>
      expect(state.calls.some((c) => c.path === "/delivery/orders/o1/transition")).toBe(true),
    );
    const collect = state.calls.find((c) => c.path === "/payments/cod/orders/o1/collect");
    expect(collect?.options?.body).toMatchObject({ amount: 1250, expectedConcurrencyStamp: "cod-stamp" });
    const order = state.calls.map((c) => c.path);
    expect(order.indexOf("/payments/cod/orders/o1/collect")).toBeLessThan(
      order.indexOf("/delivery/orders/o1/transition"),
    );
  });

  it("truncated board shows the oldest-X-of-Y notice (D-04)", async () => {
    state.board = [item()];
    state.boardHeaders = {
      "X-Delivery-Board-Total-Active": "250",
      "X-Delivery-Board-Truncated": "true",
    };
    renderPage();
    expect(await screen.findByText(/Showing the oldest 1 of 250 delivery orders/)).toBeInTheDocument();
  });

  it("truncated COD list shows the showing-X-of-Y notice", async () => {
    state.board = [item()];
    state.codHeaders = { "X-Cod-List-Total": "250", "X-Cod-List-Truncated": "true" };
    renderPage();
    expect(
      await screen.findByText(/Cash list is long: showing 1 of 250 cash records/),
    ).toBeInTheDocument();
  });

  it("empty tab is honest", async () => {
    renderPage();
    expect(
      await screen.findByText("No delivery orders are waiting to be sent."),
    ).toBeInTheDocument();
  });
});

describe("delivery settings", () => {
  it("store.manage-only user lands on settings; save sends the exact body", async () => {
    state.permissions = ["store.manage", "store.view", "subscription.view"];
    renderPage();
    const fee = await screen.findByLabelText(/Delivery fee/);
    expect(screen.queryByRole("tab", { name: /Orders to deliver/ })).toBeNull();
    fireEvent.change(fee, { target: { value: "200" } });
    fireEvent.click(screen.getByRole("button", { name: /Save delivery settings/ }));
    await waitFor(() =>
      expect(state.calls).toContainEqual({
        path: "/delivery/branches/b1/settings",
        options: {
          method: "PUT",
          body: {
            enabled: true,
            deliveryFeeAmount: 200,
            deliveryRadiusKm: 5,
            deliveryAreaType: "radius",
            deliveryPolygon: null,
          },
        },
      }),
    );
    expect(await screen.findByText("Delivery settings saved.")).toBeInTheDocument();
  });

  it("a background refetch never wipes half-edited settings", async () => {
    state.permissions = ["store.manage", "store.view", "subscription.view"];
    const { qc } = renderPage("/app/delivery?tab=settings&branchId=b1");
    const fee = await screen.findByLabelText(/Delivery fee/);
    fireEvent.change(fee, { target: { value: "999" } });
    // Server value changes underneath + refetch (focus/invalidate):
    // the form initialized once for this branch and must keep 999.
    state.fee = 555;
    const getsBefore = state.calls.filter(
      (c) => c.path === "/delivery/branches/b1/settings" && !c.options?.method,
    ).length;
    await qc.invalidateQueries({ queryKey: ["delivery", "settings", "b1"] });
    await waitFor(() =>
      expect(
        state.calls.filter((c) => c.path === "/delivery/branches/b1/settings" && !c.options?.method)
          .length,
      ).toBeGreaterThan(getsBefore),
    );
    expect((screen.getByLabelText(/Delivery fee/) as HTMLInputElement).value).toBe("999");
  });

  it("bad fee is refused in plain words before any save", async () => {
    state.permissions = ["store.manage", "store.view", "subscription.view"];
    renderPage("/app/delivery?tab=settings&branchId=b1");
    const fee = await screen.findByLabelText(/Delivery fee/);
    fireEvent.change(fee, { target: { value: "-5" } });
    fireEvent.click(screen.getByRole("button", { name: /Save delivery settings/ }));
    expect(await screen.findByText(/delivery fee cannot be less than 0/)).toBeInTheDocument();
    expect(state.calls.some((c) => c.options?.method === "PUT")).toBe(false);
  });
});
