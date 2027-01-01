import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import MenuBuilderPage from "./MenuBuilderPage";
import ProductEditorPage, { WhereSold } from "./ProductEditorPage";
import { publishBarState } from "./menuLogic";

const state = vi.hoisted(() => ({
  listAllMenus: vi.fn(),
  getDefaultMenu: vi.fn(),
  getMenu: vi.fn(),
  listAllProducts: vi.fn(),
  updateItem: vi.fn(),
  publishMenu: vi.fn(),
  listMenusContainingProduct: vi.fn(),
  listBranchOverrides: vi.fn(),
  clearBranchOverride: vi.fn(),
  setBranchOverride: vi.fn(),
  bulkAvailability: vi.fn(),
  publishCheck: vi.fn(),
  listModifierGroups: vi.fn(),
  createProduct: vi.fn(),
  updateProduct: vi.fn(),
  getProductDetail: vi.fn(),
  createModifierGroupStore: vi.fn(),
  setProductModifierGroups: vi.fn(),
  addItem: vi.fn(),
  activateProduct: vi.fn(),
  deactivateProduct: vi.fn(),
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
      updateItem: state.updateItem,
      publishMenu: state.publishMenu,
      listMenusContainingProduct: state.listMenusContainingProduct,
      listBranchOverrides: state.listBranchOverrides,
      clearBranchOverride: state.clearBranchOverride,
      setBranchOverride: state.setBranchOverride,
      bulkAvailability: state.bulkAvailability,
      publishCheck: state.publishCheck,
      listModifierGroups: state.listModifierGroups,
      createProduct: state.createProduct,
      updateProduct: state.updateProduct,
      getProductDetail: state.getProductDetail,
      createModifierGroupStore: state.createModifierGroupStore,
      setProductModifierGroups: state.setProductModifierGroups,
      addItem: state.addItem,
      activateProduct: state.activateProduct,
      deactivateProduct: state.deactivateProduct,
    },
  };
});
vi.mock("./PlanMenuNote", () => ({
  PlanMenuNote: () => null,
  DealsPlanNote: () => null,
  useMenuPlanBlocked: () => false,
  useDealsNotEntitled: () => false,
}));
vi.mock("@/lib/auth/useSession", () => ({
  usePermissions: () => ({
    can: () => true,
    canTenant: () => true,
    canInBranch: () => true,
    canAny: () => true,
    canAll: () => true,
    isLoading: false,
  }),
}));
vi.mock("@/features/store-admin/api", () => ({
  storeApi: {
    listBranchSummaries: vi.fn(async () => [
      { id: "b1", name: "Main branch" },
      { id: "b2", name: "Second branch" },
    ]),
    getStore: vi.fn(async () => ({ slug: "test-shop" })),
  },
}));
vi.mock("@/features/media/ImageUpload", () => ({
  ImageUpload: () => null,
}));

const menu = (isPublished: boolean, hasUnpublishedChanges = false) => ({
  id: "m1",
  name: "Menu",
  displayOrder: 0,
  isDefault: true,
  status: 0,
  isPublished,
  publishedVersion: isPublished ? 1 : 0,
  hasUnpublishedChanges,
  concurrencyStamp: "stamp",
});
const detail = (isPublished: boolean, hasUnpublishedChanges = false) => ({
  menu: menu(isPublished, hasUnpublishedChanges),
  sections: [{ id: "s1", menuId: "m1", name: "Burgers", displayOrder: 0, isActive: true }],
  branchIds: [] as string[],
  items: [
    {
      id: "i1",
      menuId: "m1",
      sectionId: "s1",
      productId: "p1",
      productName: "Burger",
      productIsActive: true,
      displayOrder: 0,
      price: 450,
      resolvedPrice: 450,
      displayPrice: 450,
      hasVariants: false,
      variantFromPrice: null,
      currency: "PKR",
      isAvailable: true,
      dineIn: true,
      takeaway: true,
      whatsAppOrdering: true,
      delivery: true,
      concurrencyStamp: "s1",
    },
  ],
});

/** Sticky save bar (2026-12-30): choose For later (save only), then
 *  Save & new — blank next food in the same group, success note kept. */
function saveLaterAndNew() {
  fireEvent.click(screen.getByRole("radio", { name: /For later/ }));
  fireEvent.click(screen.getByRole("button", { name: "Save & new" }));
}
function saveLaterAndClose() {
  fireEvent.click(screen.getByRole("radio", { name: /For later/ }));
  fireEvent.click(screen.getByRole("button", { name: "Save & close" }));
}

function renderPage(ui: React.ReactNode, entry = "/app/menu/builder") {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[entry]}>
        <Routes>
          <Route path="/app/menu/builder" element={ui} />
          <Route path="/app/menu/products/new" element={<ProductEditorPage />} />
          <Route path="/app/menu/products/:id" element={<ProductEditorPage />} />
          <Route path="*" element={ui} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  state.listAllProducts.mockResolvedValue([]);
  state.updateItem.mockResolvedValue({});
  state.publishMenu.mockResolvedValue({ ...menu(true), warnings: [] });
  state.clearBranchOverride.mockResolvedValue({});
  state.setBranchOverride.mockResolvedValue({});
  state.bulkAvailability.mockResolvedValue({ changed: 2 });
  state.listModifierGroups.mockResolvedValue([]);
  state.activateProduct.mockResolvedValue({});
  state.deactivateProduct.mockResolvedValue({});
  state.publishCheck.mockResolvedValue({
    problems: [],
    warnings: [],
    sectionCount: 1,
    itemCount: 1,
    dealCount: 0,
    hasUnpublishedChanges: true,
    isPublished: true,
  });
});

describe("publishBarState (contract truth)", () => {
  it("live and clean shows no bar; draft and stale-live do", () => {
    expect(publishBarState({ isPublished: true, hasUnpublishedChanges: false }).show).toBe(false);
    expect(publishBarState({ isPublished: false, hasUnpublishedChanges: false }).show).toBe(true);
    const stale = publishBarState({ isPublished: true, hasUnpublishedChanges: true });
    expect(stale.show).toBe(true);
    expect(stale.actionLabel).toBe("Put changes live");
    expect(publishBarState({ isPublished: false, hasUnpublishedChanges: true }, 3).headline).toBe(
      "3 changes not live yet",
    );
    expect(publishBarState(null).show).toBe(false);
    expect(publishBarState({ isPublished: false, hasUnpublishedChanges: false }, 0, true).show).toBe(false);
  });
});

describe("sold-out switch + publish bar", () => {
  it("draft: switch saves sold-out, does not publish, bar counts the change", async () => {
    state.listAllMenus.mockResolvedValue([menu(false)]);
    state.getDefaultMenu.mockResolvedValue(menu(false));
    state.getMenu.mockResolvedValue(detail(false));
    renderPage(<MenuBuilderPage />);
    const toggle = await screen.findByRole("switch", { name: /Burger: available/ });
    expect(toggle).toHaveAttribute("aria-checked", "true");
    expect(screen.getByText("Available")).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Put your menu live" })).toBeInTheDocument();
    fireEvent.click(toggle);
    await waitFor(() =>
      expect(state.updateItem).toHaveBeenCalledWith(
        "m1",
        "i1",
        expect.objectContaining({ isAvailable: false }),
      ),
    );
    expect(state.publishMenu).not.toHaveBeenCalled();
    expect(await screen.findByText("1 change not live yet")).toBeInTheDocument();
  });

  it("live and clean: no publish bar", async () => {
    state.listAllMenus.mockResolvedValue([menu(true)]);
    state.getDefaultMenu.mockResolvedValue(menu(true));
    state.getMenu.mockResolvedValue(detail(true));
    renderPage(<MenuBuilderPage />);
    await screen.findByRole("switch", { name: /Burger: available/ });
    expect(screen.queryByRole("group", { name: "Put your menu live" })).not.toBeInTheDocument();
  });

  it("live with unpublished changes: bar publishes explicitly", async () => {
    state.listAllMenus.mockResolvedValue([menu(true, true)]);
    state.getDefaultMenu.mockResolvedValue(menu(true, true));
    state.getMenu.mockResolvedValue(detail(true, true));
    renderPage(<MenuBuilderPage />);
    const bar = await screen.findByRole("group", { name: "Put your menu live" });
    expect(bar).toHaveTextContent("Changes not live yet");
    fireEvent.click(screen.getByRole("button", { name: "Put changes live" }));
    // Check first, then confirm in the dialog.
    expect(await screen.findByText(/No problems found/)).toBeInTheDocument();
    expect(state.publishCheck).toHaveBeenCalledWith("m1");
    // The page header carries its own "Put live now" behind the modal;
    // confirm inside the publish-check dialog.
    const dialog = screen.getByRole("dialog", { name: "Put this menu live?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Put live now" }));
    await waitFor(() => expect(state.publishMenu).toHaveBeenCalledWith("m1", "stamp"));
  });

  it("publish dialog shows change-summary, draft age and bounded total (D5d)", async () => {
    state.listAllMenus.mockResolvedValue([menu(true, true)]);
    state.getDefaultMenu.mockResolvedValue(menu(true, true));
    state.getMenu.mockResolvedValue(detail(true, true));
    state.publishCheck.mockResolvedValue({
      problems: [],
      warnings: [],
      sectionCount: 1,
      itemCount: 2,
      dealCount: 0,
      hasUnpublishedChanges: true,
      isPublished: true,
      changes: [
        { kind: "Added", name: "Chicken Karahi", sectionName: "Mains", newPrice: 1450, currency: "PKR" },
        { kind: "Changed", name: "Burger", oldPrice: 450, newPrice: 500, currency: "PKR" },
      ],
      totalChangeCount: 5,
      draftChangedAtUtc: new Date(Date.now() - 3 * 24 * 3600_000).toISOString(),
    });
    renderPage(<MenuBuilderPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Put changes live" }));
    const dialog = await screen.findByRole("dialog", { name: "Put this menu live?" });
    expect(await within(dialog).findByText(/5 changes will go live/)).toBeInTheDocument();
    expect(within(dialog).getByText(/New: Chicken Karahi in Mains/)).toBeInTheDocument();
    expect(within(dialog).getByText(/Changed: Burger/)).toBeInTheDocument();
    expect(within(dialog).getByText(/and 3 more changes/)).toBeInTheDocument();
    expect(within(dialog).getByText(/first changed 3 days ago/)).toBeInTheDocument();
  });

  it("category collapses and expands", async () => {
    state.listAllMenus.mockResolvedValue([menu(false)]);
    state.getDefaultMenu.mockResolvedValue(menu(false));
    state.getMenu.mockResolvedValue(detail(false));
    renderPage(<MenuBuilderPage />);
    await screen.findByRole("switch", { name: /Burger: available/ });
    fireEvent.click(screen.getByRole("button", { name: "Hide foods in Burgers" }));
    expect(screen.queryByRole("switch", { name: /Burger: available/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Show foods in Burgers" }));
    expect(await screen.findByRole("switch", { name: /Burger: available/ })).toBeInTheDocument();
  });
});

describe("where it's sold: branch differences home", () => {
  it("branch difference is edited here; size/choice branch prices link to Prices", async () => {
    state.listMenusContainingProduct.mockResolvedValue([menu(true)]);
    state.getMenu.mockResolvedValue(detail(true));
    state.listBranchOverrides.mockResolvedValue([
      { id: "o1", menuItemId: "i1", branchId: "b2", price: 500, isAvailable: true, concurrencyStamp: "ostamp" },
    ]);
    renderPage(
      <WhereSold productId="p1" productName="Burger" currency="PKR" canManage onChanged={vi.fn(async () => undefined)} />,
    );
    const home = await screen.findByRole("link", { name: "Prices" });
    expect(home.getAttribute("href")).toContain("q=Burger");
    // Clearing the branch price here removes the difference.
    fireEvent.change(screen.getByLabelText(/Different price at Second branch/), { target: { value: "" } });
    fireEvent.click(screen.getAllByRole("button", { name: "Save branch price" })[1]!);
    await waitFor(() =>
      expect(state.clearBranchOverride).toHaveBeenCalledWith("m1", "i1", "b2", "ostamp"),
    );
  });
});

describe("one price + branch prices home (Phase 4 D5a)", () => {
  it("branch price edits here, size/choice prices link to Prices; different menu price can be cleared", async () => {
    state.listMenusContainingProduct.mockResolvedValue([menu(true)]);
    state.getMenu.mockResolvedValue(detail(true)); // item price 450 on this menu
    state.listBranchOverrides.mockResolvedValue([
      { id: "o1", menuItemId: "i1", branchId: "b2", price: 500, isAvailable: true, concurrencyStamp: "ostamp" },
    ]);
    const onChanged = vi.fn(async () => undefined);
    const { container } = renderPage(
      <WhereSold productId="p1" productName="Burger" currency="PKR" foodPrice={400} canManage onChanged={onChanged} />,
    );
    expect(await screen.findByText("Sold here / different price at a branch")).toBeInTheDocument();
    expect(screen.getByText(/1 branch different/)).toBeInTheDocument();
    const home = screen.getByRole("link", { name: "Prices" });
    expect(home.getAttribute("href")).toContain("/app/menu/branch-prices?menuId=m1");
    expect(home.getAttribute("href")).toContain("q=Burger");
    expect(screen.getByLabelText(/Different price at Second branch/)).toHaveValue("500");
    // Plain warning + one-price button for the old different menu price.
    expect(screen.getByText(/This menu had a different price/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Use one price everywhere" }));
    await waitFor(() =>
      expect(state.updateItem).toHaveBeenCalledWith(
        "m1",
        "i1",
        expect.objectContaining({ price: null }),
      ),
    );
    expect(container.textContent).not.toMatch(/usual price|shared price/i);
  });
});

describe("where it's sold: honest states and guards (review cycle 1)", () => {
  it("does not claim not-on-any-menu while menu details are loading or failed", async () => {
    state.listMenusContainingProduct.mockResolvedValue([menu(true)]);
    state.getMenu.mockRejectedValue(new Error("down"));
    state.listBranchOverrides.mockResolvedValue([]);
    renderPage(
      <WhereSold productId="p1" productName="Burger" currency="PKR" canManage onChanged={vi.fn(async () => undefined)} />,
    );
    expect(await screen.findByText(/could not be loaded, so it is not shown as missing/)).toBeInTheDocument();
    expect(screen.queryByText(/not on any menu yet/)).not.toBeInTheDocument();
  });

  it("sized food branch prices are changed in Prices, not edited here", async () => {
    state.listMenusContainingProduct.mockResolvedValue([menu(true)]);
    const d = detail(true);
    d.branchIds = ["b1", "b2"];
    state.getMenu.mockResolvedValue(d);
    state.listBranchOverrides.mockResolvedValue([
      { id: "o1", menuItemId: "i1", branchId: "b2", price: 500, isAvailable: true, concurrencyStamp: "ostamp" },
    ]);
    renderPage(
      <WhereSold productId="p1" productName="Burger" currency="PKR" hasSizes canManage onChanged={vi.fn(async () => undefined)} />,
    );
    expect((await screen.findAllByRole("link", { name: "Prices" })).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/each size has its own branch price/).length).toBeGreaterThan(0);
    expect(screen.queryByLabelText(/Different price at/)).not.toBeInTheDocument();
  });

  it("sold-out food still links to Prices with the different count", async () => {
    state.listMenusContainingProduct.mockResolvedValue([menu(true)]);
    const d = detail(true);
    d.items[0]!.isAvailable = false;
    state.getMenu.mockResolvedValue(d);
    state.listBranchOverrides.mockResolvedValue([
      { id: "o1", menuItemId: "i1", branchId: "b2", price: 500, isAvailable: true, concurrencyStamp: "ostamp" },
    ]);
    renderPage(
      <WhereSold productId="p1" productName="Burger" currency="PKR" canManage onChanged={vi.fn(async () => undefined)} />,
    );
    expect(await screen.findByText(/1 branch different/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Prices" })).toBeInTheDocument();
  });
});

describe("publish bar session count + scroll padding (review cycle 1)", () => {
  it("container has bottom padding while the bar is up so last rows clear it", async () => {
    state.listAllMenus.mockResolvedValue([menu(false)]);
    state.getDefaultMenu.mockResolvedValue(menu(false));
    state.getMenu.mockResolvedValue(detail(false));
    const { container } = renderPage(<MenuBuilderPage />);
    await screen.findByRole("group", { name: "Put your menu live" });
    expect(container.firstElementChild?.className).toContain("pb-52");
  });

  it("session count resets when switching menus", async () => {
    const m2 = { ...menu(false), id: "m2", name: "Second menu", isDefault: false };
    state.listAllMenus.mockResolvedValue([menu(false), m2]);
    state.getDefaultMenu.mockResolvedValue(menu(false));
    state.getMenu.mockImplementation(async (id: string) =>
      id === "m2" ? { ...detail(false), menu: m2 } : detail(false),
    );
    renderPage(<MenuBuilderPage />);
    fireEvent.click(await screen.findByRole("switch", { name: /Burger: available/ }));
    expect(await screen.findByText("1 change not live yet")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Which menu are you changing?"), { target: { value: "m2" } });
    await waitFor(() =>
      expect(screen.queryByText("1 change not live yet")).not.toBeInTheDocument(),
    );
  });

  it("bulk edit counts the affected foods, not 1", async () => {
    const d = detail(false);
    d.items = [
      d.items[0]!,
      { ...d.items[0]!, id: "i2", productId: "p2", productName: "Fries" },
    ];
    state.listAllMenus.mockResolvedValue([menu(false)]);
    state.getDefaultMenu.mockResolvedValue(menu(false));
    state.getMenu.mockResolvedValue(d);
    renderPage(<MenuBuilderPage />);
    await screen.findByRole("switch", { name: /Burger: available/ });
    fireEvent.click(screen.getByText("Change many foods at once"));
    fireEvent.click(await screen.findByLabelText("Tick Burger for changing many at once"));
    fireEvent.click(screen.getByLabelText("Tick Fries for changing many at once"));
    fireEvent.click(screen.getByRole("button", { name: "Mark sold out on this menu" }));
    expect(await screen.findByText("2 changes not live yet")).toBeInTheDocument();
  });
});

describe("exact compact header (owner 2026-12-31)", () => {
  it("Your menu + Live chip, branch dropdown under title, Add food primary with Add group in logical order, no Add existing food, no verbose stack", async () => {
    state.listAllMenus.mockResolvedValue([menu(true)]);
    state.getDefaultMenu.mockResolvedValue(menu(true));
    state.getMenu.mockResolvedValue(detail(true));
    state.listAllProducts.mockResolvedValue([
      { id: "p1", name: "Burger", basePrice: 450, currency: "PKR", isActive: true, isDeal: false },
    ]);
    renderPage(<MenuBuilderPage />);
    await screen.findByRole("switch", { name: /Burger: available/ });
    expect(screen.getByRole("heading", { level: 1, name: "Your menu" })).toBeInTheDocument();
    expect(screen.getByText("Live")).toBeInTheDocument();
    expect(screen.queryByText(/branch prices can differ/)).toBeNull();
    expect(screen.queryByText("Live for customers.")).toBeNull();
    expect(screen.queryByText(/Already added a food/)).toBeNull();
    for (const name of ["Add food", "Add deal", "Add group", "Take offline"]) {
      const b = screen.getByRole("button", { name });
      expect(b.className).toContain("min-h-touch");
    }
    expect(screen.queryByRole("button", { name: "Add existing food" })).toBeNull();
    // Menu + Branch dropdowns ALWAYS (owner 2027-01-01), left
    // under the title: menu picker present even with one menu.
    const branchPick = screen.getByLabelText("Which branch is this menu for?");
    expect(branchPick).toBeInTheDocument();
    fireEvent.click(branchPick);
    expect(screen.getByRole("option", { name: /All branches/ })).toBeInTheDocument();
    fireEvent.keyDown(screen.getByLabelText(/Search Which branch/), { key: "Escape" });
    const menuPick = screen.getByLabelText("Which menu are you changing?") as HTMLSelectElement;
    expect(menuPick.value).toBe("m1");
    expect(
      screen.getByRole("heading", { level: 1, name: "Your menu" }).compareDocumentPosition(branchPick) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    // Logical tool order: Add group, then Add food with it, then deal.
    const groupBtn = screen.getByRole("button", { name: "Add group" });
    const foodBtn = screen.getByRole("button", { name: "Add food" });
    const dealBtn = screen.getByRole("button", { name: "Add deal" });
    expect(groupBtn.compareDocumentPosition(foodBtn) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(foodBtn.compareDocumentPosition(dealBtn) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // One primary only: Add food filled, tools quiet ghost.
    expect(screen.getByRole("button", { name: "Add food" }).className).toContain("bg-brand");
    expect(screen.getByRole("button", { name: "Add group" }).className).not.toContain("bg-brand ");
    // Group header actions are compact too (Add / Rename / Hide / arrows).
    const rename = screen.getByRole("button", { name: "Rename group Burgers" });
    expect(rename.className).toContain("min-h-touch");
    const edit = screen.getByRole("button", { name: /Edit/ });
    expect(edit.className).toContain("min-h-touch");
  });

  it("1 menu / 1 branch: both dropdowns show the one real name, no All branches fake choice", async () => {
    const { storeApi } = await import("@/features/store-admin/api");
    vi.mocked(storeApi.listBranchSummaries).mockResolvedValueOnce([
      { id: "b1", name: "Main branch" },
    ] as never);
    state.listAllMenus.mockResolvedValue([menu(true)]);
    state.getDefaultMenu.mockResolvedValue(menu(true));
    state.getMenu.mockResolvedValue(detail(true));
    renderPage(<MenuBuilderPage />);
    await screen.findByRole("switch", { name: /Burger: available/ });
    expect(screen.getByLabelText("Which menu are you changing?")).toBeInTheDocument();
    const branchPick2 = screen.getByLabelText("Which branch is this menu for?");
    fireEvent.click(branchPick2);
    expect(screen.getByRole("option", { name: /Main branch/ })).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: /All branches/ })).toBeNull();
    expect(screen.queryByRole("option", { name: /Main branch only/ })).toBeNull();
  });

  it("?addGroup=1 deep link opens the Add group panel in shared view", async () => {
    state.listAllMenus.mockResolvedValue([menu(true)]);
    state.getDefaultMenu.mockResolvedValue(menu(true));
    state.getMenu.mockResolvedValue(detail(true));
    renderPage(<MenuBuilderPage />, "/app/menu/builder?addGroup=1&menuId=m1");
    expect(await screen.findByRole("heading", { name: "Add a group" })).toBeInTheDocument();
    expect(screen.getByLabelText("Group name")).toBeInTheDocument();
  });
});

describe("publish check dialog (2026-12-16)", () => {
  it("problems are listed with a link to fix the food, and Put live is blocked", async () => {
    state.listAllMenus.mockResolvedValue([menu(false)]);
    state.getDefaultMenu.mockResolvedValue(menu(false));
    state.getMenu.mockResolvedValue(detail(false));
    state.publishCheck.mockResolvedValue({
      problems: [
        { code: "catalog.publish_validation", message: "has no price", productName: "Burger", productId: "p1", menuItemId: "i1" },
      ],
      warnings: ["Chips is priced at 0"],
      sectionCount: 1,
      itemCount: 1,
      dealCount: 0,
      hasUnpublishedChanges: true,
      isPublished: false,
    });
    renderPage(<MenuBuilderPage />);
    await screen.findByRole("switch", { name: /Burger: available/ });
    fireEvent.click(screen.getAllByRole("button", { name: "Put live now" })[0] as HTMLElement);
    expect(await screen.findByText(/Burger: has no price/)).toBeInTheDocument();
    expect(screen.getByText(/Please check — this does not stop the menu going live/)).toBeInTheDocument();
    expect(screen.getByText("Optional")).toBeInTheDocument();
    expect(screen.getByText(/Chips is priced at 0/)).toBeInTheDocument();
    const fix = screen.getByRole("link", { name: "Fix this food" });
    expect(fix).toHaveAttribute("href", "/app/menu/products/p1");
    const putLive = screen.getAllByRole("button", { name: "Put live now" }).at(-1) as HTMLElement;
    expect(putLive).toBeDisabled();
    expect(state.publishMenu).not.toHaveBeenCalled();
  });

  it("group copy/delete reachable; no duplicate menu-screen links in the builder (P1 tabs/actions own them)", async () => {
    state.listAllMenus.mockResolvedValue([menu(true)]);
    state.getDefaultMenu.mockResolvedValue(menu(true));
    state.getMenu.mockResolvedValue(detail(true));
    renderPage(<MenuBuilderPage />);
    await screen.findByRole("switch", { name: /Burger: available/ });
    expect(screen.getByRole("button", { name: "Copy group Burgers" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Delete group Burgers" })).toBeInTheDocument();
    for (const label of ["Preview", "Extra choices", "Deals", "Prices", "Import & export"]) {
      expect(screen.queryByRole("link", { name: label })).toBeNull();
    }
    expect(screen.queryByRole("navigation", { name: /Other menu screens/ })).toBeNull();
    expect(screen.getByRole("button", { name: "Sold out" })).toBeInTheDocument();
    expect(screen.getByLabelText("Sort foods")).toBeInTheDocument();
  });
});

describe("add-food panel extra choices (P1 attach retry / typed extras)", () => {
  const drinkGroup = {
    id: "g1", productId: null, name: "Drink choice", isRequired: true,
    minSelections: 1, maxSelections: 1, displayOrder: 0, isActive: true,
    concurrencyStamp: "stamp",
    modifiers: [{ id: "m1", groupId: "g1", name: "Coke", priceDelta: 100, displayOrder: 0, isActive: true }],
    assignedProducts: [],
  };

  async function openPanelWithExtras() {
    state.listAllMenus.mockResolvedValue([menu(false)]);
    state.getDefaultMenu.mockResolvedValue(menu(false));
    state.getMenu.mockResolvedValue(detail(false));
    state.createProduct.mockResolvedValue({ id: "p9", name: "Karahi" });
    state.updateProduct.mockResolvedValue({ id: "p9", name: "Chicken Karahi" });
    state.getProductDetail.mockResolvedValue({
      product: { id: "p9", name: "Karahi", basePrice: 1650, isActive: true, isDeal: false },
      variants: [], modifierGroups: [],
    });
    state.createModifierGroupStore.mockResolvedValue(drinkGroup);
    state.addItem.mockResolvedValue({ id: "i9" });
    renderPage(<MenuBuilderPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Add food" }));
    fireEvent.change(await screen.findByLabelText(/Food name/), { target: { value: "Karahi" } });
    fireEvent.change(document.getElementById("pprice")!, { target: { value: "1650" } });
    fireEvent.click(
      [...document.querySelectorAll("summary")].find((el) =>
        el.textContent?.includes("Extra choices"),
      )!,
    );
    fireEvent.change(screen.getByLabelText(/Extra choices name/), { target: { value: "Drink choice" } });
    fireEvent.change(screen.getByLabelText("Choice 1 name"), { target: { value: "Coke" } });
    fireEvent.change(screen.getByLabelText(/Extra price for choice 1/), { target: { value: "100" } });
    fireEvent.click(screen.getByRole("button", { name: "Save these extra choices" }));
    expect(await screen.findByText("Will go on this food")).toBeInTheDocument();
  }

  it("attach failure: edits typed since are pushed before the attach retry", async () => {
    state.setProductModifierGroups
      .mockRejectedValueOnce(new Error("network down"))
      .mockResolvedValue({});
    await openPanelWithExtras();
    saveLaterAndNew();
    expect(
      await screen.findByText(/extra choices are not on it yet/),
    ).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/Food name/), { target: { value: "Chicken Karahi" } });
    fireEvent.change(document.getElementById("pprice")!, { target: { value: "1750" } });
    saveLaterAndNew();
    await waitFor(() => expect(state.setProductModifierGroups).toHaveBeenCalledTimes(2));
    expect(state.createProduct).toHaveBeenCalledTimes(1);
    expect(state.updateProduct).toHaveBeenCalledWith(
      "p9",
      expect.objectContaining({ name: "Chicken Karahi", basePrice: 1750 }),
    );
    expect(state.updateProduct.mock.invocationCallOrder[0]).toBeLessThan(
      state.setProductModifierGroups.mock.invocationCallOrder[1]!,
    );
  });

  it("typed-but-unsaved extra choices block saving", async () => {
    state.setProductModifierGroups.mockResolvedValue({});
    state.listAllMenus.mockResolvedValue([menu(false)]);
    state.getDefaultMenu.mockResolvedValue(menu(false));
    state.getMenu.mockResolvedValue(detail(false));
    state.createProduct.mockResolvedValue({ id: "p9", name: "Karahi" });
    renderPage(<MenuBuilderPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Add food" }));
    fireEvent.change(await screen.findByLabelText(/Food name/), { target: { value: "Karahi" } });
    fireEvent.change(document.getElementById("pprice")!, { target: { value: "1650" } });
    fireEvent.click(
      [...document.querySelectorAll("summary")].find((el) =>
        el.textContent?.includes("Extra choices"),
      )!,
    );
    fireEvent.change(screen.getByLabelText(/Extra choices name/), { target: { value: "Sauce" } });
    saveLaterAndNew();
    expect(
      (await screen.findAllByText(/typed extra choices below that are not saved yet/)).length,
    ).toBeGreaterThan(0);
    expect(state.createProduct).not.toHaveBeenCalled();
  });
});

describe("selling toggle partial-save retry (P1 review)", () => {
  const drinkGroup2 = {
    id: "g1", productId: null, name: "Drink choice", isRequired: true,
    minSelections: 1, maxSelections: 1, displayOrder: 0, isActive: true,
    concurrencyStamp: "stamp",
    modifiers: [{ id: "m1", groupId: "g1", name: "Coke", priceDelta: 100, displayOrder: 0, isActive: true }],
    assignedProducts: [],
  };
  async function openAddWithExtras() {
    state.listAllMenus.mockResolvedValue([menu(false)]);
    state.getDefaultMenu.mockResolvedValue(menu(false));
    state.getMenu.mockResolvedValue(detail(false));
    state.createProduct.mockResolvedValue({ id: "p9", name: "Karahi", isActive: true });
    state.updateProduct.mockResolvedValue({ id: "p9", name: "Karahi", isActive: true });
    state.getProductDetail.mockResolvedValue({
      product: { id: "p9", name: "Karahi", basePrice: 1650, isActive: true, isDeal: false },
      variants: [], modifierGroups: [],
    });
    state.createModifierGroupStore.mockResolvedValue(drinkGroup2);
    state.addItem.mockResolvedValue({ id: "i9" });
    renderPage(<MenuBuilderPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Add food" }));
    fireEvent.change(await screen.findByLabelText(/Food name/), { target: { value: "Karahi" } });
    fireEvent.change(document.getElementById("pprice")!, { target: { value: "1650" } });
    fireEvent.click(
      [...document.querySelectorAll("summary")].find((el) =>
        el.textContent?.includes("Extra choices"),
      )!,
    );
    fireEvent.change(screen.getByLabelText(/Extra choices name/), { target: { value: "Drink choice" } });
    fireEvent.change(screen.getByLabelText("Choice 1 name"), { target: { value: "Coke" } });
    fireEvent.change(screen.getByLabelText(/Extra price for choice 1/), { target: { value: "100" } });
    fireEvent.click(screen.getByRole("button", { name: "Save these extra choices" }));
    expect(await screen.findByText("Will go on this food")).toBeInTheDocument();
  }

  it("off then attach fails, flipped back on: retry reactivates", async () => {
    state.setProductModifierGroups
      .mockRejectedValueOnce(new Error("network down"))
      .mockResolvedValue({});
    await openAddWithExtras();
    fireEvent.click(screen.getByRole("radio", { name: /Not selling/ }));
    saveLaterAndNew();
    expect(await screen.findByText(/extra choices are not on it yet/)).toBeInTheDocument();
    expect(state.deactivateProduct).toHaveBeenCalledWith("p9");
    expect(state.activateProduct).not.toHaveBeenCalled();
    // Flip back on and retry: the choice must not be lost.
    fireEvent.click(screen.getByRole("radio", { name: /Available/ }));
    saveLaterAndNew();
    await waitFor(() => expect(state.activateProduct).toHaveBeenCalledWith("p9"));
    await waitFor(() => expect(state.setProductModifierGroups).toHaveBeenCalledTimes(2));
  });

  it("on then attach fails, flipped off: retry deactivates", async () => {
    state.setProductModifierGroups
      .mockRejectedValueOnce(new Error("network down"))
      .mockResolvedValue({});
    await openAddWithExtras();
    saveLaterAndNew();
    expect(await screen.findByText(/extra choices are not on it yet/)).toBeInTheDocument();
    expect(state.deactivateProduct).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("radio", { name: /Not selling/ }));
    saveLaterAndNew();
    await waitFor(() => expect(state.deactivateProduct).toHaveBeenCalledWith("p9"));
    expect(state.activateProduct).not.toHaveBeenCalled();
  });

  it("builder Edit opens the one editor; availability radio saves both ways", async () => {
    state.listAllMenus.mockResolvedValue([menu(false)]);
    state.getDefaultMenu.mockResolvedValue(menu(false));
    state.getMenu.mockResolvedValue(detail(false));
    state.listAllProducts.mockResolvedValue([
      { id: "p1", name: "Burger", basePrice: 450, isActive: true, currency: "PKR", isDeal: false },
    ]);
    let active = true;
    state.getProductDetail.mockImplementation(async () => ({
      product: {
        id: "p1", name: "Burger", description: null, imageUrl: null, basePrice: 450,
        currency: "PKR", isActive: active, isDeal: false, dealComponents: [], prepNotes: null,
        concurrencyStamp: "x",
      },
      variants: [], modifierGroups: [],
    }));
    state.deactivateProduct.mockImplementation(async () => { active = false; });
    state.activateProduct.mockImplementation(async () => { active = true; });
    state.listMenusContainingProduct.mockResolvedValue([menu(false)]);
    state.updateProduct.mockResolvedValue({ id: "p1", name: "Burger", isActive: true });
    renderPage(<MenuBuilderPage />);
    fireEvent.click(await screen.findByRole("button", { name: /Edit/ }));
    const available = await screen.findByRole("radio", { name: /Available/ });
    expect(available).toBeChecked();
    fireEvent.click(screen.getByRole("radio", { name: /Not selling/ }));
    saveLaterAndClose();
    await waitFor(() => expect(state.deactivateProduct).toHaveBeenCalledWith("p1"));
    // Save & close returned to the builder with the success note.
    expect(await screen.findByText(/Food saved/)).toBeInTheDocument();
    fireEvent.click(await screen.findByRole("button", { name: /Edit/ }));
    expect(await screen.findByRole("radio", { name: /Not selling/ })).toBeChecked();
    fireEvent.click(screen.getByRole("radio", { name: /Available/ }));
    saveLaterAndClose();
    await waitFor(() => expect(state.activateProduct).toHaveBeenCalledWith("p1"));
  });
});
