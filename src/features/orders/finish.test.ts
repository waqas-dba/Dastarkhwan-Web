import { describe, expect, it, vi } from "vitest";
import {
  changeDue,
  finishSteps,
  planTableOrder,
  runFinishOrder,
  settleTableOrders,
  type FinishDeps,
  type FinishOrderLike,
} from "./finish";

/** B7 (UX-018): guided Finish + pay-whole-table orchestration over the
 *  existing per-order endpoints. Mock deps only — the backend state
 *  machine, COD gate and close rule are unchanged and still decide. */

const money = (n: number) => `Rs. ${n}`;
const order = (patch: Partial<FinishOrderLike> = {}): FinishOrderLike => ({
  id: "o1",
  orderNumber: "1001",
  statusName: "Ready",
  typeName: "DineIn",
  fulfillmentName: "AwaitingPickup",
  total: 1000,
  amountPaid: 0,
  amountRefunded: 0,
  concurrencyStamp: "stamp-1",
  ...patch,
});
const deps = (patch: Partial<FinishDeps> = {}): FinishDeps & { calls: string[] } => {
  const calls: string[] = [];
  return {
    calls,
    handOver: vi.fn(async () => { calls.push("handed"); return "stamp-2"; }),
    recordPayment: vi.fn(async (_o, amount) => { calls.push(`paid:${amount}`); return "stamp-3"; }),
    collectCod: vi.fn(async (_o, amount) => { calls.push(`cod:${amount}`); }),
    markDelivered: vi.fn(async () => { calls.push("delivered"); }),
    complete: vi.fn(async (_o, stamp) => { calls.push(`completed:${stamp}`); }),
    ...patch,
  };
};

describe("finishSteps", () => {
  it("dine-in checklist is handed → paid → completed", () => {
    expect(finishSteps(order(), 1000, money).map((s) => s.id)).toEqual([
      "handed", "paid", "completed",
    ]);
  });
  it("delivery checklist collects COD before delivered (server gate)", () => {
    const steps = finishSteps(
      order({ typeName: "Delivery", fulfillmentName: "Dispatched" }), 1250, money,
    );
    expect(steps.map((s) => s.id)).toEqual(["paid", "delivered", "completed"]);
    expect(steps[0]!.label).toMatch(/cash on delivery/);
  });
  it("delivery not sent out is blocked with a plain reason", () => {
    const steps = finishSteps(
      order({ typeName: "Delivery", fulfillmentName: "AwaitingDispatch" }), 1250, money,
    );
    expect(steps[1]!.blockedReason).toMatch(/Send it out/);
  });
  it("change helper: exact, over, short, unwritten", () => {
    expect(changeDue("1000", 1000)).toBe(0);
    expect(changeDue("1500", 1250)).toBe(250);
    expect(changeDue("900", 1000)).toBe(-100);
    expect(changeDue("", 1000)).toBeNull();
    expect(changeDue("abc", 1000)).toBeNull();
  });
});

describe("runFinishOrder", () => {
  it("runs handed → paid (full outstanding) → completed with fresh stamp", async () => {
    const d = deps();
    const result = await runFinishOrder(d, order({ amountPaid: 400 }), 600, money);
    expect(d.calls).toEqual(["handed", "paid:600", "completed:stamp-3"]);
    expect(result.finished).toBe(true);
    expect(result.cashTaken).toBe(600);
  });

  it("delivery collects COD before delivered and complete", async () => {
    const d = deps();
    const result = await runFinishOrder(
      d, order({ typeName: "Delivery", fulfillmentName: "Dispatched", total: 1250 }), 1250, money,
    );
    expect(d.calls).toEqual(["cod:1250", "delivered", "completed:stamp-1"]);
    expect(result.finished).toBe(true);
  });

  it("COD failure stops the run — delivered/complete never tried", async () => {
    const d = deps({
      collectCod: vi.fn(async () => { throw new Error("Collect the cash on delivery first."); }),
    });
    const result = await runFinishOrder(
      d, order({ typeName: "Delivery", fulfillmentName: "Dispatched" }), 1000, money,
    );
    expect(result.finished).toBe(false);
    expect(result.cashTaken).toBe(0);
    expect(result.steps.map((s) => s.outcome)).toEqual(["failed", "not-tried", "not-tried"]);
    expect(d.markDelivered).not.toHaveBeenCalled();
    expect(d.complete).not.toHaveBeenCalled();
  });

  it("partial failure is honest: cash taken is named, order not finished", async () => {
    const d = deps({
      complete: vi.fn(async () => { throw new Error("The order was changed by someone else."); }),
    });
    const result = await runFinishOrder(d, order(), 1000, money);
    expect(result.finished).toBe(false);
    expect(result.cashTaken).toBe(1000);
    expect(result.summary).toMatch(/not finished yet/);
    expect(result.summary).toMatch(/Rs\. 1000 cash was taken and is recorded/);
  });

  it("already-done steps are reported, never re-sent", async () => {
    const d = deps();
    const result = await runFinishOrder(
      d, order({ fulfillmentName: "HandedOver", amountPaid: 1000 }), 0, money,
    );
    expect(d.calls).toEqual(["completed:stamp-1"]);
    expect(result.steps.map((s) => s.outcome)).toEqual([
      "already-done", "already-done", "done",
    ]);
  });

  it("completed-but-unpaid settles payment only", async () => {
    const d = deps();
    const result = await runFinishOrder(
      d, order({ statusName: "Completed", fulfillmentName: "HandedOver" }), 1000, money,
    );
    expect(d.calls).toEqual(["paid:1000"]);
    expect(result.finished).toBe(true);
  });
});

describe("planTableOrder", () => {
  it("settles Ready and Completed-unpaid; skips terminal/settled", () => {
    expect(planTableOrder(order())).toEqual({ kind: "settle", cashDue: 1000 });
    expect(planTableOrder(order({ statusName: "Completed" }))).toEqual({ kind: "settle", cashDue: 1000 });
    expect(planTableOrder(order({ statusName: "Completed", amountPaid: 1000 })).kind).toBe("nothing");
    expect(planTableOrder(order({ statusName: "Cancelled" })).kind).toBe("nothing");
  });
  it("unfinished orders are blocked, never paid early", () => {
    const plan = planTableOrder(order({ statusName: "Preparing" }));
    expect(plan.kind).toBe("blocked");
    if (plan.kind === "blocked") expect(plan.reason).toMatch(/being prepared/);
  });
});

describe("settleTableOrders (pay whole table)", () => {
  const bill = [
    { orderId: "o1", orderNumber: "1001" },
    { orderId: "o2", orderNumber: "1002" },
    { orderId: "o3", orderNumber: "1003" },
  ];
  const load = (orders: Record<string, FinishOrderLike>) =>
    vi.fn(async (id: string) => orders[id]!);

  it("settles every order and reports the exact cash taken", async () => {
    const d = deps();
    const result = await settleTableOrders(d, bill.slice(0, 2), load({
      o1: order(),
      o2: order({ id: "o2", orderNumber: "1002", total: 500, fulfillmentName: "HandedOver" }),
    }), money);
    expect(result.allSettled).toBe(true);
    expect(result.cashTaken).toBe(1500);
    expect(result.blocked).toEqual([]);
  });

  it("partial failure: others still settle, failure named, not all settled", async () => {
    const d = deps({
      recordPayment: vi.fn(async (o, amount) => {
        if (o.id === "o2") throw new Error("Payment refused.");
        d.calls.push(`paid:${o.id}:${amount}`);
        return "stamp-x";
      }),
    });
    const result = await settleTableOrders(d, bill, load({
      o1: order(),
      o2: order({ id: "o2", orderNumber: "1002", total: 500 }),
      o3: order({ id: "o3", orderNumber: "1003", statusName: "Preparing", total: 300 }),
    }), money);
    expect(result.allSettled).toBe(false);
    // Only o1's cash was taken; o2 failed, o3 was never paid early.
    expect(result.cashTaken).toBe(1000);
    expect(result.perOrder.map((r) => [r.orderNumber, r.finished])).toEqual([
      ["1001", true],
      ["1002", false],
    ]);
    expect(result.blocked.map((b) => b.orderNumber)).toEqual(["1002", "1003"]);
    expect(result.blocked[1]!.reason).toMatch(/being prepared/);
  });

  it("an order that cannot be loaded blocks close, honestly", async () => {
    const d = deps();
    const result = await settleTableOrders(d, bill.slice(0, 1),
      vi.fn(async () => { throw new Error("Network down."); }), money);
    expect(result.allSettled).toBe(false);
    expect(result.cashTaken).toBe(0);
    expect(result.blocked[0]!.reason).toMatch(/could not be loaded/);
  });
});
