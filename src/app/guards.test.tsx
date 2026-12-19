import { describe, expect, it, vi, beforeEach } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { RequireTenant } from "./shells";
import { TenantShell } from "./shell/TenantShell";
import { setTenantSession } from "@/lib/auth/session";

const mockState = vi.hoisted(() => ({ tenantsMeFails: false, switchFailures: 0, switchCalls: 0, accessMeCalls: 0, probeOutcomes: [] as string[] }));

// The API client is mocked: the guard/nav tests never touch the network.
vi.mock("@/lib/api/client", async () => {
  const { ApiProblem } = await import("@/lib/api/problem");
  return {
  probeTenantSession: vi.fn(async () => mockState.probeOutcomes.shift() ?? "rejected"),
  apiRequest: vi.fn(async (path: string) => {
    if (path === "/tenants/me") {
      if (mockState.tenantsMeFails)
        throw new ApiProblem(503, "server.busy", "Your businesses could not be loaded.");
      return [{ tenantId: "t1", tenantName: "Test Foods", isOwner: false, isDefault: true, status: "Active" }];
    }
    if (path === "/access/me") {
      mockState.accessMeCalls += 1;
      return { isMember: true, isOwner: false, permissions: ["orders.view"], roles: ["Cashier"] };
    }
    if (path === "/access/my-branches") return [];
    if (path === "/identity/auth/switch-tenant") {
      mockState.switchCalls += 1;
      if (mockState.switchFailures > 0) {
        mockState.switchFailures -= 1;
        throw new ApiProblem(503, "server.busy", "Busy.");
      }
      return {
        accessToken: `x.${btoa(JSON.stringify({ tenant_id: "t1" }))}.y`,
        user: { id: "u1", email: "a@b.c" },
      };
    }
    if (path === "/orders/notifications/unread-count") return 0;
    throw new Error(`unexpected ${path}`);
  }),
  };
});

function renderAt(path: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/login" element={<div>Login screen</div>} />
          <Route path="/change-password" element={<div>Change password screen</div>} />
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
}

describe("tenant auth guard", () => {
  beforeEach(() => {
    mockState.tenantsMeFails = false;
    mockState.switchFailures = 0;
    mockState.switchCalls = 0;
    mockState.accessMeCalls = 0;
    mockState.probeOutcomes = [];
    setTenantSession(null);
    sessionStorage.clear();
  });

  it("sends a signed-out visitor to the login screen", async () => {
    renderAt("/app");
    // Guard-miss cookie probe first, then the redirect.
    expect(await screen.findByText("Login screen")).toBeInTheDocument();
  });

  it("H2: transient probe shows plain server-down + retry, never bounces to login", async () => {
    mockState.probeOutcomes = ["transient", "rejected"];
    renderAt("/app/orders");
    expect(await screen.findByText(/cannot reach the server/i)).toBeInTheDocument();
    expect(screen.queryByText("Login screen")).not.toBeInTheDocument();
    // Retry re-probes; only the definitive rejection redirects,
    // preserving the destination.
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Login screen")).toBeInTheDocument();
  });

  it("mustChangePassword routes to change-password only", () => {
    setTenantSession({
      accessToken: "tok",
      user: { id: "u1", email: "a@b.c", mustChangePassword: true },
    });
    renderAt("/app");
    expect(screen.getByText("Change password screen")).toBeInTheDocument();
    expect(screen.queryByText("Dashboard body")).not.toBeInTheDocument();
  });

  it("lets a signed-in user through", async () => {
    setTenantSession({ accessToken: "tok", user: { id: "u1", email: "a@b.c" } });
    renderAt("/app");
    // Home waits for /access/me (skeleton, never a silently empty
    // workspace — owner 2026-12-18), then renders.
    expect(await screen.findByText("Dashboard body")).toBeInTheDocument();
  });

  it("O-02: myTenants error on a gated route shows error + retry, not a skeleton hang", async () => {
    mockState.tenantsMeFails = true;
    setTenantSession({ accessToken: "tok", user: { id: "u1", email: "a@b.c" } });
    renderAt("/app/orders");
    // /access/me cannot run until /tenants/me answers: the guard must
    // surface the tenants error with a retry instead of loading forever.
    // MVP-21: a 5xx detail is never shown verbatim — plain words plus
    // the error code as the support reference.
    expect(
      await screen.findByText(/Something went wrong on our side\..*server\.busy/),
    ).toBeInTheDocument();
    expect(screen.queryByText("Your businesses could not be loaded.")).not.toBeInTheDocument();
    expect(screen.queryByText("Orders body")).not.toBeInTheDocument();
    mockState.tenantsMeFails = false;
    mockState.switchFailures = 0;
    mockState.switchCalls = 0;
    mockState.accessMeCalls = 0;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Orders body")).toBeInTheDocument();
  });
});

describe("permission-aware navigation", () => {
  beforeEach(() => {
    mockState.tenantsMeFails = false;
    mockState.switchFailures = 0;
    mockState.switchCalls = 0;
    mockState.accessMeCalls = 0;
    mockState.probeOutcomes = [];
    setTenantSession(null);
    sessionStorage.clear();
    setTenantSession({ accessToken: "tok", user: { id: "u1", email: "a@b.c" } });
  });

  it("shows Orders (orders.view) but hides Team, Kitchen and Plan & bills", async () => {
    renderAt("/app");
    expect((await screen.findAllByText("Orders")).length).toBeGreaterThan(0);
    expect(screen.queryByText("Team")).not.toBeInTheDocument();
    expect(screen.queryByText("Kitchen")).not.toBeInTheDocument();
    expect(screen.queryByText("Plan & bills")).not.toBeInTheDocument();
    // Settings has no permission gate and always shows.
    expect(screen.getAllByText("Settings").length).toBeGreaterThan(0);
  });
});

describe("session bootstrap switch failure (regression hardening)", () => {
  it("retries with backoff, never fires unscoped /access/me, then shows Try again and recovers", async () => {
    vi.useFakeTimers();
    try {
      mockState.switchFailures = 99;
      mockState.switchCalls = 0;
      mockState.accessMeCalls = 0;
      setTenantSession({ accessToken: "tok", user: { id: "u1", email: "a@b.c" } });
      renderAt("/app");
      // Flush microtasks/timers until the first switch attempt lands
      // (react-query fetch settling is not a fixed number of ticks).
      for (let i = 0; i < 50 && mockState.switchCalls === 0; i++)
        await act(async () => { await vi.advanceTimersByTimeAsync(0); });
      // First attempt failed; workspace is not silently empty and the
      // permission read never fired on the unscoped token.
      expect(mockState.switchCalls).toBe(1);
      expect(mockState.accessMeCalls).toBe(0);
      expect(screen.queryByText("Dashboard body")).not.toBeInTheDocument();
      // Backoff retries: 400ms, 1200ms, 3000ms.
      await act(async () => { await vi.advanceTimersByTimeAsync(400); });
      expect(mockState.switchCalls).toBe(2);
      await act(async () => { await vi.advanceTimersByTimeAsync(1_200); });
      expect(mockState.switchCalls).toBe(3);
      await act(async () => { await vi.advanceTimersByTimeAsync(3_000); });
      expect(mockState.switchCalls).toBe(4);
      expect(mockState.accessMeCalls).toBe(0);
      // Exhausted: visible plain error with a manual retry.
      expect(screen.getByText(/We could not open your business/)).toBeInTheDocument();
      mockState.switchFailures = 0;
      fireEvent.click(screen.getByRole("button", { name: "Try again" }));
      for (let i = 0; i < 50 && !screen.queryByText("Dashboard body"); i++)
        await act(async () => { await vi.advanceTimersByTimeAsync(0); });
      expect(screen.getByText("Dashboard body")).toBeInTheDocument();
      expect(mockState.accessMeCalls).toBeGreaterThan(0);
    } finally {
      vi.useRealTimers();
    }
  });
});
