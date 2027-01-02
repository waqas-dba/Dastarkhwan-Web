import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import DomainsPage from "./DomainsPage";

const fx = vi.hoisted(() => ({
  calls: [] as { path: string; method?: string; body?: Record<string, unknown> }[],
  canManage: true,
  isOwner: true,
  domains: [] as Record<string, unknown>[],
}));

vi.mock("@/lib/auth/useSession", () => ({
  usePermissions: () => ({
    can: () => true,
    canTenant: () => fx.canManage,
    access: { isOwner: fx.isOwner, roles: fx.isOwner ? ["Owner"] : ["Branch Manager"], permissions: [], branches: [] },
    isLoading: false,
  }),
  useHasTenantScope: () => true,
  useCurrentTenant: () => ({ tenantId: "t1" }),
}));
vi.mock("@/features/catalog/catalogUi", () => ({
  SeeAsCustomerLink: () => null,
}));

const branch = (id: string, name: string, city: string) => ({
  id, name, code: id, isMain: id === "b1", status: 1,
  address: { country: "PK", province: "Punjab", district: city, city, street: "Main Road" },
  timezone: "Asia/Karachi",
});

vi.mock("@/lib/api/client", () => ({
  apiRequest: vi.fn(async (path: string, opts?: { method?: string; body?: Record<string, unknown> }) => {
    fx.calls.push({ path, method: opts?.method, body: opts?.body });
    if (path === "/store/domains" && !opts?.method) return fx.domains;
    if (path === "/store/domains" && opts?.method === "POST") {
      const domain = {
        id: "d1", host: String(opts.body?.host ?? ""), status: 0, isPrimary: false,
        pendingExpiresAtUtc: new Date(Date.now() + 7 * 864e5).toISOString(),
      };
      fx.domains = [domain];
      return {
        domain,
        verification: {
          recordType: "TXT",
          recordName: "_dastarkhwan-verify",
          recordValue: "dastarkhwan-verify=abc123",
        },
      };
    }
    if (path === "/store")
      return { id: "s1", name: "Thori Foods", slug: "thori-foods", status: 1, isPublic: true };
    if (path === "/store/branches")
      return {
        items: [branch("b1", "Thori", "Thori"), branch("b2", "City Centre", "Muzaffarabad")],
        totalCount: 2, branchCount: 2, branchLimit: 10, isUnlimited: false, isOverLimit: false,
      };
    if (path === "/subscription/current")
      return {
        planName: "Starter",
        entitlements: [{ featureKey: "store.custom_domain", booleanValue: true }],
      };
    throw new Error(`unexpected ${path}`);
  }),
  apiDownload: vi.fn(async () => new Blob()),
}));

function wrap() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <DomainsPage embedded />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  fx.calls = [];
  fx.canManage = true;
  fx.isOwner = true;
  fx.domains = [];
});

describe("Domain prototype", () => {
  it("one business address, clean free address, no branch links, no name repeat", async () => {
    const { container } = wrap();
    expect(await screen.findByText("Address customers use now")).toBeTruthy();
    expect(await screen.findByText("One address for the whole business")).toBeTruthy();
    // Clean free address, business name once (in the slug only).
    expect(container.textContent).toContain("/thori-foods");
    expect(container.textContent).not.toContain("Thori Foods");
    // Old link redirect is explained; no branch link is generated.
    expect(container.textContent).toContain("/s/thori-foods");
    const hrefs = [...container.querySelectorAll("a[href]")].map((a) => a.getAttribute("href") ?? "");
    expect(hrefs.filter((h) => h.includes("/b/"))).toEqual([]);
    expect(await screen.findByText(/No different link for every branch/)).toBeTruthy();
    expect(screen.getByText("Shop QR uses this same business address")).toBeTruthy();
  });

  it("add address shows proof line once with registrar guide + helper copy", async () => {
    wrap();
    const input = await screen.findByLabelText("Your web address");
    fireEvent.change(input, { target: { value: "https://www.thori-foods.pk/menu" } });
    fireEvent.click(screen.getByRole("button", { name: "Add address" }));
    expect(await screen.findByText(/shown only once/)).toBeTruthy();
    expect(await screen.findByText("dastarkhwan-verify=abc123")).toBeTruthy();
    expect(screen.getByLabelText(/Where did you buy your address/)).toBeTruthy();
    expect(screen.getByRole("button", { name: /Copy steps for my helper/ })).toBeTruthy();
    await waitFor(() =>
      expect(fx.calls.some((c) => c.path === "/store/domains" && c.body?.host === "www.thori-foods.pk")).toBe(true),
    );
    // Check now stays disabled until the saved box is ticked.
    const check = screen.getByRole("button", { name: /Check now/ }) as HTMLButtonElement;
    expect(check.disabled).toBe(true);
  });

  it("manager/cashier direct render is owner-only lock", async () => {
    fx.canManage = false;
    wrap();
    expect(await screen.findByText("Web address is owner-only")).toBeTruthy();
  });

  it("manager WITH store.manage but not owner sees the lock and fires no domain calls", async () => {
    fx.canManage = true;
    fx.isOwner = false;
    wrap();
    expect(await screen.findByText("Web address is owner-only")).toBeTruthy();
    expect(fx.calls.filter((c) => c.path.startsWith("/store/domains"))).toEqual([]);
  });
});
