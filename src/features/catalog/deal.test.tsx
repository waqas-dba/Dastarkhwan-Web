import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import {
  dealComponentsSummary,
  dealSavingsPreview,
  onePricePlan,
  plainPriceLabel,
  shownOnePrice,
  NO_DISCOUNT,
  validateDealComponents,
  validateProductFields,
  type DealComponentDraft,
} from "./menuLogic";
import { DealBadge, DealComponentsEditor, DeleteProductDialog } from "./productForm";
import { productWriteBody, type ProductDto } from "./api";

const state = vi.hoisted(() => ({
  deleteProduct: vi.fn(),
  deactivateProduct: vi.fn(),
  listMenusContainingProduct: vi.fn(),
}));

vi.mock("./api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./api")>();
  return {
    ...actual,
    catalogApi: {
      ...actual.catalogApi,
      deleteProduct: state.deleteProduct,
      deactivateProduct: state.deactivateProduct,
      listMenusContainingProduct: state.listMenusContainingProduct,
    },
    publishAffectedMenus: vi.fn(async () => ({ published: [], failed: [], notLive: [], warnings: [] })),
    publishAffectedMenusForProduct: vi.fn(async () => ({ published: [], failed: [], notLive: [], warnings: [] })),
  };
});

const product = (patch: Partial<ProductDto>): ProductDto => ({
  id: "p1",
  name: "Burger",
  basePrice: 450,
  currency: "PKR",
  isActive: true,
  concurrencyStamp: "x",
  ...patch,
});

const foods: ProductDto[] = [
  product({ id: "burger", name: "Burger", basePrice: 450 }),
  product({ id: "chips", name: "Chips", basePrice: 200 }),
  product({ id: "soda", name: "Soda", basePrice: 100 }),
  product({ id: "other-deal", name: "Old Deal", basePrice: 999, isDeal: true, dealComponents: [] }),
  product({ id: "mystery", name: "Mystery", basePrice: null, variantFromPrice: null }),
];

describe("deal validation", () => {
  it("needs at least 2 items in total; 2 of the same food counts", () => {
    expect(validateDealComponents([])).toMatch(/at least 2/);
    expect(validateDealComponents([{ componentProductId: "burger", quantity: 1 }])).toMatch(/at least 2/);
    expect(validateDealComponents([{ componentProductId: "burger", quantity: 2 }])).toBeNull();
    expect(
      validateDealComponents([
        { componentProductId: "burger", quantity: 1 },
        { componentProductId: "chips", quantity: 1 },
      ]),
    ).toBeNull();
  });

  it("components are distinct, quantity 1..20, never itself", () => {
    expect(
      validateDealComponents([
        { componentProductId: "burger", quantity: 1 },
        { componentProductId: "burger", quantity: 1 },
      ]),
    ).toMatch(/twice/);
    expect(validateDealComponents([{ componentProductId: "burger", quantity: 0 }])).toMatch(/between 1 and 20/);
    expect(validateDealComponents([{ componentProductId: "burger", quantity: 21 }])).toMatch(/between 1 and 20/);
    expect(validateDealComponents([{ componentProductId: "deal1", quantity: 2 }], "deal1")).toMatch(/itself/);
  });

  it("shared product validation: deal price required, components checked", () => {
    const base = { name: "Burger Deal", description: "", discount: { ...NO_DISCOUNT }, isDeal: true };
    const noPrice = validateProductFields({
      ...base,
      priceText: "",
      dealComponents: [{ componentProductId: "burger", quantity: 2 }],
    });
    expect(noPrice.errors.price).toMatch(/deal price/);
    const oneItem = validateProductFields({
      ...base,
      priceText: "799",
      dealComponents: [{ componentProductId: "burger", quantity: 1 }],
    });
    expect(oneItem.errors.dealComponents).toMatch(/at least 2/);
    const ok = validateProductFields({
      ...base,
      priceText: "799",
      dealComponents: [
        { componentProductId: "burger", quantity: 1 },
        { componentProductId: "chips", quantity: 1 },
      ],
    });
    expect(ok.errors).toEqual({});
    expect(ok.priceValue).toBe(799);
    // A plain food still may leave price empty (priced by sizes).
    expect(
      validateProductFields({ name: "Burger", description: "", priceText: "", discount: { ...NO_DISCOUNT } })
        .errors,
    ).toEqual({});
  });

  it("write body always carries deal fields and never wipes a stored deal", () => {
    const fields = {
      name: "Burger Deal",
      description: null,
      imageUrl: null,
      basePrice: 799,
      prepNotes: null,
      discountEnabled: false,
      discountType: null,
      discountValue: null,
    };
    const created = productWriteBody(null, {
      ...fields,
      isDeal: true,
      dealComponents: [{ componentProductId: "burger", quantity: 1 }],
    });
    expect(created.isDeal).toBe(true);
    expect(created.dealComponents).toEqual([{ componentProductId: "burger", quantity: 1 }]);
    const preserved = productWriteBody(
      {
        currency: "PKR",
        concurrencyStamp: "x",
        isDeal: true,
        dealComponents: [{ componentProductId: "chips", componentName: "Chips", quantity: 2 }],
      },
      fields,
    );
    expect(preserved.isDeal).toBe(true);
    expect(preserved.dealComponents).toEqual([{ componentProductId: "chips", quantity: 2 }]);
    const plain = productWriteBody(null, fields);
    expect(plain.isDeal).toBe(false);
    expect(plain.dealComponents).toEqual([]);
  });
});

describe("deal savings preview", () => {
  it("component usual/from prices vs deal price; discount applies to the deal", () => {
    const comps = [
      { quantity: 1, unitPrice: 450 },
      { quantity: 1, unitPrice: 200 },
      { quantity: 1, unitPrice: 100 },
    ];
    expect(dealSavingsPreview(comps, 649)).toEqual({
      componentsTotal: 750,
      dealPayable: 649,
      savings: 101,
    });
    expect(
      dealSavingsPreview(comps, 649, { enabled: true, type: "Percentage", valueText: "10" })?.savings,
    ).toBeCloseTo(750 - 584.1);
    // Not a saving: still reported honestly, UI must not say "Save".
    expect(dealSavingsPreview(comps, 800)?.savings).toBe(-50);
  });

  it("unknown component or deal price = no preview, never invented", () => {
    expect(dealSavingsPreview([{ quantity: 2, unitPrice: null }], 649)).toBeNull();
    expect(dealSavingsPreview([{ quantity: 2, unitPrice: 450 }], null)).toBeNull();
    expect(dealSavingsPreview([], 649)).toBeNull();
  });

  it("summary reads Burger ×1 · Chips ×1", () => {
    expect(
      dealComponentsSummary([
        { componentName: "Burger", quantity: 1 },
        { componentName: "Chips", quantity: 2 },
      ]),
    ).toBe("Burger ×1 · Chips ×2");
    expect(dealComponentsSummary(null)).toBe("");
  });
});

function EditorHarness({ dealPrice = 649 }: { dealPrice?: number | null }) {
  const [components, setComponents] = useState<DealComponentDraft[]>([
    { componentProductId: "burger", componentName: "Burger", quantity: 1 },
  ]);
  return (
    <DealComponentsEditor
      idPrefix="t"
      components={components}
      onChange={setComponents}
      products={foods}
      dealPrice={dealPrice}
    />
  );
}

describe("DealComponentsEditor", () => {
  it("search, add, quantity stepper, remove; deals are never candidates", () => {
    render(<EditorHarness />);
    expect(screen.getByText(/Pick foods you already sell/)).toBeTruthy();
    // Another deal is not offered as a component.
    expect(screen.queryByRole("button", { name: "Add Old Deal to the deal" })).toBeNull();
    // Already-added food is not offered again (distinct).
    expect(screen.queryByRole("button", { name: "Add Burger to the deal" })).toBeNull();

    fireEvent.change(screen.getByLabelText("Add a food to the deal"), { target: { value: "chi" } });
    fireEvent.click(screen.getByRole("button", { name: "Add Chips to the deal" }));
    expect(screen.getAllByText("×1")).toHaveLength(2);
    // Savings preview: 450 + 200 = 650 vs 649 -> Save Rs 1.
    expect(screen.getByText(/Save Rs 1/)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "One more Chips" }));
    expect(screen.getByText("×2")).toBeTruthy();
    // 450 + 400 = 850 vs 649 -> Save Rs 201.
    expect(screen.getByText(/Save Rs 201/)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Remove Chips from the deal" }));
    expect(screen.queryByText("×2")).toBeNull();
  });

  it("honest when a component price is unknown; no Save claim", () => {
    render(<EditorHarness />);
    fireEvent.click(screen.getByRole("button", { name: "Add Mystery to the deal" }));
    expect(screen.getByText(/cannot be worked out yet/)).toBeTruthy();
    expect(screen.queryByText(/Save Rs/)).toBeNull();
  });

  it("no Save claim when the deal costs more than the foods alone", () => {
    render(<EditorHarness dealPrice={900} />);
    fireEvent.click(screen.getByRole("button", { name: "Add Chips to the deal" }));
    expect(screen.getByText(/do not save money on this deal yet/)).toBeTruthy();
    expect(screen.queryByText(/Save Rs/)).toBeNull();
  });

  it("DealBadge only for real deals", () => {
    const { rerender } = render(<DealBadge product={product({ isDeal: true })} />);
    expect(screen.getByText("Deal")).toBeTruthy();
    rerender(<DealBadge product={product({})} />);
    expect(screen.queryByText("Deal")).toBeNull();
  });
});

describe("DeleteProductDialog in a deal", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.listMenusContainingProduct.mockResolvedValue([]);
  });

  it("409 product_in_deal shows the server plain message, no Turn-off fallback", async () => {
    const { ApiProblem } = await import("@/lib/api/problem");
    state.deleteProduct.mockRejectedValue(
      new ApiProblem(409, "catalog.product_in_deal",
        "This product is in the Family Deal. Remove it from that deal first, then delete it."),
    );
    const onDone = vi.fn();
    render(
      <DeleteProductDialog
        product={{ id: "burger", name: "Burger", isActive: true }}
        onClose={vi.fn()}
        onDone={onDone}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/Family Deal/);
    expect(screen.queryByRole("button", { name: /turn off/i })).toBeNull();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeTruthy();
    expect(onDone).not.toHaveBeenCalled();
  });

  it("deleting a deal itself uses the simple confirm", () => {
    render(
      <DeleteProductDialog
        product={{ id: "deal1", name: "Burger Deal", isActive: true, isDeal: true }}
        onClose={vi.fn()}
        onDone={vi.fn()}
      />,
    );
    expect(screen.getByRole("heading", { name: "Delete deal?" })).toBeTruthy();
    expect(screen.getByText("This product will be permanently removed from your menu.")).toBeTruthy();
  });
});


describe("one price (owner directive)", () => {
  it("shown price is what customers pay here; save writes one price everywhere and clears menu-only price", () => {
    expect(shownOnePrice(450, 400)).toBe(450);
    expect(shownOnePrice(null, 400)).toBe(400);
    expect(shownOnePrice(null, null)).toBeNull();
    // Different menu price existed: warn, typed price becomes the one price.
    expect(onePricePlan({ menuPrice: 450, foodPrice: 400, typedPrice: 450 })).toEqual({
      foodPrice: 450,
      menuPrice: null,
      hadDifferentMenuPrice: true,
    });
    expect(onePricePlan({ menuPrice: null, foodPrice: 400, typedPrice: 425 })).toEqual({
      foodPrice: 425,
      menuPrice: null,
      hadDifferentMenuPrice: false,
    });
    // Same value on menu and food: clearing changes nothing for customers.
    expect(onePricePlan({ menuPrice: 400, foodPrice: 400, typedPrice: 400 }).hadDifferentMenuPrice).toBe(false);
    expect(onePricePlan({ menuPrice: 450, foodPrice: null, typedPrice: 450 }).hadDifferentMenuPrice).toBe(true);
  });

  it("one plain label", () => {
    expect(plainPriceLabel("PKR")).toBe("Price (Rs.)");
    expect(plainPriceLabel(null)).toBe("Price (Rs.)");
    expect(plainPriceLabel("PKR", true)).toBe("Deal price (Rs.)");
    expect(plainPriceLabel("USD")).toBe("Price (USD)");
  });
});
