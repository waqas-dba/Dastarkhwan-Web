import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BusinessSettings } from "./BusinessSettings";

const fx = vi.hoisted(() => ({
  calls: [] as { path: string; method?: string; body?: Record<string, unknown> }[],
  tenantName: "Khan Foods",
  shopName: "Khan Foods",
  canManage: true,
  isOwner: true,
}));

vi.mock("@/lib/auth/useSession", () => ({
  usePermissions: () => ({
    can: () => true,
    canTenant: () => fx.canManage,
    access: { isOwner: fx.isOwner, roles: fx.isOwner ? ["Owner"] : ["Branch Manager"], permissions: [], branches: [] },
    isLoading: false,
  }),
  useCurrentTenant: () => ({ tenantId: "t1" }),
  useHasTenantScope: () => true,
}));
vi.mock("@/features/subscription/gate", () => ({
  usePlanGate: () => ({
    state: "entitled",
    entitled: true,
    subscription: { planName: "Starter" },
    refetch: () => {},
  }),
}));
vi.mock("@/features/catalog/catalogUi", () => ({
  SeeAsCustomerLink: () => null,
  useBusyGuard: () => ({
    busy: false,
    guard: async (fn: () => Promise<void>) => { await fn(); },
  }),
}));

const activityItems = Array.from({ length: 45 }, (_, i) => ({
  id: `a${i}`,
  occurredAtUtc: new Date(Date.now() - i * 3600_000).toISOString(),
  actorName: "Ali Raza",
  actorRole: "Manager",
  branchId: "b1",
  branchName: "Thori branch",
  category: i % 3 === 0 ? "prices" : "menu",
  title: i % 3 === 0 ? `Price changed — Food ${i}` : `Food updated — Food ${i}`,
  detail: "Customers see it now",
  oldValue: "Rs 800",
  newValue: "Rs 850",
  isLive: true,
  risk: false,
  batchCount: 1,
  isMine: false,
}));

vi.mock("@/lib/api/client", () => ({
  apiRequest: vi.fn(async (path: string, opts?: { method?: string; body?: Record<string, unknown> }) => {
    fx.calls.push({ path, method: opts?.method, body: opts?.body });
    if (path === "/tenants/t1" && !opts?.method)
      return { id: "t1", name: fx.tenantName, status: "Active", statusReason: null };
    if (path === "/tenants/t1" && opts?.method === "PUT") {
      fx.tenantName = String(opts.body?.name ?? "");
      return { id: "t1", name: fx.tenantName, status: "Active" };
    }
    if (path === "/store")
      return { id: "s1", name: fx.shopName, slug: "shop", status: 1, isPublic: true };
    if (path === "/store/branches/summary")
      return [{ id: "b1", name: "Thori branch", code: "main", status: 1, isMain: true }];
    if (path.startsWith("/store/business/activity")) {
      const u = new URL(path, "http://x");
      const kind = u.searchParams.get("kind") ?? "all";
      const pageSize = Number(u.searchParams.get("pageSize") ?? 20);
      const offset = Number(u.searchParams.get("cursor") ?? 0);
      const all = [
        ...activityItems.map((i) => ({ ...i, source: "menu", category: i.category === "prices" ? "price" : "menu", isDeleted: false, operation: null })),
        { id: "sa1", source: "shop", category: "shop", title: "Branch hours updated", detail: null,
          actorName: "Ali Raza", actorRole: "Manager", branchId: "b1", branchName: "Thori branch",
          oldValue: null, newValue: null, isLive: true, risk: false, batchCount: 1, isMine: false,
          isDeleted: false, operation: "BranchHoursUpdated",
          occurredAtUtc: new Date(Date.now() - 1800_000).toISOString() },
      ].sort((a, b) => Date.parse(b.occurredAtUtc) - Date.parse(a.occurredAtUtc));
      const counts = {
        all: all.length,
        menu: all.filter((i) => i.category === "menu").length,
        shop: all.filter((i) => i.category === "shop").length,
        price: all.filter((i) => i.category === "price").length,
        deleted: 0,
      };
      const filtered = kind === "all" ? all : all.filter((i) => i.category === kind);
      const items = filtered.slice(offset, offset + pageSize);
      return {
        items,
        nextCursor: offset + pageSize < filtered.length ? String(offset + pageSize) : null,
        totalCount: filtered.length, counts, range: u.searchParams.get("range") ?? "30",
        sinceUtc: null, pageSize,
      };
    }
    throw new Error(`unexpected ${path}`);
  }),
  apiDownload: vi.fn(async () => new Blob()),
}));

function wrap() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <BusinessSettings />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  fx.calls = [];
  fx.tenantName = "Khan Foods";
  fx.shopName = "Khan Foods";
  fx.canManage = true;
  fx.isOwner = true;
});

describe("Business prototype", () => {
  it("same name by default: nothing to fill, no save needed", async () => {
    wrap();
    expect((await screen.findAllByText("Name for bills")).length).toBeGreaterThan(0);
    expect(await screen.findByText("Same name")).toBeTruthy();
    expect(screen.getByText(/All saved — bills use the shop name/)).toBeTruthy();
    expect(screen.queryByLabelText(/Legal name for bills/)).toBeNull();
    expect(screen.queryByRole("button", { name: /Save legal name|Use shop name/ })).toBeNull();
  });

  it("different legal name optional; empty saves back to shop name", async () => {
    fx.tenantName = "Khan Foods (Pvt) Ltd";
    wrap();
    const input = await screen.findByLabelText(/Legal name for bills/);
    expect((input as HTMLInputElement).value).toBe("Khan Foods (Pvt) Ltd");
    expect(screen.getAllByText("Different legal name").length).toBeGreaterThan(0);
    fireEvent.change(input, { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Save legal name" }));
    await waitFor(() =>
      expect(fx.calls.some((c) => c.path === "/tenants/t1" && c.body?.name === "Khan Foods")).toBe(true),
    );
    expect(await screen.findByText(/Saved — bills will use the shop name/)).toBeTruthy();
  });

  it("unified activity: last month note, filters with counts, exact pagination", async () => {
    wrap();
    expect((await screen.findAllByText("Who changed what")).length).toBeGreaterThan(0);
    expect(await screen.findByText(/Last 1 month only/)).toBeTruthy();
    // 45 menu + 1 shop = 46 in range, 20 per page.
    expect(await screen.findByText(/Showing 1–20 of 46 changes/)).toBeTruthy();
    expect(screen.getByRole("button", { name: /Prices 15/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Shop 1/ })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Page 3" }));
    expect(await screen.findByText(/Showing 41–46 of 46 changes/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Prices 15/ }));
    expect(await screen.findByText(/Showing 1–15 of 15 changes/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Rows per page"), { target: { value: "10" } });
    expect(await screen.findByText(/Showing 1–10 of 15 changes/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Next/ }));
    expect(await screen.findByText(/Showing 11–15 of 15 changes/)).toBeTruthy();
  });

  it("manager/cashier direct render is owner-only lock", async () => {
    fx.canManage = false;
    wrap();
    expect(await screen.findByText("Business account is owner-only")).toBeTruthy();
  });

  it("manager WITH store.manage but not owner sees the lock and fires no activity calls", async () => {
    fx.canManage = true;
    fx.isOwner = false;
    wrap();
    expect(await screen.findByText("Business account is owner-only")).toBeTruthy();
    expect(fx.calls.filter((c) => c.path.startsWith("/store/business/activity"))).toEqual([]);
  });
});
