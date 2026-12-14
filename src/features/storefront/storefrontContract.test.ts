import { describe, expect, it } from "vitest";
import { EMPTY_GUID, buildCartLine, repriceLines, shopStorageKey, toPublicOrderLines } from "./cart";
import { isValidPkMobile, resolveBranch, unavailableLines } from "./orderType";
import type { PublicBranch, PublicMenu, PublicMenuItem } from "./types";

const item = (price: number): PublicMenuItem => ({
  name: "Karahi", price, orderCode: "K1",
  variants: [{ name: "Half", price: price / 2, orderCode: "K1-H" }],
  modifierGroups: [{ name: "Extras", isRequired: false, minSelections: 0, maxSelections: 2,
    modifiers: [{ name: "Raita", priceDelta: 50, orderCode: "M1" }] }],
});
const menu = (items: PublicMenuItem[]): PublicMenu => ({
  sections: [{ name: "Food", items }],
});

describe("storefront contract (audit 06)", () => {
  it("reprice rebuilds stale cart lines from the fresh menu (S-3)", () => {
    const stale = buildCartLine(item(800), {
      variant: item(800).variants[0],
      modifiers: [{ orderCode: "M1", name: "Raita", priceDelta: 50 }],
      quantity: 2,
    });
    const result = repriceLines([stale], menu([item(1000)]));
    expect(result.changed).toBe(true);
    expect(result.oldTotal).toBe((400 + 50) * 2);
    expect(result.newTotal).toBe((500 + 50) * 2);
    expect(result.missing).toHaveLength(0);
    expect(result.lines[0]?.quantity).toBe(2);
  });

  it("republish rematches by unique names and reprices, never guesses", () => {
    const stale = buildCartLine(item(800), {
      variant: item(800).variants[0],
      modifiers: [{ orderCode: "M1", name: "Raita", priceDelta: 50 }],
      quantity: 1,
    });
    // New published version: every code changed, prices moved.
    const fresh: PublicMenuItem = {
      name: "Karahi", price: 1000, orderCode: "9-0.0",
      variants: [{ name: "Half", price: 500, orderCode: "9-0.0/v1" }],
      modifierGroups: [{ name: "Extras", isRequired: false, minSelections: 0, maxSelections: 2,
        modifiers: [{ name: "Raita", priceDelta: 60, orderCode: "9-0.0/m1.1" }] }],
    };
    const result = repriceLines([stale], menu([fresh]));
    expect(result.missing).toHaveLength(0);
    expect(result.changed).toBe(true);
    expect(result.lines[0]?.orderCode).toBe("9-0.0");
    expect(result.newTotal).toBe(560);
    // Two foods with the same name: ambiguous, stays missing.
    const ambiguous = repriceLines([stale], menu([fresh, { ...fresh, orderCode: "9-0.1" }]));
    expect(ambiguous.missing).toHaveLength(1);
  });

  it("reprice reports lines that no longer exist instead of dropping them (S-3)", () => {
    const line = buildCartLine(item(800), { quantity: 1 });
    const result = repriceLines([line], menu([]));
    expect(result.missing).toHaveLength(1);
    expect(result.lines).toHaveLength(1);
  });

  it("unavailable checks variant and modifier combination (S-8)", () => {
    const line = buildCartLine(item(800), {
      modifiers: [{ orderCode: "M-GONE", name: "Gone", priceDelta: 10 }],
      quantity: 1,
    });
    expect(unavailableLines([line], menu([item(800)]))).toHaveLength(1);
    const ok = buildCartLine(item(800), {
      variant: item(800).variants[0],
      modifiers: [{ orderCode: "M1", name: "Raita", priceDelta: 50 }],
      quantity: 1,
    });
    expect(unavailableLines([ok], menu([item(800)]))).toHaveLength(0);
  });

  it("PK mobile mirrors backend normalisation (S-7)", () => {
    expect(isValidPkMobile("0300 1234567")).toBe(true);
    expect(isValidPkMobile("+92 300 1234567")).toBe(true);
    expect(isValidPkMobile("923001234567")).toBe(true);
    expect(isValidPkMobile("04235781234")).toBe(false); // landline
    expect(isValidPkMobile("0300123456")).toBe(false); // short
    expect(isValidPkMobile("12345")).toBe(false);
    expect(isValidPkMobile("+1 555 123 4567")).toBe(false);
  });

  it("checkout and table send one shared order-line shape (empty Guid, orderCodes)", () => {
    const line = buildCartLine(item(800), {
      variant: item(800).variants[0],
      modifiers: [{ orderCode: "M1", name: "Raita", priceDelta: 50 }],
      quantity: 2,
      notes: "less spicy",
    });
    expect(toPublicOrderLines([line])).toEqual([
      {
        menuItemId: EMPTY_GUID,
        variantId: null,
        modifierIds: [],
        quantity: 2,
        notes: "less spicy",
        orderCode: "K1",
        variantOrderCode: "K1-H",
        modifierOrderCodes: ["M1"],
      },
    ]);
  });

  it("cart and order-type storage keys share one scheme", () => {
    expect(shopStorageKey("cart", "shop", "main")).toBe("dk.cart.shop.main");
    expect(shopStorageKey("orderType", "shop", "main")).toBe("dk.orderType.shop.main");
    expect(shopStorageKey("cart", "shop", null)).toBe("dk.cart.shop.default");
  });

  it("unknown branch code never falls back to main (S-4)", () => {
    const branches = [
      { name: "Main", code: "main", isMain: true },
      { name: "West", code: "west" },
    ] as PublicBranch[];
    expect(resolveBranch(branches, "west").branch?.code).toBe("west");
    expect(resolveBranch(branches, "nope")).toEqual({ branch: undefined, unknownBranch: true });
    expect(resolveBranch(branches, null).branch?.code).toBe("main");
    expect(resolveBranch(branches, undefined).unknownBranch).toBe(false);
  });
});
