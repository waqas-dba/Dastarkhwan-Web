import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import ProductsPage from "./ProductsPage";

const state = vi.hoisted(() => ({
  listProducts: vi.fn(),
  listAllMenus: vi.fn(),
  listModifierGroups: vi.fn(),
  exportCsv: vi.fn(),
  getMenu: vi.fn(),
  listMenuBranchOverrides: vi.fn(),
  setBranchOverride: vi.fn(),
  clearBranchOverride: vi.fn(),
  publishAffectedMenus: vi.fn(),
  reorderMenu: vi.fn(),
  createSection: vi.fn(),
  updateSection: vi.fn(),
  toggleSection: vi.fn(),
  publishMenu: vi.fn(),
  planBlocked: false,
  canInBranch: true,
  hasTenantWideAccess: true,
  canManage: true,
  canView: true,
  dealsNotEntitled: false,
  branches: [{ branchId: "b1", name: "Main Branch", status: "Active", isMain: true }],
  selectedBranchId: "b1" as string | null,
  selectBranch: vi.fn(),
}));

vi.mock("./api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./api")>();
  return {
    ...actual,
    catalogApi: {
      ...actual.catalogApi,
      listProducts: state.listProducts,
      listAllMenus: state.listAllMenus,
      listModifierGroups: state.listModifierGroups,
      exportCsv: state.exportCsv,
      getMenu: state.getMenu,
      listMenuBranchOverrides: state.listMenuBranchOverrides,
      setBranchOverride: state.setBranchOverride,
      clearBranchOverride: state.clearBranchOverride,
      reorderMenu: state.reorderMenu,
      createSection: state.createSection,
      updateSection: state.updateSection,
      toggleSection: state.toggleSection,
      publishMenu: state.publishMenu,
    },
    publishAffectedMenus: state.publishAffectedMenus,
  };
});
vi.mock("./PlanMenuNote", () => ({
  PlanMenuNote: () => null,
  DealsPlanNote: () => null,
  useMenuPlanBlocked: () => state.planBlocked,
  useDealsNotEntitled: () => state.dealsNotEntitled,
}));
vi.mock("@/lib/auth/useSession", () => ({
  usePermissions: () => ({
    can: (p: string) => (p === "catalog.view" ? state.canView : state.canManage),
    canTenant: (p: string) => (p === "catalog.manage" ? state.canManage : true),
    canInBranch: () => state.canInBranch,
    isLoading: false,
  }),
}));
vi.mock("@/features/store-admin/api", () => ({
  storeApi: { getStore: vi.fn(async () => ({ slug: "test-shop" })) },
}));
vi.mock("@/lib/branch/BranchContext", () => ({
  useBranch: () => ({
    branches: state.branches,
    selectedBranch: state.branches.find((b) => b.branchId === state.selectedBranchId) ?? null,
    selectedBranchId: state.selectedBranchId,
    selectBranch: state.selectBranch,
    hasTenantWideAccess: state.hasTenantWideAccess,
    isBranchOnly: false,
    isLoading: false,
    branchesUnavailable: false,
    refetch: () => undefined,
  }),
}));

const menu = (over: Record<string, unknown> = {}) => ({
  id: "m1",
  name: "Main menu",
  displayOrder: 0,
  isDefault: true,
  status: 0,
  isPublished: true,
  publishedVersion: 1,
  hasUnpublishedChanges: false,
  ...over,
});

function renderPage(entry = "/app/menu/products") {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[entry]}>
        <ProductsPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  state.canManage = true;
  state.canView = true;
  state.dealsNotEntitled = false;
  state.branches = [{ branchId: "b1", name: "Main Branch", status: "Active", isMain: true }];
  state.selectedBranchId = "b1";
  state.listProducts.mockResolvedValue({
    items: [
      { id: "p1", name: "Chicken Biryani", basePrice: 450, currency: "PKR", isActive: true, isDeal: false },
    ],
    totalCount: 1,
    page: 1,
    pageSize: 50,
  });
  state.listAllMenus.mockResolvedValue([menu()]);
  state.listModifierGroups.mockResolvedValue([]);
  state.exportCsv.mockResolvedValue(new Blob(["x"]));
  state.planBlocked = false;
  state.canInBranch = true;
  state.hasTenantWideAccess = true;
  state.getMenu.mockResolvedValue({
    menu: menu(),
    sections: [{ id: "s1", menuId: "m1", name: "Mains", displayOrder: 0, isActive: true }],
    branchIds: [],
    items: [{
      id: "i1", menuId: "m1", sectionId: "s1", productId: "p1", productName: "Chicken Biryani",
      productIsActive: true, displayOrder: 0, price: null, resolvedPrice: 450, currency: "PKR",
      isAvailable: true, dineIn: true, takeaway: true, whatsAppOrdering: true, delivery: true,
    }],
  });
  state.listMenuBranchOverrides.mockResolvedValue([]);
  state.setBranchOverride.mockResolvedValue({});
  state.clearBranchOverride.mockResolvedValue({});
  state.publishAffectedMenus.mockResolvedValue({ published: ["Main menu"], failed: [], notLive: [], warnings: [] });
  state.reorderMenu.mockResolvedValue({});
  state.createSection.mockResolvedValue({ id: "s9", menuId: "m1", name: "Ramadan foods", displayOrder: 1, isActive: true });
  state.updateSection.mockResolvedValue({});
  state.toggleSection.mockResolvedValue({});
  state.publishMenu.mockResolvedValue(menu());
});

describe("ProductsPage compact menu bar (owner 2026-12-31 + 2027-01-01)", () => {
  it("single menu: Your menu + Live, NO menu dropdown, single branch NO Prices-for, Add tools order", async () => {
    renderPage();
    expect(await screen.findByRole("heading", { level: 1, name: "Your menu" })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText("Live")).toBeInTheDocument());
    // No menu dropdown/name, no Prices-for selector (1 branch).
    expect(screen.queryByLabelText(/Which menu/)).toBeNull();
    expect(screen.queryByText("Main menu")).toBeNull();
    expect(screen.queryByLabelText(/Prices for/)).toBeNull();
    expect(screen.queryByText(/Prices for/)).toBeNull();
    expect(await screen.findByText("Mains")).toBeInTheDocument();
    expect(screen.getByText("1 food")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Add food in Mains" })).toHaveAttribute(
      "href", "/app/menu/products/new?menuId=m1&group=s1");
    expect(screen.getByRole("switch", { name: /Chicken Biryani: selling/ })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByLabelText(/Price for Chicken Biryani/)).toHaveValue("450");
    const change = screen.getByRole("link", { name: "Change" });
    const del = screen.getByRole("button", { name: "Delete Chicken Biryani" });
    expect(change.compareDocumentPosition(del) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // Exact order: See as customer (title row) > Add group/food/deal/import > filters > groups.
    const see = await screen.findByRole("link", { name: "See as customer" });
    const group = screen.getByRole("button", { name: "Add group" });
    const food = screen.getByRole("link", { name: "Add food" });
    const deal = screen.getByRole("link", { name: "Add deal" });
    const imp = screen.getByRole("link", { name: "Import & export" });
    const filters = screen.getByLabelText("Find a food");
    for (const [a, b] of [[see, group], [group, food], [food, deal], [deal, imp], [imp, filters]] as const) {
      expect(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
    expect(food).toHaveAttribute("href", "/app/menu/products/new?menuId=m1");
    expect(deal).toHaveAttribute("href", "/app/menu/products/new?deal=1&menuId=m1");
    expect(food.className).toContain("bg-brand");
    expect(screen.queryByRole("button", { name: "Save a copy of this menu" })).toBeNull();
    expect(screen.getByRole("group", { name: "Show" })).toBeInTheDocument();
    expect(screen.getByLabelText("Sort foods")).toBeInTheDocument();
  });

  it("chip truth: unpublished changes and not-live; no chip on menus error", async () => {
    state.listAllMenus.mockResolvedValue([menu({ hasUnpublishedChanges: true })]);
    const { unmount } = renderPage();
    expect(await screen.findByText("Changes not live yet")).toBeInTheDocument();
    unmount();

    state.listAllMenus.mockResolvedValue([menu({ isPublished: false, publishedVersion: 0 })]);
    const second = renderPage();
    expect(await screen.findByText("Not live yet")).toBeInTheDocument();
    second.unmount();

    state.listAllMenus.mockRejectedValue(new Error("down"));
    renderPage();
    expect(await screen.findByText(/Live state cannot be shown/)).toBeInTheDocument();
    expect(screen.queryByText("Live")).toBeNull();
    expect(screen.queryByText("Not live yet")).toBeNull();
  });

  it("legacy 2 menus / 2 branches: no menu picker, default menu under layer, Prices-for All+branches", async () => {
    state.listAllMenus.mockResolvedValue([
      menu(),
      menu({ id: "m2", name: "Ramadan menu", isDefault: false, displayOrder: 1 }),
    ]);
    state.branches = [
      { branchId: "b1", name: "Main Branch", status: "Active", isMain: true },
      { branchId: "b2", name: "City Branch", status: "Active", isMain: false },
    ];
    state.selectedBranchId = null;
    renderPage();
    expect(await screen.findByText("Shared menu · changes live now")).toBeInTheDocument();
    expect(screen.queryByLabelText(/Which menu/)).toBeNull();
    expect(screen.queryByText(/Ramadan menu/)).toBeNull();
    expect(screen.getByText("You manage: all branches")).toBeInTheDocument();
    // Add lands in the default (serving) menu automatically.
    await waitFor(() => expect(screen.getByRole("link", { name: "Add food" })).toHaveAttribute("href", "/app/menu/products/new?menuId=m1"));
    const pick = screen.getByLabelText("Prices for which branch?");
    fireEvent.click(pick);
    expect(screen.getByRole("option", { name: /All branches/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("option", { name: /City Branch/ }));
    expect(await screen.findByText("City Branch only · changes live now")).toBeInTheDocument();
    expect(await screen.findByRole("switch", { name: /Chicken Biryani at City Branch/ })).toBeInTheDocument();
    expect(screen.getByLabelText(/Price here for Chicken Biryani at City Branch/)).toBeInTheDocument();
  });

  it("branch view: Selling here switch, Price here box, Different note, Use shared auto-live + Undo, Add food warns", async () => {
    state.branches = [
      { branchId: "b1", name: "Main Branch", status: "Active", isMain: true },
      { branchId: "b2", name: "City Branch", status: "Active", isMain: false },
    ];
    state.listMenuBranchOverrides.mockResolvedValue([
      { id: "o1", menuItemId: "i1", branchId: "b2", price: 480, isAvailable: false },
    ]);
    renderPage("/app/menu/products?branchId=b2");
    const selling = await screen.findByRole("switch", { name: /Chicken Biryani at City Branch/ });
    expect(selling).toHaveAttribute("aria-checked", "false");
    expect(screen.getAllByText("Not selling").length).toBeGreaterThan(1);
    expect(screen.getByLabelText(/Price here for Chicken Biryani at City Branch/)).toHaveValue("480");
    expect(screen.getByText(/Different · shared Rs 450/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Use shared" }));
    expect(await screen.findByText(/Customers see it now/)).toBeInTheDocument();
    expect(state.setBranchOverride).toHaveBeenCalledWith("m1", "i1", "b2", expect.objectContaining({ price: null, isAvailable: false }));
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() =>
      expect(state.setBranchOverride).toHaveBeenCalledWith("m1", "i1", "b2", expect.objectContaining({ price: 480, isAvailable: false })),
    );
    fireEvent.click(screen.getByRole("link", { name: "Add food" }));
    expect(await screen.findByText("New food sells at all branches")).toBeInTheDocument();
  });

  it("roles: branch manager own branch only, no All; cashier/no-permission and plan-blocked get no branch controls", async () => {
    // Branch manager: one accessible branch of a 2-branch shop is
    // modelled by accessible list + no tenant-wide access; here the
    // accessible list is own branch only and context lands on it.
    state.branches = [{ branchId: "b2", name: "City Branch", status: "Active", isMain: false }];
    state.hasTenantWideAccess = false;
    state.canManage = false; // branch-scoped manage only (canInBranch)
    const first = renderPage();
    expect(await screen.findByText("City Branch only · changes live now")).toBeInTheDocument();
    // One assigned branch = plain chip, no dropdown choice, no All.
    expect(screen.queryByLabelText("Prices for which branch?")).toBeNull();
    expect(screen.getByText("You manage: City Branch")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Add food" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Add group" })).toBeNull();
    expect(await screen.findByRole("switch", { name: /Chicken Biryani at City Branch/ })).toBeInTheDocument();
    first.unmount();

    // No catalog.manage in branch (cashier): truth visible, controls absent.
    state.branches = [
      { branchId: "b1", name: "Main Branch", status: "Active", isMain: true },
      { branchId: "b2", name: "City Branch", status: "Active", isMain: false },
    ];
    state.hasTenantWideAccess = true;
    state.canManage = false;
    state.canInBranch = false;
    const second = renderPage("/app/menu/products?branchId=b2");
    expect(await screen.findByText("City Branch only · changes live now")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText(/Loading City Branch prices/)).toBeNull());
    expect(screen.queryByRole("switch", { name: /Chicken Biryani at City Branch/ })).toBeNull();
    expect(screen.queryByLabelText(/Price here for Chicken Biryani/)).toBeNull();
    second.unmount();

    // Plan blocked (no digital menu / no active plan): controls absent.
    state.canManage = true;
    state.canInBranch = true;
    state.planBlocked = true;
    renderPage("/app/menu/products?branchId=b2");
    expect(await screen.findByText("City Branch only · changes live now")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText(/Loading City Branch prices/)).toBeNull());
    expect(screen.queryByRole("switch", { name: /Chicken Biryani at City Branch/ })).toBeNull();
  });

  it("view/export-only, 2 branches: Save a copy stays (of picked menu), Add tools absent", async () => {
    state.canManage = false;
    state.branches = [
      { branchId: "b1", name: "Main Branch", status: "Active", isMain: true },
      { branchId: "b2", name: "City Branch", status: "Active", isMain: false },
    ];
    renderPage();
    const save = await screen.findByRole("button", { name: "Save a copy of this menu" });
    expect(screen.queryByRole("link", { name: "Add food" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Add group" })).toBeNull();
    expect(screen.queryByLabelText(/Which menu/)).toBeNull();
    expect(screen.getByLabelText("Prices for which branch?")).toBeInTheDocument();
    await waitFor(() => expect(save).toBeEnabled());
    fireEvent.click(save);
    await waitFor(() => expect(state.exportCsv).toHaveBeenCalledWith("m1"));
  });

  it("view/export-only, single branch: no copy-the-menu tool (owner 2027-01-01)", async () => {
    state.canManage = false;
    renderPage();
    await screen.findByText("Mains");
    expect(screen.queryByLabelText(/Prices for/)).toBeNull();
    expect(screen.queryByRole("button", { name: /save a copy/i })).toBeNull();
    expect(screen.queryByText(/copy of the menu/i)).toBeNull();
  });

  it("deals not in plan: no Add deal", async () => {
    state.dealsNotEntitled = true;
    renderPage();
    await screen.findByRole("link", { name: "Add food" });
    expect(screen.queryByRole("link", { name: "Add deal" })).toBeNull();
  });
  it("order arrows: group + food move via reorder contract, ends disabled, saved message", async () => {
    state.listProducts.mockResolvedValue({
      items: [
        { id: "p1", name: "Chicken Biryani", basePrice: 450, currency: "PKR", isActive: true, isDeal: false },
        { id: "p2", name: "Beef Burger", basePrice: 800, currency: "PKR", isActive: true, isDeal: false },
      ],
      totalCount: 2, page: 1, pageSize: 50,
    });
    state.getMenu.mockResolvedValue({
      menu: menu(),
      sections: [
        { id: "s1", menuId: "m1", name: "Mains", displayOrder: 0, isActive: true },
        { id: "s2", menuId: "m1", name: "Grill", displayOrder: 1, isActive: true },
      ],
      branchIds: [],
      items: [
        { id: "i1", menuId: "m1", sectionId: "s1", productId: "p1", productName: "Chicken Biryani", productIsActive: true, displayOrder: 0, price: null, resolvedPrice: 450, currency: "PKR", isAvailable: true },
        { id: "i2", menuId: "m1", sectionId: "s1", productId: "p2", productName: "Beef Burger", productIsActive: true, displayOrder: 1, price: null, resolvedPrice: 800, currency: "PKR", isAvailable: true },
      ],
    });
    renderPage();
    expect(await screen.findByText("Mains")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Move Mains group up" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Move Chicken Biryani up" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Move Beef Burger up" }));
    await waitFor(() => expect(state.reorderMenu).toHaveBeenCalled());
    const [menuId, payload] = state.reorderMenu.mock.calls[0] as [string, { sectionIds: string[]; itemsBySection: { sectionId: string | null; itemIds: string[] }[] }];
    expect(menuId).toBe("m1");
    expect(payload.itemsBySection.find((x) => x.sectionId === "s1")?.itemIds).toEqual(["i2", "i1"]);
    expect(await screen.findByText(/Saved · Beef Burger moved up in Mains/)).toBeInTheDocument();
  });

  it("order arrows present but disabled without tenant catalog manage (manager/staff)", async () => {
    state.canManage = false;
    renderPage();
    expect(await screen.findByText("Mains")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Move Mains group up" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Move Chicken Biryani down" })).toBeDisabled();
  });

  it("seasonal Ramadan group: Add group with show dates + group Dates edit, Put live publishes waiting menus", async () => {
    state.listAllMenus.mockResolvedValue([menu({ hasUnpublishedChanges: true })]);
    state.getMenu.mockResolvedValue({
      menu: menu({ hasUnpublishedChanges: true }),
      sections: [{ id: "s1", menuId: "m1", name: "Ramadan foods", displayOrder: 0, isActive: true, showFrom: "2027-02-18", showTo: "2027-03-20" }],
      branchIds: [],
      items: [{ id: "i1", menuId: "m1", sectionId: "s1", productId: "p1", productName: "Chicken Biryani", productIsActive: true, displayOrder: 0, price: null, resolvedPrice: 450, currency: "PKR", isAvailable: true }],
    });
    renderPage();
    expect(await screen.findByText("Show 18 Feb – 20 Mar")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Put live now" }));
    await waitFor(() => expect(state.publishMenu).toHaveBeenCalledWith("m1"));
    fireEvent.click(screen.getByRole("button", { name: "Add group" }));
    fireEvent.change(screen.getByLabelText("Group name"), { target: { value: "Ramadan foods" } });
    fireEvent.change(screen.getByLabelText(/Show from/), { target: { value: "2027-02-18" } });
    fireEvent.change(screen.getByLabelText(/Show until/), { target: { value: "2027-03-20" } });
    fireEvent.click(screen.getAllByRole("button", { name: "Add group" }).at(-1)!);
    await waitFor(() => expect(state.createSection).toHaveBeenCalledWith("m1", expect.objectContaining({ name: "Ramadan foods", showFrom: "2027-02-18", showTo: "2027-03-20" })));
    // Show dates edit: plain Show from/until + Clear dates.
    fireEvent.click(screen.getByRole("button", { name: "Show dates for Ramadan foods group" }));
    expect(screen.getByLabelText(/Show from/)).toHaveValue("2027-02-18");
    expect(screen.getByLabelText(/Show until/)).toHaveValue("2027-03-20");
    fireEvent.click(screen.getByRole("button", { name: /Clear dates/ }));
    expect(screen.getByLabelText(/Show from/)).toHaveValue("");
    expect(screen.getByLabelText(/Show until/)).toHaveValue("");
  });
});
