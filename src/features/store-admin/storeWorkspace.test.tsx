import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, act, waitFor } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState } from "react";
import StoreWorkspacePage from "./StoreWorkspacePage";
import { storeTabRedirect, STORE_TABS } from "./storeTabs";
import { routeRequirement, requirementMet } from "@/app/nav";
import type { StoreTabPageProps } from "./storeTabs";

/**
 * B2 Store workspace: redirect matrix, permission-aware routes and the
 * dirty guard. Tab pages are stubs here; the workspace shell is real.
 */
// jsdom's AbortSignal is not undici's, so the data router's internal
// Request construction throws in tests; dropping the signal is safe here.
const OriginalRequest = globalThis.Request;
globalThis.Request = class extends OriginalRequest {
  constructor(input: RequestInfo | URL, init?: RequestInit) {
    super(input, { ...init, signal: undefined });
  }
} as typeof Request;

const fx = vi.hoisted(() => ({
  can: ((_p: string) => true) as (p: string) => boolean,
  canTenant: ((_p: string) => true) as (p: string) => boolean,
}));

vi.mock("@/lib/auth/useSession", () => ({
  usePermissions: () => ({
    can: fx.can,
    canTenant: fx.canTenant,
    canInBranch: fx.can,
    canAny: () => true,
    canAll: () => true,
  }),
  useCurrentTenant: () => ({ tenantId: "t1" }),
  // J-06 nav visibility: unknown plan verdict keeps every tab.
  useHasTenantScope: () => false,
  useTenantSession: () => ({ isSignedIn: true, user: { id: "u1" }, accessToken: "t" }),
}));

function stub(label: string) {
  return function Stub({ onDirtyChange }: StoreTabPageProps = {}) {
    const [value, setValue] = useState("");
    return (
      <div>
        <p>{label} tab content</p>
        <label>
          {label} note
          <input
            value={value}
            onChange={(e) => {
              setValue(e.target.value);
              onDirtyChange?.(e.target.value !== "");
            }}
          />
        </label>
      </div>
    );
  };
}
vi.mock("./StoreOverviewPage", () => ({
  default: stub("Lifecycle"),
  ShopSetupStrip: () => <p>Setup strip stub</p>,
  ShopLifecycle: stub("Lifecycle"),
}));
vi.mock("./BranchesPage", () => ({ default: stub("Branches") }));
vi.mock("./StorePage", () => ({ default: stub("Details") }));
vi.mock("./OnlineShopPage", () => ({ default: stub("Online") }));
vi.mock("./OrdersPaymentsPage", () => ({ default: stub("OrdersPayments") }));
vi.mock("./TablesQrPage", () => ({ default: stub("TablesQr") }));
vi.mock("@/features/storefront-theme/StorefrontThemePage", () => ({ default: stub("Look") }));
vi.mock("@/features/domains/DomainsPage", () => ({ default: stub("Domain") }));
vi.mock("./BusinessSettings", () => ({
  BusinessSettings: () => <p>Business identity stub</p>,
}));
vi.mock("./BoundaryEditor", () => ({
  BoundaryEditor: () => <p>Boundary editor stub</p>,
}));
vi.mock("./api", () => ({
  storeApi: {
    getStore: async () => ({ id: "s1", name: "Shop", slug: "shop", latitude: 33.7, longitude: 73 }),
  },
}));

function renderWorkspace(entry = "/app/store") {
  const router = createMemoryRouter(
    [
      { path: "/app/store", element: <StoreWorkspacePage /> },
      { path: "/app/other", element: <p>Other page</p> },
    ],
    { initialEntries: [entry] },
  );
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return router;
}

beforeEach(() => {
  fx.can = () => true;
  fx.canTenant = () => true;
});

describe("old store routes redirect to the correct tab", () => {
  it.each([
    ["/app/store/details", "", "/app/store?tab=details"],
    ["/app/store/online", "", "/app/store?tab=online"],
    ["/app/store/storefront", "", "/app/store?tab=look"],
    ["/app/store/domains", "", "/app/store?tab=domain"],
    ["/app/store/orders-payments", "?branchId=b1", "/app/store?tab=tax"],
    ["/app/store/tables-qr", "?branchId=b2", "/app/store?tab=tables-qr&branchId=b2"],
  ])("%s%s -> %s", (path, search, expected) => {
    expect(storeTabRedirect(path, search)).toBe(expected);
  });

  it("workspace and branch detail are not redirected; branches list goes to its Shop tab", () => {
    expect(storeTabRedirect("/app/store", "?tab=details")).toBeNull();
    expect(storeTabRedirect("/app/store/branches", "")).toBe("/app/store?tab=branches");
    expect(storeTabRedirect("/app/store/branches", "?branchId=b1")).toBe("/app/store?tab=branches&branchId=b1");
    expect(storeTabRedirect("/app/store/branches/b1/address", "")).toBeNull();
  });
});

describe("role matrix: tab visibility and direct-URL guard agree", () => {
  it("owner can open every Shop destination", async () => {
    const router = renderWorkspace();
    for (const tab of STORE_TABS) {
      await act(async () => { await router.navigate(`/app/store?tab=${tab.key}`); });
      // UX-SM-01 one name per destination: header is the tab's own
      // label — Branches included (owner 2026-12-31: its heading
      // was missing while Delivery settings showed one).
      // Lazy tab chunks under full-suite load outrun findBy's 1s
      // default (CI flake 2026-12-30); wait like the other suites.
      expect(
        await screen.findByRole("heading", { name: tab.label }, { timeout: 8000 }),
      ).toBeTruthy();
    }
    // Test budget must exceed the 8s findBy waits above (CI timeout
    // flake 2026-12-31: 5s default killed a passing walk).
  }, 20_000);

  it("tables manager (no whole-business store.manage) can open only Tables & QR codes and Branches", async () => {
    fx.can = (p) => ["tables.manage", "store.view"].includes(p);
    fx.canTenant = () => false;
    renderWorkspace("/app/store?tab=tables-qr");
    expect(await screen.findByRole("heading", { name: /Tables & QR/ })).toBeTruthy();
    expect(screen.queryByLabelText(/Details note/)).toBeNull();
    expect(screen.queryByLabelText(/Business note/)).toBeNull();
    expect(await screen.findByText("TablesQr tab content")).toBeTruthy();
    // Guard: same person refused every other tab, allowed tables-qr.
    for (const tab of STORE_TABS) {
      const req = routeRequirement("/app/store", `?tab=${tab.key}`);
      expect(requirementMet(fx.can, fx.canTenant, req), tab.key).toBe(tab.key === "tables-qr" || tab.key === "branches");
    }
    // Bare / unknown-tab /app/store: enters and lands on Tables & QR codes.
    expect(requirementMet(fx.can, fx.canTenant, routeRequirement("/app/store"))).toBe(true);
    expect(requirementMet(fx.can, fx.canTenant, routeRequirement("/app/store", "?tab=nope"))).toBe(true);
    const nobody = () => false;
    expect(requirementMet(nobody, nobody, routeRequirement("/app/store"))).toBe(false);
  });

  it("branch-only store.manage does not open whole-shop tabs", () => {
    const branchEffective = (p: string) => ["store.manage", "tables.manage"].includes(p);
    const noTenant = () => false;
    for (const tab of STORE_TABS) {
      const req = routeRequirement("/app/store", `?tab=${tab.key}`);
      expect(requirementMet(branchEffective, noTenant, req), tab.key).toBe(
        tab.key === "tables-qr" || tab.key === "delivery",
      );
    }
  });

  it("unknown tab deep link lands on Branches, keeping branchId", async () => {
    const router = renderWorkspace("/app/store?tab=nope&branchId=b9");
    expect(await screen.findByText("Branches tab content")).toBeTruthy();
    expect(router.state.location.search).toContain("tab=branches");
    expect(router.state.location.search).toContain("branchId=b9");
  });

  it("bare Shop and retired overview link land on Branches, no Overview tab", async () => {
    const router = renderWorkspace("/app/store?tab=overview");
    expect(await screen.findByText("Branches tab content")).toBeTruthy();
    expect(router.state.location.search).toContain("tab=branches");
    expect(screen.queryByRole("tab", { name: /overview/i })).toBeNull();
    expect(screen.queryByRole("link", { name: /back to shop/i })).toBeNull();
  });
});

describe("removed Building area deep link", () => {
  it("?tab=boundary lands on Tables & QR, never crashes", async () => {
    const router = renderWorkspace("/app/store?tab=boundary&branchId=b1");
    await waitFor(() => expect(router.state.location.search).toContain("tab=tables-qr"));
    expect(router.state.location.search).toContain("branchId=b1");
    expect(screen.queryByRole("tab", { name: /building area/i })).toBeNull();
  });
});

describe("compact Shop folder/app tabs (owner 2026-12-31)", () => {
  it("one Shop sections strip in final frequent-first sequence, no Overview", async () => {
    renderWorkspace("/app/store?tab=branches");
    await screen.findByText("Branches tab content");
    const strip = screen.getByRole("tablist", { name: "Shop sections" });
    const names = [...strip.querySelectorAll('[role="tab"]')].map(
      (t) => t.getAttribute("aria-label") ?? t.textContent ?? "",
    );
    const order = ["Branches", "Delivery settings", "Tables & QR codes", "Shop profile", "Shop link", "Look", "Customer policies", "Tax", "Own web address", "Business"];
    // Contextual absence: not-in-plan tabs are absent in this mock;
    // the tabs that show must follow the final sequence.
    const positions = order
      .map((word) => names.findIndex((n) => n.includes(word)))
      .filter((p) => p >= 0);
    expect(positions.length).toBeGreaterThanOrEqual(5);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
    expect(names.join(" ")).not.toMatch(/overview/i);
    expect(names.join(" ")).not.toMatch(/building area/i);
    // Setup strip sits on the Branches landing.
    expect(screen.getByText("Setup strip stub")).toBeTruthy();
  });
});

describe("dirty guard: edits survive a tab switch, with a warning", () => {
  it("warns, keeps the edit mounted, and marks the tab unsaved", async () => {
    renderWorkspace("/app/store?tab=online");
    const input = await screen.findByLabelText(/Online note/);
    fireEvent.change(input, { target: { value: "unsaved name" } });

    fireEvent.click(screen.getByRole("tab", { name: /Look & colours/ }));
    // Warning first — not a silent switch, not a discard.
    expect(await screen.findByText(/unsaved changes here/i)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Switch tab — keep my changes/ }));
    expect(await screen.findByText("Look tab content")).toBeTruthy();
    expect(screen.getByRole("tab", { name: /Shop link & sharing/ }).getAttribute("aria-label")).toContain("unsaved");

    fireEvent.click(screen.getByRole("tab", { name: /Shop link & sharing/ }));
    const back = await screen.findByLabelText(/Online note/);
    expect((back as HTMLInputElement).value).toBe("unsaved name");
  });

  it("staying on the dirty tab keeps editing without switching", async () => {
    const router = renderWorkspace("/app/store?tab=online");
    const input = await screen.findByLabelText(/Online note/);
    fireEvent.change(input, { target: { value: "x" } });
    fireEvent.click(screen.getByRole("tab", { name: /Look & colours/ }));
    expect(await screen.findByText(/unsaved changes here/i)).toBeTruthy();
    // ConfirmDialog close = stay.
    const cancel = screen.queryByRole("button", { name: /cancel|stay|keep editing/i });
    if (cancel) fireEvent.click(cancel);
    else fireEvent.keyDown(document, { key: "Escape" });
    expect(router.state.location.search).toContain("tab=online");
  });

  it("leaving the workspace with unsaved edits is blocked", async () => {
    const router = renderWorkspace("/app/store?tab=details");
    const input = await screen.findByLabelText(/Details note/);
    fireEvent.change(input, { target: { value: "x" } });
    await act(async () => {
      await router.navigate("/app/other");
    });
    expect(await screen.findByText(/Leave without saving/)).toBeTruthy();
    expect(router.state.location.pathname).toBe("/app/store");
  });
});
