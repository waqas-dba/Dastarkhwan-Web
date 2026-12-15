import { describe, expect, it } from "vitest";
import { codState, codStatusName, type CodPaymentDto } from "./cod";
import { normalizeCodList } from "./api";

const row = (patch: Partial<CodPaymentDto>): CodPaymentDto => ({
  id: "c1", orderId: "o1", branchId: "b1", status: 0, expectedAmount: 600,
  collectedAmount: null, currency: "PKR", collectedByUserId: null,
  collectedAtUtc: null, failureReason: null, createdAtUtc: "2026-12-12T08:00:00Z",
  updatedAtUtc: null, concurrencyStamp: "s1", isSynthetic: false, ...patch,
});

describe("codState", () => {
  it("derives due incl. fee from totals when the COD row is not read yet", () => {
    const s = codState({ total: 600, deliveryCharge: 150, amountPaid: 0, amountRefunded: 0 });
    expect(s).toMatchObject({ due: 600, collected: 0, status: "due" });
  });
  it("Pending COD row: due is the exact expected amount", () => {
    const s = codState({ total: 600 }, row({}));
    expect(s).toMatchObject({ due: 600, collected: 0, status: "due" });
  });
  it("Collected COD row (numeric status) wins over stale order totals", () => {
    const s = codState(
      { total: 600, amountPaid: 0, payments: [{ method: 0, amount: 600, createdAtUtc: "2026-12-12T10:00:00Z", collectedByName: "Ali" }] },
      row({ status: 1, collectedAmount: 600, collectedByUserId: "u9", collectedAtUtc: "2026-12-12T10:00:00Z" }),
    );
    expect(s).toMatchObject({ due: 0, collected: 600, status: "collected", collectedByName: "Ali", collectedByUserId: "u9" });
  });
  it("Failed COD row can still be collected; Cancelled owes nothing", () => {
    expect(codState({ total: 600 }, row({ status: "Failed", failureReason: "No cash" })))
      .toMatchObject({ due: 600, status: "failed", failureReason: "No cash" });
    expect(codState({ total: 600 }, row({ status: 3 })))
      .toMatchObject({ due: 0, status: "cancelled" });
  });
  it("codStatusName reads numeric and named statuses only", () => {
    expect(codStatusName(0)).toBe("Pending");
    expect(codStatusName("Collected")).toBe("Collected");
    expect(codStatusName(9)).toBeNull();
    expect(codStatusName("whatever")).toBeNull();
  });
});

describe("normalizeCodList (truncation headers)", () => {
  it("surfaces X-Cod-List-Total / X-Cod-List-Truncated", () => {
    const headers = new Headers({
      "X-Cod-List-Total": "250",
      "X-Cod-List-Truncated": "true",
    });
    const list = normalizeCodList([row({})], headers);
    expect(list.items).toHaveLength(1);
    expect(list.total).toBe(250);
    expect(list.truncated).toBe(true);
  });
  it("no headers = everything shown, nothing truncated", () => {
    const list = normalizeCodList([row({})]);
    expect(list).toMatchObject({ total: 1, truncated: false });
  });
});
