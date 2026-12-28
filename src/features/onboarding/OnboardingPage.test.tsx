import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import OnboardingPage from "./OnboardingPage";
import { ApiProblem } from "@/lib/api/problem";
import { setTenantSession } from "@/lib/auth/session";

// Mutable fake backend state, driven per-test.
const state = vi.hoisted(() => ({
  tenants: [] as unknown[],
  storeExists: false,
  stage: "create_business",
  emailConfirmed: true,
  storeError: null as Error | null,
  subscription: null as unknown,
  plans: null as unknown[] | null,
  branches: [] as Record<string, unknown>[],
  hoursWeekly: [] as unknown[],
  storePhone: "0300 1234567" as string | null,
  storeStatus: 0 as string | number,
  storeIsPublic: true,
  payments: [] as unknown[],
  products: [] as Record<string, unknown>[],
  menu: null as null | {
    isPublished: boolean;
    sections: Record<string, unknown>[];
    items: Record<string, unknown>[];
  },
  delivery: null as null | Record<string, unknown>,
  branchActivateError: null as Error | null,
  hoursError: false,
  menuError: false,
  publishError: false,
  productsDelayMs: 0,
  productsError: false,
  cityCoords: null as null | { lat: number; lng: number },
  citySearches: [] as string[],
  zones: [] as Record<string, unknown>[],
  zoneAllowance: { configured: true, unlimited: false, limit: 3, used: 0, overLimit: false } as Record<string, unknown>,
  slugTaken: false,
  storeCreateError: null as Error | null,
  ensureError: null as Error | null,
  ensureConflictOnce: false,
  variants: [] as Record<string, unknown>[],
  calls: [] as { path: string; method?: string; body?: Record<string, unknown> }[],
}));

vi.mock("@/lib/api/client", () => ({
  apiRequest: vi.fn(async (path: string, opts?: { method?: string; body?: Record<string, unknown> }) => {
    state.calls.push({ path, method: opts?.method, body: opts?.body });
    const body = opts?.body ?? {};
    if (path === "/tenants/me") {
      return state.tenants.map((t) => {
        const tenant = t as { id: string; name: string; isOwner?: boolean };
        return { tenantId: tenant.id, tenantName: tenant.name, isOwner: tenant.isOwner ?? true, isDefault: true };
      });
    }
    if (path === "/access/me") {
      return {
        isMember: true, isOwner: true, roles: ["Owner"], branches: [],
        permissions: [
          "store.view", "store.manage", "catalog.view", "catalog.manage",
          "orders.view", "orders.create", "orders.update", "kitchen.view",
          "kitchen.update", "tables.view", "tables.manage", "payments.confirm",
          "billing.view", "subscription.view", "tenants.members.read",
          "tenants.members.manage", "access.roles.read", "access.roles.manage",
          "access.assignments.read", "access.assignments.manage",
        ],
      };
    }
    if (path === "/onboarding/status") {
      return {
        stage: state.stage,
        emailConfirmed: state.emailConfirmed,
        preferredTenantId: null,
        tenants: state.tenants,
      };
    }
    if (path === "/onboarding/business" && opts?.method === "POST") {
      state.tenants = [{ id: "t1", name: body.name, status: "Active", isOwner: true }];
      return { tenantId: "t1", name: body.name, subscriptionStarted: false };
    }
    if (path === "/store" && opts?.method === "POST") {
      if (state.storeCreateError) throw state.storeCreateError;
      if (state.slugTaken && body.slug !== "khan-kitchen-2")
        throw new ApiProblem(409, "store.slug_taken", "That menu address is already taken. Try 'khan-kitchen-2'.");
      state.storeExists = true;
      return { id: "s1", name: body.name ?? "Shop", slug: body.slug ?? "shop", isPublic: true, businessType: null };
    }
    if (path === "/store/onboarding/ensure-store-with-main-branch" && opts?.method === "POST") {
      // J-02 backend contract: exactly-once store + main branch; an
      // existing branch comes back as-is, refusal creates nothing.
      if (state.ensureConflictOnce) {
        state.ensureConflictOnce = false;
        throw new ApiProblem(409, "store.concurrency_conflict", "Someone else just saved this. Try again.");
      }
      if (state.ensureError) throw state.ensureError;
      const existing = state.branches.find((b) => b.isMain) ?? state.branches[0];
      const mainBranch = existing ?? {
        id: "b1", name: body.branchName ?? "Main Branch", code: "main-branch", isMain: true,
        phone: null, whatsAppNumber: null, email: null, address: {},
        latitude: null, longitude: null, timezone: "Asia/Karachi",
        dineInEnabled: false, takeawayEnabled: false, whatsAppOrderingEnabled: false,
        status: 0,
      };
      if (!existing) state.branches = [mainBranch];
      state.storeExists = true;
      return {
        store: { id: "s1", name: body.name ?? "Shop", slug: body.slug ?? "shop", isPublic: true, status: 0 },
        mainBranch,
        storeCreated: false,
        branchCreated: !existing,
      };
    }
    if (path === "/store/profile") {
      if (typeof body.phone === "string") state.storePhone = body.phone;
      if (typeof body.isPublic === "boolean") state.storeIsPublic = body.isPublic;
      return {
        id: "s1", name: "Shop", slug: "shop", phone: state.storePhone,
        isPublic: state.storeIsPublic, status: state.storeStatus, businessType: null,
      };
    }
    if (path === "/tenants/t1" && opts?.method === "PUT") {
      state.tenants = [{ id: "t1", name: body.name, status: "Active", isOwner: true }];
      return { id: "t1", name: body.name };
    }
    if (path === "/store/reactivate") {
      state.storeStatus = 1;
      return { id: "s1", name: "Shop", slug: "shop", phone: state.storePhone, isPublic: state.storeIsPublic, status: 1, businessType: null };
    }
    if (path === "/store/activate") {
      state.storeStatus = 1;
      return { id: "s1", name: "Shop", slug: "shop", phone: state.storePhone, isPublic: state.storeIsPublic, status: 1, businessType: null };
    }
    if (path === "/store") {
      if (state.storeError) throw state.storeError;
      // The real backend answers 404 store.not_found when no store exists;
      // only that may be read as "no store yet".
      if (!state.storeExists) throw new ApiProblem(404, "store.not_found", "This tenant has no store yet.");
      return {
        id: "s1", name: "Shop", slug: "shop", phone: state.storePhone,
        whatsAppNumber: null, isPublic: state.storeIsPublic,
        status: state.storeStatus, defaultCurrency: "PKR", businessType: null,
      };
    }
    if (
      path.startsWith("/store/branches/") &&
      (path.endsWith("/activate") || path.endsWith("/reactivate"))
    ) {
      if (state.branchActivateError) throw state.branchActivateError;
      const id = path.split("/")[3];
      const branch = state.branches.find((b) => b.id === id);
      if (branch) branch.status = 1;
      return branch ?? {};
    }
    if (path.startsWith("/store/branches/") && path.endsWith("/hours")) {
      if (opts?.method === "PUT") return {};
      if (state.hoursError) throw new ApiProblem(500, "server.error", "Hours read failed.");
      return { timezone: "Asia/Karachi", weekly: state.hoursWeekly, specialDates: [] };
    }
    if (path.startsWith("/store/branches")) return { items: state.branches, totalCount: state.branches.length };
    if (path.startsWith("/delivery/branches/") && path.endsWith("/zones"))
      return {
        branchId: "b1", zones: state.zones, allowance: state.zoneAllowance,
        maxPolygonPoints: 100, maxZoneRadiusMeters: 100000,
      };
    if (path.startsWith("/delivery/branches/") && path.endsWith("/settings")) {
      if (opts?.method === "PUT") {
        state.delivery = { branchId: "b1", branchLatitude: 31.5, branchLongitude: 74.3, ...body };
        return state.delivery;
      }
      return state.delivery ?? {
        branchId: "b1", enabled: false, deliveryFeeAmount: 0, deliveryRadiusKm: null,
        deliveryAreaType: "radius", deliveryPolygon: null,
        branchLatitude: 31.5, branchLongitude: 74.3,
      };
    }
    if (path === "/catalog/menus/default") {
      if (state.menuError) throw new ApiProblem(500, "server.error", "Menu read failed.");
      if (!state.menu) throw new ApiProblem(404, "catalog.not_found", "No menu yet.");
      return { id: "menu1", name: "Main", isPublished: state.menu.isPublished, status: 1 };
    }
    if (path === "/catalog/menus/menu1") {
      return {
        menu: { id: "menu1", name: "Main", isPublished: state.menu?.isPublished ?? false, status: 1 },
        sections: state.menu?.sections ?? [],
        items: state.menu?.items ?? [],
        branchIds: [],
      };
    }
    if (path === "/catalog/menus/menu1/sections" && opts?.method === "POST") {
      // Backend contract: group names are case-insensitively unique.
      const taken = (state.menu?.sections ?? []).some(
        (sec) => String(sec.name).toLowerCase() === String(body.name).toLowerCase(),
      );
      if (taken)
        throw new ApiProblem(409, "catalog.section_name_taken", "A section with that name already exists on this menu.");
      const section = { id: `sec${(state.menu?.sections.length ?? 0) + 1}`, menuId: "menu1", name: body.name, displayOrder: body.displayOrder ?? 0, isActive: true };
      state.menu?.sections.push(section);
      return section;
    }
    if (path.startsWith("/catalog/menus/menu1/sections/") && path.endsWith("/activate")) {
      const id = path.split("/")[5];
      const section = state.menu?.sections.find((sec) => sec.id === id);
      if (section) section.isActive = true;
      return section ?? {};
    }
    if (path === "/catalog/menus/menu1/items" && opts?.method === "POST") {
      // Backend contract (owner rule 2026-12-16): no group, no placement.
      if (body.sectionId == null)
        throw new ApiProblem(400, "catalog.validation", "Pick a group for this food, or make a new group.");
      const item = { id: `item${(state.menu?.items.length ?? 0) + 1}`, menuId: "menu1", ...body };
      state.menu?.items.push(item);
      return item;
    }
    if (path.startsWith("/catalog/menus/menu1/items/") && opts?.method === "PUT") {
      const id = path.split("/")[5];
      const item = state.menu?.items.find((i) => i.id === id);
      if (item) Object.assign(item, body);
      return item ?? {};
    }
    if (path === "/catalog/menus/menu1/publish") {
      if (state.publishError)
        throw new ApiProblem(500, "server.error", "Putting the menu live failed.");
      if (state.menu) state.menu.isPublished = true;
      return { id: "menu1", name: "Main", isPublished: true, status: 1 };
    }
    if (path === "/catalog/first-food" && opts?.method === "POST") {
      // OB-08 composite: ensure group by name, create product, place it.
      if (!state.menu) state.menu = { isPublished: false, sections: [], items: [] };
      let section = state.menu.sections.find(
        (sec) => String(sec.name).toLowerCase() === String(body.sectionName).toLowerCase(),
      );
      if (!section) {
        section = {
          id: `sec${state.menu.sections.length + 1}`, menuId: "menu1",
          name: body.sectionName, displayOrder: state.menu.sections.length, isActive: true,
        };
        state.menu.sections.push(section);
      }
      const product = {
        id: `p${state.products.length + 1}`, name: body.productName,
        basePrice: body.price, isActive: true, currency: "PKR",
      };
      state.products.push(product);
      const item = {
        id: `item${state.menu.items.length + 1}`, menuId: "menu1",
        productId: product.id, sectionId: section.id,
        dineIn: body.dineIn, takeaway: body.takeaway,
        whatsAppOrdering: body.whatsAppOrdering, delivery: body.delivery,
      };
      state.menu.items.push(item);
      return { menuId: "menu1", section, product, item, replayed: false };
    }
    if (/^\/catalog\/products\/[^/]+\/detail$/.test(path)) {
      const id = path.split("/")[3];
      return {
        product: state.products.find((prod) => prod.id === id) ?? { id },
        variants: state.variants.filter((v) => v.productId === id),
        modifierGroups: [],
      };
    }
    if (/^\/catalog\/products\/[^/]+\/variants$/.test(path) && opts?.method === "POST") {
      const variant = { id: `v${state.variants.length + 1}`, productId: path.split("/")[3], isActive: true, ...body };
      state.variants.push(variant);
      return variant;
    }
    if (/^\/catalog\/products\/[^/]+\/variants\/[^/]+$/.test(path) && opts?.method === "PUT") {
      const id = path.split("/")[5];
      const variant = state.variants.find((v) => v.id === id);
      if (variant) Object.assign(variant, body);
      return variant ?? { id, ...body };
    }
    if (path.startsWith("/catalog/products") && opts?.method === "POST") {
      // F-01 backend contract: no group, no create; placement atomic.
      if (body.sectionId == null)
        throw new ApiProblem(400, "catalog.validation", "Pick a group for this food, or make a new group.");
      const product = { id: `p${state.products.length + 1}`, ...body, isActive: true, currency: "PKR" };
      state.products.push(product);
      state.menu?.items.push({
        id: `item${state.menu.items.length + 1}`, menuId: "menu1",
        productId: product.id, sectionId: body.sectionId, displayOrder: 0,
        price: null, description: null, isAvailable: true,
        dineIn: true, takeaway: true, whatsAppOrdering: true, delivery: true,
      });
      return product;
    }
    if (path.startsWith("/catalog/products/") && opts?.method === "PUT") {
      const id = path.split("/")[3];
      const product = state.products.find((prod) => prod.id === id);
      if (product) Object.assign(product, body);
      return product ?? { id, ...body };
    }
    if (path.startsWith("/catalog/products")) {
      if (state.productsError)
        throw new ApiProblem(500, "server.error", "Products read failed.");
      if (state.productsDelayMs > 0)
        await new Promise((resolve) => setTimeout(resolve, state.productsDelayMs));
      return { items: state.products, totalCount: state.products.length };
    }
    if (path === "/subscription/current") {
      if (!state.subscription)
        throw new ApiProblem(404, "subscription.not_found", "No current subscription was found.");
      return state.subscription;
    }
    if (path.startsWith("/subscription/payments")) {
      return { items: state.payments, totalCount: state.payments.length };
    }
    if (path.startsWith("/subscription/plans")) {
      if (state.plans) return { items: state.plans, totalCount: state.plans.length };
      return {
        items: [
          {
            id: "plan1",
            code: "STARTER",
            name: "Starter",
            monthlyPrice: 1500,
            annualPrice: 15000,
            currency: "PKR",
            trialDays: 14,
            recommended: true,
            publishedVersionId: "ver1",
            entitlements: [
              { featureKey: "store.max_branches", numericValue: 1 },
              { featureKey: "store.digital_menu", booleanValue: true },
              { featureKey: "ordering.takeaway", booleanValue: true },
              { featureKey: "ordering.delivery", booleanValue: true },
            ],
          },
        ],
        totalCount: 1,
      };
    }
    throw new Error(`unexpected ${path}`);
  }),
}));

// Step 5 map (UX-006): the shared MapEditorDialog is stubbed here —
// its own test file proves search / Locate me / denied-permission /
// manual tap. This file proves the onboarding wiring: typed-city
// centring, pin adoption, and that no pin means no branch create.
vi.mock("@/components/shared/map-editor", () => ({
  MapEditorDialog: (props: {
    open: boolean;
    initialCenter?: { lat: number; lng: number } | null;
    initial?: { point?: { lat: number; lng: number } | null };
    onClose: () => void;
    onSave?: (r: { kind: "location"; latitude: number; longitude: number }) => void;
  }) =>
    props.open ? (
      <div>
        <p>Map editor stub</p>
        <p>
          centre:{" "}
          {props.initialCenter
            ? `${props.initialCenter.lat},${props.initialCenter.lng}`
            : "none"}
        </p>
        <p>
          pin:{" "}
          {props.initial?.point
            ? `${props.initial.point.lat},${props.initial.point.lng}`
            : "none"}
        </p>
        <button
          type="button"
          onClick={() => {
            props.onSave?.({ kind: "location", latitude: 31.52, longitude: 74.36 });
            props.onClose();
          }}
        >
          Use this pin
        </button>
        <button type="button" onClick={props.onClose}>
          Close map
        </button>
      </div>
    ) : null,
}));

vi.mock("@/lib/geocoding", () => ({
  GEOCODING_MIN_QUERY: 3,
  GEOCODING_MAX_RESULTS: 5,
  GEOCODING_DEBOUNCE_MS: 600,
  isDebouncedGeocodingEnabled: () => false,
  parseGeocodeResults: () => [],
  searchPlaces: vi.fn(async (q: string) => {
    state.citySearches.push(q);
    return state.cityCoords ? [{ label: q, coords: state.cityCoords }] : [];
  }),
}));

function renderWizard() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <OnboardingPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

function resetWizardState() {
    // MVP-03: the device-local draft must not leak between tests.
    localStorage.clear();
    state.tenants = [];
    state.storeExists = false;
    state.stage = "create_business";
    state.emailConfirmed = true;
    state.storeError = null;
    state.subscription = null;
    state.plans = null;
    state.branches = [];
    state.hoursWeekly = [];
    state.storePhone = "0300 1234567";
    state.storeStatus = 0;
    state.storeIsPublic = true;
    state.payments = [];
    state.products = [];
    state.menu = null;
    state.delivery = null;
    state.branchActivateError = null;
    state.hoursError = false;
    state.menuError = false;
    state.publishError = false;
    state.productsDelayMs = 0;
    state.productsError = false;
    state.cityCoords = null;
    state.citySearches = [];
    state.zones = [];
    state.zoneAllowance = { configured: true, unlimited: false, limit: 3, used: 0, overLimit: false };
    state.slugTaken = false;
    state.storeCreateError = null;
    state.ensureError = null;
    state.ensureConflictOnce = false;
    state.variants = [];
    state.calls = [];
    // The wizard runs signed-in; tenant-scoped reads wait for a scoped
    // token (tenant_id claim), so the harness signs in scoped.
    const payload = btoa(JSON.stringify({ tenant_id: "t1" }));
    setTenantSession({
      accessToken: `x.${payload}.y`,
      user: { id: "u1", email: "a@b.c", emailConfirmed: true },
    });
}

describe("onboarding wizard resume", () => {
  beforeEach(resetWizardState);

  it("starts at step 1 (your shop, merged) when the user has no business yet", async () => {
    renderWizard();
    expect(await screen.findByText("Let's set up your shop")).toBeInTheDocument();
    expect(screen.getByText(/Step 1 of 8/)).toBeInTheDocument();
    expect(screen.getByLabelText(/Shop name/)).toBeInTheDocument();
    expect(screen.getByLabelText(/Business name/)).toBeInTheDocument();
  });


  it("D1: business name visibly mirrors shop name until edited directly", async () => {
    renderWizard();
    const shop = await screen.findByLabelText(/Shop name/);
    const business = screen.getByLabelText(/Business name/);
    expect(business).toHaveValue("");
    fireEvent.change(shop, { target: { value: "Karahi House" } });
    // Helper says "we filled it in for you" — the box must show it.
    expect(business).toHaveValue("Karahi House");
    fireEvent.change(shop, { target: { value: "Karahi House DHA" } });
    expect(business).toHaveValue("Karahi House DHA");
    // Editing the business name directly stops the mirror.
    fireEvent.change(business, { target: { value: "Khan Foods" } });
    fireEvent.change(shop, { target: { value: "Karahi House Clifton" } });
    expect(business).toHaveValue("Khan Foods");
    expect(
      screen.getByText(/If you leave it blank, we will use your shop name/),
    ).toBeInTheDocument();
  });

  it("resumes at step 1 (your shop) when the business exists but no store does", async () => {
    state.tenants = [{ id: "t1", name: "Khan Foods", status: "Active", isOwner: true }];
    renderWizard();
    expect(await screen.findByText("Let's set up your shop", { selector: "h1" })).toBeInTheDocument();
    expect(screen.getByText(/Step 1 of 8/)).toBeInTheDocument();
    // Shop name prefilled from the saved business name (D4a), and the
    // menu address is an approve-a-suggestion sentence (D4b).
    await waitFor(() => expect(screen.getByLabelText(/Shop name/)).toHaveValue("Khan Foods"));
    expect(screen.getByText(/Your menu address will be/)).toBeInTheDocument();
    expect(screen.getByText(/\/s\/khan-foods/)).toBeInTheDocument();
  });

  it("kind of business is optional: Continue works blank, nothing invented (2026-12-13)", async () => {
    state.tenants = [{ id: "t1", name: "Khan Foods", status: "Active", isOwner: true }];
    renderWizard();
    expect(await screen.findByText("Let's set up your shop", { selector: "h1" })).toBeInTheDocument();
    expect(screen.getByLabelText(/Kind of business/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/Shop name/), {
      target: { value: "Khan Kitchen" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(
      await screen.findByText("How can customers reach you?", { selector: "h1" }),
    ).toBeInTheDocument();
    // Store created; no profile save inventing a business type.
    expect(state.calls.some((c) => c.path === "/store" && c.method === "POST")).toBe(true);
    expect(state.calls.some((c) => c.path === "/store/profile")).toBe(false);
  });

  it("resumes at the plan step (3) when the store exists but no plan is chosen (D-146F)", async () => {
    state.tenants = [{ id: "t1", name: "Khan Foods", status: "Active", isOwner: true }];
    state.storeExists = true;
    renderWizard();
    expect(await screen.findByText("Choose your plan", { selector: "h1" }, { timeout: 5000 })).toBeInTheDocument();
    expect(screen.getByText(/Step 3 of 8/)).toBeInTheDocument();
    expect(await screen.findByText(/Starter/)).toBeInTheDocument();
    expect(screen.getByText(/start free for 14 days/)).toBeInTheDocument();
    // Continue stays disabled until a plan is chosen and entitled.
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled();
  });

  it("trial is opt-in: untouched box sends startTrial false (D-146F)", async () => {
    state.tenants = [{ id: "t1", name: "Khan Foods", status: "Active", isOwner: true }];
    state.storeExists = true;
    renderWizard();
    expect(await screen.findByText("Choose your plan", { selector: "h1" }, { timeout: 5000 })).toBeInTheDocument();
    fireEvent.click(await screen.findByRole("radio", { name: /Starter/ }));
    const box = await screen.findByLabelText(/Start my free 14-day trial now/);
    expect(box).not.toBeChecked();
    fireEvent.click(screen.getByRole("button", { name: "Choose Starter" }));
    // D1: unticked trial is confirmed first — nothing is chosen yet.
    expect(
      await screen.findByText(/You have not ticked the free trial/),
    ).toBeInTheDocument();
    expect(
      state.calls.some((c) => c.path === "/subscription/plans" && c.method === "POST"),
    ).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Continue without trial" }));
    await waitFor(() =>
      expect(
        state.calls.some(
          (c) =>
            c.path === "/subscription/plans" &&
            c.method === "POST" &&
            c.body?.startTrial === false,
        ),
      ).toBe(true),
    );
  });

  it("D1: way back from the unticked-trial confirm ticks the box, chooses nothing yet", async () => {
    state.tenants = [{ id: "t1", name: "Khan Foods", status: "Active", isOwner: true }];
    state.storeExists = true;
    renderWizard();
    expect(await screen.findByText("Choose your plan", { selector: "h1" }, { timeout: 5000 })).toBeInTheDocument();
    fireEvent.click(await screen.findByRole("radio", { name: /Starter/ }));
    const box = await screen.findByLabelText(/Start my free 14-day trial now/);
    expect(box).not.toBeChecked();
    fireEvent.click(screen.getByRole("button", { name: "Choose Starter" }));
    fireEvent.click(
      await screen.findByRole("button", { name: /Go back — tick the free trial/ }),
    );
    await waitFor(() => expect(box).toBeChecked());
    expect(
      state.calls.some((c) => c.path === "/subscription/plans" && c.method === "POST"),
    ).toBe(false);
  });

  it("D1: pending after unticked trial says the trial exists but was not ticked", async () => {
    state.tenants = [{ id: "t1", name: "Khan Foods", status: "Active", isOwner: true }];
    state.storeExists = true;
    // Pending on Starter (trialDays 14 in the catalogue fixture),
    // trial never ticked and never used before.
    state.subscription = { id: "sub1", planId: "plan1", planName: "Starter", status: 0, entitlements: [] };
    renderWizard();
    expect(
      await screen.findByText(/has a free 14-day trial, but it was not ticked/),
    ).toBeInTheDocument();
    expect(screen.queryByText(/This plan has no free trial/)).not.toBeInTheDocument();
    expect(screen.queryByText(/tick below to start free/)).not.toBeInTheDocument();
  });

  it("Rs 0 plan with no trial never says the shop opens after payment (BILL-12 P2)", async () => {
    state.tenants = [{ id: "t1", name: "Khan Foods", status: "Active", isOwner: true }];
    state.storeExists = true;
    state.plans = [
      {
        id: "plan-zero", code: "ZERO", name: "ZeroPrice", monthlyPrice: 0, annualPrice: 0,
        currency: "PKR", trialDays: 0, recommended: false, publishedVersionId: "ver-zero",
        entitlements: [], commissionRatePercent: 3,
      },
    ];
    renderWizard();
    expect(await screen.findByText("Choose your plan", { selector: "h1" }, { timeout: 5000 })).toBeInTheDocument();
    expect(
      await screen.findByText(/No free trial and no plan price, so no payment is due for the plan\./),
    ).toBeInTheDocument();
    expect(screen.queryByText(/opens after your first payment is confirmed/)).not.toBeInTheDocument();
  });

  it("trial + commission rate states commission counts during the trial (BILL-12 P2)", async () => {
    state.tenants = [{ id: "t1", name: "Khan Foods", status: "Active", isOwner: true }];
    state.storeExists = true;
    state.plans = [
      {
        id: "plan-trial", code: "TRIAL", name: "TrialRate", monthlyPrice: 1500, annualPrice: 15000,
        currency: "PKR", trialDays: 14, recommended: false, publishedVersionId: "ver-trial",
        entitlements: [], commissionRatePercent: 3,
      },
      {
        id: "plan-free", code: "FREE", name: "TrialFree", monthlyPrice: 0, annualPrice: 0,
        currency: "PKR", trialDays: 14, recommended: false, publishedVersionId: "ver-free",
        entitlements: [], commissionRatePercent: 0,
      },
    ];
    renderWizard();
    expect(await screen.findByText("Choose your plan", { selector: "h1" }, { timeout: 5000 })).toBeInTheDocument();
    // Exactly one trial-accrual sentence: the rate-above-0 plan only,
    // never the explicit-0% plan.
    const sentences = await screen.findAllByText(
      /Commission is still counted on completed orders during the free trial and billed later — you do not pay it now\./,
    );
    expect(sentences).toHaveLength(1);
    expect(
      screen.getByText(
        /No commission on this plan, unless Dastarkhwan sets a special rate for your shop or a branch\./,
      ),
    ).toBeInTheDocument();
  });

  it("pending (unpaid) plan: no plan-change offer the backend would refuse", async () => {
    state.tenants = [{ id: "t1", name: "Khan Foods", status: "Active", isOwner: true }];
    state.storeExists = true;
    // Pending=0: chosen, no trial, unpaid. plan-change accepts only
    // Active/Trialing/PastDue, and choosing a new plan refuses while a
    // subscription exists — the step must say pay, not offer a swap.
    state.subscription = { id: "sub1", planId: "other", planName: "Growth", status: 0, entitlements: [] };
    renderWizard();
    expect(await screen.findByText(/payment is still needed/)).toBeInTheDocument();
    const starter = await screen.findByRole("radio", { name: /Starter/ });
    fireEvent.click(starter);
    expect(screen.queryByRole("button", { name: /Change to Starter/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Choose Starter/ })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled();
  });

  it("shows the verify-email screen (with resend) when the email is unconfirmed", async () => {
    state.stage = "verify_email";
    state.emailConfirmed = false;
    renderWizard();
    expect(await screen.findByText("Please confirm your email first")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Send the email again" })).toBeInTheDocument();
    expect(screen.queryByText(/Step 1 of 8/)).not.toBeInTheDocument();
  });

  it("does not push a staff member (non-owner) into owner setup steps", async () => {
    state.tenants = [{ id: "t1", name: "Khan Foods", status: "Active", isOwner: false }];
    renderWizard();
    expect(await screen.findByText(/You are part of Khan Foods/)).toBeInTheDocument();
    expect(screen.queryByText(/Step 1 of 8/)).not.toBeInTheDocument();
  });

  it("treats a non-404 store error as an error, not as 'no store yet'", async () => {
    state.tenants = [{ id: "t1", name: "Khan Foods", status: "Active", isOwner: true }];
    state.storeError = new ApiProblem(403, "access.scope_required", "A tenant scope is required.");
    renderWizard();
    expect(await screen.findByText("We could not load your shop. Please try again.")).toBeInTheDocument();
    expect(screen.queryByText(/Step 1 of 8/)).not.toBeInTheDocument();
  });

  // Live-found: leaving at the ways step with channels never saved resumed at
  // the first-food step (branch row exists) and finish was refused store.incomplete.
  function savedBranch(extra: Record<string, unknown> = {}) {
    return {
      id: "b1", name: "Main Branch", code: "main", isMain: true,
      address: { province: "Punjab", district: "Lahore", city: "Lahore", street: "Main Road" },
      latitude: 31.5, longitude: 74.3, timezone: "Asia/Karachi",
      dineInEnabled: false, takeawayEnabled: false,
      whatsAppOrderingEnabled: false,
      status: "Draft",
      ...extra,
    };
  }
  function entitledSetup() {
    state.tenants = [{ id: "t1", name: "Khan Foods", status: "Active", isOwner: true }];
    state.storeExists = true;
    // Trialing (1) = entitled, so resume goes past the plan step.
    state.subscription = { id: "sub1", planId: "plan1", planName: "Starter", status: 1, entitlements: [] };
    state.hoursWeekly = [0, 1, 2, 3, 4, 5, 6].map((day) => ({
      day, intervals: [{ opensAt: "09:00:00", closesAt: "23:00:00" }],
    }));
  }

  it("re-entry with channels never saved resumes at step 6 (ordering ways)", async () => {
    entitledSetup();
    state.branches = [savedBranch()];
    renderWizard();
    expect(await screen.findByText("How can customers order?", { selector: "h1" })).toBeInTheDocument();
    expect(screen.getByText(/Step 6 of 8/)).toBeInTheDocument();
  });

  it("re-entry with hours never saved resumes at step 5 (opening hours)", async () => {
    entitledSetup();
    state.branches = [savedBranch({ takeawayEnabled: true })];
    state.hoursWeekly = [0, 1, 2, 3, 4, 5, 6].map((day) => ({ day, intervals: [] }));
    renderWizard();
    expect(await screen.findByText("Opening hours", { selector: "h1" })).toBeInTheDocument();
    expect(screen.getByText(/Step 5 of 8/)).toBeInTheDocument();
  });

  // --- A1/A2/A3 round (UX-001..005, UX-008, UX-038 partial) ---

  async function addAndFinish() {
    const btn = await screen.findByRole("button", { name: "Add and continue" });
    await waitFor(() => expect(btn).not.toBeDisabled());
    fireEvent.click(btn);
  }

  function completeBranchSetup() {
    entitledSetup();
    state.branches = [savedBranch({ takeawayEnabled: true })];
    state.menu = { isPublished: false, sections: [], items: [] };
  }

  it("scenario 1/2: new owner saves business + shop on one screen, lands on contacts", async () => {
    renderWizard();
    fireEvent.change(await screen.findByLabelText(/Business name/), {
      target: { value: "Khan Foods" },
    });
    // Shop name followed the business name (D4a prefill).
    expect(screen.getByLabelText(/Shop name/)).toHaveValue("Khan Foods");
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(await screen.findByText("How can customers reach you?", { selector: "h1" })).toBeInTheDocument();
    expect(state.calls.some((c) => c.path === "/onboarding/business" && c.method === "POST")).toBe(true);
    expect(state.calls.some((c) => c.path === "/store" && c.method === "POST")).toBe(true);
  });

  it("scenario 3: contacts resume before plan — leaving after step 1 never skips step 2 (UX-004)", async () => {
    state.tenants = [{ id: "t1", name: "Khan Foods", status: "Active", isOwner: true }];
    state.storeExists = true;
    state.storePhone = null;
    // No plan either: contacts still come first.
    renderWizard();
    expect(await screen.findByText("How can customers reach you?", { selector: "h1" })).toBeInTheDocument();
    expect(screen.getByText(/Step 2 of 8/)).toBeInTheDocument();
  });

  it("scenario 6: submitted payment is never described as unpaid (UX-005)", async () => {
    state.tenants = [{ id: "t1", name: "Khan Foods", status: "Active", isOwner: true }];
    state.storeExists = true;
    state.subscription = { id: "sub1", planId: "other", planName: "Growth", status: 0, entitlements: [] };
    state.payments = [
      {
        id: "pay1", invoiceId: "inv1", amount: 1750, currency: "PKR",
        method: "BankTransfer", reference: "REF-9", status: "PendingReview",
        paidAtUtc: "2026-12-17T00:00:00Z", submittedAtUtc: "2026-12-17T00:00:00Z",
      },
    ];
    renderWizard();
    expect(await screen.findByText("Payment waiting for checking")).toBeInTheDocument();
    expect(screen.getByText(/1,750/)).toBeInTheDocument();
    expect(screen.getByText(/REF-9/)).toBeInTheDocument();
    expect(screen.queryByText(/payment is still needed/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "See how to pay" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Check again" })).toBeInTheDocument();
  });

  it("A1: step 7 first try — group prefilled, section created, sectionId + Step 6 flags sent, menu live", async () => {
    completeBranchSetup();
    renderWizard();
    expect(await screen.findByText("Add your first food item", { selector: "h1" })).toBeInTheDocument();
    expect(screen.getByLabelText(/^Group/)).toHaveValue("Menu");
    fireEvent.change(screen.getByLabelText(/Item name/), { target: { value: "Chicken Burger" } });
    fireEvent.change(screen.getByLabelText(/Price/), { target: { value: "450" } });
    await addAndFinish();
    // Lands on step 8, honestly not ready and NOT auto-opened.
    expect(await screen.findByText("Your shop is set up, but not open yet")).toBeInTheDocument();
    expect(screen.queryByText("Your restaurant is ready!")).not.toBeInTheDocument();
    expect(state.calls.some((c) => c.path.endsWith("/activate"))).toBe(false);
    // OB-08: one idempotent composite call — group name is mandatory
    // (category-mandatory by construction), flags follow Step 7
    // (takeaway only in this fixture), key present for safe retry.
    const firstFoodCall = state.calls.find((c) => c.path === "/catalog/first-food");
    expect(firstFoodCall?.body).toMatchObject({
      sectionName: "Menu",
      productName: "Chicken Burger",
      price: 450,
      takeaway: true,
      dineIn: false,
      whatsAppOrdering: false,
      delivery: false,
    });
    expect(String(firstFoodCall?.body?.idempotencyKey ?? "").length).toBeGreaterThan(0);
    expect(state.menu?.items[0]).toMatchObject({ sectionId: "sec1" });
    expect(state.calls.some((c) => c.path === "/catalog/menus/menu1/publish")).toBe(true);
    // Explicit Open tap, only now that every other leg passes.
    fireEvent.click(screen.getByRole("button", { name: "Open my shop" }));
    expect(await screen.findByText("Your restaurant is ready!")).toBeInTheDocument();
    expect(state.calls.some((c) => c.path === "/store/branches/b1/activate")).toBe(true);
    expect(state.calls.some((c) => c.path === "/store/activate")).toBe(true);
  });

  it("A1: existing group is reused by name, not recreated", async () => {
    completeBranchSetup();
    state.menu = {
      isPublished: false,
      sections: [{ id: "sec9", menuId: "menu1", name: "Burgers", displayOrder: 0, isActive: true }],
      items: [],
    };
    renderWizard();
    // Prefill lands in an effect after the menu read; wait for it.
    await waitFor(async () =>
      expect(await screen.findByLabelText(/^Group/)).toHaveValue("Burgers"),
    );
    fireEvent.change(screen.getByLabelText(/Item name/), { target: { value: "Zinger" } });
    fireEvent.change(screen.getByLabelText(/Price/), { target: { value: "550" } });
    await addAndFinish();
    expect(await screen.findByText("Your shop is set up, but not open yet")).toBeInTheDocument();
    expect(state.calls.some((c) => c.path === "/catalog/menus/menu1/sections" && c.method === "POST")).toBe(false);
    const firstFoodCall = state.calls.find((c) => c.path === "/catalog/first-food");
    expect(firstFoodCall?.body).toMatchObject({ sectionName: "Burgers" });
    expect(state.menu?.items[0]).toMatchObject({ sectionId: "sec9" });
  });

  it("A1/scenario 10: reload after the food was created reuses it — no duplicate", async () => {
    completeBranchSetup();
    state.products = [
      { id: "p-old", name: "Chicken Burger", basePrice: 450, isActive: true, isDeal: false, currency: "PKR" },
    ];
    renderWizard();
    expect(await screen.findByText(/found the food you started last time/)).toBeInTheDocument();
    expect(screen.getByLabelText(/Item name/)).toHaveValue("Chicken Burger");
    expect(screen.getByLabelText(/Price/)).toHaveValue(450);
    await addAndFinish();
    expect(await screen.findByText("Your shop is set up, but not open yet")).toBeInTheDocument();
    expect(state.calls.some((c) => c.path === "/catalog/products" && c.method === "POST")).toBe(false);
    const itemCall = state.calls.find((c) => c.path === "/catalog/menus/menu1/items");
    expect(itemCall?.body).toMatchObject({ productId: "p-old", sectionId: "sec1" });
  });

  it("A2: Skip never declares ready or opens — menu leg names the fixing step", async () => {
    completeBranchSetup();
    renderWizard();
    fireEvent.click(await screen.findByRole("button", { name: "Skip for now" }));
    expect(await screen.findByText("Your shop is set up, but not open yet")).toBeInTheDocument();
    expect(screen.queryByText("Your restaurant is ready!")).not.toBeInTheDocument();
    expect(screen.getByText(/menu has no food on it yet/)).toBeInTheDocument();
    // No Open tap while the menu leg fails, and nothing auto-opened.
    expect(screen.queryByRole("button", { name: "Open my shop" })).not.toBeInTheDocument();
    expect(state.calls.some((c) => c.path.endsWith("/activate"))).toBe(false);
    // Trial is named with its state on the finish step (scenario 4).
    expect(screen.getByText("Your free trial is on")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Add your first food" }));
    expect(await screen.findByText("Add your first food item", { selector: "h1" })).toBeInTheDocument();
  });

  it("A2/scenario 13: Active but not public gets an Open action that makes it public", async () => {
    completeBranchSetup();
    state.storeStatus = 1;
    state.storeIsPublic = false;
    state.branches = [savedBranch({ takeawayEnabled: true, status: 1 })];
    state.menu = {
      isPublished: true,
      sections: [{ id: "sec1", menuId: "menu1", name: "Menu", displayOrder: 0, isActive: true }],
      items: [{ id: "item1", productId: "p1", sectionId: "sec1", displayOrder: 0 }],
    };
    renderWizard();
    expect(await screen.findByText("Your shop is set up, but not open yet")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Open my shop" }));
    expect(await screen.findByText("Your restaurant is ready!")).toBeInTheDocument();
    const profile = state.calls.find((c) => c.path === "/store/profile");
    expect(profile?.body).toMatchObject({ isPublic: true });
  });

  it("A2: open shop with unpublished menu is not ready; Put menu live fixes it in place", async () => {
    completeBranchSetup();
    state.storeStatus = 1;
    state.branches = [savedBranch({ takeawayEnabled: true, status: 1 })];
    state.menu = {
      isPublished: false,
      sections: [{ id: "sec1", menuId: "menu1", name: "Menu", displayOrder: 0, isActive: true }],
      items: [{ id: "item1", productId: "p1", sectionId: "sec1", displayOrder: 0 }],
    };
    renderWizard();
    expect(await screen.findByText(/customers cannot order yet/)).toBeInTheDocument();
    expect(screen.queryByText("Your restaurant is ready!")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Put menu live" }));
    expect(await screen.findByText("Your restaurant is ready!")).toBeInTheDocument();
  });

  it("scenario 13: opening refusal is shown plainly and ready is never claimed", async () => {
    completeBranchSetup();
    state.menu = {
      isPublished: true,
      sections: [{ id: "sec1", menuId: "menu1", name: "Menu", displayOrder: 0, isActive: true }],
      items: [{ id: "item1", productId: "p1", sectionId: "sec1", displayOrder: 0 }],
    };
    state.branchActivateError = new ApiProblem(
      400,
      "store.incomplete",
      "This branch cannot open yet — still needed: at least one way for customers to pay.",
    );
    renderWizard();
    fireEvent.click(await screen.findByRole("button", { name: "Open my shop" }));
    expect(await screen.findByText(/cannot open yet — still needed/)).toBeInTheDocument();
    expect(screen.queryByText("Your restaurant is ready!")).not.toBeInTheDocument();
  });

  it("A2: ended plan never resumes to ready — it resumes at the plan step", async () => {
    completeBranchSetup();
    state.storeStatus = 1;
    state.branches = [savedBranch({ takeawayEnabled: true, status: 1 })];
    state.menu = {
      isPublished: true,
      sections: [{ id: "sec1", menuId: "menu1", name: "Menu", displayOrder: 0, isActive: true }],
      items: [{ id: "item1", productId: "p1", sectionId: "sec1", displayOrder: 0 }],
    };
    // Expired (5): entitled=false even though the shop looks open.
    state.subscription = { id: "sub1", planId: "plan1", planName: "Starter", status: 5, entitlements: [] };
    renderWizard();
    expect(await screen.findByText("Choose your plan", { selector: "h1" })).toBeInTheDocument();
    expect(screen.queryByText("Your restaurant is ready!")).not.toBeInTheDocument();
  });

  it("scenario 9: changing hours at step 6 saves and moves to step 7", async () => {
    entitledSetup();
    state.branches = [savedBranch({ takeawayEnabled: true })];
    state.hoursWeekly = [0, 1, 2, 3, 4, 5, 6].map((day) => ({ day, intervals: [] }));
    renderWizard();
    expect(await screen.findByText("Opening hours", { selector: "h1" })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/You open at/), { target: { value: "10:00" } });
    fireEvent.change(screen.getByLabelText(/You close at/), { target: { value: "22:00" } });
    fireEvent.click(screen.getByRole("button", { name: "Save and continue" }));
    expect(await screen.findByText("How can customers order?", { selector: "h1" })).toBeInTheDocument();
    expect(
      state.calls.some((c) => c.path === "/store/branches/b1/hours" && c.method === "PUT"),
    ).toBe(true);
  });

  it("scenario 12: owner of one business, staff of another, still sets up their own", async () => {
    state.tenants = [
      { id: "t1", name: "Khan Foods", status: "Active", isOwner: true },
      { id: "t2", name: "Other Shop", status: "Active", isOwner: false },
    ];
    state.storeExists = true;
    renderWizard();
    expect(await screen.findByText("Choose your plan", { selector: "h1" })).toBeInTheDocument();
    expect(screen.queryByText(/Only the owner sets up/)).not.toBeInTheDocument();
  });


  it("scenarios 7/8 (UX-006): branch step validates address + pin; map opens centred on the typed city", async () => {
    entitledSetup();
    state.branches = [];
    state.cityCoords = { lat: 31.5497, lng: 74.3436 };
    renderWizard();
    expect(await screen.findByText("Your main branch", { selector: "h1" })).toBeInTheDocument();
    // No pin yet: Continue is refused at the pin, nothing created.
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(
      (await screen.findAllByText(/put the pin on the map where your branch is/)).length,
    ).toBeGreaterThan(0);
    expect(state.calls.some((c) => c.path === "/store/onboarding/ensure-store-with-main-branch")).toBe(false);
    // Typed city centres the shared editor (search/locate/manual tap
    // live inside it — proven in MapEditorDialog.test).
    fireEvent.change(screen.getByLabelText(/^City/), { target: { value: "Lahore" } });
    fireEvent.change(screen.getByLabelText(/^District/), { target: { value: "Lahore" } });
    fireEvent.change(screen.getByLabelText(/Province/), { target: { value: "Punjab" } });
    fireEvent.change(screen.getByLabelText(/^Street/), { target: { value: "Main Road" } });
    fireEvent.click(screen.getByRole("button", { name: "Put the pin on the map" }));
    expect(await screen.findByText("Map editor stub")).toBeInTheDocument();
    expect(screen.getByText("centre: 31.5497,74.3436")).toBeInTheDocument();
    expect(state.citySearches[0]).toContain("Lahore");
    fireEvent.click(screen.getByRole("button", { name: "Use this pin" }));
    expect(await screen.findByText(/Pin is set/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(await screen.findByText("Opening hours", { selector: "h1" })).toBeInTheDocument();
    // J-02: store + main branch ensured in one exactly-once step, then
    // address + pin saved on the returned branch. No direct branch
    // creation from the wizard any more.
    const ensure = state.calls.find(
      (c) => c.path === "/store/onboarding/ensure-store-with-main-branch" && c.method === "POST",
    );
    expect(ensure?.body).toMatchObject({ branchName: "Main Branch" });
    expect(state.calls.some((c) => c.path === "/store/branches" && c.method === "POST")).toBe(false);
    const location = state.calls.find((c) => c.path === "/store/branches/b1/location");
    expect(location?.body).toMatchObject({ latitude: 31.52, longitude: 74.36 });
    const address = state.calls.find((c) => c.path === "/store/branches/b1/address");
    expect(address?.body).toMatchObject({
      address: { city: "Lahore", district: "Lahore", province: "Punjab", street: "Main Road" },
    });
  });

  it("J-02: plan without a branch — refusal names the plan, nothing created, step kept", async () => {
    entitledSetup();
    state.branches = [];
    state.ensureError = new ApiProblem(
      403,
      "store.branches_not_entitled",
      "Your plan does not include branches yet. Choose a plan first, then finish setting up your shop.",
    );
    renderWizard();
    expect(await screen.findByText("Your main branch", { selector: "h1" })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/^City/), { target: { value: "Lahore" } });
    fireEvent.change(screen.getByLabelText(/^District/), { target: { value: "Lahore" } });
    fireEvent.change(screen.getByLabelText(/Province/), { target: { value: "Punjab" } });
    fireEvent.change(screen.getByLabelText(/^Street/), { target: { value: "Main Road" } });
    fireEvent.click(screen.getByRole("button", { name: "Put the pin on the map" }));
    fireEvent.click(await screen.findByRole("button", { name: "Use this pin" }));
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(
      await screen.findByText(/Your Starter plan does not include a branch yet/),
    ).toBeInTheDocument();
    expect(screen.getAllByText(/Choose your plan/).length).toBeGreaterThan(0);
    expect(screen.getByText("Your main branch", { selector: "h1" })).toBeInTheDocument();
    expect(state.branches).toEqual([]);
  });

  it("J-02: a concurrency race on ensure retries once and adopts the winner", async () => {
    entitledSetup();
    state.branches = [];
    state.ensureConflictOnce = true;
    renderWizard();
    expect(await screen.findByText("Your main branch", { selector: "h1" })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/^City/), { target: { value: "Lahore" } });
    fireEvent.change(screen.getByLabelText(/^District/), { target: { value: "Lahore" } });
    fireEvent.change(screen.getByLabelText(/Province/), { target: { value: "Punjab" } });
    fireEvent.change(screen.getByLabelText(/^Street/), { target: { value: "Main Road" } });
    fireEvent.click(screen.getByRole("button", { name: "Put the pin on the map" }));
    fireEvent.click(await screen.findByRole("button", { name: "Use this pin" }));
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(await screen.findByText("Opening hours", { selector: "h1" })).toBeInTheDocument();
    expect(
      state.calls.filter((c) => c.path === "/store/onboarding/ensure-store-with-main-branch"),
    ).toHaveLength(2);
    expect(state.branches).toHaveLength(1);
  });

  it("UX-006: city not found still opens the map for manual pin, with honest note", async () => {
    entitledSetup();
    state.branches = [];
    state.cityCoords = null;
    renderWizard();
    expect(await screen.findByText("Your main branch", { selector: "h1" })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/^City/), { target: { value: "Nowhereville" } });
    fireEvent.click(screen.getByRole("button", { name: "Put the pin on the map" }));
    expect(await screen.findByText("Map editor stub")).toBeInTheDocument();
    expect(screen.getByText("centre: none")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Close map" }));
    expect(await screen.findByText(/could not find Nowhereville on the map/)).toBeInTheDocument();
    expect(screen.getByText(/No pin yet/)).toBeInTheDocument();
  });

  it("contextual: step 6 shows only ways in the plan", async () => {
    entitledSetup();
    state.subscription = {
      id: "sub1", planId: "plan1", planName: "Starter", status: 1,
      entitlements: [
        { featureKey: "ordering.takeaway", booleanValue: true },
        { featureKey: "ordering.delivery", booleanValue: false },
      ],
    };
    state.branches = [savedBranch()];
    renderWizard();
    expect(await screen.findByText("How can customers order?", { selector: "h1" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Takeaway/ })).not.toBeDisabled();
    // Delivery false, dine-in + WhatsApp absent from the plan: their
    // cards are absent here, not disabled teasers.
    for (const name of [/Delivery/, /Dine-in/, /WhatsApp/]) {
      expect(screen.queryByRole("button", { name })).not.toBeInTheDocument();
    }
    expect(screen.queryByText(/Not in your plan/)).not.toBeInTheDocument();
  });

  it("UX-007: a way already on but not in the plan can still be turned off", async () => {
    entitledSetup();
    state.subscription = {
      id: "sub1", planId: "plan1", planName: "Starter", status: 1,
      entitlements: [{ featureKey: "ordering.takeaway", booleanValue: true }],
    };
    state.branches = [savedBranch({ takeawayEnabled: true, dineInEnabled: true })];
    // Hours unsaved so resume lands on step 5; saving walks to step 6
    // (with channels already on, resume would skip straight past it).
    state.hoursWeekly = [0, 1, 2, 3, 4, 5, 6].map((day) => ({ day, intervals: [] }));
    renderWizard();
    expect(await screen.findByText("Opening hours", { selector: "h1" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Save and continue" }));
    expect(await screen.findByText("How can customers order?", { selector: "h1" })).toBeInTheDocument();
    const dineIn = screen.getByRole("button", { name: /Dine-in/ });
    expect(dineIn).not.toBeDisabled();
    expect(dineIn).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText(/It is on now — you can turn it off/)).toBeInTheDocument();
    fireEvent.click(dineIn);
    // Once off it cannot be turned back on with this plan — and the
    // card stays visible (saved-on) instead of vanishing before Save.
    expect(screen.getByRole("button", { name: /Dine-in/ })).toBeDisabled();
  });

  it("UX-007: unreadable entitlements keep every card usable, with an honest note", async () => {
    entitledSetup();
    // Entitled trial, but the API sent no entitlement list at all.
    state.subscription = { id: "sub1", planId: "plan1", planName: "Starter", status: 1 };
    state.branches = [savedBranch()];
    renderWizard();
    expect(await screen.findByText("How can customers order?", { selector: "h1" })).toBeInTheDocument();
    expect(screen.getByText(/could not check what your plan includes/)).toBeInTheDocument();
    for (const name of [/Takeaway/, /Delivery/, /Dine-in/, /WhatsApp/]) {
      expect(screen.getByRole("button", { name })).not.toBeDisabled();
    }
    expect(screen.queryByText(/Not in your plan/)).not.toBeInTheDocument();
  });

  it("UX-007: step 3 plan card states channel inclusions plainly", async () => {
    state.tenants = [{ id: "t1", name: "Khan Foods", status: "Active", isOwner: true }];
    state.storeExists = true;
    renderWizard();
    expect(await screen.findByText("Choose your plan", { selector: "h1" })).toBeInTheDocument();
    expect(
      await screen.findByText(/Customers can order by: Takeaway, Delivery\./),
    ).toBeInTheDocument();
    expect(screen.getByText(/Not in this plan: Dine-in, WhatsApp\./)).toBeInTheDocument();
  });

  it("carried fix: adoption retry after an unplaced-read error still adopts the food", async () => {
    completeBranchSetup();
    state.products = [
      { id: "p-old", name: "Chicken Burger", basePrice: 450, isActive: true, isDeal: false, currency: "PKR" },
    ];
    state.productsError = true;
    renderWizard();
    expect(await screen.findByText(/could not check if you already started a food/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add and continue" })).toBeDisabled();
    state.productsError = false;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    // The successful retry adopts exactly like a first-try success:
    // found note, name/price prefilled, no duplicate created.
    expect(await screen.findByText(/found the food you started last time/)).toBeInTheDocument();
    expect(screen.getByLabelText(/Item name/)).toHaveValue("Chicken Burger");
    expect(screen.getByLabelText(/Price/)).toHaveValue(450);
    await addAndFinish();
    expect(await screen.findByText("Your shop is set up, but not open yet")).toBeInTheDocument();
    expect(state.calls.some((c) => c.path === "/catalog/products" && c.method === "POST")).toBe(false);
    const itemCall = state.calls.find((c) => c.path === "/catalog/menus/menu1/items");
    expect(itemCall?.body).toMatchObject({ productId: "p-old" });
  });


  it("MF1: hours read failure blocks Step 6 save until retry succeeds", async () => {
    entitledSetup();
    state.branches = [savedBranch({ takeawayEnabled: true })];
    state.hoursError = true;
    renderWizard();
    expect(await screen.findByText("Opening hours", { selector: "h1" })).toBeInTheDocument();
    expect(await screen.findByText(/saved opening hours could not be loaded/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save and continue" })).toBeDisabled();
    state.hoursError = false;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Save and continue" })).not.toBeDisabled(),
    );
    expect(
      state.calls.some((c) => c.path === "/store/branches/b1/hours" && c.method === "PUT"),
    ).toBe(false);
  });

  it("MF1: menu read failure at Step 9 is could-not-check with retry, never ready", async () => {
    completeBranchSetup();
    state.menu = {
      isPublished: true,
      sections: [{ id: "sec1", menuId: "menu1", name: "Menu", displayOrder: 0, isActive: true }],
      items: [{ id: "item1", productId: "p1", sectionId: "sec1", displayOrder: 0 }],
    };
    renderWizard();
    const open = await screen.findByRole("button", { name: "Open my shop" });
    // Menu read fails on the refresh after opening.
    state.menuError = true;
    fireEvent.click(open);
    expect(await screen.findByText("We could not check your shop")).toBeInTheDocument();
    expect(screen.getByText(/could not check your menu/)).toBeInTheDocument();
    expect(screen.queryByText("Your restaurant is ready!")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Open my shop" })).not.toBeInTheDocument();
    state.menuError = false;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Your restaurant is ready!")).toBeInTheDocument();
  });

  it("MF1: hours read failure at Step 9 is could-not-check, never ready", async () => {
    completeBranchSetup();
    state.menu = {
      isPublished: true,
      sections: [{ id: "sec1", menuId: "menu1", name: "Menu", displayOrder: 0, isActive: true }],
      items: [{ id: "item1", productId: "p1", sectionId: "sec1", displayOrder: 0 }],
    };
    renderWizard();
    const open = await screen.findByRole("button", { name: "Open my shop" });
    state.hoursError = true;
    fireEvent.click(open);
    expect(await screen.findByText(/could not check your branch hours/)).toBeInTheDocument();
    expect(screen.queryByText("Your restaurant is ready!")).not.toBeInTheDocument();
    state.hoursError = false;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Your restaurant is ready!")).toBeInTheDocument();
  });

  it("MF2: ways to order turned off after Step 7 — Add blocked, nothing created", async () => {
    completeBranchSetup();
    renderWizard();
    expect(await screen.findByText("Add your first food item", { selector: "h1" })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/Item name/), { target: { value: "Burger" } });
    fireEvent.change(screen.getByLabelText(/Price/), { target: { value: "450" } });
    // Turned off outside the wizard after Step 7 was saved.
    state.branches[0]!.takeawayEnabled = false;
    await addAndFinish();
    expect(
      await screen.findByText(/Turn on at least one way for customers to order first/),
    ).toBeInTheDocument();
    expect(state.calls.some((c) => c.path === "/catalog/products" && c.method === "POST")).toBe(false);
    expect(state.calls.some((c) => c.path === "/catalog/menus/menu1/items")).toBe(false);
  });

  it("MF2: item flags come from fresh branch reads, not wizard state", async () => {
    completeBranchSetup();
    renderWizard();
    expect(await screen.findByText("Add your first food item", { selector: "h1" })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/Item name/), { target: { value: "Burger" } });
    fireEvent.change(screen.getByLabelText(/Price/), { target: { value: "450" } });
    // Outside change: dine-in only now.
    state.branches[0]!.takeawayEnabled = false;
    state.branches[0]!.dineInEnabled = true;
    await addAndFinish();
    expect(await screen.findByText("Your shop is set up, but not open yet")).toBeInTheDocument();
    const firstFoodCall = state.calls.find((c) => c.path === "/catalog/first-food");
    expect(firstFoodCall?.body).toMatchObject({ dineIn: true, takeaway: false, delivery: false });
  });

  it("MF3: Add stays disabled while the unplaced-food check runs", async () => {
    completeBranchSetup();
    state.productsDelayMs = 400;
    renderWizard();
    const btn = await screen.findByRole("button", { name: "Add and continue" });
    expect(btn).toBeDisabled();
    expect(screen.getByText(/Checking if you already started a food/)).toBeInTheDocument();
    await waitFor(() => expect(btn).not.toBeDisabled());
  });

  it("MF3: typing during the check is never overwritten by adoption", async () => {
    completeBranchSetup();
    state.products = [
      { id: "p-old", name: "Old Burger", basePrice: 450, isActive: true, isDeal: false, currency: "PKR" },
    ];
    state.productsDelayMs = 400;
    renderWizard();
    fireEvent.change(await screen.findByLabelText(/Item name/), {
      target: { value: "My New Food" },
    });
    fireEvent.change(screen.getByLabelText(/Price/), { target: { value: "600" } });
    const btn = screen.getByRole("button", { name: "Add and continue" });
    await waitFor(() => expect(btn).not.toBeDisabled());
    expect(screen.getByLabelText(/Item name/)).toHaveValue("My New Food");
    expect(screen.queryByText(/found the food you started last time/)).not.toBeInTheDocument();
    fireEvent.click(btn);
    expect(await screen.findByText("Your shop is set up, but not open yet")).toBeInTheDocument();
    // Typed food is a new product (OB-08 composite); the found one
    // was left alone.
    expect(state.calls.some((c) => c.path === "/catalog/first-food" && c.method === "POST")).toBe(true);
    expect(state.calls.some((c) => c.path === "/catalog/products/p-old")).toBe(false);
  });

  it("F-01: retry after publish failure moves the placed food and applies channel flags, no second add", async () => {
    completeBranchSetup();
    state.products = [
      { id: "p-old", name: "Chicken Burger", basePrice: 450, isActive: true, isDeal: false, currency: "PKR" },
    ];
    state.publishError = true;
    renderWizard();
    expect(await screen.findByText(/found the food you started last time/)).toBeInTheDocument();
    await addAndFinish();
    // Placed in the default group, but putting live failed: still step 8.
    expect(await screen.findByText(/putting the menu live did not finish/)).toBeInTheDocument();
    expect(state.calls.filter((c) => c.path === "/catalog/menus/menu1/items" && c.method === "POST")).toHaveLength(1);
    // Change the group and retry: the placed-check moves the existing
    // placement with the Step 7 ways — never a second addItem (409)
    // and never a second product.
    state.publishError = false;
    fireEvent.change(screen.getByLabelText(/^Group/), { target: { value: "Burgers" } });
    await addAndFinish();
    expect(await screen.findByText("Your shop is set up, but not open yet")).toBeInTheDocument();
    expect(state.calls.some((c) => c.path === "/catalog/products" && c.method === "POST")).toBe(false);
    expect(state.calls.filter((c) => c.path === "/catalog/menus/menu1/items" && c.method === "POST")).toHaveLength(1);
    const move = state.calls.find(
      (c) => c.path.startsWith("/catalog/menus/menu1/items/") && c.method === "PUT",
    );
    expect(move?.body).toMatchObject({
      sectionId: "sec2",
      dineIn: false,
      takeaway: true,
      whatsAppOrdering: false,
      delivery: false,
    });
  });

  it("MF3: adopted food keeps its description, picture, notes and discount on save", async () => {
    completeBranchSetup();
    state.products = [
      {
        id: "p-old", name: "Chicken Burger", basePrice: 450, isActive: true, isDeal: false,
        currency: "PKR", description: "Spicy", imageUrl: "https://example.com/b.jpg",
        prepNotes: "No onion", discountEnabled: true, discountType: "Percentage",
        discountValue: 10, concurrencyStamp: "stamp-1",
      },
    ];
    renderWizard();
    expect(await screen.findByText(/found the food you started last time/)).toBeInTheDocument();
    await addAndFinish();
    expect(await screen.findByText("Your shop is set up, but not open yet")).toBeInTheDocument();
    const put = state.calls.find((c) => c.path === "/catalog/products/p-old" && c.method === "PUT");
    expect(put?.body).toMatchObject({
      name: "Chicken Burger",
      basePrice: 450,
      description: "Spicy",
      imageUrl: "https://example.com/b.jpg",
      prepNotes: "No onion",
      discountEnabled: true,
      discountType: "Percentage",
      discountValue: 10,
    });
  });

});

describe("MVP-02/MVP-03 wizard truth", () => {
  beforeEach(resetWizardState);
  it("unsaved typing survives a reload via the device draft", async () => {
    renderWizard();
    fireEvent.change(await screen.findByLabelText(/Business name/), {
      target: { value: "Half Typed Foods" },
    });
    // Simulate reload: unmount is implicit in a fresh render tree.
    document.body.innerHTML = "";
    renderWizard();
    expect(await screen.findByLabelText(/Business name/)).toHaveValue(
      "Half Typed Foods",
    );
  });

  it("business-name edit on re-entry is saved, never silently discarded", async () => {
    state.tenants = [{ id: "t1", name: "Khan Foods", status: "Active", isOwner: true }];
    renderWizard();
    expect(await screen.findByText("Let's set up your shop", { selector: "h1" })).toBeInTheDocument();
    const nameInput = await screen.findByLabelText(/Business name/);
    await waitFor(() => expect(nameInput).toHaveValue("Khan Foods"));
    fireEvent.change(nameInput, { target: { value: "Khan Foods Ltd" } });
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(await screen.findByText("How can customers reach you?", { selector: "h1" })).toBeInTheDocument();
    const rename = state.calls.find((c) => c.path === "/tenants/t1" && c.method === "PUT");
    expect(rename?.body).toMatchObject({ name: "Khan Foods Ltd" });
  });

  it("suspended shop reactivates from Step 8 instead of looping", async () => {
    state.tenants = [{ id: "t1", name: "Khan Foods", status: "Active", isOwner: true }];
    state.storeExists = true;
    state.storeStatus = 2; // Suspended
    state.subscription = {
      id: "sub1", planId: "plan1", planName: "Starter", status: 2, entitlements: [],
    };
    state.branches = [{
      id: "b1", name: "Main Branch", code: "main", isMain: true,
      address: { province: "Punjab", district: "Lahore", city: "Lahore", street: "Main Road" },
      latitude: 31.5, longitude: 74.3, timezone: "Asia/Karachi",
      dineInEnabled: false, takeawayEnabled: true, whatsAppOrderingEnabled: false,
      status: 2, // Suspended
    }];
    state.hoursWeekly = [0, 1, 2, 3, 4, 5, 6].map((day) => ({
      day, intervals: [{ opensAt: "09:00:00", closesAt: "23:00:00" }],
    }));
    state.menu = {
      isPublished: true,
      sections: [{ id: "sec1", menuId: "menu1", name: "Menu", displayOrder: 0, isActive: true }],
      items: [{ id: "item1", menuId: "menu1", productId: "p1", sectionId: "sec1", displayOrder: 0 }],
    };
    renderWizard();
    expect(await screen.findByText(/paused \(suspended\)/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Open my shop" }));
    expect(await screen.findByText("Your restaurant is ready!")).toBeInTheDocument();
    expect(state.calls.some((c) => c.path === "/store/branches/b1/reactivate")).toBe(true);
    expect(state.calls.some((c) => c.path === "/store/reactivate")).toBe(true);
  });
});

describe("Phase 3 onboarding simplification (D4)", () => {
  beforeEach(resetWizardState);

  function entitled() {
    state.tenants = [{ id: "t1", name: "Khan Foods", status: "Active", isOwner: true }];
    state.storeExists = true;
    state.subscription = {
      id: "sub1", planId: "plan1", planName: "Starter", status: 1,
      entitlements: [
        { featureKey: "ordering.takeaway", booleanValue: true },
        { featureKey: "ordering.delivery", booleanValue: true },
        { featureKey: "ordering.dine_in", booleanValue: true },
        { featureKey: "ordering.whatsapp", booleanValue: true },
      ],
    };
    state.hoursWeekly = [0, 1, 2, 3, 4, 5, 6].map((day) => ({
      day, intervals: [{ opensAt: "09:00:00", closesAt: "23:00:00" }],
    }));
  }
  function branch(extra: Record<string, unknown> = {}) {
    return {
      id: "b1", name: "Main Branch", code: "main", isMain: true,
      address: { province: "AJK", district: "Mirpur", city: "Mirpur", street: "Kotli Road" },
      latitude: 33.15, longitude: 73.75, timezone: "Asia/Karachi",
      dineInEnabled: false, takeawayEnabled: false, whatsAppOrderingEnabled: false,
      cashAtCounterEnabled: true, cashOnDeliveryEnabled: true, manualTransferEnabled: false,
      status: "Draft",
      ...extra,
    };
  }

  it("D4b: taken menu address offers the free suggestion and retries with it", async () => {
    state.tenants = [{ id: "t1", name: "Khan Foods", status: "Active", isOwner: true }];
    state.slugTaken = true;
    renderWizard();
    fireEvent.change(await screen.findByLabelText(/Shop name/), {
      target: { value: "Khan Kitchen" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(await screen.findByText(/already taken/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Use \/s\/khan-kitchen-2/ }));
    expect(await screen.findByText("How can customers reach you?", { selector: "h1" })).toBeInTheDocument();
    const creates = state.calls.filter((c) => c.path === "/store" && c.method === "POST");
    expect(creates[creates.length - 1]?.body).toMatchObject({ slug: "khan-kitchen-2" });
  });

  it("D4a: shop-leg failure after business save retries only the shop leg", async () => {
    state.storeCreateError = new ApiProblem(500, "server.error", "Store create failed.");
    renderWizard();
    fireEvent.change(await screen.findByLabelText(/Shop name/), {
      target: { value: "Karahi House" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(await screen.findByText(/business name was saved, but your shop was not/)).toBeInTheDocument();
    // Business leg saved in-session: editing the shop name now must
    // not mirror over the saved billing name.
    expect(screen.getByLabelText(/Business name/)).toHaveValue("Karahi House");
    fireEvent.change(screen.getByLabelText(/Shop name/), {
      target: { value: "Karahi House DHA" },
    });
    expect(screen.getByLabelText(/Business name/)).toHaveValue("Karahi House");
    state.storeCreateError = null;
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(await screen.findByText("How can customers reach you?", { selector: "h1" })).toBeInTheDocument();
    // Business created exactly once across both attempts.
    expect(
      state.calls.filter((c) => c.path === "/onboarding/business" && c.method === "POST"),
    ).toHaveLength(1);
  });

  it("D4c: known city confirm-fills district/province; unknown city fills nothing", async () => {
    entitled();
    state.branches = [];
    renderWizard();
    expect(await screen.findByText("Your main branch", { selector: "h1" })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/^City/), { target: { value: "Mirpur" } });
    expect(screen.getByLabelText(/District/)).toHaveValue("Mirpur");
    expect(screen.getByLabelText(/Province/)).toHaveValue("AJK");
    expect(screen.getByText(/We filled the district and province for Mirpur/)).toBeInTheDocument();
    // Unknown city clears exactly the auto-filled values.
    fireEvent.change(screen.getByLabelText(/^City/), { target: { value: "Nowhereville" } });
    expect(screen.getByLabelText(/District/)).toHaveValue("");
    expect(screen.getByLabelText(/Province/)).toHaveValue("");
    fireEvent.change(screen.getByLabelText(/^City/), { target: { value: "Mirpur" } });
    expect(screen.getByLabelText(/District/)).toHaveValue("Mirpur");
    // Owner corrects district by hand; a later city change must not
    // overwrite the manual value.
    fireEvent.change(screen.getByLabelText(/District/), { target: { value: "My District" } });
    fireEvent.change(screen.getByLabelText(/^City/), { target: { value: "Kotli" } });
    expect(screen.getByLabelText(/District/)).toHaveValue("My District");
    expect(screen.getByLabelText(/Province/)).toHaveValue("AJK");
    fireEvent.change(screen.getByLabelText(/^City/), { target: { value: "Nowhereville" } });
    expect(screen.getByText(/do not know that city yet/)).toBeInTheDocument();
    // Manual district survives; the still-auto-filled province clears.
    expect(screen.getByLabelText(/District/)).toHaveValue("My District");
    expect(screen.getByLabelText(/Province/)).toHaveValue("");
  });

  it("D4d/D4e: cards imply cash; radius-first save writes channels, cash, delivery", async () => {
    entitled();
    state.branches = [branch()];
    renderWizard();
    expect(await screen.findByText("How can customers order?", { selector: "h1" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Takeaway/ }));
    fireEvent.click(screen.getByRole("button", { name: /Delivery/ }));
    expect(screen.getByText(/cash at the counter, and cash on delivery/)).toBeInTheDocument();
    expect(screen.getByText(/plan includes 3 delivery areas per branch \(0 used\)/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/Delivery fee/), { target: { value: "150" } });
    fireEvent.change(screen.getByLabelText(/How far do you deliver/), { target: { value: "5" } });
    fireEvent.click(screen.getByRole("button", { name: "Save and continue" }));
    expect(await screen.findByText("Add your first food item", { selector: "h1" })).toBeInTheDocument();
    const channels = state.calls.find((c) => c.path.endsWith("/channels"));
    expect(channels?.body).toMatchObject({ takeawayEnabled: true, dineInEnabled: false });
    const payment = state.calls.find((c) => c.path.endsWith("/payment-methods"));
    expect(payment?.body).toMatchObject({ cashAtCounterEnabled: true, cashOnDeliveryEnabled: true });
    const delivery = state.calls.find(
      (c) => c.path.startsWith("/delivery/branches/") && c.method === "PUT",
    );
    expect(delivery?.body).toMatchObject({
      enabled: true, deliveryFeeAmount: 150, deliveryRadiusKm: 5, deliveryAreaType: "radius",
    });
  });

  it("D4e: drawn areas are shown and never replaced by a radius", async () => {
    entitled();
    state.branches = [branch({ takeawayEnabled: true })];
    state.zones = [
      {
        id: "z1", branchId: "b1", name: "City centre", shapeType: "polygon",
        polygon: [[33.1, 73.7], [33.2, 73.7], [33.2, 73.8]], radiusKm: null,
        isActive: true, isLegacyOrigin: false, concurrencyStamp: "x",
      },
    ];
    state.delivery = {
      branchId: "b1", enabled: true, deliveryFeeAmount: 100, deliveryRadiusKm: null,
      deliveryAreaType: "polygon",
      deliveryPolygon: [[33.1, 73.7], [33.2, 73.7], [33.2, 73.8]],
      branchLatitude: 33.15, branchLongitude: 73.75,
    };
    state.menu = { isPublished: false, sections: [], items: [] };
    renderWizard();
    // Resume goes past ways (complete); walk back to it.
    expect(await screen.findByText("Add your first food item", { selector: "h1" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(await screen.findByText("How can customers order?", { selector: "h1" })).toBeInTheDocument();
    expect(screen.getByText(/You already have delivery areas/)).toBeInTheDocument();
    expect(screen.getByText(/City centre — drawn area \(on\)/)).toBeInTheDocument();
    expect(screen.queryByLabelText(/How far do you deliver/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Save and continue" }));
    expect(await screen.findByText("Add your first food item", { selector: "h1" })).toBeInTheDocument();
    const delivery = state.calls.find(
      (c) => c.path.startsWith("/delivery/branches/") && c.method === "PUT",
    );
    expect(delivery?.body).toMatchObject({ deliveryAreaType: "polygon" });
    expect((delivery?.body as { deliveryPolygon: unknown[] }).deliveryPolygon).toHaveLength(3);
  });

  it("D4e: plan without delivery areas blocks the circle before Save, with plan route", async () => {
    entitled();
    state.branches = [branch()];
    state.zoneAllowance = { configured: false, unlimited: false, limit: 0, used: 0, overLimit: false };
    renderWizard();
    expect(await screen.findByText("How can customers order?", { selector: "h1" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Delivery/ }));
    expect(screen.getByText(/plan does not include delivery areas yet/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /See plans in Plan & bills/ })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/Delivery fee/), { target: { value: "150" } });
    fireEvent.change(screen.getByLabelText(/How far do you deliver/), { target: { value: "5" } });
    fireEvent.click(screen.getByRole("button", { name: "Save and continue" }));
    expect(await screen.findByText(/does not include delivery areas yet\. See plans/)).toBeInTheDocument();
    expect(
      state.calls.some((c) => c.path.startsWith("/delivery/branches/") && c.method === "PUT"),
    ).toBe(false);
  });

  it("Basic one-area plan: radius circle is the one included area, more needs a bigger plan", async () => {
    entitled();
    state.branches = [branch()];
    state.zoneAllowance = { configured: true, unlimited: false, limit: 1, used: 0, overLimit: false };
    renderWizard();
    expect(await screen.findByText("How can customers order?", { selector: "h1" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Delivery/ }));
    expect(
      screen.getByText(
        /Your plan includes 1 delivery area per branch\. This circle will be that area\. More areas need a bigger plan\./,
      ),
    ).toBeInTheDocument();
    expect(screen.getByText(/change this circle into an exact drawn shape/)).toBeInTheDocument();
    expect(screen.queryByText(/draw exact areas later/)).not.toBeInTheDocument();
  });

  it("D4f: hours preset fills both times in one tap", async () => {
    entitled();
    state.branches = [branch({ takeawayEnabled: true })];
    state.hoursWeekly = [0, 1, 2, 3, 4, 5, 6].map((day) => ({ day, intervals: [] }));
    renderWizard();
    expect(await screen.findByText("Opening hours", { selector: "h1" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "12pm – 12am" }));
    expect(screen.getByLabelText(/You open at/)).toHaveValue("12:00");
    expect(screen.getByLabelText(/You close at/)).toHaveValue("00:00");
    fireEvent.click(screen.getByRole("button", { name: "Save and continue" }));
    expect(await screen.findByText("How can customers order?", { selector: "h1" })).toBeInTheDocument();
    const hours = state.calls.find((c) => c.path.endsWith("/hours") && c.method === "PUT");
    const days = (hours?.body as { days: { intervals: { opensAt: string; closesAt: string }[] }[] }).days;
    expect(days).toHaveLength(7);
    expect(days[0]?.intervals[0]).toMatchObject({ opensAt: "12:00", closesAt: "00:00" });
  });

  it("D3d: first food with Half/Full sizes and example group chip", async () => {
    entitled();
    state.branches = [branch({ takeawayEnabled: true })];
    state.menu = { isPublished: false, sections: [], items: [] };
    renderWizard();
    expect(await screen.findByText("Add your first food item", { selector: "h1" })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/Item name/), { target: { value: "Chicken Karahi" } });
    fireEvent.click(screen.getByRole("button", { name: "Karahi" }));
    expect(screen.getByLabelText(/^Group/)).toHaveValue("Karahi");
    fireEvent.click(screen.getByRole("switch", { name: /sizes, like Half and Full/ }));
    fireEvent.change(screen.getByLabelText(/Half price/), { target: { value: "1450" } });
    fireEvent.change(screen.getByLabelText(/Full price/), { target: { value: "2750" } });
    const add = screen.getByRole("button", { name: "Add and continue" });
    await waitFor(() => expect(add).not.toBeDisabled());
    fireEvent.click(add);
    expect(await screen.findByText("Your shop is set up, but not open yet")).toBeInTheDocument();
    expect(state.variants).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: "Half", price: 1450 }),
        expect.objectContaining({ name: "Full", price: 2750 }),
      ]),
    );
    const firstFood = state.calls.find((c) => c.path === "/catalog/first-food");
    expect(firstFood?.body).toMatchObject({ sectionName: "Karahi", price: 1450 });
  });


  it("non-Latin shop name: slug display is truthful and prompts English letters", async () => {
    state.tenants = [{ id: "t1", name: "Khan Foods", status: "Active", isOwner: true }];
    renderWizard();
    fireEvent.change(await screen.findByLabelText(/Shop name/), {
      target: { value: "کراہی ہاؤس" },
    });
    expect(screen.getByText(/cannot make a menu address by itself/)).toBeInTheDocument();
    expect(screen.queryByText(/\/s\/your-shop/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(await screen.findByText(/write one in English letters, like karahi-house/)).toBeInTheDocument();
    expect(state.calls.some((c) => c.path === "/store" && c.method === "POST")).toBe(false);
  });

  it("Active branch delivery ON: payment leg lands before delivery settings", async () => {
    entitled();
    state.branches = [branch({
      status: "Active", takeawayEnabled: true,
      cashAtCounterEnabled: true, cashOnDeliveryEnabled: false,
    })];
    state.menu = { isPublished: false, sections: [], items: [] };
    renderWizard();
    expect(await screen.findByText("Add your first food item", { selector: "h1" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(await screen.findByText("How can customers order?", { selector: "h1" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Delivery/ }));
    fireEvent.change(screen.getByLabelText(/Delivery fee/), { target: { value: "150" } });
    fireEvent.change(screen.getByLabelText(/How far do you deliver/), { target: { value: "5" } });
    state.calls = [];
    fireEvent.click(screen.getByRole("button", { name: "Save and continue" }));
    expect(await screen.findByText("Add your first food item", { selector: "h1" })).toBeInTheDocument();
    const order = state.calls
      .filter((c) => c.method === "PUT")
      .map((c) => c.path);
    const paymentAt = order.findIndex((path) => path.endsWith("/payment-methods"));
    const deliveryAt = order.findIndex((path) => path.startsWith("/delivery/branches/"));
    const channelsAt = order.findIndex((path) => path.endsWith("/channels"));
    expect(paymentAt).toBeGreaterThanOrEqual(0);
    expect(paymentAt).toBeLessThan(deliveryAt);
    expect(deliveryAt).toBeLessThan(channelsAt);
    const payment = state.calls.find((c) => c.path.endsWith("/payment-methods"));
    expect(payment?.body).toMatchObject({ cashAtCounterEnabled: true, cashOnDeliveryEnabled: true });
  });

  it("Active branch delivery OFF: delivery settings land before cash-on-delivery turns off", async () => {
    entitled();
    state.branches = [branch({
      status: "Active", takeawayEnabled: false,
      cashAtCounterEnabled: false, cashOnDeliveryEnabled: true,
    })];
    state.delivery = {
      branchId: "b1", enabled: true, deliveryFeeAmount: 100, deliveryRadiusKm: 5,
      deliveryAreaType: "radius", deliveryPolygon: null,
      branchLatitude: 33.15, branchLongitude: 73.75,
    };
    state.menu = { isPublished: false, sections: [], items: [] };
    renderWizard();
    expect(await screen.findByText("Add your first food item", { selector: "h1" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(await screen.findByText("How can customers order?", { selector: "h1" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Takeaway/ }));
    fireEvent.click(screen.getByRole("button", { name: /Delivery/ }));
    state.calls = [];
    fireEvent.click(screen.getByRole("button", { name: "Save and continue" }));
    expect(await screen.findByText("Add your first food item", { selector: "h1" })).toBeInTheDocument();
    const puts = state.calls.filter((c) => c.method === "PUT");
    const paths = puts.map((c) => c.path);
    const channelsAt = paths.findIndex((path) => path.endsWith("/channels"));
    const deliveryAt = paths.findIndex((path) => path.startsWith("/delivery/branches/"));
    const paymentIndexes = paths
      .map((path, i) => (path.endsWith("/payment-methods") ? i : -1))
      .filter((i) => i >= 0);
    // Union cash (both on) first, ways, delivery off, final cash last.
    expect(paymentIndexes).toHaveLength(2);
    expect(paymentIndexes[0]).toBeLessThan(channelsAt);
    expect(channelsAt).toBeLessThan(deliveryAt);
    expect(deliveryAt).toBeLessThan(paymentIndexes[1]!);
    expect(puts[paymentIndexes[0]!]?.body).toMatchObject({
      cashAtCounterEnabled: true, cashOnDeliveryEnabled: true,
    });
    expect(puts[deliveryAt]?.body).toMatchObject({ enabled: false });
    expect(puts[paymentIndexes[1]!]?.body).toMatchObject({
      cashAtCounterEnabled: true, cashOnDeliveryEnabled: false,
    });
  });

  it("D4h: finish step offers printer test, never a fake test order", async () => {
    entitled();
    state.branches = [branch({ takeawayEnabled: true })];
    state.menu = { isPublished: false, sections: [], items: [] };
    renderWizard();
    expect(await screen.findByText("Add your first food item", { selector: "h1" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Skip for now" }));
    expect(await screen.findByText(/Try your printer/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Print a test receipt" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /test order/i })).not.toBeInTheDocument();
  });
});
