import { describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import {
  DEFAULT_STOREFRONT_CONFIG,
  THEME_COLOR_NAMES,
  themeTokens,
  type StorefrontConfig,
} from "@/features/storefront-theme/theme";
import { ShopHero, ShopNavbar } from "./ShopHeader";
import { announcementOf, journeyHeaderStyle, ShopFooter, ShopSections, shopLookRootProps } from "./shopLook";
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
        profile={profile}
        menu={<p>THE MENU</p>}
      />
    </MemoryRouter>,
  );
}

describe("published shop-look on the public shop", () => {
  it("v6: menu page is menu only — About is its own page, never a menu section", () => {
    const { container } = renderSections(
      cfg({ sectionOrder: ["about", "menu"] }),
    );
    const order = [...container.querySelectorAll("[data-shop-section-order]")].map((el) =>
      el.getAttribute("data-shop-section-order"),
    );
    expect(order).toEqual(["menu"]);
    expect(screen.queryByText("Family recipes since 1998.")).toBeNull();
    expect(screen.getByText("THE MENU")).toBeTruthy();
    expect(screen.queryByText(/9:00 am – 11:00 pm/)).toBeNull();
    expect(screen.queryByText("You are looking at this branch")).toBeNull();
  });

  it("menu only regardless of About toggle", () => {
    const { container } = renderSections(
      cfg({ showAbout: false, showHours: false }),
    );
    const order = [...container.querySelectorAll("[data-shop-section-order]")].map((el) =>
      el.getAttribute("data-shop-section-order"),
    );
    expect(order).toEqual(["menu"]);
    expect(screen.queryByText("Family recipes since 1998.")).toBeNull();
    expect(screen.queryByText("Opening hours")).toBeNull();
    expect(screen.queryByText("Our branches")).toBeNull();
    expect(screen.queryByText("Find us")).toBeNull();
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
      <ShopHero profile={{ ...profile, showCover: false }} branch={branch} config={cfg({})} />,
    );
    expect(modern.container.querySelector("img")).toBeNull();
    modern.unmount();
    const classic = render(
      <ShopHero
        profile={{ ...profile, showCover: false, descriptionShort: "Karahi and naan" }}
        branch={branch}
        config={cfg({ template: "classic" })}
      />,
    );
    expect(classic.container.querySelector('[data-shop-hero="classic"]')).toBeTruthy();
    expect(classic.container.querySelector("img")).toBeNull();
    expect(screen.getByText("Karahi and naan")).toBeTruthy();
  });

  it("bright (pure-white) cover: solid hero scrim 70% black, journey solid blend AA for small text", () => {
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
    // v6 solid scrim: one flat black/70 layer, no gradient stops.
    const stops = [...(scrim?.className.matchAll(/black\/(\d+)/g) ?? [])].map((m) =>
      Number(m[1]),
    );
    expect(stops).toEqual([70]);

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

    // Journey header (checkout/status/table): v6 solid multiply
    // blend of the shop deep colour over the cover. Over a pure-white
    // cover the result is exactly the blend colour (deep 88% + black
    // 12%); small-text variants must stay AA for every allowlist colour.
    for (const primaryColor of THEME_COLOR_NAMES) {
      const config = cfg({ primaryColor });
      const style = journeyHeaderStyle(bright, config);
      expect(String(style?.backgroundImage ?? ""), primaryColor).not.toContain("gradient");
      expect(style?.backgroundBlendMode, primaryColor).toBe("multiply");
      const pct = Number(
        String(style?.backgroundColor ?? "").match(/var\(--sf-deep\) (\d+)%/)?.[1] ?? 0,
      );
      expect(pct, primaryColor).toBeGreaterThanOrEqual(85);
      const deep = hex(themeTokens(config).deep);
      const bg = over(deep, pct / 100, BLACK);
      const variants: [string, number][] = [
        ["white", contrast(WHITE, bg)],
        ["white/85", contrast(over(WHITE, 0.85, bg), bg)],
        ["white/75", contrast(over(WHITE, 0.75, bg), bg)],
        ["badge bg-white/15", contrast(WHITE, over(WHITE, 0.15, bg))],
        ["hover bg-white/10", contrast(WHITE, over(WHITE, 0.1, bg))],
      ];
      for (const [label, ratio] of variants) {
        expect(ratio, `${primaryColor} ${label}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("v6 hero: only Open now status — no opening-hours button or time, even when hours are shown", () => {
    render(<ShopHero profile={profile} branch={branch} config={cfg({ showHours: true })} />);
    expect(screen.getByText("Open now")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /opening hours/i })).toBeNull();
    expect(screen.queryByText(/till|closes|opens/i)).toBeNull();
  });
  it("v6 hero closed: only Closed now", () => {
    render(
      <ShopHero
        profile={profile}
        branch={{ ...branch, availability: { isOpen: false, nextOpeningUtc: "2026-12-31T07:00:00Z" } }}
        config={cfg({ showHours: true })}
      />,
    );
    expect(screen.getByText("Closed now")).toBeTruthy();
    expect(screen.queryByText(/opens/i)).toBeNull();
  });
  it("classic hero with showCover but no cover renders no empty strip (L7)", () => {
    const { container } = render(
      <ShopHero
        profile={{ ...profile, coverUrl: null, logoUrl: null }}
        branch={branch}
        config={cfg({ template: "classic" })}
      />,
    );
    const hero = container.querySelector('[data-shop-hero="classic"]');
    expect(hero).toBeTruthy();
    expect(hero?.querySelector("img")).toBeNull();
    // No placeholder band above the masthead: first child is the masthead.
    expect(hero?.firstElementChild?.className).not.toContain("bg-brand-soft");
    expect(screen.getByRole("heading", { name: "Shop" })).toBeTruthy();
  });

  it("does not repeat branch contact details in the menu content", () => {
    const branchNoPhone: PublicBranch = { ...branch, phone: null, whatsAppNumber: null };
    render(
      <MemoryRouter>
        <ShopSections
          config={cfg()}
          profile={{ ...profile, phone: "+923219876543", whatsAppNumber: null }}
          menu={<p>THE MENU</p>}
        />
      </MemoryRouter>,
    );
    expect(screen.queryByRole("link", { name: /Call/ })).toBeNull();
    expect(screen.queryByText(/Cantt/)).toBeNull();
    expect(branchNoPhone.code).toBe("main");
  });

  it("approved links visible, no More menu (phone row, not a portal)", () => {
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
    expect(screen.queryByRole("button", { name: /More/ })).toBeNull();
    for (const name of ["Food menu", "Find us", "Contact us"])
      expect(screen.getByRole("link", { name })).toBeTruthy();
  });
});

describe("one shop footer (identity, links, branch facts)", () => {
  it("no branch known: identity + links + © only; published shop policies linked", () => {
    render(
      <MemoryRouter initialEntries={["/shop"]}><Routes><Route path="/:slug" element={
        <ShopFooter
          profile={{
            ...profile,
            phone: null,
            whatsAppNumber: null,
            hasPublishedPrivacyPolicy: true,
            hasPublishedOrderingTerms: true,
          }}
        />
      } /></Routes></MemoryRouter>,
    );
    expect(screen.queryByText(/Main Bazaar Road/)).toBeNull();
    expect(screen.queryByRole("link", { name: /Call/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /hours/i })).toBeNull();
    expect(screen.queryByText(/Your branch/)).toBeNull();
    expect(screen.getByRole("link", { name: "Contact" }).getAttribute("href")).toBe("/shop/contact");
    expect(screen.getByRole("link", { name: "Branches" }).getAttribute("href")).toBe("/shop/branches");
    // Legal links are this shop's own published policies (checkpoint
    // wins, owner hybrid ruling) — never the platform legal pages.
    expect(screen.getByRole("link", { name: "Privacy" }).getAttribute("href")).toBe("/shop/privacy");
    expect(screen.getByRole("link", { name: "Ordering Terms" }).getAttribute("href")).toBe("/shop/ordering-terms");
    expect(screen.queryByRole("link", { name: /Dastarkhwan (privacy|terms)/i })).toBeNull();
    expect(screen.getByText(/Powered by/)).toBeTruthy();
  });

  it("unpublished shop policies are never linked; each flag gates its own link", () => {
    const { unmount } = render(
      <MemoryRouter initialEntries={["/shop"]}><Routes><Route path="/:slug" element={
        <ShopFooter profile={{ ...profile, phone: null, whatsAppNumber: null }} />
      } /></Routes></MemoryRouter>,
    );
    expect(screen.queryByRole("link", { name: "Privacy" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Ordering Terms" })).toBeNull();
    expect(screen.getByRole("link", { name: "Contact" })).toBeTruthy();
    unmount();
    render(
      <MemoryRouter initialEntries={["/shop"]}><Routes><Route path="/:slug" element={
        <ShopFooter
          profile={{ ...profile, hasPublishedPrivacyPolicy: true, hasPublishedOrderingTerms: false }}
        />
      } /></Routes></MemoryRouter>,
    );
    expect(screen.getByRole("link", { name: "Privacy" }).getAttribute("href")).toBe("/shop/privacy");
    expect(screen.queryByRole("link", { name: "Ordering Terms" })).toBeNull();
  });

  it("saved branch: Your branch line, status, hours trigger, call/WhatsApp with numbers in labels", () => {
    render(
      <MemoryRouter initialEntries={["/shop"]}><Routes><Route path="/:slug" element={
        <ShopFooter profile={profile} branch={branch} branchLabelKind="your" />
      } /></Routes></MemoryRouter>,
    );
    expect(screen.getByText(/Your branch: Main, Cantt, Mirpur/)).toBeTruthy();
    expect(screen.getByText(/Open now/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Hours" }).getAttribute("href")).toBe("/shop/hours");
    expect(
      screen.getByRole("link", { name: "Call +923001234567" }).getAttribute("href"),
    ).toBe("tel:+923001234567");
    expect(
      screen.getByRole("link", { name: "WhatsApp +923001234567" }).getAttribute("href"),
    ).toContain("wa.me");
  });

  it("order/table branch is named only — never Your branch; shop fallback numbers labelled as the shop's", () => {
    const branchNoNumbers: PublicBranch = { ...branch, phone: null, whatsAppNumber: null };
    render(
      <MemoryRouter initialEntries={["/shop"]}><Routes><Route path="/:slug" element={
        <ShopFooter
          profile={{ ...profile, phone: "+923219876543", whatsAppNumber: "+923219876543" }}
          branch={branchNoNumbers}
        />
      } /></Routes></MemoryRouter>,
    );
    expect(screen.getByText(/Main, Cantt, Mirpur/)).toBeTruthy();
    expect(screen.queryByText(/Your branch/)).toBeNull();
    expect(screen.getByRole("link", { name: "Call the shop +923219876543" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "WhatsApp the shop +923219876543" })).toBeTruthy();
  });

  it("unconfigured facts hide; showHours off hides the footer Hours link but keeps status", () => {
    render(
      <MemoryRouter initialEntries={["/shop"]}><Routes><Route path="/:slug" element={
        <ShopFooter
          profile={{
            ...profile,
            phone: null,
            whatsAppNumber: null,
            descriptionShort: null,
            descriptionFull: null,
            theme: cfg({ showHours: false }),
          }}
          branch={{ ...branch, phone: null, whatsAppNumber: null }}
          branchLabelKind="your"
        />
      } /></Routes></MemoryRouter>,
    );
    expect(screen.queryByRole("link", { name: /Call/ })).toBeNull();
    expect(screen.queryByRole("link", { name: /WhatsApp/ })).toBeNull();
    expect(screen.queryByRole("link", { name: "Hours" })).toBeNull();
    expect(screen.getByText(/Open now/)).toBeTruthy();
    // No published policies on this profile: no legal links at all.
    expect(screen.queryByRole("link", { name: "Privacy" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Ordering Terms" })).toBeNull();
  });

  it("footer text colours pass AA on every allowlist deep colour", () => {
    type Rgb = [number, number, number];
    const WHITE: Rgb = [255, 255, 255];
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
          const v = c / 255;
          return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
        })
        .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i]!, 0);
    const contrast = (a: Rgb, b: Rgb) => {
      const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
      return (hi! + 0.05) / (lo! + 0.05);
    };
    // Footer variants: white (name/powered-by), white/90 (status +
    // hours trigger), white/88 (links, storefront.css), white/85 (©).
    for (const primaryColor of THEME_COLOR_NAMES) {
      const deep = hex(themeTokens(cfg({ primaryColor })).deep);
      for (const alpha of [1, 0.9, 0.88, 0.85]) {
        expect(
          contrast(over(WHITE, alpha, deep), deep),
          `${primaryColor} white/${alpha}`,
        ).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
});

describe("announcementOf expiry boundary", () => {
  const ends = "2026-12-25T00:00:00Z";
  const withAnnouncement = {
    ...profile,
    announcementText: "Closed on Friday",
    announcementEnabled: true,
    announcementEndsAtUtc: ends,
  };
  it("is off AT the stop instant, on just before", () => {
    expect(announcementOf(withAnnouncement, new Date("2026-12-24T23:59:59Z"))).toBe("Closed on Friday");
    expect(announcementOf(withAnnouncement, new Date(ends))).toBeNull();
  });
  it("never splits a surrogate pair when trimming to 80", () => {
    const text = `${"x".repeat(79)}\u{1F600}tail`;
    const out = announcementOf({ ...withAnnouncement, announcementText: text, announcementEndsAtUtc: null });
    expect(out).toBe("x".repeat(79));
  });
});


describe("approved top nav (2026-12-31)", () => {
  it("cart no outer box: Cart word, count badge, food total; no Call, no Change", () => {
    const { container } = render(
      <MemoryRouter initialEntries={["/shop"]}><Routes><Route path="/:slug" element={
        <ShopNavbar
          profile={profile}
          cartCount={2}
          cartTotal={2899}
          statusLabel="Open now · Main"
          onCart={() => {}}
          homeHref="/s/shop"
          locationLabel="Delivery · Main, Cantt"
          method="delivery"
          onChangeLocation={() => {}}
        />
      } /></Routes></MemoryRouter>,
    );
    const cart = screen.getByRole("button", { name: /^2 Cart Rs/ });
    expect(cart.getAttribute("data-cart-ticket")).not.toBeNull();
    expect(cart.textContent).toContain("Cart");
    expect(cart.textContent).toContain("2,899");
    expect(cart.textContent).toContain("2");
    // No outer box around the cart.
    expect(cart.className).not.toContain("border");
    expect(cart.className).not.toContain("bg-[#fbf0d7]");
    // No Call button, no Change word anywhere in the top nav.
    expect(screen.queryByRole("link", { name: /Call/ })).toBeNull();
    expect(screen.queryByText("Change")).toBeNull();
    // Approved links visible with exact words.
    for (const name of ["Food menu", "Find us", "Contact us"])
      expect(screen.getByRole("link", { name })).toBeTruthy();
    expect(screen.getByText("Open now")).toBeTruthy();
    expect(container.querySelector("header")?.className).toContain("bg-[#fffdf8]");
  });

  it("empty cart: quiet Empty, no badge, no fake total; large cart keeps count+total", () => {
    const { rerender } = render(
      <MemoryRouter initialEntries={["/shop"]}><Routes><Route path="/:slug" element={
        <ShopNavbar profile={profile} cartCount={0} cartTotal={0} onCart={() => {}} homeHref="/s/shop" locationLabel={null} onChangeLocation={() => {}} />
      } /></Routes></MemoryRouter>,
    );
    const empty = screen.getByRole("button", { name: "Cart Empty" });
    expect(empty.textContent).toContain("Empty");
    expect(empty.textContent).not.toContain("Rs");
    expect(empty.className).not.toContain("border");
    rerender(
      <MemoryRouter initialEntries={["/shop"]}><Routes><Route path="/:slug" element={
        <ShopNavbar profile={profile} cartCount={12} cartTotal={12450} onCart={() => {}} homeHref="/s/shop" locationLabel={null} onChangeLocation={() => {}} />
      } /></Routes></MemoryRouter>,
    );
    const large = screen.getByRole("button", { name: /^12 Cart Rs/ });
    expect(large.textContent).toContain("12");
    expect(large.textContent).toContain("12,450");
  });

  it("phone configured or not: no Call anywhere in nav", () => {
    render(
      <MemoryRouter initialEntries={["/shop"]}><Routes><Route path="/:slug" element={
        <ShopNavbar profile={{ ...profile, phone: null }} cartCount={0} onCart={() => {}} homeHref="/s/shop" locationLabel={null} onChangeLocation={() => {}} />
      } /></Routes></MemoryRouter>,
    );
    expect(screen.queryByRole("link", { name: /Call/ })).toBeNull();
  });
});
