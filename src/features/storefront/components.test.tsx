import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { CartBar, CartDrawer, CartRail, ItemCard, ItemSheet, OrderTypeSegmented, OrderTypeSheet, itemNeedsChoices, itemSoldOut } from "./components";
import { estimateTotals, type CartLine } from "./cart";
import type { PublicMenuItem } from "./types";
import { Switch } from "@/components/ui/misc";

const sized: PublicMenuItem = {
  name: "Burger",
  // Base price below every size: backend requires a size, so the payable
  // "from" price is the cheapest size, never this base price.
  price: 300,
  currency: "PKR",
  orderCode: "BURGER",
  variants: [
    { name: "Regular", price: 500, orderCode: "BURGER-R" },
    { name: "Large", price: 700, orderCode: "BURGER-L" },
  ],
  modifierGroups: [
    {
      name: "Drink",
      isRequired: false,
      minSelections: 0,
      maxSelections: 1,
      modifiers: [{ name: "Cola", priceDelta: 100, orderCode: "COLA" }],
    },
    {
      name: "Sauce",
      isRequired: true,
      minSelections: 1,
      maxSelections: 1,
      modifiers: [
        { name: "Garlic", priceDelta: 50, orderCode: "GARLIC" },
        { name: "Plain", priceDelta: 0, orderCode: "PLAIN" },
      ],
    },
  ],
};

describe("variant/add-on storefront truth", () => {
  it("from-price is the cheapest size, not the unpayable base price", () => {
    render(<ItemCard item={sized} onSelect={vi.fn()} onQuickAdd={vi.fn()} />);
    expect(screen.getByText("From")).toBeTruthy();
    expect(screen.getByText(/500/)).toBeTruthy();
    expect(screen.queryByText(/300/)).toBeNull();
  });

  it("items needing choices say Choose with size/extras hints, not Add", () => {
    render(<ItemCard item={sized} onSelect={vi.fn()} onQuickAdd={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Choose options for Burger" })).toHaveTextContent(
      "Choose",
    );
    expect(screen.getByText("2 sizes")).toBeTruthy();
    expect(screen.getByText("Extras you can add")).toBeTruthy();
  });

  it("optional extras still open the sheet (reachable add-ons)", () => {
    const optionalOnly: PublicMenuItem = {
      ...sized,
      variants: [],
      modifierGroups: sized.modifierGroups.slice(0, 1),
    };
    expect(itemNeedsChoices(optionalOnly)).toBe(true);
    expect(itemNeedsChoices({ ...sized, variants: [], modifierGroups: [] })).toBe(false);
  });

  it("required paid extras are not preselected; optional single pick can clear", () => {
    const onAdd = vi.fn();
    render(<ItemSheet item={sized} open onClose={vi.fn()} onAdd={onAdd} />);
    // Nothing preselected in Sauce: adding asks instead of charging.
    fireEvent.click(screen.getByRole("button", { name: /Add ·/ }));
    expect(onAdd).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent("Sauce");
    // Pick Plain (free), then Cola, then clear Cola by tapping it again.
    fireEvent.click(screen.getByLabelText(/Plain/));
    const cola = screen.getByLabelText(/Cola/);
    fireEvent.click(cola);
    expect(cola).toBeChecked();
    fireEvent.click(cola);
    expect(cola).not.toBeChecked();
    fireEvent.click(screen.getByRole("button", { name: /Add ·/ }));
    expect(onAdd).toHaveBeenCalledTimes(1);
    const line = onAdd.mock.calls[0]?.[0];
    expect(line.variantOrderCode).toBe("BURGER-R");
    expect(line.modifiers.map((m: { orderCode: string }) => m.orderCode)).toEqual(["PLAIN"]);
    expect(line.unitPrice).toBe(500);
  });
});

describe("order-type sheet", () => {
  it("never offers a WhatsApp ordering bypass", () => {
    render(
      <OrderTypeSheet
        open
        shopName="Shop"
        options={[
          { choice: "delivery", available: true },
          { choice: "pickup", available: true },
        ]}
        current={null}
        dineInHint
        onChoose={vi.fn()}
        onJustBrowse={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    expect(screen.queryByText(/WhatsApp/i)).toBeNull();
  });
});

describe("food card layout (screenshot 08 regression)", () => {
  const plain: PublicMenuItem = {
    name: "Zinger Burger",
    description: "Crispy chicken, house sauce",
    imageUrl: null,
    price: 450,
    currency: "PKR",
    orderCode: "ZINGER",
    variants: [],
    modifierGroups: [],
  };

  it("no-photo card: copy first, price visible, Add is a full 48px target inside the card", () => {
    const { container } = render(<ItemCard item={plain} onSelect={vi.fn()} onQuickAdd={vi.fn()} />);
    const card = container.querySelector("article");
    expect(card).toBeTruthy();
    // The .sf-food-card grid squeezed copy into a 112px column; the card
    // must own its layout and not carry those classes.
    expect(card?.className).not.toContain("sf-food-card");
    expect(card?.className).toContain("flex");
    // GloriaFood row: copy is the only child when there is no photo —
    // a text-only row, no placeholder tile pretending to be a photo.
    const [copy, tile] = Array.from(card?.children ?? []);
    expect(copy?.className).toContain("flex-1");
    expect(copy?.className).toContain("min-w-0");
    expect(tile).toBeUndefined();
    expect(container.querySelector("img")).toBeNull();
    expect(screen.getByText("Zinger Burger")).toBeTruthy();
    // PS-11: the item-name button is a full 48px target too.
    expect(copy?.querySelector("button")?.className).toContain("min-h-touchlg");
    expect(screen.getByText(/450/)).toBeTruthy();
    const add = screen.getByRole("button", { name: "Add Zinger Burger" });
    expect(add.className).toContain("min-h-touchlg"); // 48px
    expect(add.className).toContain("shrink-0");
    // Price + action footer wraps instead of clipping at 360px.
    expect(add.parentElement?.className).toContain("flex-wrap");
  });

  it("photo card: image fills the 104px tile, Choose stays 48px", () => {
    const withPhoto: PublicMenuItem = { ...sized, imageUrl: "https://example.test/burger.jpg" };
    const { container } = render(<ItemCard item={withPhoto} onSelect={vi.fn()} onQuickAdd={vi.fn()} />);
    const img = container.querySelector("img");
    expect(img?.className).toContain("object-cover");
    expect(img?.parentElement?.className).toContain("w-[104px]");
    expect(screen.getByText(/500/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Choose options for Burger" }).className).toContain(
      "min-h-touchlg",
    );
  });
});

describe("sold-out honesty", () => {
  const plain: PublicMenuItem = {
    name: "Karahi", description: "Wok-tossed", imageUrl: null, price: 1200,
    currency: "PKR", orderCode: "KARAHI", variants: [], modifierGroups: [],
  };
  it("contract items (no availability field) are orderable", () => {
    expect(itemSoldOut(plain)).toBe(false);
    render(<ItemCard item={plain} onSelect={vi.fn()} onQuickAdd={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Add Karahi" })).toBeTruthy();
    expect(screen.queryByText(/Finished/)).toBeNull();
  });
  it("if the backend projects isAvailable=false, card and sheet refuse plainly", () => {
    const soldOut = { ...plain, isAvailable: false } as PublicMenuItem;
    expect(itemSoldOut(soldOut)).toBe(true);
    const { unmount } = render(<ItemCard item={soldOut} onSelect={vi.fn()} onQuickAdd={vi.fn()} />);
    expect(screen.queryByRole("button", { name: "Add Karahi" })).toBeNull();
    const soldOutBtn = screen.getByRole("button", { name: "Karahi is finished" }) as HTMLButtonElement;
    expect(soldOutBtn.disabled).toBe(true);
    expect(screen.getAllByText("Finished")).toHaveLength(1); // said once, at the action point
    expect(screen.getByText(/1,?200/)).toBeTruthy(); // price still shown
    unmount();
    const onAdd = vi.fn();
    render(<ItemSheet item={soldOut} open onClose={vi.fn()} onAdd={onAdd} />);
    const add = screen.getByRole("button", { name: /Add ·/ }) as HTMLButtonElement;
    expect(add.disabled).toBe(true);
    fireEvent.click(add);
    expect(onAdd).not.toHaveBeenCalled();
  });
  it("no-photo card is text-only: no placeholder tile, no giant initial", () => {
    const { container } = render(<ItemCard item={plain} onSelect={vi.fn()} onQuickAdd={vi.fn()} />);
    expect(container.querySelector(".sf-food-fallback")).toBeNull();
    expect(container.querySelector("img")).toBeNull();
    expect(screen.queryByText("K")).toBeNull();
    expect(screen.getByText("Karahi")).toBeTruthy();
  });
});

describe("item sheet selection rules", () => {
  const platter: PublicMenuItem = {
    name: "Platter", price: 1000, displayPrice: 1110, currency: "PKR", orderCode: "PLATTER", variants: [],
    modifierGroups: [{
      name: "Sides", isRequired: true, minSelections: 2, maxSelections: 2,
      modifiers: [
        { name: "Naan", priceDelta: 80, orderCode: "NAAN" },
        { name: "Raita", priceDelta: 50, orderCode: "RAITA" },
        { name: "Salad", priceDelta: 60, orderCode: "SALAD" },
      ],
    }],
  };
  it("min 2 / max 2 enforced in plain words; live total follows picks, qty and notes", () => {
    const onAdd = vi.fn();
    render(<ItemSheet item={platter} open onClose={vi.fn()} onAdd={onAdd} />);
    expect(screen.getByText(/Choose at least 2/)).toBeTruthy();
    expect(screen.getByText("Must pick")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Add ·/ }));
    expect(onAdd).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent("Sides");
    fireEvent.click(screen.getByLabelText(/Naan/));
    fireEvent.click(screen.getByLabelText(/Raita/));
    expect(screen.getByText(/2 picked/)).toBeTruthy();
    // At max: the third side is disabled, not silently swapped.
    expect((screen.getByLabelText(/Salad/) as HTMLInputElement).disabled).toBe(true);
    // Live total: 1000 + 80 + 50 = 1130, then qty 2 = 2260.
    expect(screen.getByRole("button", { name: /Add ·/ })).toHaveTextContent(/1,?130/);
    fireEvent.click(screen.getByRole("button", { name: "More Platter" }));
    expect(screen.getByRole("button", { name: /Add ·/ })).toHaveTextContent(/2,?260/);
    fireEvent.change(screen.getByLabelText(/Anything we should know/), { target: { value: "less spicy" } });
    fireEvent.click(screen.getByRole("button", { name: /Add ·/ }));
    const line = onAdd.mock.calls[0]?.[0];
    expect(line.quantity).toBe(2);
    expect(line.notes).toBe("less spicy");
    expect(line.modifiers.map((m: { orderCode: string }) => m.orderCode)).toEqual(["NAAN", "RAITA"]);
  });
});

describe("floating cart pill", () => {
  it("hidden when empty; shows count and total and opens the drawer", () => {
    const onView = vi.fn();
    const { rerender } = render(<CartBar count={0} total={0} currency="PKR" onView={onView} />);
    expect(screen.queryByRole("button", { name: /View order/ })).toBeNull();
    rerender(<CartBar count={3} total={1450} currency="PKR" onView={onView} />);
    const pill = screen.getByRole("button", { name: /View order, 3 items/ });
    expect(pill).toHaveTextContent(/View order/);
    expect(pill).toHaveTextContent(/1,?450/);
    fireEvent.click(pill);
    expect(onView).toHaveBeenCalledTimes(1);
  });
});

describe("dialog initial focus (PS-08) + close target (PS-11)", () => {
  it("item sheet lands on Add, never the notes textarea or a radio", () => {
    render(<ItemSheet item={sized} open onClose={vi.fn()} onAdd={vi.fn()} />);
    expect(document.activeElement).toBe(screen.getByRole("button", { name: /Add ·/ }));
    const close = screen.getAllByRole("button", { name: "Close" })
      .find((b) => b.hasAttribute("data-dialog-close")) as HTMLElement;
    expect(close.className).toContain("min-h-touchlg"); // 48px
    expect(close.className).toContain("min-w-touchlg");
  });

  it("cart drawer lands on its primary checkout action", () => {
    render(
      <CartDrawer
        open
        onClose={vi.fn()}
        lines={[{
          key: "k1", orderCode: "ZINGER", name: "Zinger Burger", imageUrl: null,
          unitPrice: 450, quantity: 1, variantOrderCode: null, variantName: null,
          modifiers: [], currency: "PKR",
        }]}
        onSetQty={vi.fn()}
        onRemove={vi.fn()}
        onCheckout={vi.fn()}
        checkoutLabel="Continue to checkout"
      />,
    );
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: /Continue to checkout/ }),
    );
  });

  it("order-type sheet lands on Close, not a choice (checkout-prompt safety)", () => {
    render(
      <OrderTypeSheet
        open
        shopName="Shop"
        options={[
          { choice: "delivery", available: true },
          { choice: "pickup", available: true },
        ]}
        current={null}
        dineInHint={false}
        onChoose={vi.fn()}
        onJustBrowse={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    const active = document.activeElement as HTMLElement;
    expect(active.getAttribute("aria-label")).toBe("Close");
    expect(active.hasAttribute("data-dialog-close")).toBe(true);
  });
});

describe("item sheet price truth (PS-10)", () => {
  it("preselects the cheapest size even when listed last; no stale top price", () => {
    const reversed: PublicMenuItem = {
      ...sized,
      variants: [
        { name: "Large", price: 700, orderCode: "BURGER-L" },
        { name: "Regular", price: 500, orderCode: "BURGER-R" },
      ],
    };
    const onAdd = vi.fn();
    render(<ItemSheet item={reversed} open onClose={vi.fn()} onAdd={onAdd} />);
    expect(screen.getByLabelText(/Regular/)).toBeChecked();
    expect(screen.getByLabelText(/Large/)).not.toBeChecked();
    // Live total only in the footer/Add: 500 before extras, and the
    // old top price (which double-counted required extras) is gone.
    expect(screen.queryByText(/incl. required choices/)).toBeNull();
    fireEvent.click(screen.getByLabelText(/Garlic/)); // +50 required
    fireEvent.click(screen.getByLabelText(/Cola/)); // +100 optional
    expect(screen.getByRole("button", { name: /Add ·/ })).toHaveTextContent(/650/);
    fireEvent.click(screen.getByRole("button", { name: /Add ·/ }));
    const line = onAdd.mock.calls[0]?.[0];
    expect(line.variantOrderCode).toBe("BURGER-R");
    expect(line.unitPrice).toBe(500);
  });
});

describe("touch targets (PS-11)", () => {
  it("editor Switch row is a full 48px target", () => {
    render(<Switch checked={false} onChange={vi.fn()} label="Show opening hours" />);
    const row = screen.getByRole("switch", { name: "Show opening hours" });
    expect(row.className).toContain("min-h-touchlg");
    expect(row.className).toContain("w-full");
  });
});

describe("GloriaFood browse-first + desktop rail", () => {
  const line: CartLine = {
    key: "k1", orderCode: "ZINGER", name: "Zinger Burger", imageUrl: null,
    unitPrice: 450, quantity: 2, variantOrderCode: null, variantName: null,
    modifiers: [], currency: "PKR",
  };

  it("segmented control offers only eligible channels, plain captions, no dine-in", () => {
    const onChoose = vi.fn();
    render(
      <OrderTypeSegmented
        options={[{ choice: "delivery", available: true }]}
        current={null}
        onChoose={onChoose}
      />,
    );
    expect(screen.getByRole("button", { name: "Delivery — We bring it to your home" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Pickup|Dine-in|Eat here/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Delivery/ }));
    expect(onChoose).toHaveBeenCalledWith("delivery");
  });

  it("segmented control greys both types with the closed reason", () => {
    render(
      <OrderTypeSegmented
        options={[
          { choice: "delivery", available: false, reason: "Closed now · Opens 5:00 pm" },
          { choice: "pickup", available: false, reason: "Closed now · Opens 5:00 pm" },
        ]}
        current={null}
        onChoose={vi.fn()}
      />,
    );
    const buttons = screen.getAllByRole("button") as HTMLButtonElement[];
    expect(buttons).toHaveLength(2);
    expect(buttons.every((b) => b.disabled)).toBe(true);
    expect(screen.getAllByText(/Closed now · Opens/).length).toBeGreaterThan(0);
  });

  it("cart rail totals reuse the checkout estimate (subtotal/fee/tax/service)", () => {
    render(
      <CartRail
        lines={[line]}
        choice="delivery"
        deliveryFee={150}
        taxRatePercent={10}
        serviceChargeRatePercent={5}
        currency="PKR"
        onSetQty={vi.fn()}
        onRemove={vi.fn()}
        onCheckout={vi.fn()}
      />,
    );
    const estimate = estimateTotals(900, 150, 10, 5);
    expect(screen.getByText("Food total")).toBeTruthy();
    expect(screen.getByText("Delivery fee")).toBeTruthy();
    expect(screen.getByText(/Tax \(10%\)/)).toBeTruthy();
    expect(screen.getByText(/Service charge \(5%\)/)).toBeTruthy();
    expect(screen.getByText("Total (estimate)")).toBeTruthy();
    expect(screen.getByText(new RegExp(estimate.total.toLocaleString("en-PK")))).toBeTruthy();
    expect(screen.getByText(/Cash on delivery/)).toBeTruthy();
    expect(screen.getByRole("button", { name: /Continue to checkout/ })).toBeTruthy();
  });

  it("cart rail empty state + sold-out line flagged, never silently removed", () => {
    const { unmount } = render(
      <CartRail lines={[]} choice={null} deliveryFee={150} taxRatePercent={0} serviceChargeRatePercent={0} onSetQty={vi.fn()} onRemove={vi.fn()} onCheckout={vi.fn()} />,
    );
    expect(screen.getByText("Your order is empty.")).toBeTruthy();
    unmount();
    render(
      <CartRail
        lines={[line]}
        choice="pickup"
        deliveryFee={150}
        taxRatePercent={0}
        serviceChargeRatePercent={0}
        unavailableKeys={new Set(["k1"])}
        unavailableReasons={new Map([["k1", "Sold out — please remove this item"]])}
        checkoutBlockedReason="Remove the sold-out item from your order to continue."
        onSetQty={vi.fn()}
        onRemove={vi.fn()}
        onCheckout={vi.fn()}
      />,
    );
    expect(screen.getByText("Zinger Burger")).toBeTruthy(); // still there
    expect(screen.getByText(/Sold out — please remove/)).toBeTruthy();
    expect((screen.getByRole("button", { name: /Continue to checkout/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("item sheet edit mode prefills the line and says Update order", () => {
    const item: PublicMenuItem = {
      name: "Burger", price: 300, currency: "PKR", orderCode: "BURGER",
      variants: [
        { name: "Regular", price: 500, orderCode: "BURGER-R" },
        { name: "Large", price: 700, orderCode: "BURGER-L" },
      ],
      modifierGroups: [{
        name: "Sauce", isRequired: true, minSelections: 1, maxSelections: 1,
        modifiers: [
          { name: "Garlic", priceDelta: 50, orderCode: "GARLIC" },
          { name: "Plain", priceDelta: 0, orderCode: "PLAIN" },
        ],
      }],
    };
    const existing: CartLine = {
      key: "BURGER|BURGER-L|GARLIC|", orderCode: "BURGER", name: "Burger",
      unitPrice: 700, quantity: 2, variantOrderCode: "BURGER-L", variantName: "Large",
      modifiers: [{ orderCode: "GARLIC", name: "Garlic", priceDelta: 50 }],
      currency: "PKR",
    };
    const onAdd = vi.fn();
    render(<ItemSheet item={item} open onClose={vi.fn()} onAdd={onAdd} initialLine={existing} />);
    expect(screen.getByLabelText(/Large/)).toBeChecked();
    expect(screen.getByLabelText(/Garlic/)).toBeChecked();
    const update = screen.getByRole("button", { name: /Update order/ });
    expect(update).toHaveTextContent(/1,?500/); // (700+50) x2 live total
    fireEvent.click(update);
    expect(onAdd.mock.calls[0]?.[0].quantity).toBe(2);
  });
});

describe("review fix cycle 1 lows", () => {
  const line: CartLine = {
    key: "k1", orderCode: "ZINGER", name: "Zinger Burger", imageUrl: null,
    unitPrice: 450, quantity: 1, variantOrderCode: null, variantName: null,
    modifiers: [], currency: "PKR",
  };

  it("rail: unknown delivery fee is never Free; empty state has See menu", () => {
    const { unmount } = render(
      <CartRail lines={[line]} choice="delivery" deliveryFee={null} taxRatePercent={0} serviceChargeRatePercent={0} currency="PKR" onSetQty={vi.fn()} onRemove={vi.fn()} onCheckout={vi.fn()} />,
    );
    expect(screen.getByText("Delivery fee shown at checkout")).toBeTruthy();
    expect(screen.queryByText("Free")).toBeNull();
    unmount();
    render(
      <CartRail lines={[]} choice={null} deliveryFee={null} taxRatePercent={0} serviceChargeRatePercent={0} onSetQty={vi.fn()} onRemove={vi.fn()} onCheckout={vi.fn()} />,
    );
    const seeMenu = screen.getByRole("link", { name: "See menu" });
    expect(seeMenu.getAttribute("href")).toBe("#menu");
  });

  it("segmented captions wrap at 13px instead of truncating", () => {
    render(
      <OrderTypeSegmented
        options={[
          { choice: "delivery", available: true },
          { choice: "pickup", available: true },
        ]}
        current={null}
        onChoose={vi.fn()}
      />,
    );
    for (const caption of ["We bring it to your home", "You come and take it"]) {
      const el = screen.getByText(caption);
      expect(el.className).not.toContain("truncate");
      expect(el.className).toContain("text-[13px]");
    }
  });

  it("sold-out line: Change disabled with the plain reason, never a dead tap", () => {
    const onEdit = vi.fn();
    render(
      <CartRail
        lines={[line]} choice={null} deliveryFee={150} taxRatePercent={0}
        serviceChargeRatePercent={0} currency="PKR"
        unavailableKeys={new Set(["k1"])}
        unavailableReasons={new Map([["k1", "Sold out — please remove this item"]])}
        onSetQty={vi.fn()} onRemove={vi.fn()} onEdit={onEdit} onCheckout={vi.fn()}
      />,
    );
    const change = screen.getByRole("button", {
      name: /Change Zinger Burger — Sold out — please remove this item/,
    }) as HTMLButtonElement;
    expect(change.disabled).toBe(true);
    fireEvent.click(change);
    expect(onEdit).not.toHaveBeenCalled();
  });
});
