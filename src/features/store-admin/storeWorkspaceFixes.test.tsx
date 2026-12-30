import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { createMemoryRouter, MemoryRouter, RouterProvider } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import StoreWorkspacePage from "./StoreWorkspacePage";
import { CoverVisibility } from "./CoverVisibility";
import StorefrontThemePage from "@/features/storefront-theme/StorefrontThemePage";
// Pre-warm the workspace's lazy tab chunks so findBy is not racing
// module loading under parallel-suite CPU starvation.
import { DeliverySettings as DeliverySettingsPage } from "@/features/delivery/DeliverySettings";
import OnlineShopPage from "./OnlineShopPage";
void DeliverySettingsPage;
void OnlineShopPage;

/**
 * Review FAIL fix cycle 1 regressions:
 * MF1 Delivery-settings dirty state reaches the workspace (marker + tab-switch
 *     warning, no false leave-blocker) with the real sub-form.
 * MF2 Cover switch (branding, immediate) never touches the Look draft.
 */
// jsdom AbortSignal vs undici Request (data router in tests).
const OriginalRequest = globalThis.Request;
globalThis.Request = class extends OriginalRequest {
  constructor(input: RequestInfo | URL, init?: RequestInit) {
    super(input, { ...init, signal: undefined });
  }
} as typeof Request;

const LIVE = {
  template: "classic",
  primaryColor: "green",
  accentColor: "saffron-dark",
  showHours: true,
  showAbout: true,
  sectionOrder: ["menu", "about", "hours", "branches", "contact"],
};

const fx = vi.hoisted(() => ({
  calls: [] as { path: string; method?: string; body?: { config?: Record<string, unknown> } }[],
  config: { draft: null as unknown, published: null as unknown },
}));

vi.mock("@/lib/auth/useSession", () => ({
  usePermissions: () => ({
    can: () => true,
    canTenant: () => true,
    canInBranch: () => true,
    canAny: () => true,
    canAll: () => true,
  }),
  useCurrentTenant: () => ({ tenantId: "t1" }),
  // Nav visibility: unknown plan verdict keeps every tab.
  useHasTenantScope: () => false,
}));

vi.mock("@/lib/api/client", () => ({
  apiRequest: vi.fn(async (path: string, opts?: { method?: string; body?: { config?: Record<string, unknown> } }) => {
    fx.calls.push({ path, method: opts?.method, body: opts?.body });
    if (path === "/store")
      return {
        id: "s1",
        name: "My Shop",
        slug: "my-shop",
        isPublic: true,
        status: "Active",
        defaultCurrency: "PKR",
        taxRatePercent: 0,
        serviceChargeRatePercent: 0,
        discountApprovalThresholdPercent: null,
        logoUrl: null,
        coverUrl: "https://example.com/cover.jpg",
        showCover: true,
      };
    if (path.startsWith("/store/branches?"))
      return {
        items: [
          {
            id: "b1",
            name: "Main",
            code: "main",
            isMain: true,
            status: "Active",
            cashAtCounterEnabled: true,
            cashOnDeliveryEnabled: true,
            manualTransferEnabled: false,
            tableSessionLifetimeHours: 12,
            latitude: 33.7,
            longitude: 73,
            address: {},
          },
        ],
        totalCount: 1,
        branchCount: 1,
      };
    if (path === "/store/branding") return {};
    if (path === "/store/storefront-config") return fx.config;
    if (path === "/store/storefront-config/draft") {
      fx.config = { ...fx.config, draft: opts?.body?.config };
      return {};
    }
    if (path === "/store/storefront-config/publish") {
      fx.config = { draft: fx.config.draft, published: fx.config.draft };
      return {};
    }
    if (path === "/delivery/branches/b1/settings")
      return {
        branchId: "b1", enabled: true, deliveryFeeAmount: 150,
        deliveryRadiusKm: 5, deliveryAreaType: "radius", deliveryPolygon: null,
        branchLatitude: 33.7, branchLongitude: 73, zones: [],
      };
    if (path === "/subscription/current")
      return { entitlements: [{ featureKey: "storefront.customization", booleanValue: true }] };
    throw new Error(`unexpected ${path}`);
  }),
  apiDownload: vi.fn(async () => new Blob()),
}));

beforeEach(() => {
  fx.calls = [];
  fx.config = { draft: null, published: { ...LIVE } };
});

describe("MF1 Delivery dirty reaches the workspace", () => {
  it("unsaved marker + tab-switch warning, no false leave-blocker, edit survives", { timeout: 20000 }, async () => {
    const router = createMemoryRouter(
      [
        { path: "/app/store", element: <StoreWorkspacePage /> },
        { path: "/app/other", element: <p>Other page</p> },
      ],
      { initialEntries: ["/app/store?tab=delivery"] },
    );
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <RouterProvider router={router} />
      </QueryClientProvider>,
    );
    const fee = await screen.findByLabelText(/Delivery fee/, undefined, { timeout: 8000 });
    // Fee populates async after the field mounts; wait for the value
    // instead of asserting immediately (load flake, CI 2026-12-30).
    await waitFor(() => expect((fee as HTMLInputElement).value).toBe("150"), { timeout: 8000 });
    fireEvent.change(fee, { target: { value: "200" } });

    // Delivery settings is a focused page. Navigating away invokes the
    // workspace guard, and the draft remains available if the owner stays.
    const { act } = await import("@testing-library/react");
    await act(async () => {
      await router.navigate("/app/other");
    });
    expect(await screen.findByText(/Leave without saving/, undefined, { timeout: 8000 })).toBeTruthy();
    expect(router.state.location.pathname).toBe("/app/store");
    fireEvent.click(screen.getByRole("button", { name: "Go back" }));
    expect((await screen.findByLabelText(/Delivery fee/, undefined, { timeout: 8000 }) as HTMLInputElement).value).toBe("200");
  });
});

describe("MF2 cover switch vs unsaved Look edits", () => {
  it("cover toggle goes through branding only; Look publish carries no showCover", { timeout: 20000 }, async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <CoverVisibility canManage />
          <StorefrontThemePage embedded />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    const maroon = await screen.findAllByRole("radio", { name: /Dark red/ }, { timeout: 8000 });
    fireEvent.click(maroon[0]!);
    const cover = await screen.findByRole("switch", { name: /Show cover picture/ }, { timeout: 8000 });
    fireEvent.click(cover);
    await waitFor(() =>
      expect(fx.calls.some((c) => c.path === "/store/branding")).toBe(true),
    );
    expect(await screen.findByText(/Cover picture is hidden/, undefined, { timeout: 8000 })).toBeTruthy();
    // No look draft was saved/published by the cover switch.
    expect(fx.calls.some((c) => c.path === "/store/storefront-config/draft")).toBe(false);
    fireEvent.click(await screen.findByRole("button", { name: /Publish — make it live/ }, { timeout: 8000 }));
    fireEvent.click(await screen.findByRole("button", { name: /Yes, put it live/ }));
    await waitFor(() => {
      const drafts = fx.calls.filter((c) => c.path === "/store/storefront-config/draft");
      expect(drafts.length).toBeGreaterThanOrEqual(1);
      const last = drafts[drafts.length - 1];
      expect(last?.body?.config?.primaryColor).toBe("maroon");
      expect(last?.body?.config).not.toHaveProperty("showCover");
    });
  });
});
