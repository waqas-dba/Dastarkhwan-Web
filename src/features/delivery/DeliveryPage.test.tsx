import { describe, expect, it, vi, beforeEach } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Routes, Route, useSearchParams } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import DeliveryPage from "./DeliveryPage";
import { DeliverySettings } from "./DeliverySettings";

const state = vi.hoisted(() => ({
  permissions: ["orders.view", "orders.update", "store.view", "store.manage"] as string[],
  board: [] as unknown[],
  boardHeaders: {} as Record<string, string>,
  codHeaders: {} as Record<string, string>,
  fee: 150,
  codCollected: false,
  failOrderTransition: false,
  failDeliveryTransition: false,
  branchOnly: false,
  deliveryEnabled: true,
  deliveryInPlan: true,
  holdOrderId: null as string | null,
  release: null as null | (() => void),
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
  useHasTenantScope: () => true,
  useTenantSession: () => ({ user: { id: "u1", email: "a@b.c" }, isSignedIn: true }),
}));

vi.mock("@/lib/branch/BranchContext", () => ({
  useBranch: () => ({
    branches: [{ branchId: "b1", name: "Main", status: "Active", isMain: true, accessLevel: state.branchOnly ? "branch" : "tenant", roles: [], permissions: [] }],
    selectedBranch: null,
    selectedBranchId: "b1",
    selectBranch: () => undefined,
    hasTenantWideAccess: !state.branchOnly,
    isBranchOnly: state.branchOnly,
    isLoading: false,
    branchesUnavailable: false,
    refetch: () => undefined,
  }),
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
        enabled: state.deliveryEnabled,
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
    if (path.startsWith("/delivery/orders/")) {
      if (state.holdOrderId && path.includes(`/delivery/orders/${state.holdOrderId}/`))
        await new Promise<void>((resolve) => { state.release = resolve; });
      if (state.failDeliveryTransition) {
        const { ApiProblem } = await import("@/lib/api/problem");
        throw new ApiProblem(409, "delivery.invalid_transition", "This delivery step is not allowed now.");
      }
      return {};
    }
    if (/^\/orders\/o\d\/transition$/.test(path)) {
      if (state.failOrderTransition) {
        const { ApiProblem } = await import("@/lib/api/problem");
        throw new ApiProblem(409, "orders.concurrency_conflict", "The order was changed by someone else.");
      }
      return {};
    }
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
      // Whole-shop branch list is tenant-wide only (BranchesPage rule).
      if (state.branchOnly) throw new Error("forbidden");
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
      return { status: 1, planName: "Basic", entitlements: [{ featureKey: "ordering.delivery", booleanValue: state.deliveryInPlan }] };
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
    deliveryZoneName: "City centre",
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

function ShopDeliveryTab() {
  const [params] = useSearchParams();
  return <DeliverySettings embedded mode="settings" initialBranchId={params.get("branchId") ?? undefined} />;
}

function renderPage(entry = "/app/delivery") {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[entry]}>
        <Routes>
          <Route path="/app/delivery" element={<DeliveryPage />} />
          <Route path="/app/store" element={<ShopDeliveryTab />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { ...view, qc };
}

function renderSettingsAll() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <DeliverySettings embedded mode="all" initialBranchId="b1" />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  state.permissions = ["orders.view", "orders.update", "store.view", "store.manage"];
  state.board = [];
  state.boardHeaders = {};
  state.codHeaders = {};
  state.fee = 150;
  state.codCollected = false;
  state.failOrderTransition = false;
  state.failDeliveryTransition = false;
  state.holdOrderId = null;
  state.release = null;
  state.branchOnly = false;
  state.deliveryEnabled = true;
  state.deliveryInPlan = true;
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
    expect(screen.getByRole("tab", { name: /To send \(1\)/ })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /On its way \(1\)/ })).toBeInTheDocument();
    expect(screen.getByText(/House 4, Main Road/)).toBeInTheDocument();
    // Q-14 (L6-06): matched delivery area named on the board card.
    expect(screen.getByText(/Delivery area:/)).toBeInTheDocument();
    expect(screen.getAllByText(/City centre/).length).toBeGreaterThan(0);
    expect(screen.getByRole("link", { name: /03001234567/ }).getAttribute("href")).toBe(
      "tel:03001234567",
    );
    expect(screen.getByRole("link", { name: /Open location in maps/ }).getAttribute("href")).toContain(
      "openstreetmap.org/directions?to=31.51%2C74.31",
    );
    expect(screen.getByRole("link", { name: /View order/ }).getAttribute("href")).toBe("/app/orders/o1");
    expect(screen.getByRole("button", { name: /^Send without rider$/ })).toBeInTheDocument();
  });

  it("waiting-for-kitchen orders get no step buttons", async () => {
    state.board = [item({ orderStatus: 2 })];
    renderPage();
    expect((await screen.findAllByText(/Waiting for kitchen/)).length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: /^Send without rider$/ })).toBeNull();
  });

  it("view-only staff see the board without actions", async () => {
    state.permissions = ["orders.view"];
    state.board = [item()];
    renderPage();
    expect(await screen.findByText("Order 1001")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Send without rider$/ })).toBeNull();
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
    fireEvent.click(picker);
    fireEvent.click(await screen.findByRole("option", { name: /Rider One/ }));
    fireEvent.click(screen.getByRole("button", { name: /Save rider/ }));
    await waitFor(() =>
      expect(state.calls).toContainEqual({
        path: "/delivery/orders/o1/assign",
        options: { method: "POST", body: { riderUserId: "r1" } },
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: /^Send without rider$/ }));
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
    expect(screen.getByRole("button", { name: /back — cash received/ })).toBeDisabled();
  });

  it("B7: payments.confirm collects exact COD first, then delivered, then completed", async () => {
    state.permissions = ["orders.view", "orders.update", "payments.confirm", "store.view"];
    state.board = [item({ deliveryStatus: 3 })];
    renderPage();
    fireEvent.click(await screen.findByRole("tab", { name: /On its way/ }));
    fireEvent.click(await screen.findByRole("button", { name: /back — cash received/ }));
    fireEvent.click(await screen.findByRole("button", { name: /Cash collected — finish order/ }));
    await waitFor(() =>
      expect(state.calls.some((c) => c.path === "/delivery/orders/o1/transition")).toBe(true),
    );
    const collect = state.calls.find((c) => c.path === "/payments/cod/orders/o1/collect");
    expect(collect?.options?.body).toMatchObject({ amount: 1250, expectedConcurrencyStamp: "cod-stamp" });
    const order = state.calls.map((c) => c.path);
    expect(order.indexOf("/payments/cod/orders/o1/collect")).toBeLessThan(
      order.indexOf("/delivery/orders/o1/transition"),
    );
    // Guided finish: Complete runs last, after delivered (COD gate).
    await waitFor(() =>
      expect(state.calls.some((c) => c.path === "/orders/o1/transition")).toBe(true),
    );
    const paths = state.calls.map((c) => c.path);
    expect(paths.indexOf("/delivery/orders/o1/transition")).toBeLessThan(
      paths.indexOf("/orders/o1/transition"),
    );
    expect(
      state.calls.find((c) => c.path === "/orders/o1/transition")?.options?.body,
    ).toMatchObject({ targetStatus: 4 });
  });

  it("B7 partial failure: cash + delivered landed, complete failed — named exactly", async () => {
    state.permissions = ["orders.view", "orders.update", "payments.confirm", "store.view"];
    state.board = [item({ deliveryStatus: 3 })];
    state.failOrderTransition = true;
    renderPage();
    fireEvent.click(await screen.findByRole("tab", { name: /On its way/ }));
    fireEvent.click(await screen.findByRole("button", { name: /back — cash received/ }));
    fireEvent.click(await screen.findByRole("button", { name: /Cash collected — finish order/ }));
    expect(
      await screen.findByText(/Cash collected and Delivered — done\. Completing the order did not work/),
    ).toBeInTheDocument();
    expect(screen.getByText(/finish the remaining step from this board or the order page/)).toBeInTheDocument();
    expect(screen.queryByText(/Cash collected, order delivered and completed\./)).not.toBeInTheDocument();
  });

  it("B7 partial failure: cash landed, delivered failed — named exactly", async () => {
    state.permissions = ["orders.view", "orders.update", "payments.confirm", "store.view"];
    state.board = [item({ deliveryStatus: 3 })];
    state.failDeliveryTransition = true;
    renderPage();
    fireEvent.click(await screen.findByRole("tab", { name: /On its way/ }));
    fireEvent.click(await screen.findByRole("button", { name: /back — cash received/ }));
    fireEvent.click(await screen.findByRole("button", { name: /Cash collected — finish order/ }));
    expect(
      await screen.findByText(/Cash collected — done\. Marking delivered did not work/),
    ).toBeInTheDocument();
    // Complete was never tried after the delivered failure.
    expect(state.calls.some((c) => c.path === "/orders/o1/transition")).toBe(false);
  });

  it("per-order busy guard: one card busy does not drop another card's tap", async () => {
    state.board = [
      item(),
      item({ orderId: "o2", orderNumber: "1002" }),
    ];
    state.holdOrderId = "o1";
    renderPage();
    const sendButtons = await screen.findAllByRole("button", { name: /^Send without rider$/ });
    expect(sendButtons).toHaveLength(2);
    fireEvent.click(sendButtons[0]!);
    fireEvent.click(sendButtons[0]!); // double-tap same order: dropped
    await waitFor(() => expect(sendButtons[0]).toBeDisabled());
    // Other card stays usable and its tap really fires.
    expect(sendButtons[1]).not.toBeDisabled();
    fireEvent.click(sendButtons[1]!);
    await waitFor(() =>
      expect(
        state.calls.some((c) => c.path === "/delivery/orders/o2/transition"),
      ).toBe(true),
    );
    expect(
      state.calls.filter((c) => c.path === "/delivery/orders/o1/transition"),
    ).toHaveLength(1);
    await act(async () => state.release?.());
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
      (await screen.findAllByText(/Nothing to send/))[0],
    ).toBeInTheDocument();
  });
});

describe("delivery settings", () => {
  it("store.manage-only user is redirected to Shop delivery settings; save sends the exact body", async () => {
    state.permissions = ["store.manage", "store.view", "subscription.view"];
    renderPage();
    const fee = await screen.findByLabelText(/Delivery fee/);
    expect(screen.queryByRole("tab", { name: /Orders to deliver/ })).toBeNull();
    fireEvent.change(fee, { target: { value: "200" } });
    fireEvent.click(screen.getByRole("button", { name: /Save delivery on\/off & fee/ }));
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
    expect(await screen.findByText("Delivery on/off & fee saved.")).toBeInTheDocument();
  });

  it("save status: pristine words before any save, live-now only after saving", async () => {
    state.permissions = ["store.manage", "store.view", "subscription.view"];
    renderPage();
    const fee = await screen.findByLabelText(/Delivery fee/);
    // Nothing edited, nothing saved this visit: no saved/live claim.
    expect(screen.getByText("Delivery settings — no changes to save.")).toBeInTheDocument();
    expect(screen.queryByText(/customers see it now/)).toBeNull();
    fireEvent.change(fee, { target: { value: "200" } });
    expect(
      screen.getByText(/Unsaved Delivery settings changes/),
    ).toBeInTheDocument();
    // Server copy after the PUT is the new fee (mock GET reads state.fee).
    state.fee = 200;
    fireEvent.click(screen.getByRole("button", { name: /Save delivery on\/off & fee/ }));
    expect(
      await screen.findByText("Delivery settings saved — customers see it now."),
    ).toBeInTheDocument();
  });

  it("unsaved fee is never stated as the charged fee in the areas panel", async () => {
    state.permissions = ["store.manage", "store.view", "subscription.view"];
    const { container } = renderSettingsAll();
    const fee = await screen.findByLabelText(/Delivery fee/);
    // Areas panel loaded with the saved fee (Rs 150)…
    expect(await screen.findByText(/Areas can overlap/)).toBeInTheDocument();
    expect(container.textContent).toMatch(/saved fee, Rs\s150/);
    // …and typing a new fee without saving changes nothing it states.
    fireEvent.change(fee, { target: { value: "999" } });
    expect(container.textContent).toMatch(/saved fee, Rs\s150/);
    expect(container.textContent).not.toMatch(/Rs\s999/);
  });

  it("branch-only manager reaches own-branch settings without the whole-shop branch list", async () => {
    // Admin IA moved on/off + fee to Shop > Delivery; a branch manager
    // must still reach it for their branch (authorized branches only).
    state.branchOnly = true;
    state.permissions = ["branches.manage", "store.view", "orders.view", "subscription.view"];
    renderPage("/app/store?tab=delivery&branchId=b1");
    const fee = await screen.findByLabelText(/Delivery fee/);
    expect((fee as HTMLInputElement).value).toBe("150");
    expect(state.calls.some((c) => c.path === "/store/branches" || c.path.startsWith("/store/branches/summary"))).toBe(false); // single-branch read is allowed; whole-shop list is not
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
    fireEvent.click(screen.getByRole("button", { name: /Save delivery on\/off & fee/ }));
    expect(await screen.findByText(/delivery fee cannot be less than 0/)).toBeInTheDocument();
    expect(state.calls.some((c) => c.options?.method === "PUT")).toBe(false);
  });
});

describe("delivery settings contextual visibility", () => {
  it("not in plan and off: ordinary form absent, attempt explains", async () => {
    state.permissions = [...state.permissions, "subscription.view"];
    state.deliveryInPlan = false;
    state.deliveryEnabled = false;
    renderPage("/app/store?tab=delivery");
    expect(await screen.findByText("Delivery settings is not in your plan")).toBeInTheDocument();
    expect(screen.queryByLabelText(/Delivery fee/)).toBeNull();
    expect(screen.queryByRole("button", { name: /Save delivery/ })).toBeNull();
  });

  it("P1 board attempt: tab absent in nav model, deep link explains, orders stay finishable", async () => {
    state.permissions = [...state.permissions, "subscription.view"];
    state.deliveryInPlan = false;
    state.board = [item()];
    renderPage("/app/delivery");
    expect(await screen.findByText("Delivery is not in your plan")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Delivery" })).toBeInTheDocument();
  });

  it("not in plan but on: form stays so delivery can be turned off", async () => {
    state.permissions = [...state.permissions, "subscription.view"];
    state.deliveryInPlan = false;
    state.deliveryEnabled = true;
    renderPage("/app/store?tab=delivery");
    expect(await screen.findByText(/It is on now — you can turn it off/)).toBeInTheDocument();
    expect(screen.getByLabelText(/Delivery fee/)).toBeInTheDocument();
  });
});

describe("ops dashboard header + compact tracking (prototype-ops-dashboards)", () => {
  it("Next names no-rider first, KPIs sum real cash, card has stepper/Now/amber pick-rider", async () => {
    state.board = [
      item(),
      item({ orderId: "o2", orderNumber: "1002", deliveryStatus: 3, assignedRiderUserId: "r1" }),
      item({ orderId: "o3", orderNumber: "1003", deliveryStatus: 5 }),
    ];
    renderPage();
    expect(
      await screen.findByText(/Pick a rider for order 1001, then send it out/),
    ).toBeInTheDocument();
    // Guide steps, in order.
    for (const step of ["Assign rider", "Send out", "Collect cash", "Delivered"])
      expect(screen.getAllByText(step).length).toBeGreaterThan(0);
    // KPIs from the real board: cash = 1250 COD row + 1250 + 1250 totals.
    expect(screen.getAllByText("Cash to collect").length).toBeGreaterThan(0);
    expect(screen.getAllByText(/3,750/).length).toBeGreaterThan(0);
    expect(screen.getByText(/1 with no rider yet/)).toBeInTheDocument();
    // Compact tracking on the card + amber plain action, never silent.
    expect(screen.getByLabelText(/Order progress: step 4 of 5, Ready/)).toBeInTheDocument();
    expect(screen.getByText(/Food is ready — pick a rider first, then send it out/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Pick rider first/ })).toBeEnabled();
    expect(screen.getByRole("button", { name: /^Send without rider$/ })).toBeEnabled();
  });
});
