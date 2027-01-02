import { describe, expect, it } from "vitest";
import { fitDealItems } from "./dealFit";

const many = Array.from({ length: 30 }, (_, i) => ({ name: `Item number ${i + 1}`, quantity: 2 }));

describe("fitDealItems (v7: items while they fit, then View deal)", () => {
  it("small deal: all items, no truncation", () => {
    const r = fitDealItems([{ name: "Burger", quantity: 2 }, { name: "Fries", quantity: 1 }], 320);
    expect(r.shown).toEqual(["Burger ×2", "Fries ×1"]);
    expect(r.truncated).toBe(false);
    expect(r.totalItems).toBe(3);
  });
  it("large deal desktop shows more than phone, both truncate", () => {
    const desktop = fitDealItems(many, 380);
    const phone = fitDealItems(many, 170);
    expect(desktop.truncated).toBe(true);
    expect(phone.truncated).toBe(true);
    expect(desktop.shown.length).toBeGreaterThan(phone.shown.length);
    expect(phone.shown.length).toBeGreaterThanOrEqual(1);
    expect(desktop.totalItems).toBe(60);
  });
  it("single over-long item truncates and flags View deal", () => {
    const r = fitDealItems([{ name: "Very long named family platter with everything included today", quantity: 1 }], 170);
    expect(r.truncated).toBe(true);
    expect(r.shown[0]).toContain("…");
  });
  it("empty components", () => {
    expect(fitDealItems(null, 300)).toEqual({ shown: [], truncated: false, totalItems: 0 });
  });
});
