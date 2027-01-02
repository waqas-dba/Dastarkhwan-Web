import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import StorePage from "./StorePage";

const fx = vi.hoisted(() => ({
  calls: [] as { path: string; method?: string; body?: Record<string, unknown> }[],
  canManage: true,
  isOwner: true,
  planState: "entitled",
  store: null as Record<string, unknown> | null,
}));

vi.mock("@/lib/auth/useSession", () => ({
  usePermissions: () => ({
    canTenant: () => fx.canManage,
    access: { isOwner: fx.isOwner, roles: [fx.isOwner ? "Owner" : "Manager"], permissions: [], branches: [] },
    isLoading: false,
  }),
  useHasTenantScope: () => true,
  useTenantSession: () => null,
}));
vi.mock("@/features/subscription/gate", () => ({
  usePlanGate: () => ({
    state: fx.planState,
    entitled: fx.planState === "entitled",
    subscription: fx.planState === "entitled" ? { planName: "Basic" } : null,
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
  fx.isOwner = true;
  fx.planState = "entitled";
  fx.store = baseStore();
});

describe("Details prototype + optional validation", () => {
  it("empty optional fields save as null with no error; preview hides them", async () => {
    wrap();
    expect(await screen.findByText("Shop info")).toBeTruthy();
    expect(screen.getByText("Basic plan")).toBeTruthy();
    expect(screen.queryByText("Ready for customers")).toBeNull();
    // Save bar only when something changed (compact prototype).
    expect(screen.queryByRole("button", { name: "Save details" })).toBeNull();
    fireEvent.change(screen.getByLabelText(/Short line/), { target: { value: "Biryani" } });
    expect(screen.getByText(/Unsaved preview/)).toBeTruthy();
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
    await screen.findByText("Shop info");
    fireEvent.click(screen.getByRole("button", { name: /Email, website & social/ }));
    const email = screen.getByLabelText(/^Email/);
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
    await screen.findByText(/add a phone or WhatsApp number customers can reach/);
    fireEvent.change(screen.getByLabelText(/Short line/), { target: { value: "x" } });
    fireEvent.click(screen.getByRole("button", { name: "Save details" }));
    expect((await screen.findAllByText(/Your shop is open, so keep a phone or WhatsApp/)).length).toBeGreaterThan(0);
    expect(fx.calls.some((c) => c.path === "/store/profile")).toBe(false);
    fireEvent.change(screen.getByLabelText(/WhatsApp\s*\(optional\)/), { target: { value: "0300 1234567" } });
    fireEvent.click(screen.getByRole("button", { name: "Save details" }));
    await waitFor(() => expect(fx.calls.some((c) => c.path === "/store/profile")).toBe(true));
  });

  it("announcement on + empty is refused; off + empty is fine; discard restores", async () => {
    wrap();
    await screen.findByText("Shop info");
    fireEvent.click(screen.getByRole("button", { name: /Message to customers/ }));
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
    await screen.findByText("Shop info");
    // Collapsed summary carries the value; expand to edit.
    expect(screen.getAllByText("Closed Friday").length).toBeGreaterThanOrEqual(2);
    fireEvent.click(screen.getByRole("button", { name: /Message to customers/ }));
    fireEvent.change(screen.getByLabelText(/Stop showing on/), { target: { value: "2020-01-01" } });
    fireEvent.click(screen.getByRole("button", { name: "Save details" }));
    expect((await screen.findAllByText(/stop date has already passed/)).length).toBeGreaterThan(0);
    expect(fx.calls.some((c) => c.path === "/store/profile")).toBe(false);
  });

  it("manager/cashier direct render is owner-only lock", async () => {
    fx.canManage = false;
    fx.isOwner = false;
    wrap();
    expect(await screen.findByText("Shop details are owner-only")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open Branches" })).toBeTruthy();
    expect(screen.queryByLabelText(/Shop name/)).toBeNull();
  });

  it("manager with store.manage still gets the owner-only lock (whole shop)", async () => {
    fx.isOwner = false;
    wrap();
    expect(await screen.findByText("Shop details are owner-only")).toBeTruthy();
  });

  it("no active plan locks Details: owner gets Pay bill, staff ask the owner", async () => {
    fx.planState = "no-plan";
    const { unmount } = wrap();
    expect(await screen.findByText("Details are locked — no active plan")).toBeTruthy();
    expect(screen.getByText(/saved, nothing is deleted/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Pay bill" })).toBeTruthy();
    unmount();
    fx.isOwner = false;
    wrap();
    expect(await screen.findByText("Ask the owner to pay the bill.")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Pay bill" })).toBeNull();
  });

  it("same-number tick mirrors phone into WhatsApp and disables it", async () => {
    fx.store = baseStore({ phone: "0300 1234567", whatsAppNumber: "0300 1234567" });
    wrap();
    await screen.findByText("Shop info");
    const tick = screen.getByLabelText(/WhatsApp is the same number/) as HTMLInputElement;
    expect(tick.checked).toBe(true);
    const wa = screen.getByLabelText(/WhatsApp\s*\(optional\)/) as HTMLInputElement;
    expect(wa.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText(/Phone customers call/), { target: { value: "0321 7654321" } });
    expect(wa.value).toBe("0321 7654321");
    fireEvent.click(screen.getByRole("button", { name: "Save details" }));
    await waitFor(() => expect(fx.calls.some((c) => c.path === "/store/profile")).toBe(true));
    expect(fx.calls.find((c) => c.path === "/store/profile")!.body!.whatsAppNumber).toBe("0321 7654321");
  });

  it("shop online card shows the one clean address and visible switch", async () => {
    wrap();
    await screen.findByText("Shop info");
    expect(screen.getByText(/\/my-shop$/)).toBeTruthy();
    expect(screen.getByText(/Branch is chosen inside/)).toBeTruthy();
    expect(screen.getByRole("switch", { name: "Shop page visible" }).getAttribute("aria-checked")).toBe("true");
    expect(screen.getByText("Saved version")).toBeTruthy();
  });
});
