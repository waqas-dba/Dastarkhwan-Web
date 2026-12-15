import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import {
  CATALOG_LIMITS,
  discountBadgeLabel,
  discountedPreview,
  NO_DISCOUNT,
  validateProductFields,
  type DiscountDraft,
} from "./menuLogic";
import { DeleteProductDialog, DescriptionField, DiscountFields } from "./productForm";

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

const base = {
  name: "Chicken Burger",
  description: "Crispy chicken",
  priceText: "450",
  discount: { ...NO_DISCOUNT } as DiscountDraft,
};

describe("validateProductFields (shared Menu Builder / product editor)", () => {
  it("name required and length-capped; description length-capped", () => {
    expect(validateProductFields({ ...base, name: "  " }).errors.name).toMatch(/name/);
    expect(
      validateProductFields({ ...base, name: "x".repeat(CATALOG_LIMITS.productName + 1) }).errors.name,
    ).toMatch(/too long/);
    expect(
      validateProductFields({ ...base, description: "x".repeat(CATALOG_LIMITS.description + 1) }).errors
        .description,
    ).toMatch(/too long/);
    expect(validateProductFields(base).errors).toEqual({});
  });

  it("price must be money >= 0; empty allowed (priced by sizes)", () => {
    expect(validateProductFields({ ...base, priceText: "-5" }).errors.price).toBeTruthy();
    expect(validateProductFields({ ...base, priceText: "45.555" }).errors.price).toBeTruthy();
    expect(validateProductFields({ ...base, priceText: "abc" }).errors.price).toBeTruthy();
    const empty = validateProductFields({ ...base, priceText: "" });
    expect(empty.errors).toEqual({});
    expect(empty.priceValue).toBeNull();
  });

  it("picture address follows the existing media rules", () => {
    expect(
      validateProductFields({ ...base, imageUrl: "http://example.com/a.jpg" }).errors.imageUrl,
    ).toMatch(/https/);
    expect(validateProductFields({ ...base, imageUrl: "/media/files/abc" }).errors).toEqual({});
    expect(
      validateProductFields({ ...base, imageUrl: "https://example.com/a.jpg" }).errors,
    ).toEqual({});
  });

  it("discount: enabled needs type, value > 0, percentage <= 100", () => {
    const d = (patch: Partial<DiscountDraft>): DiscountDraft => ({
      enabled: true,
      type: "Percentage",
      valueText: "20",
      ...patch,
    });
    expect(validateProductFields({ ...base, discount: d({ type: null }) }).errors.discount).toMatch(
      /choose/,
    );
    expect(validateProductFields({ ...base, discount: d({ valueText: "" }) }).errors.discount).toBeTruthy();
    expect(validateProductFields({ ...base, discount: d({ valueText: "0" }) }).errors.discount).toMatch(
      /more than zero/,
    );
    expect(validateProductFields({ ...base, discount: d({ valueText: "-10" }) }).errors.discount).toBeTruthy();
    // Backend discount value carries at most 2 decimal places.
    expect(validateProductFields({ ...base, discount: d({ valueText: "20.555" }) }).errors.discount).toMatch(/2 decimal/);
    expect(validateProductFields({ ...base, discount: d({ valueText: "20.55" }) }).errors).toEqual({});
    expect(validateProductFields({ ...base, discount: d({ valueText: "101" }) }).errors.discount).toMatch(
      /100%/,
    );
    const okPct = validateProductFields({ ...base, discount: d({ valueText: "100" }) });
    expect(okPct.errors).toEqual({});
    expect(okPct.discountValue).toBe(100);
    const okFixed = validateProductFields({
      ...base,
      discount: d({ type: "FixedAmount", valueText: "100" }),
    });
    expect(okFixed.errors).toEqual({});
    expect(okFixed.discountValue).toBe(100);
    // Disabled discount never blocks, whatever was typed before.
    expect(
      validateProductFields({ ...base, discount: { enabled: false, type: null, valueText: "999" } })
        .errors,
    ).toEqual({});
  });
});

describe("discount preview + badge", () => {
  it("preview clamps at zero and rounds to paisa", () => {
    expect(
      discountedPreview(450, { enabled: true, type: "Percentage", valueText: "20" }),
    ).toBe(360);
    expect(
      discountedPreview(450, { enabled: true, type: "FixedAmount", valueText: "500" }),
    ).toBe(0);
    expect(discountedPreview(null, { enabled: true, type: "Percentage", valueText: "20" })).toBeNull();
    expect(discountedPreview(450, { ...NO_DISCOUNT })).toBeNull();
  });

  it("badge only from real enabled data", () => {
    expect(discountBadgeLabel({ discountEnabled: true, discountType: "Percentage", discountValue: 20 })).toBe("-20%");
    expect(
      discountBadgeLabel({ discountEnabled: true, discountType: "FixedAmount", discountValue: 100 }, "PKR"),
    ).toBe("-Rs 100");
    expect(discountBadgeLabel({ discountEnabled: false, discountType: "Percentage", discountValue: 20 })).toBeNull();
    expect(discountBadgeLabel(null)).toBeNull();
  });

  it("DiscountFields shows live preview and the Put-live note", () => {
    render(
      <DiscountFields
        idPrefix="t"
        draft={{ enabled: true, type: "Percentage", valueText: "20" }}
        onChange={vi.fn()}
        usualPrice={450}
        currency="PKR"
      />,
    );
    expect(screen.getByText(/customers pay/)).toHaveTextContent(/360/);
    expect(screen.getByText(/Customers see discount after you Put live/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "% off" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Rs off" })).toBeTruthy();
  });
});

describe("DeleteProductDialog", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.listMenusContainingProduct.mockResolvedValue([]);
  });

  it("names the food and consequences; confirm deletes and reports", async () => {
    state.deleteProduct.mockResolvedValue({});
    const onDone = vi.fn();
    const onClose = vi.fn();
    render(
      <DeleteProductDialog
        product={{ id: "p1", name: "Burger", isActive: true }}
        onClose={onClose}
        onDone={onDone}
      />,
    );
    expect(screen.getByText(/removed from your menus, with its sizes and add-ons/)).toBeTruthy();
    expect(screen.getByText(/cannot be undone/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Yes, delete it" }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(state.deleteProduct).toHaveBeenCalledWith("p1");
    expect(onDone.mock.calls[0]?.[0]).toMatchObject({ kind: "deleted", isError: false });
    expect(onClose).toHaveBeenCalled();
  });

  it("409 product_has_orders offers Turn off product in the same dialog", async () => {
    state.deleteProduct.mockRejectedValue({ code: "catalog.product_has_orders", status: 409 });
    state.deactivateProduct.mockResolvedValue({});
    const onDone = vi.fn();
    render(
      <DeleteProductDialog
        product={{ id: "p1", name: "Burger", isActive: true }}
        onClose={vi.fn()}
        onDone={onDone}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Yes, delete it" }));
    expect(await screen.findByText(/was ordered before, so it cannot be deleted/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Turn off product" }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(state.deactivateProduct).toHaveBeenCalledWith("p1");
    expect(onDone.mock.calls[0]?.[0]).toMatchObject({ kind: "turnedOff", isError: false });
  });

  it("other failures stay in the dialog with an honest message", async () => {
    state.deleteProduct.mockRejectedValue(new Error("down"));
    const onDone = vi.fn();
    render(
      <DeleteProductDialog
        product={{ id: "p1", name: "Burger", isActive: true }}
        onClose={vi.fn()}
        onDone={onDone}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Yes, delete it" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/Something went wrong/);
    expect(onDone).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Yes, delete it" })).toBeTruthy();
  });
});

describe("DescriptionField (optional, count, short guidance)", () => {
  it("labels optional, shows count /50 and 2-line guidance; empty is fine", () => {
    render(<DescriptionField id="d1" value="" onChange={vi.fn()} />);
    expect(screen.getByText(/Description/)).toHaveTextContent(/optional/);
    expect(screen.getByText("0 / 100")).toBeTruthy();
    expect(screen.getByText(/first 2 lines on the card/)).toBeTruthy();
    expect(validateProductFields({ ...base, description: "" }).errors).toEqual({});
    expect(CATALOG_LIMITS.description).toBe(100);
    expect(CATALOG_LIMITS.placementDescription).toBe(100);
    expect(
      validateProductFields({ ...base, description: "x".repeat(101) }).errors.description,
    ).toMatch(/100 characters/);
    expect(validateProductFields({ ...base, description: "x".repeat(100) }).errors).toEqual({});
  });
});
