import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { RequireTenant, TenantShell } from "./shells";
import { setTenantSession } from "@/lib/auth/session";

// The API client is mocked: the guard/nav tests never touch the network.
vi.mock("@/lib/api/client", () => ({
  apiRequest: vi.fn(async (path: string) => {
    if (path === "/tenants/me") {
      return [{ tenantId: "t1", name: "Test Foods", isOwner: false, isDefault: true, status: "Active" }];
    }
    if (path === "/access/me") {
      return { isMember: true, isOwner: false, permissions: ["orders.view"], roles: ["Cashier"] };
    }
    if (path === "/orders/notifications/unread-count") return 0;
    throw new Error(`unexpected ${path}`);
  }),
}));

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
          </Route>
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("tenant auth guard", () => {
  beforeEach(() => {
    setTenantSession(null);
    sessionStorage.clear();
  });

  it("sends a signed-out visitor to the login screen", () => {
    renderAt("/app");
    expect(screen.getByText("Login screen")).toBeInTheDocument();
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
});

describe("permission-aware navigation", () => {
  beforeEach(() => {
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
