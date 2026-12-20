import { describe, expect, it } from "vitest";
import { currencyTotalsLine } from "./api";

describe("platform overview money lines (MVP-05)", () => {
  const format = (amount: number, currency: string) => `${currency} ${amount}`;

  it("shows currencies side by side, never summed", () => {
    expect(
      currencyTotalsLine(
        [
          { currency: "PKR", amount: 1500 },
          { currency: "USD", amount: 50 },
        ],
        format,
      ),
    ).toBe("PKR 1500 + USD 50");
  });

  it("empty totals read as an honest zero", () => {
    expect(currencyTotalsLine([], format)).toBe("PKR 0");
    expect(currencyTotalsLine(undefined, format)).toBe("PKR 0");
  });
});
