import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { buildCartLine, cartDisplayTotal, publicItemOriginalDisplayPrice } from "./cart";
import { ItemCard, ItemPriceLabel, ItemSheet } from "./components";
import type { PublicMenuItem } from "./types";

/** Backend contract: price/displayPrice/variant price arrive ALREADY
 *  discounted; original* legs are for the struck-through label only. */
const discounted: PublicMenuItem = {
  name: "Burger",
  description: "Crispy chicken",
  price: 360,
  displayPrice: 410, // 360 + 50 cheapest required extra (undiscounted)
  originalPrice: 450,
  originalDisplayPrice: 500,
  discountEnabled: true,
  discountType: "Percentage",
  discountValue: 20,
  currency: "PKR",
  orderCode: "BURGER",
  variants: [],
  modifierGroups: [
    {
      name: "Sauce",
      isRequired: true,
      minSelections: 1,
      maxSelections: 1,
      modifiers: [{ name: "Garlic", priceDelta: 50, orderCode: "GARLIC" }],
    },
  ],
};

const sizedDiscounted: PublicMenuItem = {
  ...discounted,
  name: "Karahi",
  price: null,
  displayPrice: 400,
  originalPrice: null,
  originalDisplayPrice: 500,
  orderCode: "KARAHI",
  variants: [
    { name: "Half", price: 400, originalPrice: 500, orderCode: "KARAHI-H" },
    { name: "Full", price: 720, originalPrice: 900, orderCode: "KARAHI-F" },
  ],
  modifierGroups: [],
};

describe("storefront product discount display", () => {
  it("card price strikes the original from-price, shows discounted", () => {
    const { container } = render(<ItemPriceLabel item={discounted} />);
    expect(container.textContent).toMatch(/500/);
    expect(container.textContent).toMatch(/410/);
    expect(container.querySelector(".line-through")?.textContent).toMatch(/500/);
  });

  it("no discount in the data = no struck price invented", () => {
    const plain: PublicMenuItem = {
      ...discounted,
      discountEnabled: false,
      originalDisplayPrice: 500,
    };
    expect(publicItemOriginalDisplayPrice(plain)).toBeNull();
    const { container } = render(<ItemCard item={plain} onSelect={vi.fn()} onQuickAdd={vi.fn()} />);
    expect(container.querySelector(".line-through")).toBeNull();
  });

  it("item sheet strikes variant originals; cart uses discounted variant price once", () => {
    const { container } = render(
      <ItemSheet item={sizedDiscounted} open onClose={vi.fn()} onAdd={vi.fn()} />,
    );
    const struck = [...container.querySelectorAll(".line-through")].map((el) => el.textContent);
    expect(struck.join(" ")).toMatch(/500/);
    expect(struck.join(" ")).toMatch(/900/);
    const line = buildCartLine(sizedDiscounted, {
      variant: sizedDiscounted.variants[0],
      quantity: 2,
    });
    expect(line.unitPrice).toBe(400); // already discounted; not 320
    expect(cartDisplayTotal([line])).toBe(800);
  });

  it("item sheet shows struck base price when unsized; cart never double-discounts", () => {
    const { container } = render(
      <ItemSheet item={discounted} open onClose={vi.fn()} onAdd={vi.fn()} />,
    );
    expect(container.querySelector(".line-through")?.textContent).toMatch(/450/);
    expect(screen.getAllByText(/360/).length).toBeGreaterThan(0);
    const line = buildCartLine(discounted, {
      modifiers: [{ orderCode: "GARLIC", name: "Garlic", priceDelta: 50 }],
      quantity: 1,
    });
    // 360 discounted leg + 50 undiscounted extra = 410 = displayPrice.
    expect(line.unitPrice).toBe(360);
    expect(cartDisplayTotal([line])).toBe(410);
  });
});

describe("long description: card clamps, popup shows full, absent shows nothing", () => {
  const long = "word ".repeat(120).trim();
  it("ItemCard clamps to two lines; ItemSheet carries the full text", () => {
    const item: PublicMenuItem = { ...discounted, description: long, modifierGroups: [] };
    const card = render(<ItemCard item={item} onSelect={vi.fn()} onQuickAdd={vi.fn()} />);
    const clamped = card.container.querySelector(".line-clamp-2");
    expect(clamped?.textContent).toBe(long); // display clamp only, text intact
    card.unmount();
    const sheet = render(<ItemSheet item={item} open onClose={vi.fn()} onAdd={vi.fn()} />);
    const full = [...sheet.container.querySelectorAll("p")].find((el) => el.textContent === long);
    expect(full).toBeTruthy();
    expect(full?.className).not.toMatch(/line-clamp/);
  });

  it("no description = no empty description element on card or popup", () => {
    const item: PublicMenuItem = { ...discounted, description: null, modifierGroups: [] };
    const card = render(<ItemCard item={item} onSelect={vi.fn()} onQuickAdd={vi.fn()} />);
    expect(card.container.querySelector(".line-clamp-2")).toBeNull();
    card.unmount();
    const sheet = render(<ItemSheet item={item} open onClose={vi.fn()} onAdd={vi.fn()} />);
    expect(sheet.container.querySelector(".whitespace-pre-line")).toBeNull();
  });
});
