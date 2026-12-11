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
}));

vi.mock("@/lib/api/client", () => ({
  apiRequest: vi.fn(async (path: string) => {
    fixture.paths.push(path);
    if (path === "/s/shop") {
      return {
        slug: "shop",
        name: "Shop",
        descriptionShort: null,
        descriptionFull: null,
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
            phone: null,
            whatsAppNumber: null,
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
        theme: null,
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
    fixture.isOpen = true;
    fixture.channels = { dineIn: true, takeaway: true, whatsAppOrdering: false, delivery: true };
  });

  it("offers only enabled types, with a dine-in QR hint instead of a dine-in card", async () => {
    fixture.channels = { dineIn: true, takeaway: false, whatsAppOrdering: false, delivery: true };
    renderShop();
    expect(await screen.findByText("How do you want your food?")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Delivery We bring it/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Pickup/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Eat here|Dine-in/ })).toBeNull();
    expect(screen.getAllByText(/Scan the QR code on your table/).length).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: "Just see the menu" })).toBeTruthy();
  });

  it("choosing a type fetches the menu with that channel and remembers it", async () => {
    renderShop();
    fireEvent.click(await screen.findByRole("button", { name: /Delivery We bring it/ }));
    await waitFor(() =>
      expect(fixture.paths.some((p) => p.includes("channel=Delivery"))).toBe(true),
    );
    expect(localStorage.getItem("dk.orderType.shop.main")).toBe("delivery");
    expect(screen.queryByText("How do you want your food?")).toBeNull();
    // The chosen type stays visible as a pill.
    expect(screen.getByRole("button", { name: /Order type: Delivery/ })).toBeTruthy();
  });

  it("remembered choice skips the sheet and loads the channel menu directly", async () => {
    localStorage.setItem("dk.orderType.shop.main", "pickup");
    renderShop();
    expect(await screen.findByRole("button", { name: /Order type: Pickup/ })).toBeTruthy();
    expect(screen.queryByText("How do you want your food?")).toBeNull();
    await waitFor(() =>
      expect(fixture.paths.some((p) => p.includes("channel=Takeaway"))).toBe(true),
    );
  });

  it("switching type via the pill refetches the menu for the new channel", async () => {
    localStorage.setItem("dk.orderType.shop.main", "delivery");
    renderShop();
    fireEvent.click(await screen.findByRole("button", { name: /Order type: Delivery/ }));
    fireEvent.click(await screen.findByRole("button", { name: /Pickup You come/ }));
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
    // The reason appears in both the ordering card and the popup sheet —
    // either way it must be "Closed now · Opens …", never "not available".
    const delivery = screen.getAllByRole("button", { name: /Delivery Closed now/ })[0] as HTMLButtonElement;
    expect(delivery.disabled).toBe(true);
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
    expect(screen.queryByText("How do you want your food?")).toBeNull();
    expect(localStorage.getItem("dk.orderType.shop.main")).toBe("pickup");
  });

  it("plain item adds in one tap and becomes a quantity stepper", async () => {
    localStorage.setItem("dk.orderType.shop.main", "pickup");
    renderShop();
    fireEvent.click(await screen.findByRole("button", { name: "Add Zinger Burger" }));
    expect((await screen.findAllByRole("button", { name: "More" })).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/View order/).length).toBeGreaterThan(0);
  });
});
