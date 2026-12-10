import { describe, expect, it } from "vitest";
import {
  choiceStillValid,
  orderOptions,
  unavailableLines,
} from "./orderType";
import type { CartLine } from "./cart";
import type { PublicBranch, PublicMenu, PublicMenuItem } from "./types";

function branch(partial: Partial<PublicBranch>): PublicBranch {
  return { name: "Main", code: "main", ...partial };
}

const open = { isOpen: true, todayIntervals: [], nextOpeningUtc: null, nextClosingUtc: null };

describe("orderOptions — channels{} is the authority", () => {
  it("offers only the types the backend offers when open", () => {
    const b = branch({
      availability: open,
      channels: { dineIn: true, takeaway: false, whatsAppOrdering: true, delivery: true },
    });
    expect(orderOptions(b)).toEqual([{ choice: "delivery", available: true }]);
  });

  it("never offers dine-in as a storefront choice", () => {
    const b = branch({
      availability: open,
      channels: { dineIn: true, takeaway: true, whatsAppOrdering: false, delivery: true },
    });
    expect(orderOptions(b).map((o) => o.choice)).toEqual(["delivery", "pickup"]);
  });

  it("closed shop: both types greyed with the opening time, not 'not offered'", () => {
    const b = branch({
      availability: {
        isOpen: false,
        todayIntervals: [],
        nextOpeningUtc: new Date().toISOString(),
        nextClosingUtc: null,
      },
      channels: { dineIn: false, takeaway: false, whatsAppOrdering: false, delivery: false },
    });
    const options = orderOptions(b);
    expect(options).toHaveLength(2);
    expect(options.every((o) => !o.available)).toBe(true);
    expect(options[0]?.reason).toMatch(/^Closed now · Opens /);
  });

  it("open shop offering neither type yields no options", () => {
    const b = branch({
      availability: open,
      channels: { dineIn: false, takeaway: false, whatsAppOrdering: false, delivery: false },
    });
    expect(orderOptions(b)).toEqual([]);
  });

  it("remembered choice is invalid only when open and no longer offered", () => {
    const pickupOnly = branch({
      availability: open,
      channels: { dineIn: false, takeaway: true, whatsAppOrdering: false, delivery: false },
    });
    expect(choiceStillValid("delivery", pickupOnly)).toBe(false);
    expect(choiceStillValid("pickup", pickupOnly)).toBe(true);
    const closed = branch({
      availability: { ...open, isOpen: false },
      channels: { dineIn: false, takeaway: false, whatsAppOrdering: false, delivery: false },
    });
    expect(choiceStillValid("delivery", closed)).toBe(true);
  });
});

function item(name: string, orderCode: string, extra?: Partial<PublicMenuItem>): PublicMenuItem {
  return {
    name,
    price: 100,
    orderCode,
    variants: [],
    modifierGroups: [],
    ...extra,
  };
}

describe("unavailableLines — cart revalidation on type switch", () => {
  // Delivery projection drops the dine-in-only steak. Order codes are
  // channel-agnostic (backend D-143), so Pizza keeps its full-menu code
  // 1-0.2 in the delivery menu and cart lines compare directly.
  const delivery: PublicMenu = {
    sections: [
      {
        name: "Food",
        items: [item("Burger", "1-0.0"), item("Pizza", "1-0.2")],
      },
    ],
  };

  it("flags lines the channel menu cannot sell, keeps the rest", () => {
    const lines: CartLine[] = [
      { key: "a", orderCode: "1-0.0", name: "Burger", unitPrice: 100, quantity: 1, modifiers: [] },
      { key: "b", orderCode: "1-0.1", name: "Steak", unitPrice: 100, quantity: 1, modifiers: [] },
      { key: "c", orderCode: "1-0.2", name: "Pizza", unitPrice: 100, quantity: 1, modifiers: [] },
    ];
    expect(unavailableLines(lines, delivery).map((l) => l.name)).toEqual(["Steak"]);
  });
});
