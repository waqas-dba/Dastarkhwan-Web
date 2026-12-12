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
        coverUrl: null,
        phone: "+923001234567",
        whatsAppNumber: "+923001234567",
        digitalMenuEnabled: true,
        taxRatePercent: 0,
        branches: [
          {
            name: "Main",
            code: "main",
            isMain: true,
            address: { locality: "Cantt", city: "Mirpur" },
            // Branch-own contacts (no shop-number fallback).
            phone: "+923001234567",
            whatsAppNumber: "+923001234567",
            availability: {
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
          {
            name: "Burgers",
            items: [
              {
                name: "Zinger Burger",
                description: "Crispy chicken",
                imageUrl: null,
                price: 450,
                orderCode: "1-0.0",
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

function renderShop() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={["/s/shop"]}>
        <Routes>
          <Route path="/s/:slug" element={<StorefrontPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("order-type popup", () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    fixture.paths = [];
    fixture.theme = null;
    fixture.isOpen = true;
    fixture.channels = { dineIn: true, takeaway: true, whatsAppOrdering: false, delivery: true };
  });

  it("offers only enabled types, with a dine-in QR hint instead of a dine-in card", async () => {
    fixture.channels = { dineIn: true, takeaway: false, whatsAppOrdering: false, delivery: true };
    renderShop();
    expect(await screen.findByText("How do you want your food?")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: /Delivery/ }).length).toBeGreaterThan(0);
    expect(screen.queryAllByRole("button", { name: /^Pickup/ }).length).toBe(0);
    expect(screen.queryByRole("button", { name: /Eat here|Dine-in/ })).toBeNull();
    expect(screen.getAllByText(/Scan the QR code on your table/).length).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: "Just see the menu" })).toBeTruthy();
  });

  it("choosing a type fetches the menu with that channel and remembers it", async () => {
    renderShop();
    fireEvent.click(await screen.findByRole("button", { name: /Delivery/ }));
    await waitFor(() =>
      expect(fixture.paths.some((p) => p.includes("channel=Delivery"))).toBe(true),
    );
    expect(localStorage.getItem("dk.orderType.shop.main")).toBe("delivery");
    expect(screen.queryByText("How do you want your food?")).toBeTruthy();
    // The chosen type stays visible as a pill.
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /Order type: Delivery/ })).toBeTruthy(),
    );
  });

  it("remembered choice loads the channel menu directly", async () => {
    localStorage.setItem("dk.orderType.shop.main", "pickup");
    renderShop();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /Order type: Pickup/ })).toBeTruthy(),
    );
    await waitFor(() =>
      expect(fixture.paths.some((p) => p.includes("channel=Takeaway"))).toBe(true),
    );
  });

  it("switching type via the pill refetches the menu for the new channel", async () => {
    localStorage.setItem("dk.orderType.shop.main", "delivery");
    renderShop();
    fireEvent.click(await screen.findByRole("button", { name: /Order type: Delivery/ }));
    fireEvent.click(await screen.findByRole("button", { name: /Pickup Come and take it/ }));
    await waitFor(() =>
      expect(fixture.paths.some((p) => p.includes("channel=Takeaway"))).toBe(true),
    );
    expect(await screen.findByRole("button", { name: /Order type: Pickup/ })).toBeTruthy();
  });

  it("closed shop: cards greyed with the opening time, menu browsable, Add disabled", async () => {
    fixture.isOpen = false;
    fixture.channels = { dineIn: false, takeaway: false, whatsAppOrdering: false, delivery: false };
    renderShop();
    expect(await screen.findByText("How do you want your food?")).toBeTruthy();
    // Both the popup card and the ordering card carry the closed reason.
    const deliveryCards = screen.getAllByRole("button", {
      name: /Delivery Closed now/,
    }) as HTMLButtonElement[];
    expect(deliveryCards.length).toBeGreaterThan(0);
    expect(deliveryCards.every((b) => b.disabled)).toBe(true);
    expect(screen.getAllByText(/Closed now · Opens/).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("button", { name: "Just see the menu" }));
    const add = (await screen.findByRole("button", {
      name: "Add Zinger Burger",
    })) as HTMLButtonElement;
    expect(add.disabled).toBe(true);
    expect(screen.getAllByText("Closed now").length).toBeGreaterThan(0);
  });

  it("ordering card switches type in one tap without reopening the popup", async () => {
    localStorage.setItem("dk.orderType.shop.main", "delivery");
    renderShop();
    const pickupCard = await screen.findByRole("button", { name: /Pickup Come and take it/ });
    fireEvent.click(pickupCard);
    await waitFor(() =>
      expect(fixture.paths.some((p) => p.includes("channel=Takeaway"))).toBe(true),
    );
    expect(screen.queryByText("How do you want your food?")).toBeTruthy();
    expect(localStorage.getItem("dk.orderType.shop.main")).toBe("pickup");
  });

  it("plain item adds in one tap and becomes a quantity stepper", async () => {
    localStorage.setItem("dk.orderType.shop.main", "pickup");
    renderShop();
    const addBtn = await screen.findByRole("button", { name: "Add Zinger Burger" });
    // A-15: Add is disabled while the channel menu updates; wait for it.
    await waitFor(() => expect((addBtn as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(addBtn);
    expect((await screen.findAllByRole("button", { name: "More" })).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/View order/).length).toBeGreaterThan(0);
  });
  it("no WhatsApp ordering bypass; only the footer Message the shop contact link", async () => {
    fixture.channels = { dineIn: true, takeaway: true, whatsAppOrdering: true, delivery: true };
    renderShop();
    await screen.findByText("How do you want your food?");
    expect(screen.queryByText(/Order on WhatsApp/i)).toBeNull();
    const contact = screen.getByRole("link", { name: /Message the shop/i });
    expect(contact.getAttribute("href")).toBe("https://wa.me/923001234567");
  });

  it("published theme reaches customers via .sf-root vars; default is green/saffron (F-01)", async () => {
    fixture.theme = { template: "modern", primaryColor: "maroon", accentColor: "teal", showCover: true, showHours: false, showAbout: true, showBranches: true, sectionOrder: ["menu", "about", "hours", "branches", "contact"] };
    const { container, unmount } = renderShop();
    await screen.findByText("How do you want your food?");
    const root = container.querySelector(".sf-root") as HTMLElement;
    expect(root.style.getPropertyValue("--sf-primary")).toBe("#7F1D2D");
    expect(root.style.getPropertyValue("--sf-accent")).toBe("#0F766E");
    expect(screen.queryByText("Opening hours")).toBeNull(); // showHours honoured
    unmount();
    fixture.theme = null;
    const second = renderShop();
    await screen.findByText("How do you want your food?");
    const root2 = second.container.querySelector(".sf-root") as HTMLElement;
    expect(root2.style.getPropertyValue("--sf-primary")).toBe("#145A46");
    expect(root2.style.getPropertyValue("--sf-accent")).toBe("#D99A2B");
  });

  it("section order interleaves with the menu truthfully (H4)", async () => {
    fixture.theme = { template: "modern", primaryColor: "green", accentColor: "saffron-dark", showCover: true, showHours: true, showAbout: true, showBranches: true, sectionOrder: ["about", "menu", "hours", "contact", "branches"] };
    const { container } = renderShop();
    await screen.findByText("How do you want your food?");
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
    renderShop();
    const heading = await screen.findByRole("heading", { name: "Shop" });
    expect(heading.className).toContain("text-ink");
    expect(heading.className).not.toContain("uppercase");
  });
});
