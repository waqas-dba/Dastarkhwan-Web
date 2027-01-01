import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import BranchPricingPage from "./BranchPricingPage";
import DealsPage from "./DealsPage";
import PreviewPage from "./PreviewPage";
import { ModifierGroupsEditor } from "./VariantsExtrasEditor";
import type { ModifierGroupDto } from "./api";
import { ApiProblem } from "@/lib/api/problem";

const state = vi.hoisted(() => ({
  listAllMenus: vi.fn(),
  getDefaultMenu: vi.fn(),
  getMenu: vi.fn(),
  listAllProducts: vi.fn(),
  listModifierGroups: vi.fn(),
  listMenuBranchOverrides: vi.fn(),
  listBranchModifierOverrides: vi.fn(),
  listBranchSummaries: vi.fn(),
  setBranchOverride: vi.fn(),
  clearBranchOverride: vi.fn(),
  listBranchVariantOverrides: vi.fn(),
  setBranchModifierPrice: vi.fn(),
  setProductModifierGroups: vi.fn(),
  getProductDetail: vi.fn(),
  copyProduct: vi.fn(),
  activateProduct: vi.fn(),
  publishAffectedMenus: vi.fn(),
  publishAffectedMenusForProducts: vi.fn(),
  publishAffectedMenusForProduct: vi.fn(),
  dealsNotEntitled: false,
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
      setBranchOverride: state.setBranchOverride,
      clearBranchOverride: state.clearBranchOverride,
      listBranchVariantOverrides: state.listBranchVariantOverrides,
      setBranchModifierPrice: state.setBranchModifierPrice,
      setProductModifierGroups: state.setProductModifierGroups,
      getProductDetail: state.getProductDetail,
      copyProduct: state.copyProduct,
      activateProduct: state.activateProduct,
    },
    publishAffectedMenus: state.publishAffectedMenus,
    publishAffectedMenusForProducts: state.publishAffectedMenusForProducts,
    publishAffectedMenusForProduct: state.publishAffectedMenusForProduct,
  };
});
vi.mock("./PlanMenuNote", () => ({
  PlanMenuNote: () => null,
  DealsPlanNote: () =>
    state.dealsNotEntitled ? <p>Your plan does not include deals.</p> : null,
  useMenuPlanBlocked: () => false,
  useDealsNotEntitled: () => state.dealsNotEntitled,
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
  storeApi: { listBranchSummaries: state.listBranchSummaries },
}));

const menu = {
  id: "menu1",
  name: "Main menu",
  displayOrder: 0,
  isDefault: true,
  status: 1,
  isPublished: true,
  publishedVersion: 1,
  hasUnpublishedChanges: false,
  concurrencyStamp: "stamp",
};
const burgerItem = {
  id: "i1",
  menuId: "menu1",
  sectionId: "s1",
  productId: "p1",
  productName: "Burger",
  productIsActive: true,
  displayOrder: 0,
  price: null,
  resolvedPrice: 450,
  displayPrice: 500,
  hasVariants: false,
  variantFromPrice: null,
  currency: "PKR",
  isAvailable: true,
  dineIn: true,
  takeaway: true,
  whatsAppOrdering: true,
  delivery: true,
  concurrencyStamp: "s1",
};
const burger = {
  id: "p1",
  name: "Burger",
  basePrice: 450,
  discountEnabled: true,
  discountType: "Percentage",
  discountValue: 10,
  currency: "PKR",
  isActive: true,
  concurrencyStamp: "x",
};
const outcome = { published: ["Main menu"], failed: [], notLive: [], warnings: [] };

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
  state.listAllMenus.mockResolvedValue([menu]);
  state.getDefaultMenu.mockResolvedValue(menu);
  state.getMenu.mockResolvedValue({
    menu,
    sections: [{ id: "s1", menuId: "menu1", name: "Burgers", displayOrder: 0, isActive: true }],
    branchIds: [],
    items: [burgerItem],
  });
  state.listAllProducts.mockResolvedValue([burger]);
  state.listModifierGroups.mockResolvedValue([]);
  state.listMenuBranchOverrides.mockResolvedValue([]);
  state.listBranchModifierOverrides.mockResolvedValue([]);
  state.listBranchSummaries.mockResolvedValue([
    { id: "b1", name: "Main", code: "main", isMain: true, status: "Active" },
    { id: "b2", name: "Second", code: "second", isMain: false, status: "Active" },
  ]);
  state.setBranchOverride.mockResolvedValue({});
  state.clearBranchOverride.mockResolvedValue({});
  state.listBranchVariantOverrides.mockResolvedValue([]);
  state.setBranchModifierPrice.mockResolvedValue({});
  state.setProductModifierGroups.mockResolvedValue({});
  state.copyProduct.mockResolvedValue({ product: { id: "d2" } });
  state.activateProduct.mockResolvedValue({});
  state.publishAffectedMenus.mockResolvedValue(outcome);
  state.publishAffectedMenusForProducts.mockResolvedValue(outcome);
  state.publishAffectedMenusForProduct.mockResolvedValue(outcome);
});

describe("Branch prices publish scope (F-3)", () => {
  it("a branch-food price republishes only the selected menu, never other menus", async () => {
    renderPage(<BranchPricingPage />);
    const setPrice = await screen.findByRole("button", {
      name: "Set a different price for Burger at Main",
    });
    // The price button stays disabled until the branch overrides have
    // loaded (editing earlier would seed from the wrong price).
    await waitFor(() => expect(setPrice).toBeEnabled());
    fireEvent.click(setPrice);
    fireEvent.change(screen.getByLabelText("Different price for Burger at Main (Rs)"), {
      target: { value: "500" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save price here" }));
    await waitFor(() =>
      expect(state.publishAffectedMenus).toHaveBeenCalledWith({ onlyMenuIds: ["menu1"] }),
    );
    expect(state.publishAffectedMenusForProducts).not.toHaveBeenCalled();
  });

  it("a branch choice price republishes the menus of foods using the group", async () => {
    state.listModifierGroups.mockResolvedValue([
      {
        id: "g1",
        productId: null,
        name: "Extras",
        isRequired: false,
        minSelections: 0,
        maxSelections: 2,
        displayOrder: 0,
        isActive: true,
        concurrencyStamp: "g",
        modifiers: [
          { id: "m1", groupId: "g1", name: "Cheese", priceDelta: 50, displayOrder: 0, isActive: true },
        ],
        assignedProducts: [{ productId: "p1", productName: "Burger" }],
      },
    ]);
    renderPage(<BranchPricingPage />);
    const setExtraPrice = await screen.findByRole("button", {
      name: "Set a different extra price for Cheese at Main",
    });
    // Disabled until the branch choice-price overrides load; clicking
    // earlier is a no-op and the price input never opens.
    await waitFor(() => expect(setExtraPrice).toBeEnabled());
    fireEvent.click(setExtraPrice);
    fireEvent.change(
      screen.getByLabelText("Different extra price for Cheese at Main (Rs)"),
      { target: { value: "80" } },
    );
    fireEvent.click(screen.getByRole("button", { name: "Save price here" }));
    // 80 vs the usual 50 is a large jump (>50%): plain confirm first.
    fireEvent.click(await screen.findByRole("button", { name: "Yes, use this price" }));
    await waitFor(() =>
      expect(state.publishAffectedMenusForProducts).toHaveBeenCalledWith(["p1"]),
    );
    expect(state.publishAffectedMenus).not.toHaveBeenCalled();
  });
});

const group = (patch: Partial<ModifierGroupDto>): ModifierGroupDto => ({
  id: "g1",
  productId: null,
  name: "Group",
  isRequired: false,
  minSelections: 0,
  maxSelections: 2,
  displayOrder: 0,
  isActive: true,
  concurrencyStamp: "g",
  modifiers: [],
  assignedProducts: [{ productId: "p1", productName: "Burger" }],
  ...patch,
});

describe("existing-group picker order (F-4)", () => {
  // Assignment order is Bravo then Alpha, while global displayOrder
  // would sort Alpha (0) before Bravo (5).
  const current = [
    group({ id: "gB", name: "Bravo group", displayOrder: 5 }),
    group({ id: "gA", name: "Alpha group", displayOrder: 0 }),
  ];

  it("shows groups in assignment order and picker-add preserves it", async () => {
    state.listModifierGroups.mockResolvedValue([
      ...current,
      group({ id: "gC", name: "Charlie group", displayOrder: 9, assignedProducts: [] }),
    ]);
    const { container } = renderPage(
      <ModifierGroupsEditor
        productId="p1"
        groups={current}
        currency="PKR"
        canManage
        onChanged={async () => undefined}
      />,
    );
    const text = container.textContent ?? "";
    expect(text.indexOf("Bravo group")).toBeLessThan(text.indexOf("Alpha group"));
    fireEvent.click(screen.getByRole("button", { name: "Pick choices" }));
    fireEvent.click(await screen.findByRole("checkbox", { name: /Charlie group/ }));
    fireEvent.click(screen.getByRole("button", { name: "Add ticked choices to this food" }));
    await waitFor(() =>
      expect(state.setProductModifierGroups).toHaveBeenCalledWith("p1", ["gB", "gA", "gC"]),
    );
    // Per-food-only change: no other food's menus republish.
    expect(state.publishAffectedMenusForProducts).not.toHaveBeenCalled();
  });

  it("moving a group sends the assignment order, not the global order", async () => {
    renderPage(
      <ModifierGroupsEditor
        productId="p1"
        groups={current}
        currency="PKR"
        canManage
        onChanged={async () => undefined}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Move Bravo group down" }));
    await waitFor(() =>
      expect(state.setProductModifierGroups).toHaveBeenCalledWith("p1", ["gA", "gB"]),
    );
    expect(state.publishAffectedMenusForProducts).not.toHaveBeenCalled();
  });
});

describe("Deals screen smoke (F-6)", () => {
  const deal = {
    id: "d1",
    name: "Meal Deal",
    basePrice: 400,
    currency: "PKR",
    isActive: false,
    isDeal: true,
    dealComponents: [
      { componentProductId: "p1", componentName: "Burger", quantity: 1 },
      { componentProductId: "p2", componentName: "Chips", quantity: 1 },
    ],
    concurrencyStamp: "x",
  };
  const chips = {
    id: "p2",
    name: "Chips",
    basePrice: 100,
    currency: "PKR",
    isActive: true,
    concurrencyStamp: "x",
  };

  it("savings use discounted component prices; copy of a turned-off deal stays off", async () => {
    state.listAllProducts.mockImplementation(async (_search?: string, opts?: { isDeal?: boolean }) =>
      opts?.isDeal ? [deal] : [burger, chips, deal],
    );
    renderPage(<DealsPage />);
    // Burger alone is Rs 405 after its 10% discount, Chips Rs 100:
    // foods alone Rs 505, deal Rs 400, genuine saving Rs 105.
    expect(await screen.findByText(/Foods alone Rs 505/)).toBeInTheDocument();
    expect(screen.getByText(/Save Rs 105/)).toBeInTheDocument();
    expect(screen.getByText("Turned off")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Copy deal Meal Deal" }));
    await waitFor(() => expect(state.copyProduct).toHaveBeenCalledWith("d1"));
    expect(state.activateProduct).not.toHaveBeenCalled();
    expect(await screen.findByText(/turned off like the original/)).toBeInTheDocument();
  });

  it("catalog.deals not in plan: add/copy hidden, existing deal stays changeable", async () => {
    state.dealsNotEntitled = true;
    try {
      state.listAllProducts.mockImplementation(async (_search?: string, opts?: { isDeal?: boolean }) =>
        opts?.isDeal ? [deal] : [burger, chips, deal],
      );
      renderPage(<DealsPage />);
      expect(await screen.findByText("Your plan does not include deals.")).toBeInTheDocument();
      expect(screen.queryByRole("link", { name: /Add deal/ })).toBeNull();
      expect(screen.queryByRole("button", { name: "Copy deal Meal Deal" })).toBeNull();
      // Grandfathered: change / turn on / delete remain.
      expect(await screen.findByRole("link", { name: /Change/ })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Turn on" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /Delete/ })).toBeInTheDocument();
    } finally {
      state.dealsNotEntitled = false;
    }
  });

  it("F-01: copy refusal shows the backend plain words as-is", async () => {
    state.listAllProducts.mockImplementation(async (_search?: string, opts?: { isDeal?: boolean }) =>
      opts?.isDeal ? [deal] : [burger, chips, deal],
    );
    state.copyProduct.mockRejectedValue(
      new ApiProblem(400, "catalog.validation", "Pick a group for this food, or make a new group."),
    );
    renderPage(<DealsPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Copy deal Meal Deal" }));
    expect(
      await screen.findByText("Pick a group for this food, or make a new group."),
    ).toBeInTheDocument();
    expect(state.activateProduct).not.toHaveBeenCalled();
  });
});

describe("Preview screen smoke (F-5/F-16)", () => {
  it("card price matches popup legs; popup keeps group order and enforces max", async () => {
    state.getProductDetail.mockResolvedValue({
      product: burger,
      variants: [],
      modifierGroups: [
        group({
          id: "gZ",
          name: "Zebra extras",
          displayOrder: 9,
          maxSelections: 2,
          modifiers: [
            { id: "m1", groupId: "gZ", name: "Cheese", priceDelta: 50, displayOrder: 0, isActive: true },
            { id: "m2", groupId: "gZ", name: "Egg", priceDelta: 30, displayOrder: 1, isActive: true },
            { id: "m3", groupId: "gZ", name: "Sauce", priceDelta: 20, displayOrder: 2, isActive: true },
          ],
        }),
        group({ id: "gA", name: "Alpha drink", displayOrder: 0, maxSelections: 1 }),
      ],
    });
    renderPage(<PreviewPage />);
    // Leg Rs 450, must-pick minimum Rs 50 (display 500), 10% discount on
    // the leg only: from Rs 455, struck-through Rs 500.
    expect(await screen.findByText(/from Rs 455/)).toBeInTheDocument();
    expect(screen.getByText("Rs 500")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "See Burger as a customer" }));
    expect(await screen.findByText(/Zebra extras/)).toBeInTheDocument();
    const text = document.body.textContent ?? "";
    expect(text.indexOf("Zebra extras")).toBeLessThan(text.indexOf("Alpha drink"));
    fireEvent.click(screen.getByRole("checkbox", { name: /Cheese/ }));
    fireEvent.click(screen.getByRole("checkbox", { name: /Egg/ }));
    expect(screen.getByRole("checkbox", { name: /Sauce/ })).toBeDisabled();
  });
});

describe("Prices matrix + undo (owner 2027-01-01)", () => {
  it("matrix highlights differences and not-sold; tap cell opens that branch list; Differences only filters", async () => {
    state.listMenuBranchOverrides.mockResolvedValue([
      { id: "o1", menuItemId: "i1", branchId: "b2", price: 480, isAvailable: true },
    ]);
    renderPage(<BranchPricingPage />);
    const cell = await screen.findByRole("button", { name: /Burger at Second:.*Change it/ });
    expect(cell.textContent).toContain("480");
    expect(cell.textContent).toContain("Different");
    expect(screen.getByRole("button", { name: /Burger at Main:.*Change it/ })).toBeInTheDocument();
    fireEvent.click(cell);
    await waitFor(() =>
      expect(screen.getByRole("heading", { name: "Foods at Second" })).toBeInTheDocument(),
    );
    fireEvent.click(screen.getByRole("button", { name: "Differences only" }));
    expect(screen.getByRole("button", { name: /Burger at Second:.*Change it/ })).toBeInTheDocument();
  });

  it("branch price save shows Customers see it now + Undo restores previous state", async () => {
    state.listMenuBranchOverrides.mockResolvedValue([
      { id: "o1", menuItemId: "i1", branchId: "b1", price: 480, isAvailable: true, concurrencyStamp: "c1" },
    ]);
    renderPage(<BranchPricingPage />);
    const useMenu = await screen.findByRole("button", { name: "Use menu price" });
    await waitFor(() => expect(useMenu).toBeEnabled());
    fireEvent.click(useMenu);
    expect(await screen.findByText(/Customers see it now/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() =>
      expect(state.setBranchOverride).toHaveBeenCalledWith(
        "menu1", "i1", "b1", expect.objectContaining({ price: 480, isAvailable: true }),
      ),
    );
  });
});

describe("Preview sized branch prices (owner 2027-01-01)", () => {
  it("card from-price and popup size price use the branch size price", async () => {
    state.getMenu.mockResolvedValue({
      menu,
      sections: [{ id: "s1", menuId: "menu1", name: "Burgers", displayOrder: 0, isActive: true }],
      branchIds: [],
      items: [{ ...burgerItem, hasVariants: true, variantFromPrice: 400, displayPrice: 400 }],
    });
    state.getProductDetail.mockResolvedValue({
      product: { ...burger, basePrice: null, discountEnabled: false },
      variants: [
        { id: "v1", productId: "p1", name: "Small", price: 400, displayOrder: 0, isActive: true },
        { id: "v2", productId: "p1", name: "Large", price: 600, displayOrder: 1, isActive: true },
      ],
      modifierGroups: [],
    });
    state.listBranchVariantOverrides.mockResolvedValue([
      { variantId: "v1", productId: "p1", branchId: "b2", price: 440 },
    ]);
    state.listAllProducts.mockResolvedValue([{ ...burger, basePrice: null, discountEnabled: false }]);
    renderPage(<PreviewPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Second" }));
    expect(await screen.findByText(/from Rs 440/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "See Burger as a customer" }));
    expect(await screen.findByText(/usually Rs 400/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("radio", { name: /Small/ }));
    expect(await screen.findByText(/Customer would pay/)).toBeInTheDocument();
    expect(document.body.textContent).toMatch(/Customer would pay.Rs.440/);
  });
});
