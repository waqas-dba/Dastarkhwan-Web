import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import StorePage from "./StorePage";

const fx = vi.hoisted(() => ({
  calls: [] as { path: string; method?: string; body?: Record<string, unknown> }[],
  canManage: true,
  store: null as Record<string, unknown> | null,
}));

vi.mock("@/lib/auth/useSession", () => ({
  usePermissions: () => ({ canTenant: () => fx.canManage }),
  useHasTenantScope: () => true,
  useTenantSession: () => null,
}));
vi.mock("@/features/subscription/gate", () => ({
  usePlanGate: () => ({
    state: "no-plan",
    entitled: false,
    subscription: null,
    refetch: () => {},
  }),
}));
vi.mock("@/features/catalog/catalogUi", () => ({
  SeeAsCustomerLink: () => <a href="/s/my-shop">See as customer</a>,
  useBusyGuard: () => ({
    busy: false,
    guard: async (fn: () => Promise<void>) => { await fn(); },
  }),
}));
vi.mock("@/lib/api/client", () => ({
  apiRequest: vi.fn(async (path: string, opts?: { method?: string; body?: Record<string, unknown> }) => {
    fx.calls.push({ path, method: opts?.method, body: opts?.body });
    if (path === "/store") return fx.store;
    if (path === "/store/profile") return {};
    if (path === "/media/usage") return { usageBytes: 0, quotaBytes: 524288000 };
    if (path.startsWith("/media/list")) return { items: [], totalCount: 0, usageBytes: 0, quotaBytes: 524288000 };
    throw new Error(`unexpected ${path}`);
  }),
  apiDownload: vi.fn(async () => new Blob()),
}));

function baseStore(over: Record<string, unknown> = {}) {
  return {
    id: "s1", name: "Khan Foods", slug: "my-shop", isPublic: true, status: "Draft",
    descriptionShort: null, descriptionFull: null, phone: null, whatsAppNumber: null,
    email: null, websiteUrl: null, facebookUrl: null, instagramUrl: null,
    tiktokUrl: null, youtubeUrl: null, announcementText: null,
    announcementEnabled: false, announcementEndsAtUtc: null,
    logoUrl: null, coverUrl: null, showCover: true,
    defaultCurrency: "PKR", defaultLocale: "en-PK", businessType: null,
    concurrencyStamp: "stamp1", ...over,
  };
}

function wrap() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <StorePage embedded />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  fx.calls = [];
  fx.canManage = true;
  fx.store = baseStore();
});

describe("Details prototype + optional validation", () => {
  it("empty optional fields save as null with no error; preview hides them", async () => {
    wrap();
    expect(await screen.findByText("Ready for customers")).toBeTruthy();
    expect(screen.getByText("No active plan")).toBeTruthy();
    // No-plan does not lock Details (backend/gate truth).
    fireEvent.change(screen.getByLabelText(/Short description/), { target: { value: "Biryani" } });
    fireEvent.click(screen.getByRole("button", { name: "Save details" }));
    await waitFor(() => expect(fx.calls.some((c) => c.path === "/store/profile")).toBe(true));
    const body = fx.calls.find((c) => c.path === "/store/profile")!.body!;
    expect(body.phone).toBeNull();
    expect(body.whatsAppNumber).toBeNull();
    expect(body.email).toBeNull();
    expect(body.facebookUrl).toBeNull();
    expect(await screen.findByText("Details saved.")).toBeTruthy();
  });

  it("filled-invalid optional field errors only after touch/save and can be cleared", async () => {
    wrap();
    await screen.findByText("Ready for customers");
    const email = screen.getByLabelText(/Email customers can use/);
    fireEvent.change(email, { target: { value: "not-an-email" } });
    expect(screen.queryByText(/does not look right/)).toBeNull();
    fireEvent.blur(email);
    expect(await screen.findByText(/does not look right/)).toBeTruthy();
    fireEvent.change(email, { target: { value: "" } });
    await waitFor(() => expect(screen.queryByText(/does not look right/)).toBeNull());
  });

  it("active shop must keep phone or WhatsApp (backend truth over prototype-optional)", async () => {
    fx.store = baseStore({ status: "Active" });
    wrap();
    await screen.findByText(/keep a phone or WhatsApp number customers can reach/);
    fireEvent.change(screen.getByLabelText(/Short description/), { target: { value: "x" } });
    fireEvent.click(screen.getByRole("button", { name: "Save details" }));
    expect((await screen.findAllByText(/Your shop is open, so keep a phone or WhatsApp/)).length).toBeGreaterThan(0);
    expect(fx.calls.some((c) => c.path === "/store/profile")).toBe(false);
    fireEvent.change(screen.getByLabelText(/WhatsApp number/), { target: { value: "0300 1234567" } });
    fireEvent.click(screen.getByRole("button", { name: "Save details" }));
    await waitFor(() => expect(fx.calls.some((c) => c.path === "/store/profile")).toBe(true));
  });

  it("announcement on + empty is refused; off + empty is fine; discard restores", async () => {
    wrap();
    await screen.findByText("Ready for customers");
    fireEvent.click(screen.getByRole("switch", { name: /Show this message/ }));
    fireEvent.click(screen.getByRole("button", { name: "Save details" }));
    expect((await screen.findAllByText(/Write the message first/)).length).toBeGreaterThan(0);
    expect(fx.calls.some((c) => c.path === "/store/profile")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Discard" }));
    await waitFor(() =>
      expect(screen.getByRole("switch", { name: /Show this message/ }).getAttribute("aria-checked")).toBe("false"),
    );
  });

  it("newly past stop date while showing is blocked", async () => {
    fx.store = baseStore({ announcementText: "Closed Friday", announcementEnabled: true });
    wrap();
    await screen.findByText("Ready for customers");
    fireEvent.change(screen.getByLabelText(/Stop showing on/), { target: { value: "2020-01-01" } });
    fireEvent.click(screen.getByRole("button", { name: "Save details" }));
    expect((await screen.findAllByText(/stop date has already passed/)).length).toBeGreaterThan(0);
    expect(fx.calls.some((c) => c.path === "/store/profile")).toBe(false);
  });

  it("manager/cashier direct render is owner-only lock", async () => {
    fx.canManage = false;
    wrap();
    expect(await screen.findByText("Details is owner-only")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open Orders" })).toBeTruthy();
  });
});
