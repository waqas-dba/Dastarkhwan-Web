import { describe, expect, it } from "vitest";
import { money, pkr } from "./format";

describe("money display (whole rupees, else two decimals)", () => {
  it("a paisa amount shows both decimals, never one", () => {
    // The checkout screenshot defect: "Rs 1,798.5".
    expect(money(1798.5, "PKR")).toContain("1,798.50");
    expect(money(78.5, "PKR")).toContain("78.50");
    expect(money(0.1, "PKR")).toContain("0.10");
  });

  it("whole amounts stay whole — no trailing .00", () => {
    expect(money(1798, "PKR")).toContain("1,798");
    expect(money(1798, "PKR")).not.toContain(".00");
    expect(money(1570, "PKR")).not.toContain(".");
    expect(money(0, "PKR")).not.toContain(".");
    expect(pkr(450)).toContain("450");
    expect(pkr(450)).not.toContain(".00");
  });

  it("float dust around a whole amount still reads whole", () => {
    expect(money(1800.0000001, "PKR")).not.toContain(".00");
    expect(money("1798.5", "PKR")).toContain("1,798.50");
  });
});
