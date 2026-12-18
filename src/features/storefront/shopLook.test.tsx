import { describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import {
  DEFAULT_STOREFRONT_CONFIG,
  THEME_COLOR_NAMES,
  themeTokens,
  type StorefrontConfig,
} from "@/features/storefront-theme/theme";
import { ShopHero, ShopNavbar } from "./ShopHeader";
import { journeyHeaderStyle, ShopFooter, ShopSections, shopLookRootProps } from "./shopLook";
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
    // Hours section is compact status + View Hours; timetable is popup-only.
    expect(screen.queryByText(/9:00 am – 11:00 pm/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "View hours" }));
    expect(screen.getAllByText(/9:00 am – 11:00 pm/).length).toBeGreaterThan(0);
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

  it("bright (pure-white) cover: hero scrim >=70% black at every stop, journey overlay AA for small text (Q-12 review)", () => {
    // Fixture: the brightest cover an owner can upload — pure white
    // behind the whole hero text block and the journey header.
    const bright: StoreProfile = {
      ...profile,
      coverUrl: "https://example.com/pure-white-cover.jpg",
      descriptionShort: "Karahi and naan",
    };
    const { container } = render(<ShopHero profile={bright} branch={branch} config={cfg()} />);
    expect(screen.getByRole("heading", { name: "Shop" })).toBeTruthy();
    expect(screen.getByText("Karahi and naan")).toBeTruthy();
    const scrim = container.querySelector("[data-hero-scrim]");
    expect(scrim).toBeTruthy();
    // Parse the rendered gradient stops (from/via/to) — the lightest
    // stop is what the top of the h1 can sit on.
    const stops = [...(scrim?.className.matchAll(/black\/(\d+)/g) ?? [])].map((m) =>
      Number(m[1]),
    );
    expect(stops.length).toBeGreaterThanOrEqual(2);
    expect(Math.min(...stops)).toBeGreaterThanOrEqual(70);

    // WCAG contrast helpers; composite = fg at alpha over bg.
    type Rgb = [number, number, number];
    const WHITE: Rgb = [255, 255, 255];
    const BLACK: Rgb = [0, 0, 0];
    const hex = (h: string): Rgb => [
      parseInt(h.slice(1, 3), 16),
      parseInt(h.slice(3, 5), 16),
      parseInt(h.slice(5, 7), 16),
    ];
    const over = (fg: Rgb, alpha: number, bg: Rgb): Rgb =>
      fg.map((c, i) => alpha * c + (1 - alpha) * bg[i]!) as Rgb;
    const luminance = (rgb: Rgb) =>
      rgb
        .map((c) => {
          const s = c / 255;
          return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
        })
        .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i]!, 0);
    const contrast = (a: Rgb, b: Rgb) => {
      const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
      return (hi! + 0.05) / (lo! + 0.05);
    };

    // Hero small text (white facts line) at the lightest scrim stop
    // over the pure-white cover.
    const heroBg = over(BLACK, Math.min(...stops) / 100, WHITE);
    expect(contrast(WHITE, heroBg)).toBeGreaterThanOrEqual(4.5);

    // Journey header (checkout/status/table): parse the actual
    // overlay layers journeyHeaderStyle emits and composite them
    // over the pure-white cover, for every allowlist colour and
    // both gradient ends. Small-text variants used in the header:
    // white, white/85, white/75, white on bg-white/15 badge,
    // white on hover:bg-white/10.
    for (const primaryColor of THEME_COLOR_NAMES) {
      const config = cfg({ primaryColor });
      const style = journeyHeaderStyle(bright, config);
      const image = String(style?.backgroundImage ?? "");
      const scrimAlpha = Number(image.match(/rgb\(0 0 0 \/ ([\d.]+)\)/)?.[1] ?? 0);
      const colourStops = [
        ...image.matchAll(/color-mix\(in srgb, var\(--sf-(deep|primary)\) (\d+)%/g),
      ];
      expect(colourStops.length, primaryColor).toBe(2);
      const tokens = themeTokens(config);
      for (const [, which, pct] of colourStops) {
        const colour = hex(which === "deep" ? tokens.deep : tokens.primary);
        const bg = over(BLACK, scrimAlpha, over(colour, Number(pct) / 100, WHITE));
        const variants: [string, number][] = [
          ["white", contrast(WHITE, bg)],
          ["white/85", contrast(over(WHITE, 0.85, bg), bg)],
          ["white/75", contrast(over(WHITE, 0.75, bg), bg)],
          ["badge bg-white/15", contrast(WHITE, over(WHITE, 0.15, bg))],
          ["hover bg-white/10", contrast(WHITE, over(WHITE, 0.1, bg))],
        ];
        for (const [label, ratio] of variants) {
          expect(ratio, `${primaryColor} ${which} ${label}`).toBeGreaterThanOrEqual(4.5);
        }
      }
    }
  });

  it("showHours off hides View hours only, never the open status (Q-11)", () => {
    render(<ShopHero profile={profile} branch={branch} config={cfg({ showHours: false })} />);
    expect(screen.getByText(/Open now/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /view hours/i })).toBeNull();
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

describe("E-12 one shop footer", () => {
  it("address, Call dials phone (not WhatsApp), WhatsApp separate, hours/about/contact/legal", () => {
    const b: PublicBranch = {
      ...branch,
      phone: "05827 123456",
      whatsAppNumber: "+923009876543",
    };
    render(
      <MemoryRouter>
        <ShopFooter profile={{ ...profile, phone: null, whatsAppNumber: null }} branch={b} />
      </MemoryRouter>,
    );
    expect(screen.getByText(/Main Bazaar Road/)).toBeTruthy();
    const call = screen.getByRole("link", { name: /Call 05827 123456/ });
    expect(call.getAttribute("href")).toBe("tel:05827123456");
    const wa = screen.getByRole("link", { name: /Message on WhatsApp/ });
    expect(wa.getAttribute("href")).toContain("923009876543");
    // View Hours popup, not a page link (owner 2026-12-17 20:03).
    fireEvent.click(screen.getByRole("button", { name: "View hours" }));
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(screen.getAllByText(/9:00 am – 11:00 pm/).length).toBeGreaterThan(0);
    // Q-12h: footer is inert behind the open popup; close it first.
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.getByRole("link", { name: "About" }).getAttribute("href")).toBe("/s/shop#shop-about");
    expect(screen.getByRole("link", { name: "Contact" }).getAttribute("href")).toBe("/s/shop/contact");
    expect(screen.getByRole("link", { name: "Privacy" }).getAttribute("href")).toBe("/privacy");
    expect(screen.getByRole("link", { name: "Terms" }).getAttribute("href")).toBe("/terms");
  });

  it("unconfigured facts hide; no dead call/WhatsApp/about", () => {
    render(
      <MemoryRouter>
        <ShopFooter
          profile={{ ...profile, phone: null, whatsAppNumber: null, descriptionShort: null, descriptionFull: null }}
          branch={{ ...branch, phone: null, whatsAppNumber: null, address: null, availability: null }}
        />
      </MemoryRouter>,
    );
    expect(screen.queryByRole("link", { name: /Call/ })).toBeNull();
    expect(screen.queryByRole("link", { name: /WhatsApp/ })).toBeNull();
    expect(screen.queryByRole("link", { name: "About" })).toBeNull();
    expect(screen.getByRole("link", { name: "Privacy" })).toBeTruthy();
  });
});
