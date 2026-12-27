import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import BranchDetailPage from "./BranchDetailPage";

const fx = vi.hoisted(() => ({
  storeWhatsApp: null as string | null,
  branchWhatsApp: null as string | null,
  dineIn: true,
  takeaway: true,
  delivery: true,
}));

vi.mock("@/lib/auth/useSession", () => ({
  useHasTenantScope: () => true,
  usePermissions: () => ({ can: () => true, canTenant: () => true, canInBranch: () => true, canAny: () => true, canAll: () => true }),
  useCurrentTenant: () => ({ tenantId: "t1" }),
}));

vi.mock("@/lib/api/client", () => ({
  apiRequest: vi.fn(async (path: string) => {
    if (path === "/feature-flags/evaluated")
      return { tenantId: "t1", environment: "Production", generation: 1, flags: { "printing.enabled": true } };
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
        whatsAppOrderingEnabled: true,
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
        entitlements: [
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
    expect(screen.getByRole("button", { name: /Save branch details/i, hidden: true })).not.toBeDisabled();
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

  it("branch ordering points to the one Shop delivery and table settings home", async () => {
    renderPage();
    await screen.findByText(/no phone or WhatsApp number of its own yet/i);
    for (const label of [/^Delivery areas/, /Payment ways/, /Table setup/, /Team at this branch/])
      expect(screen.getByRole("tab", { name: label })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /^Payment$/i })).toBeNull();
    // Ways to order points at the canonical Shop delivery settings.
    fireEvent.click(screen.getByRole("tab", { name: /Ways to order/i }));
    await screen.findByText(/Choose how customers can order/i);
    expect(screen.getByRole("link", { name: /Shop → Delivery settings/i }).getAttribute("href")).toBe(
      "/app/store?tab=delivery&branchId=b1",
    );
    // The old branch tab links back to the canonical workspace.
    fireEvent.click(screen.getByRole("tab", { name: /^Delivery areas/ }));
    expect(await screen.findByRole("link", { name: /Managed in Shop → Delivery settings/i }, { timeout: 8000 })).toBeInTheDocument();
    expect(screen.queryByLabelText(/Editing branch/i)).toBeNull();
    expect(screen.queryByLabelText(/Delivery fee/i)).toBeNull();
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
