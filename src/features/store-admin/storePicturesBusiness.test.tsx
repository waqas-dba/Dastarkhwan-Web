import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import StorePage from "./StorePage";
import { BusinessSettings, businessStatusWords } from "./BusinessSettings";
import { CoverVisibility } from "./CoverVisibility";

/**
 * UX-027 one picture save model + cover visibility with the picture,
 * and UX-011 business identity (customers don't see this, status shown).
 */
const fx = vi.hoisted(() => ({
  calls: [] as { path: string; method?: string; body?: unknown }[],
  config: { draft: null as unknown, published: null as unknown },
  tenantStatus: "Suspended",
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
  apiRequest: vi.fn(async (path: string, opts?: { method?: string; body?: unknown }) => {
    fx.calls.push({ path, method: opts?.method, body: opts?.body });
    if (path === "/store")
      return {
        id: "s1",
        name: "My Shop",
        slug: "my-shop",
        isPublic: true,
        status: "Active",
        logoUrl: null,
        coverUrl: "https://example.com/cover.jpg",
        defaultCurrency: "PKR",
        defaultLocale: "en-PK",
        taxRatePercent: 0,
        serviceChargeRatePercent: 0,
      };
    if (path === "/store/storefront-config") return fx.config;
    if (path === "/store/storefront-config/draft") return {};
    if (path === "/store/storefront-config/publish") return {};
    if (path === "/tenants/t1")
      return { id: "t1", name: "My Business Ltd", status: fx.tenantStatus, statusReason: "Paperwork check" };
    if (path.includes("/audit")) return { items: [], totalCount: 0 };
    throw new Error(`unexpected ${path}`);
  }),
  apiDownload: vi.fn(async () => new Blob()),
}));

function wrap(ui: React.ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>,
  );
}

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

beforeEach(() => {
  fx.calls = [];
  fx.config = { draft: null, published: { ...LIVE } };
  fx.tenantStatus = "Suspended";
});

describe("one picture save model (UX-027)", () => {
  it("no Save pictures button; auto-save copy and cover switch with the picture", async () => {
    wrap(<StorePage embedded />);
    expect(await screen.findByText(/Pictures save by themselves/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Save pictures$/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Try saving pictures again/ })).toBeNull();
    // Cover visibility lives here, beside the cover picture.
    const coverSwitch = await screen.findByRole("switch", {
      name: /Show cover picture at the top/,
    });
    expect(coverSwitch.getAttribute("aria-checked")).toBe("true");
    // Business identity is no longer buried in Advanced on this tab.
    expect(screen.queryByText(/Advanced settings/)).toBeNull();
    expect(screen.queryByLabelText(/Business name/)).toBeNull();
  });

  it("cover toggle saves + publishes the look resource only", async () => {
    wrap(<CoverVisibility canManage />);
    const sw = await screen.findByRole("switch", { name: /Show cover picture/ });
    fireEvent.click(sw);
    await waitFor(() =>
      expect(fx.calls.some((c) => c.path === "/store/storefront-config/publish")).toBe(true),
    );
    const draftCall = fx.calls.find((c) => c.path === "/store/storefront-config/draft");
    expect((draftCall?.body as { config: { showCover: boolean } }).config.showCover).toBe(false);
    expect(await screen.findByText(/Cover picture is hidden/)).toBeTruthy();
  });

  it("cover toggle refuses to silently publish unpublished look changes", async () => {
    fx.config = {
      draft: { ...LIVE, primaryColor: "maroon" },
      published: { ...LIVE },
    };
    wrap(<CoverVisibility canManage />);
    const sw = await screen.findByRole("switch", { name: /Show cover picture/ });
    fireEvent.click(sw);
    expect(await screen.findByText(/Publish or undo them there first/)).toBeTruthy();
    expect(fx.calls.some((c) => c.path === "/store/storefront-config/publish")).toBe(false);
    expect(fx.calls.some((c) => c.path === "/store/storefront-config/draft")).toBe(false);
  });
});

describe("business identity (UX-011)", () => {
  it("customers don't see this, and tenant status is visible in plain words", async () => {
    wrap(<BusinessSettings />);
    expect(await screen.findByText(/Customers don't see this/)).toBeTruthy();
    expect(await screen.findByText(/Suspended by Dastarkhwan/)).toBeTruthy();
    expect(screen.getByText(/Paperwork check/)).toBeTruthy();
    expect((await screen.findByLabelText(/Business name/)) as HTMLInputElement).toBeTruthy();
  });

  it("status words cover every tenant status", () => {
    expect(businessStatusWords("Active")).toBe("Active");
    expect(businessStatusWords("Pending")).toMatch(/Waiting/);
    expect(businessStatusWords("Suspended")).toMatch(/Suspended by Dastarkhwan/);
    expect(businessStatusWords("Archived")).toBe("Closed");
  });
});
