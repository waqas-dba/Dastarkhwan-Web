import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { RequireTenant } from "./shells";
import { TenantShell } from "./shell/TenantShell";
import { setTenantSession } from "@/lib/auth/session";

const mockState = vi.hoisted(() => ({ tenantsMeFails: false }));

// The API client is mocked: the guard/nav tests never touch the network.
vi.mock("@/lib/api/client", async () => {
  const { ApiProblem } = await import("@/lib/api/problem");
  return {
  probeTenantSession: vi.fn(async () => "rejected"),
  apiRequest: vi.fn(async (path: string) => {
    if (path === "/tenants/me") {
      if (mockState.tenantsMeFails)
        throw new ApiProblem(503, "server.busy", "Your businesses could not be loaded.");
      return [{ tenantId: "t1", tenantName: "Test Foods", isOwner: false, isDefault: true, status: "Active" }];
    }
    if (path === "/access/me") {
      return { isMember: true, isOwner: false, permissions: ["orders.view"], roles: ["Cashier"] };
    }
    if (path === "/access/my-branches") return [];
    if (path === "/identity/auth/switch-tenant") {
      return { accessToken: "scoped-token", user: { id: "u1", email: "a@b.c" } };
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
    setTenantSession(null);
    sessionStorage.clear();
  });

  it("sends a signed-out visitor to the login screen", async () => {
    renderAt("/app");
    // Guard-miss cookie probe first, then the redirect.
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

  it("lets a signed-in user through", () => {
    setTenantSession({ accessToken: "tok", user: { id: "u1", email: "a@b.c" } });
    renderAt("/app");
    expect(screen.getByText("Dashboard body")).toBeInTheDocument();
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
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Orders body")).toBeInTheDocument();
  });
});

describe("permission-aware navigation", () => {
  beforeEach(() => {
    mockState.tenantsMeFails = false;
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
