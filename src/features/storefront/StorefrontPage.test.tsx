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
  sizedItem: false,
  menuFails: false,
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
                weeklyHours: { timezone: "Asia/Karachi", days: [{ day: 1, isClosed: false, intervals: [{ opensAt: "09:00:00", closesAt: "23:00:00" }] }] },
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
            weeklyHours: { timezone: "Asia/Karachi", days: [{ day: 1, isClosed: false, intervals: [{ opensAt: "09:00:00", closesAt: "23:00:00" }] }] },
            deliveryFeeAmount: 150,
            deliveryRadiusKm: 10,
          },
        ],
        theme: fixture.theme,
      };
    }
    if (path === "/s/shop/branches") {
      return [
        ...(fixture.twoBranches
          ? [{
              name: "West", code: "west", isMain: false,
              address: { locality: "Hall Road", city: "Mirpur" },
              phone: "+923001234567", whatsAppNumber: fixture.branchWhatsApp,
              availability: fixture.availabilityUnknown ? null : { isOpen: true, todayIntervals: [{ opensAt: "09:00:00", closesAt: "23:00:00" }], nextOpeningUtc: null, nextClosingUtc: null },
              channels: fixture.channels, deliveryFeeAmount: 150, deliveryRadiusKm: 10,
                weeklyHours: { timezone: "Asia/Karachi", days: [{ day: 1, isClosed: false, intervals: [{ opensAt: "09:00:00", closesAt: "23:00:00" }] }] },
            }]
          : []),
        {
          name: "Main", code: "main", isMain: true,
          address: { locality: "Cantt", city: "Mirpur" },
          phone: "+923001234567", whatsAppNumber: fixture.branchWhatsApp,
          availability: fixture.availabilityUnknown ? null : {
            isOpen: fixture.isOpen,
            todayIntervals: [{ opensAt: "09:00:00", closesAt: "23:00:00" }],
            nextOpeningUtc: fixture.isOpen ? null : new Date().toISOString(),
            nextClosingUtc: null,
          },
          channels: fixture.channels, deliveryFeeAmount: 150, deliveryRadiusKm: 10,
                weeklyHours: { timezone: "Asia/Karachi", days: [{ day: 1, isClosed: false, intervals: [{ opensAt: "09:00:00", closesAt: "23:00:00" }] }] },
        },
      ];
    }
    if (path.includes("/menu")) {
      if (fixture.menuFails) throw new Error("network down");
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
              fixture.sizedItem
                ? {
                    name: "Zinger Burger",
                    description: "Crispy chicken",
                    imageUrl: null,
                    price: null,
                    displayPrice: 350,
                    orderCode: "1-0.0",
                    isAvailable: true,
                    variants: [
                      { name: "Small", price: 350, orderCode: "1-0.0.v0" },
                      { name: "Large", price: 550, orderCode: "1-0.0.v1" },
                    ],
                    modifierGroups: [
                      {
                        name: "Extras", isRequired: false, minSelections: 0, maxSelections: 2,
                        modifiers: [{ name: "Extra cheese", priceDelta: 50, orderCode: "1-0.0.m0" }],
                      },
                      {
                        name: "Sauce", isRequired: true, minSelections: 1, maxSelections: 1,
                        modifiers: [
                          { name: "Garlic sauce", priceDelta: 0, orderCode: "1-0.0.m1" },
                          { name: "Spicy sauce", priceDelta: 30, orderCode: "1-0.0.m2" },
                        ],
                      },
                    ],
                  }
                : {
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
    fixture.sizedItem = false;
    fixture.menuFails = false;
    fixture.channels = { dineIn: true, takeaway: true, whatsAppOrdering: false, delivery: true };
  });


  it("first visit: location popup opens; close-to-browse gates ordering", async () => {
    renderShop();
    expect(await screen.findByText("Choose delivery or pickup, then select your location.")).toBeTruthy();
    // Real branch-derived place, never an invented city.
    expect(screen.getAllByText(/Cantt/).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("button", { name: "Just see the menu" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(await screen.findByText("Zinger Burger")).toBeTruthy();
    // Browsing works, ordering does not until a location is confirmed.
    expect(screen.queryByRole("button", { name: "Add Zinger Burger to cart" })).toBeNull();
    expect(screen.getAllByRole("button", { name: /Choose delivery or pickup and your branch/ }).length).toBeGreaterThan(0);
  });

  it("confirming delivery + branch enables ordering and remembers it", async () => {
    renderShop();
    await screen.findByText("Choose delivery or pickup, then select your location.");
    fireEvent.click(screen.getByRole("button", { name: "Confirm location" }));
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
    expect(screen.getAllByRole("button", { name: /Ordering: Delivery · Main, Cantt/ }).length).toBeGreaterThan(0);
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
    expect(screen.getAllByRole("button", { name: /Ordering: Pickup · Main, Cantt/ }).length).toBeGreaterThan(0);
  });

  it("stale saved branch reopens the popup with a plain explanation", async () => {
    localStorage.setItem(
      "dk.location.shop",
      JSON.stringify({ method: "delivery", branchCode: "gone", city: null, area: null }),
    );
    renderShop();
    expect(await screen.findByText(/no longer available/)).toBeTruthy();
    expect(screen.getByText("Choose delivery or pickup, then select your location.")).toBeTruthy();
  });

  it("header location control reopens popup to change method, same branch", async () => {
    localStorage.setItem(
      "dk.location.shop",
      JSON.stringify({ method: "delivery", branchCode: "main", city: "Mirpur", area: "Cantt" }),
    );
    renderShop();
    await screen.findByText("Zinger Burger");
    fireEvent.click(screen.getAllByRole("button", { name: /Ordering: Delivery · Main, Cantt/ })[0]!);
    fireEvent.click(await screen.findByRole("button", { name: "Pickup" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm location" }));
    await waitFor(() =>
      expect(fixture.paths.some((p) => p.includes("channel=Takeaway"))).toBe(true),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(JSON.parse(localStorage.getItem("dk.location.shop") ?? "{}").method).toBe("pickup");
  });

  it("sticky strip: Delivery|Pickup + branch visible, switching keeps branch", async () => {
    localStorage.setItem(
      "dk.location.shop",
      JSON.stringify({ method: "delivery", branchCode: "main", city: "Mirpur", area: "Cantt" }),
    );
    renderShop();
    await screen.findByText("Zinger Burger");
    const delivery = screen.getByRole("button", { name: "Delivery — We bring it to your home" });
    const pickup = screen.getByRole("button", { name: "Pickup — You come and take it" });
    expect(delivery.getAttribute("aria-pressed")).toBe("true");
    expect(pickup.getAttribute("aria-pressed")).toBe("false");
    expect(screen.getByRole("button", { name: /Branch Main, Cantt, Mirpur/ })).toBeTruthy();
    fireEvent.click(pickup);
    await waitFor(() =>
      expect(fixture.paths.some((p) => p.includes("channel=Takeaway"))).toBe(true),
    );
    expect(pickup.getAttribute("aria-pressed")).toBe("true");
    expect(JSON.parse(localStorage.getItem("dk.location.shop") ?? "{}")).toMatchObject({
      method: "pickup",
      branchCode: "main",
    });
    // Branch control reopens the location popup.
    fireEvent.click(screen.getByRole("button", { name: /Branch Main, Cantt, Mirpur/ }));
    expect(await screen.findByText("Choose delivery or pickup, then select your location.")).toBeTruthy();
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
    await screen.findByText("Choose delivery or pickup, then select your location.");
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
  it("sized food with add-ons: card shows sizes/add-ons and + opens choices, never silent add", async () => {
    fixture.sizedItem = true;
    localStorage.setItem("dk.location.shop", JSON.stringify({ method: "pickup", branchCode: "main", city: "Mirpur", area: "Cantt" }));
    renderShop();
    expect(await screen.findByText("Zinger Burger")).toBeTruthy();
    expect(screen.getByText(/Starting/)).toBeTruthy();
    expect(screen.getByText(/2 sizes/)).toBeTruthy();
    expect(screen.getByText(/Add-ons/)).toBeTruthy();
    fireEvent.click(await screen.findByRole("button", { name: /Choose options for Zinger Burger/ }));
    // Sheet: variant prices + add-on prices + must-pick plain words.
    expect(await screen.findByText(/Small/)).toBeTruthy();
    expect(screen.getByText(/Large/)).toBeTruthy();
    expect(screen.getByText(/Extra cheese/)).toBeTruthy();
    expect(screen.getAllByText(/Must pick/).length).toBeGreaterThan(0);
    // Pick Large + Extra cheese + Spicy sauce: total 550+50+30=630.
    fireEvent.click(screen.getByText(/Large/));
    fireEvent.click(screen.getByText(/Extra cheese/));
    fireEvent.click(screen.getByText(/Spicy sauce/));
    expect((await screen.findAllByText(/630/)).length).toBeGreaterThan(0);
  });

  it("menu load failure offers Try again (not only call us) and retry recovers", async () => {
    fixture.menuFails = true;
    localStorage.setItem("dk.location.shop", JSON.stringify({ method: "pickup", branchCode: "main", city: "Mirpur", area: "Cantt" }));
    renderShop();
    expect(await screen.findByText(/could not load the menu/)).toBeTruthy();
    fixture.menuFails = false;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Zinger Burger")).toBeTruthy();
  });

  it("published classic look + toggles + section order reach the customer", async () => {
    fixture.theme = {
      template: "classic", primaryColor: "maroon", accentColor: "charcoal",
      showCover: false, showAbout: true, showHours: false, showBranches: false,
      sectionOrder: ["about", "menu", "hours", "branches", "contact"],
    };
    fixture.coverUrl = "https://example.com/cover.jpg";
    localStorage.setItem("dk.location.shop", JSON.stringify({ method: "pickup", branchCode: "main", city: "Mirpur", area: "Cantt" }));
    const { container } = renderShop();
    await screen.findByText("Zinger Burger");
    const root = container.querySelector(".sf-root") as HTMLElement;
    expect(root.getAttribute("data-template")).toBe("classic");
    expect(root.style.getPropertyValue("--sf-primary")).toBe("#7F1D2D");
    expect(container.querySelector('[data-shop-hero="classic"]')).toBeTruthy();
    // Cover hidden as published; about before menu as ordered; hours/branches hidden.
    expect(container.querySelector('img[src="https://example.com/cover.jpg"]')).toBeNull();
    const order = [...container.querySelectorAll("[data-shop-section-order]")].map((el) =>
      el.getAttribute("data-shop-section-order"),
    );
    expect(order).toEqual(["about", "menu", "contact"]);
    expect(screen.getByText("Family recipes since 1998.")).toBeTruthy();
    expect(screen.queryByText("Opening hours")).toBeNull();
    // No invented hero copy.
    expect(screen.queryByText(/Fresh food, delivered fast/)).toBeNull();
    expect(screen.queryByText(/satisfy every craving/)).toBeNull();
  });

  it("sized food in picture view still shows its starting price", async () => {
    fixture.sizedItem = true;
    localStorage.setItem("dk.location.shop", JSON.stringify({ method: "pickup", branchCode: "main", city: "Mirpur", area: "Cantt" }));
    renderShop();
    await screen.findByText("Zinger Burger");
    fireEvent.click(screen.getByRole("button", { name: "Picture view" }));
    expect(screen.getByText(/Starting/)).toBeTruthy();
    expect(screen.getByText(/350/)).toBeTruthy();
    expect(screen.getByText(/2 sizes/)).toBeTruthy();
  });

});
