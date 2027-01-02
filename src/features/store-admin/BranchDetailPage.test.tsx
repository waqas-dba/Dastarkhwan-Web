import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import BranchDetailPage from "./BranchDetailPage";

const fx = vi.hoisted(() => ({
  storeWhatsApp: null as string | null,
  branchWhatsApp: null as string | null,
  dineIn: true,
  takeaway: true,
  delivery: true,
  entitlements: null as null | { featureKey: string; booleanValue: boolean }[],
  printingFlag: true,
  branchGate: null as null | Promise<void>,
  whatsAppOrdering: true,
  staff: false,
  manager: false,
  planPaused: false,
}));

vi.mock("@/lib/auth/useSession", () => ({
  useHasTenantScope: () => true,
  usePermissions: () => ({
    can: () => !fx.staff,
    canTenant: () => !fx.staff && !fx.manager,
    canInBranch: () => !fx.staff,
    canAny: () => true, canAll: () => true, access: null, isLoading: false,
  }),
  useCurrentTenant: () => ({ tenantId: "t1" }),
  useTenantSession: () => ({ user: { id: "u1" } }),
}));

vi.mock("@/lib/branch/BranchContext", () => ({
  useBranch: () => ({
    branches: [{ branchId: "b1", name: "Main", status: "Active", isMain: true }],
    selectedBranch: { branchId: "b1", name: "Main" },
    selectedBranchId: "b1",
    selectBranch: () => undefined,
    hasTenantWideAccess: true,
    isBranchOnly: false,
    isLoading: false,
    branchesUnavailable: false,
    refetch: () => undefined,
  }),
}));

vi.mock("@/lib/api/client", () => ({
  apiRequest: vi.fn(async (path: string) => {
    if (path === "/feature-flags/evaluated")
      return { tenantId: "t1", environment: "Production", generation: 1, flags: { "printing.enabled": fx.printingFlag } };
    if (path === "/store") {
      return {
        id: "s1",
        name: "Shop",
        slug: "shop",
        phone: "+923001234567",
        whatsAppNumber: fx.storeWhatsApp,
        isPublic: true,
        status: 1,
        taxRatePercent: 0,
        serviceChargeRatePercent: 0,
      };
    }
    if (path.startsWith("/store/branches?") || path === "/store/branches") {
      return { items: [{ id: "b1", name: "Main", code: "main", isMain: true, phone: null, whatsAppNumber: fx.branchWhatsApp, email: null, address: {}, latitude: 33.7, longitude: 73.0, timezone: "Asia/Karachi", dineInEnabled: fx.dineIn, takeawayEnabled: fx.takeaway, whatsAppOrderingEnabled: fx.whatsAppOrdering, status: 1, cashAtCounterEnabled: true, cashOnDeliveryEnabled: true, manualTransferEnabled: false, tableSessionLifetimeHours: 12 }], totalCount: 1 };
    }
    if (path === "/store/branches/b1") {
      if (fx.branchGate) await fx.branchGate;
      return {
        id: "b1",
        name: "Main",
        code: "main",
        isMain: true,
        phone: null,
        whatsAppNumber: fx.branchWhatsApp,
        email: null,
        // Resolved fields echo branch-own only (no store fallback).
        resolvedPhone: null,
        resolvedWhatsAppNumber: fx.branchWhatsApp?.trim() ? fx.branchWhatsApp : null,
        address: { province: "AJK", district: "Mirpur", city: "Mirpur", street: "Main Road" },
        latitude: 33.7,
        longitude: 73.0,
        timezone: "Asia/Karachi",
        dineInEnabled: fx.dineIn,
        takeawayEnabled: fx.takeaway,
        whatsAppOrderingEnabled: fx.whatsAppOrdering,
        status: 1,
        cashAtCounterEnabled: true,
        cashOnDeliveryEnabled: true,
        manualTransferEnabled: false,
        tableSessionLifetimeHours: 12,
      };
    }
    if (path === "/delivery/branches/b1/settings") {
      return {
        branchId: "b1",
        enabled: fx.delivery,
        deliveryFeeAmount: 150,
        deliveryRadiusKm: 5,
        deliveryAreaType: "radius",
        deliveryPolygon: null,
        branchLatitude: 33.7,
        branchLongitude: 73.0,
      };
    }
    if (path === "/store/branches/b1/hours") {
      return {
        timezone: "Asia/Karachi",
        weekly: [{ day: 1, intervals: [{ opensAt: "09:00:00", closesAt: "23:00:00" }] }],
        specialDates: [],
        status: fx.planPaused ? { planPaused: true, withinHours: false } : undefined,
      };
    }
    if (path === "/printing/branches/b1/settings") {
      return {
        branchId: "b1",
        receiptPrintingEnabled: true,
        kitchenPrintingEnabled: true,
        showLogoOnReceipt: true,
        receiptFooterText: null,
      };
    }
    if (path.startsWith("/tenants/t1/employees")) return [];
    if (path === "/access/branches/b1/employee-usage")
      return { branchId: "b1", used: 0, limit: null, configured: false };
    if (path.startsWith("/subscription")) {
      return {
        status: 1,
        entitlements: fx.entitlements ?? [
          { featureKey: "ordering.takeaway", booleanValue: true },
          { featureKey: "ordering.delivery", booleanValue: true },
          { featureKey: "ordering.dine_in", booleanValue: true },
          { featureKey: "ordering.whatsapp", booleanValue: true },
        ],
      };
    }
    throw new Error(`unexpected ${path}`);
  }),
}));

function renderPage(entry = "/app/store/branches/b1/basics") {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const result = render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[entry]}>
        <Routes>
          <Route path="/app/store/branches/:branchId/:section?" element={<BranchDetailPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { qc, ...result };
}

beforeEach(() => {
  fx.storeWhatsApp = null;
  fx.branchWhatsApp = null;
  fx.dineIn = true;
  fx.takeaway = true;
  fx.delivery = true;
  fx.entitlements = null;
  fx.printingFlag = true;
  fx.branchGate = null;
  fx.whatsAppOrdering = true;
  fx.staff = false;
  fx.manager = false;
  fx.planPaused = false;
});

describe("branch WhatsApp warning (warning only, never a hard block)", () => {
  it("warns on Basics and Ways to order when delivery/takeaway on but no resolved number; save stays enabled", async () => {
    renderPage();
    await screen.findByText(/Customers will not get a WhatsApp message for their orders/i);
    fireEvent.click(screen.getByRole("tab", { name: /^Ordering/ }));
    // Basics stays mounted (hidden) so unsaved edits survive: assert a
    // visible copy of the warning on Ways to order.
    const warnings = await screen.findAllByText(/Customers will not get a WhatsApp message for their orders/i);
    expect(warnings.some((el) => el.closest("[hidden]") === null)).toBe(true);
    // Warning never blocks: after an edit, Save is enabled (clean
    // Save is disabled by save language, not by the warning).
    fireEvent.click(screen.getByRole("tab", { name: /^Details/ }));
    fireEvent.change(await screen.findByLabelText(/Branch name/i), { target: { value: "Main 2" } });
    expect(screen.getByRole("button", { name: /Save branch details/i })).not.toBeDisabled();
  });

  it("shop number does not cover the branch — warning stays", async () => {
    fx.storeWhatsApp = "0300 1234567";
    renderPage();
    await screen.findByRole("heading", { name: /What customers see/i });
    expect((screen.getByLabelText(/^WhatsApp/i, { selector: "input" }) as HTMLInputElement).value).toBe("");
    expect(screen.getByText(/will not get a WhatsApp message/i)).toBeInTheDocument();
  });

  it("no warning when the branch has its own WhatsApp number", async () => {
    fx.branchWhatsApp = "0300 1234567";
    renderPage();
    await screen.findByRole("heading", { name: /What customers see/i });
    expect(screen.queryByText(/will not get a WhatsApp message/i)).toBeNull();
  });

  it("warns for a dine-in-only branch with no number (table orders get the handoff too)", async () => {
    fx.delivery = false;
    fx.takeaway = false;
    fx.dineIn = true;
    renderPage();
    await screen.findByText(/Customers will not get a WhatsApp message for their orders/i);
    fireEvent.click(screen.getByRole("tab", { name: /^Ordering/ }));
    const warnings = await screen.findAllByText(/Customers will not get a WhatsApp message for their orders/i);
    expect(warnings.some((el) => el.closest("[hidden]") === null)).toBe(true);
  });

  it("whitespace-only branch WhatsApp is not set — warning, shop number does not cover it", async () => {
    fx.branchWhatsApp = "   ";
    fx.storeWhatsApp = "0300 1234567";
    renderPage();
    await screen.findByText(/will not get a WhatsApp message/i);
    fireEvent.click(screen.getByRole("tab", { name: /^Ordering/ }));
    await screen.findByRole("heading", { name: /How can customers order/i });
    const warnings = screen.getAllByText(/will not get a WhatsApp message/i);
    expect(warnings.some((el) => el.closest("[hidden]") === null)).toBe(true);
  });

  it("Ordering section embeds delivery editor branch-fixed (SM-04), no link-out", async () => {
    renderPage();
    await screen.findByRole("heading", { name: /What customers see/i });
    // Exactly three section tabs (P0b).
    expect(screen.getAllByRole("tab").map((t) => t.getAttribute("aria-label") ?? t.textContent)).toEqual([
      "Details", "Ordering", "Team & equipment",
    ]);
    expect(screen.queryByRole("link", { name: /^Payment$/i })).toBeNull();
    fireEvent.click(screen.getByRole("tab", { name: /^Ordering/ }));
    await screen.findByRole("heading", { name: /How can customers order/i });
    // Delivery row carries its own setup action into the editor below.
    expect(screen.getByRole("button", { name: /Delivery areas/i })).toBeInTheDocument();
    // Parts stack in the section: delivery editor embedded branch
    // fixed, payment/tables parts present; no building area.
    expect(await screen.findByLabelText(/Delivery fee/i, {}, { timeout: 8000 })).toBeInTheDocument();
    // One heading per part: the part heading, no inner duplicate.
    expect(screen.getAllByRole("heading", { name: /^Delivery areas/ })).toHaveLength(1);
    expect(screen.queryByRole("heading", { name: /Delivery settings —/ })).toBeNull();
    expect(screen.getAllByRole("heading", { name: /How do they pay/i })).toHaveLength(1);
    expect(screen.getAllByRole("heading", { name: /^Tables & QR codes/ })).toHaveLength(1);
    expect(screen.queryByRole("heading", { name: /^Building area/ })).toBeNull();
    expect(screen.queryByLabelText(/^Editing branch$/i)).toBeNull();
    expect(screen.queryByRole("link", { name: /Managed in Shop/i })).toBeNull();
  });
});

describe("sticky save bar compensation + City helper wiring (Phase 0+1 review)", () => {
  it("Basics section carries phone/desktop bottom padding while the bar shows; City helper is describedby", async () => {
    renderPage();
    const bar = await screen.findByRole("group", { name: "Save branch details" });
    // stickyActionBarContentClass on the Details grid root:
    // pb-52 phone, md:pb-36 desktop, so rows scroll clear of the bar.
    const padded = bar.closest(".pb-52")!;
    expect(padded).not.toBeNull();
    expect(padded.className).toContain("md:pb-36");
    const city = await screen.findByLabelText("City");
    expect(city.getAttribute("aria-describedby")).toBe("city-help");
    expect(document.getElementById("known-cities")!.getAttribute("aria-describedby")).toBeNull();
  });
});

describe("branch workspace contextual visibility", () => {
  it("not-in-plan delivery part and flag-off printers absent; off channels absent, on channel keeps turn-off", async () => {
    fx.entitlements = [{ featureKey: "ordering.takeaway", booleanValue: true }];
    fx.printingFlag = false;
    fx.dineIn = true; // saved on, not in plan: switch stays to turn off
    fx.takeaway = true;
    fx.delivery = false;
    fx.whatsAppOrdering = false;
    renderPage();
    await screen.findByRole("tab", { name: /^Ordering/ });
    fireEvent.click(screen.getByRole("tab", { name: /^Ordering/ }));
    await waitFor(() =>
      expect(screen.queryByRole("heading", { name: /^Delivery areas/ })).toBeNull(),
    );
    // Dine-in saved ON keeps its part (read-only setup + turn-off in
    // Ways to order); flag-off Branch printers stays absent, and the
    // building area (dine-in) is absent too.
    expect(screen.getAllByRole("heading", { name: /^Tables & QR codes/ }).length).toBeGreaterThan(0);
    expect(screen.queryByRole("heading", { name: /Equipment here/i })).toBeNull();
    expect(screen.queryByRole("heading", { name: /^Building area$/ })).toBeNull();
    await screen.findByRole("heading", { name: /How can customers order/i });
    expect(screen.getByRole("switch", { name: /Pickup/ })).toBeInTheDocument();
    expect(screen.getByRole("switch", { name: /Dine-in/ })).toBeInTheDocument();
    expect(screen.getAllByText(/It is on now — you can turn it off/).length).toBeGreaterThan(0);
    expect(screen.queryByRole("switch", { name: /WhatsApp ordering/ })).toBeNull();
    expect(screen.queryByRole("heading", { name: /^Delivery$/ })).toBeNull();
  });
});

describe("P0 review fixes: cold deep-link scroll + visited/dirty parts", () => {
  it("cold deep link scrolls to the part after the branch query lands (delayed)", async () => {
    const scrolled: string[] = [];
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolled.push(this.id);
    };
    let release!: () => void;
    fx.branchGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    try {
      renderPage("/app/store/branches/b1/ordering#part-delivery");
      // Branch query still in flight: skeleton only, no anchor yet,
      // and nothing has scrolled.
      await new Promise((r) => setTimeout(r, 120));
      expect(document.getElementById("part-delivery")).toBeNull();
      expect(scrolled).toEqual([]);
      release();
      expect(
        await screen.findByLabelText(/Delivery fee/i, {}, { timeout: 8000 }),
      ).toBeInTheDocument();
      await waitFor(() => expect(scrolled).toContain("part-delivery"));
    } finally {
      Element.prototype.scrollIntoView = original;
    }
  });

  it("dirty printers part stays mounted with its edit when the flag verdict flips off", async () => {
    const { qc } = renderPage("/app/store/branches/b1/team-equipment#part-printers");
    const footer = await screen.findByLabelText(/Words at the bottom of the receipt/i);
    fireEvent.change(footer, { target: { value: "Hello from Main" } });
    expect(screen.getAllByRole("heading", { name: /Equipment here/i })).toHaveLength(1);
    expect(screen.queryByRole("heading", { name: /Printers at Main/ })).toBeNull();
    // Flag flips off mid-edit: printers leaves the ordinary section,
    // but the visited/dirty part must not unmount and lose the edit.
    fx.printingFlag = false;
    await qc.invalidateQueries();
    expect(await screen.findByText(/Printing is turned off/i)).toBeInTheDocument();
    expect(
      (screen.getByLabelText(/Words at the bottom of the receipt/i) as HTMLInputElement).value,
    ).toBe("Hello from Main");
    expect(screen.getByRole("tab", { name: /Team & equipment.*unsaved/i })).toBeInTheDocument();
  });

  it("deep-linked attempt part (flag off) stays reachable after leaving and returning without the hash", async () => {
    fx.printingFlag = false;
    renderPage("/app/store/branches/b1/team-equipment#part-printers");
    expect(await screen.findByRole("heading", { name: /Equipment here/i })).toBeInTheDocument();
    expect(await screen.findByText(/Printing is turned off/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: /^Details/ }));
    await screen.findByLabelText(/Branch name/i);
    // Return via the section tab: no #part-printers in the URL, and
    // printers is not an ordinary part while the flag is off — the
    // visited attempt part is still there.
    fireEvent.click(screen.getByRole("tab", { name: /^Team & equipment/ }));
    const heading = await screen.findByRole("heading", { name: /Equipment here/i });
    expect(heading.closest("[hidden]")).toBeNull();
  });
});

describe("branch expert prototype anatomy (2027-01-02)", () => {
  it("one header: status chip, scope chip, See as customer; numbered Details with preview rail", async () => {
    fx.branchWhatsApp = "+923001234567";
    renderPage();
    expect(await screen.findByRole("heading", { name: "Main", level: 1 })).toBeInTheDocument();
    expect(screen.getByText("Owner")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /See as customer/i }).getAttribute("href")).toBe("/shop/b/main");
    expect(screen.getByRole("heading", { name: /What customers see/i })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /When this branch is open/i })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /Customer sees/i })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /This branch at a glance/i })).toBeInTheDocument();
    expect(screen.getByText("Saved version")).toBeInTheDocument();
    // Hours collapsed to one line until Change days.
    expect(screen.queryByLabelText(/Monday close time/i)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Change days/i }));
    expect(await screen.findByLabelText(/Monday close time/i)).toBeInTheDocument();
    // Unsaved preview wording follows edits.
    fireEvent.change(screen.getByLabelText(/Branch name/i), { target: { value: "Main 2" } });
    expect(screen.getByText(/Unsaved preview — saved version is live/i)).toBeInTheDocument();
  });

  it("WhatsApp same-number switch hides the duplicate field", async () => {
    renderPage();
    const phone = await screen.findByLabelText(/Phone \(needed\)/i);
    fireEvent.change(phone, { target: { value: "0300 1234567" } });
    fireEvent.click(screen.getByRole("switch", { name: /WhatsApp is the same number/i }));
    const wa = screen.getByLabelText(/^WhatsApp/i, { selector: "input" }) as HTMLInputElement;
    expect(wa.value).toBe("Same as phone");
    expect(wa).toBeDisabled();
  });

  it("Ordering: numbered ways/pay/pause, segmented delivery-only pause, cash rows for ways on", async () => {
    fx.branchWhatsApp = "+923001234567";
    renderPage("/app/store/branches/b1/ordering");
    expect(await screen.findByRole("heading", { name: /How can customers order/i })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /How do they pay/i })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /Too busy right now/i })).toBeInTheDocument();
    expect(await screen.findByRole("switch", { name: /Cash when the order arrives/i })).toBeInTheDocument();
    expect(screen.getByRole("switch", { name: /Cash at the counter/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Delivery only/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Pause delivery/i })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /All orders/i }));
    expect(screen.getByRole("button", { name: "30 min" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Pause orders · 30 min/i })).toBeInTheDocument();
    expect(screen.getByText(/no Save needed/i)).toBeInTheDocument();
  });

  it("Basic: dine-in/WhatsApp behind one More ways to order row", async () => {
    fx.entitlements = [
      { featureKey: "ordering.takeaway", booleanValue: true },
      { featureKey: "ordering.delivery", booleanValue: true },
    ];
    fx.dineIn = false;
    fx.whatsAppOrdering = false;
    renderPage("/app/store/branches/b1/ordering");
    expect(await screen.findByRole("heading", { name: /More ways to order/i })).toBeInTheDocument();
    expect(screen.queryByRole("switch", { name: /Dine-in/i })).toBeNull();
    expect(screen.queryByRole("switch", { name: /WhatsApp orders/i })).toBeNull();
    expect(screen.getByRole("link", { name: /See plans/i })).toBeInTheDocument();
  });

  it("cashier: Details view-only, Ordering and Team lock with where their work is", async () => {
    fx.staff = true;
    renderPage();
    expect(await screen.findByText(/View only/i)).toBeInTheDocument();
    expect(screen.getByText("This branch")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: /^Ordering/ }));
    expect(await screen.findByRole("heading", { name: /Owner and manager only/i })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Go to Orders/i })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: /^Team & equipment/ }));
    expect(await screen.findByRole("heading", { name: /Owner and manager only/i })).toBeInTheDocument();
  });

  it("manager: assigned-branch scope, edits, but no close branch", async () => {
    fx.manager = true;
    renderPage();
    expect(await screen.findByText("Your assigned branch")).toBeInTheDocument();
    expect(screen.getByLabelText(/Branch name/i)).not.toBeDisabled();
    expect(screen.queryByRole("button", { name: /Close this branch/i })).toBeNull();
  });

  it("no active plan: lock with Pay bill for owner, settings saved wording", async () => {
    fx.planPaused = true;
    renderPage();
    expect(await screen.findByRole("heading", { name: /No active plan/i })).toBeInTheDocument();
    expect(screen.getByText(/Branch settings are saved — nothing is deleted/i)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Pay bill/i })).toBeInTheDocument();
    expect(screen.queryByLabelText(/Branch name/i)).toBeNull();
  });
});
