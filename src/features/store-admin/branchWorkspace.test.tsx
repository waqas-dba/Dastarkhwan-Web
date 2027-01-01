import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { MemoryRouter, Routes, Route, useLocation, createMemoryRouter, RouterProvider } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import BranchDetailPage from "./BranchDetailPage";
import OrdersPaymentsPage from "./OrdersPaymentsPage";
import TablesQrPage from "./TablesQrPage";
import { DeliverySettings } from "@/features/delivery/DeliverySettings";
import {
  BRANCH_SECTIONS,
  BRANCH_TABS,
  editedVsWorking,
  isSameBranchWorkspaceUrl,
  resolveBranchSection,
  visibleBranchTabs,
} from "./branchTabs";
import { storeTabRedirect } from "./storeTabs";
import { resolvePickerBranchId, useSyncedBranchPicker } from "@/lib/branch/branchPicker";

/**
 * B3 branch workspace (UX-012/029/031): tab map, redirect matrix, role
 * matrix, edited-vs-working indicator, picker agreement, dirty guard.
 */
// jsdom AbortSignal vs undici Request (data router in tests).
const OriginalRequest = globalThis.Request;
globalThis.Request = class extends OriginalRequest {
  constructor(input: RequestInfo | URL, init?: RequestInit) {
    super(input, { ...init, signal: undefined });
  }
} as typeof Request;

const fx = vi.hoisted(() => ({
  perms: [] as string[],
  tenantPerms: [] as string[],
  // Permissions held per branch (branch roles). canInBranch must
  // respect the branch named: tenant set ∪ THAT branch's set only —
  // a permission held in another branch never counts here.
  branchPerms: {} as Record<string, string[]>,
  hasTenantWideAccess: true,
  working: null as { branchId: string; name: string } | null,
  selectBranch: vi.fn(),
}));

vi.mock("@/lib/auth/useSession", () => ({
  useHasTenantScope: () => true,
  usePermissions: () => ({
    can: (p: string) => fx.perms.includes(p),
    canTenant: (p: string) => fx.tenantPerms.includes(p),
    canInBranch: (p: string, branchId?: string | null) =>
      fx.tenantPerms.includes(p) ||
      (fx.branchPerms[branchId ?? fx.working?.branchId ?? ""] ?? []).includes(p),
    isLoading: false,
    canAny: () => true,
    canAll: () => true,
  }),
  useCurrentTenant: () => ({ tenantId: "t1" }),
}));

vi.mock("@/lib/branch/BranchContext", () => ({
  useBranch: () => ({
    branches: [
      { branchId: "b1", name: "Main", status: "Active", isMain: true },
      { branchId: "b2", name: "Second", status: "Active", isMain: false },
    ],
    selectedBranch: fx.working,
    selectedBranchId: fx.working?.branchId ?? null,
    selectBranch: fx.selectBranch,
    hasTenantWideAccess: fx.hasTenantWideAccess,
    isBranchOnly: !fx.hasTenantWideAccess,
    isLoading: false,
    branchesUnavailable: false,
    refetch: () => undefined,
  }),
}));

const branchDto = {
  id: "b1",
  name: "Main",
  code: "main",
  isMain: true,
  phone: "+923001234567",
  whatsAppNumber: "+923001234567",
  email: null,
  address: { province: "AJK", district: "Mirpur", city: "Mirpur", street: "Main Road" },
  latitude: 33.7,
  longitude: 73.0,
  timezone: "Asia/Karachi",
  dineInEnabled: true,
  takeawayEnabled: true,
  whatsAppOrderingEnabled: true,
  status: 1,
  cashAtCounterEnabled: true,
  cashOnDeliveryEnabled: true,
  manualTransferEnabled: false,
  tableSessionLifetimeHours: 12,
};

vi.mock("@/lib/api/client", () => ({
  apiRequest: vi.fn(async (path: string) => {
    if (path === "/feature-flags/evaluated")
      return { tenantId: "t1", environment: "Production", generation: 1, flags: { "printing.enabled": true } };
    if (path === "/store")
      return {
        id: "s1", name: "Shop", slug: "shop", phone: "+923001234567",
        isPublic: true, status: 1, taxRatePercent: 0, serviceChargeRatePercent: 0,
        discountApprovalThresholdPercent: null, defaultCurrency: "PKR",
      };
    if (path.startsWith("/store/branches?")) return { items: [branchDto, { ...branchDto, id: "b2", name: "Second", code: "second", isMain: false, cashAtCounterEnabled: true, cashOnDeliveryEnabled: false, tableSessionLifetimeHours: 24 }], totalCount: 2 };
    if (path === "/store/branches/b1") return branchDto;
    if (path === "/store/branches/b1/hours")
      return { timezone: "Asia/Karachi", weekly: [{ day: 1, intervals: [{ opensAt: "09:00:00", closesAt: "23:00:00" }] }], specialDates: [] };
    if (path === "/delivery/branches/b1/settings")
      return { branchId: "b1", enabled: true, deliveryFeeAmount: 150, deliveryRadiusKm: 5, deliveryAreaType: "radius", deliveryPolygon: null, branchLatitude: 33.7, branchLongitude: 73.0, zones: [] };
    if (path === "/delivery/branches/b2/settings")
      return { branchId: "b2", enabled: false, deliveryFeeAmount: 300, deliveryRadiusKm: 5, deliveryAreaType: "radius", deliveryPolygon: null, branchLatitude: 33.7, branchLongitude: 73.0, zones: [] };
    if (/^\/delivery\/branches\/b[12]\/zones$/.test(path))
      return { branchId: "b1", zones: [], allowance: { configured: true, unlimited: false, limit: 2, used: 0, overLimit: false }, maxPolygonPoints: 100, maxZoneRadiusMeters: 5000 };
    if (/^\/store\/branches\/b[12]\/(sections|tables)$/.test(path)) return [];
    if (/^\/store\/branches\/b[12]\/dine-in-verification$/.test(path))
      return { branchId: "b1", areaMode: "disabled", policy: "qr_only", centerLatitude: null, centerLongitude: null, radiusMeters: null, polygon: null, maxAccuracyMeters: 100 };
    if (/^\/printing\/branches\/b[12]\/settings$/.test(path))
      return { branchId: "b1", receiptPrintingEnabled: true, kitchenPrintingEnabled: true, showLogoOnReceipt: true, receiptFooterText: null };
    if (/^\/store\/branches\/b[12]\/qr$/.test(path)) return {};
    if (path === "/store/qr") return {};
    if (path.startsWith("/subscription"))
      return { entitlements: [
        { featureKey: "ordering.takeaway", booleanValue: true },
        { featureKey: "ordering.delivery", booleanValue: true },
        { featureKey: "ordering.dine_in", booleanValue: true },
        { featureKey: "ordering.whatsapp", booleanValue: true },
      ] };
    throw new Error(`unexpected ${path}`);
  }),
}));

function LocationProbe() {
  const location = useLocation();
  return <p data-testid="path">{location.pathname}</p>;
}

function renderBranch(entry: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[entry]}>
        <Routes>
          <Route path="/app/store/branches/:branchId/:section?" element={<><BranchDetailPage /><LocationProbe /></>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const OWNER_PERMS = ["store.view", "store.manage", "tables.manage", "access.assignments.read", "orders.view"];

beforeEach(() => {
  fx.perms = [...OWNER_PERMS];
  fx.tenantPerms = ["store.manage", "access.assignments.read"];
  fx.branchPerms = {};
  fx.hasTenantWideAccess = true;
  fx.working = { branchId: "b1", name: "Main" };
  fx.selectBranch.mockClear();
});

describe("branch section/part map + role matrix (unchanged)", () => {
  it("owner sees every branch setting as a part, in workspace order", () => {
    const tabs = visibleBranchTabs({ canManageShop: true, canManageBranch: true, canManageTables: true, canSeePeople: true, canManagePrinters: true });
    expect(tabs.map((t) => t.key)).toEqual([
      "basics", "address", "hours", "ways-to-order",
      "delivery", "orders-payments", "tables-qr", "printers", "people",
    ]);
    expect(BRANCH_TABS).toHaveLength(9);
    expect(BRANCH_SECTIONS.map((sec) => [sec.label, sec.parts])).toEqual([
      ["Details", ["basics", "address", "hours"]],
      ["Ordering", ["ways-to-order", "delivery", "orders-payments", "tables-qr"]],
      ["Team & equipment", ["people", "printers"]],
    ]);
  });

  it("branch manager (branches.manage here, no whole-shop store.manage): delivery+tables tabs, NO payment tab (SM-06/N-3)", () => {
    const keys = visibleBranchTabs({ canManageShop: false, canManageBranch: true, canManageTables: true, canSeePeople: true, canManagePrinters: true }).map((t) => t.key);
    expect(keys).toContain("tables-qr");
    expect(keys).toContain("delivery");
    expect(keys).not.toContain("orders-payments");
    expect(keys).toContain("people");
    // branches.manage in this branch opens Printers (write gate).
    expect(keys).toContain("printers");
  });

  it("staff (store.view only): read tabs only, no people/delivery/payment/tables", () => {
    const keys = visibleBranchTabs({ canManageShop: false, canManageBranch: false, canManageTables: false, canSeePeople: false, canManagePrinters: false }).map((t) => t.key);
    expect(keys).toEqual(["basics", "address", "hours", "ways-to-order"]);
  });
});

describe("redirect matrix", () => {
  const all = BRANCH_TABS.map((t) => t.key);
  it("old tab names land on their section, anchored to the part", () => {
    expect(resolveBranchSection("b1", "payment", all)).toEqual({ redirect: "/app/store/branches/b1/ordering#part-orders-payments" });
    expect(resolveBranchSection("b1", "qr", all)).toEqual({ redirect: "/app/store/branches/b1/ordering#part-tables-qr" });
    expect(resolveBranchSection("b1", "tables", all)).toEqual({ redirect: "/app/store/branches/b1/ordering#part-tables-qr" });
    expect(resolveBranchSection("b1", "employees", all)).toEqual({ redirect: "/app/store/branches/b1/team-equipment#part-people" });
    expect(resolveBranchSection("b1", "overview", all)).toEqual({ redirect: "/app/store/branches/b1/details#part-basics" });
    expect(resolveBranchSection("b1", "hours", all)).toEqual({ redirect: "/app/store/branches/b1/details#part-hours" });
    expect(resolveBranchSection("b1", "delivery", all)).toEqual({ redirect: "/app/store/branches/b1/ordering#part-delivery" });
  });

  it("known sections stay; unknown or hidden parts land on Details, never a dead end", () => {
    expect(resolveBranchSection("b1", "ordering", all)).toEqual({ section: "ordering" });
    expect(resolveBranchSection("b1", "details", all)).toEqual({ section: "details" });
    expect(resolveBranchSection("b1", undefined, all)).toEqual({ section: "details" });
    expect(resolveBranchSection("b1", "nope", all)).toEqual({ redirect: "/app/store/branches/b1/details" });
    expect(resolveBranchSection("b1", "delivery", ["basics"])).toEqual({ redirect: "/app/store/branches/b1/details" });
    // Team & equipment with neither part permitted is hidden entirely.
    expect(resolveBranchSection("b1", "team-equipment", ["basics", "ways-to-order"]))
      .toEqual({ redirect: "/app/store/branches/b1/details" });
  });

  it("old standalone routes still redirect to the Shop tab, branchId preserved (guard-safe)", () => {
    expect(storeTabRedirect("/app/store/orders-payments", "?branchId=b1")).toBe("/app/store?tab=tax");
    expect(storeTabRedirect("/app/store/tables-qr", "?branchId=b2")).toBe("/app/store?tab=tables-qr&branchId=b2");
    expect(storeTabRedirect("/app/store/branches/b1/delivery", "")).toBeNull();
  });
});

describe("picker agreement + edited-vs-working derivation", () => {
  const options = [
    { id: "b1", name: "Main", isMain: true },
    { id: "b2", name: "Second" },
  ];
  it("deep link wins, then working branch, then main — same source for all three pickers", () => {
    expect(resolvePickerBranchId("b2", "b1", options)).toBe("b2");
    expect(resolvePickerBranchId(null, "b2", options)).toBe("b2");
    expect(resolvePickerBranchId(null, null, options)).toBe("b1");
    expect(resolvePickerBranchId("gone", "b2", options)).toBe("b2");
    expect(resolvePickerBranchId("gone", "gone", options)).toBe("b1");
  });

  it("edited vs working: same / all-branches / different", () => {
    expect(editedVsWorking({ id: "b1", name: "Main" }, { id: "b1", name: "Main" }).kind).toBe("same");
    expect(editedVsWorking({ id: "b1", name: "Main" }, null).kind).toBe("all-branches");
    expect(editedVsWorking({ id: "b1", name: "Main" }, { id: "b2", name: "Second" })).toEqual({
      kind: "different", editedName: "Main", workingName: "Second",
    });
  });
});

describe("picker agreement component (same hook in all three pickers)", () => {
  it("deep-link branchId syncs shell working branch; picking updates both", async () => {
    fx.working = { branchId: "b1", name: "Main" };
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={["/app/store?tab=orders-payments&branchId=b2"]}>
          <OrdersPaymentsPage embedded />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    const picker = await screen.findByLabelText(/Editing branch/i);
    expect((picker as HTMLSelectElement).value).toBe("b2");
    expect(fx.selectBranch).toHaveBeenCalledWith("b2");
    fireEvent.change(picker, { target: { value: "b1" } });
    expect(fx.selectBranch).toHaveBeenCalledWith("b1");
  });
});

describe("branch workspace component", () => {
  it("edited ≠ working: plain banner + switch action; editing branch always named", async () => {
    fx.working = { branchId: "b2", name: "Second" };
    renderBranch("/app/store/branches/b1/basics");
    expect(await screen.findByText(/Editing branch: Main only/)).toBeInTheDocument();
    expect(screen.getByText(/Working branch:/)).toBeInTheDocument();
    expect(screen.getByText(/orders and kitchen still show Second/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Work in Main instead/i }));
    expect(fx.selectBranch).toHaveBeenCalledWith("b1");
  });

  it("edited = working: no divergence banner", async () => {
    renderBranch("/app/store/branches/b1/basics");
    await screen.findByText(/Editing branch: Main only/);
    expect(screen.queryByRole("button", { name: /Work in Main instead/i })).toBeNull();
    expect(screen.queryByText(/orders and kitchen still show/)).toBeNull();
  });

  it("dirty guard: switching section warns, keeps edits, section shows unsaved marker", async () => {
    renderBranch("/app/store/branches/b1/basics");
    const name = await screen.findByLabelText(/Branch name/i);
    // Hours part stacks in the same Details section — no switch needed.
    expect(await screen.findByText(/Hours use .* time/i)).toBeInTheDocument();
    fireEvent.change(name, { target: { value: "Main renamed" } });
    expect(screen.getByRole("tab", { name: /Details.*unsaved/i })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: /^Ordering/ }));
    expect(await screen.findByText(/You have unsaved changes here/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Switch section — keep my changes/i }));
    expect(await screen.findByText(/Choose how customers can order/i)).toBeInTheDocument();
    expect(screen.getByTestId("path").textContent).toBe("/app/store/branches/b1/ordering");
    // Back to Details: the unsaved edit survived.
    fireEvent.click(screen.getByRole("tab", { name: /Details/i }));
    expect((await screen.findByLabelText(/Branch name/i) as HTMLInputElement).value).toBe("Main renamed");
  });

  it("alias deep link /payment lands in Ordering Payment ways part, branch fixed", async () => {
    renderBranch("/app/store/branches/b1/payment");
    expect(await screen.findByText(/Cash at the counter and cash on delivery, per branch/i, {}, { timeout: 8000 })).toBeInTheDocument();
    expect(screen.getByTestId("path").textContent).toBe("/app/store/branches/b1/ordering");
    expect(screen.queryByLabelText(/Editing branch/i)).toBeNull();
    // Whole-shop tax is NOT here any more — it lives in Settings.
    expect(screen.queryByText(/This changes your whole shop/i)).toBeNull();
    expect(screen.queryByLabelText(/Tax percent/i)).toBeNull();
    expect(screen.getByText(/Editing branch: Main only/i)).toBeInTheDocument();
  });

  it("staff direct URL to a hidden part lands on Details; hidden parts/sections not rendered", async () => {
    fx.perms = ["store.view", "orders.view"];
    fx.tenantPerms = [];
    renderBranch("/app/store/branches/b1/delivery");
    expect(await screen.findByLabelText(/Branch name/i)).toBeInTheDocument();
    expect(screen.getByTestId("path").textContent).toBe("/app/store/branches/b1/details");
    // Staff sections: Details + Ordering (Ways to order read) only.
    expect(screen.getAllByRole("tab").map((t) => t.getAttribute("aria-label") ?? t.textContent)).toEqual(["Details", "Ordering"]);
    fireEvent.click(screen.getByRole("tab", { name: /^Ordering/ }));
    expect(screen.queryByRole("heading", { name: /^Delivery areas/ })).toBeNull();
    expect(screen.queryByRole("heading", { name: /^Payment ways/ })).toBeNull();
    expect(screen.queryByRole("heading", { name: /^Tables & QR codes/ })).toBeNull();
    expect(screen.queryByRole("heading", { name: /Team at this branch/ })).toBeNull();
  });

  it("address part names all four map places with links to their homes", async () => {
    renderBranch("/app/store/branches/b1/address");
    expect(await screen.findByText("Branch pin")).toBeInTheDocument();
    expect(screen.getByText("Building area (whole shop)")).toBeInTheDocument();
    expect(screen.getAllByText("Delivery areas").length).toBeGreaterThan(0);
    expect(screen.getByText("Dine-in check (table guests)")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open building area" }).getAttribute("href")).toBe("/app/store?tab=boundary");
    expect(screen.getByRole("link", { name: "Open delivery settings" }).getAttribute("href")).toBe("/app/store?tab=delivery&branchId=b1");
    expect(screen.getByRole("link", { name: "Open dine-in check" }).getAttribute("href")).toBe("/app/store?tab=tables-qr&branchId=b1");
  });
});

describe("fix cycle 1: dirty guard + picker switch protection", () => {
  it("same-branch section URLs are exempt from the leave blocker; other URLs are not", () => {
    expect(isSameBranchWorkspaceUrl("b1", "/app/store/branches/b1/hours")).toBe(true);
    expect(isSameBranchWorkspaceUrl("b1", "/app/store/branches/b1")).toBe(true);
    expect(isSameBranchWorkspaceUrl("b1", "/app/store/branches/b2/basics")).toBe(false);
    expect(isSameBranchWorkspaceUrl("b1", "/app/store/branches")).toBe(false);
    expect(isSameBranchWorkspaceUrl("b1", "/app/orders")).toBe(false);
  });

  it("data router: dirty section switch shows ONLY the switch-section confirm, never leave-without-saving", { timeout: 20000 }, async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const router = createMemoryRouter(
      [
        { path: "/app/store/branches/:branchId/:section?", element: <><BranchDetailPage /><LocationProbe /></> },
        { path: "/app/store", element: <p>All branches list</p> },
      ],
      { initialEntries: ["/app/store/branches/b1/basics"] },
    );
    render(
      <QueryClientProvider client={qc}>
        <RouterProvider router={router} />
      </QueryClientProvider>,
    );
    const name = await screen.findByLabelText(/Branch name/i);
    fireEvent.change(name, { target: { value: "Main renamed" } });
    fireEvent.click(screen.getByRole("tab", { name: /^Ordering/ }));
    expect(await screen.findByText(/You have unsaved changes here/i)).toBeInTheDocument();
    expect(screen.queryByText(/Leave without saving/i)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Switch section — keep my changes/i }));
    expect(await screen.findByText(/Choose how customers can order/i, {}, { timeout: 8000 })).toBeInTheDocument();
    expect(screen.queryByText(/Leave without saving/i)).toBeNull();
    expect(screen.getByTestId("path").textContent).toBe("/app/store/branches/b1/ordering");
    // Leaving the branch while still dirty DOES block.
    fireEvent.click(screen.getByRole("link", { name: /Back to Branches/i }));
    expect(await screen.findByText(/Leave without saving/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Yes, leave/i }));
    expect(await screen.findByText("All branches list")).toBeInTheDocument();
  });

  it("payment ways dirty: picker switch held; confirmed switch shows branch B saved toggles, not A's", async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={["/app/store?tab=orders-payments&branchId=b1"]}>
          <OrdersPaymentsPage embedded />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    const counter = await screen.findByRole("switch", { name: /Cash at the counter/i });
    fireEvent.click(counter); // A: counter off (unsaved), delivery on
    const picker = screen.getByLabelText(/Editing branch/i) as HTMLSelectElement;
    fireEvent.click(picker);
    fireEvent.click(screen.getByRole("option", { name: /Second/ }));
    expect(await screen.findByText(/Switch branch without saving/i)).toBeInTheDocument();
    expect(screen.getByText(/unsaved payment ways for Main/i)).toBeInTheDocument();
    expect(picker.value).toBe("b1");
    fireEvent.click(screen.getByRole("button", { name: /Switch — lose my changes/i }));
    // B saved: counter on, delivery off — A's unsaved toggles are gone.
    const counterB = await screen.findByRole("switch", { name: /Cash at the counter/i });
    expect(counterB.getAttribute("aria-checked")).toBe("true");
    expect(screen.getByRole("switch", { name: /Cash when the order arrives/i }).getAttribute("aria-checked")).toBe("false");
    expect((screen.getByLabelText(/Editing branch/i) as HTMLSelectElement).value).toBe("b2");
  });

  it("delivery fee dirty: picker switch held, fee kept on cancel", async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={["/app/delivery?tab=settings&branchId=b1"]}>
          <DeliverySettings />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    const fee = await screen.findByLabelText(/Delivery fee/i);
    fireEvent.change(fee, { target: { value: "999" } });
    const picker = screen.getByLabelText(/Editing branch/i) as HTMLSelectElement;
    fireEvent.click(picker);
    fireEvent.click(screen.getByRole("option", { name: /Second/ }));
    expect(await screen.findByText(/Switch branch without saving/i)).toBeInTheDocument();
    expect(picker.value).toBe("b1");
    fireEvent.click(screen.getByRole("button", { name: /Go back/i }));
    expect((screen.getByLabelText(/Delivery fee/i) as HTMLInputElement).value).toBe("999");
  });

  it("tables lifetime dirty: picker switch held, lifetime kept on cancel", async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={["/app/store?tab=tables-qr&branchId=b1"]}>
          <TablesQrPage embedded />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    const lifetime = await screen.findByLabelText(/How long a table stays open/i);
    fireEvent.change(lifetime, { target: { value: "48" } });
    const picker = screen.getByLabelText(/Editing branch/i) as HTMLSelectElement;
    fireEvent.click(picker);
    fireEvent.click(screen.getByRole("option", { name: /Second/ }));
    expect(await screen.findByText(/Switch branch without saving/i)).toBeInTheDocument();
    expect(picker.value).toBe("b1");
    fireEvent.click(screen.getByRole("button", { name: /Go back/i }));
    expect((screen.getByLabelText(/How long a table stays open/i) as HTMLInputElement).value).toBe("48");
  });

  it("shell switch while dirty: reverted and held behind confirm; editing branch frozen", async () => {
    function Probe() {
      const picker = useSyncedBranchPicker(
        [
          { id: "b1", name: "Main", isMain: true },
          { id: "b2", name: "Second" },
        ],
        undefined,
        undefined,
        { dirty: true, dirtyLabel: "delivery settings" },
      );
      return (
        <div>
          <p data-testid="editing">{picker.branchId}</p>
          {picker.switchDialog}
        </div>
      );
    }
    fx.working = { branchId: "b1", name: "Main" };
    fx.selectBranch.mockImplementation((id: string | null) => {
      fx.working = id ? { branchId: id, name: id === "b1" ? "Main" : "Second" } : null;
    });
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const makeUi = () => (
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={["/app/delivery?tab=settings"]}>
          <Probe />
        </MemoryRouter>
      </QueryClientProvider>
    );
    const { rerender } = render(makeUi());
    expect(screen.getByTestId("editing").textContent).toBe("b1");
    // Shell switcher moves to Second while the form is dirty.
    fx.working = { branchId: "b2", name: "Second" };
    rerender(makeUi());
    expect(await screen.findByText(/Switch branch without saving/i)).toBeInTheDocument();
    expect(screen.getByTestId("editing").textContent).toBe("b1");
    expect(fx.selectBranch).toHaveBeenCalledWith("b1"); // reverted
    rerender(makeUi());
    fireEvent.click(screen.getByRole("button", { name: /Switch — lose my changes/i }));
    expect(fx.selectBranch).toHaveBeenCalledWith("b2");
    rerender(makeUi());
    expect(screen.getByTestId("editing").textContent).toBe("b2");
    fx.selectBranch.mockReset();
  });
});

describe("fix cycle 1 Wave1+2 review: per-branch gates + hours errors", () => {
  it("tables.manage only in another branch: no Tables part here, direct URL lands on Details", async () => {
    // Working branch is Second, where tables.manage is held, so the
    // effective can() set includes it — Main must still not open.
    fx.working = { branchId: "b2", name: "Second" };
    fx.perms = ["store.view", "tables.manage", "orders.view"];
    fx.tenantPerms = [];
    fx.branchPerms = { b2: ["tables.manage"] };
    renderBranch("/app/store/branches/b1/tables-qr");
    expect(await screen.findByLabelText(/Branch name/i)).toBeInTheDocument();
    expect(screen.getByTestId("path").textContent).toBe("/app/store/branches/b1/details");
    expect(screen.queryByRole("heading", { name: /^Tables & QR codes/ })).toBeNull();
  });

  it("Shop Tables & QR: non-managed branch is read-only, managed branch editable", async () => {
    fx.perms = ["store.view", "tables.manage"];
    fx.tenantPerms = [];
    fx.branchPerms = { b1: ["tables.manage"] };
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={["/app/store?tab=tables-qr&branchId=b2"]}>
          <TablesQrPage embedded />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(await screen.findByText(/changing them needs table/i)).toBeInTheDocument();
    expect(screen.getByText(/They cannot be changed here/i)).toBeInTheDocument();
    expect(screen.queryByLabelText(/Number of tables/i)).toBeNull();
    const picker = screen.getByLabelText(/Editing branch/i) as HTMLSelectElement;
    expect(picker.value).toBe("b2");
    fireEvent.change(picker, { target: { value: "b1" } });
    expect(await screen.findByLabelText(/Number of tables/i)).toBeInTheDocument();
    expect(screen.queryByText(/changing them needs table/i)).toBeNull();
  });

  it("Shop Delivery: branch-only manager picker offers only the managed branch", async () => {
    fx.hasTenantWideAccess = false;
    fx.working = { branchId: "b2", name: "Second" };
    fx.perms = ["store.view", "branches.manage", "orders.view"];
    fx.tenantPerms = [];
    fx.branchPerms = { b1: ["branches.manage"] };
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={["/app/store?tab=delivery&branchId=b2"]}>
          <DeliverySettings embedded mode="all" />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    // Deep link to the non-managed branch lands on the managed one:
    // Main's fee (150), no picker offering Second, save available.
    const fee = await screen.findByLabelText(/Delivery fee/i);
    expect((fee as HTMLInputElement).value).toBe("150");
    expect(fee).not.toBeDisabled();
    expect(screen.queryByLabelText(/Editing branch/i)).toBeNull();
    expect(screen.getByRole("button", { name: /Save delivery on\/off & fee/i })).toBeInTheDocument();
  });

  it("Delivery editor fixed to a non-managed branch is read-only", async () => {
    fx.perms = ["store.view", "branches.manage", "orders.view"];
    fx.tenantPerms = [];
    fx.branchPerms = { b1: ["branches.manage"] };
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={["/app/store/branches/b2/delivery"]}>
          <DeliverySettings embedded mode="all" fixedBranchId="b2" />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    const fee = await screen.findByLabelText(/Delivery fee/i);
    expect((fee as HTMLInputElement).value).toBe("300");
    expect(fee).toBeDisabled();
    expect(screen.getByText(/changing them\s+needs the shop owner or this branch/i)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Save delivery/i })).toBeNull();
  });

  it("hours: summary and inline error are identical and jump to the wrong field", async () => {
    renderBranch("/app/store/branches/b1/hours");
    const close = await screen.findByLabelText(/Monday close time 1/i);
    fireEvent.change(close, { target: { value: "09:00" } });
    fireEvent.click(screen.getByRole("button", { name: /Save opening hours/i }));
    const message = "Monday: the open and close times cannot be the same.";
    // Summary item + inline error: same words, twice.
    expect(await screen.findByText("There is a problem")).toBeInTheDocument();
    expect(screen.getAllByText(message)).toHaveLength(2);
    expect(close).toHaveAttribute("aria-invalid", "true");
    fireEvent.click(screen.getByRole("button", { name: message }));
    expect(document.activeElement).toBe(close);
  });

  it("special day: past date error targets First date, inline identical", async () => {
    renderBranch("/app/store/branches/b1/hours");
    const firstDate = await screen.findByLabelText(/First date/i);
    fireEvent.change(firstDate, { target: { value: "2020-01-01" } });
    fireEvent.click(screen.getByRole("button", { name: /Save special day/i }));
    const message = /That date is in the past/;
    expect(await screen.findByText("There is a problem")).toBeInTheDocument();
    expect(screen.getAllByText(message)).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: message }));
    expect(document.activeElement).toBe(firstDate);
  });
});
