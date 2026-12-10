import { describe, expect, it } from "vitest";
import {
  branchNameFor,
  paymentMethodLabel,
  pktCustomRange,
  pktRange,
  pktToday,
  zeroFillDaily,
  type DailyRow,
} from "./model";

describe("Pakistan-time day boundaries (R-3)", () => {
  // 2026-12-10T20:00Z is 2026-12-11 01:00 in Pakistan.
  const now = new Date("2026-12-10T20:00:00Z");
  it("today starts at Pakistan midnight, not UTC midnight", () => {
    expect(pktRange("today", now)).toEqual({
      from: "2026-12-10T19:00:00.000Z",
      to: "2026-12-11T19:00:00.000Z",
    });
    expect(pktToday(now)).toBe("2026-12-11");
  });
  it("week and month cover 7 / 30 Pakistan days ending today", () => {
    expect(pktRange("week", now).from).toBe("2026-12-04T19:00:00.000Z");
    expect(pktRange("month", now).from).toBe("2026-11-11T19:00:00.000Z");
    expect(pktRange("week", now).to).toBe("2026-12-11T19:00:00.000Z");
  });
  it("custom range is inclusive Pakistan days, capped at 366", () => {
    expect(pktCustomRange("2026-12-01", "2026-12-03")).toEqual({
      from: "2026-11-30T19:00:00.000Z",
      to: "2026-12-03T19:00:00.000Z",
    });
    expect(pktCustomRange("2026-12-03", "2026-12-01")).toBeNull();
    expect(pktCustomRange("2025-01-01", "2026-12-31")).toBeNull();
    expect(pktCustomRange("not-a-date", "2026-12-01")).toBeNull();
  });
});

describe("payment method labels (R-2)", () => {
  it("maps the enum numbers to words", () => {
    expect(paymentMethodLabel(0)).toBe("Cash");
    expect(paymentMethodLabel(1)).toBe("Bank transfer");
    expect(paymentMethodLabel("BankTransferManual")).toBe("Bank transfer");
  });
});

describe("branch name join (R-1)", () => {
  const branches = [{ id: "b1", name: "Main branch" }];
  it("joins the name from the branch list", () => {
    expect(branchNameFor("b1", branches)).toBe("Main branch");
  });
  it("falls back to a short id when the list is unavailable", () => {
    expect(branchNameFor("12345678-aaaa", undefined)).toBe("Branch 12345678");
    expect(branchNameFor("12345678-aaaa", branches)).toBe("Branch 12345678");
  });
});

describe("daily zero-fill", () => {
  const row = (date: string, salesTotal: number): DailyRow => ({
    date,
    totalOrders: 1,
    completedOrders: 1,
    salesTotal,
    collectedAmount: salesTotal,
    outstandingAmount: 0,
    currency: "PKR",
  });
  it("fills sparse UTC days across the touched range", () => {
    // Pakistan "today" range touches two UTC dates.
    const out = zeroFillDaily([row("2026-12-11", 500)], "2026-12-10T19:00:00.000Z", "2026-12-11T19:00:00.000Z");
    expect(out.map((r) => r.date)).toEqual(["2026-12-10", "2026-12-11"]);
    expect(out[0]?.salesTotal).toBe(0);
    expect(out[1]?.salesTotal).toBe(500);
  });
});
