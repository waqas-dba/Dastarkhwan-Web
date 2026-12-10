import { describe, expect, it } from "vitest";
import {
  choiceStillValid,
  orderOptions,
  reconcileMenuCodes,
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

describe("reconcileMenuCodes — channel codes rewritten to placement codes", () => {
  // Base (agnostic) projection: Burger, DineInOnly Steak, Pizza.
  // Delivery projection drops the steak, so Pizza's channel code (1-0.1)
  // points at the steak in the base projection placement resolves against.
  const base: PublicMenu = {
    sections: [
      {
        name: "Food",
        items: [
          item("Burger", "1-0.0"),
          item("Steak", "1-0.1"),
          item("Pizza", "1-0.2", {
            variants: [{ name: "Large", price: 900, orderCode: "1-0.2/v0" }],
            modifierGroups: [
              {
                name: "Extras",
                isRequired: false,
                minSelections: 0,
                maxSelections: 2,
                modifiers: [{ name: "Cheese", priceDelta: 50, orderCode: "1-0.2/m0.0" }],
              },
            ],
          }),
        ],
      },
    ],
  };
  const delivery: PublicMenu = {
    sections: [
      {
        name: "Food",
        items: [
          item("Burger", "1-0.0"),
          item("Pizza", "1-0.1", {
            variants: [{ name: "Large", price: 900, orderCode: "1-0.1/v0" }],
            modifierGroups: [
              {
                name: "Extras",
                isRequired: false,
                minSelections: 0,
                maxSelections: 2,
                modifiers: [{ name: "Cheese", priceDelta: 50, orderCode: "1-0.1/m0.0" }],
              },
            ],
          }),
        ],
      },
    ],
  };

  it("rewrites item, variant and modifier codes to the agnostic projection", () => {
    const menu = reconcileMenuCodes(delivery, base);
    const pizza = menu.sections[0]?.items[1];
    expect(pizza?.orderCode).toBe("1-0.2");
    expect(pizza?.variants[0]?.orderCode).toBe("1-0.2/v0");
    expect(pizza?.modifierGroups[0]?.modifiers[0]?.orderCode).toBe("1-0.2/m0.0");
  });

  it("cart revalidation flags lines the channel menu cannot sell", () => {
    const menu = reconcileMenuCodes(delivery, base);
    const lines: CartLine[] = [
      { key: "a", orderCode: "1-0.0", name: "Burger", unitPrice: 100, quantity: 1, modifiers: [] },
      { key: "b", orderCode: "1-0.1", name: "Steak", unitPrice: 100, quantity: 1, modifiers: [] },
    ];
    expect(unavailableLines(lines, menu).map((l) => l.name)).toEqual(["Steak"]);
  });
});
