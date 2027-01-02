import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { buildCartLine, cartDisplayTotal, dealComponentsLine, toPublicOrderLines } from "./cart";
import { CartDrawer, CheckoutSteps, DealInfo, ItemCard, ItemSheet } from "./components";
import type { PublicMenuItem } from "./types";

/** Backend contract: a deal's price/displayPrice IS the deal price
 *  (discounted when a discount is on); savingsAmount is real and only
 *  present/positive when the customer really saves. */
const deal: PublicMenuItem = {
  name: "Burger Deal",
  description: "Everything together",
  price: 649,
  displayPrice: 649,
  currency: "PKR",
  orderCode: "DEAL1",
  variants: [],
  modifierGroups: [],
  isDeal: true,
  components: [
    { name: "Burger", quantity: 1 },
    { name: "Chips", quantity: 1 },
    { name: "Soda", quantity: 1 },
  ],
  savingsAmount: 101,
};

describe("storefront deal display", () => {
  it("card shows DEAL eyebrow, description, components, struck separate total and Save badge", () => {
    const { container } = render(<ItemCard item={deal} onSelect={vi.fn()} onQuickAdd={vi.fn()} />);
    expect(screen.getByText(/◆ Deal/)).toBeTruthy();
    expect(screen.getByText("Everything together")).toBeTruthy();
    expect(screen.getByText("Burger ×1 · Chips ×1 · Soda ×1")).toBeTruthy();
    expect(screen.getByText(/Save Rs 101/)).toBeTruthy();
    // Struck separate total reconciles: 649 deal + 101 saving = 750.
    expect(screen.getByText(/750/)).toBeTruthy();
    expect(screen.getByText(/649/)).toBeTruthy();
    // Same card layout as food, distinct deal treatment class.
    expect(container.querySelector(".sf-item-card.sf-deal-card")).toBeTruthy();
  });

  it("v6 checkout steps read 1 Check food, 2 Your details, 3 Pay cash", () => {
    render(<CheckoutSteps current={2} />);
    expect(screen.getByText(/1 Check food/)).toBeTruthy();
    expect(screen.getByText(/2 Your details/).getAttribute("aria-current")).toBe("step");
    expect(screen.getByText(/3 Pay cash/)).toBeTruthy();
  });

  it("no Save badge when savings is null, zero or negative; components still show", () => {
    for (const savingsAmount of [null, 0, -20]) {
      const { unmount } = render(<DealInfo item={{ ...deal, savingsAmount }} />);
      expect(screen.getByText("Burger ×1 · Chips ×1 · Soda ×1")).toBeTruthy();
      expect(screen.queryByText(/Save Rs/)).toBeNull();
      unmount();
    }
  });

  it("plain food shows no deal line even with stray components data", () => {
    render(<DealInfo item={{ ...deal, isDeal: false }} />);
    expect(screen.queryByText(/Burger ×1/)).toBeNull();
    expect(screen.queryByText(/Save Rs/)).toBeNull();
  });

  it("popup lists components and savings; add puts the deal price in the cart once", () => {
    const onAdd = vi.fn();
    render(<ItemSheet item={deal} open onClose={vi.fn()} onAdd={onAdd} />);
    expect(screen.getByText("In this deal")).toBeTruthy();
    expect(screen.getByText("Burger")).toBeTruthy();
    expect(screen.getByText("Chips")).toBeTruthy();
    expect(screen.getByText("Soda")).toBeTruthy();
    expect(screen.getAllByText("×1")).toHaveLength(3);
    expect(screen.getByText(/Save Rs 101/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Add ·/ }));
    expect(onAdd).toHaveBeenCalledTimes(1);
    const line = onAdd.mock.calls[0]?.[0];
    expect(line.unitPrice).toBe(649);
    expect(line.isDeal).toBe(true);
    expect(line.components).toEqual(deal.components);
  });

  it("discounted deal: cart uses the already-discounted price, never discounts again", () => {
    const discountedDeal: PublicMenuItem = {
      ...deal,
      price: 584.1,
      displayPrice: 584.1,
      originalPrice: 649,
      originalDisplayPrice: 649,
      discountEnabled: true,
      discountType: "Percentage",
      discountValue: 10,
      savingsAmount: 165.9,
    };
    const line = buildCartLine(discountedDeal, { quantity: 2 });
    expect(line.unitPrice).toBe(584.1);
    expect(cartDisplayTotal([line])).toBe(1168.2);
    // Order lines stay the plain orderCode shape — no component payload.
    expect(toPublicOrderLines([line])).toEqual([
      expect.objectContaining({ orderCode: "DEAL1", quantity: 2, modifierOrderCodes: [] }),
    ]);
  });

  it("cart drawer line shows the deal components", () => {
    const line = buildCartLine(deal, { quantity: 1 });
    render(
      <CartDrawer
        open
        onClose={vi.fn()}
        lines={[line]}
        onSetQty={vi.fn()}
        onRemove={vi.fn()}
        onCheckout={vi.fn()}
        checkoutLabel="Checkout"
      />,
    );
    expect(screen.getByText("Burger Deal")).toBeTruthy();
    expect(screen.getByText("Burger ×1 · Chips ×1 · Soda ×1")).toBeTruthy();
  });

  it("components line helper", () => {
    expect(dealComponentsLine(deal.components)).toBe("Burger ×1 · Chips ×1 · Soda ×1");
    expect(dealComponentsLine(null)).toBe("");
    expect(dealComponentsLine([])).toBe("");
  });
});
