import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import BranchPricingPage from "./BranchPricingPage";

/**
 * Prices easy (owner approved prototype 2027-01-02): anatomy,
 * roles/plan/single states, filters, compare, many-branches
 * dropdown cap, smart tools preview → apply → Undo (batch mocked
 * to the agreed contract). Mock evidence only.
 */
const state = vi.hoisted(() => ({
  listAllMenus: vi.fn(),
  getDefaultMenu: vi.fn(),
  getMenu: vi.fn(),
  listAllProducts: vi.fn(),
  listModifierGroups: vi.fn(),
  listMenuBranchOverrides: vi.fn(),
  listBranchModifierOverrides: vi.fn(),
  listBranchVariantOverrides: vi.fn(),
  listBranchSummaries: vi.fn(),
  setBranchOverride: vi.fn(),
  clearBranchOverride: vi.fn(),
  setBranchVariantPrice: vi.fn(),
  clearBranchVariantPrice: vi.fn(),
  setBranchModifierPrice: vi.fn(),
  clearBranchModifierPrice: vi.fn(),
  bulkAvailability: vi.fn(),
  branchDifferencesBatch: vi.fn(),
  getProductDetail: vi.fn(),
  publishAffectedMenus: vi.fn(),
  publishAffectedMenusForProducts: vi.fn(),
  planBlocked: false,
  isOwner: true,
  roles: ["Owner"] as string[],
  tenantWide: true,
  myBranches: [] as {
    branchId: string; name: string; status: string; isMain: boolean;
    accessLevel: string; roles: string[]; permissions: string[];
  }[],
  canManageBranches: null as string[] | null, // null = all
  canView: true,
  canSubscription: true,
}));

vi.mock("./api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./api")>();
  return {
    ...actual,
    catalogApi: {
      ...actual.catalogApi,
      listAllMenus: state.listAllMenus,
      getDefaultMenu: state.getDefaultMenu,
      getMenu: state.getMenu,
      listAllProducts: state.listAllProducts,
      listModifierGroups: state.listModifierGroups,
      listMenuBranchOverrides: state.listMenuBranchOverrides,
      listBranchModifierOverrides: state.listBranchModifierOverrides,
      listBranchVariantOverrides: state.listBranchVariantOverrides,
      setBranchOverride: state.setBranchOverride,
      clearBranchOverride: state.clearBranchOverride,
      setBranchVariantPrice: state.setBranchVariantPrice,
      clearBranchVariantPrice: state.clearBranchVariantPrice,
      setBranchModifierPrice: state.setBranchModifierPrice,
      clearBranchModifierPrice: state.clearBranchModifierPrice,
      bulkAvailability: state.bulkAvailability,
      branchDifferencesBatch: state.branchDifferencesBatch,
      getProductDetail: state.getProductDetail,
    },
    publishAffectedMenus: state.publishAffectedMenus,
    publishAffectedMenusForProducts: state.publishAffectedMenusForProducts,
  };
});
vi.mock("./PlanMenuNote", () => ({
  PlanMenuNote: () =>
    state.planBlocked ? (
      <p>
        You need an active plan before you can change your menu.{" "}
        {state.canSubscription ? <a href="/app/subscription">Open Plan &amp; bills</a> : "Ask the owner about the plan."}
      </p>
    ) : null,
  useMenuPlanBlocked: () => state.planBlocked,
}));
vi.mock("@/lib/auth/useSession", () => ({
  usePermissions: () => ({
    access: { isOwner: state.isOwner, roles: state.roles, permissions: [], branches: [] },
    can: () => state.canView,
    canTenant: (perm: string) =>
      perm === "subscription.view" ? state.canSubscription : state.tenantWide,
    canInBranch: (perm: string, branchId?: string | null) => {
      if (perm === "catalog.manage")
        return state.canManageBranches === null || (!!branchId && state.canManageBranches.includes(branchId));
      if (perm === "catalog.view") return state.canView;
      return false;
    },
    canAny: () => true,
    canAll: () => true,
    isLoading: false,
  }),
}));
vi.mock("@/lib/branch/BranchContext", () => ({
  useBranch: () => ({
    branches: state.myBranches,
    selectedBranch: null,
    selectedBranchId: null,
    selectBranch: () => undefined,
    hasTenantWideAccess: state.tenantWide,
    isBranchOnly: !state.tenantWide,
    isLoading: false,
    branchesUnavailable: false,
    refetch: () => undefined,
  }),
}));
vi.mock("@/features/store-admin/api", () => ({
  storeApi: {
    listBranchSummaries: state.listBranchSummaries,
    getStore: () => Promise.resolve({ slug: "shop" }),
  },
}));
vi.mock("@/features/subscription/gate", () => ({
  usePlanGate: () => ({
    state: state.planBlocked ? "no-plan" : "entitled",
    entitled: !state.planBlocked,
    subscription: state.planBlocked ? null : { planName: "Basic" },
    refetch: () => undefined,
  }),
}));

const menu = {
  id: "menu1", name: "Main menu", displayOrder: 0, isDefault: true, status: 0,
  isPublished: true, publishedVersion: 1, hasUnpublishedChanges: false, concurrencyStamp: "s",
};
const item = (id: string, sectionId: string, productId: string, name: string, price: number | null, extra: object = {}) => ({
  id, menuId: "menu1", sectionId, productId, productName: name, productIsActive: true,
  displayOrder: 0, price, resolvedPrice: price, displayPrice: price, hasVariants: false,
  variantFromPrice: null, currency: "PKR", isAvailable: true, dineIn: true, takeaway: true,
  whatsAppOrdering: true, delivery: true, concurrencyStamp: "x", ...extra,
});
const product = (id: string, name: string, basePrice: number | null, extra: object = {}) => ({
  id, name, basePrice, currency: "PKR", isActive: true, concurrencyStamp: "x", ...extra,
});
const outcome = { published: ["Main menu"], failed: [], notLive: [], warnings: [] };
const branchRow = (id: string, name: string, isMain = false) => ({
  id, name, code: id, isMain, status: "Active",
});
const myBranch = (branchId: string, name: string, roles: string[]) => ({
  branchId, name, status: "Active", isMain: branchId === "b1",
  accessLevel: "branch", roles, permissions: [],
});

function renderPage(path = "/app/menu/branch-prices") {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[path]}>
        <BranchPricingPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  state.planBlocked = false;
  state.isOwner = true;
  state.roles = ["Owner"];
  state.tenantWide = true;
  state.myBranches = [];
  state.canManageBranches = null;
  state.canView = true;
  state.canSubscription = true;
  state.listAllMenus.mockResolvedValue([menu]);
  state.getDefaultMenu.mockResolvedValue(menu);
  state.getMenu.mockResolvedValue({
    menu,
    sections: [
      { id: "s1", menuId: "menu1", name: "Karahi & BBQ", displayOrder: 0, isActive: true },
      { id: "s2", menuId: "menu1", name: "Pizza & Burgers", displayOrder: 1, isActive: true },
      { id: "s3", menuId: "menu1", name: "Drinks & Dessert", displayOrder: 2, isActive: true },
    ],
    branchIds: [],
    items: [
      item("i1", "s1", "p1", "Chicken Karahi", 800),
      item("i2", "s1", "p2", "Seekh Kebab", 450),
      item("i3", "s1", "p3", "Malai Boti", 650),
      item("i4", "s2", "p4", "Chicken Tikka Pizza", null, {
        hasVariants: true, variantFromPrice: 600, displayPrice: 600,
      }),
      item("i5", "s3", "p5", "Mint Margarita", 250),
    ],
  });
  state.listAllProducts.mockResolvedValue([
    product("p1", "Chicken Karahi", 800),
    product("p2", "Seekh Kebab", 450),
    product("p3", "Malai Boti", 650),
    product("p4", "Chicken Tikka Pizza", null, { variantCount: 3, variantFromPrice: 600 }),
    product("p5", "Mint Margarita", 250),
  ]);
  state.listModifierGroups.mockResolvedValue([
    {
      id: "g1", productId: null, name: "Pizza extra choices", isRequired: false,
      minSelections: 0, maxSelections: 3, displayOrder: 0, isActive: true, concurrencyStamp: "g",
      modifiers: [
        { id: "m1", groupId: "g1", name: "Extra cheese", priceDelta: 150, displayOrder: 0, isActive: true },
      ],
      assignedProducts: [{ productId: "p4", productName: "Chicken Tikka Pizza" }],
    },
  ]);
  state.listMenuBranchOverrides.mockResolvedValue([
    { id: "o1", menuItemId: "i1", branchId: "b1", price: 850, isAvailable: true, concurrencyStamp: "c1" },
    { id: "o2", menuItemId: "i3", branchId: "b1", price: null, isAvailable: false },
    { id: "o3", menuItemId: "i3", branchId: "b2", price: 700, isAvailable: true },
  ]);
  state.listBranchModifierOverrides.mockImplementation((branchId: string) =>
    Promise.resolve(
      branchId === "b1" ? [{ modifierId: "m1", branchId: "b1", priceDelta: 180 }] : [],
    ),
  );
  state.listBranchVariantOverrides.mockImplementation((branchId: string) =>
    Promise.resolve(
      branchId === "b1"
        ? [{ variantId: "v1", productId: "p4", branchId: "b1", price: 650 }]
        : [],
    ),
  );
  state.listBranchSummaries.mockResolvedValue([
    branchRow("b1", "Thori branch", true),
    branchRow("b2", "City branch"),
    branchRow("b3", "Mall branch"),
  ]);
  state.getProductDetail.mockResolvedValue({
    product: product("p4", "Chicken Tikka Pizza", null),
    variants: [
      { id: "v1", productId: "p4", name: "Small", price: 600, displayOrder: 0, isActive: true },
      { id: "v2", productId: "p4", name: "Medium", price: 950, displayOrder: 1, isActive: true },
      { id: "v3", productId: "p4", name: "Large", price: 1350, displayOrder: 2, isActive: true },
    ],
    modifierGroups: [],
  });
  state.setBranchOverride.mockResolvedValue({});
  state.clearBranchOverride.mockResolvedValue({});
  state.setBranchVariantPrice.mockResolvedValue({});
  state.clearBranchVariantPrice.mockResolvedValue({});
  state.setBranchModifierPrice.mockResolvedValue({});
  state.clearBranchModifierPrice.mockResolvedValue({});
  state.bulkAvailability.mockResolvedValue({});
  state.publishAffectedMenus.mockResolvedValue(outcome);
  state.publishAffectedMenusForProducts.mockResolvedValue(outcome);
  state.branchDifferencesBatch.mockResolvedValue({
    changed: 2,
    changedMenuItemIds: ["i1", "i3"],
    previous: {
      items: [{ menuItemId: "i1", price: 850, isAvailable: false, soldOutUntilUtc: "2027-01-03T00:00:00Z" }],
      variants: [{ variantId: "v1", price: 650 }],
      modifiers: [{ modifierId: "m1", priceDelta: 180 }],
    },
    current: { items: [], variants: [], modifiers: [] },
  });
});

describe("Prices easy anatomy (owner)", () => {
  it("head, guide, tools, filters, smart, legend, summary, group cards, tags", async () => {
    renderPage();
    expect(await screen.findByRole("heading", { level: 1, name: "Your menu" })).toBeInTheDocument();
    await waitFor(() =>
      expect(document.querySelector("[data-header-chip]")?.textContent).toContain("Live"),
    );
    expect(await screen.findByText(/Changing: Thori branch only/)).toBeInTheDocument();
    expect(screen.getByText(/Example: Menu all/)).toBeInTheDocument();
    expect(screen.getByText(/Others/)).toBeInTheDocument();
    // Tools: branch dropdown, search, segmented view.
    expect(screen.getByRole("combobox", { name: "Prices for branch" })).toBeInTheDocument();
    expect(screen.getByLabelText("Find a food")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Change prices" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Compare branches" })).toBeInTheDocument();
    // Filters + summary (Karahi diff, Malai not sold, pizza size diff).
    expect(await screen.findByRole("button", { name: /Different · 2/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Not sold · 1/ })).toBeInTheDocument();
    expect(screen.getByText(/2 different · 1 not sold · rest same at Thori branch/)).toBeInTheDocument();
    // Smart tools + legend one line.
    expect(screen.getByRole("button", { name: /Show only differences/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Copy differences from branch/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Bulk price change/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Reset this branch/ })).toBeInTheDocument();
    expect(screen.getByText("Colours:")).toBeInTheDocument();
    expect(screen.getByText("Changed now", { selector: "span" })).toBeInTheDocument();
    // Branch summary strip, no branch cards.
    expect(screen.getByText(/Sold 4 of 5/)).toBeInTheDocument();
    expect(screen.getByText(/Basic plan · Prices included · Owner · all 3 branches/)).toBeInTheDocument();
    // Group card + rows.
    expect(screen.getByRole("heading", { name: "Karahi & BBQ" })).toBeInTheDocument();
    expect(screen.getByText("3 foods")).toBeInTheDocument();
    expect(screen.getByText(/1 different here · 1 not sold here/)).toBeInTheDocument();
    expect(screen.getAllByText("Different here").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Not sold here").length).toBeGreaterThan(1); // legend + row tag
    expect(screen.getAllByText(/Sold at 3 of 3 branches/).length).toBeGreaterThan(0);
    expect(screen.getByText(/Sold at 2 of 3 branches/)).toBeInTheDocument();
    // Price input seeded with branch price; Use menu price only on diff row.
    expect(screen.getByLabelText("Price of Chicken Karahi at Thori branch (Rs)")).toHaveValue("850");
    expect(screen.getAllByRole("button", { name: "Use menu price" }).length).toBeGreaterThan(0);
    // Sold switch words.
    expect(screen.getByRole("switch", { name: /Malai Boti at Thori branch: not sold here/ })).toHaveAttribute("aria-checked", "false");
    // Extra choices collapsed summary with diff count.
    expect(screen.getByText(/Extra choices prices at Thori branch · 1 different/)).toBeInTheDocument();
  });

  it("save price → toast Customers see it now + Changed now; Undo restores and removes mark; branch switch clears", async () => {
    renderPage();
    const input = await screen.findByLabelText("Price of Seekh Kebab at Thori branch (Rs)");
    fireEvent.change(input, { target: { value: "500" } });
    fireEvent.click(screen.getByRole("button", { name: "Save Price of Seekh Kebab at Thori branch (Rs)" }));
    await waitFor(() =>
      expect(state.setBranchOverride).toHaveBeenCalledWith(
        "menu1", "i2", "b1", expect.objectContaining({ price: 500, isAvailable: true }),
      ),
    );
    expect(await screen.findByText(/Customers see it now/)).toBeInTheDocument();
    // Legend also says Changed now; the row tag makes two.
    expect(screen.getAllByText("Changed now").length).toBeGreaterThan(1);
    fireEvent.click(screen.getAllByRole("button", { name: "Undo" })[0]!);
    await waitFor(() => expect(state.clearBranchOverride).toHaveBeenCalled());
    await waitFor(() => expect(screen.getAllByText("Changed now")).toHaveLength(1));
  });

  it("filters Different / Not sold and smart Show only differences", async () => {
    renderPage();
    await screen.findByText("Chicken Karahi");
    fireEvent.click(screen.getByRole("button", { name: /Not sold · 1/ }));
    expect(screen.getByText("Malai Boti")).toBeInTheDocument();
    expect(screen.queryByText("Seekh Kebab")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "All" }));
    fireEvent.click(screen.getByRole("button", { name: /Show only differences/ }));
    expect(screen.getByText("Chicken Karahi")).toBeInTheDocument();
    expect(screen.queryByText("Seekh Kebab")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Show all foods/ })).toBeInTheDocument();
  });

  it("compare: menu | this branch | other counts, group heading, tap focuses list", async () => {
    renderPage();
    await screen.findByText("Chicken Karahi");
    fireEvent.click(screen.getByRole("button", { name: "Compare branches" }));
    expect(await screen.findByText("Other 2 branches")).toBeInTheDocument();
    expect(screen.getByText(/◆ different at 1/)).toBeInTheDocument(); // Malai at City
    expect(screen.getAllByText("✓ same at all").length).toBeGreaterThan(0);
    const cell = screen.getByRole("button", { name: /Chicken Karahi at Thori branch:.*Change it/ });
    expect(cell.textContent).toContain("850");
    expect(cell.textContent).toContain("◆ different");
    fireEvent.click(cell);
    expect(await screen.findByLabelText("Price of Chicken Karahi at Thori branch (Rs)")).toBeInTheDocument();
    expect(screen.getByLabelText("Find a food")).toHaveValue("Chicken Karahi");
  });

  it("deep link ?branchId=&q= lands on that branch and food", async () => {
    renderPage("/app/menu/branch-prices?branchId=b2&q=Malai");
    expect(await screen.findByText(/Changing: City branch only/)).toBeInTheDocument();
    expect(screen.getByLabelText("Find a food")).toHaveValue("Malai");
    expect(screen.getByLabelText("Price of Malai Boti at City branch (Rs)")).toHaveValue("700");
  });
});

describe("Prices easy roles / plan / single", () => {
  it("manager: assigned branches only, You manage chip, no All", async () => {
    state.isOwner = false;
    state.roles = ["Branch Manager"];
    state.tenantWide = false;
    state.myBranches = [myBranch("b1", "Thori branch", ["Branch Manager"]), myBranch("b2", "City branch", ["Branch Manager"])];
    state.canManageBranches = ["b1", "b2"];
    renderPage();
    expect(await screen.findByText("You manage 2 branches")).toBeInTheDocument();
    expect(screen.getByText(/Manager · 2 assigned branches only/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("combobox", { name: "Prices for branch" }));
    const options = await screen.findAllByRole("option");
    expect(options.map((o) => o.textContent)).toEqual([
      expect.stringContaining("Thori branch"),
      expect.stringContaining("City branch"),
    ]);
    expect(screen.queryByRole("option", { name: /Mall/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("option", { name: /All branches/ })).not.toBeInTheDocument();
  });

  it("cashier: view only, inputs/switches disabled, no smart tools", async () => {
    state.isOwner = false;
    state.roles = ["Cashier"];
    state.tenantWide = false;
    state.myBranches = [myBranch("b1", "Thori branch", ["Cashier"]), myBranch("b2", "City branch", ["Cashier"])];
    state.canManageBranches = [];
    renderPage();
    expect(await screen.findByText(/View only · Thori branch/)).toBeInTheDocument();
    expect(screen.getByText(/Cashier · view only/)).toBeInTheDocument();
    expect(await screen.findByLabelText("Price of Chicken Karahi at Thori branch (Rs)")).toBeDisabled();
    expect(screen.getByRole("switch", { name: /Chicken Karahi at Thori branch/ })).toBeDisabled();
    expect(screen.queryByRole("button", { name: /Bulk price change/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Reset this branch/ })).not.toBeInTheDocument();
  });

  it("waiter: plain no-Prices state + Open Orders; kitchen: Open Kitchen", async () => {
    state.isOwner = false;
    state.roles = ["Waiter"];
    state.tenantWide = false;
    state.myBranches = [myBranch("b1", "Thori branch", ["Waiter"])];
    state.canManageBranches = [];
    const { unmount } = renderPage();
    expect(await screen.findByText("Prices is not for Waiter")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open Orders" })).toHaveAttribute("href", "/app/orders");
    unmount();
    state.roles = ["Kitchen"];
    state.myBranches = [myBranch("b1", "Thori branch", ["Kitchen"])];
    state.canView = false;
    renderPage();
    expect(await screen.findByText("Prices is not for Kitchen")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open Kitchen" })).toHaveAttribute("href", "/app/kitchen");
  });

  it("single branch: no Prices needed + Open Foods", async () => {
    state.listBranchSummaries.mockResolvedValue([branchRow("b1", "Thori branch", true)]);
    renderPage();
    expect(await screen.findByText("One branch — no Prices tab needed")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open Foods" })).toHaveAttribute("href", "/app/menu/products");
  });

  it("no active plan: locked, owner Pay bill path, prices saved; staff ask owner", async () => {
    state.planBlocked = true;
    const { unmount } = renderPage();
    expect(await screen.findByText("No active plan — Prices is locked")).toBeInTheDocument();
    expect(screen.getByText(/Pay the bill to use menu and Prices again\. Your prices are saved\./)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open Plan & bills" })).toBeInTheDocument();
    expect(screen.queryByLabelText("Find a food")).not.toBeInTheDocument();
    unmount();
    state.isOwner = false;
    state.canSubscription = false;
    renderPage();
    expect(await screen.findByText(/Ask the owner to pay the bill\. Your prices are saved\./)).toBeInTheDocument();
  });

  it("many branches: dropdown caps at 30 with footer, search narrows", async () => {
    const many = Array.from({ length: 40 }, (_, i) =>
      branchRow(`b${i + 1}`, `Branch ${i + 1}`, i === 0),
    );
    state.listBranchSummaries.mockResolvedValue(many);
    renderPage();
    await screen.findByText(/Changing: Branch 1 only/);
    fireEvent.click(screen.getByRole("combobox", { name: "Prices for branch" }));
    const options = await screen.findAllByRole("option");
    expect(options).toHaveLength(30);
    expect(document.querySelector("[data-dropdown-more]")?.textContent).toBe(
      "Showing 30 of 40 branches — type to narrow",
    );
    fireEvent.change(screen.getByLabelText("Search Prices for branch"), {
      target: { value: "Branch 39" },
    });
    await waitFor(() => expect(screen.getAllByRole("option")).toHaveLength(1));
    expect(screen.getByRole("option", { name: /Branch 39/ })).toBeInTheDocument();
  });
});

describe("Prices easy smart tools (batch contract)", () => {
  it("copy: preview → apply operation 0 → toast + Undo Restore with previous, new key", async () => {
    renderPage();
    await screen.findByText("Chicken Karahi");
    fireEvent.click(screen.getByRole("button", { name: /Copy differences from branch/ }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/Preview: 1 food changes at Thori branch/)).toBeInTheDocument();
    expect(within(dialog).getByText(/Malai Boti: Rs 700/)).toBeInTheDocument();
    // Target extra-choice difference is part of the preview too.
    expect(
      await within(dialog).findByText(/Extra choices: 1 different price at Thori branch go back to menu prices/),
    ).toBeInTheDocument();
    expect(within(dialog).getByText(/Nothing changes until you tap/)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Copy to Thori branch" }));
    await waitFor(() =>
      expect(state.branchDifferencesBatch).toHaveBeenCalledWith(
        "menu1",
        expect.objectContaining({ targetBranchId: "b1", operation: 0, sourceBranchId: "b2" }),
      ),
    );
    expect((await screen.findAllByText(/Copied differences from City branch to Thori branch/)).length).toBeGreaterThan(0);
    expect(screen.getByText(/Customers see it now/)).toBeInTheDocument();
    const firstKey = state.branchDifferencesBatch.mock.calls[0]![1].idempotencyKey;
    expect(firstKey).toBeTruthy();
    fireEvent.click(screen.getAllByRole("button", { name: "Undo" })[0]!);
    await waitFor(() => expect(state.branchDifferencesBatch).toHaveBeenCalledTimes(2));
    const undoBody = state.branchDifferencesBatch.mock.calls[1]![1];
    expect(undoBody.operation).toBe(3);
    expect(undoBody.restore).toEqual({
      items: [{ menuItemId: "i1", price: 850, isAvailable: false, soldOutUntilUtc: "2027-01-03T00:00:00Z" }],
      variants: [{ variantId: "v1", price: 650 }],
      modifiers: [{ modifierId: "m1", priceDelta: 180 }],
    });
    expect(undoBody.idempotencyKey).not.toBe(firstKey);
  });


  it("copy: extra-choice-only differences preview and enable Apply", async () => {
    state.listMenuBranchOverrides.mockResolvedValue([]);
    state.listBranchVariantOverrides.mockImplementation(() => Promise.resolve([]));
    state.listBranchModifierOverrides.mockImplementation((branchId: string) =>
      Promise.resolve(branchId === "b2" ? [{ modifierId: "m1", branchId: "b2", priceDelta: 200 }] : []),
    );
    renderPage();
    await screen.findByText("Chicken Karahi");
    fireEvent.click(screen.getByRole("button", { name: /Copy differences from branch/ }));
    const dialog = await screen.findByRole("dialog");
    expect(
      await within(dialog).findByText(/Extra choices: 1 different price copies from City branch/),
    ).toBeInTheDocument();
    const apply = within(dialog).getByRole("button", { name: "Copy to Thori branch" }) as HTMLButtonElement;
    expect(apply.disabled).toBe(false);
    fireEvent.click(apply);
    await waitFor(() =>
      expect(state.branchDifferencesBatch).toHaveBeenCalledWith(
        "menu1",
        expect.objectContaining({ targetBranchId: "b1", operation: 0, sourceBranchId: "b2" }),
      ),
    );
  });

  it("smart retry reuses the same idempotency key for the same confirmed intent", async () => {
    state.branchDifferencesBatch
      .mockRejectedValueOnce(new Error("lost response"))
      .mockResolvedValue({
        changed: 1,
        changedMenuItemIds: ["i3"],
        previous: { items: [], variants: [], modifiers: [] },
        current: { items: [], variants: [], modifiers: [] },
      });
    renderPage();
    await screen.findByText("Chicken Karahi");
    fireEvent.click(screen.getByRole("button", { name: /Copy differences from branch/ }));
    const dialog = await screen.findByRole("dialog");
    await waitFor(() =>
      expect(
        (within(dialog).getByRole("button", { name: "Copy to Thori branch" }) as HTMLButtonElement).disabled,
      ).toBe(false),
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "Copy to Thori branch" }));
    await waitFor(() => expect(state.branchDifferencesBatch).toHaveBeenCalledTimes(1));
    // Sheet stays open after the failure; tapping Apply again is a
    // retry of the SAME intent and must reuse the key.
    await waitFor(() =>
      expect(
        (within(dialog).getByRole("button", { name: "Copy to Thori branch" }) as HTMLButtonElement).disabled,
      ).toBe(false),
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "Copy to Thori branch" }));
    await waitFor(() => expect(state.branchDifferencesBatch).toHaveBeenCalledTimes(2));
    const keys = state.branchDifferencesBatch.mock.calls.map((c) => c[1].idempotencyKey);
    expect(keys[0]).toBeTruthy();
    expect(keys[1]).toBe(keys[0]);
  });

  it("copy Apply to more branches never offers the source branch itself", async () => {
    renderPage();
    await screen.findByText("Chicken Karahi");
    fireEvent.click(screen.getByRole("button", { name: /Copy differences from branch/ }));
    const dialog = await screen.findByRole("dialog");
    await waitFor(() =>
      expect(
        (within(dialog).getByRole("button", { name: "Copy to Thori branch" }) as HTMLButtonElement).disabled,
      ).toBe(false),
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "Copy to Thori branch" }));
    const more = await screen.findByRole("button", { name: /Apply to more branches/ });
    fireEvent.click(more);
    const applyDialog = await screen.findByRole("dialog");
    expect(within(applyDialog).getByText("Mall branch")).toBeInTheDocument();
    expect(within(applyDialog).queryByText("City branch")).not.toBeInTheDocument();
    expect(within(applyDialog).queryByText("Thori branch")).not.toBeInTheDocument();
  });

  it("bulk: preview rounds to nearest Rs 10, apply operation 1; Cancel changes nothing", async () => {
    renderPage();
    await screen.findByText("Chicken Karahi");
    fireEvent.click(screen.getByRole("button", { name: /Bulk price change/ }));
    const dialog = await screen.findByRole("dialog");
    // +10% default: Karahi 850 → 940 (935 rounds to 940), Kebab 450 → 500.
    expect(within(dialog).getByText(/Chicken Karahi: Rs 850 → Rs 940/)).toBeInTheDocument();
    expect(within(dialog).getByText(/Seekh Kebab: Rs 450 → Rs 500/)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(state.branchDifferencesBatch).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /Bulk price change/ }));
    const dialog2 = await screen.findByRole("dialog");
    fireEvent.click(within(dialog2).getByRole("button", { name: "Apply to Thori branch" }));
    await waitFor(() =>
      expect(state.branchDifferencesBatch).toHaveBeenCalledWith(
        "menu1",
        expect.objectContaining({ targetBranchId: "b1", operation: 1, bulkKind: 0, bulkValue: 10, sectionId: null }),
      ),
    );
    expect((await screen.findAllByText(/Bulk change done at Thori branch/)).length).toBeGreaterThan(0);
  });

  it("reset: preview count/list, Escape closes with no call, apply operation 2", async () => {
    renderPage();
    await screen.findByText("Chicken Karahi");
    fireEvent.click(screen.getByRole("button", { name: /Reset this branch/ }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/Remove all/)).toBeInTheDocument();
    expect(within(dialog).getByText(/Chicken Karahi: back to Rs 800, sold here/)).toBeInTheDocument();
    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(state.branchDifferencesBatch).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /Reset this branch/ }));
    const dialog2 = await screen.findByRole("dialog");
    fireEvent.click(within(dialog2).getByRole("button", { name: "Reset Thori branch" }));
    await waitFor(() =>
      expect(state.branchDifferencesBatch).toHaveBeenCalledWith(
        "menu1",
        expect.objectContaining({ targetBranchId: "b1", operation: 2 }),
      ),
    );
    expect((await screen.findAllByText(/Thori branch reset/)).length).toBeGreaterThan(0);
  });
});
