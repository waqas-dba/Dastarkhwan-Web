import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ShopAboutPage, ShopBranchesPage, ShopContactPage, ShopHoursPage, ShopPolicyPage } from "./ShopInfoPages";
import { loadBranchSwitchCartNotice, shopStorageKey } from "./cart";
import { ShopNavbar } from "./ShopHeader";
import type { StoreProfile } from "./types";

/* Mutable fixture the mocked API reads; each test sets it before render. */
const fixture = vi.hoisted(() => ({
  shopPhone: "+923001234567" as string | null,
  shopWhatsApp: "+923001234567" as string | null,
  branchPhone: "+923009876543" as string | null,
  branchWhatsApp: "+923009876543" as string | null,
  descriptionShort: null as string | null,
  descriptionFull: null as string | null,
  websiteUrl: null as string | null,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  theme: null as any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  branchesOverride: null as any[] | null,
  privacyPublished: false,
  termsPublished: false,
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
  if (fixture.branchesOverride) return fixture.branchesOverride;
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
        descriptionShort: fixture.descriptionShort,
        descriptionFull: fixture.descriptionFull,
        logoUrl: null,
        coverUrl: null,
        phone: fixture.shopPhone,
        whatsAppNumber: fixture.shopWhatsApp,
        websiteUrl: fixture.websiteUrl,
        hasPublishedPrivacyPolicy: fixture.privacyPublished,
        hasPublishedOrderingTerms: fixture.termsPublished,
        digitalMenuEnabled: true,
        branches: branchesPayload(),
        theme: fixture.theme,
      };
    }
    if (path === "/s/shop/branches") return branchesPayload();
    if (path === "/s/shop/policies/privacy" || path === "/s/shop/policies/terms") {
      const published = path.endsWith("privacy") ? fixture.privacyPublished : fixture.termsPublished;
      if (published) {
        return {
          kind: path.endsWith("privacy") ? 0 : 1,
          version: 3,
          content: path.endsWith("privacy") ? "We keep your phone number for your order." : "Pay cash when your food arrives.",
          contentSha256: "def456",
          publishedAtUtc: "2026-12-20T00:00:00Z",
        };
      }
      const { ApiProblem } = await import("@/lib/api/problem");
      throw new ApiProblem(404, "store.policy_not_found", "not published");
    }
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
          <Route path="/s/:slug/contact" element={element} />
          <Route path="/s/:slug/branches" element={element} />
          <Route path="/s/:slug/privacy" element={element} />
          <Route path="/s/:slug/ordering-terms" element={element} />
          <Route path="/s/:slug/hours" element={element} />
          <Route path="/s/:slug/about" element={element} />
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
  fixture.descriptionShort = null;
  fixture.descriptionFull = null;
  fixture.websiteUrl = null;
  fixture.theme = null;
  fixture.branchesOverride = null;
  fixture.privacyPublished = false;
  fixture.termsPublished = false;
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
    expect(screen.getAllByText(/Shop 1, Main Road, Cantt, Mirpur/).length).toBeGreaterThan(0);
  });
});

describe("ShopBranchesPage (search + map)", () => {
  it("small shop: count + your-branch line, search always, pin badge says Shown on map", async () => {
    renderPage("/s/shop/branches", <ShopBranchesPage />);
    expect(await screen.findByRole("heading", { name: "Our branches" })).toBeTruthy();
    expect(await screen.findByText(/2 branches · Your branch: Main · Cantt, Mirpur/)).toBeTruthy();
    // v6: branches are searchable at any size (branch/area/city).
    expect(screen.getByLabelText(/Search branches by name, area or city/)).toBeTruthy();
    // Only the pinned branch offers Show on map; the badge never reads
    // like the ordering branch changed.
    expect(screen.getByRole("button", { name: /show on map: Main/i })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /show on map: West/i })).toBeNull();
    expect(screen.getByText("Shown on map")).toBeTruthy();
    expect(screen.queryByText(/✓ Selected/)).toBeNull();
    expect(screen.getByText(/Map location not set up for this branch yet/)).toBeTruthy();
    // Channels in the storefront's own words, only the true ones.
    expect(screen.getByText("Delivery · Pickup · Dine-in")).toBeTruthy();
    expect(screen.getByText("Pickup · Dine-in")).toBeTruthy();
    // West has no number of its own: labelled shop fallback (no shop
    // strip on this page to dedupe against).
    expect(screen.getAllByRole("link", { name: /Call the shop \+923001234567/ }).length).toBeGreaterThan(0);
    expect(screen.getByRole("link", { name: "WhatsApp the shop" })).toBeTruthy();
  });

  it("mobile facts first: branch list before the map, no order reshuffle (P2-2)", async () => {
    renderPage("/s/shop/branches", <ShopBranchesPage />);
    expect(await screen.findByRole("heading", { name: "Our branches" })).toBeTruthy();
    const list = screen.getByRole("list", { name: "Branches" });
    const map = screen.getByRole("region", { name: "Map of branches" });
    // DOM order is visual order at every width: list, then map below
    // it on phones (right column at lg). No order-* classes remain.
    expect(list.compareDocumentPosition(map) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(map.parentElement?.className ?? "").not.toMatch(/order-/);
    expect(list.parentElement?.className ?? "").not.toMatch(/order-/);
    // Search sits above both.
    const search = screen.getByLabelText(/Search branches by name, area or city/);
    expect(search.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("many branches: search filters and the no-match message shows", async () => {
    const base = branchesPayload();
    fixture.branchesOverride = [
      ...base,
      ...["North", "South", "East", "Hill"].map((name, i) => ({
        ...base[1],
        name,
        code: name.toLowerCase(),
        isMain: false,
        address: { locality: `${name} Town`, city: "Mirpur", district: "Mirpur" },
        latitude: 33.1 + i / 100,
        longitude: 73.7,
      })),
    ];
    renderPage("/s/shop/branches", <ShopBranchesPage />);
    expect(await screen.findByRole("heading", { name: "Our branches" })).toBeTruthy();
    expect(await screen.findByText(/6 branches/)).toBeTruthy();

    const search = screen.getByLabelText(/Search branches by name, area or city/);
    fireEvent.change(search, { target: { value: "dadyal" } });
    expect(await screen.findByText(/1 of 6 branches/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /show on map: Main/i })).toBeNull();

    fireEvent.change(search, { target: { value: "zzzz" } });
    expect(await screen.findByText("No branch matches your search.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Show all branches" }));
    expect(await screen.findByText(/6 branches/)).toBeTruthy();
  });

  it("no pins anywhere: one muted line, no map placeholder box", async () => {
    fixture.branchesOverride = branchesPayload().map((b) => ({
      ...b,
      latitude: null,
      longitude: null,
    }));
    const { container } = renderPage("/s/shop/branches", <ShopBranchesPage />);
    expect(await screen.findByRole("heading", { name: "Our branches" })).toBeTruthy();
    // One summary line only — never repeated on every card (P2-2).
    expect(screen.getAllByText("Map location not set up for these branches yet")).toHaveLength(1);
    expect(screen.queryByText(/Map location not set up for this branch yet/)).toBeNull();
    // Facts first: the branch list precedes the summary line in DOM
    // order, and no order-* class reshuffles it on phones.
    const list = screen.getByRole("list", { name: "Branches" });
    const summary = screen.getByText("Map location not set up for these branches yet");
    expect(
      list.compareDocumentPosition(summary) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(summary.className).not.toMatch(/order-/);
    expect(container.querySelector('[role="region"][aria-label="Map of branches"]')).toBeNull();
    expect(screen.queryByRole("button", { name: /on the map/i })).toBeNull();

    // Directions is configured-only: no pin, no button.
    expect(screen.queryByRole("link", { name: /Directions/ })).toBeNull();
  });

  it("no branches: one compact empty card with Contact/Menu links, no map", async () => {
    fixture.branchesOverride = [];
    renderPage("/s/shop/branches", <ShopBranchesPage />);
    expect(await screen.findByRole("heading", { name: "Our branches" })).toBeTruthy();
    expect(screen.getByText("This shop has no branch to show yet.")).toBeTruthy();
    expect(
      screen
        .getAllByRole("link", { name: "Contact us" })
        .some((a) => a.getAttribute("href") === "/s/shop/contact"),
    ).toBe(true);
    expect(screen.getByRole("link", { name: /See menu/ }).getAttribute("href")).toBe("/s/shop");
    expect(screen.queryByLabelText(/Search branches/)).toBeNull();
  });
});

describe("ShopNavbar info links", () => {
  it("shows Food menu, Find us and Contact us — Open time absent when hours unconfigured", () => {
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
    expect(screen.queryByRole("link", { name: "Open time" })).toBeNull();
    expect(screen.getByRole("link", { name: "Contact us" }).getAttribute("href")).toBe("/s/shop/contact");
    expect(screen.getByRole("link", { name: "Find us" }).getAttribute("href")).toBe("/s/shop/branches");
    const menuLinks = screen.getAllByRole("link", { name: "Food menu" });
    expect(menuLinks.some((a) => a.getAttribute("href") === "/s/shop#menu")).toBe(true);
  });
});


describe("mandatory location gate on shop info pages", () => {
  it("first visit to Contact asks city+branch first; Continue enters", async () => {
    localStorage.removeItem("dk.location.shop");
    renderPage("/s/shop/contact", <ShopContactPage />);
    expect(await screen.findByRole("heading", { name: "Choose your location" })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Contact us" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
    fireEvent.click(screen.getByLabelText("City"));
    fireEvent.click(screen.getByRole("option", { name: /Mirpur/ }));
    fireEvent.click(screen.getByLabelText("Branch"));
    fireEvent.click(screen.getByRole("option", { name: /Main/ }));
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(await screen.findByRole("heading", { name: "Contact us" })).toBeTruthy();
  });

  it("contact stays reachable at the gate: call and WhatsApp inside the sheet", async () => {
    localStorage.removeItem("dk.location.shop");
    renderPage("/s/shop/contact", <ShopContactPage />);
    expect(await screen.findByRole("heading", { name: "Choose your location" })).toBeTruthy();
    const call = screen.getByRole("link", { name: /Call \+923001234567/ });
    expect(call.getAttribute("href")).toBe("tel:+923001234567");
    expect(screen.getByRole("link", { name: /WhatsApp/ }).getAttribute("href")).toContain("wa.me");
  });

  it("first visit to Branches still asks city+branch first", async () => {
    localStorage.removeItem("dk.location.shop");
    renderPage("/s/shop/branches", <ShopBranchesPage />);
    expect(await screen.findByRole("heading", { name: "Choose your location" })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Our branches" })).toBeNull();
  });
});

describe("shop policy pages (checkpoint surface, readable without location)", () => {
  it("published Privacy Policy reads without a location pick; footer is branch-less", async () => {
    fixture.privacyPublished = true;
    localStorage.removeItem("dk.location.shop");
    renderPage("/s/shop/privacy", <ShopPolicyPage kind="PrivacyPolicy" />);
    expect(await screen.findByRole("heading", { name: "Privacy Policy" })).toBeTruthy();
    expect(screen.getByText("We keep your phone number for your order.")).toBeTruthy();
    expect(screen.getByText(/Version 3 · Published/)).toBeTruthy();
    // No gate trap, and no branch guessed for the footer.
    expect(screen.queryByRole("heading", { name: "Choose your location" })).toBeNull();
    expect(screen.queryByText(/Your branch/)).toBeNull();
    expect(screen.getByRole("link", { name: "Privacy" }).getAttribute("href")).toBe("/s/shop/privacy");
    expect(screen.queryByRole("link", { name: "Ordering Terms" })).toBeNull();
  });

  it("published Ordering Terms reads without a location pick", async () => {
    fixture.termsPublished = true;
    localStorage.removeItem("dk.location.shop");
    renderPage("/s/shop/ordering-terms", <ShopPolicyPage kind="OrderingTerms" />);
    expect(await screen.findByRole("heading", { name: "Ordering Terms" })).toBeTruthy();
    expect(screen.getByText("Pay cash when your food arrives.")).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Choose your location" })).toBeNull();
  });

  it("unpublished policy is the plain honest state, still without a gate", async () => {
    localStorage.removeItem("dk.location.shop");
    renderPage("/s/shop/privacy", <ShopPolicyPage kind="PrivacyPolicy" />);
    expect(await screen.findByRole("heading", { name: "Privacy Policy" })).toBeTruthy();
    expect(
      await screen.findByText(/Privacy Policy has not been published by Shop yet/),
    ).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Choose your location" })).toBeNull();
    // Footer never links the unpublished policy.
    expect(screen.queryByRole("link", { name: "Privacy" })).toBeNull();
  });
});

describe("Q-10 info completeness", () => {
  it("contact: shop number shown once in the strip, not repeated on branch rows; directions where pinned", async () => {
    renderPage("/s/shop/contact", <ShopContactPage />);
    expect(await screen.findByRole("heading", { name: "Contact us" })).toBeTruthy();
    // The shop strip carries the shop number exactly once; West (no
    // number of its own) does not repeat it as a fallback button.
    // Strip carries it once as "Call +92…"; header/footer Call
    // buttons are labelled "Call the shop +92…" (top nav B).
    expect(screen.getAllByRole("link", { name: /^Call \+923001234567$/ })).toHaveLength(1);
    expect(screen.queryByRole("link", { name: "WhatsApp the shop" })).toBeNull();
    // Main's own number is on its row.
    expect(screen.getByRole("link", { name: "Call +923009876543: Main" })).toBeTruthy();
    // Main is pinned: Directions (OSM) on its row. West is not
    // pinned: no dead button for it.
    const directions = screen.getAllByRole("link", { name: /Directions/ });
    expect(directions).toHaveLength(1);
    expect(directions[0]!.getAttribute("href")).toContain("openstreetmap.org/directions");
    // Saved branch (main) is labelled, and so is the main branch.
    expect(screen.getAllByText("Your branch").length).toBeGreaterThan(0);
    expect(screen.getByText("Main branch")).toBeTruthy();
    // No invented shop voice.
    expect(screen.queryByText(/happy to help/)).toBeNull();
  });

  it("contact: shop strip shows description and website only when configured", async () => {
    fixture.descriptionShort = "Karahi and naan";
    fixture.websiteUrl = "https://example.com";
    renderPage("/s/shop/contact", <ShopContactPage />);
    expect(await screen.findByRole("heading", { name: "Contact us" })).toBeTruthy();
    expect(screen.getByText("Karahi and naan")).toBeTruthy();
    expect(screen.getByRole("link", { name: /example\.com/ })).toBeTruthy();
  });

  it("branches: saved branch first and labelled Your branch", async () => {
    localStorage.setItem("dk.location.shop", JSON.stringify({
      method: "delivery", branchCode: "west", city: "Dadyal", area: "Hall Road",
    }));
    const { container } = renderPage("/s/shop/branches", <ShopBranchesPage />);
    expect(await screen.findByRole("heading", { name: "Our branches" })).toBeTruthy();
    expect(screen.getByText("Your branch")).toBeTruthy();
    const cards = container.querySelectorAll("li");
    expect(cards[0]?.textContent).toContain("West");
  });
});

describe("info pages redesign (hours, empty states, branch switch)", () => {
  it("branch rows link to the separate Hours page; showHours off hides it but keeps status", async () => {
    const { unmount } = renderPage("/s/shop/contact", <ShopContactPage />);
    expect(await screen.findByRole("heading", { name: "Contact us" })).toBeTruthy();
    // Main publishes a weekly timetable; West does not — only Main's
    // row links to Hours (configured-only), never a dead trigger.
    expect(screen.getByRole("link", { name: /Hours: Main/ }).getAttribute("href")).toBe("/s/shop/hours?branch=main");
    expect(screen.queryByRole("link", { name: /Hours: West/ })).toBeNull();
    expect(screen.getAllByText(/Open now/).length).toBeGreaterThan(0);
    unmount();

    fixture.theme = {
      template: "modern",
      primaryColor: "green",
      accentColor: "saffron-dark",
      showHours: false,
      showAbout: true,
          sectionOrder: ["menu", "about", "hours", "branches", "contact"],
    };
    renderPage("/s/shop/contact", <ShopContactPage />);
    expect(await screen.findByRole("heading", { name: "Contact us" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: /^Hours/ })).toBeNull();
    // Status line is never gated.
    expect(screen.getAllByText(/Open now/).length).toBeGreaterThan(0);
  });

  it("contact with branches but no contact facts still shows branch rows and order links", async () => {
    fixture.shopPhone = null;
    fixture.shopWhatsApp = null;
    fixture.branchesOverride = branchesPayload().map((b) => ({
      ...b,
      address: null,
      phone: null,
      whatsAppNumber: null,
      latitude: null,
      longitude: null,
    }));
    renderPage("/s/shop/contact", <ShopContactPage />);
    expect(await screen.findByRole("heading", { name: "Contact us" })).toBeTruthy();
    expect(
      screen.getByText(/has not published a phone number or address yet/),
    ).toBeTruthy();
    // Real facts are not hidden: branch names, status, order links.
    expect(screen.getByRole("heading", { name: /Main/ })).toBeTruthy();
    expect(screen.getAllByRole("link", { name: /Order from this branch/ })).toHaveLength(2);
    expect(screen.queryByRole("link", { name: /Call/ })).toBeNull();
    expect(screen.queryByRole("link", { name: /WhatsApp/ })).toBeNull();
    expect(screen.queryByRole("link", { name: /Directions/ })).toBeNull();
  });

  it("contact with nothing at all: one plain sentence plus See menu", async () => {
    fixture.shopPhone = null;
    fixture.shopWhatsApp = null;
    fixture.branchesOverride = [];
    renderPage("/s/shop/contact", <ShopContactPage />);
    expect(await screen.findByRole("heading", { name: "Contact us" })).toBeTruthy();
    expect(
      screen.getByText(/has not published a phone number or address yet/),
    ).toBeTruthy();
    expect(screen.getByRole("link", { name: /See menu/ }).getAttribute("href")).toBe("/s/shop");
  });

  it("switching branch from Contact records the cart-revalidation notice", async () => {
    // West must offer the saved method for the sheet to confirm it.
    fixture.branchesOverride = branchesPayload().map((b) =>
      b.code === "west"
        ? { ...b, channels: { ...b.channels, delivery: true } }
        : b,
    );
    sessionStorage.setItem(
      shopStorageKey("cart", "shop", "main"),
      JSON.stringify([
        { key: "k0", orderCode: "1-0.0", name: "Food", unitPrice: 100, quantity: 2, modifiers: [] },
      ]),
    );
    renderPage("/s/shop/contact", <ShopContactPage />);
    expect(await screen.findByRole("heading", { name: "Contact us" })).toBeTruthy();
    expect(loadBranchSwitchCartNotice("shop", "west")).toBeNull();

    fireEvent.click(screen.getAllByRole("button", { name: /tap to change branch/i })[0]!);
    fireEvent.click(await screen.findByLabelText("City"));
    fireEvent.click(screen.getByRole("option", { name: /Dadyal/ }));
    fireEvent.click(screen.getByLabelText("Branch"));
    fireEvent.click(screen.getByRole("option", { name: /West/ }));
    fireEvent.click(screen.getByRole("button", { name: /Keep my order & switch/ }));

    // Stayed on Contact, and the destination notice is recorded exactly
    // as the menu/gate switch paths record it.
    expect(await screen.findByRole("heading", { name: "Contact us" })).toBeTruthy();
    expect(loadBranchSwitchCartNotice("shop", "west")).toMatchObject({
      fromCode: "main",
      toCode: "west",
      sourceCount: 2,
    });
  });
});


describe("v6 separate Hours and About pages", () => {
  it("Hours page: branch selector, open words, Today line, full week; no branch list/map", async () => {
    fixture.branchesOverride = branchesPayload().map((b) => ({ ...b, weeklyHours }));
    renderPage("/s/shop/hours", <ShopHoursPage />);
    expect(await screen.findByRole("heading", { name: "Hours" })).toBeTruthy();
    // Selector chooses between branches with published hours.
    expect(screen.getByRole("button", { name: /Main · Cantt, Mirpur/ })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /West · Hall Road, Dadyal/ }));
    expect(await screen.findByText(/Today \(/)).toBeTruthy();
    expect(screen.getAllByText(/Closed now/).length).toBeGreaterThan(0);
    // Full week present, today highlighted with the Today marker.
    expect(screen.getByText("Monday")).toBeTruthy();
    expect(screen.getByText("Sunday")).toBeTruthy();
    // Separate page: no map, no order-from-branch list.
    expect(screen.queryByRole("region", { name: "Map of branches" })).toBeNull();
    expect(screen.queryByRole("link", { name: /Order from/ })).toBeNull();
  });

  it("Hours ?branch= preselects that branch over the saved one; bad code falls back (P2-1)", async () => {
    fixture.branchesOverride = branchesPayload().map((b) => ({ ...b, weeklyHours }));
    // Saved branch is main (beforeEach); the West row's link must land
    // on West's hours, not Main's.
    const { unmount } = renderPage("/s/shop/hours?branch=west", <ShopHoursPage />);
    expect(await screen.findByRole("heading", { name: "Hours" })).toBeTruthy();
    expect(
      screen.getByRole("button", { name: /West · Hall Road, Dadyal/ }).getAttribute("aria-pressed"),
    ).toBe("true");
    expect(
      screen.getByRole("button", { name: /Main · Cantt, Mirpur/ }).getAttribute("aria-pressed"),
    ).toBe("false");
    expect(screen.getByRole("region", { name: /Hours for West/ })).toBeTruthy();
    // Manual selector tap still works and is not overridden by the param.
    fireEvent.click(screen.getByRole("button", { name: /Main · Cantt, Mirpur/ }));
    expect(screen.getByRole("region", { name: /Hours for Main/ })).toBeTruthy();
    unmount();

    // Unknown branch code: saved branch (main) is preselected.
    renderPage("/s/shop/hours?branch=gone", <ShopHoursPage />);
    expect(await screen.findByRole("heading", { name: "Hours" })).toBeTruthy();
    expect(
      screen.getByRole("button", { name: /Main · Cantt, Mirpur/ }).getAttribute("aria-pressed"),
    ).toBe("true");
  });

  it("hours unconfigured: Hours route falls back to Branches and no Hours link shows", async () => {
    fixture.branchesOverride = branchesPayload().map((b) => ({ ...b, weeklyHours: null }));
    renderPage("/s/shop/hours", <ShopBranchesPage />);
    // The fallback target itself renders; footer/nav carry no Hours.
    expect(await screen.findByRole("heading", { name: "Our branches" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Hours" })).toBeNull();
  });

  it("About is its own page when configured, absent/fallback when not", async () => {
    fixture.descriptionFull = "Family karahi since 1998.";
    const { unmount } = renderPage("/s/shop/about", <ShopAboutPage />);
    expect(await screen.findByRole("heading", { name: "About" })).toBeTruthy();
    expect(screen.getByText("Family karahi since 1998.")).toBeTruthy();
    expect(screen.getAllByRole("link", { name: "About" }).length).toBeGreaterThan(0);
    unmount();
    fixture.descriptionFull = null;
    fixture.descriptionShort = null;
    renderPage("/s/shop/branches", <ShopBranchesPage />);
    expect(await screen.findByRole("heading", { name: "Our branches" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "About" })).toBeNull();
  });

  it("footer: compact links Hours/Branches/Contact/About + Call/WhatsApp + bottom facts", async () => {
    fixture.descriptionFull = "About text";
    fixture.privacyPublished = true;
    renderPage("/s/shop/branches", <ShopBranchesPage />);
    expect(await screen.findByRole("heading", { name: "Our branches" })).toBeTruthy();
    const footer = document.querySelector("footer")!;
    expect(footer).toBeTruthy();
    for (const name of ["Hours", "Branches", "Contact", "About", "Privacy"]) {
      expect(footer.querySelector(`a[href$="/${name === "Privacy" ? "privacy" : name.toLowerCase()}"]`)).toBeTruthy();
    }
    expect(footer.textContent).toContain("Open now");
    expect(footer.textContent).toContain("Your branch: Main, Cantt, Mirpur");
    expect(footer.textContent).toContain("Powered by");
    expect(footer.querySelector('a[href^="tel:"]')).toBeTruthy();
    expect(footer.querySelector('a[href*="wa.me"]')).toBeTruthy();
  });
});
