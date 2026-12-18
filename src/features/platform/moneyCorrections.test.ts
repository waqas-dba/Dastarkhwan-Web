import { describe, expect, it } from "vitest";
import { correctionKindLabel } from "./moneyCorrections";
import { paymentMethodLabel, paymentStatusLabel } from "@/features/subscription/model";

describe("money correction plain words (MVP-05)", () => {
  it("labels every correction kind in plain words", () => {
    expect(correctionKindLabel(0)).toBe("Invoice cancelled");
    expect(correctionKindLabel(1)).toBe("Payment cancelled");
    expect(correctionKindLabel(2)).toBe("Credit given");
    expect(correctionKindLabel(3)).toBe("Money handed back");
    expect(correctionKindLabel(4)).toBe("Extra payment held as credit");
    expect(correctionKindLabel(5)).toBe("Paid period extended");
    expect(correctionKindLabel("Credit")).toBe("Credit given");
    expect(correctionKindLabel(6)).toBe("Extra credit used on this bill");
    expect(correctionKindLabel("CreditRefunded")).toBe("Extra credit handed back");
    expect(correctionKindLabel(8)).toBe("Extra credit removed");
    expect(correctionKindLabel(9)).toBe("Extra credit returned to balance");
    expect(correctionKindLabel(10)).toBe("Extra credit taken back");
  });

  it("labels voided payments and credit method", () => {
    expect(paymentStatusLabel(5)).toBe("Cancelled by platform");
    expect(paymentStatusLabel("Voided")).toBe("Cancelled by platform");
    expect(paymentMethodLabel("Credit")).toBe("Credit given by platform");
  });
});
