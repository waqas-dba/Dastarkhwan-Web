import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import SettingsPage from "./SettingsPage";

/** B8/UX-019 permission truth: the New order sound setting appears
 *  only for people who receive order alerts (orders.view — the same
 *  gate TenantShell uses to run useOrderAlerts). */

const state = vi.hoisted(() => ({ permissions: [] as string[] }));

vi.mock("@/lib/auth/useSession", () => ({
  useTenantSession: () => ({
    user: { id: "u1", email: "owner@example.com", mobile: "03001234567", displayName: "Owner" },
  }),
  useMyTenants: () => ({ data: [], isError: false }),
  usePermissions: () => ({
    can: (p: string) => state.permissions.includes(p),
    canTenant: (p: string) => state.permissions.includes(p),
    canInBranch: (p: string) => state.permissions.includes(p),
    canAny: (ps: string[]) => ps.some((p) => state.permissions.includes(p)),
    canAll: (ps: string[]) => ps.every((p) => state.permissions.includes(p)),
    access: null,
    isLoading: false,
  }),
}));

vi.mock("@/features/auth/api", () => ({
  cancelAccountDeletion: vi.fn(),
  changePassword: vi.fn(),
  fetchAccountDeletionRequest: vi.fn(async () => null),
  fetchMe: vi.fn(async () => ({
    id: "u1",
    email: "owner@example.com",
    mobile: "03001234567",
    displayName: "Owner",
  })),
  logout: vi.fn(async () => true),
  requestAccountDeletion: vi.fn(),
  switchTenant: vi.fn(),
  updateProfile: vi.fn(),
}));

function renderSettings() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <SettingsPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  localStorage.clear();
});

describe("SettingsPage order sound gate", () => {
  it("shows New order sound to a person who receives order alerts", async () => {
    state.permissions = ["orders.view"];
    renderSettings();
    expect(await screen.findByRole("heading", { name: /New order sound/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Test sound/ })).toBeInTheDocument();
  });

  it("hides New order sound from a person without orders.view", async () => {
    state.permissions = ["kitchen.view", "catalog.view"];
    renderSettings();
    expect(await screen.findByRole("heading", { name: /Your account/ })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: /New order sound/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Test sound/ })).not.toBeInTheDocument();
  });
});
