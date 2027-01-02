import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import StorefrontPage from "./StorefrontPage";
import { storedCartLines } from "./cart";
import { ApiProblem } from "@/lib/api/problem";

/* Mutable fixture the mocked API reads; each test sets it before render. */
const fixture = vi.hoisted(() => ({
  channels: { dineIn: true, takeaway: true, whatsAppOrdering: false, delivery: true },
  isOpen: true,
  paths: [] as string[],
  theme: null as unknown,
  coverUrl: null as string | null,
  showCover: null as boolean | null,
  twoBranches: false,
  twoSections: false,
  storeWhatsApp: "+923001234567" as string | null,
  branchWhatsApp: "+923001234567" as string | null,
  availabilityUnknown: false,
  soldOut: false,
  sizedItem: false,
  menuFails: false,
  manyItems: false,
  profileError: null as unknown,
  /* FQA-020: when > 0, the menu is this many sections of 90 foods
   * each ("Cat <s>" / "Food <s>-<i>") instead of the small fixture. */
  largeSections: 0,
}));

vi.mock("@/lib/api/client", () => ({
  apiRequest: vi.fn(async (path: string) => {
    fixture.paths.push(path);
    if (path === "/s/shop" && fixture.profileError) throw fixture.profileError;
    if (path === "/s/shop") {
      return {
        slug: "shop",
        name: "Shop",
        descriptionShort: null,
        descriptionFull: "Family recipes since 1998.",
        logoUrl: null,
        coverUrl: fixture.coverUrl,
        showCover: fixture.showCover,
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
      if (fixture.largeSections > 0) {
        return {
          storeName: "Shop",
          branchCode: "main",
          sections: Array.from({ length: fixture.largeSections }, (_, s) => ({
            name: `Cat ${s}`,
            items: Array.from({ length: 90 }, (_, i) => ({
              name: `Food ${s}-${i}`, description: null, imageUrl: null, price: 100,
              orderCode: `L${s}-${i}.0`, isAvailable: true, variants: [], modifierGroups: [],
            })),
          })),
        };
      }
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
              ...(fixture.manyItems
                ? Array.from({ length: 9 }, (_, i) => ({
                    name: `Side ${i + 1}`, description: null, imageUrl: null, price: 100 + i,
                    orderCode: `9-${i}.0`, isAvailable: true, variants: [], modifierGroups: [],
                  }))
                : []),
            ],
          },
        ],
      };
    }
    throw new Error(`unexpected ${path}`);
  }),
}));

function renderShop(initial = "/shop") {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[initial]}>
        <Routes>
          <Route path="/:slug" element={<StorefrontPage />} />
          <Route path="/:slug/b/:branchCode" element={<StorefrontPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("mandatory location gate + order type (GloriaFood)", () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    fixture.paths = [];
    fixture.theme = null;
    fixture.coverUrl = null;
    fixture.showCover = null;
    fixture.twoBranches = false;
    fixture.twoSections = false;
    fixture.isOpen = true;
    fixture.storeWhatsApp = "+923001234567";
    fixture.branchWhatsApp = "+923001234567";
    fixture.availabilityUnknown = false;
    fixture.soldOut = false;
    fixture.sizedItem = false;
    fixture.menuFails = false;
    fixture.manyItems = false;
    fixture.profileError = null;
    fixture.channels = { dineIn: true, takeaway: true, whatsAppOrdering: false, delivery: true };
  });


  it("first visit: mandatory popup, menu not rendered, no dismissal, Continue required", async () => {
    renderShop();
    expect(await screen.findByRole("heading", { name: "Choose your location" })).toBeTruthy();
    // Real branch-derived city/branch, never invented; single branch
    // preselects once the branches read lands (the gate heading can
    // render first — asserting synchronously raced that read).
    await waitFor(() =>
      expect((screen.getByLabelText("City") as HTMLInputElement).value).toBe("Mirpur"),
    );
    expect((screen.getByLabelText("Branch") as HTMLInputElement).value).toBe("Main");
    // No close-to-browse any more (owner 2026-12-16): no X, no Cancel,
    // Escape does nothing, and the menu is not in the DOM behind it.
    expect(screen.queryByRole("button", { name: "Close" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
    expect(screen.queryByText("Zinger Burger")).toBeNull();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(screen.queryByText("Zinger Burger")).toBeNull();
    // Preselect alone is not a bypass: Continue is the only way in.
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(await screen.findByText("Zinger Burger")).toBeTruthy();
  });

  it("cart deep link (?cart=1) cannot bypass the gate", async () => {
    renderShop("/shop?cart=1");
    expect(await screen.findByRole("heading", { name: "Choose your location" })).toBeTruthy();
    expect(screen.queryByText("Zinger Burger")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(await screen.findByText("Zinger Burger")).toBeTruthy();
  });

  it("confirming delivery + branch enables ordering and remembers it", async () => {
    renderShop();
    await screen.findByRole("heading", { name: "Choose your location" });
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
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
    expect(screen.getAllByRole("button", { name: /Delivery · Main, Cantt.*tap to change branch/ }).length).toBeGreaterThan(0);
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
    expect(screen.getAllByRole("button", { name: /Pickup · Main, Cantt.*tap to change branch/ }).length).toBeGreaterThan(0);
  });

  it("stale saved branch reopens the popup with a plain explanation", async () => {
    localStorage.setItem(
      "dk.location.shop",
      JSON.stringify({ method: "delivery", branchCode: "gone", city: null, area: null }),
    );
    renderShop();
    expect(await screen.findByText(/no longer available/)).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Choose your location" })).toBeTruthy();
    expect(screen.queryByText("Zinger Burger")).toBeNull();
    expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
  });

  it("header location control reopens popup to change method, same branch", async () => {
    localStorage.setItem(
      "dk.location.shop",
      JSON.stringify({ method: "delivery", branchCode: "main", city: "Mirpur", area: "Cantt" }),
    );
    renderShop();
    await screen.findByText("Zinger Burger");
    fireEvent.click(screen.getAllByRole("button", { name: /Delivery · Main, Cantt.*tap to change branch/ })[0]!);
    fireEvent.click(await screen.findByRole("button", { name: "Pickup" }));
    fireEvent.click(screen.getByRole("button", { name: "Open Store" }));
    await waitFor(() =>
      expect(fixture.paths.some((p) => p.includes("channel=Takeaway"))).toBe(true),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(JSON.parse(localStorage.getItem("dk.location.shop") ?? "{}").method).toBe("pickup");
  });

  it("no location strip below the hero (owner order 2026-12-15); top-bar location still works", async () => {
    localStorage.setItem(
      "dk.location.shop",
      JSON.stringify({ method: "delivery", branchCode: "main", city: "Mirpur", area: "Cantt" }),
    );
    renderShop();
    await screen.findByText("Zinger Burger");
    expect(screen.queryByRole("button", { name: "Delivery — We bring it to your home" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Pickup — You come and take it" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Branch Main, Cantt, Mirpur/ })).toBeNull();
    // Method/branch change still reachable from the top bar.
    fireEvent.click(screen.getAllByRole("button", { name: /Delivery · Main, Cantt.*tap to change branch/ })[0]!);
    expect(await screen.findByRole("heading", { name: "Open Store" })).toBeTruthy();
  });

  it("closed shop: menu browsable, closed words shown, Add present but disabled", async () => {
    fixture.isOpen = false;
    localStorage.setItem(
      "dk.location.shop",
      JSON.stringify({ method: "delivery", branchCode: "main", city: "Mirpur", area: "Cantt" }),
    );
    renderShop();
    expect(await screen.findByText("Zinger Burger")).toBeTruthy();
    expect(screen.getAllByText(/Closed now/).length).toBeGreaterThan(0);
    // Add stays on the card, disabled with the plain reason — never missing.
    const add = screen.getByRole("button", { name: "Closed now — Zinger Burger" }) as HTMLButtonElement;
    expect(add.disabled).toBe(true);
    expect(add.textContent).toContain("Closed now");
  });

  it("no dine-in choice is ever offered on the storefront", async () => {
    renderShop();
    await screen.findByRole("heading", { name: "Choose your location" });
    expect(screen.queryByRole("button", { name: /Eat here|Dine-in/ })).toBeNull();
  });

  it("branch link lands on the shop page gate — no branch links (owner 2027-01-02)", async () => {
    renderShop("/shop/b/nope");
    // Branch choice happens inside the shop page gate, never by link.
    expect(await screen.findByRole("heading", { name: "Choose your location" })).toBeTruthy();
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

  it("no WhatsApp ordering bypass or floating button on the menu page", async () => {
    // Owner c64e765 removed the WhatsApp floating button from the
    // storefront. The shared footer now carries a plain WhatsApp
    // contact link for the saved branch (empty chat, never an
    // ordering bypass) — that is the only WhatsApp link allowed.
    localStorage.setItem(
      "dk.location.shop",
      JSON.stringify({ method: "delivery", branchCode: "main", city: "Mirpur", area: "Cantt" }),
    );
    renderShop();
    await screen.findByText("Zinger Burger");
    expect(screen.queryByText(/Order on WhatsApp/i)).toBeNull();
    const whatsAppLinks = screen.getAllByRole("link", { name: /WhatsApp/i });
    expect(whatsAppLinks).toHaveLength(1);
    expect(whatsAppLinks[0]!.getAttribute("href")).toMatch(/^https:\/\/wa\.me\/\d+$/);
    expect(screen.getAllByRole("link", { name: /Contact us/i }).length).toBeGreaterThan(0);
  });

  // B-01: backend-down ends in a plain error + retry that names the
  // actual failure — server unreachable vs device offline vs
  // permission — never a generic "check your connection".
  it("profile server-unreachable: plain server error + Try again", async () => {
    fixture.profileError = new ApiProblem(
      0,
      "network.server_unreachable",
      "We could not reach the server. Please try again in a moment.",
    );
    renderShop();
    expect(await screen.findByRole("heading", { name: "We could not load this shop" }, { timeout: 5000 })).toBeTruthy();
    expect(screen.getByText(/could not reach the server/i)).toBeTruthy();
    expect(screen.queryByText(/check your connection/i)).toBeNull();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });

  it("profile offline: plain no-internet error + Try again", async () => {
    fixture.profileError = new ApiProblem(
      0,
      "network.offline",
      "No internet connection. Check your connection and try again.",
    );
    renderShop();
    expect(await screen.findByText(/No internet connection/i, undefined, { timeout: 5000 })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });

  it("profile permission refusal: plain permission words, not connection blame", async () => {
    fixture.profileError = new ApiProblem(
      403,
      "http.403",
      "You do not have permission for this, or it is not included in your plan.",
    );
    renderShop();
    expect(await screen.findByText(/do not have permission/i)).toBeTruthy();
    expect(screen.queryByText(/check your connection/i)).toBeNull();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });
  it("sized food with add-ons: card shows sizes/add-ons and + opens choices, never silent add", async () => {
    fixture.sizedItem = true;
    localStorage.setItem("dk.location.shop", JSON.stringify({ method: "pickup", branchCode: "main", city: "Mirpur", area: "Cantt" }));
    renderShop();
    expect(await screen.findByText("Zinger Burger")).toBeTruthy();
    expect(screen.getByText(/Starting/)).toBeTruthy();
    expect(screen.getByText(/2 sizes/)).toBeTruthy();
    expect(screen.getByText(/Extra choices/)).toBeTruthy();
    fireEvent.click(await screen.findByRole("button", { name: /Add to Cart — choose options for Zinger Burger/ }));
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
    // First-paint retry (WS-11) runs once before the error state shows.
    expect(await screen.findByText(/could not load the menu/, undefined, { timeout: 3000 })).toBeTruthy();
    fixture.menuFails = false;
    fixture.manyItems = false;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Zinger Burger")).toBeTruthy();
  });

  it("published classic look + toggles + section order reach the customer", async () => {
    fixture.theme = {
      template: "classic", primaryColor: "maroon", accentColor: "charcoal",
      showAbout: true, showHours: false,
      sectionOrder: ["about", "menu", "hours", "branches", "contact"],
    };
    fixture.coverUrl = "https://example.com/cover.jpg";
    fixture.showCover = false;
    localStorage.setItem("dk.location.shop", JSON.stringify({ method: "pickup", branchCode: "main", city: "Mirpur", area: "Cantt" }));
    const { container } = renderShop();
    await screen.findByText("Zinger Burger");
    const root = container.querySelector(".sf-root") as HTMLElement;
    expect(root.getAttribute("data-template")).toBe("classic");
    expect(root.style.getPropertyValue("--sf-primary")).toBe("#7F1D2D");
    expect(container.querySelector('[data-shop-hero="classic"]')).toBeTruthy();
    // Cover hidden as published. v6: menu page is menu only — About
    // is its own page (footer/menu link), never a menu section, and
    // the hero never carries an opening-hours button.
    expect(container.querySelector('img[src="https://example.com/cover.jpg"]')).toBeNull();
    const order = [...container.querySelectorAll("[data-shop-section-order]")].map((el) =>
      el.getAttribute("data-shop-section-order"),
    );
    expect(order).toEqual(["menu"]);
    expect(screen.queryByText("Family recipes since 1998.")).toBeNull();
    expect(screen.queryByRole("heading", { name: "Opening hours" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Opening hours" })).toBeNull();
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

  /* Regression (owner 2026-12-16): the Add button must be on every
   * product card in every layout — Compact (default), List, Picture —
   * and in search results (same cards). It was hidden whenever ordering
   * was gated (no location yet / closed / call-to-order). */
  describe.each([
    ["Compact view", null],
    ["List view", "List view"],
    ["Picture view", "Picture view"],
  ] as const)("Add button on cards — %s", (_label, toggle) => {
    const pickLayout = async () => {
      await screen.findByText("Zinger Burger");
      if (toggle) fireEvent.click(screen.getByRole("button", { name: toggle }));
    };
    const seedLocation = () =>
      localStorage.setItem("dk.location.shop", JSON.stringify({ method: "pickup", branchCode: "main", city: "Mirpur", area: "Cantt" }));

    it("simple food: Add visible, tap adds, repeat tap updates the same line", async () => {
      seedLocation();
      renderShop();
      await pickLayout();
      const add = await screen.findByRole("button", { name: "Add to Cart — Zinger Burger" });
      fireEvent.click(add);
      // Added ✓ feedback on text buttons; the List + shows ✓.
      expect(add.textContent).toContain("✓");
      fireEvent.click(add);
      await waitFor(() => {
        const lines = storedCartLines("shop", "main");
        expect(lines).toHaveLength(1);
        expect(lines[0]).toMatchObject({ orderCode: "1-0.0", quantity: 2, unitPrice: 450 });
      });
    });

    it("no location yet: menu unreachable behind the mandatory gate, nothing can be added", async () => {
      renderShop();
      await screen.findByRole("heading", { name: "Choose your location" });
      // With the mandatory gate the no-location Add state is
      // unreachable on the normal storefront: no card, no Add button.
      expect(screen.queryByText("Zinger Burger")).toBeNull();
      expect(screen.queryByRole("button", { name: /Add Zinger Burger/ })).toBeNull();
      expect(storedCartLines("shop", "main")).toHaveLength(0);
      // Continue (single branch preselected) is the way in; then Add works.
      fireEvent.click(screen.getByRole("button", { name: "Continue" }));
      await pickLayout();
      expect(screen.getByRole("button", { name: "Add to Cart — Zinger Burger" })).toBeTruthy();
    });

    it("closed: Add visible but disabled with the reason", async () => {
      fixture.isOpen = false;
      seedLocation();
      renderShop();
      await pickLayout();
      const add = screen.getByRole("button", { name: "Closed now — Zinger Burger" }) as HTMLButtonElement;
      expect(add.disabled).toBe(true);
    });

    it("sold out: plain Finished state, no Add", async () => {
      fixture.soldOut = true;
      seedLocation();
      renderShop();
      await pickLayout();
      expect(screen.getByText("Finished")).toBeTruthy();
      expect(screen.queryByRole("button", { name: /Add Zinger Burger/ })).toBeNull();
    });

    it("sized food with required add-ons: Add opens choices, never bypasses", async () => {
      fixture.sizedItem = true;
      seedLocation();
      renderShop();
      await pickLayout();
      fireEvent.click(await screen.findByRole("button", { name: "Add to Cart — choose options for Zinger Burger" }));
      expect((await screen.findAllByText(/Must pick/)).length).toBeGreaterThan(0);
      expect(storedCartLines("shop", "main")).toHaveLength(0);
    });
  });

  it("search results keep the Add button (Compact default)", async () => {
    fixture.manyItems = true;
    localStorage.setItem("dk.location.shop", JSON.stringify({ method: "pickup", branchCode: "main", city: "Mirpur", area: "Cantt" }));
    renderShop();
    await screen.findByText("Zinger Burger");
    fireEvent.change(screen.getByLabelText("Search food…"), { target: { value: "zinger" } });
    expect(screen.getByRole("button", { name: "Add to Cart — Zinger Burger" })).toBeTruthy();
    expect(screen.queryByText("Side 1")).toBeNull();
  });

});

describe("E-14 shop cart Change + E-06 branch switch warning", () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    fixture.twoBranches = false;
    fixture.sizedItem = true;
    fixture.soldOut = false;
    fixture.isOpen = true;
    fixture.menuFails = false;
    fixture.manyItems = false;
    fixture.twoSections = false;
    localStorage.setItem(
      "dk.location.shop",
      JSON.stringify({ method: "pickup", branchCode: "main", city: "Mirpur", area: "Cantt" }),
    );
  });

  it("Change in the cart drawer edits size/extras in place; totals update", async () => {
    renderShop();
    await screen.findByText("Zinger Burger");
    fireEvent.click(await screen.findByRole("button", { name: /Add to Cart — choose options for Zinger Burger/ }));
    fireEvent.click(await screen.findByText(/Large/));
    fireEvent.click(screen.getByText(/Garlic sauce/));
    fireEvent.click(screen.getByRole("button", { name: /Add ·/ }));
    fireEvent.click(await screen.findByRole("button", { name: /^1 Cart Rs/ }));
    expect(await screen.findByText("Pickup · Main")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Change Zinger Burger" }));
    // Prefilled: Large + Garlic sauce, button says Update.
    expect(await screen.findByRole("button", { name: /Update order/ })).toBeTruthy();
    fireEvent.click(screen.getByText(/Small/));
    fireEvent.click(screen.getByText(/Extra cheese/));
    fireEvent.click(screen.getByRole("button", { name: /Update order/ }));
    // Back in the drawer (place preserved): Small + cheese = Rs 400.
    expect(await screen.findByText("Food total")).toBeTruthy();
    expect(screen.getAllByText(/Rs 400/).length).toBeGreaterThan(0);
    const stored = storedCartLines("shop", "main");
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({ variantName: "Small", quantity: 1 });
    expect(stored[0]!.modifiers.map((m: { name: string }) => m.name).sort()).toEqual([
      "Extra cheese",
      "Garlic sauce",
    ]);
  });

  it("switching branch with items warns; old cart stays saved for its branch", async () => {
    fixture.twoBranches = true;
    sessionStorage.setItem(
      "dk.cart.shop.main",
      JSON.stringify([
        { key: "1-0.0|||", orderCode: "1-0.0", name: "Zinger Burger", unitPrice: 350, quantity: 2, modifiers: [] },
      ]),
    );
    renderShop();
    await screen.findByText("Zinger Burger");
    fireEvent.click(screen.getAllByRole("button", { name: /Pickup · Main, Cantt.*tap to change branch/ })[0]!);
    expect(await screen.findByRole("heading", { name: "Open Store" })).toBeTruthy();
    fireEvent.click(screen.getByLabelText("Branch"));
    fireEvent.click(screen.getByRole("option", { name: /West/ }));
    expect(await screen.findByText(/2 items in your order for Main/)).toBeTruthy();
    expect(screen.getByText(/stay saved for Main/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Keep my order & switch" }));
    await waitFor(() =>
      expect(JSON.parse(localStorage.getItem("dk.location.shop") ?? "{}").branchCode).toBe("west"),
    );
    // Main's cart untouched; West starts with its own (empty) cart.
    expect(storedCartLines("shop", "main")).toHaveLength(1);
    expect(storedCartLines("shop", "west")).toHaveLength(0);
  });

  it("P1-2 start fresh clears stored cart synchronously; switch back stays empty", async () => {
    fixture.twoBranches = true;
    sessionStorage.setItem(
      "dk.cart.shop.main",
      JSON.stringify([
        { key: "1-0.0|||", orderCode: "1-0.0", name: "Zinger Burger", unitPrice: 350, quantity: 2, modifiers: [] },
      ]),
    );
    renderShop();
    await screen.findByText("Zinger Burger");
    fireEvent.click(screen.getAllByRole("button", { name: /Pickup · Main, Cantt.*tap to change branch/ })[0]!);
    expect(await screen.findByRole("heading", { name: "Open Store" })).toBeTruthy();
    fireEvent.click(screen.getByLabelText("Branch"));
    fireEvent.click(screen.getByRole("option", { name: /West/ }));
    expect(await screen.findByText(/2 items in your order for Main/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Clear my Main order and start fresh/ }));
    fireEvent.click(
      screen.getByRole("button", { name: /Tap again to clear my Main order and switch/ }),
    );
    await waitFor(() =>
      expect(JSON.parse(localStorage.getItem("dk.location.shop") ?? "{}").branchCode).toBe("west"),
    );
    // The stored Main cart is gone NOW — not resurrected by the
    // provider re-keying to West in the same tap.
    expect(storedCartLines("shop", "main")).toHaveLength(0);
    // Switch back to Main: still empty, no resurrection.
    fireEvent.click(screen.getAllByRole("button", { name: /Pickup · West.*tap to change branch/ })[0]!);
    expect(await screen.findByRole("heading", { name: "Open Store" })).toBeTruthy();
    fireEvent.click(screen.getByLabelText("Branch"));
    fireEvent.click(screen.getByRole("option", { name: /Main/ }));
    fireEvent.click(screen.getByRole("button", { name: "Open Store" }));
    await waitFor(() =>
      expect(JSON.parse(localStorage.getItem("dk.location.shop") ?? "{}").branchCode).toBe("main"),
    );
    expect(storedCartLines("shop", "main")).toHaveLength(0);
    expect(screen.queryByRole("button", { name: /^2 Cart Rs/ })).toBeNull();
  });

  it("E-17: card has single-interactive semantics — name button opens popup, Add is separate", async () => {
    fixture.sizedItem = false;
    localStorage.setItem("dk.location.shop", JSON.stringify({ method: "pickup", branchCode: "main", city: "Mirpur", area: "Cantt" }));
    renderShop();
    const see = await screen.findByRole("button", { name: "See Zinger Burger" });
    const add = await screen.findByRole("button", { name: "Add to Cart — Zinger Burger" });
    // No nested interactives: neither button contains the other, and
    // no ancestor is itself a button-role card.
    expect(see.contains(add)).toBe(false);
    expect(add.contains(see)).toBe(false);
    expect(see.parentElement?.closest('[role="button"]')).toBeNull();
    fireEvent.click(see);
    expect(await screen.findByRole("dialog")).toBeTruthy();
  });

  it("FA-RW-12: dine-in-only branch browses the menu, Add says order at your table", async () => {
    // beforeEach seeds a saved pickup selection, which is now stale
    // for a dine-in-only branch: the gate must clear that seed, offer
    // Dine-in, and the confirmed dine-in selection must survive (a
    // late-flushing clear effect once wiped it — VER-FE-002).
    fixture.sizedItem = false;
    fixture.channels = { dineIn: true, takeaway: false, whatsAppOrdering: false, delivery: false };
    renderShop();
    expect(await screen.findByRole("heading", { name: "Choose your location" })).toBeTruthy();
    // The sheet itself defaults to Dine-in for a dine-in-only branch
    // (delivery/pickup are not offered, so Continue could never be
    // enabled on them) — pin that, not just the outcome.
    expect(screen.getByRole("button", { name: "Dine-in" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(await screen.findByText("Zinger Burger")).toBeTruthy();
    expect(JSON.parse(localStorage.getItem("dk.location.shop") ?? "{}")).toMatchObject({
      method: "dinein",
      branchCode: "main",
    });
    // findBy, not getBy: the dine-in banner resolves on its own
    // query and can land after the menu text under suite load.
    // Assert the full rendered banner sentence, not a fragment.
    expect(
      await screen.findByText(
        (_content, element) =>
          element?.tagName === "P" &&
          /^Dine-in only at Main\. See the menu here, then scan the QR code on your table to order — or call us\.$/.test(
            (element.textContent ?? "").replace(/\s+/g, " ").trim(),
          ),
      ),
    ).toBeTruthy();
    expect(screen.getByText(/scan the QR code on your table/)).toBeTruthy();
    const add = screen.getByRole("button", { name: "Order at your table — Zinger Burger" }) as HTMLButtonElement;
    expect(add.disabled).toBe(true);
    // Menu was read on the dine-in channel, not delivery/pickup.
    expect(fixture.paths.some((path) => path.includes("channel=DineIn"))).toBe(true);
  });
});

describe("Q-04 search/tabs/view-mode", () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    fixture.twoSections = true;
    fixture.twoBranches = false;
    fixture.channels = { dineIn: true, takeaway: true, whatsAppOrdering: false, delivery: true };
    fixture.theme = null;
    fixture.coverUrl = null;
    fixture.storeWhatsApp = "+923001234567";
    fixture.branchWhatsApp = "+923001234567";
    fixture.availabilityUnknown = false;
    fixture.soldOut = false;
    fixture.menuFails = false;
    fixture.sizedItem = false;
    fixture.manyItems = true; // search box shows above 8 foods
    fixture.isOpen = true;
    localStorage.setItem("dk.location.shop", JSON.stringify({ method: "pickup", branchCode: "main", city: "Mirpur", area: "Cantt" }));
  });

  it("category tabs compose with search: no dead tabs for unmatched categories", async () => {
    renderShop();
    await screen.findByText("Zinger Burger");
    expect(screen.getByRole("button", { name: "Drinks" })).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Search food…"), { target: { value: "zinger" } });
    expect(screen.queryByRole("button", { name: "Drinks" })).toBeNull();
    expect(screen.queryByText("Mint Cooler")).toBeNull();
  });

  it("search matches the category name", async () => {
    renderShop();
    await screen.findByText("Zinger Burger");
    fireEvent.change(screen.getByLabelText("Search food…"), { target: { value: "drinks" } });
    expect(screen.getByText("Mint Cooler")).toBeTruthy();
    expect(screen.queryByText("Zinger Burger")).toBeNull();
  });

  it("view mode is remembered per shop; Compact stays first-visit default", async () => {
    const first = renderShop();
    await screen.findByText("Zinger Burger");
    expect(screen.getByRole("button", { name: "Compact view" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Picture view" }));
    expect(localStorage.getItem("dk.viewMode.shop")).toBe("grid");
    first.unmount();
    renderShop();
    await screen.findByText("Zinger Burger");
    expect(screen.getByRole("button", { name: "Picture view" }).getAttribute("aria-pressed")).toBe("true");
  });
});

// Rendering hundreds of cards in jsdom is slow under suite load;
// these tests get a longer timeout than the 5s default.
describe("FQA-020 progressive rendering on huge menus", { timeout: 20_000 }, () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    fixture.twoSections = false;
    fixture.twoBranches = false;
    fixture.channels = { dineIn: true, takeaway: true, whatsAppOrdering: false, delivery: true };
    fixture.isOpen = true;
    fixture.menuFails = false;
    fixture.sizedItem = false;
    fixture.soldOut = false;
    fixture.manyItems = false;
    fixture.largeSections = 3; // 3 sections x 90 foods = 270 > 240 threshold
    localStorage.setItem("dk.location.shop", JSON.stringify({ method: "pickup", branchCode: "main", city: "Mirpur", area: "Cantt" }));
  });

  afterEach(() => {
    fixture.largeSections = 0;
    vi.unstubAllGlobals();
    // jsdom has no scrollIntoView; remove the test double again.
    delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
  });

  it("small menu renders everything with no Show more button (unchanged)", async () => {
    fixture.largeSections = 0;
    fixture.manyItems = true; // 10 foods
    renderShop();
    expect(await screen.findByText("Side 9")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Show more foods/ })).toBeNull();
  });

  it("large menu renders only the initial budget; Show more reveals the rest", async () => {
    renderShop();
    // First 120 foods: all of Cat 0, first 30 of Cat 1.
    expect(await screen.findByText("Food 0-89")).toBeTruthy();
    expect(screen.getByText("Food 1-29")).toBeTruthy();
    expect(screen.queryByText("Food 1-30")).toBeNull();
    expect(screen.queryByText("Food 2-0")).toBeNull();
    // Every category still has a tab, even unrendered ones.
    expect(screen.getByRole("button", { name: "Cat 2" })).toBeTruthy();
    const more = screen.getByRole("button", { name: "Show more foods (150 more)" });
    fireEvent.click(more);
    expect(await screen.findByText("Food 2-89")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Show more foods/ })).toBeNull();
  });

  it("scroll sentinel reveals the next chunk without a tap", async () => {
    const callbacks: IntersectionObserverCallback[] = [];
    class MockIntersectionObserver {
      constructor(cb: IntersectionObserverCallback) {
        callbacks.push(cb);
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    }
    vi.stubGlobal("IntersectionObserver", MockIntersectionObserver);
    renderShop();
    await screen.findByText("Food 1-29");
    expect(screen.queryByText("Food 2-0")).toBeNull();
    const target = document.getElementById("menu-section-0")!;
    act(() => {
      for (const cb of [...callbacks]) {
        cb(
          [{ isIntersecting: true, target } as unknown as IntersectionObserverEntry],
          {} as IntersectionObserver,
        );
      }
    });
    expect(await screen.findByText("Food 2-89")).toBeTruthy();
  });

  it("category tap on an unrendered section reveals it, then scrolls to it", async () => {
    const scrolledTo: string[] = [];
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolledTo.push(this.id);
    };
    renderShop();
    await screen.findByText("Food 1-29");
    expect(document.getElementById("menu-section-2")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Cat 2" }));
    expect(await screen.findByText("Food 2-89")).toBeTruthy();
    await waitFor(() => expect(scrolledTo).toContain("menu-section-2"));
  });

  it("search keeps the true count, budgets the results, category jump works, clearing resets", async () => {
    const scrolledTo: string[] = [];
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolledTo.push(this.id);
    };
    renderShop();
    await screen.findByText("Food 1-29");
    // Reveal everything first, so the search reset is observable.
    fireEvent.click(screen.getByRole("button", { name: /Show more foods/ }));
    expect(await screen.findByText("Food 2-89")).toBeTruthy();

    fireEvent.change(screen.getByLabelText("Search food…"), { target: { value: "food" } });
    // Count text is the true total found, not the rendered budget.
    expect(await screen.findByText(/270 food found/)).toBeTruthy();
    await waitFor(() => expect(screen.queryByText("Food 2-0")).toBeNull());
    expect(screen.getByRole("button", { name: "Show more foods (150 more)" })).toBeTruthy();

    // Category jump while searching reveals the target then scrolls.
    fireEvent.click(screen.getByRole("button", { name: "Cat 2" }));
    expect(await screen.findByText("Food 2-89")).toBeTruthy();
    await waitFor(() => expect(scrolledTo).toContain("menu-section-2"));

    // Clearing the search resets the budget to the first screenful.
    fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
    await waitFor(() => expect(screen.queryByText("Food 2-0")).toBeNull());
    expect(screen.getByText("Food 1-29")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Show more foods (150 more)" })).toBeTruthy();
  });
});
