import { beforeEach, describe, expect, it } from "vitest";
import {
  areasOf,
  branchesFor,
  citiesOf,
  loadLocation,
  saveLocation,
  validateLocation,
} from "./location";
import type { PublicBranch } from "./types";

const branch = (over: Partial<PublicBranch>): PublicBranch => ({
  name: "Main",
  code: "main",
  address: { city: "Mirpur", locality: "Cantt" },
  channels: { dineIn: false, takeaway: true, whatsAppOrdering: false, delivery: true },
  ...over,
});

const branches = [
  branch({}),
  branch({
    name: "City Centre",
    code: "city",
    address: { city: "Mirpur", locality: "Allama Iqbal Road" },
    channels: { dineIn: false, takeaway: true, whatsAppOrdering: false, delivery: false },
  }),
  branch({ name: "Kotli Road", code: "kotli", address: { city: "Kotli", locality: "Bypass" } }),
];

describe("location options come only from real branch data", () => {
  it("cities and areas are derived, deduplicated, never invented", () => {
    expect(citiesOf(branches)).toEqual(["Mirpur", "Kotli"]);
    expect(areasOf(branches, "Mirpur")).toEqual(["Cantt", "Allama Iqbal Road"]);
    expect(areasOf(branches, null)).toEqual(["Cantt", "Allama Iqbal Road", "Bypass"]);
    expect(citiesOf([branch({ address: null })])).toEqual([]);
  });

  it("branch candidates respect method, city and area", () => {
    expect(branchesFor(branches, "delivery", "Mirpur", null).map((b) => b.code)).toEqual(["main"]);
    expect(branchesFor(branches, "pickup", "Mirpur", null).map((b) => b.code)).toEqual([
      "main",
      "city",
    ]);
    expect(branchesFor(branches, "pickup", null, "Bypass").map((b) => b.code)).toEqual(["kotli"]);
  });
});

describe("saved location persistence + revalidation", () => {
  beforeEach(() => localStorage.clear());

  it("round-trips per shop and rejects junk", () => {
    saveLocation("shop-a", { method: "delivery", branchCode: "main", city: "Mirpur", area: "Cantt" });
    expect(loadLocation("shop-a")?.branchCode).toBe("main");
    expect(loadLocation("shop-b")).toBeNull();
    localStorage.setItem("dk.location.shop-c", "{broken");
    expect(loadLocation("shop-c")).toBeNull();
  });

  it("a vanished branch or lost method is invalid with a plain reason", () => {
    const gone = validateLocation(
      { method: "delivery", branchCode: "gone", city: null, area: null },
      branches,
    );
    expect(gone.valid).toBe(false);
    if (!gone.valid) expect(gone.reason).toContain("no longer available");

    const lost = validateLocation(
      { method: "delivery", branchCode: "city", city: "Mirpur", area: null },
      branches,
    );
    expect(lost.valid).toBe(false);
    if (!lost.valid) expect(lost.reason).toContain("no longer offers delivery");

    const ok = validateLocation(
      { method: "pickup", branchCode: "city", city: "Mirpur", area: null },
      branches,
    );
    expect(ok.valid).toBe(true);
  });
});
