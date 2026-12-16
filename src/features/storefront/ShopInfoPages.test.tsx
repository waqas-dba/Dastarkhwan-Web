import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ShopBranchesPage, ShopContactPage, ShopHoursPage } from "./ShopInfoPages";
import { ShopNavbar } from "./ShopHeader";
import type { StoreProfile } from "./types";

/* Mutable fixture the mocked API reads; each test sets it before render. */
const fixture = vi.hoisted(() => ({
  shopPhone: "+923001234567" as string | null,
  shopWhatsApp: "+923001234567" as string | null,
  branchPhone: "+923009876543" as string | null,
  branchWhatsApp: "+923009876543" as string | null,
}));

const weeklyHours = {
  timezone: "Asia/Karachi",
  days: [1, 2, 3, 4, 5, 6, 0].map((day) => ({
    day,
    isClosed: day === 0,
    intervals: day === 0 ? [] : [{ opensAt: "09:00:00", closesAt: "23:00:00" }],
  })),
};

function branchesPayload() {
  return [
    {
      name: "Main",
      code: "main",
      isMain: true,
      address: { building: "Shop 1", street: "Main Road", locality: "Cantt", city: "Mirpur", district: "Mirpur" },
      latitude: 33.15,
      longitude: 73.75,
      phone: fixture.branchPhone,
      whatsAppNumber: fixture.branchWhatsApp,
      availability: { isOpen: true, nextClosingUtc: null },
      channels: { dineIn: true, takeaway: true, whatsAppOrdering: false, delivery: true },
      weeklyHours,
    },
    {
      name: "West",
      code: "west",
      isMain: false,
      address: { locality: "Hall Road", city: "Dadyal", district: "Mirpur" },
      latitude: null,
      longitude: null,
      phone: null,
      whatsAppNumber: null,
      availability: { isOpen: false, nextOpeningUtc: null, nextClosingUtc: null },
      channels: { dineIn: true, takeaway: true, whatsAppOrdering: false, delivery: false },
      weeklyHours: null,
    },
  ];
}

vi.mock("@/lib/api/client", () => ({
  apiRequest: vi.fn(async (path: string) => {
    if (path === "/s/shop") {
      return {
        slug: "shop",
        name: "Shop",
        descriptionShort: null,
        descriptionFull: null,
        logoUrl: null,
        coverUrl: null,
        phone: fixture.shopPhone,
        whatsAppNumber: fixture.shopWhatsApp,
        websiteUrl: null,
        digitalMenuEnabled: true,
        branches: branchesPayload(),
        theme: null,
      };
    }
    if (path === "/s/shop/branches") return branchesPayload();
    throw new Error(`unexpected path ${path}`);
  }),
}));

// Leaflet needs a real layout engine; the map must degrade gracefully.
vi.mock("leaflet", () => {
  throw new Error("no leaflet in jsdom");
});

function renderPage(path: string, element: React.ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/s/:slug/hours" element={element} />
          <Route path="/s/:slug/contact" element={element} />
          <Route path="/s/:slug/branches" element={element} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  // Mandatory location gate: info-page tests start inside the shop;
  // the gate test below clears this.
  localStorage.setItem("dk.location.shop", JSON.stringify({
    method: "delivery", branchCode: "main", city: "Mirpur", area: "Cantt",
  }));
  fixture.shopPhone = "+923001234567";
  fixture.shopWhatsApp = "+923001234567";
  fixture.branchPhone = "+923009876543";
  fixture.branchWhatsApp = "+923009876543";
});

describe("ShopHoursPage (time table)", () => {
  it("renders the 7-day timetable Monday-first with Today and Closed", async () => {
    renderPage("/s/shop/hours", <ShopHoursPage />);
    expect(await screen.findByRole("heading", { name: "Opening hours" })).toBeTruthy();
    const rows = screen.getAllByRole("row");
    expect(rows.length).toBeGreaterThanOrEqual(7);
    expect(rows[0]?.textContent).toContain("Monday");
    expect(screen.getByText("Today")).toBeTruthy();
    expect(screen.getByText("Sunday")).toBeTruthy();
    expect(screen.getAllByText("Closed").length).toBeGreaterThan(0);
    expect(screen.getAllByText(/9:00 am – 11:00 pm/).length).toBeGreaterThan(0);
    // Branch without published hours says so plainly.
    expect(screen.getByText(/Opening hours are not published for this branch yet/)).toBeTruthy();
  });
});

describe("ShopContactPage", () => {
  it("shows call and WhatsApp buttons when numbers exist", async () => {
    renderPage("/s/shop/contact", <ShopContactPage />);
    expect(await screen.findByRole("heading", { name: "Contact us" })).toBeTruthy();
    expect(screen.getByRole("link", { name: /Call \+923001234567/ }).getAttribute("href")).toBe(
      "tel:+923001234567",
    );
    expect(screen.getByRole("link", { name: "WhatsApp us" }).getAttribute("href")).toContain("wa.me");
    const orderLinks = screen.getAllByRole("link", { name: /Order from this branch/ });
    expect(orderLinks.map((a) => a.getAttribute("href"))).toContain("/s/shop/b/main");
  });

  it("shows no dead call/WhatsApp buttons when numbers are absent", async () => {
    fixture.shopPhone = null;
    fixture.shopWhatsApp = null;
    fixture.branchPhone = null;
    fixture.branchWhatsApp = null;
    renderPage("/s/shop/contact", <ShopContactPage />);
    expect(await screen.findByRole("heading", { name: "Contact us" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: /Call/ })).toBeNull();
    expect(screen.queryByRole("link", { name: /WhatsApp/ })).toBeNull();
    // Address + order link still shown.
    expect(screen.getByText(/Shop 1, Main Road, Cantt, Mirpur/)).toBeTruthy();
  });
});

describe("ShopBranchesPage (search + map)", () => {
  it("lists branches, filters by search, and shows the no-match message", async () => {
    renderPage("/s/shop/branches", <ShopBranchesPage />);
    expect(await screen.findByRole("heading", { name: "Our branches" })).toBeTruthy();
    expect(await screen.findByText("2 branches")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Show Main/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Show West/ })).toBeTruthy();
    expect(screen.getByText(/No map pin for this branch yet/)).toBeTruthy();

    const search = screen.getByLabelText(/Search branches by name or area/);
    fireEvent.change(search, { target: { value: "dadyal" } });
    expect(await screen.findByText("1 branch matches your search")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Show Main/ })).toBeNull();
    expect(screen.getByRole("button", { name: /Show West/ })).toBeTruthy();

    fireEvent.change(search, { target: { value: "zzzz" } });
    expect(await screen.findByText("No branch matches your search.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Show all branches" }));
    expect(await screen.findByText("2 branches")).toBeTruthy();
  });
});

describe("ShopNavbar info links", () => {
  it("shows Menu, Opening hours, Contact us and Branches with correct hrefs", () => {
    const profile = {
      slug: "shop",
      name: "Shop",
      logoUrl: null,
      digitalMenuEnabled: true,
      branches: [],
    } as StoreProfile;
    render(
      <MemoryRouter>
        <ShopNavbar
          profile={profile}
          cartCount={0}
          onCart={() => {}}
          homeHref="/s/shop"
          locationLabel={null}
          method={null}
          onChangeLocation={() => {}}
        />
      </MemoryRouter>,
    );
    expect(screen.getByRole("link", { name: "Opening hours" }).getAttribute("href")).toBe("/s/shop/hours");
    expect(screen.getByRole("link", { name: "Contact us" }).getAttribute("href")).toBe("/s/shop/contact");
    expect(screen.getByRole("link", { name: "Branches" }).getAttribute("href")).toBe("/s/shop/branches");
    const menuLinks = screen.getAllByRole("link", { name: "Menu" });
    expect(menuLinks.some((a) => a.getAttribute("href") === "/s/shop#menu")).toBe(true);
  });
});


describe("mandatory location gate on shop info pages", () => {
  it("first visit to Hours asks city+branch first; Continue enters", async () => {
    localStorage.removeItem("dk.location.shop");
    renderPage("/s/shop/hours", <ShopHoursPage />);
    expect(await screen.findByRole("heading", { name: "Choose your location" })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Opening hours" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
    fireEvent.focus(screen.getByLabelText("City"));
    fireEvent.click(screen.getByRole("option", { name: /Mirpur/ }));
    fireEvent.focus(screen.getByLabelText("Branch"));
    fireEvent.click(screen.getByRole("option", { name: /Main/ }));
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(await screen.findByRole("heading", { name: "Opening hours" })).toBeTruthy();
  });
});
