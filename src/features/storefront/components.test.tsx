import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { CartDrawer, WhatsAppFloatingButton, ItemCard, ItemSheet, itemNeedsChoices, itemSoldOut } from "./components";
import { LocationSheet } from "./LocationSheet";
import type { CartLine } from "./cart";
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
    expect(screen.getByRole("button", { name: "Choose — options for Burger" })).toHaveTextContent(
      "Choose",
    );
    expect(screen.getByText("2 sizes")).toBeTruthy();
    expect(screen.getByText("Extras")).toBeTruthy();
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

describe("location sheet", () => {
  it("never offers a WhatsApp ordering bypass", () => {
    render(
      <LocationSheet
        open
        shopName="Shop"
        branches={[{ name: "Main", code: "main", address: { city: "Mirpur", locality: "Cantt" }, channels: { dineIn: true, takeaway: true, whatsAppOrdering: true, delivery: true } }]}
        current={null}
        onConfirm={vi.fn()}
        onJustBrowse={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    expect(screen.queryByText(/WhatsApp/i)).toBeNull();
  });

  it("searchable city + branch: city filters branches, branch mandatory, method switches", () => {
    const onConfirm = vi.fn();
    render(
      <LocationSheet
        open
        shopName="Shop"
        branches={[
          { name: "Delivery Only", code: "d1", address: { city: "Mirpur", locality: "Cantt" }, channels: { dineIn: false, takeaway: false, whatsAppOrdering: false, delivery: true } },
          { name: "Pickup Only", code: "p1", address: { city: "Mirpur", locality: "Sector F" }, channels: { dineIn: false, takeaway: true, whatsAppOrdering: false, delivery: false } },
          { name: "Lahore Branch", code: "l1", address: { city: "Lahore", locality: "Gulberg" }, channels: { dineIn: false, takeaway: true, whatsAppOrdering: false, delivery: true } },
        ]}
        current={null}
        onConfirm={onConfirm}
        onJustBrowse={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByRole("heading", { name: "Open Store" })).toBeTruthy();
    // Branch disabled until a city is chosen; Open Store disabled too.
    expect(screen.getByLabelText("Branch")).toBeDisabled();
    expect(screen.getByRole("button", { name: "Open Store" })).toBeDisabled();
    // Search city while typing; no-match is short.
    const city = screen.getByLabelText("City");
    fireEvent.focus(city);
    fireEvent.change(city, { target: { value: "zzz" } });
    expect(screen.getAllByText("No city found.").length).toBeGreaterThan(0);
    fireEvent.change(city, { target: { value: "mir" } });
    fireEvent.click(screen.getByRole("option", { name: /Mirpur/ }));
    // Only Mirpur branches offered now.
    const branch = screen.getByLabelText("Branch");
    expect(branch).not.toBeDisabled();
    fireEvent.focus(branch);
    expect(screen.getByRole("option", { name: /Delivery Only/ })).toBeTruthy();
    expect(screen.getByRole("option", { name: /Pickup Only/ })).toBeTruthy();
    expect(screen.queryByRole("option", { name: /Lahore Branch/ })).toBeNull();
    // Picking the pickup-only branch switches the one selected method.
    fireEvent.click(screen.getByRole("option", { name: /Pickup Only/ }));
    expect(screen.getByRole("button", { name: "Pickup" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByRole("button", { name: "Open Store" }));
    expect(onConfirm).toHaveBeenCalledWith(
      expect.objectContaining({ method: "pickup", branchCode: "p1", city: "Mirpur" }),
    );
  });

  it("legacy branch with no city stays reachable beside city branches", () => {
    const onConfirm = vi.fn();
    render(
      <LocationSheet
        open
        shopName="Shop"
        branches={[
          { name: "Mirpur Main", code: "m1", address: { city: "Mirpur", locality: "Cantt" }, channels: { dineIn: false, takeaway: true, whatsAppOrdering: false, delivery: true } },
          { name: "Old Branch", code: "old", address: { city: null, locality: "Bhimber Road" }, channels: { dineIn: false, takeaway: true, whatsAppOrdering: false, delivery: true } },
        ]}
        current={null}
        onConfirm={onConfirm}
        onJustBrowse={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    const city = screen.getByLabelText("City");
    fireEvent.focus(city);
    fireEvent.click(screen.getByRole("option", { name: /Mirpur/ }));
    const branch = screen.getByLabelText("Branch");
    fireEvent.focus(branch);
    // Not hidden by the city filter, and no city invented for it.
    fireEvent.click(screen.getByRole("option", { name: /Old Branch/ }));
    fireEvent.click(screen.getByRole("button", { name: "Open Store" }));
    expect(onConfirm).toHaveBeenCalledWith(
      expect.objectContaining({ branchCode: "old", city: null }),
    );
  });

  it("changing city clears the branch", () => {
    render(
      <LocationSheet
        open
        shopName="Shop"
        branches={[
          { name: "Mirpur Main", code: "m1", address: { city: "Mirpur", locality: "Cantt" }, channels: { dineIn: false, takeaway: true, whatsAppOrdering: false, delivery: true } },
          { name: "Lahore Main", code: "l1", address: { city: "Lahore", locality: "Gulberg" }, channels: { dineIn: false, takeaway: true, whatsAppOrdering: false, delivery: true } },
        ]}
        current={null}
        onConfirm={vi.fn()}
        onJustBrowse={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    const city = screen.getByLabelText("City");
    fireEvent.focus(city);
    fireEvent.click(screen.getByRole("option", { name: /Mirpur/ }));
    const branch = screen.getByLabelText("Branch");
    fireEvent.focus(branch);
    fireEvent.click(screen.getByRole("option", { name: /Mirpur Main/ }));
    expect(screen.getByRole("button", { name: "Open Store" })).not.toBeDisabled();
    fireEvent.focus(city);
    fireEvent.click(screen.getByRole("option", { name: /Lahore/ }));
    expect((screen.getByLabelText("Branch") as HTMLInputElement).value).toBe("");
    expect(screen.getByRole("button", { name: "Open Store" })).toBeDisabled();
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

  it("no-photo card: copy first, price visible, Add inside the card", () => {
    const { container } = render(<ItemCard item={plain} onSelect={vi.fn()} onQuickAdd={vi.fn()} />);
    const card = container.querySelector("article");
    expect(card).toBeTruthy();
    // Simple row layout: copy left, price + add right, no placeholder tile.
    expect(card?.className).toContain("flex");
    expect(card?.className).toContain("justify-between");
    expect(container.querySelector("img")).toBeNull();
    expect(screen.getByText("Zinger Burger")).toBeTruthy();
    expect(screen.getByText(/450/)).toBeTruthy();
    const add = screen.getByRole("button", { name: "Add — Zinger Burger" });
    expect(add.className).toContain("min-h-touch");
    // Price and add button share a row that wraps instead of clipping.
    expect(add.parentElement?.className).toContain("flex");
  });

  it("photo card: image inline, Choose inside the card", () => {
    const withPhoto: PublicMenuItem = { ...sized, imageUrl: "https://example.test/burger.jpg" };
    const { container } = render(<ItemCard item={withPhoto} onSelect={vi.fn()} onQuickAdd={vi.fn()} />);
    const img = container.querySelector("img");
    expect(img?.className).toContain("object-cover");
    // Image is inline after the action row, not wrapped in a tile div.
    expect(img?.parentElement?.tagName).toBe("ARTICLE");
    expect(screen.getByText(/500/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Choose — options for Burger" }).className).toContain(
      "min-h-touch",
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
    expect(screen.getByRole("button", { name: "Add — Karahi" })).toBeTruthy();
    expect(screen.queryByText(/Finished/)).toBeNull();
  });
  it("if the backend projects isAvailable=false, card and sheet refuse plainly", () => {
    const soldOut = { ...plain, isAvailable: false } as PublicMenuItem;
    expect(itemSoldOut(soldOut)).toBe(true);
    const { unmount } = render(<ItemCard item={soldOut} onSelect={vi.fn()} onQuickAdd={vi.fn()} />);
    expect(screen.queryByRole("button", { name: "Add — Karahi" })).toBeNull();
    const soldOutBtn = screen.getByRole("button", { name: "Finished — Karahi is finished" }) as HTMLButtonElement;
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

describe("WhatsApp floating button (owner: no sticky bottom cart bar)", () => {
  it("local number becomes a deliverable wa.me link with a word label; landline hides", () => {
    const { rerender } = render(<WhatsAppFloatingButton phone="0300 1234567" />);
    const link = screen.getByRole("link", { name: /Chat on WhatsApp/ });
    expect(link).toHaveAttribute("href", "https://wa.me/923001234567");
    expect(link).toHaveTextContent("WhatsApp");
    // E-17/L9-01 contrast: dark text on brand green (8.33:1), never
    // white on #25D366 (1.98:1).
    expect(link.className).toContain("text-[#17211c]");
    expect(link.className).not.toContain("text-white");
    rerender(<WhatsAppFloatingButton phone="051-1234567" />);
    expect(screen.queryByRole("link", { name: /Chat on WhatsApp/ })).toBeNull();
  });
});

describe("dialog initial focus (PS-08) + close target (PS-11)", () => {
  it("item sheet lands on the first choice, never the Add button (Q-12e)", () => {
    render(<ItemSheet item={sized} open onClose={vi.fn()} onAdd={vi.fn()} />);
    // First size radio — the start of the task, not its end.
    expect(document.activeElement).toBe(screen.getAllByRole("radio")[0]);
    const close = screen.getAllByRole("button", { name: "Close" })
      .find((b) => b.hasAttribute("data-dialog-close")) as HTMLElement;
    expect(close.className).toContain("min-h-touch"); // 44px phone
    expect(close.className).toContain("min-w-touch");
  });

  it("cart drawer lands on the dialog itself, title announced (Q-12e)", () => {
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
    expect(document.activeElement).toBe(screen.getByRole("dialog"));
  });

  it("location sheet lands on Close, not a choice (checkout-prompt safety)", () => {
    render(
      <LocationSheet
        open
        shopName="Shop"
        branches={[{ name: "Main", code: "main", address: { city: "Mirpur", locality: "Cantt" }, channels: { dineIn: false, takeaway: true, whatsAppOrdering: false, delivery: true } }]}
        current={null}
        onConfirm={vi.fn()}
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
  it("editor Switch row is a full 44px phone target", () => {
    render(<Switch checked={false} onChange={vi.fn()} label="Show opening hours" />);
    const row = screen.getByRole("switch", { name: "Show opening hours" });
    expect(row.className).toContain("min-h-touch");
    expect(row.className).toContain("w-full");
  });
});

describe("item sheet edit mode", () => {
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

  it("sold-out line: Change disabled with the plain reason, never a dead tap", () => {
    const onEdit = vi.fn();
    render(
      <CartDrawer
        open
        onClose={vi.fn()}
        lines={[line]}
        unavailableKeys={new Set(["k1"])}
        unavailableReasons={new Map([["k1", "Sold out — please remove this item"]])}
        onSetQty={vi.fn()} onRemove={vi.fn()} onEdit={onEdit} onCheckout={vi.fn()}
        checkoutLabel="Place order"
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

describe("Q-04 required-choice feedback", () => {
  it("failed Add names EVERY missing group, marks them, focuses first option", () => {
    const item: PublicMenuItem = {
      name: "Meal", price: 800, displayPrice: 800, currency: "PKR", orderCode: "MEAL", variants: [],
      modifierGroups: [
        { name: "Sauce", isRequired: true, minSelections: 1, maxSelections: 1,
          modifiers: [{ name: "Garlic", priceDelta: 0, orderCode: "G" }] },
        { name: "Drink", isRequired: true, minSelections: 1, maxSelections: 1,
          modifiers: [{ name: "Cola", priceDelta: 0, orderCode: "C" }] },
      ],
    };
    const onAdd = vi.fn();
    render(<ItemSheet item={item} open onClose={vi.fn()} onAdd={onAdd} />);
    fireEvent.click(screen.getByRole("button", { name: /Add ·/ }));
    expect(onAdd).not.toHaveBeenCalled();
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("Sauce");
    expect(alert).toHaveTextContent("Drink");
    expect(screen.getByLabelText(/Garlic/)).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByLabelText(/Cola/)).toHaveAttribute("aria-invalid", "true");
    expect(document.activeElement).toBe(screen.getByLabelText(/Garlic/));
  });
});
