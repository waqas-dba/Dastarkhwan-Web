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
  whatsAppOrdering: true,
}));

vi.mock("@/lib/auth/useSession", () => ({
  useHasTenantScope: () => true,
  usePermissions: () => ({ can: () => true, canTenant: () => true, canInBranch: () => true, canAny: () => true, canAll: () => true }),
  useCurrentTenant: () => ({ tenantId: "t1" }),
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
    if (path === "/store/branches/b1") {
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
      };
    }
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

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={["/app/store/branches/b1/basics"]}>
        <Routes>
          <Route path="/app/store/branches/:branchId/:section?" element={<BranchDetailPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  fx.storeWhatsApp = null;
  fx.branchWhatsApp = null;
  fx.dineIn = true;
  fx.takeaway = true;
  fx.delivery = true;
  fx.entitlements = null;
  fx.printingFlag = true;
  fx.whatsAppOrdering = true;
});

describe("branch WhatsApp warning (warning only, never a hard block)", () => {
  it("warns on Basics and Ways to order when delivery/takeaway on but no resolved number; save stays enabled", async () => {
    renderPage();
    await screen.findByText(/Customers will not get a WhatsApp message for their orders/i);
    fireEvent.click(screen.getByRole("tab", { name: /Ways to order/i }));
    // Basics stays mounted (hidden) so unsaved edits survive: assert a
    // visible copy of the warning on Ways to order.
    const warnings = await screen.findAllByText(/Customers will not get a WhatsApp message for their orders/i);
    expect(warnings.some((el) => el.closest("[hidden]") === null)).toBe(true);
    // Warning never blocks: after an edit, Save is enabled (clean
    // Save is disabled by save language, not by the warning).
    fireEvent.click(screen.getByRole("tab", { name: /Basics/i }));
    fireEvent.change(await screen.findByLabelText(/Branch name/i), { target: { value: "Main 2" } });
    expect(screen.getByRole("button", { name: /Save branch details/i })).not.toBeDisabled();
  });

  it("shop number does not cover the branch — warning stays", async () => {
    fx.storeWhatsApp = "0300 1234567";
    renderPage();
    await screen.findByText(/no phone or WhatsApp number of its own yet/i);
    expect(screen.getByText(/will not get a WhatsApp message/i)).toBeInTheDocument();
  });

  it("no warning when the branch has its own WhatsApp number", async () => {
    fx.branchWhatsApp = "0300 1234567";
    renderPage();
    await screen.findByText(/Customers reach this branch/i);
    expect(screen.queryByText(/will not get a WhatsApp message/i)).toBeNull();
  });

  it("warns for a dine-in-only branch with no number (table orders get the handoff too)", async () => {
    fx.delivery = false;
    fx.takeaway = false;
    fx.dineIn = true;
    renderPage();
    await screen.findByText(/Customers will not get a WhatsApp message for their orders/i);
    fireEvent.click(screen.getByRole("tab", { name: /Ways to order/i }));
    const warnings = await screen.findAllByText(/Customers will not get a WhatsApp message for their orders/i);
    expect(warnings.some((el) => el.closest("[hidden]") === null)).toBe(true);
  });

  it("whitespace-only branch WhatsApp is not set — warning, shop number does not cover it", async () => {
    fx.branchWhatsApp = "   ";
    fx.storeWhatsApp = "0300 1234567";
    renderPage();
    await screen.findByText(/will not get a WhatsApp message/i);
    fireEvent.click(screen.getByRole("tab", { name: /Ways to order/i }));
    await screen.findByText(/Choose how customers can order/i);
    const warnings = screen.getAllByText(/will not get a WhatsApp message/i);
    expect(warnings.some((el) => el.closest("[hidden]") === null)).toBe(true);
  });

  it("branch Delivery areas tab embeds the editor branch-fixed (SM-04), no link-out", async () => {
    renderPage();
    await screen.findByText(/no phone or WhatsApp number of its own yet/i);
    for (const label of [/^Delivery areas/, /Payment ways/, /Tables & QR codes/, /Team at this branch/])
      expect(screen.getByRole("tab", { name: label })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /^Payment$/i })).toBeNull();
    // Ways to order points at this branch's Delivery areas tab.
    fireEvent.click(screen.getByRole("tab", { name: /Ways to order/i }));
    await screen.findByText(/Choose how customers can order/i);
    expect(screen.getByRole("link", { name: /Delivery areas tab/i }).getAttribute("href")).toBe(
      "/app/store/branches/b1/delivery",
    );
    // The tab embeds the editor itself, branch fixed: fee field
    // present, no branch picker, no link-out.
    fireEvent.click(screen.getByRole("tab", { name: /^Delivery areas/ }));
    expect(await screen.findByLabelText(/Delivery fee/i, {}, { timeout: 8000 })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /Delivery settings — Main/ })).toBeInTheDocument();
    expect(screen.queryByLabelText(/^Editing branch$/i)).toBeNull();
    expect(screen.queryByRole("link", { name: /Managed in Shop/i })).toBeNull();
  });
});

describe("sticky save bar compensation + City helper wiring (Phase 0+1 review)", () => {
  it("Basics section carries phone/desktop bottom padding while the bar shows; City helper is describedby", async () => {
    renderPage();
    const bar = await screen.findByRole("group", { name: "Save branch details" });
    const section = bar.closest("section")!;
    // stickyActionBarContentClass: pb-52 phone, md:pb-36 desktop.
    expect(section.className).toContain("pb-52");
    expect(section.className).toContain("md:pb-36");
    fireEvent.click(screen.getByRole("tab", { name: /Address & map/i }));
    const city = await screen.findByLabelText("City");
    expect(city.getAttribute("aria-describedby")).toBe("city-help");
    expect(document.getElementById("known-cities")!.getAttribute("aria-describedby")).toBeNull();
  });
});

describe("branch workspace contextual visibility", () => {
  it("not-in-plan delivery/tables tabs and flag-off printers absent; off channels absent, on channel keeps turn-off", async () => {
    fx.entitlements = [{ featureKey: "ordering.takeaway", booleanValue: true }];
    fx.printingFlag = false;
    fx.dineIn = true; // saved on, not in plan: switch stays to turn off
    fx.takeaway = true;
    fx.delivery = false;
    fx.whatsAppOrdering = false;
    renderPage();
    await screen.findByRole("tab", { name: /Ways to order/i });
    await waitFor(() =>
      expect(screen.queryByRole("tab", { name: /^Delivery areas/ })).toBeNull(),
    );
    // Dine-in saved ON keeps its tab (read-only setup + turn-off in
    // Ways to order); flag-off Branch printers stays absent.
    expect(screen.getByRole("tab", { name: /^Tables & QR codes/ })).toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: /^Branch printers/ })).toBeNull();
    fireEvent.click(screen.getByRole("tab", { name: /Ways to order/i }));
    await screen.findByText(/Choose how customers can order/i);
    expect(screen.getByRole("switch", { name: /Takeaway/ })).toBeInTheDocument();
    expect(screen.getByRole("switch", { name: /Dine-in/ })).toBeInTheDocument();
    expect(screen.getAllByText(/It is on now — you can turn it off/).length).toBeGreaterThan(0);
    expect(screen.queryByRole("switch", { name: /WhatsApp ordering/ })).toBeNull();
    expect(screen.queryByText(/Delivery is turned off/)).toBeNull();
  });
});
