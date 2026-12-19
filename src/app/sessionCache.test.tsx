import { describe, expect, it, vi, beforeEach } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { QueryClient, QueryClientProvider, useQueryClient } from "@tanstack/react-query";
import { RequireTenant } from "./shells";
import { TenantShell } from "./shell/TenantShell";
import { AppProviders, clearAllCachedData } from "./providers";
import { setPlatformToken, setTenantSession } from "@/lib/auth/session";

// The API client is mocked: guard/cache tests never touch the network.
vi.mock("@/lib/api/client", () => ({
  apiRequest: vi.fn(async (path: string) => {
    if (path === "/tenants/me") {
      return [{ tenantId: "t1", name: "Test Foods", isOwner: false, isDefault: true }];
    }
    if (path === "/identity/auth/switch-tenant")
      return {
        accessToken: `x.${btoa(JSON.stringify({ tenant_id: "t1" }))}.y`,
        user: { id: "u1", email: "a@b.c" },
      };
    if (path === "/access/me") {
      return { isMember: true, isOwner: false, permissions: ["orders.view"], roles: ["Cashier"] };
    }
    if (path === "/orders/notifications/unread-count") return 0;
    if (path === "/identity/auth/logout") return {};
    throw new Error(`unexpected ${path}`);
  }),
  refreshTenantSession: vi.fn(async () => false),
  refreshSession: vi.fn(async () => "rejected"),
  probeTenantSession: vi.fn(async () => "rejected"),
  probePlatformSession: vi.fn(async () => "rejected"),
  isServerDown: vi.fn(() => false),
  serverDownRetryAt: vi.fn(() => 0),
  subscribeServerDown: vi.fn(() => () => undefined),
  resetServerDownCircuit: vi.fn(),
  logoutSession: vi.fn(async () => {
    const { endTenantSession } = await import("@/lib/auth/session");
    endTenantSession();
    return true;
  }),
}));

function LoginProbe() {
  const location = useLocation();
  return <div>Login screen {location.search}</div>;
}

function renderApp(path: string, qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })) {
  const view = render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/login" element={<LoginProbe />} />
          <Route
            path="/app"
            element={
              <RequireTenant>
                <TenantShell />
              </RequireTenant>
            }
          >
            <Route index element={<div>Dashboard body</div>} />
            <Route path="orders" element={<div>Orders body</div>} />
          </Route>
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { ...view, qc };
}

beforeEach(() => {
  setTenantSession(null);
  setPlatformToken(null);
  localStorage.clear();
  sessionStorage.clear();
});

describe("session guard returnTo + expiry (G-02)", () => {
  it("deep link while signed out keeps the destination, no expired note", async () => {
    renderApp("/app/orders");
    expect(await screen.findByText(/Login screen/)).toBeInTheDocument();
    expect(screen.getByText(/returnTo=%2Fapp%2Forders/)).toBeInTheDocument();
    expect(screen.queryByText(/expired=1/)).not.toBeInTheDocument();
  });

  it("session cleared after mount redirects with returnTo and expired note", async () => {
    setTenantSession({ accessToken: "tok", user: { id: "u1", email: "a@b.c" } });
    renderApp("/app/orders");
    expect(await screen.findByText("Orders body")).toBeInTheDocument();
    act(() => setTenantSession(null));
    expect(await screen.findByText(/Login screen/)).toBeInTheDocument();
    expect(screen.getByText(/returnTo=%2Fapp%2Forders/)).toBeInTheDocument();
    expect(screen.getByText(/expired=1/)).toBeInTheDocument();
  });
});

describe("cache clear on sign-out / identity change (G-01)", () => {
  it("shell sign-out empties the query cache", async () => {
    setTenantSession({ accessToken: "tok", user: { id: "u1", email: "a@b.c" } });
    const { qc } = renderApp("/app");
    expect(await screen.findByText("Dashboard body")).toBeInTheDocument();
    qc.setQueryData(["orders", "list"], [{ id: "secret-order" }]);
    expect(qc.getQueryCache().getAll().length).toBeGreaterThan(0);
    fireEvent.click(screen.getAllByRole("button", { name: /sign out/i })[0]!);
    expect(await screen.findByText(/Login screen/)).toBeInTheDocument();
    expect(qc.getQueryCache().getAll()).toHaveLength(0);
  });

  it("clearAllCachedData empties a seeded cache", () => {
    const qc = new QueryClient();
    qc.setQueryData(["store"], { name: "Old tenant shop" });
    clearAllCachedData(qc);
    expect(qc.getQueryCache().getAll()).toHaveLength(0);
  });

  it("providers clear the cache when the session ends or the user changes", async () => {
    setTenantSession({ accessToken: "tok", user: { id: "u1", email: "a@b.c" } });
    let client: QueryClient | null = null;
    function Probe() {
      client = useQueryClient();
      return <div>probe</div>;
    }
    render(
      <AppProviders>
        <Probe />
      </AppProviders>,
    );
    expect(await screen.findByText("probe")).toBeInTheDocument();
    client!.setQueryData(["orders"], ["u1 data"]);
    act(() => setTenantSession(null));
    expect(client!.getQueryCache().getAll()).toHaveLength(0);

    client!.setQueryData(["orders"], ["stale"]);
    act(() => setTenantSession({ accessToken: "tok2", user: { id: "u2", email: "x@y.z" } }));
    // Signed-in identity change resets (REV-E-01): the previous user's
    // data is gone, but the query entry survives so mounted observers
    // refetch under the new identity instead of stranding dataless.
    expect(client!.getQueryData(["orders"])).toBeUndefined();
  });
});
