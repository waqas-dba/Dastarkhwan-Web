import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import NewOrderPage from "./NewOrderPage";
import { setTenantSession } from "@/lib/auth/session";

/** Q-05 review: the shell-global BranchSelector must not silently
 *  move a half-built staff order to another branch. Once food is
 *  chosen the page pins the branch it came from; a shell switch
 *  after that leaves branch, menu and lines where they were (the
 *  page's own branch select + warning is the only way across). */

const state = vi.hoisted(() => ({
  // The shell-global selection, mutated to simulate BranchSelector.
  shellBranchId: "b1" as string | null,
  menuCalls: [] as string[],
  created: [] as Record<string, unknown>[],
}));

vi.mock("@/lib/auth/useSession", () => ({
  usePermissions: () => ({
    can: (p: string) => p === "orders.create" || p === "store.view",
  }),
}));

vi.mock("@/lib/branch/BranchContext", () => ({
  useBranch: () => ({
    branches: [
      { branchId: "b1", name: "Main", status: "Active", isMain: true, accessLevel: "tenant", roles: [], permissions: [] },
      { branchId: "b2", name: "West", status: "Active", isMain: false, accessLevel: "tenant", roles: [], permissions: [] },
    ],
    selectedBranch: null,
    selectedBranchId: state.shellBranchId,
    selectBranch: (id: string | null) => {
      state.shellBranchId = id;
    },
    hasTenantWideAccess: true,
    isBranchOnly: false,
    isLoading: false,
    branchesUnavailable: false,
    refetch: vi.fn(),
  }),
}));

const branchDto = (id: string, name: string) => ({
  id,
  name,
  whatsAppOrderingEnabled: true,
  takeawayEnabled: true,
  cashOnDeliveryEnabled: true,
  cashAtCounterEnabled: true,
});

vi.mock("@/features/store-admin/api", () => ({
  storeApi: {
    listBranches: vi.fn(async () => ({
      items: [branchDto("b1", "Main"), branchDto("b2", "West")],
    })),
    getStore: vi.fn(async () => ({ id: "s1", discountApprovalThresholdPercent: null })),
  },
}));

vi.mock("@/features/catalog/api", () => ({
  catalogApi: {
    getPublishedMenu: vi.fn(async (branchId: string) => {
      state.menuCalls.push(branchId);
      return {
        items: [
          {
            id: `item-${branchId}`,
            menuId: "m1",
            productId: `p-${branchId}`,
            productName: branchId === "b1" ? "Burger" : "Pizza",
            productIsActive: true,
            displayOrder: 0,
            price: 500,
            resolvedPrice: 500,
            displayPrice: 500,
            hasVariants: false,
            currency: "PKR",
            isAvailable: true,
            dineIn: true,
            takeaway: true,
            whatsAppOrdering: true,
            delivery: true,
            staffVariants: [],
            staffModifierGroups: [],
          },
        ],
      };
    }),
  },
  staffMenuItems: (menu: { items: unknown[] }) => menu.items,
}));

vi.mock("./api", () => ({
  ordersApi: {
    create: vi.fn(async (payload: Record<string, unknown>) => {
      state.created.push(payload);
      return { id: "o1" };
    }),
  },
}));

vi.mock("@/features/delivery/api", () => ({
  deliveryApi: {
    getSettings: vi.fn(async () => ({ enabled: true })),
    check: vi.fn(async () => ({ isAvailable: true })),
  },
}));

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const tree = () => (
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <NewOrderPage />
      </MemoryRouter>
    </QueryClientProvider>
  );
  const view = render(tree());
  return { ...view, rerenderSame: () => view.rerender(tree()) };
}

beforeEach(() => {
  localStorage.clear();
  setTenantSession(null);
  state.shellBranchId = "b1";
  state.menuCalls = [];
  state.created = [];
});

describe("NewOrderPage branch pinning (Q-05)", () => {
  it("shell branch switch after adding food does not move the order", async () => {
    const { rerenderSame } = renderPage();
    // Main (shell-selected) menu; staff never touches the page's
    // own branch select — the bypass shape.
    expect(await screen.findByText("Burger")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Add/ }));
    fireEvent.click(await screen.findByRole("button", { name: /Add to order/ }));
    expect(await screen.findByText("Chosen food")).toBeTruthy();

    // Shell-global selector switches to West.
    state.shellBranchId = "b2";
    rerenderSame();

    // Branch stays Main, menu stays Main's, line stays, no warning
    // needed because nothing moved.
    const branchSelect = document.querySelector("#noBranch") as HTMLSelectElement;
    await waitFor(() => expect(branchSelect.value).toBe("b1"));
    // Burger in both the menu list and the chosen-food lines.
    expect(screen.getAllByText("Burger").length).toBeGreaterThanOrEqual(2);
    expect(screen.queryByText("Pizza")).toBeNull();
    expect(screen.queryByText(/will remove the/)).toBeNull();

    // Saving still posts to the pinned branch.
    fireEvent.change(document.querySelector("#noName") as Element, {
      target: { value: "Ali" },
    });
    fireEvent.change(document.querySelector("#noPhone") as Element, {
      target: { value: "03001234567" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save this order" }));
    await waitFor(() => expect(state.created).toHaveLength(1));
    expect(state.created[0]?.branchId).toBe("b1");
  });

  it("shell switch before any food still follows the shell", async () => {
    const { rerenderSame } = renderPage();
    expect(await screen.findByText("Burger")).toBeTruthy();
    state.shellBranchId = "b2";
    rerenderSame();
    expect(await screen.findByText("Pizza")).toBeTruthy();
    const branchSelect = document.querySelector("#noBranch") as HTMLSelectElement;
    expect(branchSelect.value).toBe("b2");
  });
});

describe("NewOrderPage resumability (D4g)", () => {
  it("restores picked food for the same account; customer fields stay blank", async () => {
    const payload = btoa(JSON.stringify({ tenant_id: "t1" }));
    setTenantSession({
      accessToken: `x.${payload}.y`,
      user: { id: "u1", email: "a@b.c", emailConfirmed: true },
    });
    localStorage.setItem(
      "dastarkhwan.form-draft.v1:staff-order:u1:t1",
      JSON.stringify({
        v: 1,
        savedAt: Date.now(),
        data: {
          branchId: "b1",
          channel: "1",
          orderType: "0",
          paymentIntent: "",
          // Sensitive fields a draft must never carry — sanitizer drops them.
          customerName: "Ali",
          customerPhone: "03001234567",
          lines: [
            {
              menuItemId: "item-b1", name: "Burger", variantId: null, variantName: null,
              modifierIds: [], modifierNames: [], quantity: 2, notes: "secret note",
              unitPrice: 500, dineIn: true, takeaway: true, whatsAppOrdering: true, delivery: true,
            },
          ],
        },
      }),
    );
    renderPage();
    expect(await screen.findByText(/food you picked is kept on this device/)).toBeTruthy();
    expect(screen.getByText(/Customer name, phone and/)).toBeTruthy();
    expect((document.querySelector("#noName") as HTMLInputElement).value).toBe("");
    expect((document.querySelector("#noPhone") as HTMLInputElement).value).toBe("");
    expect(screen.queryByText(/secret note/)).toBeNull();
    // Discard clears lines and the stored draft.
    fireEvent.click(screen.getByRole("button", { name: "Discard picked food" }));
    await waitFor(() =>
      expect(localStorage.getItem("dastarkhwan.form-draft.v1:staff-order:u1:t1")).toBeNull(),
    );
  });

  it("emptying the picked food clears the kept draft instead of resurrecting it", async () => {
    const payload = btoa(JSON.stringify({ tenant_id: "t1" }));
    setTenantSession({
      accessToken: `x.${payload}.y`,
      user: { id: "u1", email: "a@b.c", emailConfirmed: true },
    });
    renderPage();
    expect(await screen.findByText("Burger")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Add/ }));
    fireEvent.click(await screen.findByRole("button", { name: /Add to order/ }));
    await waitFor(() =>
      expect(localStorage.getItem("dastarkhwan.form-draft.v1:staff-order:u1:t1")).not.toBeNull(),
    );
    fireEvent.click(screen.getByRole("button", { name: "Less Burger" }));
    await waitFor(() =>
      expect(localStorage.getItem("dastarkhwan.form-draft.v1:staff-order:u1:t1")).toBeNull(),
    );
  });
});
