import { describe, expect, it } from "vitest";
import { applyReviewOrder, bulkResolutionTargets, guessImportMapping, mapImportRows, moveReviewRow, parseImportPrice, removeReviewRow, type ImportSourceRow } from "./importLogic";

const row = (cells: Record<string, string>, over: Partial<ImportSourceRow> = {}): ImportSourceRow => ({
  sheetName: "Sheet1",
  cells,
  formulaHeaders: [],
  ...over,
});

describe("guessImportMapping", () => {
  it("never guesses another-language column as the food name", () => {
    const mapping = guessImportMapping(["Name in another language", "Product", "Price", "Section"]);
    expect(mapping.productName).toBe("Product");
  });
  it("never assigns one column to two fields", () => {
    const mapping = guessImportMapping(["Name", "Price"]);
    const used = Object.values(mapping).filter(Boolean);
    expect(new Set(used).size).toBe(used.length);
  });
});

describe("parseImportPrice", () => {
  it("keeps negatives negative and rejects mangled numbers", () => {
    expect(parseImportPrice("-50")).toBe(-50);
    expect(parseImportPrice("1.2.3")).toBeNull();
    expect(parseImportPrice("Rs 450")).toBe(450);
    expect(parseImportPrice("1,250.50")).toBe(1250.5);
    expect(parseImportPrice("")).toBeNull();
  });
});

describe("mapImportRows", () => {
  const headers = ["Section", "Product", "Description", "Price", "Currency", "Small", "Large", "Extra cheese"];
  const mapping = guessImportMapping(headers);

  it("preserves size columns as variant candidates (our own export round-trips)", () => {
    const mapped = mapImportRows(
      headers,
      [row({ Section: "Burgers", Product: "Burger", Price: "450", Currency: "PKR", Small: "300", Large: "600" })],
      mapping,
    );
    expect(mapped.rows[0]?.variantCandidates).toEqual([
      { columnName: "Small", price: 300 },
      { columnName: "Large", price: 600 },
    ]);
    expect(mapped.variantColumns).toEqual(["Small", "Large"]);
  });

  it("names extras columns it cannot carry instead of dropping them silently", () => {
    const mapped = mapImportRows(headers, [row({ Product: "Burger", Price: "450", "Extra cheese": "50" })], mapping);
    expect(mapped.modifierColumns).toEqual(["Extra cheese"]);
    expect(mapped.rows[0]?.variantCandidates).toEqual([]);
  });

  it("flags formula prices and keeps blank-name rows for fixing", () => {
    const mapped = mapImportRows(
      headers,
      [
        row({ Product: "Burger", Price: "450" }, { formulaHeaders: ["Price"] }),
        row({ Product: "", Price: "100" }),
        row({ Product: "  ", Price: "" }),
      ],
      mapping,
    );
    expect(mapped.rows[0]?.priceIsFormula).toBe(true);
    // The name-less row with a price is kept; the fully blank row is not a row.
    expect(mapped.blankNameCount).toBe(1);
    expect(mapped.rows).toHaveLength(2);
  });

  it("reads back our own export's Modifiers JSON as extras (round-trip)", () => {
    const exportHeaders = ["Section", "Product", "Description", "Price", "Currency", "Modifiers", "Large"];
    const spec = JSON.stringify([
      {
        Name: "Extras",
        IsRequired: false,
        MinSelections: 0,
        MaxSelections: 2,
        DisplayOrder: 0,
        Modifiers: [{ Name: "Extra cheese", PriceDelta: 50, DisplayOrder: 0 }],
      },
    ]);
    const mapped = mapImportRows(
      exportHeaders,
      [row({ Section: "Burgers", Product: "Burger", Price: "450", Currency: "PKR", Modifiers: spec, Large: "600" })],
      guessImportMapping(exportHeaders),
    );
    expect(mapped.modifierColumns).toEqual([]);
    expect(mapped.modifierGroupRowCount).toBe(1);
    expect(mapped.rows[0]?.modifierGroups).toEqual([
      {
        name: "Extras",
        isRequired: false,
        minSelections: 0,
        maxSelections: 2,
        displayOrder: 0,
        modifiers: [{ name: "Extra cheese", priceDelta: 50, displayOrder: 0 }],
      },
    ]);
    expect(mapped.rows[0]?.variantCandidates).toEqual([{ columnName: "Large", price: 600 }]);
  });

  it("names an unreadable Modifiers cell instead of dropping extras silently", () => {
    const exportHeaders = ["Product", "Price", "Modifiers"];
    const mapped = mapImportRows(
      exportHeaders,
      [row({ Product: "Burger", Price: "450", Modifiers: "not json" })],
      guessImportMapping(exportHeaders),
    );
    expect(mapped.unreadableModifierRowCount).toBe(1);
    expect(mapped.rows[0]?.modifierGroups).toBeNull();
  });

  it("keeps the sheet name per row for multi-sheet files", () => {
    const mapped = mapImportRows(
      headers,
      [row({ Product: "A", Price: "1" }, { sheetName: "Breakfast" }), row({ Product: "B", Price: "2" }, { sheetName: "Dinner" })],
      mapping,
    );
    expect(mapped.rows.map((r) => r.sheetName)).toEqual(["Breakfast", "Dinner"]);
  });
});

describe("staged-review delete / reorder / bulk resolution", () => {
  const rows = [
    { id: "a", matchedProductId: "p1" },
    { id: "b", matchedProductId: null },
    { id: "c", matchedProductId: "p3" },
  ];

  it("reorder moves one step, edges are a no-op, keyboard buttons drive it", () => {
    expect(moveReviewRow(rows, "b", -1).map((r) => r.id)).toEqual(["b", "a", "c"]);
    expect(moveReviewRow(rows, "b", 1).map((r) => r.id)).toEqual(["a", "c", "b"]);
    expect(moveReviewRow(rows, "a", -1).map((r) => r.id)).toEqual(["a", "b", "c"]);
    expect(moveReviewRow(rows, "c", 1).map((r) => r.id)).toEqual(["a", "b", "c"]);
    expect(moveReviewRow(rows, "missing", 1).map((r) => r.id)).toEqual(["a", "b", "c"]);
  });

  it("delete removes exactly that row; saved order re-applies after reload", () => {
    expect(removeReviewRow(rows, "b").map((r) => r.id)).toEqual(["a", "c"]);
    expect(applyReviewOrder(rows, ["c", "a"]).map((r) => r.id)).toEqual(["c", "a", "b"]);
    expect(applyReviewOrder(rows, []).map((r) => r.id)).toEqual(["a", "b", "c"]);
  });

  it("bulk add/skip/decide applies to all; bulk update only to matched rows", () => {
    expect(bulkResolutionTargets(rows, 1).apply).toHaveLength(3);
    expect(bulkResolutionTargets(rows, 3).apply).toHaveLength(3);
    expect(bulkResolutionTargets(rows, 0).apply).toHaveLength(3);
    const update = bulkResolutionTargets(rows, 2);
    expect(update.apply.map((r) => r.id)).toEqual(["a", "c"]);
    expect(update.notApplicable.map((r) => r.id)).toEqual(["b"]);
  });
});
