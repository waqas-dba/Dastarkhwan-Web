import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import StoreGuidePage from "./StoreGuidePage";

/** Help & Guides (Phase B): /app/guide lists the bilingual catalogue,
 * permission-true like the nav. Owner sees owner lessons; a kitchen job
 * sees kitchen lessons only; no job still gets the sign-in lesson. */
const state = vi.hoisted(() => ({ tenant: [] as string[], effective: [] as string[] }));

vi.mock("@/lib/auth/useSession", () => ({
  usePermissions: () => ({
    can: (p: string) => state.effective.includes(p),
    canTenant: (p: string) => state.tenant.includes(p),
  }),
  useTenantSession: () => ({ user: { id: "u1" }, isSignedIn: true, accessToken: "x" }),
}));
vi.mock("@/lib/auth/session", () => ({ getSessionTenantId: () => "t1" }));
vi.mock("@/lib/api/client", () => ({
  apiRequest: vi.fn(async () => ({
    language: "en",
    welcomeState: "dismissed",
    welcomeRemindAfterUtc: null,
    progress: [],
  })),
}));

function renderGuide() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <StoreGuidePage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
  state.tenant = [
    "store.view", "store.manage", "catalog.view", "catalog.manage", "orders.view",
    "orders.create", "orders.update", "payments.confirm", "subscription.view",
    "tenants.members.manage", "tables.manage", "billing.view", "kitchen.view", "kitchen.update",
  ];
  state.effective = [...state.tenant];
});

describe("StoreGuidePage (Help & Guides)", () => {
  it("owner sees grouped owner lessons with language toggle", async () => {
    renderGuide();
    expect(await screen.findByText("Help & Guides")).toBeInTheDocument();
    expect(screen.getByText("For the owner")).toBeInTheDocument();
    expect(screen.getByText("Add a food group (category)")).toBeInTheDocument();
    expect(screen.getByText("Make a deal")).toBeInTheDocument();
    expect(screen.getByText("Share your online shop")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "اردو" })).toBeInTheDocument();
    // Platform lessons never leak into the tenant guide.
    expect(screen.queryByText("Platform home and tenants")).toBeNull();
  });

  it("kitchen-only staff see kitchen lessons, not owner setup", async () => {
    state.tenant = [];
    state.effective = ["kitchen.view", "kitchen.update"];
    renderGuide();
    expect(await screen.findByText(/Kitchen: cook in order/)).toBeInTheDocument();
    expect(screen.queryByText("Make a deal")).toBeNull();
    expect(screen.queryByText("Add employees")).toBeNull();
    expect(screen.queryByText("Plan & bills")).toBeNull();
  });

  it("a person with no job yet still gets the sign-in lesson", async () => {
    state.tenant = [];
    state.effective = [];
    renderGuide();
    expect(await screen.findByText("Sign in and your home")).toBeInTheDocument();
    expect(screen.getByText("Getting started: your first day")).toBeInTheDocument();
  });
});
