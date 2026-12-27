import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import MenuBuilderPage from "./MenuBuilderPage";
import { WhereSold } from "./ProductEditorPage";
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

function renderPage(ui: React.ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>{ui}</MemoryRouter>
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

describe("where it's sold: branch override removal", () => {
  it("removing a branch difference calls the DELETE override endpoint with its stamp", async () => {
    state.listMenusContainingProduct.mockResolvedValue([menu(true)]);
    state.getMenu.mockResolvedValue(detail(true));
    state.listBranchOverrides.mockResolvedValue([
      { id: "o1", menuItemId: "i1", branchId: "b2", price: 500, isAvailable: true, concurrencyStamp: "ostamp" },
    ]);
    const onChanged = vi.fn(async () => undefined);
    renderPage(
      <WhereSold productId="p1" productName="Burger" currency="PKR" canManage onChanged={onChanged} />,
    );
    const remove = await screen.findByRole("button", {
      name: "Use the one price for Burger at Second branch",
    });
    fireEvent.click(remove);
    await waitFor(() =>
      expect(state.clearBranchOverride).toHaveBeenCalledWith("m1", "i1", "b2", "ostamp"),
    );
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
  });
});

describe("one price + branch expander (owner directive)", () => {
  it("branch prices sit behind a collapsed expander; different menu price can be cleared to one price", async () => {
    state.listMenusContainingProduct.mockResolvedValue([menu(true)]);
    state.getMenu.mockResolvedValue(detail(true)); // item price 450 on this menu
    state.listBranchOverrides.mockResolvedValue([
      { id: "o1", menuItemId: "i1", branchId: "b2", price: 500, isAvailable: true, concurrencyStamp: "ostamp" },
    ]);
    const onChanged = vi.fn(async () => undefined);
    const { container } = renderPage(
      <WhereSold productId="p1" productName="Burger" currency="PKR" foodPrice={400} canManage onChanged={onChanged} />,
    );
    const summary = await screen.findByText("Different price at a branch");
    const details = summary.closest("details");
    expect(details).toBeTruthy();
    expect(details?.open).toBe(false);
    expect(screen.getByText(/1 branch different/)).toBeInTheDocument();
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

  it("lists only branches the menu serves and disables branch price for sized foods", async () => {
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
    const price = await screen.findByLabelText("Price for Burger at Second branch");
    expect(price).toBeDisabled();
    expect(screen.getByText(/customer pays the size price/)).toBeInTheDocument();
    expect(screen.getByText(/Branches this menu does not show at are not listed/)).toBeInTheDocument();
  });

  it("removal copy does not claim selling when the shared item is sold out", async () => {
    state.listMenusContainingProduct.mockResolvedValue([menu(true)]);
    const d = detail(true);
    d.items[0]!.isAvailable = false;
    state.getMenu.mockResolvedValue(d);
    state.listBranchOverrides.mockResolvedValue([
      { id: "o1", menuItemId: "i1", branchId: "b2", price: 500, isAvailable: true, concurrencyStamp: "ostamp" },
    ]);
    const onChanged = vi.fn(async (_msg: string) => undefined);
    renderPage(
      <WhereSold productId="p1" productName="Burger" currency="PKR" canManage onChanged={onChanged} />,
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Use the one price for Burger at Second branch" }),
    );
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(onChanged.mock.calls[0]?.[0]).toMatch(/sold out on the menu, so it is not sold at any branch/);
    expect(onChanged.mock.calls[0]?.[0]).not.toMatch(/sold like everywhere else/);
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
    fireEvent.click(screen.getByRole("button", { name: "Mark not selling" }));
    expect(await screen.findByText("2 changes not live yet")).toBeInTheDocument();
  });
});

describe("compact phone actions (owner 2026-12-15)", () => {
  it("Add food / Add deal / Add group: one nowrap row, compact 44px-phone buttons", async () => {
    state.listAllMenus.mockResolvedValue([menu(true)]);
    state.getDefaultMenu.mockResolvedValue(menu(true));
    state.getMenu.mockResolvedValue(detail(true));
    const { container } = renderPage(<MenuBuilderPage />);
    await screen.findByRole("switch", { name: /Burger: available/ });
    const row = container.querySelector("[data-menu-actions]") as HTMLElement;
    expect(row.className).toContain("flex-nowrap");
    const labels = [...row.querySelectorAll("button")].map((b) => b.textContent?.trim());
    expect(labels).toEqual(["Add food", "Add deal", "Add group"]);
    for (const b of row.querySelectorAll("button")) {
      // compact size: 44px touch target <=1023px, 34px at lg+ (UX-021), tight
      // padding/text; flex-1 min-w-0 = fits 360px.
      expect(b.className).toContain("min-h-touch");
      expect(b.className).toContain("lg:min-h-[34px]");
      expect(b.className).toContain("px-2.5");
      expect(b.className).toContain("text-[13px]");
      expect(b.className).toContain("lg:min-h-[34px]");
      expect(b.className).toContain("min-w-0");
      expect(b.className).toContain("whitespace-nowrap");
      expect(b.className).not.toContain("min-h-touchxl");
    }
    // Group header actions are compact too (Add / Rename / Hide / arrows).
    const rename = screen.getByRole("button", { name: "Rename group Burgers" });
    expect(rename.className).toContain("min-h-touch");
    const edit = screen.getByRole("button", { name: /Edit/ });
    expect(edit.className).toContain("min-h-touch");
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

  it("group copy/delete and menu-screen links are reachable in the builder", async () => {
    state.listAllMenus.mockResolvedValue([menu(true)]);
    state.getDefaultMenu.mockResolvedValue(menu(true));
    state.getMenu.mockResolvedValue(detail(true));
    renderPage(<MenuBuilderPage />);
    await screen.findByRole("switch", { name: /Burger: available/ });
    expect(screen.getByRole("button", { name: "Copy group Burgers" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Delete group Burgers" })).toBeInTheDocument();
    for (const label of ["Preview", "Extra choices", "Deals", "Branch prices", "Import / Export"]) {
      // Header links and the same links inside menu tools both render.
      expect(screen.getAllByRole("link", { name: label }).length).toBeGreaterThanOrEqual(1);
    }
    expect(screen.getByRole("navigation", { name: "Other menu screens" })).toBeInTheDocument();
    expect(
      screen.getByRole("navigation", { name: "Other menu screens (in menu tools)" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Sold out" })).toBeInTheDocument();
    expect(screen.getByLabelText("Sort foods")).toBeInTheDocument();
  });
});
