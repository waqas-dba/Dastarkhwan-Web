import { describe, expect, it } from "vitest";
import {
  duplicateImportNames,
  guessImportMapping,
  mapImportRows,
  nearDuplicateSections,
  orderSourceRowsBySheet,
  parseDealComponentsCell,
} from "./importLogic";
import { coveringBranch } from "@/features/storefront/cart";
import { countRows } from "@/features/reports/model";
import { previewCardPrice } from "./menuLogic";

describe("MVP-11 import fidelity", () => {
  it("flags duplicate food names in the file", () => {
    expect(
      duplicateImportNames([
        { productName: "Burger" },
        { productName: "burger" },
        { productName: "Fries" },
        { productName: null },
      ]),
    ).toEqual([{ name: "Burger", count: 2 }]);
  });

  it("flags near-duplicate group names against existing groups", () => {
    expect(nearDuplicateSections(["Burgers", "Drinks"], ["Burger"])).toEqual([
      { fileName: "Burgers", existingName: "Burger" },
    ]);
    expect(nearDuplicateSections(["Burger"], ["Burger"])).toEqual([]);
  });

  it("keeps chosen sheets in chosen order only", () => {
    const rows = [
      { sheetName: "B", id: 1 },
      { sheetName: "A", id: 2 },
      { sheetName: "B", id: 3 },
      { sheetName: "C", id: 4 },
    ];
    expect(orderSourceRowsBySheet(rows, ["A", "B"]).map((r) => r.id)).toEqual([2, 1, 3]);
  });

  it("parses deal components in plain and JSON form", () => {
    expect(parseDealComponentsCell("2 x Burger; Fries")).toEqual([
      { productName: "Burger", quantity: 2 },
      { productName: "Fries", quantity: 1 },
    ]);
    expect(parseDealComponentsCell('[{"productName":"Burger","quantity":2}]')).toEqual([
      { productName: "Burger", quantity: 2 },
    ]);
    expect(parseDealComponentsCell("")).toBeNull();
  });

  it("maps discount and deal columns to entity payloads, not sizes", () => {
    const headers = ["Group", "Food name", "Price", "DiscountType", "DiscountValue", "DealComponents"];
    const mapping = guessImportMapping(headers);
    const mapped = mapImportRows(
      headers,
      [
        {
          sheetName: "Sheet1",
          cells: {
            Group: "Deals", "Food name": "Family Deal", Price: "1500",
            DiscountType: "", DiscountValue: "", DealComponents: "2 x Burger; Fries",
          },
          formulaHeaders: [],
        },
        {
          sheetName: "Sheet1",
          cells: {
            Group: "Burgers", "Food name": "Burger", Price: "450",
            DiscountType: "Percentage", DiscountValue: "10", DealComponents: "",
          },
          formulaHeaders: [],
        },
      ],
      mapping,
    );
    expect(mapped.rows[0]?.entityKind).toBe("Deal");
    expect(mapped.rows[0]?.entity?.components).toHaveLength(2);
    expect(mapped.rows[1]?.entityKind).toBeUndefined(); // discount rides the food row payload
    expect(mapped.rows[1]?.entity?.discountValue).toBe(10);
    expect(mapped.variantColumns).toEqual([]);
  });
});

describe("MVP-10 covering branch", () => {
  const branches = [
    { code: "main", latitude: 33.7, longitude: 73.0, deliveryRadiusKm: 2, channels: { delivery: true } },
    { code: "north", latitude: 33.8, longitude: 73.0, deliveryRadiusKm: 5, channels: { delivery: true } },
  ];
  it("offers the branch whose area covers the pin", () => {
    expect(coveringBranch(33.79, 73.0, branches, "main")?.code).toBe("north");
    expect(coveringBranch(34.5, 73.0, branches, "main")).toBeNull();
  });
});

describe("MVP-14 reports labels", () => {
  it("plain-labels status/type/channel counts in order", () => {
    expect(countRows({ Completed: 3, Cancelled: 1 }, "status")).toEqual([
      { label: "Finished", count: 3 },
      { label: "Cancelled", count: 1 },
    ]);
    expect(countRows({ Delivery: 2, DineIn: 1 }, "type")[0]?.label).toBe("Delivery");
    expect(countRows(undefined, "channel")).toEqual([]);
  });
});

describe("MVP-12 preview must-pick at a branch", () => {
  it("includes the minimum when the branch has no choice-price overrides", () => {
    const withNone = previewCardPrice({
      legPrice: 400, sized: false, atBranch: true, displayPrice: 450,
      branchChoiceOverrideCount: 0,
    });
    expect(withNone?.total).toBe(450);
    expect(withNone?.mustPickExtraAtBranch).toBe(false);
    const withOverrides = previewCardPrice({
      legPrice: 400, sized: false, atBranch: true, displayPrice: 450,
      branchChoiceOverrideCount: 3,
    });
    expect(withOverrides?.total).toBe(400);
    expect(withOverrides?.mustPickExtraAtBranch).toBe(true);
  });
});
