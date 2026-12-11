import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { ItemCard, ItemSheet, OrderTypeSheet, itemNeedsChoices } from "./components";
import type { PublicMenuItem } from "./types";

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
