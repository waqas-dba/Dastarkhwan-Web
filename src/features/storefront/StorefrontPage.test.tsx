import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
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

  it("browse-first: no sheet before browsing; only enabled types, dine-in QR hint only", async () => {
    fixture.channels = { dineIn: true, takeaway: false, whatsAppOrdering: false, delivery: true };
    renderShop();
    // Menu is reachable immediately — no auto-opening order-type sheet.
    expect(await screen.findByText("Zinger Burger")).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByText("How do you want your food?")).toBeNull();
    expect(screen.getAllByRole("button", { name: /Delivery/ }).length).toBeGreaterThan(0);
    expect(screen.queryAllByRole("button", { name: /^Pickup/ }).length).toBe(0);
    expect(screen.queryByRole("button", { name: /Eat here|Dine-in/ })).toBeNull();
    expect(screen.getAllByText(/Scan the QR code on your table/).length).toBeGreaterThan(0);
  });

  it("prompts for order type only at cart/checkout when unset, then continues", async () => {
    renderShop();
    const addBtn = await screen.findByRole("button", { name: "Add Zinger Burger" });
    await waitFor(() => expect((addBtn as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(addBtn);
    fireEvent.click((await screen.findAllByRole("button", { name: /View order/ }))[0]!);
    const drawer = await screen.findByRole("dialog", { name: "Your order" });
    fireEvent.click(within(drawer).getByRole("button", { name: "Continue to checkout" }));
    // Now — and only now — the choice prompt appears.
    expect(await screen.findByText("How do you want your food?")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Pickup You come and take it/ }));
    expect(localStorage.getItem("dk.orderType.shop.main")).toBe("pickup");
  });

  it("choosing a type in the segmented control fetches that channel and remembers it", async () => {
    renderShop();
    await screen.findByText("Zinger Burger");
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Delivery — We bring it to your home" }));
    await waitFor(() =>
      expect(fixture.paths.some((p) => p.includes("channel=Delivery"))).toBe(true),
    );
    expect(localStorage.getItem("dk.orderType.shop.main")).toBe("delivery");
    // The choice lives once: only the sticky segmented control offers it.
    expect(screen.getByRole("button", { name: "Delivery — We bring it to your home" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.queryByRole("button", { name: /^Delivery$/ })).toBeNull();
  });

  it("remembered choice loads the channel menu directly", async () => {
    localStorage.setItem("dk.orderType.shop.main", "pickup");
    renderShop();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Pickup — You come and take it" }).getAttribute("aria-pressed")).toBe("true"),
    );
    await waitFor(() =>
      expect(fixture.paths.some((p) => p.includes("channel=Takeaway"))).toBe(true),
    );
  });

  it("switching type in the segmented control refetches the menu for the new channel", async () => {
    localStorage.setItem("dk.orderType.shop.main", "delivery");
    renderShop();
    await screen.findByText("Zinger Burger");
    fireEvent.click(screen.getByRole("button", { name: "Pickup — You come and take it" }));
    await waitFor(() =>
      expect(fixture.paths.some((p) => p.includes("channel=Takeaway"))).toBe(true),
    );
    expect(screen.getByRole("button", { name: "Pickup — You come and take it" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("closed shop: order types greyed with the opening time, menu browsable, Add disabled", async () => {
    fixture.isOpen = false;
    fixture.channels = { dineIn: false, takeaway: false, whatsAppOrdering: false, delivery: false };
    renderShop();
    expect(await screen.findByRole("heading", { name: "The menu" })).toBeTruthy();
    // The segmented control carries the closed reason.
    const deliveryCards = screen.getAllByRole("button", {
      name: /Delivery.*Closed now/,
    }) as HTMLButtonElement[];
    expect(deliveryCards.length).toBeGreaterThan(0);
    expect(deliveryCards.every((b) => b.disabled)).toBe(true);
    expect(screen.getAllByText(/Closed now · Opens/).length).toBeGreaterThan(0);
    expect(screen.queryByRole("dialog")).toBeNull();
    const add = (await screen.findByRole("button", {
      name: "Add Zinger Burger",
    })) as HTMLButtonElement;
    expect(add.disabled).toBe(true);
    expect(screen.getAllByText("Closed now").length).toBeGreaterThan(0);
  });

  it("sticky switcher switches type in one tap without reopening the popup", async () => {
    localStorage.setItem("dk.orderType.shop.main", "delivery");
    renderShop();
    const pickup = await screen.findByRole("button", { name: "Pickup — You come and take it" });
    fireEvent.click(pickup);
    await waitFor(() =>
      expect(fixture.paths.some((p) => p.includes("channel=Takeaway"))).toBe(true),
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(localStorage.getItem("dk.orderType.shop.main")).toBe("pickup");
  });

  it("plain item adds in one tap and becomes a quantity stepper", async () => {
    localStorage.setItem("dk.orderType.shop.main", "pickup");
    renderShop();
    const addBtn = await screen.findByRole("button", { name: "Add Zinger Burger" });
    // A-15: Add is disabled while the channel menu updates; wait for it.
    await waitFor(() => expect((addBtn as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(addBtn);
    expect((await screen.findAllByRole("button", { name: "More Zinger Burger" })).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/View order/).length).toBeGreaterThan(0);
  });
  it("does not bypass checkout for WhatsApp ordering; keeps a contact link in the visit panel", async () => {
    fixture.channels = { dineIn: true, takeaway: true, whatsAppOrdering: true, delivery: true };
    renderShop();
    await screen.findByRole("heading", { name: "The menu" });
    expect(screen.queryByText(/Order on WhatsApp/i)).toBeNull();
    const contacts = screen.getAllByRole("link", { name: /WhatsApp us/i });
    expect(contacts.length).toBeGreaterThan(0);
    for (const c of contacts) expect(c.getAttribute("href")).toBe("https://wa.me/923001234567");
    expect(screen.getByText(/WhatsApp is for questions/)).toBeTruthy();
  });

  it("published theme reaches customers via .sf-root vars; default uses the brand green palette", async () => {
    fixture.theme = { template: "modern", primaryColor: "maroon", accentColor: "teal", showCover: true, showHours: false, showAbout: true, showBranches: true, sectionOrder: ["menu", "about", "hours", "branches", "contact"] };
    const { container, unmount } = renderShop();
    await screen.findByRole("heading", { name: "The menu" });
    const root = container.querySelector(".sf-root") as HTMLElement;
    expect(root.style.getPropertyValue("--sf-primary")).toBe("#7F1D2D");
    expect(root.style.getPropertyValue("--sf-accent")).toBe("#0F766E");
    expect(screen.queryByText("Opening hours")).toBeNull(); // showHours honoured
    unmount();
    fixture.theme = null;
    const second = renderShop();
    await screen.findByRole("heading", { name: "The menu" });
    const root2 = second.container.querySelector(".sf-root") as HTMLElement;
    expect(root2.style.getPropertyValue("--sf-primary")).toBe("#145A46");
    expect(root2.style.getPropertyValue("--sf-accent")).toBe("#D99A2B");
  });

  it("section order interleaves with the menu truthfully (H4)", async () => {
    fixture.theme = { template: "modern", primaryColor: "green", accentColor: "saffron-dark", showCover: true, showHours: true, showAbout: true, showBranches: true, sectionOrder: ["about", "menu", "hours", "contact", "branches"] };
    const { container } = renderShop();
    await screen.findByRole("heading", { name: "The menu" });
    await screen.findByText("Zinger Burger");
    const text = container.textContent ?? "";
    const aboutAt = text.indexOf("About us");
    const menuAt = text.indexOf("Zinger Burger");
    const hoursAt = text.indexOf("Opening hours");
    const contactAt = text.indexOf("Find us");
    expect(aboutAt).toBeGreaterThan(-1);
    expect(aboutAt).toBeLessThan(menuAt);
    expect(menuAt).toBeLessThan(hoursAt);
    expect(hoursAt).toBeLessThan(contactAt);
  });

  it("classic template puts the shop name under the cover, not over it", async () => {
    fixture.theme = { template: "classic", primaryColor: "green", accentColor: "saffron-dark", showCover: true, showHours: true, showAbout: true, showBranches: true, sectionOrder: ["menu", "about", "hours", "branches", "contact"] };
    const { container } = renderShop();
    const heading = await screen.findByRole("heading", { name: "Shop" });
    const root = container.querySelector(".sf-root") as HTMLElement;
    expect(root.dataset.template).toBe("classic");
    // Masthead below a cover strip; no overlay copy block.
    expect(container.querySelector(".sf-hero-masthead")).toBeTruthy();
    expect(container.querySelector(".sf-hero-cover-strip")).toBeTruthy();
    expect(container.querySelector(".sf-hero-copy")).toBeNull();
    expect(heading.closest(".sf-hero-masthead")).toBeTruthy();
  });

  it("modern template overlays the name on the cover and differs from classic", async () => {
    fixture.theme = { template: "modern", primaryColor: "saffron-dark", accentColor: "charcoal", showCover: true, showHours: true, showAbout: true, showBranches: true, sectionOrder: ["menu", "about", "hours", "branches", "contact"] };
    const { container } = renderShop();
    const heading = await screen.findByRole("heading", { name: "Shop" });
    const root = container.querySelector(".sf-root") as HTMLElement;
    expect(root.dataset.template).toBe("modern");
    expect(heading.closest(".sf-hero-copy")).toBeTruthy();
    expect(container.querySelector(".sf-hero-masthead")).toBeNull();
    // Colour application: saffron-dark primary + charcoal accent reach the root.
    expect(root.style.getPropertyValue("--sf-primary")).toBe("#8A5A00");
    expect(root.style.getPropertyValue("--sf-accent")).toBe("#374151");
    expect(root.style.getPropertyValue("--sf-primary-fg")).toBe("#FFFFFF");
    // No cover photo -> designed pattern fallback, status pill present.
    expect(container.querySelector(".sf-hero-pattern")).toBeTruthy();
    expect(screen.getByText(/Open now · taking orders/)).toBeTruthy();
    // Tap-to-call in the hero.
    expect(screen.getAllByRole("link", { name: /Call us/ }).length).toBeGreaterThan(0);
  });

  it("section toggles hide about/hours/branches-card/cover everywhere; contact once, picker stays", async () => {
    fixture.coverUrl = "https://example.test/cover.jpg";
    fixture.twoBranches = true;
    fixture.theme = { template: "modern", primaryColor: "green", accentColor: "saffron-dark", showCover: false, showHours: false, showAbout: false, showBranches: false, sectionOrder: ["menu", "about", "hours", "branches", "contact"] };
    const { container } = renderShop();
    await screen.findByText("Zinger Burger");
    const doc = container.textContent ?? "";
    // Whole document, not just the info cards (PS-02): no hours text
    // anywhere — hero pill/today-hours, ordering card, Visit panel.
    expect(screen.queryByText("About us")).toBeNull();
    expect(screen.queryByText("Opening hours")).toBeNull();
    expect(doc).not.toMatch(/Today 9:00/);
    expect(doc).not.toMatch(/till/i);
    expect(doc).not.toMatch(/Open now · taking orders/);
    expect(doc).not.toMatch(/Visit Main/); // duplicated Visit panel is gone
    // Functional open/closed truth stays exactly once: the ordering card.
    expect(doc.match(/Open now/g)).toHaveLength(1);
    expect(container.querySelector(".sf-hero img")).toBeNull(); // cover hidden despite coverUrl
    // Contact renders once (Find us card carries the #visit anchor).
    expect(screen.getAllByText("Find us")).toHaveLength(1);
    expect(screen.getAllByRole("link", { name: /WhatsApp us/i })).toHaveLength(1);
    expect(container.querySelector('[data-section="contact"]')?.id).toBe("visit");
    // showBranches=false hides the branches CARD only; the functional
    // branch picker above the menu stays (editor label says so).
    expect(screen.queryByText("Our branches")).toBeNull();
    expect(container.querySelector('[data-section="branches"]')).toBeNull();
    expect(screen.getByText("Pick your nearest branch")).toBeTruthy();
  });

  it("R-03: single branch + hours hidden still shows the table QR hint", async () => {
    fixture.theme = { template: "modern", primaryColor: "green", accentColor: "saffron-dark", showCover: true, showHours: false, showAbout: true, showBranches: true, sectionOrder: ["menu", "about", "hours", "branches", "contact"] };
    renderShop();
    await screen.findByText("Zinger Burger");
    expect(screen.queryByText("Opening hours")).toBeNull();
    // How ordering works carries the hint whenever dine-in is on.
    expect(screen.getAllByText(/Scan the QR code on your table/).length).toBeGreaterThan(0);
  });

  it("showCover + toggles on renders cover and info sections in chosen order", async () => {
    fixture.coverUrl = "https://example.test/cover.jpg";
    fixture.twoBranches = true;
    fixture.theme = { template: "modern", primaryColor: "teal", accentColor: "maroon", showCover: true, showHours: true, showAbout: true, showBranches: true, sectionOrder: ["branches", "hours", "menu", "about", "contact"] };
    const { container } = renderShop();
    await screen.findByText("Zinger Burger");
    expect(container.querySelector(".sf-hero img")?.getAttribute("src")).toBe("https://example.test/cover.jpg");
    const order = Array.from(container.querySelectorAll("[data-section]")).map((el) => el.getAttribute("data-section"));
    expect(order).toEqual(["branches", "hours", "about", "how", "contact"]);
    const text = container.textContent ?? "";
    expect(text.indexOf("Our branches")).toBeLessThan(text.indexOf("Zinger Burger"));
    expect(text.indexOf("Zinger Burger")).toBeLessThan(text.indexOf("About us"));
  });

  it("PS-02: closed + showHours=false prints no clock time anywhere in the document", async () => {
    fixture.isOpen = false;
    fixture.channels = { dineIn: false, takeaway: false, whatsAppOrdering: false, delivery: false };
    fixture.theme = { template: "modern", primaryColor: "green", accentColor: "saffron-dark", showCover: true, showHours: false, showAbout: true, showBranches: true, sectionOrder: ["menu", "about", "hours", "branches", "contact"] };
    const { container } = renderShop();
    await screen.findByText("Zinger Burger");
    const doc = container.textContent ?? "";
    // Functional closed truth stays (banner/sheet/ordering card)…
    expect(doc).toMatch(/Closed now/);
    // …but no opening time, today-hours or clock time of any kind,
    // in the banner, order-type sheet or anywhere else.
    expect(doc).not.toMatch(/Opens/);
    expect(doc).not.toMatch(/Today 9:00/);
    expect(doc).not.toMatch(/\d{1,2}:\d{2}\s*(am|pm)/i);
    expect(screen.queryByText("Opening hours")).toBeNull();
  });

  it("PS-06: contact WhatsApp shows when the number lives only on the store", async () => {
    fixture.branchWhatsApp = null;
    fixture.storeWhatsApp = "+923009876543";
    renderShop();
    await screen.findByText("Zinger Burger");
    const contacts = screen.getAllByRole("link", { name: /WhatsApp us/i });
    expect(contacts).toHaveLength(1);
    expect(contacts[0]?.getAttribute("href")).toBe("https://wa.me/923009876543");
  });

  it("PS2-01: unknown branch availability is neutral, never Closed now", async () => {
    fixture.twoBranches = true;
    fixture.availabilityUnknown = true;
    const { container } = renderShop();
    await screen.findByText("Zinger Burger");
    expect(screen.getByText("Pick your nearest branch")).toBeTruthy();
    expect(screen.getByText("Our branches")).toBeTruthy();
    const doc = container.textContent ?? "";
    expect(doc).not.toMatch(/Closed now|Open now|\(closed now\)|\(open now\)/);
    // Neutral dots in picker + branch list; no red/green verdict dots.
    expect(container.querySelectorAll(".bg-muted").length).toBeGreaterThanOrEqual(4);
    expect(container.querySelectorAll(".bg-danger")).toHaveLength(0);
    expect(container.querySelectorAll(".bg-success")).toHaveLength(0);
  });

  it("PS-11: unknown-branch recovery button is a 48px target", async () => {
    renderShop("/s/shop/b/nope");
    const button = await screen.findByRole("button", { name: "Go to the shop page" });
    expect(button.className).toContain("min-h-touchlg");
  });
});

describe("classic cover + motion + nav targets (PS-11/PS-12)", () => {
  beforeEach(() => {
    localStorage.clear();
    fixture.theme = null;
    fixture.coverUrl = null;
    fixture.twoBranches = false;
    fixture.twoSections = false;
    fixture.isOpen = true;
  });

  it("classic with cover off renders no cover strip at all", async () => {
    fixture.coverUrl = "https://example.test/cover.jpg";
    fixture.theme = { template: "classic", primaryColor: "green", accentColor: "saffron-dark", showCover: false, showHours: true, showAbout: true, showBranches: true, sectionOrder: ["menu", "about", "hours", "branches", "contact"] };
    const { container } = renderShop();
    await screen.findByRole("heading", { name: "Shop" });
    expect(container.querySelector(".sf-hero-cover-strip")).toBeNull();
    expect(container.querySelector(".sf-hero-masthead")).toBeTruthy();
  });

  it("classic masthead CTA row centres when it wraps on mobile", async () => {
    fixture.theme = { template: "classic", primaryColor: "maroon", accentColor: "saffron-dark", showCover: true, showHours: true, showAbout: true, showBranches: true, sectionOrder: ["menu", "about", "hours", "branches", "contact"] };
    const { container } = renderShop();
    await screen.findByRole("heading", { name: "Shop" });
    const actions = container.querySelector(".sf-hero-masthead .sf-hero-actions");
    expect(actions).toBeTruthy();
    expect(actions!.textContent).toContain("See menu & order");
    expect(actions!.textContent).toContain("Call us");
    // The centring lives in CSS (jsdom has no layout): the masthead
    // actions rule must centre each wrapped line, like the facts row.
    const css = readFileSync("src/index.css", "utf8");
    expect(css).toMatch(/\.sf-hero-masthead \.sf-hero-actions \{ justify-content: center; \}/);
  });

  it("category scroll respects prefers-reduced-motion", async () => {
    fixture.twoSections = true;
    localStorage.setItem("dk.orderType.shop.main", "pickup");
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    const original = window.matchMedia;
    window.matchMedia = vi.fn().mockReturnValue({ matches: true, media: "(prefers-reduced-motion: reduce)", addEventListener: vi.fn(), removeEventListener: vi.fn() }) as unknown as typeof window.matchMedia;
    try {
      renderShop();
      fireEvent.click(await screen.findByRole("link", { name: /Burgers/ }));
      expect(scrollIntoView).toHaveBeenCalledWith({ behavior: "auto", block: "start" });
    } finally {
      window.matchMedia = original;
    }
  });

  it("desktop nav links are 48px targets", async () => {
    renderShop();
    await screen.findByText("Zinger Burger");
    for (const name of ["Home", "Menu", "About", "Contact", "Order"]) {
      expect(screen.getByRole("link", { name }).className).toContain("min-h-touchlg");
    }
  });
});

describe("storefront header", () => {
  it("has no app Light/Dark toggle — the storefront is pinned light in shop colours", async () => {
    renderShop();
    await screen.findByText("Zinger Burger");
    expect(screen.queryByRole("button", { name: /Switch to (dark|light) mode/ })).toBeNull();
    expect(screen.queryByText("Dark")).toBeNull();
  });
});

describe("how ordering works — truthful per state", () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    fixture.isOpen = true;
    fixture.soldOut = false;
    fixture.storeWhatsApp = "+923001234567";
    fixture.branchWhatsApp = "+923001234567";
    fixture.channels = { dineIn: true, takeaway: true, whatsAppOrdering: false, delivery: true };
  });

  async function explainer() {
    const { container } = renderShop();
    let el: Element | null = null;
    await waitFor(() => {
      el = container.querySelector('[data-section="how"]');
      expect(el).toBeTruthy();
    });
    return el as unknown as HTMLElement;
  }

  it("closed shop: neutral wording, no channel promised, no WhatsApp sentence", async () => {
    fixture.isOpen = false;
    fixture.channels = { dineIn: false, takeaway: false, whatsAppOrdering: false, delivery: false };
    const el = await explainer();
    expect(el.textContent).toMatch(/Closed now/);
    expect(el.textContent).toMatch(/order here when we open/);
    expect(el.textContent).toMatch(/Pay cash — to the rider if we bring your order, or at the counter if you collect it/);
    expect(el.textContent).not.toMatch(/Choose Delivery or Pickup/);
    expect(el.textContent).not.toMatch(/WhatsApp opens/);
    expect(el.textContent).not.toMatch(/Delivery fee|Free delivery/);
  });

  it("no WhatsApp ordering channel (number exists): portal-only truthful wording", async () => {
    const el = await explainer();
    expect(el.textContent).toMatch(/Choose Delivery or Pickup/);
    expect(el.textContent).toMatch(/Your order goes straight to the shop from this page/);
    expect(el.textContent).not.toMatch(/WhatsApp opens/);
  });

  it("WhatsApp ordering channel + number: WhatsApp sentence appears", async () => {
    fixture.channels = { dineIn: true, takeaway: true, whatsAppOrdering: true, delivery: true };
    const el = await explainer();
    expect(el.textContent).toMatch(/WhatsApp opens with your order message — press Send/);
    expect(el.textContent).toMatch(/Nothing is sent until you press Send/);
  });

  it("delivery-only and pickup-only wording matches the one channel", async () => {
    fixture.channels = { dineIn: false, takeaway: false, whatsAppOrdering: false, delivery: true };
    let el = await explainer();
    expect(el.textContent).toMatch(/We deliver to you — there is no pickup/);
    expect(el.textContent).toMatch(/Pay cash when your order arrives/);
    expect(el.textContent).not.toMatch(/Choose Delivery or Pickup/);

    fixture.channels = { dineIn: false, takeaway: true, whatsAppOrdering: false, delivery: false };
    el = await explainer();
    expect(el.textContent).toMatch(/You collect it from the shop — we do not deliver/);
    expect(el.textContent).toMatch(/Pay cash at the counter when you collect/);
    expect(el.textContent).not.toMatch(/Cash on delivery/);
  });

  it("open but no eligible channel: call-the-shop truth, no ordering steps", async () => {
    fixture.channels = { dineIn: true, takeaway: false, whatsAppOrdering: false, delivery: false };
    const el = await explainer();
    expect(el.textContent).toMatch(/does not take online orders for delivery or pickup/);
    expect(el.textContent).toMatch(/Scan the QR code on your table/);
    expect(el.textContent).not.toMatch(/place the order here/);
  });
});

describe("sold-out cart line flagged before any order-type choice", () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    fixture.isOpen = true;
    fixture.channels = { dineIn: true, takeaway: true, whatsAppOrdering: false, delivery: true };
  });

  it("returning cart, no choice: flagged in rail, Change disabled with reason, checkout blocked", async () => {
    fixture.soldOut = true;
    sessionStorage.setItem(
      "dk.cart.shop.main",
      JSON.stringify([
        { key: "1-0.0||", orderCode: "1-0.0", name: "Zinger Burger", unitPrice: 450, quantity: 1, modifiers: [], currency: "PKR" },
      ]),
    );
    renderShop();
    await screen.findByText("Zinger Burger");
    // Flagged immediately — no delivery/pickup choice was made.
    expect((await screen.findAllByText(/Finished — please remove this item/)).length).toBeGreaterThan(0);
    expect(screen.getByText(/Remove the finished item from your order to continue/)).toBeTruthy();
    const change = screen.getByRole("button", { name: /Change Zinger Burger — Finished/ }) as HTMLButtonElement;
    expect(change.disabled).toBe(true);
    const checkout = screen.getByRole("button", { name: /Continue to checkout/ }) as HTMLButtonElement;
    expect(checkout.disabled).toBe(true);
  });
});
