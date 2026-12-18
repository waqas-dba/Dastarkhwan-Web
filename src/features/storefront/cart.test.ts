import { describe, expect, it, beforeEach } from "vitest";
import {
  addLine,
  buildCartLine,
  cartCount,
  cartDisplayTotal,
  estimateTotals,
  lineDisplayPrice,
  lineUnitDisplayPrice,
  loadTableLines,
  pointInPolygon,
  saveTableLines,
  publicItemBaseLeg,
  publicItemDisplayPrice,
  removeLine,
  sanitizeCartLines,
  storedCartLines,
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

describe("mandatory extras composition (C-2, no double count)", () => {
  const mandatoryGroup = {
    name: "Sauce",
    isRequired: true,
    minSelections: 1,
    maxSelections: 1,
    modifiers: [
      { name: "Garlic", orderCode: "GARLIC", priceDelta: 50 },
      { name: "Cheese", orderCode: "CHEESE", priceDelta: 80 },
    ],
  };
  it("new contract: leg + cheapest required choice = displayPrice", () => {
    const unsized: PublicMenuItem = {
      name: "Burger", price: 450, displayPrice: 500, orderCode: "B1",
      variants: [], modifierGroups: [mandatoryGroup],
    };
    expect(publicItemBaseLeg(unsized)).toBe(450);
    expect(publicItemDisplayPrice(unsized)).toBe(500);
    const line = buildCartLine(unsized, {
      quantity: 1,
      modifiers: [{ orderCode: "GARLIC", name: "Garlic", priceDelta: 50 }],
    });
    expect(line.unitPrice).toBe(450);
    expect(lineDisplayPrice(line)).toBe(500);
  });
  it("old payload: price is the display price, leg is recovered", () => {
    const unsized: PublicMenuItem = {
      name: "Burger", price: 500, orderCode: "B1",
      variants: [], modifierGroups: [mandatoryGroup],
    };
    expect(publicItemBaseLeg(unsized)).toBe(450);
    expect(publicItemDisplayPrice(unsized)).toBe(500);
    const line = buildCartLine(unsized, {
      quantity: 2,
      modifiers: [{ orderCode: "GARLIC", name: "Garlic", priceDelta: 50 }],
    });
    expect(lineDisplayPrice(line)).toBe(1000);
  });
  it("variant-only: price leg null, display is the from-price", () => {
    const sized: PublicMenuItem = {
      name: "Pizza", price: null, displayPrice: 550, orderCode: "P1",
      variants: [{ name: "Small", price: 500, orderCode: "P1-S" }],
      modifierGroups: [mandatoryGroup],
    };
    expect(publicItemBaseLeg(sized)).toBeNull();
    expect(publicItemDisplayPrice(sized)).toBe(550);
    const line = buildCartLine(sized, {
      variant: sized.variants[0], quantity: 1,
      modifiers: [{ orderCode: "GARLIC", name: "Garlic", priceDelta: 50 }],
    });
    expect(lineDisplayPrice(line)).toBe(550);
  });
});

describe("estimateTotals (backend decimal parity)", () => {
  it("rounds tax/service half-up in paisa where float math was a paisa off", () => {
    // Rs 1.90 at 15% = 0.285 -> backend AwayFromZero 0.29; the old float
    // formula produced 0.28 and bounced expectedTotal as price_changed.
    expect(estimateTotals(1.9, 0, 15, 0)).toEqual({ tax: 0.29, serviceCharge: 0, total: 2.19 });
    expect(estimateTotals(5.75, 0, 18, 0).tax).toBe(1.04);
    expect(estimateTotals(8.2, 0, 12.5, 0).tax).toBe(1.03);
  });

  it("composes subtotal + untaxed delivery fee + tax + service on one base", () => {
    expect(estimateTotals(1000, 150, 5, 10)).toEqual({
      tax: 50,
      serviceCharge: 100,
      total: 1300,
    });
    expect(estimateTotals(333, 0, 5, 2.5)).toEqual({
      tax: 16.65,
      serviceCharge: 8.33,
      total: 357.98,
    });
  });
});

describe("pointInPolygon (B9 checkout validate-first)", () => {
  // E-05: the one wire shape is [lat, lng] pairs.
  const square: [number, number][] = [
    [33.7, 73.0],
    [33.7, 73.1],
    [33.8, 73.1],
    [33.8, 73.0],
  ];
  it("inside point is in, outside point is out", () => {
    expect(pointInPolygon(33.75, 73.05, square)).toBe(true);
    expect(pointInPolygon(33.9, 73.05, square)).toBe(false);
    expect(pointInPolygon(33.75, 72.9, square)).toBe(false);
  });
  it("missing or degenerate ring is never inside", () => {
    expect(pointInPolygon(33.75, 73.05, null)).toBe(false);
    expect(pointInPolygon(33.75, 73.05, square.slice(0, 2))).toBe(false);
  });
});

describe("table cart storage", () => {
  const line: CartLine = {
    key: "B1|||",
    orderCode: "B1",
    name: "Burger",
    unitPrice: 500,
    quantity: 2,
    modifiers: [],
  };
  beforeEach(() => sessionStorage.clear());

  it("round-trips lines for the same table token", () => {
    saveTableLines("tok-a", [line]);
    expect(loadTableLines("tok-a")).toEqual([line]);
  });

  it("never returns another table's lines", () => {
    saveTableLines("tok-a", [line]);
    expect(loadTableLines("tok-b")).toEqual([]);
  });

  it("an empty cart clears storage, and the token is not in any key name", () => {
    saveTableLines("tok-a", [line]);
    expect(Object.keys(sessionStorage).join(",")).not.toContain("tok-a");
    saveTableLines("tok-a", []);
    expect(sessionStorage.getItem("dk.tableCart")).toBeNull();
  });

  it("ignores damaged storage", () => {
    sessionStorage.setItem("dk.tableCart", "{nope");
    expect(loadTableLines("tok-a")).toEqual([]);
    sessionStorage.setItem("dk.tableCart", JSON.stringify({ token: "tok-a", lines: [{ x: 1 }, line] }));
    expect(loadTableLines("tok-a")).toEqual([line]);
  });
});

describe("display totals stay on whole paisa", () => {
  const cheap: CartLine = {
    key: "T|||",
    orderCode: "T",
    name: "Tea",
    unitPrice: 0.1,
    quantity: 3,
    modifiers: [{ orderCode: "M", name: "Sugar", priceDelta: 0.2 }],
  };
  it("no float noise in a line or the cart total", () => {
    expect(lineDisplayPrice(cheap)).toBe(0.9);
    expect(cartDisplayTotal([cheap, { ...cheap, key: "T2", quantity: 1 }])).toBe(1.2);
  });
});

describe("insideAnyDeliveryZone (checkout coverage)", () => {
  const zones = [
    {
      name: "City centre",
      shapeType: "polygon",
      polygon: [[31.5, 74.34], [31.5, 74.38], [31.54, 74.38], [31.54, 74.34]] as [number, number][],
      radiusKm: null,
    },
    { name: "Around shop", shapeType: "circle", polygon: null, radiusKm: 2 },
  ];
  it("serves inside the drawn area or the circle, refuses outside both", async () => {
    const { insideAnyDeliveryZone } = await import("./cart");
    expect(insideAnyDeliveryZone(31.52, 74.36, zones, 31.62, 74.46)).toBe(true);
    expect(insideAnyDeliveryZone(31.625, 74.46, zones, 31.62, 74.46)).toBe(true);
    expect(insideAnyDeliveryZone(31.7, 74.6, zones, 31.62, 74.46)).toBe(false);
    expect(insideAnyDeliveryZone(31.52, 74.36, [], 31.62, 74.46)).toBe(false);
    expect(insideAnyDeliveryZone(31.62, 74.46, zones, null, null)).toBe(false);
    // Edge/corner pin counts as inside, matching the server rule.
    expect(insideAnyDeliveryZone(31.5, 74.36, zones, 31.62, 74.46)).toBe(true);
    expect(insideAnyDeliveryZone(31.54, 74.38, zones, 31.62, 74.46)).toBe(true);
  });
});

describe("E-14 cart line edit + E-06 branch carts", () => {
  it("replaceCartLine: different configuration stays separate, identical merges", async () => {
    const { replaceCartLine } = await import("./cart");
    const half = buildCartLine(item, { variant: item.variants[0], quantity: 1 });
    const full = buildCartLine(item, { variant: item.variants[1], quantity: 1 });
    const edited = buildCartLine(item, {
      variant: item.variants[1],
      modifiers: [extraRaita],
      quantity: 2,
      notes: "less spicy",
    });
    const separate = replaceCartLine([half, full], half.key, edited);
    expect(separate).toHaveLength(2);
    expect(separate.find((l) => l.key === edited.key)?.quantity).toBe(2);
    expect(cartDisplayTotal(separate)).toBe(900 + (900 + 50) * 2);
    const merged = replaceCartLine(
      [half, full],
      half.key,
      buildCartLine(item, { variant: item.variants[1], quantity: 3 }),
    );
    expect(merged).toHaveLength(1);
    expect(merged[0]?.quantity).toBe(4);
  });

  it("menuItemForCartLine only returns an honestly editable item", async () => {
    const { menuItemForCartLine } = await import("./cart");
    const menu = { sections: [{ name: "Food", items: [item] }] };
    const line = buildCartLine(item, { variant: item.variants[0], quantity: 1 });
    expect(menuItemForCartLine(menu, line)?.orderCode).toBe("KARAHI");
    expect(menuItemForCartLine(menu, { ...line, variantOrderCode: "GONE" })).toBeNull();
    expect(
      menuItemForCartLine(menu, {
        ...line,
        modifiers: [{ orderCode: "GONE", name: "Gone", priceDelta: 1 }],
      }),
    ).toBeNull();
    expect(
      menuItemForCartLine(
        { sections: [{ name: "Food", items: [{ ...item, isAvailable: false }] }] },
        line,
      ),
    ).toBeNull();
    expect(menuItemForCartLine(null, line)).toBeNull();
  });

  it("CartProvider branch switch: each branch cart survives, never cross-written", async () => {
    const { CartProvider, useCart, storedCartLines } = await import("./cart");
    const { createElement } = await import("react");
    const { render, act } = await import("@testing-library/react");
    sessionStorage.clear();
    const mainLine = buildCartLine(item, { variant: item.variants[0], quantity: 2 });
    const otherLine = buildCartLine(item, { variant: item.variants[1], quantity: 1 });
    sessionStorage.setItem("dk.cart.shop.main", JSON.stringify([mainLine]));
    sessionStorage.setItem("dk.cart.shop.other", JSON.stringify([otherLine]));
    let seen: string[] = [];
    function Probe() {
      const cart = useCart();
      seen = cart.lines.map((l) => `${l.key}:${l.quantity}`);
      return null;
    }
    const view = render(
      createElement(CartProvider, { slug: "shop", branchCode: "main", children: createElement(Probe) }),
    );
    expect(seen).toEqual([`${mainLine.key}:2`]);
    act(() => {
      view.rerender(
        createElement(CartProvider, { slug: "shop", branchCode: "other", children: createElement(Probe) }),
      );
    });
    expect(seen).toEqual([`${otherLine.key}:1`]);
    // The write race: main's lines must not land under other's key.
    expect(storedCartLines("shop", "other").map((l) => l.key)).toEqual([otherLine.key]);
    expect(storedCartLines("shop", "main").map((l) => l.key)).toEqual([mainLine.key]);
    act(() => {
      view.rerender(
        createElement(CartProvider, { slug: "shop", branchCode: "main", children: createElement(Probe) }),
      );
    });
    expect(seen).toEqual([`${mainLine.key}:2`]);
  });
});

describe("stored cart validation (Q-13g L9-22)", () => {
  const good = {
    key: "B1|||", orderCode: "B1", name: "Burger",
    unitPrice: 500, quantity: 2, modifiers: [],
  };
  it("drops corrupt lines, repairs modifiers, never NaNs", () => {
    const { lines, dropped } = sanitizeCartLines([
      good,
      { ...good, key: "x", quantity: Number.NaN },
      { ...good, key: "y", quantity: -3 },
      { ...good, key: "z", unitPrice: "500" },
      { orderCode: "B2", quantity: 1 },
      null,
      { ...good, key: "m", modifiers: [{ orderCode: "M", name: "Cheese", priceDelta: 50 }, { bad: true }, "no"] },
      { ...good, key: "big", quantity: 99999 },
    ]);
    expect(dropped).toBe(5);
    expect(lines.map((l) => l.key)).toEqual(["B1|||", "m", "big"]);
    expect(lines[1]!.modifiers).toEqual([{ orderCode: "M", name: "Cheese", priceDelta: 50 }]);
    expect(lines[2]!.quantity).toBe(1000);
    expect(Number.isFinite(cartDisplayTotal(lines))).toBe(true);
  });
  it("expired envelope and garbage storage load as an empty cart", () => {
    sessionStorage.clear();
    sessionStorage.setItem("dk.cart.shop.main", JSON.stringify({
      v: 2, savedAt: Date.now() - 25 * 60 * 60 * 1000, lines: [good],
    }));
    expect(storedCartLines("shop", "main")).toEqual([]);
    sessionStorage.setItem("dk.cart.shop.main", "{broken");
    expect(storedCartLines("shop", "main")).toEqual([]);
    sessionStorage.setItem("dk.cart.shop.main", JSON.stringify([good, { x: 1 }]));
    expect(storedCartLines("shop", "main")).toEqual([good]);
  });
});
