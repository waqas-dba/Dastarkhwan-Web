import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import StorefrontPage from "./StorefrontPage";

/* Mutable fixture the mocked API reads; each test sets it before render. */
const fixture = vi.hoisted(() => ({
  channels: { dineIn: true, takeaway: true, whatsAppOrdering: false, delivery: true },
  isOpen: true,
  paths: [] as string[],
  theme: null as unknown,
  coverUrl: null as string | null,
  twoBranches: false,
  twoSections: false,
  storeWhatsApp: "+923001234567" as string | null,
  branchWhatsApp: "+923001234567" as string | null,
  availabilityUnknown: false,
  soldOut: false,
}));

vi.mock("@/lib/api/client", () => ({
  apiRequest: vi.fn(async (path: string) => {
    fixture.paths.push(path);
    if (path === "/s/shop") {
      return {
        slug: "shop",
        name: "Shop",
        descriptionShort: null,
        descriptionFull: "Family recipes since 1998.",
        logoUrl: null,
        coverUrl: fixture.coverUrl,
        phone: "+923001234567",
        whatsAppNumber: fixture.storeWhatsApp,
        digitalMenuEnabled: true,
        taxRatePercent: 0,
        branches: [
          ...(fixture.twoBranches
            ? [{
                name: "West", code: "west", isMain: false,
                address: { locality: "Hall Road", city: "Mirpur" },
                phone: "+923001234567", whatsAppNumber: fixture.branchWhatsApp,
                availability: fixture.availabilityUnknown ? null : { isOpen: true, todayIntervals: [{ opensAt: "09:00:00", closesAt: "23:00:00" }], nextOpeningUtc: null, nextClosingUtc: null },
                channels: fixture.channels, deliveryFeeAmount: 150, deliveryRadiusKm: 10,
              }]
            : []),
          {
            name: "Main",
            code: "main",
            isMain: true,
            address: { locality: "Cantt", city: "Mirpur" },
            // Branch-own contacts (no shop-number fallback).
            phone: "+923001234567",
            whatsAppNumber: fixture.branchWhatsApp,
            availability: fixture.availabilityUnknown ? null : {
              isOpen: fixture.isOpen,
              todayIntervals: [{ opensAt: "09:00:00", closesAt: "23:00:00" }],
              nextOpeningUtc: fixture.isOpen ? null : new Date().toISOString(),
              nextClosingUtc: null,
            },
            channels: fixture.channels,
            deliveryFeeAmount: 150,
            deliveryRadiusKm: 10,
          },
        ],
        theme: fixture.theme,
      };
    }
    if (path.includes("/menu")) {
      return {
        storeName: "Shop",
        branchCode: "main",
        sections: [
          ...(fixture.twoSections
            ? [{
                name: "Drinks",
                items: [{
                  name: "Mint Cooler", description: null, imageUrl: null, price: 200,
                  orderCode: "2-0.0", variants: [], modifierGroups: [],
                }],
              }]
            : []),
          {
            name: "Burgers",
            items: [
              {
                name: "Zinger Burger",
                description: "Crispy chicken",
                imageUrl: null,
                price: 450,
                orderCode: "1-0.0",
                isAvailable: !fixture.soldOut,
                variants: [],
                modifierGroups: [],
              },
            ],
          },
        ],
      };
    }
    throw new Error(`unexpected ${path}`);
  }),
}));

function renderShop(initial = "/s/shop") {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[initial]}>
        <Routes>
          <Route path="/s/:slug" element={<StorefrontPage />} />
          <Route path="/s/:slug/b/:branchCode" element={<StorefrontPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("browse-first order type (GloriaFood)", () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    fixture.paths = [];
    fixture.theme = null;
    fixture.coverUrl = null;
    fixture.twoBranches = false;
    fixture.twoSections = false;
    fixture.isOpen = true;
    fixture.storeWhatsApp = "+923001234567";
    fixture.branchWhatsApp = "+923001234567";
    fixture.availabilityUnknown = false;
    fixture.soldOut = false;
    fixture.channels = { dineIn: true, takeaway: true, whatsAppOrdering: false, delivery: true };
  });


  it("first visit: location popup opens; close-to-browse gates ordering", async () => {
    renderShop();
    expect(await screen.findByText("Where should we send your food?")).toBeTruthy();
    // Real branch-derived place, never an invented city.
    expect(screen.getAllByText(/Cantt, Mirpur/).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("button", { name: "Just see the menu" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(await screen.findByText("Zinger Burger")).toBeTruthy();
    // Browsing works, ordering does not until a location is confirmed.
    expect(screen.queryByRole("button", { name: "Add Zinger Burger to cart" })).toBeNull();
    expect(screen.getByRole("button", { name: /Choose delivery or pickup/ })).toBeTruthy();
  });

  it("confirming delivery + branch enables ordering and remembers it", async () => {
    renderShop();
    await screen.findByText("Where should we send your food?");
    fireEvent.click(screen.getByLabelText(/Main/));
    fireEvent.click(screen.getByRole("button", { name: /Order delivery from Main/ }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(JSON.parse(localStorage.getItem("dk.location.shop") ?? "{}")).toMatchObject({
      method: "delivery",
      branchCode: "main",
      city: "Mirpur",
      area: "Cantt",
    });
    await waitFor(() =>
      expect(fixture.paths.some((p) => p.includes("channel=Delivery"))).toBe(true),
    );
    expect(screen.getByRole("button", { name: /Ordering: Delivery · Main/ })).toBeTruthy();
  });

  it("remembered valid location loads directly with no popup", async () => {
    localStorage.setItem(
      "dk.location.shop",
      JSON.stringify({ method: "pickup", branchCode: "main", city: "Mirpur", area: "Cantt" }),
    );
    renderShop();
    expect(await screen.findByText("Zinger Burger")).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() =>
      expect(fixture.paths.some((p) => p.includes("channel=Takeaway"))).toBe(true),
    );
    expect(
      screen.getByRole("button", { name: "Pickup — You come and take it" }).getAttribute("aria-pressed"),
    ).toBe("true");
  });

  it("stale saved branch reopens the popup with a plain explanation", async () => {
    localStorage.setItem(
      "dk.location.shop",
      JSON.stringify({ method: "delivery", branchCode: "gone", city: null, area: null }),
    );
    renderShop();
    expect(await screen.findByText(/no longer available/)).toBeTruthy();
    expect(screen.getByText("Where should we send your food?")).toBeTruthy();
  });

  it("sticky switcher changes method in one tap, same branch, no popup", async () => {
    localStorage.setItem(
      "dk.location.shop",
      JSON.stringify({ method: "delivery", branchCode: "main", city: "Mirpur", area: "Cantt" }),
    );
    renderShop();
    await screen.findByText("Zinger Burger");
    fireEvent.click(screen.getByRole("button", { name: "Pickup — You come and take it" }));
    await waitFor(() =>
      expect(fixture.paths.some((p) => p.includes("channel=Takeaway"))).toBe(true),
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(JSON.parse(localStorage.getItem("dk.location.shop") ?? "{}").method).toBe("pickup");
  });

  it("closed shop: menu browsable, closed words shown, no add buttons", async () => {
    fixture.isOpen = false;
    localStorage.setItem(
      "dk.location.shop",
      JSON.stringify({ method: "delivery", branchCode: "main", city: "Mirpur", area: "Cantt" }),
    );
    renderShop();
    expect(await screen.findByText("Zinger Burger")).toBeTruthy();
    expect(screen.getAllByText(/Closed now/).length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: "Add Zinger Burger to cart" })).toBeNull();
  });

  it("no dine-in choice is ever offered on the storefront", async () => {
    renderShop();
    await screen.findByText("Where should we send your food?");
    expect(screen.queryByRole("button", { name: /Eat here|Dine-in/ })).toBeNull();
  });

  it("unknown branch is a plain not-found with a way back", async () => {
    renderShop("/s/shop/b/nope");
    expect(await screen.findByText(/could not find this branch/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Go to the shop page" })).toBeTruthy();
  });

  it("published theme reaches customers via .sf-root vars; default is brand green", async () => {
    localStorage.setItem(
      "dk.location.shop",
      JSON.stringify({ method: "delivery", branchCode: "main", city: "Mirpur", area: "Cantt" }),
    );
    const { container } = renderShop();
    await screen.findByText("Zinger Burger");
    const root = container.querySelector(".sf-root") as HTMLElement;
    expect(root).toBeTruthy();
    expect(root.style.getPropertyValue("--sf-primary")).toBe("#145A46");
  });

  it("WhatsApp is a contact link only, never an ordering bypass", async () => {
    localStorage.setItem(
      "dk.location.shop",
      JSON.stringify({ method: "delivery", branchCode: "main", city: "Mirpur", area: "Cantt" }),
    );
    renderShop();
    await screen.findByText("Zinger Burger");
    expect(screen.queryByText(/Order on WhatsApp/i)).toBeNull();
    const contacts = screen.getAllByRole("link", { name: /WhatsApp/i });
    expect(contacts.length).toBeGreaterThan(0);
    for (const c of contacts) expect(c.getAttribute("href")).toContain("https://wa.me/923001234567");
  });
});
