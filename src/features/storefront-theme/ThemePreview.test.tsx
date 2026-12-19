import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { ThemePreview } from "./ThemePreview";
import { DEFAULT_STOREFRONT_CONFIG, type StorefrontConfig } from "./theme";

const cfg = (patch: Partial<StorefrontConfig>): StorefrontConfig => ({
  ...DEFAULT_STOREFRONT_CONFIG,
  ...patch,
});

/** PS-05: the preview must mirror the real storefront at phone width. */
describe("ThemePreview truth", () => {
  it("modern menu is list rows with end-side photo tiles, not a 2-column photo-top grid", () => {
    const { container } = render(
      <ThemePreview config={cfg({ template: "modern" })} storeName="Shop" />,
    );
    const menu = container.querySelector('[data-preview-menu="modern"]') as HTMLElement;
    expect(menu.querySelector(".grid-cols-2")).toBeNull();
    const items = container.querySelectorAll("[data-preview-item]");
    expect(items).toHaveLength(2);
    for (const item of items) {
      const tile = item.querySelector("[data-preview-photo-tile]") as HTMLElement;
      // Tile is the END-side child, after the copy — like the real card.
      expect(item.lastElementChild).toBe(tile);
      expect(item.className).toContain("rounded-card");
    }
  });

  it("classic menu is a single column of squared cards under a centred title", () => {
    const { container } = render(
      <ThemePreview config={cfg({ template: "classic" })} storeName="Shop" />,
    );
    const menu = container.querySelector('[data-preview-menu="classic"]') as HTMLElement;
    expect(menu.querySelector("p")?.className).toContain("text-center");
    for (const item of container.querySelectorAll("[data-preview-item]")) {
      expect(item.className).toContain("rounded-[4px]");
      expect(item.querySelector("[data-preview-photo-tile]")).toBeTruthy();
    }
    expect(container.querySelector("[data-preview-cover-strip]")).toBeTruthy();
  });

  it("classic with cover off shows no strip, like the real page", () => {
    const { container } = render(
      <ThemePreview config={cfg({ template: "classic", showCover: false })} storeName="Shop" />,
    );
    expect(container.querySelector("[data-preview-cover-strip]")).toBeNull();
  });

  it("accent is reserved for the cart-count badge", () => {
    const { container } = render(
      <ThemePreview
        config={cfg({ primaryColor: "maroon", accentColor: "teal" })}
        storeName="Shop"
      />,
    );
    const badge = container.querySelector("[data-preview-accent-badge]") as HTMLElement;
    expect(badge.style.backgroundColor).toBe("rgb(15, 118, 110)"); // teal accent
  });

  it("preview header mirrors the real navbar colours (strip, tile, cart badge, Add)", () => {
    const { container } = render(
      <ThemePreview
        config={cfg({ primaryColor: "maroon", accentColor: "teal" })}
        storeName="Shop"
      />,
    );
    const strip = container.querySelector("[data-preview-header-strip]") as HTMLElement;
    expect(strip.style.background).toContain("#7F1D2D"); // maroon primary
    expect(strip.style.background).toContain("#0F766E"); // teal accent
    for (const sel of ["[data-preview-logo-tile]", "[data-preview-cart-badge]", "[data-preview-add]"]) {
      const el = container.querySelector(sel) as HTMLElement;
      expect(el.style.backgroundColor).toBe("rgb(127, 29, 45)");
      expect(el.style.color).toBe("rgb(255, 255, 255)"); // contrast-safe on-colour
    }
  });

  it("preview is pinned light and honours the hours toggle", () => {
    const { container } = render(
      <ThemePreview config={cfg({ showHours: false })} storeName="Shop" />,
    );
    const root = container.querySelector("[data-preview-root]") as HTMLElement;
    expect(root.className).toContain("bg-white");
    expect(root.style.colorScheme).toBe("light");
    expect(container.querySelector('[data-preview-section="hours"]')).toBeNull();
    expect(container.querySelector('[data-preview-section="branches"]')).toBeNull();
    expect(container.querySelector('[data-preview-section="contact"]')).toBeNull();
    expect(screen.getByText(/Open now/)).toBeTruthy();
    expect(screen.queryByText("Opening hours")).toBeNull();
  });

  it("shows the hours action in the hero when enabled", () => {
    render(<ThemePreview config={cfg({ showHours: true })} storeName="Shop" />);
    expect(screen.getAllByText("Opening hours").length).toBeGreaterThan(0);
  });
});
