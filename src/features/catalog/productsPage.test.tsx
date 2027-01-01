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
});

describe("ProductsPage compact menu bar (owner 2026-12-31 + 2027-01-01)", () => {
  it("Your menu + Live chip, Menu/Branch dropdowns always (1 menu, 1 branch), tools in order, no duplicates", async () => {
    renderPage();
    expect(await screen.findByRole("heading", { level: 1, name: "Your menu" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Your foods" })).toBeNull();
    await waitFor(() => expect(screen.getByText("Live")).toBeInTheDocument());
    expect(screen.queryByText(/branch prices can differ/)).toBeNull();

    // Both dropdowns even with one menu / one branch, real names.
    const menuPick = screen.getByLabelText("Which menu are you changing?") as HTMLButtonElement;
    const branchPick = screen.getByLabelText("Which branch are you editing?") as HTMLButtonElement;
    await waitFor(() => expect(menuPick.value).toBe("m1"));
    expect(menuPick).toHaveTextContent("Main menu");
    // Open list: search on top, full names, selected check.
    fireEvent.click(menuPick);
    expect(screen.getByLabelText(/Search Which menu/)).toBeInTheDocument();
    expect(screen.getByRole("option", { name: /Main menu/ })).toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(screen.getByLabelText(/Search Which menu/), { key: "Escape" });
    expect(branchPick.value).toBe("b1");
    expect(branchPick).toHaveTextContent("Main Branch");
    fireEvent.click(branchPick);
    expect(screen.getByRole("option", { name: /Main Branch/ })).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: /All branches/ })).toBeNull();
    fireEvent.keyDown(screen.getByLabelText(/Search Which branch/), { key: "Escape" });

    // Foods arranged: group header + count + add-in-group, aligned
    // Selling switch and Price box, Change then Delete.
    expect(await screen.findByText("Mains")).toBeInTheDocument();
    expect(screen.getByText("1 food")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Add food in Mains" })).toHaveAttribute(
      "href",
      "/app/menu/products/new?menuId=m1&group=s1",
    );
    expect(screen.getByRole("switch", { name: /Chicken Biryani: selling/ })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByLabelText(/Price for Chicken Biryani/)).toHaveValue("450");
    const change = screen.getByRole("link", { name: "Change" });
    const del = screen.getByRole("button", { name: "Delete Chicken Biryani" });
    expect(change.compareDocumentPosition(del) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    // Tools order: See as customer, Add group, Add food, Add deal.
    const see = await screen.findByRole("link", { name: "See as customer" });
    const group = screen.getByRole("link", { name: "Add group" });
    const food = screen.getByRole("link", { name: "Add food" });
    const deal = screen.getByRole("link", { name: "Add deal" });
    for (const [a, b] of [[see, group], [group, food], [food, deal]] as const) {
      expect(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
    // Menu context rides the Add links; Add group opens Builder panel.
    expect(group).toHaveAttribute("href", "/app/menu/builder?addGroup=1&menuId=m1");
    expect(food).toHaveAttribute("href", "/app/menu/products/new?menuId=m1");
    expect(deal).toHaveAttribute("href", "/app/menu/products/new?deal=1&menuId=m1");
    // One green primary; short phone words inside full names.
    expect(food.className).toContain("bg-brand");
    expect(group.className).not.toContain("bg-brand ");
    expect(food.textContent).toContain("Food");
    expect(see.textContent).toContain("Customer");

    // Duplicates gone for managers.
    expect(screen.queryByRole("link", { name: "Bring in a list" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Save a copy of this menu" })).toBeNull();
    expect(screen.queryByLabelText("Which menu to save a copy of")).toBeNull();

    // Slim filters: aria names, no visible label row.
    expect(screen.getByLabelText("Find a food")).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Show" })).toBeInTheDocument();
    expect(screen.getByLabelText("Sort foods")).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "View" })).toBeInTheDocument();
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
    expect(await screen.findByText(/menu picker and Live state cannot be shown/)).toBeInTheDocument();
    expect(screen.queryByText("Live")).toBeNull();
    expect(screen.queryByText("Not live yet")).toBeNull();
  });

  it("2 menus / 2 branches: picker choice drives Add links and Looking-at branch context", async () => {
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
    const menuPick = await screen.findByLabelText("Which menu are you changing?");
    await waitFor(() => expect((menuPick as HTMLButtonElement).value).toBe("m1"));
    fireEvent.click(menuPick);
    fireEvent.click(screen.getByRole("option", { name: /Ramadan menu/ }));
    await waitFor(() =>
      expect(screen.getByRole("link", { name: "Add food" })).toHaveAttribute(
        "href",
        "/app/menu/products/new?menuId=m2",
      ),
    );
    // Default shared editing; picking City shows its truth + controls.
    expect(screen.getByText("All branches · shared menu")).toBeInTheDocument();
    const branchPick = screen.getByLabelText("Which branch are you editing?");
    fireEvent.click(branchPick);
    expect(screen.getByRole("option", { name: /All branches/ })).toHaveTextContent("Shared menu, every branch");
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
    const first = renderPage();
    expect(await screen.findByText("City Branch only · changes live now")).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText("Which branch are you editing?"));
    expect(screen.queryByRole("option", { name: /All branches/ })).toBeNull();
    expect(screen.queryByRole("option", { name: /Main Branch/ })).toBeNull();
    fireEvent.keyDown(screen.getByLabelText(/Search Which branch/), { key: "Escape" });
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
    // Pickers still always shown for context.
    expect(screen.getByLabelText("Which menu are you changing?")).toBeInTheDocument();
    expect(screen.getByLabelText("Which branch are you editing?")).toBeInTheDocument();
    await waitFor(() =>
      expect((screen.getByLabelText("Which menu are you changing?") as HTMLSelectElement).value).toBe("m1"),
    );
    fireEvent.click(save);
    await waitFor(() => expect(state.exportCsv).toHaveBeenCalledWith("m1"));
  });

  it("view/export-only, single branch: no copy-the-menu tool (owner 2027-01-01)", async () => {
    state.canManage = false;
    renderPage();
    await screen.findByLabelText("Which menu are you changing?");
    await waitFor(() =>
      expect((screen.getByLabelText("Which menu are you changing?") as HTMLSelectElement).value).toBe("m1"),
    );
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

  it("no order arrows without tenant catalog manage (branch manager / cashier)", async () => {
    state.canManage = false;
    renderPage();
    expect(await screen.findByText("Mains")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Move .* up/ })).toBeNull();
  });
});
