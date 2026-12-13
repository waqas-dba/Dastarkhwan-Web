import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { CartBar, CartDrawer, ItemCard, ItemSheet, OrderTypeSheet, itemNeedsChoices, itemSoldOut } from "./components";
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
    // Copy column is the flexible first child; the placeholder tile is a
    // fixed-width end tile that cannot dominate or squeeze the text.
    const [copy, tile] = Array.from(card?.children ?? []);
    expect(copy?.className).toContain("flex-1");
    expect(copy?.className).toContain("min-w-0");
    expect(tile?.className).toContain("w-24");
    expect(tile?.className).toContain("shrink-0");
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

  it("photo card: image fills the same fixed tile, Choose stays 48px", () => {
    const withPhoto: PublicMenuItem = { ...sized, imageUrl: "https://example.test/burger.jpg" };
    const { container } = render(<ItemCard item={withPhoto} onSelect={vi.fn()} onQuickAdd={vi.fn()} />);
    const img = container.querySelector("img");
    expect(img?.className).toContain("object-cover");
    expect(img?.parentElement?.className).toContain("w-24");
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
    expect(screen.queryByText(/Finished for today/)).toBeNull();
  });
  it("if the backend projects isAvailable=false, card and sheet refuse plainly", () => {
    const soldOut = { ...plain, isAvailable: false } as PublicMenuItem;
    expect(itemSoldOut(soldOut)).toBe(true);
    const { unmount } = render(<ItemCard item={soldOut} onSelect={vi.fn()} onQuickAdd={vi.fn()} />);
    expect(screen.queryByRole("button", { name: "Add Karahi" })).toBeNull();
    expect(screen.getAllByText(/Finished for today/).length).toBeGreaterThan(0);
    expect(screen.getByText(/1,?200/)).toBeTruthy(); // price still shown
    unmount();
    const onAdd = vi.fn();
    render(<ItemSheet item={soldOut} open onClose={vi.fn()} onAdd={onAdd} />);
    const add = screen.getByRole("button", { name: /Add ·/ }) as HTMLButtonElement;
    expect(add.disabled).toBe(true);
    fireEvent.click(add);
    expect(onAdd).not.toHaveBeenCalled();
  });
  it("no-photo card uses the designed motif, not a giant initial", () => {
    const { container } = render(<ItemCard item={plain} onSelect={vi.fn()} onQuickAdd={vi.fn()} />);
    expect(container.querySelector(".sf-food-fallback")).toBeTruthy();
    // The old placeholder rendered the initial as a huge standalone letter.
    expect(screen.queryByText("K")).toBeNull();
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
    fireEvent.click(screen.getByRole("button", { name: "More" }));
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

  it("order-type sheet lands on Close, not a choice (auto-open safety)", () => {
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
