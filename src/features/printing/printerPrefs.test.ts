import { beforeEach, describe, expect, it } from "vitest";
import {
  DEFAULT_PRINTER_PREFS,
  loadPrinterPrefs,
  parsePrinterPrefs,
  savePrinterPrefs,
} from "./printerPrefs";

describe("printer prefs (per-device paper widths)", () => {
  beforeEach(() => localStorage.clear());

  it("defaults to 80mm for both documents", () => {
    expect(loadPrinterPrefs()).toEqual({ receiptWidthMm: 80, kitchenWidthMm: 80 });
    expect(parsePrinterPrefs(null)).toEqual(DEFAULT_PRINTER_PREFS);
  });

  it("round-trips a saved choice per document", () => {
    savePrinterPrefs({ receiptWidthMm: 58 });
    expect(loadPrinterPrefs()).toEqual({ receiptWidthMm: 58, kitchenWidthMm: 80 });
    savePrinterPrefs({ kitchenWidthMm: 58 });
    expect(loadPrinterPrefs()).toEqual({ receiptWidthMm: 58, kitchenWidthMm: 58 });
    savePrinterPrefs({ receiptWidthMm: 80 });
    expect(loadPrinterPrefs()).toEqual({ receiptWidthMm: 80, kitchenWidthMm: 58 });
  });

  it("falls back to defaults on corrupt or foreign stored values", () => {
    expect(parsePrinterPrefs("not json")).toEqual(DEFAULT_PRINTER_PREFS);
    expect(parsePrinterPrefs('"80"')).toEqual(DEFAULT_PRINTER_PREFS);
    expect(parsePrinterPrefs('{"version":2,"receiptWidthMm":58}')).toEqual(
      DEFAULT_PRINTER_PREFS,
    );
    expect(
      parsePrinterPrefs('{"version":1,"receiptWidthMm":42,"kitchenWidthMm":"58"}'),
    ).toEqual(DEFAULT_PRINTER_PREFS);
    expect(parsePrinterPrefs('{"version":1,"receiptWidthMm":58}')).toEqual({
      receiptWidthMm: 58,
      kitchenWidthMm: 80,
    });
  });

  it("notifies same-tab listeners on save", () => {
    const seen: unknown[] = [];
    const listener = (e: Event) => seen.push((e as CustomEvent).detail);
    window.addEventListener("dk:printer-prefs-changed", listener);
    try {
      savePrinterPrefs({ kitchenWidthMm: 58 });
    } finally {
      window.removeEventListener("dk:printer-prefs-changed", listener);
    }
    expect(seen).toEqual([{ receiptWidthMm: 80, kitchenWidthMm: 58 }]);
  });
});
