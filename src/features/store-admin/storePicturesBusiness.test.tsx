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
  brandingGate: null as Promise<void> | null,
  brandingFailures: 0,
  importFailures: 0,
  store: null as Record<string, unknown> | null,
}));

vi.mock("@/lib/auth/useSession", () => ({
  usePermissions: () => ({
    can: () => true,
    canTenant: () => true,
    canInBranch: () => true,
    canAny: () => true,
    canAll: () => true,
    access: { isOwner: true, roles: ["Owner"], permissions: [], branches: [] },
    isLoading: false,
  }),
  useCurrentTenant: () => ({ tenantId: "t1" }),
  useHasTenantScope: () => false,
}));

vi.mock("@/lib/api/client", () => ({
  apiRequest: vi.fn(async (path: string, opts?: { method?: string; body?: unknown }) => {
    fx.calls.push({ path, method: opts?.method, body: opts?.body });
    if (path === "/store")
      return fx.store ?? {
        id: "s1",
        name: "My Shop",
        slug: "my-shop",
        isPublic: true,
        status: "Active",
        logoUrl: null,
        coverUrl: "https://example.com/cover.jpg",
        showCover: true,
        defaultCurrency: "PKR",
        defaultLocale: "en-PK",
        taxRatePercent: 0,
        serviceChargeRatePercent: 0,
      };
    if (path === "/store/branding") {
      if (fx.brandingGate) await fx.brandingGate;
      if (fx.brandingFailures > 0) {
        fx.brandingFailures--;
        throw new Error("branding save failed");
      }
      const body = opts?.body as { logoUrl: string | null; coverUrl: string | null; showCover?: boolean };
      fx.store = {
        id: "s1", name: "My Shop", slug: "my-shop", isPublic: true, status: "Active",
        logoUrl: body.logoUrl, coverUrl: body.coverUrl, showCover: body.showCover ?? true,
        defaultCurrency: "PKR", defaultLocale: "en-PK",
        taxRatePercent: 0, serviceChargeRatePercent: 0,
      };
      return {};
    }
    if (path === "/media/usage") return { usageBytes: 0, quotaBytes: 524288000 };
    if (path.startsWith("/media/list")) return { items: [], totalCount: 0, usageBytes: 0, quotaBytes: 524288000 };
    if (path === "/media/import-url") {
      if (fx.importFailures > 0) {
        fx.importFailures--;
        // Server refusals arrive as ApiProblem; a plain Error would be
        // shown as the generic fallback, hiding the plain detail.
        const { ApiProblem } = await import("@/lib/api/problem");
        throw new ApiProblem(400, "media.link_not_image",
          "That link is not a JPG, PNG or WebP picture.");
      }
      return {
        url: `/media/files/${"a".repeat(32)}/${"c".repeat(32)}.jpg`,
        fileName: `${"c".repeat(32)}.jpg`, contentType: "image/jpeg",
        sizeBytes: 4321, usageBytes: 4321, quotaBytes: 524288000,
        displayName: "my-shop-logo.jpg",
      };
    }
    if (path === "/media/upload")
      return {
        url: `/media/files/${"a".repeat(32)}/${"b".repeat(32)}.jpg`,
        fileName: `${"b".repeat(32)}.jpg`, contentType: "image/jpeg",
        sizeBytes: 1234, usageBytes: 1234, quotaBytes: 524288000,
      };
    if (path === "/store/storefront-config") return fx.config;
    if (path === "/store/branches/summary") return [];
    if (path.startsWith("/store/audit")) return { items: [], totalCount: 0, page: 1, pageSize: 50 };
    if (path.startsWith("/catalog/activity")) return { items: [], nextCursor: null };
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

/** Compact Details: logo/cover editors sit behind their Change rows. */
function openPictures() {
  fireEvent.click(screen.getByRole("button", { name: "Change logo" }));
  fireEvent.click(screen.getByRole("button", { name: "Change cover photo" }));
}

const LIVE = {
  template: "classic",
  primaryColor: "green",
  accentColor: "saffron-dark",
  showHours: true,
  showAbout: true,
  sectionOrder: ["menu", "about", "hours", "branches", "contact"],
};

beforeEach(() => {
  fx.calls = [];
  fx.config = { draft: null, published: { ...LIVE } };
  fx.tenantStatus = "Suspended";
  fx.brandingGate = null;
  fx.brandingFailures = 0;
  fx.importFailures = 0;
  fx.store = null;
});

describe("one picture save model (UX-027)", () => {
  it("no Save pictures button; auto-save copy and cover switch with the picture", async () => {
    const { container } = wrap(<StorePage embedded />);
    expect((await screen.findAllByText(/Save by themselves — no Save button/)).length).toBeGreaterThan(0);
    openPictures();
    // Compact prototype: no save bar until something changed; then
    // the sticky bar + pb-52/md:pb-36 compensation so fields clear it.
    expect(screen.queryByRole("group", { name: "Save details" })).toBeNull();
    fireEvent.change(screen.getByLabelText(/Short line/), { target: { value: "Biryani" } });
    expect(screen.getByRole("group", { name: "Save details" })).toBeInTheDocument();
    expect(container.firstElementChild?.className).toContain("pb-52");
    expect(container.firstElementChild?.className).toContain("md:pb-36");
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

  it("cover toggle saves immediately through branding, ungated, pictures unchanged", async () => {
    wrap(<CoverVisibility canManage />);
    const sw = await screen.findByRole("switch", { name: /Show cover picture/ });
    fireEvent.click(sw);
    await waitFor(() =>
      expect(fx.calls.some((c) => c.path === "/store/branding")).toBe(true),
    );
    const call = fx.calls.find((c) => c.path === "/store/branding");
    expect(call?.body).toEqual({
      logoUrl: null,
      coverUrl: "https://example.com/cover.jpg",
      showCover: false,
    });
    expect(fx.calls.some((c) => c.path.includes("storefront-config"))).toBe(false);
    expect(await screen.findByText(/Cover picture is hidden/)).toBeTruthy();
  });
});

describe("business identity (UX-011)", () => {
  it("customers don't see this, and tenant status is visible in plain words", async () => {
    wrap(<BusinessSettings />);
    expect(await screen.findByText(/Whole business — used for bills and records/)).toBeTruthy();
    expect((await screen.findAllByText(/Suspended by Dastarkhwan/)).length).toBeGreaterThan(0);
    expect(screen.getByText(/Paperwork check/)).toBeTruthy();
    expect((await screen.findByLabelText(/Legal name for bills/)) as HTMLInputElement).toBeTruthy();
  });

  it("status words cover every tenant status", () => {
    expect(businessStatusWords("Active")).toBe("Active");
    expect(businessStatusWords("Pending")).toMatch(/Waiting/);
    expect(businessStatusWords("Suspended")).toMatch(/Suspended by Dastarkhwan/);
    expect(businessStatusWords("Archived")).toBe("Closed");
  });
});

describe("media lifecycle: branding saves are serialized (logo/cover/toggle race)", () => {
  it("cover toggle during a logo save queues behind it and neither reverts the other", async () => {
    let release!: () => void;
    fx.brandingGate = new Promise<void>((res) => { release = res; });
    const { container } = wrap(<StorePage embedded />);
    expect((await screen.findAllByText(/Save by themselves — no Save button/)).length).toBeGreaterThan(0);
    openPictures();

    // Logo upload completes -> branding save starts and hangs on the gate.
    const logoInput = container.querySelector("#logoUpload") as HTMLInputElement;
    fireEvent.change(logoInput, {
      target: { files: [new File(["x"], "logo.jpg", { type: "image/jpeg" })] },
    });
    await waitFor(() =>
      expect(fx.calls.filter((c) => c.path === "/store/branding")).toHaveLength(1),
    );

    // Toggle cover visibility while that save is in flight: it must
    // queue, not race a parallel full-replace PUT from stale values.
    const coverSwitch = await screen.findByRole("switch", {
      name: /Show cover picture at the top/,
    });
    fireEvent.click(coverSwitch);
    await new Promise((r) => setTimeout(r, 50));
    expect(fx.calls.filter((c) => c.path === "/store/branding")).toHaveLength(1);

    fx.brandingGate = null;
    release();
    await waitFor(() =>
      expect(fx.calls.filter((c) => c.path === "/store/branding")).toHaveLength(2),
    );
    const bodies = fx.calls
      .filter((c) => c.path === "/store/branding")
      .map((c) => c.body as { logoUrl: string | null; coverUrl: string | null; showCover?: boolean });
    const logoUrl = `/media/files/${"a".repeat(32)}/${"b".repeat(32)}.jpg`;
    // Final save carries BOTH the new logo and the toggled switch.
    expect(bodies[1]).toEqual({
      logoUrl,
      coverUrl: "https://example.com/cover.jpg",
      showCover: false,
    });
    expect(await screen.findByText(/Cover picture is hidden/)).toBeTruthy();
  });
});

describe("media review: branding queue rollback and busy", () => {
  it("a failed logo save is not carried by the next cover toggle; retry still sends it", async () => {
    fx.brandingFailures = 1;
    const { container } = wrap(<StorePage embedded />);
    expect((await screen.findAllByText(/Save by themselves — no Save button/)).length).toBeGreaterThan(0);
    openPictures();
    const logoInput = container.querySelector("#logoUpload") as HTMLInputElement;
    fireEvent.change(logoInput, {
      target: { files: [new File(["x"], "logo.jpg", { type: "image/jpeg" })] },
    });
    // Failed auto-save: retry appears (queue idle, picture dirty).
    expect(await screen.findByRole("button", { name: /Try saving pictures again/ }))
      .toBeInTheDocument();

    const coverSwitch = await screen.findByRole("switch", {
      name: /Show cover picture at the top/,
    });
    fireEvent.click(coverSwitch);
    await waitFor(() =>
      expect(fx.calls.filter((c) => c.path === "/store/branding")).toHaveLength(2),
    );
    const bodies = fx.calls
      .filter((c) => c.path === "/store/branding")
      .map((c) => c.body as { logoUrl: string | null; coverUrl: string | null; showCover?: boolean });
    // Toggle save carries the SAVED logo (none), not the failed one.
    expect(bodies[1]).toEqual({
      logoUrl: null,
      coverUrl: "https://example.com/cover.jpg",
      showCover: false,
    });
    expect(await screen.findByText(/Cover picture is hidden/)).toBeTruthy();

    // The form still shows the failed logo; explicit retry sends it.
    fireEvent.click(screen.getByRole("button", { name: /Try saving pictures again/ }));
    await waitFor(() =>
      expect(fx.calls.filter((c) => c.path === "/store/branding")).toHaveLength(3),
    );
    const retry = fx.calls.filter((c) => c.path === "/store/branding")[2]!
      .body as { logoUrl: string | null; showCover?: boolean };
    expect(retry.logoUrl).toBe(`/media/files/${"a".repeat(32)}/${"b".repeat(32)}.jpg`);
    expect(retry.showCover).toBe(false);
  });

  it("while a picture save is in flight there is no retry button, only Saving", async () => {
    let release!: () => void;
    fx.brandingGate = new Promise<void>((res) => { release = res; });
    const { container } = wrap(<StorePage embedded />);
    expect((await screen.findAllByText(/Save by themselves — no Save button/)).length).toBeGreaterThan(0);
    openPictures();
    const logoInput = container.querySelector("#logoUpload") as HTMLInputElement;
    fireEvent.change(logoInput, {
      target: { files: [new File(["x"], "logo.jpg", { type: "image/jpeg" })] },
    });
    await waitFor(() =>
      expect(fx.calls.filter((c) => c.path === "/store/branding")).toHaveLength(1),
    );
    expect(screen.queryByRole("button", { name: /Try saving pictures again/ })).toBeNull();
    expect(screen.getAllByText(/Saving/).length).toBeGreaterThan(0);
    fx.brandingGate = null;
    release();
    expect(await screen.findByText(/Pictures saved/)).toBeTruthy();
  });
});

describe("centralized media: logo/cover image-link import", () => {
  it("profile dirty + pending logo link disables Save details until used or cleared", async () => {
    wrap(<StorePage embedded />);
    expect((await screen.findAllByText(/Save by themselves — no Save button/)).length).toBeGreaterThan(0);
    openPictures();
    expect(screen.queryByRole("button", { name: /Save details/ })).toBeNull();
    // Make the profile dirty: the save bar appears.
    fireEvent.change(screen.getByLabelText(/Short line/), {
      target: { value: "Best burgers in town" },
    });
    const saveProfile = await screen.findByRole("button", { name: /Save details/ });
    await waitFor(() => expect(saveProfile).not.toBeDisabled());
    // Two link sources now: logo and cover.
    const linkRadios = screen.getAllByRole("radio", { name: /Image link/ });
    expect(linkRadios).toHaveLength(2);
    fireEvent.click(linkRadios[0]!);
    fireEvent.change(screen.getByLabelText(/Paste image link/), {
      target: { value: "https://example.com/my-logo.png" },
    });
    // Dirty profile + pending link: Save is paused, banner says so.
    expect(await screen.findByText(/Save details is paused until then/))
      .toBeInTheDocument();
    expect(saveProfile).toBeDisabled();
    expect(fx.calls.some((c) => c.path === "/store/branding")).toBe(false);
    // Clearing the link un-pauses Save (profile is still dirty).
    fireEvent.change(screen.getByLabelText(/Paste image link/), {
      target: { value: "" },
    });
    await waitFor(() => expect(saveProfile).not.toBeDisabled());
    expect(screen.queryByText(/Save details is paused until then/)).toBeNull();
    fireEvent.change(screen.getByLabelText(/Paste image link/), {
      target: { value: "https://example.com/my-logo.png" },
    });
    expect(await screen.findByText(/Save details is paused until then/))
      .toBeInTheDocument();
    expect(saveProfile).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: "Use this image" }));
    await waitFor(() =>
      expect(fx.calls.some((c) => c.path === "/media/import-url")).toBe(true));
    const importCall = fx.calls.find((c) => c.path === "/media/import-url")!;
    expect(importCall.body).toMatchObject({
      url: "https://example.com/my-logo.png", purpose: "store-logo",
      descriptiveName: "My Shop logo",
    });
    // Branding saves the STORED copy, never the external link.
    await waitFor(() =>
      expect(fx.calls.some((c) => c.path === "/store/branding")).toBe(true));
    const branding = fx.calls.find((c) => c.path === "/store/branding")!
      .body as { logoUrl: string | null; coverUrl: string | null };
    expect(branding.logoUrl).toBe(`/media/files/${"a".repeat(32)}/${"c".repeat(32)}.jpg`);
    // Status line + success note both say it.
    expect((await screen.findAllByText(/Pictures saved/)).length)
      .toBeGreaterThanOrEqual(1);
    expect(screen.queryByText(/Save details is paused until then/)).toBeNull();
  });

  it("failed cover import keeps the previous cover and saves nothing", async () => {
    fx.importFailures = 1;
    wrap(<StorePage embedded />);
    expect((await screen.findAllByText(/Save by themselves — no Save button/)).length).toBeGreaterThan(0);
    openPictures();
    const linkRadios = screen.getAllByRole("radio", { name: /Image link/ });
    fireEvent.click(linkRadios[1]!);
    fireEvent.change(screen.getByLabelText(/Paste image link/), {
      target: { value: "https://example.com/new-cover.jpg" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Use this image" }));
    expect(await screen.findByText(/not a JPG, PNG or WebP picture/)).toBeInTheDocument();
    expect(screen.getByText(/Your current photo is still in use/)).toBeInTheDocument();
    expect(fx.calls.some((c) => c.path === "/store/branding")).toBe(false);
    // Previous (legacy linked) cover still previews.
    expect(screen.getByText(/Linked picture/)).toBeInTheDocument();
  });
});

describe("fix cycle 2: other-picture autosave queues while a link is pending", () => {
  it("cover upload waits for the pending logo link, then both save together", async () => {
    const { container } = wrap(<StorePage embedded />);
    expect((await screen.findAllByText(/Save by themselves — no Save button/)).length).toBeGreaterThan(0);
    openPictures();
    // Paste a logo link but do not use it yet.
    const linkRadios = screen.getAllByRole("radio", { name: /Image link/ });
    fireEvent.click(linkRadios[0]!);
    fireEvent.change(screen.getByLabelText(/Paste image link/), {
      target: { value: "https://example.com/my-logo.png" },
    });
    expect(await screen.findByText(/Save details is paused until then/))
      .toBeInTheDocument();
    // Upload the OTHER picture (cover): it must queue, not autosave
    // the old logo, and not be lost.
    const coverInput = container.querySelector("#coverUpload") as HTMLInputElement;
    fireEvent.change(coverInput, {
      target: { files: [new File(["x"], "cover.jpg", { type: "image/jpeg" })] },
    });
    expect(await screen.findByText(/other picture is already uploaded and waiting/))
      .toBeInTheDocument();
    expect(screen.getByText(/it is not lost/)).toBeInTheDocument();
    expect(fx.calls.some((c) => c.path === "/store/branding")).toBe(false);
    // Use the logo link: one branding save carries BOTH pictures.
    fireEvent.click(screen.getByRole("button", { name: "Use this image" }));
    await waitFor(() =>
      expect(fx.calls.filter((c) => c.path === "/store/branding")).toHaveLength(1));
    const body = fx.calls.find((c) => c.path === "/store/branding")!
      .body as { logoUrl: string | null; coverUrl: string | null };
    expect(body.logoUrl).toBe(`/media/files/${"a".repeat(32)}/${"c".repeat(32)}.jpg`);
    expect(body.coverUrl).toBe(`/media/files/${"a".repeat(32)}/${"b".repeat(32)}.jpg`);
    expect((await screen.findAllByText(/Pictures saved/)).length)
      .toBeGreaterThanOrEqual(1);
  });

  it("clearing the pending link flushes the queued other picture", async () => {
    const { container } = wrap(<StorePage embedded />);
    expect((await screen.findAllByText(/Save by themselves — no Save button/)).length).toBeGreaterThan(0);
    openPictures();
    const linkRadios = screen.getAllByRole("radio", { name: /Image link/ });
    fireEvent.click(linkRadios[0]!);
    fireEvent.change(screen.getByLabelText(/Paste image link/), {
      target: { value: "https://example.com/my-logo.png" },
    });
    expect(await screen.findByText(/Save details is paused until then/))
      .toBeInTheDocument();
    const coverInput = container.querySelector("#coverUpload") as HTMLInputElement;
    fireEvent.change(coverInput, {
      target: { files: [new File(["x"], "cover.jpg", { type: "image/jpeg" })] },
    });
    expect(await screen.findByText(/already uploaded and waiting/)).toBeInTheDocument();
    expect(fx.calls.some((c) => c.path === "/store/branding")).toBe(false);
    fireEvent.change(screen.getByLabelText(/Paste image link/), {
      target: { value: "" },
    });
    await waitFor(() =>
      expect(fx.calls.filter((c) => c.path === "/store/branding")).toHaveLength(1));
    const body = fx.calls.find((c) => c.path === "/store/branding")!
      .body as { logoUrl: string | null; coverUrl: string | null };
    expect(body.logoUrl).toBeNull();
    expect(body.coverUrl).toBe(`/media/files/${"a".repeat(32)}/${"b".repeat(32)}.jpg`);
  });
});
