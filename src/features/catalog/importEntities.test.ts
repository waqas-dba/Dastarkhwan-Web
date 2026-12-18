import { describe, expect, it } from "vitest";
import {
  entityRowSummary,
  guessImportMapping,
  IMPORT_TEMPLATES,
  mapEntityImportRows,
  mapImportRows,
  type ImportSourceRow,
} from "./importLogic";

const row = (sheetName: string, cells: Record<string, string>): ImportSourceRow => ({
  sheetName,
  cells,
  formulaHeaders: [],
});

describe("universal importer entity sheets (CTO-02)", () => {
  const headers = [
    "Group", "Food name", "Price", "Order", "Show", "Extras group", "Choice",
    "Extra price", "Required", "Choose at least", "Choose at most",
    "Deal name", "Foods inside", "Discount type", "Discount value",
    "Discount on", "Branch", "Branch price", "Sold here",
  ];
  const sourceRows = [
    row("Foods", { Group: "Burgers", "Food name": "Chicken Burger", Price: "450" }),
    row("Categories", { Group: "Deals", Order: "5", Show: "Yes" }),
    row("Extras", {
      "Extras group": "Extras", Choice: "Extra cheese", "Extra price": "50",
      Required: "No", "Choose at least": "0", "Choose at most": "3",
    }),
    row("Extras", { "Extras group": "Extras", Choice: "Extra sauce", "Extra price": "30" }),
    row("Assignments", { "Extras group": "Extras", "Food name": "Chicken Burger" }),
    row("Deals", {
      "Deal name": "Burger Deal", Group: "Deals", Price: "799",
      "Foods inside": "1 x Chicken Burger; 2 x Fries",
    }),
    row("Discounts", {
      "Food name": "Chicken Burger", "Discount type": "Percent",
      "Discount value": "10", "Discount on": "Yes",
    }),
    row("Branch prices", {
      "Food name": "Chicken Burger", Branch: "Main Branch",
      "Branch price": "499", "Sold here": "Yes",
    }),
  ];

  it("maps every entity sheet and leaves food rows to the food mapping", () => {
    const entities = mapEntityImportRows(headers, sourceRows);
    expect(entities.counts).toEqual({
      Category: 1, AddOnGroup: 1, AddOnAssignment: 1,
      Deal: 1, Discount: 1, BranchOverride: 1,
    });
    const group = entities.rows.find((r) => r.entityKind === "AddOnGroup");
    expect(group?.modifierGroups?.[0]?.modifiers.map((m) => m.name)).toEqual([
      "Extra cheese", "Extra sauce",
    ]);
    const deal = entities.rows.find((r) => r.entityKind === "Deal");
    expect(deal?.entity?.components).toEqual([
      { productName: "Chicken Burger", quantity: 1 },
      { productName: "Fries", quantity: 2 },
    ]);
    const branch = entities.rows.find((r) => r.entityKind === "BranchOverride");
    expect(branch?.price).toBe(499);
    expect(branch?.entity?.branchName).toBe("Main Branch");

    const foods = mapImportRows(headers, sourceRows, guessImportMapping(headers));
    expect(foods.rows.map((r) => r.productName)).toEqual(["Chicken Burger"]);
  });

  it("reads a Type column on a single sheet", () => {
    const typeHeaders = ["Type", "Food name", "Group", "Price", "Foods inside"];
    const entities = mapEntityImportRows(typeHeaders, [
      row("Sheet1", {
        Type: "Deal", "Food name": "Burger Deal", Group: "Deals",
        Price: "799", "Foods inside": "2 x Fries",
      }),
      row("Sheet1", { Type: "Food", "Food name": "Fries", Group: "Sides", Price: "150" }),
    ]);
    expect(entities.rows).toHaveLength(1);
    expect(entities.rows[0]?.entityKind).toBe("Deal");
  });

  it("discount columns on a food row ride the product payload, not a Discount row", () => {
    const discountHeaders = ["Group", "Food name", "Price", "Discount type", "Discount value"];
    const foods = mapImportRows(
      discountHeaders,
      [row("Foods", {
        Group: "Burgers", "Food name": "Chicken Burger", Price: "450",
        "Discount type": "Percent", "Discount value": "10",
      })],
      guessImportMapping(discountHeaders),
    );
    expect(foods.rows[0]?.entityKind).toBeUndefined();
    expect(foods.rows[0]?.entity?.discountValue).toBe(10);
  });

  it("templates cover every kind and summaries read plainly", () => {
    expect(IMPORT_TEMPLATES.map((t) => t.kind)).toEqual([
      "Product", "Category", "AddOnGroup", "AddOnAssignment",
      "Deal", "Discount", "BranchOverride",
    ]);
    expect(entityRowSummary({
      entityKind: "Deal", productName: "Burger Deal", sectionName: "Deals",
      entity: { components: [{ productName: "Fries", quantity: 2 }] },
    })).toContain("2 x Fries");
    expect(entityRowSummary({
      entityKind: "BranchOverride", productName: "Fries", price: null,
      entity: { branchName: "Main Branch", isAvailable: false },
    })).toContain("not sold there");
  });
});
