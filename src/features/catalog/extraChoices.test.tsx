import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import ProductEditorPage from "./ProductEditorPage";
import {
  NewExtraChoicesForm,
  ReuseExtraChoicesPicker,
  extraChoiceNamesByProduct,
  groupStateSuffix,
  isUnfinishedGroup,
  minVsActiveProblem,
  pickRuleProblem,
  presetOfRule,
  ruleForPreset,
  usedInText,
} from "./extraChoices";
import type { ModifierGroupDto } from "./api";
import { ApiProblem } from "@/lib/api/problem";
import { setTenantSession } from "@/lib/auth/session";
import { formDraftKey, saveFormDraft } from "@/features/onboarding/formDraft";

const state = vi.hoisted(() => ({
  getDefaultMenu: vi.fn(),
  getMenu: vi.fn(),
  createSection: vi.fn(),
  updateSection: vi.fn(),
  createProduct: vi.fn(),
  updateProduct: vi.fn(),
  getProductDetail: vi.fn(),
  listModifierGroups: vi.fn(),
  createModifierGroupStore: vi.fn(),
  setProductModifierGroups: vi.fn(),
  activateProduct: vi.fn(),
  deactivateProduct: vi.fn(),
}));

vi.mock("./api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./api")>();
  return {
    ...actual,
    catalogApi: {
      ...actual.catalogApi,
      getDefaultMenu: state.getDefaultMenu,
      getMenu: state.getMenu,
      createSection: state.createSection,
      updateSection: state.updateSection,
      createProduct: state.createProduct,
      updateProduct: state.updateProduct,
      getProductDetail: state.getProductDetail,
      listModifierGroups: state.listModifierGroups,
      createModifierGroupStore: state.createModifierGroupStore,
      setProductModifierGroups: state.setProductModifierGroups,
      activateProduct: state.activateProduct,
      deactivateProduct: state.deactivateProduct,
    },
    publishAffectedMenusForProduct: vi.fn(async () => ({
      published: [],
      failed: [],
      notLive: [],
      warnings: [],
    })),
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
    listBranchSummaries: vi.fn(async () => []),
    getStore: vi.fn(async () => ({ slug: "test-shop" })),
  },
}));
vi.mock("@/features/media/ImageUpload", () => ({ ImageUpload: () => null }));

const group = (patch: Partial<ModifierGroupDto>): ModifierGroupDto => ({
  id: "g1",
  productId: null,
  name: "Drink choice",
  isRequired: true,
  minSelections: 1,
  maxSelections: 1,
  displayOrder: 0,
  isActive: true,
  concurrencyStamp: "stamp",
  modifiers: [
    { id: "m1", groupId: "g1", name: "Coke", priceDelta: 0, displayOrder: 0, isActive: true },
    { id: "m2", groupId: "g1", name: "Sprite", priceDelta: 0, displayOrder: 1, isActive: true },
  ],
  assignedProducts: [],
  ...patch,
});

function renderUi(ui: React.ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  setTenantSession(null);
  state.listModifierGroups.mockResolvedValue([]);
  state.setProductModifierGroups.mockResolvedValue({});
  state.activateProduct.mockResolvedValue({});
  state.deactivateProduct.mockResolvedValue({});
});

describe("must-pick / may-pick presets", () => {
  it("each preset sets the consistent isRequired/fewest/most triple", () => {
    const other = { isRequired: false, minSelections: 2, maxSelections: 3 };
    expect(ruleForPreset("must-one", 1, other)).toEqual({ isRequired: true, minSelections: 1, maxSelections: 1 });
    expect(ruleForPreset("must-up-to", 3, other)).toEqual({ isRequired: true, minSelections: 1, maxSelections: 3 });
    expect(ruleForPreset("may-up-to", 2, other)).toEqual({ isRequired: false, minSelections: 0, maxSelections: 2 });
    expect(ruleForPreset("exactly", 2, other)).toEqual({ isRequired: true, minSelections: 2, maxSelections: 2 });
    expect(ruleForPreset("other", 1, other)).toEqual(other);
  });

  it("saved triples read back as presets, unrepresentable ones as Other", () => {
    expect(presetOfRule({ isRequired: true, minSelections: 1, maxSelections: 1 }).preset).toBe("must-one");
    expect(presetOfRule({ isRequired: true, minSelections: 1, maxSelections: 3 })).toEqual({ preset: "must-up-to", n: 3 });
    expect(presetOfRule({ isRequired: false, minSelections: 0, maxSelections: 2 })).toEqual({ preset: "may-up-to", n: 2 });
    expect(presetOfRule({ isRequired: true, minSelections: 2, maxSelections: 2 })).toEqual({ preset: "exactly", n: 2 });
    // Fewest 2 / most 3 and a forced pick without the required flag have
    // no preset words — Other keeps them representable.
    expect(presetOfRule({ isRequired: true, minSelections: 2, maxSelections: 3 }).preset).toBe("other");
    expect(presetOfRule({ isRequired: false, minSelections: 1, maxSelections: 2 }).preset).toBe("other");
    expect(pickRuleProblem({ isRequired: true, minSelections: 0, maxSelections: 1 })).toMatch(/at least 1/);
    expect(pickRuleProblem({ isRequired: false, minSelections: 0, maxSelections: 2 })).toBeNull();
  });

  it("unfinished and used-in words are plain and truthful", () => {
    expect(isUnfinishedGroup(group({ modifiers: [] }))).toBe(true);
    expect(
      isUnfinishedGroup(
        group({ modifiers: [{ id: "m", groupId: "g1", name: "Coke", priceDelta: 0, displayOrder: 0, isActive: false }] }),
      ),
    ).toBe(true);
    expect(isUnfinishedGroup(group({}))).toBe(false);
    expect(usedInText(group({}))).toBe("Not used by any food yet");
    expect(
      usedInText(
        group({
          assignedProducts: [
            { productId: "p1", productName: "Burger" },
            { productId: "p2", productName: "Zinger" },
          ],
        }),
      ),
    ).toBe("Used in 2 foods — changing it changes all 2");
    const names = extraChoiceNamesByProduct([
      group({ assignedProducts: [{ productId: "p1", productName: "Burger" }] }),
      group({ id: "g2", name: "Sauce", modifiers: [], assignedProducts: [{ productId: "p1", productName: "Burger" }] }),
    ]);
    expect(names.get("p1")).toEqual(["Drink choice", "Sauce (not finished)"]);
    expect(groupStateSuffix(group({ isActive: false, modifiers: [] }))).toBe(" (off, not finished)");
    expect(groupStateSuffix(group({}))).toBe("");
    expect(
      minVsActiveProblem(
        { isRequired: true, minSelections: 2, maxSelections: 2 },
        [{ isActive: true }, { isActive: false }],
      ),
    ).toMatch(/must pick at least 2, but only 1 choice is on/);
    expect(
      minVsActiveProblem({ isRequired: false, minSelections: 0, maxSelections: 1 }, []),
    ).toBeNull();
  });
});

describe("make new extra choices (one save)", () => {
  it("requires at least one choice, and at least as many as must be picked", async () => {
    const onDone = vi.fn();
    renderUi(<NewExtraChoicesForm idPrefix="t" submitLabel="Save these extra choices" onDone={onDone} />);
    fireEvent.change(screen.getByLabelText(/Extra choices name/), { target: { value: "Drink choice" } });
    fireEvent.click(screen.getByRole("button", { name: "Save these extra choices" }));
    expect(await screen.findByText(/Add at least one choice/)).toBeInTheDocument();
    expect(state.createModifierGroupStore).not.toHaveBeenCalled();

    // Pick exactly 2 needs two choices to pick from.
    fireEvent.click(screen.getByLabelText(/Pick exactly/));
    fireEvent.change(screen.getByLabelText("Choice 1 name"), { target: { value: "Coke" } });
    fireEvent.change(screen.getByLabelText(/Extra price for choice 1/), { target: { value: "100" } });
    fireEvent.click(screen.getByRole("button", { name: "Save these extra choices" }));
    expect(await screen.findByText(/add at least 2 choices/)).toBeInTheDocument();
    expect(state.createModifierGroupStore).not.toHaveBeenCalled();
  });

  it("creates group + choices in one call with the preset triple", async () => {
    state.createModifierGroupStore.mockResolvedValue(group({}));
    const onDone = vi.fn();
    renderUi(<NewExtraChoicesForm idPrefix="t" submitLabel="Save these extra choices" onDone={onDone} />);
    fireEvent.change(screen.getByLabelText(/Extra choices name/), { target: { value: "Drink choice" } });
    fireEvent.click(screen.getByLabelText(/Must pick one/));
    fireEvent.change(screen.getByLabelText("Choice 1 name"), { target: { value: "Coke" } });
    fireEvent.change(screen.getByLabelText(/Extra price for choice 1/), { target: { value: "100" } });
    fireEvent.click(screen.getByRole("button", { name: "Add another choice" }));
    fireEvent.change(screen.getByLabelText("Choice 2 name"), { target: { value: "Sprite" } });
    fireEvent.change(screen.getByLabelText(/Extra price for choice 2/), { target: { value: "100" } });
    fireEvent.click(screen.getByRole("button", { name: "Save these extra choices" }));
    await waitFor(() =>
      expect(state.createModifierGroupStore).toHaveBeenCalledWith({
        name: "Drink choice",
        isRequired: true,
        minSelections: 1,
        maxSelections: 1,
        displayOrder: 0,
        choices: [
          { name: "Coke", priceDelta: 100, displayOrder: 0 },
          { name: "Sprite", priceDelta: 100, displayOrder: 1 },
        ],
      }),
    );
    await waitFor(() => expect(onDone).toHaveBeenCalledWith(expect.objectContaining({ id: "g1" })));
  });

  it("duplicate name offers the existing extra choices instead of creating", async () => {
    const existing = group({ isActive: false, modifiers: [] });
    const onUseExisting = vi.fn();
    renderUi(
      <NewExtraChoicesForm
        idPrefix="t"
        submitLabel="Save these extra choices"
        existingGroups={[existing]}
        onDone={vi.fn()}
        onUseExisting={onUseExisting}
      />,
    );
    fireEvent.change(screen.getByLabelText(/Extra choices name/), { target: { value: "drink choice" } });
    fireEvent.change(screen.getByLabelText("Choice 1 name"), { target: { value: "Coke" } });
    fireEvent.change(screen.getByLabelText(/Extra price for choice 1/), { target: { value: "100" } });
    fireEvent.click(screen.getByRole("button", { name: "Save these extra choices" }));
    fireEvent.click(
      await screen.findByRole("button", { name: /Use the existing “Drink choice” \(off, not finished\)/ }),
    );
    expect(onUseExisting).toHaveBeenCalledWith(existing);
    expect(state.createModifierGroupStore).not.toHaveBeenCalled();
  });

  it("a 409 duplicate from the server also offers use-existing", async () => {
    const existing = group({});
    state.listModifierGroups.mockResolvedValueOnce([]).mockResolvedValue([existing]);
    state.createModifierGroupStore.mockRejectedValue(
      new ApiProblem(409, "catalog.duplicate_modifier_group_name", "taken"),
    );
    const onUseExisting = vi.fn();
    renderUi(
      <NewExtraChoicesForm
        idPrefix="t"
        submitLabel="Save these extra choices"
        onDone={vi.fn()}
        onUseExisting={onUseExisting}
      />,
    );
    fireEvent.change(screen.getByLabelText(/Extra choices name/), { target: { value: "Drink choice" } });
    fireEvent.change(screen.getByLabelText("Choice 1 name"), { target: { value: "Coke" } });
    fireEvent.change(screen.getByLabelText(/Extra price for choice 1/), { target: { value: "100" } });
    fireEvent.click(screen.getByRole("button", { name: "Save these extra choices" }));
    fireEvent.click(await screen.findByRole("button", { name: /Use the existing “Drink choice”/ }));
    expect(onUseExisting).toHaveBeenCalledWith(existing);
  });

  it("attach failure retries only the attach, never remakes the group", async () => {
    state.createModifierGroupStore.mockResolvedValue(group({}));
    const onAttach = vi
      .fn()
      .mockRejectedValueOnce(new Error("network down"))
      .mockResolvedValue(undefined);
    const onDone = vi.fn();
    renderUi(
      <NewExtraChoicesForm
        idPrefix="t"
        submitLabel="Add extra choices to this food"
        onAttach={onAttach}
        onDone={onDone}
      />,
    );
    fireEvent.change(screen.getByLabelText(/Extra choices name/), { target: { value: "Drink choice" } });
    fireEvent.change(screen.getByLabelText("Choice 1 name"), { target: { value: "Coke" } });
    fireEvent.change(screen.getByLabelText(/Extra price for choice 1/), { target: { value: "100" } });
    fireEvent.click(screen.getByRole("button", { name: "Add extra choices to this food" }));
    expect(await screen.findByText(/was made and saved, but adding it here failed/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try adding it again" }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(state.createModifierGroupStore).toHaveBeenCalledTimes(1);
    expect(onAttach).toHaveBeenCalledTimes(2);
  });
});

describe("reuse picker", () => {
  it("unfinished groups read not finished, warn on tick, and link to finishing", async () => {
    state.listModifierGroups.mockResolvedValue([
      group({ id: "g9", name: "Sauce", modifiers: [], assignedProducts: [] }),
      group({}),
    ]);
    const onConfirm = vi.fn(async () => true);
    renderUi(
      <ReuseExtraChoicesPicker excludeIds={[]} actionLabel="Use ticked choices on this food" onConfirm={onConfirm} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Pick choices" }));
    expect(await screen.findByText("Not finished")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Finish “Sauce”/ })).toHaveAttribute(
      "href",
      "/app/menu/addons?group=g9",
    );
    fireEvent.click(screen.getByRole("checkbox", { name: /Sauce/ }));
    expect(await screen.findByText(/cannot go live on the menu/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Use ticked choices on this food" }));
    await waitFor(() =>
      expect(onConfirm).toHaveBeenCalledWith([expect.objectContaining({ id: "g9" })]),
    );
  });
});

describe("new food → extra choices chain (product editor page)", () => {
  const menu = {
    id: "m1",
    name: "Menu",
    displayOrder: 0,
    isDefault: true,
    status: 0,
    isPublished: false,
    publishedVersion: 0,
    hasUnpublishedChanges: false,
    concurrencyStamp: "stamp",
  };

  function renderEditor() {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={["/app/menu/products/new"]}>
          <Routes>
            <Route path="/app/menu/products/new" element={<ProductEditorPage />} />
            <Route path="/app/menu/products/:id" element={<ProductEditorPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
  }

  beforeEach(() => {
    state.getDefaultMenu.mockResolvedValue(menu);
    state.getMenu.mockResolvedValue({
      menu,
      sections: [{ id: "s1", menuId: "m1", name: "Burgers", displayOrder: 0, isActive: true }],
      items: [],
      branchIds: [],
    });
    state.createProduct.mockResolvedValue({ id: "p9", name: "Karahi" });
    state.createModifierGroupStore.mockResolvedValue(group({}));
    state.getProductDetail.mockResolvedValue({
      product: {
        id: "p9",
        name: "Karahi",
        description: null,
        imageUrl: null,
        basePrice: 1650,
        currency: "PKR",
        isActive: true,
        isDeal: false,
        dealComponents: [],
        prepNotes: null,
        concurrencyStamp: "x",
      },
      variants: [],
      modifierGroups: [group({ assignedProducts: [{ productId: "p9", productName: "Karahi" }] })],
    });
  });

  async function fillFoodAndExtras() {
    await screen.findByRole("heading", { name: "Add your food item" });
    fireEvent.change(screen.getByLabelText("Food name"), { target: { value: "Karahi" } });
    fireEvent.change(document.getElementById("pprice")!, { target: { value: "1650" } });
    await screen.findByRole("option", { name: "Burgers" });
    fireEvent.change(document.getElementById("pgroup")!, { target: { value: "s1" } });
    // Build extra choices BEFORE the food is first saved.
    fireEvent.change(screen.getByLabelText(/Extra choices name/), { target: { value: "Drink choice" } });
    fireEvent.click(screen.getByLabelText(/Must pick one/));
    fireEvent.change(screen.getByLabelText("Choice 1 name"), { target: { value: "Coke" } });
    fireEvent.change(screen.getByLabelText(/Extra price for choice 1/), { target: { value: "100" } });
    fireEvent.click(screen.getByRole("button", { name: "Save these extra choices" }));
    expect(await screen.findByText(/will go on this food when you tap Save food/)).toBeInTheDocument();
    // Parent form values are preserved across the inline expansion.
    expect(screen.getByLabelText("Food name")).toHaveValue("Karahi");
    expect(state.createProduct).not.toHaveBeenCalled();
  }

  it("extra choices made before first save attach right after food create and show on return", async () => {
    renderEditor();
    await fillFoodAndExtras();
    fireEvent.click(screen.getByRole("button", { name: "Save food" }));
    await waitFor(() => expect(state.createProduct).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(state.setProductModifierGroups).toHaveBeenCalledWith("p9", ["g1"]),
    );
    // Landed on the saved food with the choices visible and named.
    expect(await screen.findByText(/with extra choices “Drink choice” on it below/)).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Extra choices" })).toBeInTheDocument();
    expect(screen.getAllByText(/Drink choice/).length).toBeGreaterThan(0);
  });

  it("attach failure: edits typed since are pushed before the attach retry", async () => {
    state.setProductModifierGroups
      .mockRejectedValueOnce(new Error("network down"))
      .mockResolvedValue({});
    renderEditor();
    await fillFoodAndExtras();
    fireEvent.click(screen.getByRole("button", { name: "Save food" }));
    expect(
      await screen.findByText(/Your food is saved and on your menu, but its extra choices are not on it yet/),
    ).toBeInTheDocument();
    // Edit after the failure: the retry must save these first,
    // never snapshot them as if already saved.
    fireEvent.change(screen.getByLabelText("Food name"), { target: { value: "Chicken Karahi" } });
    fireEvent.change(document.getElementById("pprice")!, { target: { value: "1750" } });
    fireEvent.click(screen.getByRole("button", { name: "Try adding the extra choices again" }));
    await waitFor(() => expect(state.setProductModifierGroups).toHaveBeenCalledTimes(2));
    expect(state.createProduct).toHaveBeenCalledTimes(1);
    expect(state.updateProduct).toHaveBeenCalledWith(
      "p9",
      expect.objectContaining({ name: "Chicken Karahi", basePrice: 1750 }),
    );
    expect(state.updateProduct.mock.invocationCallOrder[0]).toBeLessThan(
      state.setProductModifierGroups.mock.invocationCallOrder[1]!,
    );
    expect(await screen.findByText(/with extra choices “Drink choice” on it below/)).toBeInTheDocument();
  });

  it("typed-but-unsaved extra choices block Save food with a plain message", async () => {
    renderEditor();
    await screen.findByRole("heading", { name: "Add your food item" });
    fireEvent.change(screen.getByLabelText("Food name"), { target: { value: "Karahi" } });
    fireEvent.change(document.getElementById("pprice")!, { target: { value: "1650" } });
    await screen.findByRole("option", { name: "Burgers" });
    fireEvent.change(document.getElementById("pgroup")!, { target: { value: "s1" } });
    fireEvent.change(screen.getByLabelText(/Extra choices name/), { target: { value: "Sauce" } });
    fireEvent.click(screen.getByRole("button", { name: "Save food" }));
    expect(
      (await screen.findAllByText(/typed extra choices below that are not saved yet/)).length,
    ).toBeGreaterThan(0);
    expect(state.createProduct).not.toHaveBeenCalled();
    // Clearing the typed extras unblocks the same save.
    fireEvent.change(screen.getByLabelText(/Extra choices name/), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Save food" }));
    await waitFor(() => expect(state.createProduct).toHaveBeenCalledTimes(1));
  });

  function signInAndSeedDraft(formName: string, draft: Record<string, unknown>) {
    const payload = btoa(JSON.stringify({ tenant_id: "t1" }));
    setTenantSession({
      accessToken: `x.${payload}.y`,
      user: { id: "u1", email: "a@b.c", emailConfirmed: true },
    });
    saveFormDraft(formDraftKey(formName), draft);
  }

  it("D4g: new-food draft restores with banner; discard clears it", async () => {
    signInAndSeedDraft("product-editor:new", {
      form: { name: "Kept Karahi", description: "", imageUrl: "", basePrice: "1650", prepNotes: "" },
      discount: { enabled: false, type: null, valueText: "" },
      dealComponents: [],
      selling: true,
      newGroupId: "s1",
      newGroupName: null,
      pendingGroupIds: ["g1"],
    });
    state.listModifierGroups.mockResolvedValue([group({})]);
    renderEditor();
    expect(await screen.findByLabelText("Food name")).toHaveValue("Kept Karahi");
    expect(screen.getByText(/kept what you typed on this device/)).toBeInTheDocument();
    expect(await screen.findByText("Will go on this food")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Discard kept typing" }));
    expect(screen.getByLabelText("Food name")).toHaveValue("");
    expect(screen.queryByText(/kept what you typed/)).not.toBeInTheDocument();
    expect(localStorage.getItem(formDraftKey("product-editor:new")!)).toBeNull();
  });

  it("D3: typed extra choices interrupted by the free-choices confirm survive leaving and returning", async () => {
    // Real-stack D3 shape: choices typed, "Save these extra choices"
    // tapped, free-choices confirm interrupted the save, browser
    // closed. The group was never saved to the shop — the typed
    // form itself must come back, still unsaved.
    signInAndSeedDraft("product-editor:new", {
      form: { name: "", description: "", imageUrl: "", basePrice: "", prepNotes: "" },
      discount: { enabled: false, type: null, valueText: "" },
      dealComponents: [],
      selling: true,
      newGroupId: "",
      newGroupName: null,
      pendingGroupIds: [],
    });
    localStorage.removeItem(formDraftKey("product-editor:new")!);
    const first = renderEditor();
    await screen.findByRole("heading", { name: "Add your food item" });
    fireEvent.change(screen.getByLabelText("Food name"), { target: { value: "Chicken Burger Test" } });
    fireEvent.change(document.getElementById("pprice")!, { target: { value: "450" } });
    await screen.findByRole("option", { name: "Burgers" });
    fireEvent.change(document.getElementById("pgroup")!, { target: { value: "s1" } });
    fireEvent.change(screen.getByLabelText(/Extra choices name/), { target: { value: "Drink choice" } });
    fireEvent.click(screen.getByLabelText(/Must pick one/));
    fireEvent.change(screen.getByLabelText("Choice 1 name"), { target: { value: "Coke" } });
    fireEvent.click(screen.getByRole("button", { name: "Add another choice" }));
    fireEvent.change(screen.getByLabelText("Choice 2 name"), { target: { value: "Sprite" } });
    fireEvent.click(screen.getByRole("button", { name: "Save these extra choices" }));
    // Confirm interrupts; owner closes the browser instead of answering.
    expect(await screen.findByRole("button", { name: "Yes, make it free" })).toBeInTheDocument();
    expect(state.createModifierGroupStore).not.toHaveBeenCalled();
    first.unmount();

    renderEditor();
    expect(await screen.findByLabelText("Food name")).toHaveValue("Chicken Burger Test");
    expect(screen.getByText(/kept what you typed on this device/)).toBeInTheDocument();
    expect(screen.getByText(/Extra choices you had only typed are kept below too/)).toBeInTheDocument();
    expect(screen.getByLabelText(/Extra choices name/)).toHaveValue("Drink choice");
    expect(screen.getByLabelText("Choice 1 name")).toHaveValue("Coke");
    expect(screen.getByLabelText("Choice 2 name")).toHaveValue("Sprite");
    expect(screen.getByLabelText(/Must pick one/)).toBeChecked();
    // Still unsaved: saving them now is the owner's explicit tap,
    // then Save food attaches them.
    fireEvent.click(screen.getByRole("button", { name: "Save these extra choices" }));
    fireEvent.click(await screen.findByRole("button", { name: "Yes, make it free" }));
    expect(await screen.findByText(/will go on this food when you tap Save food/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Save food" }));
    await waitFor(() =>
      expect(state.setProductModifierGroups).toHaveBeenCalledWith("p9", ["g1"]),
    );
    expect(await screen.findByText(/with extra choices “Drink choice” on it below/)).toBeInTheDocument();
    // Banner and kept draft do not follow onto the saved food.
    expect(screen.queryByText(/kept what you typed/)).not.toBeInTheDocument();
    expect(localStorage.getItem(formDraftKey("product-editor:new")!)).toBeNull();
  });

  it("D3: a pending group that no longer exists is named in plain words", async () => {
    signInAndSeedDraft("product-editor:new", {
      form: { name: "Kept Burger", description: "", imageUrl: "", basePrice: "450", prepNotes: "" },
      discount: { enabled: false, type: null, valueText: "" },
      dealComponents: [],
      selling: true,
      newGroupId: "s1",
      newGroupName: null,
      pendingGroupIds: ["gone1"],
      pendingGroupNames: ["Drink choice"],
      typedExtraChoices: null,
    });
    state.listModifierGroups.mockResolvedValue([]);
    renderEditor();
    expect(
      await screen.findByText(/“Drink choice” are no longer in your shop/),
    ).toBeInTheDocument();
    expect(screen.queryByText("Will go on this food")).not.toBeInTheDocument();
  });

  it("save during pending-restore window waits plainly and does not drop restored groups", async () => {
    signInAndSeedDraft("product-editor:new", {
      form: { name: "Kept Burger", description: "", imageUrl: "", basePrice: "450", prepNotes: "" },
      discount: { enabled: false, type: null, valueText: "" },
      dealComponents: [],
      selling: true,
      newGroupId: "s1",
      newGroupName: null,
      pendingGroupIds: ["g1"],
      pendingGroupNames: ["Drink choice"],
      typedExtraChoices: null,
    });
    let resolveGroups!: (groups: ModifierGroupDto[]) => void;
    state.listModifierGroups.mockReturnValue(
      new Promise<ModifierGroupDto[]>((resolve) => { resolveGroups = resolve; }),
    );
    renderEditor();
    expect(await screen.findByLabelText("Food name")).toHaveValue("Kept Burger");
    // No typed extras in this draft: banner must not claim they are kept.
    expect(screen.queryByText(/Extra choices you had only typed are kept/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Save food" }));
    expect(
      await screen.findByText(/still putting back the extra choices you picked before/),
    ).toBeInTheDocument();
    expect(state.createProduct).not.toHaveBeenCalled();
    resolveGroups([group({})]);
    expect(await screen.findByText("Will go on this food")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Save food" }));
    await waitFor(() =>
      expect(state.setProductModifierGroups).toHaveBeenCalledWith("p9", ["g1"]),
    );
  });

  it("discard during pending restore does not resurrect discarded groups", async () => {
    signInAndSeedDraft("product-editor:new", {
      form: { name: "Kept Burger", description: "", imageUrl: "", basePrice: "450", prepNotes: "" },
      discount: { enabled: false, type: null, valueText: "" },
      dealComponents: [],
      selling: true,
      newGroupId: "s1",
      newGroupName: null,
      pendingGroupIds: ["g1"],
      pendingGroupNames: ["Drink choice"],
      typedExtraChoices: null,
    });
    let resolveGroups!: (groups: ModifierGroupDto[]) => void;
    state.listModifierGroups.mockReturnValue(
      new Promise<ModifierGroupDto[]>((resolve) => { resolveGroups = resolve; }),
    );
    renderEditor();
    expect(await screen.findByLabelText("Food name")).toHaveValue("Kept Burger");
    fireEvent.click(screen.getByRole("button", { name: "Discard kept typing" }));
    expect(screen.getByLabelText("Food name")).toHaveValue("");
    resolveGroups([group({})]);
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByText("Will go on this food")).not.toBeInTheDocument();
    expect(screen.queryByText(/kept what you typed/)).not.toBeInTheDocument();
    expect(screen.getByLabelText("Food name")).toHaveValue("");
  });

  it("renaming a new group after a partial save failure renames the made group on retry", async () => {
    state.createSection.mockResolvedValue({
      id: "s-new", menuId: "m1", name: "Burgers", displayOrder: 1, isActive: true, concurrencyStamp: "st1",
    });
    state.updateSection.mockResolvedValue({
      id: "s-new", menuId: "m1", name: "Smash Burgers", displayOrder: 1, isActive: true, concurrencyStamp: "st2",
    });
    state.createProduct
      .mockRejectedValueOnce(new Error("network down"))
      .mockResolvedValue({ id: "p9", name: "Karahi" });
    renderEditor();
    await screen.findByRole("heading", { name: "Add your food item" });
    fireEvent.change(screen.getByLabelText("Food name"), { target: { value: "Karahi" } });
    fireEvent.change(document.getElementById("pprice")!, { target: { value: "1650" } });
    await screen.findByRole("option", { name: "Burgers" });
    fireEvent.change(document.getElementById("pgroup")!, { target: { value: "__new" } });
    fireEvent.change(document.getElementById("pgroup-name")!, { target: { value: "Burgers" } });
    fireEvent.click(screen.getByRole("button", { name: "Save food" }));
    await waitFor(() => expect(state.createProduct).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Save food" })).not.toBeDisabled(),
    );
    expect(state.createSection).toHaveBeenCalledTimes(1);
    // Rename after the partial failure: retry must not ignore it.
    fireEvent.change(document.getElementById("pgroup-name")!, { target: { value: "Smash Burgers" } });
    fireEvent.click(screen.getByRole("button", { name: "Save food" }));
    await waitFor(() =>
      expect(state.updateSection).toHaveBeenCalledWith(
        "m1",
        "s-new",
        expect.objectContaining({ name: "Smash Burgers" }),
      ),
    );
    expect(state.createSection).toHaveBeenCalledTimes(1);
    expect(await screen.findByText(/Food saved and put on your menu/)).toBeInTheDocument();
  });

  it("D4g: existing-food draft restores over saved food; discard reverts to saved", async () => {
    signInAndSeedDraft("product-editor:p9", {
      form: { name: "Edited Karahi", description: "", imageUrl: "", basePrice: "1750", prepNotes: "" },
      discount: { enabled: false, type: null, valueText: "" },
      dealComponents: [],
      selling: true,
      newGroupId: "",
      newGroupName: null,
      pendingGroupIds: [],
    });
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={["/app/menu/products/p9"]}>
          <Routes>
            <Route path="/app/menu/products/:id" element={<ProductEditorPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(await screen.findByLabelText("Food name")).toHaveValue("Edited Karahi");
    expect(screen.getByText(/shop may have changed since/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Discard kept typing" }));
    expect(screen.getByLabelText("Food name")).toHaveValue("Karahi");
    expect(localStorage.getItem(formDraftKey("product-editor:p9")!)).toBeNull();
  });

  it("P1 selling retry: off, attach fails, flipped on reactivates", async () => {
    state.setProductModifierGroups
      .mockRejectedValueOnce(new Error("network down"))
      .mockResolvedValue({});
    renderEditor();
    await fillFoodAndExtras();
    fireEvent.click(screen.getByRole("switch", { name: "Selling this food" }));
    fireEvent.click(screen.getByRole("button", { name: "Save food" }));
    expect(
      await screen.findByText(/Your food is saved and on your menu, but its extra choices are not on it yet/),
    ).toBeInTheDocument();
    expect(state.deactivateProduct).toHaveBeenCalledWith("p9");
    fireEvent.click(screen.getByRole("switch", { name: "Selling this food" }));
    fireEvent.click(screen.getByRole("button", { name: "Try adding the extra choices again" }));
    await waitFor(() => expect(state.activateProduct).toHaveBeenCalledWith("p9"));
    await waitFor(() => expect(state.setProductModifierGroups).toHaveBeenCalledTimes(2));
  });

  it("P1 selling retry: on, attach fails, flipped off deactivates", async () => {
    state.setProductModifierGroups
      .mockRejectedValueOnce(new Error("network down"))
      .mockResolvedValue({});
    renderEditor();
    await fillFoodAndExtras();
    fireEvent.click(screen.getByRole("button", { name: "Save food" }));
    expect(
      await screen.findByText(/Your food is saved and on your menu, but its extra choices are not on it yet/),
    ).toBeInTheDocument();
    expect(state.deactivateProduct).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("switch", { name: "Selling this food" }));
    fireEvent.click(screen.getByRole("button", { name: "Try adding the extra choices again" }));
    await waitFor(() => expect(state.deactivateProduct).toHaveBeenCalledWith("p9"));
    expect(state.activateProduct).not.toHaveBeenCalled();
  });
});
