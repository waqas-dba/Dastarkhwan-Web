import { describe, expect, it } from "vitest";
import {
  addLine,
  buildCartLine,
  cartCount,
  cartDisplayTotal,
  lineDisplayPrice,
  lineUnitDisplayPrice,
  removeLine,
  setQty,
  type CartLine,
} from "./cart";
import type { PublicMenuItem } from "./types";

const item: PublicMenuItem = {
  name: "Chicken Karahi",
  price: 800,
  currency: "PKR",
  orderCode: "KARAHI",
  variants: [
    { name: "Half", price: 500, orderCode: "KARAHI-H" },
    { name: "Full", price: 900, orderCode: "KARAHI-F" },
  ],
  modifierGroups: [],
};

const extraRaita = { orderCode: "RAITA", name: "Extra Raita", priceDelta: 50 };
const extraNaan = { orderCode: "NAAN", name: "Extra Naan", priceDelta: 80 };

describe("cart display math (server recalculates — these are display only)", () => {
  it("uses the base price when no variant is chosen", () => {
    const line = buildCartLine(item, { quantity: 1 });
    expect(line.unitPrice).toBe(800);
    expect(lineDisplayPrice(line)).toBe(800);
  });

  it("variant price REPLACES the base price, never adds to it", () => {
    const line = buildCartLine(item, { variant: item.variants[0], quantity: 1 });
    expect(line.unitPrice).toBe(500);
    expect(lineDisplayPrice(line)).toBe(500);
  });

  it("modifier price deltas add on top of the unit price", () => {
    const line = buildCartLine(item, {
      variant: item.variants[1],
      modifiers: [extraRaita, extraNaan],
      quantity: 1,
    });
    expect(lineUnitDisplayPrice(line)).toBe(900 + 50 + 80);
    expect(lineDisplayPrice(line)).toBe(1030);
  });

  it("quantity multiplies the full line price", () => {
    const line = buildCartLine(item, {
      modifiers: [extraRaita],
      quantity: 3,
    });
    expect(lineDisplayPrice(line)).toBe((800 + 50) * 3);
  });

  it("cart total sums every line and count sums quantities", () => {
    const a = buildCartLine(item, { quantity: 2 });
    const b = buildCartLine(item, { variant: item.variants[0], quantity: 1 });
    const lines = addLine(addLine([], a), b);
    expect(cartCount(lines)).toBe(3);
    expect(cartDisplayTotal(lines)).toBe(800 * 2 + 500);
  });

  it("adding the same item + choices again merges into one line", () => {
    const a = buildCartLine(item, { modifiers: [extraRaita], quantity: 1 });
    const b = buildCartLine(item, { modifiers: [extraRaita], quantity: 2 });
    const lines = addLine(addLine([], a), b);
    expect(lines).toHaveLength(1);
    expect(lines[0]?.quantity).toBe(3);
  });

  it("different variants or modifiers are separate lines", () => {
    const a = buildCartLine(item, { variant: item.variants[0], quantity: 1 });
    const b = buildCartLine(item, { variant: item.variants[1], quantity: 1 });
    const c = buildCartLine(item, { modifiers: [extraNaan], quantity: 1 });
    const lines = addLine(addLine(addLine([], a), b), c);
    expect(lines).toHaveLength(3);
  });

  it("setQty updates quantity and removes the line at zero", () => {
    const a = buildCartLine(item, { quantity: 2 });
    let lines: CartLine[] = [a];
    lines = setQty(lines, a.key, 5);
    expect(lines[0]?.quantity).toBe(5);
    lines = setQty(lines, a.key, 0);
    expect(lines).toHaveLength(0);
  });

  it("removeLine drops only the matching line", () => {
    const a = buildCartLine(item, { quantity: 1 });
    const b = buildCartLine(item, { variant: item.variants[0], quantity: 1 });
    const lines = removeLine([a, b], a.key);
    expect(lines).toHaveLength(1);
    expect(lines[0]?.key).toBe(b.key);
  });
});
