import { describe, expect, it, vi, beforeEach } from "vitest";
import { act, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { money } from "@/lib/format";
import { productWriteBody } from "./api";
import { useBusyGuard } from "./catalogUi";
import MenuBuilderPage from "./MenuBuilderPage";
import ImportPage from "./ImportPage";
import { PutOnMenu } from "./PutOnMenu";
import ProductEditorPage from "./ProductEditorPage";
import { ApiProblem } from "@/lib/api/problem";
import { setTenantSession } from "@/lib/auth/session";
import { formDraftKey, saveFormDraft } from "@/features/onboarding/formDraft";

const state = vi.hoisted(() => ({
  listAllMenus: vi.fn(),
  getDefaultMenu: vi.fn(),
  getMenu: vi.fn(),
  listAllProducts: vi.fn(),
  updateItem: vi.fn(),
  publishMenu: vi.fn(),
  getImportSession: vi.fn(),
  discardImport: vi.fn(),
  updateImportRow: vi.fn(),
  listMenusContainingProduct: vi.fn(),
  addItem: vi.fn(),
  reorderMenu: vi.fn(),
  getProductDetail: vi.fn(),
  createVariant: vi.fn(),
  deleteVariant: vi.fn(),
  createProduct: vi.fn(),
  updateProduct: vi.fn(),
  createSection: vi.fn(),
  listModifierGroups: vi.fn(),
  listBranchSummaries: vi.fn(),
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
      getImportSession: state.getImportSession,
      discardImport: state.discardImport,
      updateImportRow: state.updateImportRow,
      listMenusContainingProduct: state.listMenusContainingProduct,
      addItem: state.addItem,
      reorderMenu: state.reorderMenu,
      getProductDetail: state.getProductDetail,
      createVariant: state.createVariant,
      deleteVariant: state.deleteVariant,
      createProduct: state.createProduct,
      updateProduct: state.updateProduct,
      createSection: state.createSection,
      listModifierGroups: state.listModifierGroups,
    },
    publishAffectedMenus: vi.fn(async () => ({ published: [], failed: [], notLive: [], warnings: [] })),
    // The real helpers close over the module-local catalogApi, so the
    // mocked catalogApi above cannot drive them; mirror their scoped
    // behaviour here against the same state mocks.
    publishAffectedMenusForProduct: vi.fn(async (productId: string) => {
      const menus = await state.listMenusContainingProduct(productId);
      const published: string[] = [];
      for (const m of menus) {
        if (m.isPublished && m.hasUnpublishedChanges) {
          await state.publishMenu(m.id);
          published.push(m.name);
        }
      }
      if (published.length === 0) {
        for (const m of menus) if (m.isPublished) published.push(m.name);
      }
      return {
        published,
        failed: [],
        notLive: menus.filter((m: { isPublished: boolean }) => !m.isPublished).map((m: { name: string }) => m.name),
        warnings: [],
      };
    }),
    publishAllMenusForProduct: vi.fn(async (productId: string) => {
      const menus = await state.listMenusContainingProduct(productId);
      const published: string[] = [];
      const failed: { name: string; error: unknown; wasPublished: boolean }[] = [];
      for (const m of menus) {
        try {
          if (!(m.isPublished && !m.hasUnpublishedChanges)) await state.publishMenu(m.id);
          published.push(m.name);
        } catch (error) {
          // Mirror the real helper: a failed publish is reported in
          // the outcome, never thrown at the caller.
          failed.push({ name: m.name, error, wasPublished: m.isPublished });
        }
      }
      return { published, failed, notLive: [], warnings: [] };
    }),
  };
});
vi.mock("./PlanMenuNote", () => ({
  PlanMenuNote: () => null,
  DealsPlanNote: () => null,
  useMenuPlanBlocked: () => false,
  useDealsNotEntitled: () => false,
}));
vi.mock("@/lib/auth/useSession", () => ({
  usePermissions: () => ({ can: () => true, canTenant: () => true, canInBranch: () => true, canAny: () => true, canAll: () => true, isLoading: false }),
}));
vi.mock("@/features/store-admin/api", () => ({
  storeApi: {
    listBranchSummaries: state.listBranchSummaries,
    getStore: vi.fn(async () => ({ slug: "test-shop" })),
  },
}));
vi.mock("@/features/media/ImageUpload", async () => {
  const React = await import("react");
  // Minimal faithful stub: the two photo sources, and a pasted link
  // reports pending until cleared/used (the editor pauses saving).
  return {
    ImageUpload: (props: {
      id: string;
      onPendingLinkChange?: (pending: boolean) => void;
    }) =>
      React.createElement(
        "div",
        null,
        React.createElement(
          "label",
          null,
          React.createElement("input", {
            type: "radio", name: `${props.id}-photo-source`, value: "link",
          }),
          "Image link",
        ),
        React.createElement(
          "label",
          { htmlFor: `${props.id}-url` },
          "Paste image link",
        ),
        React.createElement("input", {
          id: `${props.id}-url`,
          onChange: (e: React.ChangeEvent<HTMLInputElement>) =>
            props.onPendingLinkChange?.(e.target.value.trim() !== ""),
        }),
      ),
  };
});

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
const detail = (isPublished: boolean) => ({
  menu: menu(isPublished),
  sections: [],
  branchIds: [],
  items: [
    {
      id: "i1",
      menuId: "m1",
      sectionId: null,
      productId: "p1",
      productName: "Burger",
      productIsActive: true,
      displayOrder: 0,
      price: 450,
      resolvedPrice: 450,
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
function SavedNoteProbe() {
  const loc = useLocation();
  return <div>All foods page {(loc.state as { savedNote?: string } | null)?.savedNote ?? ""}</div>;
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

function seedImportDraft(draft: Record<string, unknown>) {
  const payload = btoa(JSON.stringify({ tenant_id: "t1" }));
  setTenantSession({
    accessToken: `x.${payload}.y`,
    user: { id: "u1", email: "a@b.c", emailConfirmed: true },
  });
  saveFormDraft(formDraftKey("catalog-import"), draft);
}

beforeEach(() => {
  vi.clearAllMocks();
  sessionStorage.clear();
  localStorage.clear();
  setTenantSession(null);
  state.listAllProducts.mockResolvedValue([]);
  state.updateItem.mockResolvedValue({});
  state.publishMenu.mockResolvedValue({ ...menu(true), warnings: [] });
  state.reorderMenu.mockResolvedValue({});
  state.listModifierGroups.mockResolvedValue([]);
  state.listBranchSummaries.mockResolvedValue([]);
});

describe("busy guard (FE-02)", () => {
  it("a double submit runs the action once", async () => {
    const { result } = renderHook(() => useBusyGuard());
    let release: () => void = () => undefined;
    const action = vi.fn(
      () =>
        new Promise<string>((resolve) => {
          release = () => resolve("done");
        }),
    );
    let first: Promise<string | undefined>;
    let second: Promise<string | undefined>;
    act(() => {
      first = result.current.guard(action);
      second = result.current.guard(action);
    });
    expect(action).toHaveBeenCalledTimes(1);
    await act(async () => {
      release();
      await first!;
    });
    await expect(second!).resolves.toBeUndefined();
    expect(result.current.busy).toBe(false);
  });
});

describe("currency preserved (FE-05)", () => {
  it("product write body keeps the stored currency", () => {
    const body = productWriteBody(
      { currency: "USD", concurrencyStamp: "x" },
      { name: "Burger", description: null, imageUrl: null, basePrice: 10, prepNotes: null, discountEnabled: false, discountType: null, discountValue: null },
    );
    expect(body.currency).toBe("USD");
  });
  it("new products fall back to PKR and display uses the DTO currency", () => {
    const body = productWriteBody(null, {
      name: "Burger",
      description: null,
      imageUrl: null,
      basePrice: 10,
      prepNotes: null,
      discountEnabled: false,
      discountType: null,
      discountValue: null,
    });
    expect(body.currency).toBe("PKR");
    expect(money(450, "PKR")).toContain("450");
    expect(money(10, "USD")).not.toContain("Rs");
    expect(money(10, null)).toContain("10");
  });
});

describe("builder load error (FE-03)", () => {
  it("shows an error with retry instead of a blank page", async () => {
    state.listAllMenus.mockRejectedValue(new Error("down"));
    state.getDefaultMenu.mockRejectedValue(new Error("down"));
    renderPage(<MenuBuilderPage />);
    expect(await screen.findByText(/Your menu could not be loaded/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });
});

describe("publication rule (FE-01)", () => {
  it("editing a draft menu never publishes it", async () => {
    state.listAllMenus.mockResolvedValue([menu(false)]);
    state.getDefaultMenu.mockResolvedValue(menu(false));
    state.getMenu.mockResolvedValue(detail(false));
    renderPage(<MenuBuilderPage />);
    const toggle = await screen.findByRole("switch", { name: /Burger: available/ });
    fireEvent.click(toggle);
    await waitFor(() => expect(state.updateItem).toHaveBeenCalledTimes(1));
    expect(state.publishMenu).not.toHaveBeenCalled();
    expect(await screen.findByText(/not live yet, so customers do not see this/)).toBeInTheDocument();
  });

  it("editing a live menu republishes it straight away", async () => {
    state.listAllMenus.mockResolvedValue([menu(true)]);
    state.getDefaultMenu.mockResolvedValue(menu(true));
    state.getMenu.mockResolvedValue(detail(true));
    renderPage(<MenuBuilderPage />);
    const toggle = await screen.findByRole("switch", { name: /Burger: available/ });
    fireEvent.click(toggle);
    await waitFor(() => expect(state.publishMenu).toHaveBeenCalledWith("m1"));
    expect(await screen.findByText(/Customers see it now/)).toBeInTheDocument();
  });
});

describe("import discard failure (QA-09)", () => {
  it("says the list is still there instead of claiming it was thrown away", async () => {
    seedImportDraft({ sessionId: "sess1", order: [], rowDrafts: {}, result: null, preSend: null });
    state.listAllMenus.mockResolvedValue([menu(false)]);
    state.getImportSession.mockResolvedValue({
      session: { id: "sess1", fileName: "menu.csv", status: 0, rowCount: 0, appliedCount: 0 },
      rows: [],
    });
    state.discardImport.mockRejectedValue(new Error("down"));
    renderPage(<ImportPage />);
    const button = await screen.findByRole("button", { name: "Throw this list away" });
    fireEvent.click(button);
    expect(await screen.findByText(/could not be thrown away, so it is still here/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Throw this list away" })).toBeInTheDocument();
    expect(localStorage.getItem(formDraftKey("catalog-import")!)).toContain("sess1");
  });
});

describe("put on my menu (FE-09)", () => {
  it("adds the food to the chosen group; a draft menu stays not live", async () => {
    state.listAllMenus.mockResolvedValue([menu(false)]);
    state.listMenusContainingProduct.mockResolvedValue([]);
    state.getMenu.mockResolvedValue({
      menu: menu(false),
      sections: [{ id: "s1", menuId: "m1", name: "Burgers", displayOrder: 0, isActive: true }],
      items: [],
      branchIds: [],
    });
    state.addItem.mockResolvedValue({});
    renderPage(<PutOnMenu productId="p1" productName="Burger" canManage />);
    const groupSelect = await screen.findByLabelText("Group");
    // Consistent dropdown: click opens, search on top.
    fireEvent.click(groupSelect);
    fireEvent.click(await screen.findByRole("option", { name: "Burgers" }));
    fireEvent.click(screen.getByRole("button", { name: /Put on my menu/ }));
    await waitFor(() =>
      expect(state.addItem).toHaveBeenCalledWith(
        "m1",
        expect.objectContaining({ productId: "p1", sectionId: "s1" }),
      ),
    );
    expect(state.publishMenu).not.toHaveBeenCalled();
    expect(await screen.findByText(/not live yet, so customers do not see it/)).toBeInTheDocument();
  });
});

describe("reorder full permutation (C-1)", () => {
  const item = (id: string, name: string, sectionId: string | null, displayOrder: number, isAvailable = true) => ({
    id, menuId: "m1", sectionId, productId: `p-${id}`, productName: name,
    productIsActive: true, displayOrder, price: 100, resolvedPrice: 100,
    displayPrice: 100, hasVariants: false, variantFromPrice: null,
    currency: "PKR", isAvailable, dineIn: true, takeaway: true,
    whatsAppOrdering: true, delivery: true, concurrencyStamp: `s-${id}`,
  });
  const multiDetail = {
    menu: menu(false),
    sections: [
      { id: "s1", menuId: "m1", name: "Burgers", displayOrder: 0, isActive: true },
      { id: "s2", menuId: "m1", name: "Hidden group", displayOrder: 1, isActive: false },
    ],
    branchIds: [],
    items: [
      item("a", "Burger", "s1", 0),
      item("b", "Zinger", "s1", 1),
      item("c", "Secret", "s2", 0, false),
      item("d", "Loose", null, 0),
    ],
  };
  it("item move and group move both send the exact full payload", async () => {
    state.listAllMenus.mockResolvedValue([menu(false)]);
    state.getDefaultMenu.mockResolvedValue(menu(false));
    state.getMenu.mockResolvedValue(multiDetail);
    renderPage(<MenuBuilderPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Move Burger down" }));
    await waitFor(() => expect(state.reorderMenu).toHaveBeenCalledTimes(1));
    expect(state.reorderMenu).toHaveBeenCalledWith("m1", {
      sectionIds: ["s1", "s2"],
      itemsBySection: [
        { sectionId: "s1", itemIds: ["b", "a"] },
        { sectionId: "s2", itemIds: ["c"] },
        { sectionId: null, itemIds: ["d"] },
      ],
      concurrencyStamp: "stamp",
    });
    fireEvent.click(screen.getByRole("button", { name: "Move group Hidden group up" }));
    await waitFor(() => expect(state.reorderMenu).toHaveBeenCalledTimes(2));
    expect(state.reorderMenu).toHaveBeenLastCalledWith("m1", {
      sectionIds: ["s2", "s1"],
      itemsBySection: [
        { sectionId: "s2", itemIds: ["c"] },
        { sectionId: "s1", itemIds: ["a", "b"] },
        { sectionId: null, itemIds: ["d"] },
      ],
      concurrencyStamp: "stamp",
    });
  });
});

describe("import bulk-apply busy state (no lost edits / half-applied confirm)", () => {
  it("during bulk apply row edits, bulk controls, confirm and discard are all disabled", async () => {
    seedImportDraft({ sessionId: "sess1", order: [], rowDrafts: {}, result: null, preSend: null });
    state.listAllMenus.mockResolvedValue([menu(false)]);
    const row = (id: string, productName: string) => ({
      id, sectionName: "Burgers", productName, description: null, price: 450,
      resolution: 0, acceptVariants: false, imageUrl: null, modifierGroups: null,
      prepNotes: null, error: null, warnings: [], variantCandidates: [],
      matchedProductId: null, priceIsFormula: false,
    });
    state.getImportSession.mockResolvedValue({
      session: { id: "sess1", fileName: "menu.csv", status: 0, rowCount: 2, appliedCount: 0 },
      rows: [row("r1", "Burger"), row("r2", "Zinger")],
    });
    // Bulk PUTs hang until released, so the busy state is observable.
    const releases: (() => void)[] = [];
    state.updateImportRow.mockImplementation(
      (_sessionId: string, rowId: string, body: { resolution: number }) =>
        new Promise((resolve) => {
          releases.push(() =>
            resolve({ ...row(rowId, rowId === "r1" ? "Burger" : "Zinger"), resolution: body.resolution }),
          );
        }),
    );
    renderPage(<ImportPage />);
    const apply = await screen.findByRole("button", { name: "Apply to all rows" });
    fireEvent.click(apply);

    // Plain-words busy state with progress.
    expect(await screen.findByText(/Saving every row \(0 of 2 done\) — please wait/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Saving — please wait/ })).toBeDisabled();
    // Row edits disabled (name/price/group/description + resolution).
    for (const el of screen.getAllByLabelText(/Food name|Price|Group|Description|What to do with this row/)) {
      expect(el).toBeDisabled();
    }
    expect(screen.getByLabelText("Set every row to")).toBeDisabled();
    // Confirm and discard cannot race the half-applied bulk.
    expect(screen.getByRole("button", { name: "Add these to my menu" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Throw this list away" })).toBeDisabled();
    expect(screen.getByRole("button", { name: /Delete Burger/ })).toBeDisabled();

    // Release both PUTs; controls come back and the result is reported.
    await act(async () => { releases[0]!(); });
    await waitFor(() => expect(releases).toHaveLength(2));
    await act(async () => { releases[1]!(); });
    expect(await screen.findByText(/Set 2 rows to/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add these to my menu" })).not.toBeDisabled();
    for (const el of screen.getAllByLabelText("Food name")) {
      expect(el).not.toBeDisabled();
    }
  });
});

describe("sizes/add-ons via builder Edit into the one editor (Concept A)", () => {
  // Heavy full-page journey (builder + editors + two publish cycles):
  // explicit timeout like the other workspace journeys, assertions unchanged.
  it("Edit shows Sizes/variants and Add-ons with prices; add and delete size work", { timeout: 20000 }, async () => {
    state.listAllMenus.mockResolvedValue([menu(true)]);
    state.getDefaultMenu.mockResolvedValue(menu(true));
    state.getMenu.mockResolvedValue(detail(true));
    state.listMenusContainingProduct.mockResolvedValue([menu(true, true)]);
    const productDetail = {
      product: { id: "p1", name: "Burger", description: null, imageUrl: null, basePrice: null, currency: "PKR", isActive: true, prepNotes: null, concurrencyStamp: "x" },
      variants: [{ id: "v1", productId: "p1", name: "Large", price: 550, displayOrder: 0, isActive: true, concurrencyStamp: "y" }],
      modifierGroups: [{
        id: "g1", productId: "p1", name: "Extras", isRequired: false, minSelections: 0, maxSelections: 2,
        displayOrder: 0, isActive: true, concurrencyStamp: "z",
        modifiers: [{ id: "mod1", groupId: "g1", name: "Extra cheese", priceDelta: 50, displayOrder: 0, isActive: true, concurrencyStamp: "w" }],
      }],
    };
    state.getProductDetail.mockResolvedValue(productDetail);
    state.createVariant.mockResolvedValue({ id: "v2", productId: "p1", name: "Small", price: 350, displayOrder: 1, isActive: true });
    state.publishMenu.mockResolvedValue({ ...menu(true), warnings: [] });
    state.deleteVariant.mockResolvedValue({});
    renderPage(<MenuBuilderPage />);
    fireEvent.click(await screen.findByRole("button", { name: /Edit/ }));
    expect((await screen.findAllByText("Sizes")).length).toBeGreaterThan(0);
    expect(screen.getAllByText("Extra choices").length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Large/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Extra cheese/).length).toBeGreaterThan(0);
    // Add a size with its price.
    fireEvent.change(screen.getByLabelText("Size name"), { target: { value: "Small" } });
    fireEvent.change(screen.getByLabelText("Price (Rs)"), { target: { value: "350" } });
    fireEvent.click(screen.getByRole("button", { name: /Add size/ }));
    await waitFor(() => expect(state.createVariant).toHaveBeenCalledWith("p1", expect.objectContaining({ name: "Small", price: 350 })));
    // Live menu republishes straight away so customers see the new size.
    await waitFor(() => expect(state.publishMenu).toHaveBeenCalled());
    // VER-FE-001: delete is disabled while the add's save/publish/refetch
    // is still in flight; wait for it to re-enable instead of confirming
    // into a busy guard that would silently drop the deletion.
    const deleteSize = screen.getByRole("button", { name: "Delete size Large" });
    await waitFor(() => expect(deleteSize).not.toBeDisabled());
    const publishesBeforeDelete = state.publishMenu.mock.calls.length;
    // Delete the existing size (with confirmation).
    fireEvent.click(deleteSize);
    fireEvent.click(await screen.findByRole("button", { name: "Yes, delete size" }));
    await waitFor(() => expect(state.deleteVariant).toHaveBeenCalledWith("p1", "v1"));
    // The deletion also republishes the live menu and says so plainly.
    await waitFor(() =>
      expect(state.publishMenu.mock.calls.length).toBeGreaterThan(publishesBeforeDelete),
    );
    expect(await screen.findByText(/Size “Large” deleted/)).toBeInTheDocument();
  });
});

describe("group required to add a food (owner rule 2026-12-16)", () => {
  it("save with no group is blocked; making a new group allows save", async () => {
    state.listAllMenus.mockResolvedValue([menu(false)]);
    state.getDefaultMenu.mockResolvedValue(menu(false));
    state.getMenu.mockResolvedValue(detail(false));
    state.createProduct.mockResolvedValue({ id: "p9", name: "Fries" });
    state.createSection.mockResolvedValue({ id: "s9", name: "Sides" });
    state.addItem.mockResolvedValue({ id: "i9" });
    renderPage(<MenuBuilderPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Add food" }));
    await screen.findByRole("heading", { name: "Add food" });
    fireEvent.change(document.getElementById("pname")!, { target: { value: "Fries" } });
    fireEvent.change(document.getElementById("pprice")!, { target: { value: "200" } });
    fireEvent.change(document.getElementById("pgroup")!, { target: { value: "" } });
    saveLaterAndNew();
    expect((await screen.findAllByText("Pick a group for this food, or make a new group.")).length).toBeGreaterThan(0);
    expect(state.createProduct).not.toHaveBeenCalled();
    expect(state.addItem).not.toHaveBeenCalled();
    // Make a new group instead: F-01 — the group rides the create
    // (atomic placement), and no addItem follows it.
    fireEvent.change(document.getElementById("pgroup")!, { target: { value: "__new" } });
    fireEvent.change(document.getElementById("pgroup-name")!, { target: { value: "Sides" } });
    saveLaterAndNew();
    await waitFor(() =>
      expect(state.createProduct).toHaveBeenCalledWith(
        expect.objectContaining({ name: "Fries", sectionId: "s9" }),
      ),
    );
    expect(state.addItem).not.toHaveBeenCalled();
  });

  it("F-01: a refused create shows the backend words as-is; retry reuses the group, still no addItem", async () => {
    state.listAllMenus.mockResolvedValue([menu(false)]);
    state.getDefaultMenu.mockResolvedValue(menu(false));
    state.getMenu.mockResolvedValue(detail(false));
    state.createSection.mockResolvedValue({ id: "s9", name: "Sides" });
    state.createProduct
      .mockRejectedValueOnce(
        new ApiProblem(400, "catalog.validation", "Pick a group for this food, or make a new group."),
      )
      .mockResolvedValue({ id: "p9", name: "Fries" });
    renderPage(<MenuBuilderPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Add food" }));
    await screen.findByRole("heading", { name: "Add food" });
    fireEvent.change(document.getElementById("pname")!, { target: { value: "Fries" } });
    fireEvent.change(document.getElementById("pprice")!, { target: { value: "200" } });
    fireEvent.change(document.getElementById("pgroup")!, { target: { value: "__new" } });
    fireEvent.change(document.getElementById("pgroup-name")!, { target: { value: "Sides" } });
    saveLaterAndNew();
    // The plain backend refusal, verbatim — not a generic failure.
    expect(
      await screen.findByText("Pick a group for this food, or make a new group."),
    ).toBeInTheDocument();
    // Panel and typed words stay; saving again reuses the made group.
    saveLaterAndNew();
    await waitFor(() => expect(state.createProduct).toHaveBeenCalledTimes(2));
    expect(state.createSection).toHaveBeenCalledTimes(1);
    expect(state.createProduct).toHaveBeenLastCalledWith(
      expect.objectContaining({ name: "Fries", sectionId: "s9" }),
    );
    expect(state.addItem).not.toHaveBeenCalled();
  });
});

describe("new food/deal never reads saved before save", () => {
  function renderEditor(path: string) {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route path="/app/menu/products/new" element={<ProductEditorPage />} />
            <Route path="/app/menu/products/:id" element={<ProductEditorPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
  }

  beforeEach(() => {
    state.getDefaultMenu.mockResolvedValue(menu(false));
    state.getMenu.mockResolvedValue({ menu: menu(false), sections: [], items: [], branchIds: [] });
  });

  it("new food: pristine shows no saved claim, typed work shows unsaved", async () => {
    renderEditor("/app/menu/products/new");
    await screen.findByRole("heading", { name: "Add food" });
    // Pristine, not yet persisted: no false "Food saved." claim.
    expect(screen.queryByText("Food saved.")).toBeNull();
    expect(screen.queryByText(/Unsaved Food changes/)).toBeNull();
    // Array children ([input, error]) still get example/helper wiring.
    expect(document.getElementById("pname")!.getAttribute("aria-describedby")).toContain("pname-example");
    expect(document.getElementById("pprice")!.getAttribute("aria-describedby")).toContain("pprice-example");
    expect(document.getElementById("pprice")!.getAttribute("aria-describedby")).toContain("pprice-help");
    fireEvent.change(screen.getByLabelText(/Food name/), { target: { value: "Fries" } });
    expect(screen.getByText(/Unsaved Food changes/)).toBeInTheDocument();
    expect(screen.queryByText("Food saved.")).toBeNull();
  });

  it("new deal: pristine shows no saved claim, typed work shows unsaved", async () => {
    renderEditor("/app/menu/products/new?deal=1");
    await screen.findByRole("heading", { name: "Add a deal" });
    expect(screen.queryByText("Deal saved.")).toBeNull();
    expect(screen.queryByText(/Unsaved Deal changes/)).toBeNull();
    fireEvent.change(screen.getByLabelText(/Deal name/), { target: { value: "Burger Deal" } });
    expect(screen.getByText(/Unsaved Deal changes/)).toBeInTheDocument();
    expect(screen.queryByText("Deal saved.")).toBeNull();
  });

  it("F-01: new food makes its group first, create carries sectionId, no addItem after", async () => {
    state.createSection.mockResolvedValue({ id: "s9", name: "Sides" });
    state.createProduct.mockResolvedValue({ id: "p9", name: "Fries" });
    renderEditor("/app/menu/products/new");
    await screen.findByRole("heading", { name: "Add food" });
    fireEvent.change(screen.getByLabelText(/Food name/), { target: { value: "Fries" } });
    fireEvent.change(document.getElementById("pprice")!, { target: { value: "200" } });
    fireEvent.change(document.getElementById("pgroup")!, { target: { value: "__new" } });
    fireEvent.change(document.getElementById("pgroup-name")!, { target: { value: "Sides" } });
    saveLaterAndNew();
    await waitFor(() =>
      expect(state.createProduct).toHaveBeenCalledWith(
        expect.objectContaining({ name: "Fries", sectionId: "s9" }),
      ),
    );
    // Group was resolved before the create, and placement was atomic.
    expect(state.createSection.mock.invocationCallOrder[0]).toBeLessThan(
      state.createProduct.mock.invocationCallOrder[0]!,
    );
    expect(state.addItem).not.toHaveBeenCalled();
  });

  it("existing food with no edits truthfully reads saved", async () => {
    state.listAllMenus.mockResolvedValue([menu(false)]);
    state.listMenusContainingProduct.mockResolvedValue([]);
    state.getProductDetail.mockResolvedValue({
      product: {
        id: "p1", name: "Burger", description: null, imageUrl: null, basePrice: 450,
        currency: "PKR", isActive: true, isDeal: false, dealComponents: [],
        prepNotes: null, concurrencyStamp: "x",
      },
      variants: [],
      modifierGroups: [],
    });
    renderEditor("/app/menu/products/p1");
    await screen.findByRole("heading", { name: "Edit food" });
    expect(await screen.findByText("Food saved.")).toBeInTheDocument();
  });
});

describe("import device draft (D4g)", () => {
  it("restores staged list + unsaved row edits; legacy unkeyed keys removed unread", async () => {
    sessionStorage.setItem("catalog-import-session", "other-account-session");
    seedImportDraft({
      sessionId: "sess1",
      order: ["r1"],
      rowDrafts: { r1: { productName: "Kept Burger", price: "500" } },
      result: null,
      preSend: null,
    });
    state.listAllMenus.mockResolvedValue([menu(false)]);
    state.getImportSession.mockResolvedValue({
      session: { id: "sess1", fileName: "menu.csv", status: 0, rowCount: 1, appliedCount: 0 },
      rows: [{
        id: "r1", sectionName: "Burgers", productName: "Burger", description: null, price: 450,
        resolution: 0, acceptVariants: false, imageUrl: null, modifierGroups: null,
        prepNotes: null, error: null, warnings: [], variantCandidates: [],
        matchedProductId: null, priceIsFormula: false,
      }],
    });
    renderPage(<ImportPage />);
    expect(await screen.findByText(/kept your import list on this device/)).toBeInTheDocument();
    expect(screen.getByLabelText(/Food name/)).toHaveValue("Kept Burger");
    expect(state.getImportSession).toHaveBeenCalledWith("sess1");
    expect(sessionStorage.getItem("catalog-import-session")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Discard kept list" }));
    expect(screen.queryByText(/kept your import list/)).not.toBeInTheDocument();
    expect(localStorage.getItem(formDraftKey("catalog-import")!)).toBeNull();
  });
});

describe("food editor review fixes (multi-menu, publish scope, wording, already-added)", () => {
  function renderEditor(path: string) {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route path="/app/menu/builder" element={<MenuBuilderPage />} />
            <Route path="/app/menu/products" element={<SavedNoteProbe />} />
            <Route path="/app/menu/products/new" element={<ProductEditorPage />} />
            <Route path="/app/menu/products/:id" element={<ProductEditorPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
  }
  const menu2 = { ...menu(true), id: "m2", name: "Breakfast", isDefault: false };
  const detailFor = (m: ReturnType<typeof menu>, sections: unknown[] = [], items: unknown[] = []) => ({
    menu: m, sections, items, branchIds: [],
  });
  const section = (id: string, menuId: string, name: string) => ({
    id, menuId, name, displayOrder: 0, isActive: true, concurrencyStamp: "ss",
  });

  it("builder Add on a non-default menu creates the food in that menu's group", async () => {
    state.listAllMenus.mockResolvedValue([menu(true), menu2]);
    state.getDefaultMenu.mockResolvedValue(menu(true));
    state.getMenu.mockImplementation(async (id: string) =>
      id === "m2"
        ? detailFor(menu2, [section("s2", "m2", "Eggs")])
        : detailFor(menu(true), [section("s1", "m1", "Burgers")]));
    state.createProduct.mockResolvedValue({ id: "p9", name: "Omelette", isActive: true });
    // Single menu: no menu dropdown; legacy menu opens by deep link only.
    renderPage(<MenuBuilderPage />, "/app/menu/builder?menuId=m2");
    expect(screen.queryByLabelText(/Which menu/)).toBeNull();
    fireEvent.click(await screen.findByRole("button", { name: "Add food" }));
    await screen.findByRole("heading", { name: "Add food" });
    expect(document.getElementById("pgroup")).toHaveValue("s2");
    fireEvent.change(document.getElementById("pname")!, { target: { value: "Omelette" } });
    fireEvent.change(document.getElementById("pprice")!, { target: { value: "300" } });
    saveLaterAndNew();
    await waitFor(() =>
      expect(state.createProduct).toHaveBeenCalledWith(
        expect.objectContaining({ name: "Omelette", sectionId: "s2" }),
      ),
    );
  });

  it("Save & new blanks in the same group; a genuinely new group is not the saved food's group", async () => {
    state.getDefaultMenu.mockResolvedValue(menu(false));
    state.getMenu.mockResolvedValue(detailFor(menu(false)));
    state.createSection
      .mockResolvedValueOnce({ id: "s9", name: "Sides", displayOrder: 0 })
      .mockResolvedValueOnce({ id: "s10", name: "Drinks", displayOrder: 1 });
    state.createProduct
      .mockResolvedValueOnce({ id: "p9", name: "Fries", isActive: true })
      .mockResolvedValueOnce({ id: "p10", name: "Cola", isActive: true });
    renderEditor("/app/menu/products/new");
    await screen.findByRole("heading", { name: "Add food" });
    fireEvent.change(document.getElementById("pname")!, { target: { value: "Fries" } });
    fireEvent.change(document.getElementById("pprice")!, { target: { value: "200" } });
    fireEvent.change(document.getElementById("pgroup")!, { target: { value: "__new" } });
    fireEvent.change(document.getElementById("pgroup-name")!, { target: { value: "Sides" } });
    saveLaterAndNew();
    // Blank next food, success note kept, group retained (Sides).
    expect(await screen.findByText(/Food saved and put on your menu in its group/)).toBeInTheDocument();
    expect(document.getElementById("pname")).toHaveValue("");
    fireEvent.change(document.getElementById("pname")!, { target: { value: "Cola" } });
    fireEvent.change(document.getElementById("pprice")!, { target: { value: "100" } });
    fireEvent.change(document.getElementById("pgroup")!, { target: { value: "__new" } });
    fireEvent.change(document.getElementById("pgroup-name")!, { target: { value: "Drinks" } });
    saveLaterAndNew();
    await waitFor(() => expect(state.createSection).toHaveBeenCalledTimes(2));
    expect(state.createSection).toHaveBeenLastCalledWith(
      "m1", expect.objectContaining({ name: "Drinks" }),
    );
    expect(state.createProduct).toHaveBeenLastCalledWith(
      expect.objectContaining({ name: "Cola", sectionId: "s10" }),
    );
  });

  it("Put live on a menu with other waiting changes asks scope first (new food)", async () => {
    const waiting = { ...menu(true), hasUnpublishedChanges: true };
    state.getDefaultMenu.mockResolvedValue(waiting);
    state.getMenu.mockResolvedValue(detailFor(waiting, [section("s1", "m1", "Burgers")]));
    state.createProduct.mockResolvedValue({ id: "p9", name: "Fries", isActive: true });
    state.listMenusContainingProduct.mockResolvedValue([waiting]);
    renderEditor("/app/menu/products/new?group=s1");
    await screen.findByRole("heading", { name: "Add food" });
    fireEvent.change(document.getElementById("pname")!, { target: { value: "Fries" } });
    fireEvent.change(document.getElementById("pprice")!, { target: { value: "200" } });
    fireEvent.click(screen.getByRole("button", { name: "Save live & new" }));
    expect(await screen.findByText(/puts the whole of Menu live/)).toBeInTheDocument();
    expect(state.createProduct).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Yes, put live now" }));
    await waitFor(() => expect(state.publishMenu).toHaveBeenCalledWith("m1"));
  });

  it("publish failure stays with saved panel; retry asks scope, edits after saving are guarded", async () => {
    state.getDefaultMenu.mockResolvedValue(menu(true));
    state.getMenu.mockResolvedValue(detailFor(menu(true), [section("s1", "m1", "Burgers")]));
    state.createProduct.mockResolvedValue({ id: "p9", name: "Fries", isActive: true });
    state.listMenusContainingProduct.mockResolvedValue([{ ...menu(true), hasUnpublishedChanges: true }]);
    state.publishMenu.mockRejectedValueOnce(new Error("publish down"));
    renderEditor("/app/menu/products/new?group=s1");
    await screen.findByRole("heading", { name: "Add food" });
    fireEvent.change(document.getElementById("pname")!, { target: { value: "Fries" } });
    fireEvent.change(document.getElementById("pprice")!, { target: { value: "200" } });
    // Live now is the default choice; the publish fails, so Save and
    // new must NOT blank away — the saved panel stays with its retry.
    fireEvent.click(screen.getByRole("button", { name: "Save live & new" }));
    const putLive = await screen.findByRole("button", { name: "Try putting live again" });
    expect(document.getElementById("pname")).toHaveValue("Fries");
    // Edit after saving: panel warns and Add another is guarded.
    fireEvent.change(document.getElementById("pname")!, { target: { value: "Changed Fries" } });
    expect(await screen.findByText(/changed things below after saving/)).toBeInTheDocument();
    expect(screen.getByText(/Fries is saved/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Add another food in Burgers/ }));
    expect((await screen.findAllByText(/Those changes are not saved yet/)).length).toBeGreaterThan(0);
    fireEvent.click(screen.getAllByRole("button", { name: "Go back" }).at(-1)!);
    fireEvent.click(putLive);
    expect(await screen.findByText(/puts the whole of Menu live/)).toBeInTheDocument();
    // Only the failed first attempt so far; scope confirm gates retry.
    expect(state.publishMenu).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Yes, put live now" }));
    await waitFor(() => expect(state.publishMenu).toHaveBeenCalledTimes(2));
  });

  it("existing food Put live is blocked when containing menus cannot be checked", async () => {
    state.listMenusContainingProduct.mockRejectedValue(new Error("down"));
    state.getProductDetail.mockResolvedValue({
      product: {
        id: "p1", name: "Burger", description: null, imageUrl: null, basePrice: 450,
        currency: "PKR", isActive: true, isDeal: false, dealComponents: [],
        prepNotes: null, concurrencyStamp: "x",
      },
      variants: [], modifierGroups: [],
    });
    renderEditor("/app/menu/products/p1");
    await screen.findByRole("heading", { name: "Edit food" });
    fireEvent.click(screen.getByRole("button", { name: "Save live & close" }));
    expect(await screen.findByText(/could not check which menus/)).toBeInTheDocument();
    expect(state.publishMenu).not.toHaveBeenCalled();
  });


  it("sticky bar: Live now / For later choice drives button wording; Cancel warns on unsaved", async () => {
    state.getDefaultMenu.mockResolvedValue(menu(false));
    state.getMenu.mockResolvedValue(detailFor(menu(false), [section("s1", "m1", "Burgers")]));
    renderEditor("/app/menu/products/new?group=s1");
    await screen.findByRole("heading", { name: "Add food" });
    // Default Live now: wording follows the choice.
    expect(screen.getByRole("radio", { name: /Live now/ })).toBeChecked();
    expect(screen.getByRole("button", { name: "Save live & new" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save live & close" })).toBeInTheDocument();
    expect(screen.getByText("Customers will see it in its group.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("radio", { name: /For later/ }));
    expect(screen.getByRole("button", { name: "Save & new" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save & close" })).toBeInTheDocument();
    expect(screen.getByText("Saved in its group, not live yet.")).toBeInTheDocument();
    // Unsaved typing: Cancel asks before leaving.
    fireEvent.change(document.getElementById("pname")!, { target: { value: "Fries" } });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(await screen.findByText("Leave without saving?")).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole("button", { name: "Go back" }).at(-1)!);
    expect(document.getElementById("pname")).toHaveValue("Fries");
  });

  it("a pending pasted photo link disables both save buttons until used or cleared", async () => {
    state.getDefaultMenu.mockResolvedValue(menu(false));
    state.getMenu.mockResolvedValue(detailFor(menu(false), [section("s1", "m1", "Burgers")]));
    renderEditor("/app/menu/products/new?group=s1");
    await screen.findByRole("heading", { name: "Add food" });
    expect(screen.getByRole("button", { name: "Save live & new" })).not.toBeDisabled();
    expect(screen.getByRole("button", { name: "Save live & close" })).not.toBeDisabled();
    fireEvent.click(screen.getByRole("radio", { name: /Image link/ }));
    fireEvent.change(screen.getByLabelText(/Paste image link/), {
      target: { value: "https://example.com/fries.jpg" },
    });
    // Disabled in the buttons themselves, not only a click guard.
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Save live & new" })).toBeDisabled());
    expect(screen.getByRole("button", { name: "Save live & close" })).toBeDisabled();
    expect(screen.getByText(/Saving is paused until then/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/Paste image link/), {
      target: { value: "" },
    });
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Save live & close" })).not.toBeDisabled());
    expect(screen.getByRole("button", { name: "Save live & new" })).not.toBeDisabled();
  });

  it("Save & close (For later) closes to All foods with the success note; double-tap creates once", async () => {
    state.getDefaultMenu.mockResolvedValue(menu(false));
    state.getMenu.mockResolvedValue(detailFor(menu(false), [section("s1", "m1", "Burgers")]));
    let release!: (v: unknown) => void;
    state.createProduct.mockReturnValue(new Promise((r) => { release = r; }));
    renderEditor("/app/menu/products/new?group=s1");
    await screen.findByRole("heading", { name: "Add food" });
    fireEvent.change(document.getElementById("pname")!, { target: { value: "Fries" } });
    fireEvent.change(document.getElementById("pprice")!, { target: { value: "200" } });
    fireEvent.click(screen.getByRole("radio", { name: /For later/ }));
    const close = screen.getByRole("button", { name: "Save & close" });
    fireEvent.click(close);
    fireEvent.click(close);
    await waitFor(() => expect(state.createProduct).toHaveBeenCalledTimes(1));
    expect(screen.getByRole("button", { name: "Saving…" })).toBeDisabled();
    release({ id: "p9", name: "Fries", isActive: true });
    expect(await screen.findByText(/All foods page Food saved and put on your menu in its group/)).toBeInTheDocument();
    expect(screen.getByText(/not live for customers yet/)).toBeInTheDocument();
    expect(state.publishMenu).not.toHaveBeenCalled();
  });

  it("existing food Save & new (For later) blanks with its group retained and note kept", async () => {
    const item = {
      id: "i1", menuId: "m1", sectionId: "s1", productId: "p1", productName: "Burger",
      productIsActive: true, displayOrder: 0, price: null, description: null,
      currency: "PKR", isAvailable: true, dineIn: true, takeaway: true,
      whatsAppOrdering: true, delivery: true, concurrencyStamp: "s1",
    };
    state.listMenusContainingProduct.mockResolvedValue([menu(true)]);
    state.getMenu.mockResolvedValue(detailFor(menu(true), [section("s1", "m1", "Burgers")], [item]));
    state.getProductDetail.mockResolvedValue({
      product: {
        id: "p1", name: "Burger", description: null, imageUrl: null, basePrice: 450,
        currency: "PKR", isActive: true, isDeal: false, dealComponents: [], prepNotes: null,
        concurrencyStamp: "x",
      },
      variants: [], modifierGroups: [],
    });
    state.updateProduct.mockResolvedValue({ id: "p1", name: "Burger", isActive: true });
    renderEditor("/app/menu/products/p1");
    await screen.findByRole("heading", { name: "Edit food" });
    // Already-live truth: For later cannot keep a private draft.
    fireEvent.click(screen.getByRole("radio", { name: /For later/ }));
    expect(screen.getByText(/Already-live menus still update/)).toBeInTheDocument();
    fireEvent.change(document.getElementById("pprice")!, { target: { value: "500" } });
    fireEvent.click(screen.getByRole("button", { name: "Save & new" }));
    expect(await screen.findByRole("heading", { name: "Add food" })).toBeInTheDocument();
    expect(await screen.findByText(/Food saved\. Customers see it now\./)).toBeInTheDocument();
    expect(document.getElementById("pname")).toHaveValue("");
    await waitFor(() => expect(document.getElementById("pgroup")).toHaveValue("s1"));
  });

  it("existing food Live now with no menu stays put and says customers do not see it", async () => {
    state.listMenusContainingProduct.mockResolvedValue([]);
    state.getProductDetail.mockResolvedValue({
      product: {
        id: "p1", name: "Burger", description: null, imageUrl: null, basePrice: 450,
        currency: "PKR", isActive: true, isDeal: false, dealComponents: [], prepNotes: null,
        concurrencyStamp: "x",
      },
      variants: [], modifierGroups: [],
    });
    state.updateProduct.mockResolvedValue({ id: "p1", name: "Burger", isActive: true });
    renderEditor("/app/menu/products/p1");
    await screen.findByRole("heading", { name: "Edit food" });
    fireEvent.click(screen.getByRole("button", { name: "Save live & close" }));
    await waitFor(() => expect(state.updateProduct).toHaveBeenCalled());
    expect(await screen.findByText(/not on a live menu yet, so customers do not see it/)).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Edit food" })).toBeInTheDocument();
  });

  it("per-menu wording can be edited in Where sold", async () => {
    const item = {
      id: "i1", menuId: "m1", sectionId: "s1", productId: "p1", productName: "Burger",
      productIsActive: true, displayOrder: 0, price: null, description: "Old wording",
      currency: "PKR", isAvailable: true, dineIn: true, takeaway: true,
      whatsAppOrdering: true, delivery: true, concurrencyStamp: "s1",
    };
    state.listMenusContainingProduct.mockResolvedValue([menu(true)]);
    state.getMenu.mockResolvedValue(detailFor(menu(true), [section("s1", "m1", "Burgers")], [item]));
    state.getProductDetail.mockResolvedValue({
      product: {
        id: "p1", name: "Burger", description: "Usual", imageUrl: null, basePrice: 450,
        currency: "PKR", isActive: true, isDeal: false, dealComponents: [],
        prepNotes: null, concurrencyStamp: "x",
      },
      variants: [], modifierGroups: [],
    });
    renderEditor("/app/menu/products/p1");
    await screen.findByRole("heading", { name: "Edit food" });
    fireEvent.click(screen.getByText("Where sold"));
    const input = await screen.findByLabelText(/Wording on Menu only/);
    expect(input).toHaveValue("Old wording");
    fireEvent.change(input, { target: { value: "Breakfast wording" } });
    fireEvent.click(screen.getByRole("button", { name: "Save wording for Menu" }));
    await waitFor(() =>
      expect(state.updateItem).toHaveBeenCalledWith(
        "m1", "i1", expect.objectContaining({ description: "Breakfast wording", sectionId: "s1" }),
      ),
    );
  });

  it("no Add existing food in the builder (owner 2026-12-31)", async () => {
    state.listAllMenus.mockResolvedValue([menu(true)]);
    state.getDefaultMenu.mockResolvedValue(menu(true));
    state.getMenu.mockResolvedValue(detailFor(menu(true), [section("s1", "m1", "Burgers")]));
    state.listAllProducts.mockResolvedValue([
      { id: "p7", name: "Fries", basePrice: 200, currency: "PKR", isActive: true, isDeal: false },
    ]);
    renderPage(<MenuBuilderPage />);
    await screen.findByRole("button", { name: "Add group" });
    expect(screen.queryByRole("button", { name: "Add existing food" })).toBeNull();
    expect(screen.queryByText(/Already added a food/)).toBeNull();
  });

  it("builder bulk ticks are unsaved work; no menu dropdown to switch away (single menu)", async () => {
    state.listAllMenus.mockResolvedValue([menu(true), menu2]);
    state.getDefaultMenu.mockResolvedValue(menu(true));
    state.getMenu.mockImplementation(async (id: string) =>
      id === "m2" ? detailFor(menu2) : detail(true));
    state.listAllProducts.mockResolvedValue([
      { id: "p1", name: "Burger", basePrice: 450, currency: "PKR", isActive: true, isDeal: false },
    ]);
    renderPage(<MenuBuilderPage />);
    fireEvent.click(await screen.findByText("Change many foods at once"));
    fireEvent.click(await screen.findByLabelText(/Tick Burger/));
    expect(screen.queryByLabelText(/Which menu/)).toBeNull();
  });
});

describe("preview size price truth", () => {
  it("headline follows the picked size, cheapest first", async () => {
    state.listMenusContainingProduct.mockResolvedValue([menu(true)]);
    state.getMenu.mockResolvedValue({
      menu: menu(true),
      sections: [{ id: "s1", menuId: "m1", name: "Burgers", displayOrder: 0, isActive: true }],
      items: [{
        id: "i1", menuId: "m1", sectionId: "s1", productId: "p1", productName: "Burger",
        productIsActive: true, displayOrder: 0, price: null, description: null,
        currency: "PKR", isAvailable: true, dineIn: true, takeaway: true,
        whatsAppOrdering: true, delivery: true, concurrencyStamp: "s1",
      }],
      branchIds: [],
    });
    state.getProductDetail.mockResolvedValue({
      product: {
        id: "p1", name: "Burger", description: null, imageUrl: null, basePrice: 450,
        currency: "PKR", isActive: true, isDeal: false, dealComponents: [],
        prepNotes: null, concurrencyStamp: "x",
      },
      variants: [
        { id: "v1", productId: "p1", name: "Full", price: 500, displayOrder: 0, isActive: true },
        { id: "v2", productId: "p1", name: "Half", price: 300, displayOrder: 1, isActive: true },
      ],
      modifierGroups: [],
    });
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={["/app/menu/products/p1"]}>
          <Routes>
            <Route path="/app/menu/products/:id" element={<ProductEditorPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    await screen.findByRole("heading", { name: "Edit food" });
    const fullRadios = await screen.findAllByRole("radio", { name: /Full/ });
    // Cheapest size prices the preview headline first.
    expect(screen.getAllByText(/Rs\.?\s*300/).length).toBeGreaterThan(0);
    fireEvent.click(fullRadios[0]!);
    await waitFor(() =>
      expect(screen.getAllByText(/Rs\.?\s*500/).length).toBeGreaterThan(1),
    );
  });
});

describe("single branch: no copy-the-menu UI (owner 2027-01-01)", () => {
  const branch = (id: string, name: string) => ({ id, name, status: "Active", isMain: id === "b1" });

  it("Import: 1 branch = foods-list backup wording, no menu picker; 2 branches = save a copy", async () => {
    state.listAllMenus.mockResolvedValue([menu(true)]);
    state.listBranchSummaries.mockResolvedValue([branch("b1", "Main Branch")]);
    const first = renderPage(<ImportPage />);
    expect(await screen.findByRole("heading", { name: "Download foods list (backup)" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Download foods list (backup)" })).toBeInTheDocument();
    expect(screen.queryByText(/save a copy/i)).toBeNull();
    expect(screen.queryByLabelText("Which menu?")).toBeNull();
    first.unmount();

    state.listBranchSummaries.mockResolvedValue([branch("b1", "Main Branch"), branch("b2", "City Branch")]);
    renderPage(<ImportPage />);
    expect(await screen.findByRole("heading", { name: "Save a copy of your menu" })).toBeInTheDocument();
    // Single menu: no menu picker at any branch count.
    expect(screen.queryByLabelText("Which menu?")).toBeNull();
  });

  it("Builder: 1 branch hides Copy this menu, backup download stays; 2 branches show copy", async () => {
    state.listAllMenus.mockResolvedValue([menu(true)]);
    state.getDefaultMenu.mockResolvedValue(menu(true));
    state.getMenu.mockResolvedValue(detail(true));
    state.listBranchSummaries.mockResolvedValue([branch("b1", "Main Branch")]);
    const first = renderPage(<MenuBuilderPage />);
    expect(await screen.findByRole("button", { name: "Download foods list (backup)" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /copy this menu/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /save a copy/i })).toBeNull();
    first.unmount();

    state.listBranchSummaries.mockResolvedValue([branch("b1", "Main Branch"), branch("b2", "City Branch")]);
    renderPage(<MenuBuilderPage />);
    expect(await screen.findByRole("button", { name: /copy this menu/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /save a copy of this menu/i })).toBeInTheDocument();
  });
});
