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
 * MF2 Cover switch is not silently reverted by unsaved Look edits:
 *     showCover merges into the dirty Look draft.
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
  showCover: true,
  showHours: true,
  showAbout: true,
  showBranches: true,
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
    expect((fee as HTMLInputElement).value).toBe("150");
    fireEvent.change(fee, { target: { value: "200" } });

    // Marker on the tab (dirty aggregated from the real sub-form).
    await waitFor(() =>
      expect(screen.getByRole("tab", { name: /^Delivery/ }).textContent).toContain("unsaved"),
    );

    // Tab switch: workspace warning (keep changes), NOT a leave-blocker.
    fireEvent.click(screen.getByRole("tab", { name: /Online shop/ }));
    expect(await screen.findByText(/unsaved changes here/i, undefined, { timeout: 8000 })).toBeTruthy();
    expect(screen.queryByText(/Leave without saving/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Switch tab — keep my changes/ }));
    expect(await screen.findByText(/Your shop's web address/, undefined, { timeout: 8000 })).toBeTruthy();
    expect(router.state.location.search).toContain("tab=online");

    // Online tab settles clean (slug initialises from the store read)
    // before switching back, so no second warning dialog intervenes.
    await waitFor(
      () =>
        expect(screen.getByRole("tab", { name: /Online shop/ }).textContent).not.toContain(
          "unsaved",
        ),
      { timeout: 8000 },
    );
    // Back: the delivery edit is still there, still unsaved.
    fireEvent.click(screen.getByRole("tab", { name: /^Delivery/ }));
    const back = await screen.findByLabelText(/Delivery fee/, undefined, { timeout: 8000 });
    expect((back as HTMLInputElement).value).toBe("200");

    // Leaving the workspace entirely IS blocked (workspace guard owns it,
    // even with a real tab page mounted).
    const { act } = await import("@testing-library/react");
    await act(async () => {
      await router.navigate("/app/other");
    });
    expect(await screen.findByText(/Leave without saving/, undefined, { timeout: 8000 })).toBeTruthy();
    expect(router.state.location.pathname).toBe("/app/store");
  });
});

describe("MF2 cover switch vs unsaved Look edits", () => {
  it("showCover merges into the dirty Look draft; Publish does not revert it", { timeout: 20000 }, async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <CoverVisibility canManage />
          <StorefrontThemePage embedded />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    // Dirty Look edit first: main colour green -> maroon (unsaved).
    const maroon = await screen.findAllByRole("radio", { name: /Dark red/ }, { timeout: 8000 });
    fireEvent.click(maroon[0]!);

    // Toggle cover off from Details: publishes live config + showCover
    // false, without the unsaved maroon.
    const cover = await screen.findByRole("switch", { name: /Show cover picture/ }, { timeout: 8000 });
    fireEvent.click(cover);
    // Synchronous cache merge: the cached config already carries
    // showCover=false before the save/publish/refetch round-trip, so
    // the Look draft merges it immediately (no stale-revert window).
    const cached = qc.getQueryData(["store", "storefront-config"]) as
      | { draft?: { showCover?: boolean } }
      | undefined;
    expect(cached?.draft?.showCover).toBe(false);
    await waitFor(() =>
      expect(fx.calls.some((c) => c.path === "/store/storefront-config/publish")).toBe(true),
    );
    // Wait for the merged state to settle before publishing from Look:
    // cover success shown (setQueryData precedes it) and the config
    // refetch finished (Publish re-enabled).
    expect(
      await screen.findByText(/Cover picture is hidden/, undefined, { timeout: 8000 }),
    ).toBeTruthy();
    await waitFor(
      () =>
        expect(
          (screen.getByRole("button", { name: /Publish — make it live/ }) as HTMLButtonElement)
            .disabled,
        ).toBe(false),
      { timeout: 8000 },
    );
    const coverDraft = fx.calls.find((c) => c.path === "/store/storefront-config/draft");
    expect(coverDraft?.body?.config?.showCover).toBe(false);
    expect(coverDraft?.body?.config?.primaryColor).toBe("green");

    // Publish the Look edits: maroon goes live AND cover stays hidden.
    fireEvent.click(await screen.findByRole("button", { name: /Publish — make it live/ }, { timeout: 8000 }));
    await waitFor(() => {
      const drafts = fx.calls.filter((c) => c.path === "/store/storefront-config/draft");
      expect(drafts.length).toBeGreaterThanOrEqual(2);
      const last = drafts[drafts.length - 1];
      expect(last?.body?.config?.primaryColor).toBe("maroon");
      expect(last?.body?.config?.showCover).toBe(false);
    });
  });
});
