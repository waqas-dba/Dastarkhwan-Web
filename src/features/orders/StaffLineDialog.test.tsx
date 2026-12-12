import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { MenuItemDto } from "@/features/catalog/api";
import { StaffLineDialog, type StaffLine } from "./StaffLineDialog";

const item: MenuItemDto = {
  id: "i1",
  menuId: "m1",
  productId: "p1",
  productName: "Burger",
  productIsActive: true,
  displayOrder: 0,
  // Base leg 450; display/from price 500 incl. the cheapest required extra.
  price: 450,
  resolvedPrice: 450,
  displayPrice: 500,
  hasVariants: false,
  variantFromPrice: null,
  currency: "PKR",
  isAvailable: true,
  dineIn: true,
  takeaway: true,
  whatsAppOrdering: true,
  delivery: true,
  staffVariants: [],
  staffModifierGroups: [
    {
      groupId: "g1",
      name: "Sauce",
      isRequired: true,
      minSelections: 1,
      maxSelections: 1,
      modifiers: [
        { modifierId: "mod-garlic", name: "Garlic", priceDelta: 50 },
        { modifierId: "mod-cheese", name: "Cheese", priceDelta: 80 },
      ],
    },
  ],
};

describe("StaffLineDialog mandatory extras (C-2, no double count)", () => {
  it("unsized + paid mandatory group, cheapest choice: total = leg + delta", () => {
    const onAdd = vi.fn<(line: StaffLine) => void>();
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <StaffLineDialog item={item} onClose={() => undefined} onAdd={onAdd} />
      </QueryClientProvider>,
    );
    fireEvent.click(screen.getByLabelText(/Garlic/));
    const add = screen.getByRole("button", { name: /Add to order/ });
    expect(add.textContent).toContain("500");
    expect(add.textContent).not.toContain("550");
    fireEvent.click(add);
    expect(onAdd).toHaveBeenCalledTimes(1);
    expect(onAdd.mock.calls[0]?.[0].unitPrice).toBe(500);
    expect(onAdd.mock.calls[0]?.[0].modifierIds).toEqual(["mod-garlic"]);
  });
});
