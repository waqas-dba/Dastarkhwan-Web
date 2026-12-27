import { describe, expect, it } from "vitest";
import { CITY_FACTS, lookupCity } from "./cities";

describe("city dataset (D4c)", () => {
  it("known AJK/PK cities map to district + province", () => {
    expect(lookupCity("Mirpur")).toEqual({ city: "Mirpur", district: "Mirpur", province: "AJK" });
    expect(lookupCity("  rawalakot ")).toMatchObject({ district: "Poonch", province: "AJK" });
    expect(lookupCity("Lahore")).toMatchObject({ district: "Lahore", province: "Punjab" });
    expect(lookupCity("Karachi")).toMatchObject({ province: "Sindh" });
    expect(lookupCity("Peshawar")).toMatchObject({ province: "Khyber Pakhtunkhwa" });
  });

  it("unknown or near-miss cities fill nothing (never a silent guess)", () => {
    expect(lookupCity("Nowhereville")).toBeNull();
    expect(lookupCity("Mirpu")).toBeNull();
    expect(lookupCity("")).toBeNull();
  });

  it("dataset stays small enough for the onboarding chunk", () => {
    expect(CITY_FACTS.length).toBeGreaterThan(50);
    expect(CITY_FACTS.length).toBeLessThan(150);
    const names = CITY_FACTS.map((f) => f.city.toLowerCase());
    expect(new Set(names).size).toBe(names.length);
  });
});
