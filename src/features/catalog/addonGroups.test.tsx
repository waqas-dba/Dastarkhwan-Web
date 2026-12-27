import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import AddonGroupsPage from "./AddonGroupsPage";
import {
  addonGroupUsedByNames,
  filterAddonGroups,
  sharedGroupWarning,
} from "./menuLogic";
import type { ModifierGroupDto } from "./api";

const state = vi.hoisted(() => ({
  listModifierGroups: vi.fn(),
  listAllProducts: vi.fn(),
  deleteModifierGroupStore: vi.fn(),
  setModifierGroupProducts: vi.fn(),
  updateModifierGroupStore: vi.fn(),
}));

vi.mock("./api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./api")>();
  return {
    ...actual,
    catalogApi: {
      ...actual.catalogApi,
      listModifierGroups: state.listModifierGroups,
      listAllProducts: state.listAllProducts,
      deleteModifierGroupStore: state.deleteModifierGroupStore,
      setModifierGroupProducts: state.setModifierGroupProducts,
      updateModifierGroupStore: state.updateModifierGroupStore,
    },
    publishAffectedMenusForProducts: vi.fn(async () => ({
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
  assignedProducts: [
    { productId: "p1", productName: "Burger" },
    { productId: "p2", productName: "Zinger" },
  ],
  ...patch,
});

const foods = [
  { id: "p1", name: "Burger", basePrice: 450, currency: "PKR", isActive: true, concurrencyStamp: "x" },
  { id: "p2", name: "Zinger", basePrice: 550, currency: "PKR", isActive: true, concurrencyStamp: "x" },
  { id: "p3", name: "Fries", basePrice: 200, currency: "PKR", isActive: true, concurrencyStamp: "x" },
];

function renderPage(entry = "/app/menu/addons") {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[entry]}>
        <AddonGroupsPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  state.listModifierGroups.mockResolvedValue([
    group({}),
    group({
      id: "g2",
      name: "Extra cheese",
      isRequired: false,
      minSelections: 0,
      maxSelections: 2,
      displayOrder: 1,
      isActive: false,
      modifiers: [
        { id: "m3", groupId: "g2", name: "Cheese slice", priceDelta: 50, displayOrder: 0, isActive: true },
      ],
      assignedProducts: [],
    }),
  ]);
  state.listAllProducts.mockResolvedValue(foods);
  state.deleteModifierGroupStore.mockResolvedValue({});
  state.setModifierGroupProducts.mockResolvedValue({});
  state.updateModifierGroupStore.mockResolvedValue(group({}));
});

describe("shared group logic", () => {
  it("used-by names and the shared-edit warning name the other foods", () => {
    expect(addonGroupUsedByNames(group({}))).toEqual(["Burger", "Zinger"]);
    expect(sharedGroupWarning(group({}))).toMatch(/Burger, Zinger/);
    expect(sharedGroupWarning(group({}), "p1")).toMatch(/also used by: Zinger/);
    expect(sharedGroupWarning(group({ assignedProducts: [{ productId: "p1", productName: "Burger" }] }), "p1")).toBeNull();
    expect(sharedGroupWarning(group({ assignedProducts: [] }))).toBeNull();
  });

  it("search and filters find groups by name, choice and food", () => {
    // g2 needs its own choices: without the override it inherits the
    // fixture's Coke/Sprite modifiers, so a "coke" search rightly
    // matches both groups.
    const groups = [
      group({}),
      group({
        id: "g2",
        name: "Extra cheese",
        isActive: false,
        assignedProducts: [],
        modifiers: [
          { id: "m3", groupId: "g2", name: "Cheese slice", priceDelta: 50, displayOrder: 0, isActive: true },
        ],
      }),
    ];
    expect(filterAddonGroups(groups, "coke", "all").map((g) => g.id)).toEqual(["g1"]);
    expect(filterAddonGroups(groups, "zinger", "all").map((g) => g.id)).toEqual(["g1"]);
    expect(filterAddonGroups(groups, "", "off").map((g) => g.id)).toEqual(["g2"]);
    expect(filterAddonGroups(groups, "", "unused").map((g) => g.id)).toEqual(["g2"]);
    expect(filterAddonGroups(groups, "", "used").map((g) => g.id)).toEqual(["g1"]);
  });
});

describe("Extra choices screen", () => {
  it("lists groups with choices, used-by foods and plain actions", async () => {
    renderPage();
    expect(await screen.findByText("Drink choice")).toBeInTheDocument();
    expect(screen.getByText(/Used in 2 foods — changing it changes all 2: Burger, Zinger/)).toBeInTheDocument();
    expect(screen.getByText(/Coke free/)).toBeInTheDocument();
    expect(screen.getByText("Extra cheese")).toBeInTheDocument();
    expect(screen.getByText("Not used by any food yet")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Change" }).length).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: "Add extra choices" })).toBeInTheDocument();
  });

  it("new group never reads saved before it is actually saved", async () => {
    renderPage();
    await screen.findByText("Drink choice");
    fireEvent.click(screen.getByRole("button", { name: "Add extra choices" }));
    expect(await screen.findByRole("heading", { name: "Add extra choices" })).toBeInTheDocument();
    // Pristine, not yet persisted: no false "Group saved." claim.
    expect(screen.queryByText("Extra choices saved.")).toBeNull();
    expect(screen.queryByText(/Unsaved Extra choices changes/)).toBeNull();
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Sauce" } });
    expect(screen.getByText(/Unsaved Extra choices changes/)).toBeInTheDocument();
    expect(screen.queryByText("Extra choices saved.")).toBeNull();
  });

  it("Change shows the shared-edit warning listing the foods before saving", async () => {
    renderPage();
    await screen.findByText("Drink choice");
    fireEvent.click(screen.getAllByRole("button", { name: "Change" })[0] as HTMLElement);
    expect(
      await screen.findByText(/is used by: Burger, Zinger\. Changing it changes it for all of those foods/),
    ).toBeInTheDocument();
    expect(screen.getByText(/Which foods use these choices/)).toBeInTheDocument();
    // A persisted group with no edits truthfully reads saved.
    expect(screen.getByText("Extra choices saved.")).toBeInTheDocument();
  });

  it("delete asks first and lists every food that would lose the group", async () => {
    renderPage();
    await screen.findByText("Drink choice");
    fireEvent.click(screen.getByRole("button", { name: "Delete Drink choice" }));
    expect(await screen.findByText(/used by: Burger, Zinger/)).toBeInTheDocument();
    expect(screen.getByText(/Deleting removes it and all its choices from every one of those foods/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Yes, delete" }));
    await waitFor(() => expect(state.deleteModifierGroupStore).toHaveBeenCalledWith("g1"));
  });

  it("?group= opens that group on first load only, never reopens after close + refetch", async () => {
    renderPage("/app/menu/addons?group=g1");
    expect(await screen.findByRole("heading", { name: /Change “Drink choice”/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Go back" }));
    await waitFor(() =>
      expect(screen.queryByRole("heading", { name: /Change “Drink choice”/ })).not.toBeInTheDocument(),
    );
    // Save the other group: the refetch that follows must not
    // reopen the ?group= panel.
    fireEvent.click(screen.getAllByRole("button", { name: "Change" })[1] as HTMLElement);
    expect(await screen.findByRole("heading", { name: /Change “Extra cheese”/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Save extra choices" }));
    await waitFor(() => expect(state.updateModifierGroupStore).toHaveBeenCalled());
    await waitFor(() =>
      expect(screen.queryByRole("heading", { name: /Change “Extra cheese”/ })).not.toBeInTheDocument(),
    );
    expect(screen.queryByRole("heading", { name: /Change “Drink choice”/ })).not.toBeInTheDocument();
  });

  it("edit group: must-pick more than the choices that are on is refused plainly", async () => {
    state.listModifierGroups.mockResolvedValue([
      group({
        modifiers: [
          { id: "m1", groupId: "g1", name: "Coke", priceDelta: 0, displayOrder: 0, isActive: true },
          { id: "m2", groupId: "g1", name: "Sprite", priceDelta: 0, displayOrder: 1, isActive: false },
        ],
      }),
    ]);
    renderPage();
    await screen.findByText("Drink choice");
    fireEvent.click(screen.getByRole("button", { name: "Change" }));
    fireEvent.click(await screen.findByLabelText(/Pick exactly/));
    fireEvent.click(screen.getByRole("button", { name: "Save extra choices" }));
    expect(
      await screen.findByText(/must pick at least 2, but only 1 choice is on/),
    ).toBeInTheDocument();
    expect(state.updateModifierGroupStore).not.toHaveBeenCalled();
  });

  it("search narrows the list", async () => {
    renderPage();
    await screen.findByText("Drink choice");
    fireEvent.change(screen.getByLabelText("Find extra choices"), { target: { value: "cheese" } });
    await waitFor(() => expect(screen.queryByText("Drink choice")).toBeNull());
    expect(screen.getByText("Extra cheese")).toBeInTheDocument();
  });
});
