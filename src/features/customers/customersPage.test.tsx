import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CustomersPage } from "./CustomersPage";
import { PERM } from "@/lib/permissions";

const state = vi.hoisted(() => ({
  gateState: "entitled" as string,
  perms: null as string[] | null,
  book: vi.fn(),
  bookSummary: vi.fn(),
}));

vi.mock("./api", () => ({
  customersApi: {
    book: (...args: unknown[]) => state.book(...args),
    bookSummary: (...args: unknown[]) => state.bookSummary(...args),
    list: vi.fn(async () => ({ items: [], totalCount: 0, page: 1, pageSize: 30 })),
    get: vi.fn(async () => ({
      id: "c1", displayName: "Ahmad Raza", normalizedPhone: "+923001234567",
      notes: "Less spicy", preferences: null, orderCount: 5,
      firstOrderAtUtc: "2026-12-01T10:00:00Z", lastOrderAtUtc: "2026-12-30T10:00:00Z",
      concurrencyStamp: "s1", addresses: [],
    })),
    spend: vi.fn(async () => ({ totalSpent: 4200, lastBranchName: "Main" })),
    orders: vi.fn(async () => ({ items: [], totalCount: 0, page: 1, pageSize: 10 })),
  },
}));
vi.mock("@/features/store-admin/api", () => ({
  storeApi: {
    listBranches: vi.fn(async () => ({
      items: [
        { id: "b1", name: "Main" },
        { id: "b2", name: "City" },
      ],
    })),
  },
}));
vi.mock("@/features/subscription/gate", () => ({
  usePlanGate: () => ({
    state: state.gateState,
    entitled: state.gateState === "entitled",
    subscription: state.gateState === "entitled" ? { planName: "Basic" } : null,
    refetch: vi.fn(),
  }),
}));
vi.mock("@/lib/auth/useSession", () => ({
  usePermissions: () => {
    const can = (p: string) => state.perms === null || state.perms.includes(p);
    return { can, canTenant: can };
  },
  useCurrentTenant: () => ({ tenantId: "t1", isOwner: true }),
  useHasTenantScope: () => true,
}));
vi.mock("@/lib/branch/BranchContext", () => ({
  useBranch: () => ({
    hasTenantWideAccess: true,
    isBranchOnly: false,
    branches: [
      { branchId: "b1", name: "Main" },
      { branchId: "b2", name: "City" },
    ],
    selectedBranchId: null,
    selectedBranch: null,
  }),
}));

function wrap(path = "/app/customers") {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[path]}>
        <CustomersPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  state.gateState = "entitled";
  state.perms = null;
  state.bookSummary.mockReset().mockResolvedValue({
    total: 1248, repeat: 800, new: 40, hasNotes: 120, away: 210,
  });
  state.book.mockReset().mockResolvedValue({
    items: [{
      id: "c1", displayName: "Ahmad Raza", normalizedPhone: "+923001234567",
      orderCount: 5, lastOrderAtUtc: new Date().toISOString(), hasNotes: true,
      lastBranchName: "Main", totalSpent: 4200,
    }],
    totalCount: 1248, page: 1, pageSize: 10,
  });
});

describe("Customers prototype anatomy", () => {
  it("hero counts, filter chips with counts, rows and full pager", async () => {
    wrap();
    expect(await screen.findByText("Your customers")).toBeTruthy();
    expect((await screen.findAllByText("1,248")).length).toBeGreaterThan(0);
    expect(screen.getByText("Repeat customers")).toBeTruthy();
    expect(screen.getByText("Not ordered lately")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Repeat/ })).toBeTruthy();
    expect(await screen.findByText("Ahmad Raza")).toBeTruthy();
    expect(screen.getByText(/Showing 1–10 of 1,248 customers/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Next page" })).toBeTruthy();
  });

  it("filter chip refetches server-side with that filter", async () => {
    wrap();
    expect(await screen.findByText("Ahmad Raza")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Not ordered 90\+ days/ }));
    await waitFor(() =>
      expect(state.book).toHaveBeenCalledWith(
        expect.objectContaining({ filter: "away", page: 1 }),
      ),
    );
  });

  it("tapping a customer opens the detail below with Call/WhatsApp/New order", async () => {
    wrap();
    const row = await screen.findByText("Ahmad Raza");
    fireEvent.click(row);
    expect(await screen.findByRole("link", { name: /Call/ })).toBeTruthy();
    expect(screen.getByRole("link", { name: /WhatsApp/ })).toBeTruthy();
    expect(screen.getByRole("link", { name: /New order for them/ })).toBeTruthy();
    expect(screen.getByText(/spent Rs 4,200 in total/)).toBeTruthy();
    expect(screen.getByText(/Fix this customer \(owner only\)/)).toBeTruthy();
  });

  it("waiter: role lock, book not fetched", async () => {
    state.perms = [PERM.ordersView];
    wrap();
    expect(
      await screen.findByText(/Reports & customers are for the owner, managers and cashiers/),
    ).toBeTruthy();
    expect(state.book).not.toHaveBeenCalled();
  });

  it("no active plan: paused lock", async () => {
    state.gateState = "ended";
    wrap();
    expect(await screen.findByText("Pay the bill to see reports again")).toBeTruthy();
    expect(state.book).not.toHaveBeenCalled();
  });
});
