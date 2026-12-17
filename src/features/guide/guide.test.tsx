import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import StoreGuidePage from "./StoreGuidePage";

/**
 * Store Guide (Lane D): sections are permission-true like the nav, and
 * the Getting started ticks/links come from the real store/branch/menu/
 * plan reads through storeChecklist — never invented completion.
 */

const OWNER_TENANT = [
  "store.view",
  "store.manage",
  "catalog.view",
  "catalog.manage",
  "orders.view",
  "orders.update",
  "payments.confirm",
  "subscription.view",
  "tenants.members.read",
  "tenants.members.manage",
  "access.assignments.manage",
  "tables.manage",
];

const state = vi.hoisted(() => ({
  tenant: [] as string[],
  effective: [] as string[],
  store: null as Record<string, unknown> | null,
  branches: [] as Record<string, unknown>[],
  menuPublished: true,
  menuItems: 2,
  planStatus: "Active" as string,
}));

vi.mock("@/lib/auth/useSession", () => ({
  usePermissions: () => ({
    can: (p: string) => state.effective.includes(p),
    canTenant: (p: string) => state.tenant.includes(p),
    canInBranch: (p: string) => state.effective.includes(p),
    canAny: (ps: string[]) => ps.some((p) => state.effective.includes(p)),
    canAll: (ps: string[]) => ps.every((p) => state.effective.includes(p)),
    access: {
      isMember: true,
      isOwner: state.tenant.includes("store.manage"),
      permissions: state.tenant,
      roles: [],
      branches: [{ branchId: "b1", roles: [], permissions: state.effective }],
    },
    isLoading: false,
  }),
}));

vi.mock("@/lib/api/client", () => ({
  apiRequest: vi.fn(async (path: string) => {
    if (path === "/store") return state.store;
    if (path.startsWith("/store/branches?"))
      return {
        items: state.branches,
        totalCount: state.branches.length,
        branchCount: state.branches.length,
        branchLimit: 3,
        isUnlimited: false,
        isOverLimit: false,
      };
    if (path === "/catalog/menus/default")
      return { id: "m1", name: "Menu", isDefault: true, isPublished: state.menuPublished };
    if (path === "/catalog/menus/m1")
      return { id: "m1", items: Array.from({ length: state.menuItems }, (_, i) => ({ id: `i${i}` })) };
    if (path === "/subscription/current") return { status: state.planStatus };
    throw new Error(`unexpected ${path}`);
  }),
}));

function renderGuide() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <StoreGuidePage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  state.tenant = [...OWNER_TENANT];
  state.effective = [...OWNER_TENANT];
  state.store = {
    id: "s1",
    name: "Test Foods",
    slug: "test-foods",
    phone: "0300 1234567",
    whatsAppNumber: null,
    isPublic: false,
    status: "Draft",
    businessType: null,
    taxRatePercent: 0,
    serviceChargeRatePercent: 0,
  };
  state.branches = [{ id: "b1", name: "Main", code: "main", isMain: true, status: "Active" }];
  state.menuPublished = true;
  state.menuItems = 2;
  state.planStatus = "Active";
});

describe("StoreGuidePage", () => {
  it("owner sees every section, with real checklist progress and fix links", async () => {
    renderGuide();
    for (const title of [
      "Getting started",
      "Adding food",
      "Make a deal",
      "Managing orders",
      "Managing employees",
      "Managing branches",
    ]) {
      expect(await screen.findByText(title)).toBeInTheDocument();
    }
    // 5 of 6 done: only "customers can see my shop online" (isPublic
    // false) is missing — the tick count comes from the saved data.
    // (No business-type item: not required, never blocks — 2026-12-13.)
    expect(await screen.findByText(/5 of 6 done/)).toBeInTheDocument();
    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "5");
    const fix = screen.getByRole("link", { name: /Turn on in Details & pictures/ });
    expect(fix).toHaveAttribute("href", "/app/store?tab=details");
    // Deep links into the real screens.
    expect(screen.getByRole("link", { name: /Open Manage employees/ })).toHaveAttribute(
      "href",
      "/app/team",
    );
    expect(screen.getAllByRole("link", { name: /Open Menu builder/ }).length).toBeGreaterThan(0);
    expect(screen.getByRole("link", { name: /Open Orders/ })).toHaveAttribute("href", "/app/orders");
    expect(screen.getByRole("link", { name: /Open Branches/ })).toHaveAttribute(
      "href",
      "/app/store/branches",
    );
    // Optional steps are plain links with no completion claim.
    expect(screen.getByText(/you can skip these/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Tables & QR codes/ })).toHaveAttribute(
      "href",
      "/app/store?tab=tables-qr",
    );
  });

  it("never claims the menu step done when the menu is not published", async () => {
    state.menuPublished = false;
    renderGuide();
    expect(await screen.findByText(/4 of 6 done/)).toBeInTheDocument();
    expect(screen.getByText("Menu published with at least one food item")).toBeInTheDocument();
    // findBy: while the menu read is in flight the step is honestly
    // "could not check yet"; it settles to the fix link once read.
    expect(await screen.findByRole("link", { name: /Go to menu/ })).toHaveAttribute(
      "href",
      "/app/menu/builder",
    );
  });

  it("branch-only staff see only their sections — no setup, menu or team guide", async () => {
    state.tenant = [];
    state.effective = ["orders.view", "kitchen.view", "store.view", "catalog.view"];
    renderGuide();
    expect(await screen.findByText("Managing orders")).toBeInTheDocument();
    expect(screen.getByText("Managing branches")).toBeInTheDocument();
    expect(screen.queryByText("Getting started")).not.toBeInTheDocument();
    expect(screen.queryByText("Adding food")).not.toBeInTheDocument();
    expect(screen.queryByText("Make a deal")).not.toBeInTheDocument();
    expect(screen.queryByText("Managing employees")).not.toBeInTheDocument();
    // Branch view-only: no "add a branch" instruction, and no
    // finish-setup / open-the-branch steps either.
    expect(screen.queryByText(/Add a branch.*for a new place/)).not.toBeInTheDocument();
    expect(screen.queryByText(/finish its setup/)).not.toBeInTheDocument();
    expect(screen.queryByText(/then open the branch/)).not.toBeInTheDocument();
    expect(screen.getByText(/Open a branch to see it/)).toBeInTheDocument();
    // orders.view without orders.update: no Accept/Refuse/Complete or
    // cash-collecting promise.
    expect(screen.queryByText(/Accept order.*Refuse order/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Complete order/)).not.toBeInTheDocument();
    expect(screen.queryByText(/collect the cash/i)).not.toBeInTheDocument();
    expect(screen.getByText(/You can see orders, but not answer them/)).toBeInTheDocument();
  });

  it("kitchen-only staff get the kitchen variant of the orders guide", async () => {
    state.tenant = [];
    state.effective = ["kitchen.view"];
    renderGuide();
    expect(await screen.findByText("Managing orders")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Open Kitchen/ })).toHaveAttribute("href", "/app/kitchen");
    expect(screen.queryByRole("link", { name: /Open Orders/ })).not.toBeInTheDocument();
    // No order alerts without orders.view, so no sound step either (B8).
    expect(screen.queryByText(/Turn on the new order sound/)).not.toBeInTheDocument();
  });

  it("order-alert receivers are taught the sound setting and its hidden-tab limit (B8/UX-019)", async () => {
    state.tenant = [];
    state.effective = ["orders.view"];
    renderGuide();
    expect(await screen.findByText(/Turn on the new order sound/)).toBeInTheDocument();
    expect(screen.getByText(/only while Dastarkhwan is open and showing/)).toBeInTheDocument();
    expect(screen.getByText(/phone is locked, there is no sound/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Open Settings/ })).toHaveAttribute(
      "href",
      "/app/settings",
    );
  });

  it("a person with no assigned sections gets a plain explanation, not an empty page", async () => {
    state.tenant = [];
    state.effective = [];
    renderGuide();
    expect(await screen.findByText(/none of them are assigned to you yet/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Back to Home/ })).toHaveAttribute("href", "/app");
  });

  it("menu/plan steps are unknown (not omitted) without catalog/subscription permission — never false-complete", async () => {
    state.tenant = ["store.view", "store.manage"];
    state.effective = ["store.view", "store.manage"];
    (state.store as Record<string, unknown>).isPublic = true;
    renderGuide();
    // Everything readable is done, but menu + plan cannot be checked:
    // 4 of 6, no "everything done", both steps listed as unknown with
    // no fix link into screens this job cannot open.
    expect(await screen.findByText(/4 of 6 done/)).toBeInTheDocument();
    expect(screen.queryByText(/Everything on this list is done/)).not.toBeInTheDocument();
    expect(screen.getByText("Menu published with at least one food item")).toBeInTheDocument();
    expect(screen.getByText("Plan active (trial or paid)")).toBeInTheDocument();
    expect(screen.getAllByText("Could not check yet")).toHaveLength(2);
    expect(screen.queryByRole("link", { name: /Go to menu/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /See plans/ })).not.toBeInTheDocument();
  });

  it("publish copy is truthful: live menus update straight away, only draft/offline needs Put live now", async () => {
    renderGuide();
    expect(await screen.findByText(/already live, customers see the change straight away/)).toBeInTheDocument();
    expect(screen.getByText(/already live, customers can order the deal straight away/)).toBeInTheDocument();
    expect(screen.queryByText(/only after you put it live/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Save, then put the menu live/)).not.toBeInTheDocument();
  });

  it("team read-only access gets no Add-employee flow steps", async () => {
    state.tenant = ["tenants.members.read"];
    state.effective = ["tenants.members.read"];
    renderGuide();
    expect(await screen.findByText("Managing employees")).toBeInTheDocument();
    expect(screen.queryByText(/Add employee.*write their details/)).not.toBeInTheDocument();
    expect(screen.queryByText(/activation link/)).not.toBeInTheDocument();
    expect(screen.getByText(/Adding people is not part of your job/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Open Manage employees/ })).toHaveAttribute("href", "/app/team");
  });

  it("a branch manager (assignments.manage in branch scope) does get the Add-employee steps", async () => {
    state.tenant = [];
    state.effective = ["access.assignments.read", "access.assignments.manage"];
    renderGuide();
    expect(await screen.findByText(/Add employee.*write their details/)).toBeInTheDocument();
  });

  it("deal guide teaches real Deals with honest savings", async () => {
    renderGuide();
    expect(await screen.findByText(/only\s+shows “Save Rs\./)).toBeInTheDocument();
    expect(screen.getAllByText(/Add deal/).length).toBeGreaterThan(0);
    expect(screen.queryByText(/no separate “Deals” button/)).not.toBeInTheDocument();
  });
});
