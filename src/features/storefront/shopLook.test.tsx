import { describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { DEFAULT_STOREFRONT_CONFIG, type StorefrontConfig } from "@/features/storefront-theme/theme";
import { ShopHero, ShopNavbar } from "./ShopHeader";
import { ShopSections, shopLookRootProps } from "./shopLook";
import type { PublicBranch, StoreProfile } from "./types";

const branch: PublicBranch = {
  name: "Main",
  code: "main",
  isMain: true,
  address: { locality: "Cantt", city: "Mirpur", street: "Main Bazaar Road" },
  phone: "+923001234567",
  whatsAppNumber: "+923001234567",
  availability: { isOpen: true, todayIntervals: [{ opensAt: "09:00:00", closesAt: "23:00:00" }] },
  weeklyHours: {
    timezone: "Asia/Karachi",
    days: [
      { day: 1, isClosed: false, intervals: [{ opensAt: "09:00:00", closesAt: "23:00:00" }] },
      { day: 2, isClosed: true, intervals: [] },
    ],
  },
  channels: { dineIn: true, takeaway: true, whatsAppOrdering: false, delivery: true },
};

const profile: StoreProfile = {
  slug: "shop",
  name: "Shop",
  descriptionShort: null,
  descriptionFull: "Family recipes since 1998.",
  logoUrl: null,
  coverUrl: "https://example.com/cover.jpg",
  phone: "+923001234567",
  whatsAppNumber: "+923001234567",
  digitalMenuEnabled: true,
  branches: [branch],
  theme: null,
};

const cfg = (over: Partial<StorefrontConfig> = {}): StorefrontConfig => ({
  ...DEFAULT_STOREFRONT_CONFIG,
  sectionOrder: [...DEFAULT_STOREFRONT_CONFIG.sectionOrder],
  ...over,
});

function renderSections(config: StorefrontConfig) {
  return render(
    <MemoryRouter>
      <ShopSections
        config={config}
        slug="shop"
        profile={profile}
        branch={branch}
        branches={[branch]}
        menu={<p>THE MENU</p>}
      />
    </MemoryRouter>,
  );
}

describe("published shop-look on the public shop", () => {
  it("sections render in the owner's order, menu included", () => {
    const { container } = renderSections(
      cfg({ sectionOrder: ["contact", "about", "menu", "hours", "branches"] }),
    );
    const order = [...container.querySelectorAll("[data-shop-section-order]")].map((el) =>
      el.getAttribute("data-shop-section-order"),
    );
    expect(order).toEqual(["contact", "about", "menu", "hours", "branches"]);
    expect(screen.getByText("Family recipes since 1998.")).toBeTruthy();
    expect(screen.getByText("THE MENU")).toBeTruthy();
    expect(screen.getByText(/9:00 am – 11:00 pm/)).toBeTruthy();
    expect(screen.getByText("You are looking at this branch")).toBeTruthy();
  });

  it("toggles hide about/hours/branches; menu and contact stay", () => {
    const { container } = renderSections(
      cfg({ showAbout: false, showHours: false, showBranches: false }),
    );
    const order = [...container.querySelectorAll("[data-shop-section-order]")].map((el) =>
      el.getAttribute("data-shop-section-order"),
    );
    expect(order).toEqual(["menu", "contact"]);
    expect(screen.queryByText("Family recipes since 1998.")).toBeNull();
    expect(screen.queryByText("Opening hours")).toBeNull();
    expect(screen.queryByText("Our branches")).toBeNull();
    expect(screen.getByText("Find us")).toBeTruthy();
  });

  it("root props carry template + shop colours", () => {
    const props = shopLookRootProps({
      ...profile,
      theme: cfg({ template: "classic", primaryColor: "maroon" }),
    });
    expect(props["data-template"]).toBe("classic");
    expect((props.style as Record<string, string>)["--sf-primary"]).toBe("#7F1D2D");
  });

  it("modern hero: cover shown, only shop words — nothing invented", () => {
    const { container } = render(<ShopHero profile={profile} branch={branch} config={cfg()} />);
    expect(container.querySelector('[data-shop-hero="modern"]')).toBeTruthy();
    expect(container.querySelector("img")?.getAttribute("src")).toBe("https://example.com/cover.jpg");
    expect(screen.getByRole("heading", { name: "Shop" })).toBeTruthy();
    expect(screen.queryByText(/Fresh food, delivered fast/)).toBeNull();
    expect(screen.queryByText(/satisfy every craving/)).toBeNull();
  });

  it("cover that fails to load falls back to the themed panel, no broken img", () => {
    const { container } = render(<ShopHero profile={profile} branch={branch} config={cfg()} />);
    const img = container.querySelector("img");
    expect(img?.getAttribute("src")).toBe("https://example.com/cover.jpg");
    fireEvent.error(img!);
    expect(container.querySelector("img")).toBeNull();
    expect(screen.getByRole("heading", { name: "Shop" })).toBeTruthy();
  });

  it("showCover off hides the cover in both templates; classic is a centred masthead", () => {
    const modern = render(
      <ShopHero profile={profile} branch={branch} config={cfg({ showCover: false })} />,
    );
    expect(modern.container.querySelector("img")).toBeNull();
    modern.unmount();
    const classic = render(
      <ShopHero
        profile={{ ...profile, descriptionShort: "Karahi and naan" }}
        branch={branch}
        config={cfg({ template: "classic", showCover: false })}
      />,
    );
    expect(classic.container.querySelector('[data-shop-hero="classic"]')).toBeTruthy();
    expect(classic.container.querySelector("img")).toBeNull();
    expect(screen.getByText("Karahi and naan")).toBeTruthy();
  });

  it("showHours off hides the open pill in the hero", () => {
    render(<ShopHero profile={profile} branch={branch} config={cfg({ showHours: false })} />);
    expect(screen.queryByText(/Open now/)).toBeNull();
  });
  it("classic hero with showCover but no cover renders no empty strip (L7)", () => {
    const { container } = render(
      <ShopHero
        profile={{ ...profile, coverUrl: null, logoUrl: null }}
        branch={branch}
        config={cfg({ template: "classic", showCover: true })}
      />,
    );
    const hero = container.querySelector('[data-shop-hero="classic"]');
    expect(hero).toBeTruthy();
    expect(hero?.querySelector("img")).toBeNull();
    // No placeholder band above the masthead: first child is the masthead.
    expect(hero?.firstElementChild?.className).not.toContain("bg-brand-soft");
    expect(screen.getByRole("heading", { name: "Shop" })).toBeTruthy();
  });

  it("contact section falls back to the shop phone when the branch has none (L7)", () => {
    const branchNoPhone: PublicBranch = { ...branch, phone: null, whatsAppNumber: null };
    render(
      <MemoryRouter>
        <ShopSections
          config={cfg()}
          slug="shop"
          profile={{ ...profile, phone: "+923219876543", whatsAppNumber: null }}
          branch={branchNoPhone}
          branches={[branchNoPhone]}
          menu={<p>THE MENU</p>}
        />
      </MemoryRouter>,
    );
    const call = screen.getByRole("link", { name: /Call us/ });
    expect(call.getAttribute("href")).toBe("tel:+923219876543");
  });

  it("phone menu (portal on body) carries the shop colour, not default green", () => {
    const maroon: StoreProfile = {
      ...profile,
      theme: cfg({ primaryColor: "maroon", accentColor: "teal" }),
    };
    render(
      <MemoryRouter>
        <main className="sf-root" {...shopLookRootProps(maroon)}>
          <ShopNavbar
            profile={maroon}
            cartCount={2}
            onCart={() => {}}
            homeHref="/s/shop"
            locationLabel={null}
            onChangeLocation={() => {}}
          />
        </main>
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Open shop pages menu" }));
    const dialog = screen.getByRole("dialog", { name: "Shop pages" });
    // Portal root is outside the page .sf-root: vars must be on it directly.
    expect(dialog.parentElement).toBe(document.body);
    expect((dialog as HTMLElement).style.getPropertyValue("--sf-primary")).toBe("#7F1D2D");
    expect((dialog as HTMLElement).style.getPropertyValue("--sf-accent")).toBe("#0F766E");
    expect(dialog.getAttribute("data-template")).toBe("modern");
  });
});
