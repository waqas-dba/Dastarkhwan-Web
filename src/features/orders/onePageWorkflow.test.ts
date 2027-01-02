import { describe, expect, it } from "vitest";
import {
  canAssignEarly,
  canTapStage,
  cashDueOf,
  currentStage,
  nextActionLabel,
  nowWords,
  orderOnStageTab,
  stageKeysFor,
  stageTabForLegacyGroup,
  waitingForWords,
  type StageOrderLike,
  type StagePermissions,
} from "./onePageWorkflow";

/** One-page job-owner workflow derivation (prototype
 *  prototype-order-one-page-roles.html). Mock shapes only — the
 *  server remains the authority on every tap. */

const money = (n: number) => `Rs. ${n.toLocaleString("en-PK")}`;

function order(partial: Partial<StageOrderLike>): StageOrderLike {
  return {
    status: 0,
    orderType: 2, // Delivery
    fulfillmentStatus: 2, // AwaitingDispatch
    assignedRiderUserId: null,
    total: 3730,
    amountPaid: 0,
    amountRefunded: 0,
    ...partial,
  };
}

const counter: StagePermissions = { ordersUpdate: true, kitchenUpdate: false, paymentsConfirm: true };
const kitchen: StagePermissions = { ordersUpdate: false, kitchenUpdate: true, paymentsConfirm: false };
const waiter: StagePermissions = { ordersUpdate: false, kitchenUpdate: false, paymentsConfirm: false };

describe("stage journey", () => {
  it("delivery has the assign-rider stage; pickup/table do not", () => {
    expect(stageKeysFor("Delivery")).toEqual([
      "accept", "cook", "ready", "assign", "give", "cash", "done",
    ]);
    expect(stageKeysFor("Takeaway")).toEqual([
      "accept", "cook", "ready", "give", "cash", "done",
    ]);
    expect(stageKeysFor("DineIn")).not.toContain("assign");
  });

  it("walks a delivery order stage by stage", () => {
    expect(currentStage(order({ status: 0 }))).toBe("accept");
    expect(currentStage(order({ status: 1 }))).toBe("cook");
    expect(currentStage(order({ status: 2 }))).toBe("ready");
    // Ready, no rider → assign is its own stage, never a silent skip.
    expect(currentStage(order({ status: 3 }))).toBe("assign");
    expect(currentStage(order({ status: 3, assignedRiderUserId: "r1" }))).toBe("give");
    expect(
      currentStage(order({ status: 3, fulfillmentStatus: 3, assignedRiderUserId: "r1" })),
    ).toBe("cash");
    expect(currentStage(order({ status: 4, fulfillmentStatus: 4 }))).toBe("done");
    expect(currentStage(order({ status: 5 }))).toBeNull();
    expect(currentStage(order({ status: 6 }))).toBeNull();
  });

  it("failed delivery returns to assign/give on the same page", () => {
    expect(currentStage(order({ status: 3, fulfillmentStatus: 5 }))).toBe("assign");
    expect(
      currentStage(order({ status: 3, fulfillmentStatus: 5, assignedRiderUserId: "r1" })),
    ).toBe("give");
    expect(nowWords(order({ status: 3, fulfillmentStatus: 5 }), null)).toMatch(
      /Delivery failed/,
    );
  });

  it("pickup and table go give → cash, no rider step", () => {
    const pickup = { orderType: 0, fulfillmentStatus: 0 };
    expect(currentStage(order({ ...pickup, status: 3 }))).toBe("give");
    expect(currentStage(order({ ...pickup, status: 3, fulfillmentStatus: 1 }))).toBe("cash");
    const table = { orderType: 3, fulfillmentStatus: 0 };
    expect(currentStage(order({ ...table, status: 3 }))).toBe("give");
    expect(nextActionLabel(order({ ...table, status: 3 }), null, money)).toBe(
      "Serve to table",
    );
  });

  it("assign-early is open while a delivery order cooks", () => {
    expect(canAssignEarly(order({ status: 0 }))).toBe(true);
    expect(canAssignEarly(order({ status: 2 }))).toBe(true);
    expect(canAssignEarly(order({ status: 3 }))).toBe(false);
    expect(canAssignEarly(order({ status: 1, orderType: 0 }))).toBe(false);
  });
});

describe("job-owner taps", () => {
  it("counter accepts/assigns/sends/takes cash; kitchen only cooks", () => {
    expect(canTapStage(order({ status: 0 }), counter)).toBe(true);
    expect(canTapStage(order({ status: 0 }), kitchen)).toBe(false);
    expect(canTapStage(order({ status: 1 }), kitchen)).toBe(true);
    expect(canTapStage(order({ status: 2 }), kitchen)).toBe(true);
    // Basic: counter also cooks from Orders.
    expect(canTapStage(order({ status: 1 }), counter)).toBe(true);
    expect(canTapStage(order({ status: 3 }), counter)).toBe(true); // assign
    expect(canTapStage(order({ status: 3 }), kitchen)).toBe(false);
    expect(canTapStage(order({ status: 3 }), waiter)).toBe(false);
  });

  it("cash finish needs money permission only while cash is due", () => {
    const out = order({ status: 3, fulfillmentStatus: 3, assignedRiderUserId: "r1" });
    expect(canTapStage(out, counter)).toBe(true);
    expect(
      canTapStage(out, { ordersUpdate: true, kitchenUpdate: false, paymentsConfirm: false }),
    ).toBe(false);
    // Already paid (the screenshot state): finish needs orders.update only.
    const paid = { ...out, amountPaid: 3730 };
    expect(cashDueOf(paid)).toBe(0);
    expect(
      canTapStage(paid, { ordersUpdate: true, kitchenUpdate: false, paymentsConfirm: false }),
    ).toBe(true);
    expect(nextActionLabel(paid, "Ahmed", money)).toBe("Delivered — finish order");
  });

  it("waiting-for names the owner instead of a dead button", () => {
    expect(waitingForWords(order({ status: 1 }))).toBe(
      "Waiting for Owner / Manager / Kitchen",
    );
    expect(waitingForWords(order({ status: 0 }))).toBe(
      "Waiting for Owner / Manager / Cashier",
    );
    expect(waitingForWords(order({ status: 3 }))).toBe(
      "Waiting for Owner / Manager / Cashier",
    );
  });
});

describe("next-step labels name the rider and the cash", () => {
  it("assign → send with → rider back", () => {
    expect(nextActionLabel(order({ status: 3 }), null, money)).toBe("Pick rider first");
    expect(
      nextActionLabel(order({ status: 3, assignedRiderUserId: "r1" }), "Ahmed", money),
    ).toBe("Send with Ahmed");
    expect(
      nextActionLabel(
        order({ status: 3, fulfillmentStatus: 3, assignedRiderUserId: "r1" }),
        "Ahmed",
        money,
      ),
    ).toBe("Ahmed back — cash received Rs. 3,730, finish order");
    // Name unreadable: honest label, no invented name.
    expect(
      nextActionLabel(order({ status: 3, assignedRiderUserId: "r1" }), null, money),
    ).toBe("Send out");
  });
});

describe("stage tabs", () => {
  it("assign/cash tabs narrow the Ready read by stage", () => {
    expect(orderOnStageTab(order({ status: 3 }), "assign")).toBe(true);
    expect(orderOnStageTab(order({ status: 3, assignedRiderUserId: "r1" }), "assign")).toBe(false);
    expect(
      orderOnStageTab(order({ status: 3, fulfillmentStatus: 3 }), "cash"),
    ).toBe(true);
    expect(orderOnStageTab(order({ status: 3 }), "cash")).toBe(false);
    expect(orderOnStageTab(order({ status: 0 }), "accept")).toBe(true);
    // Give out is its own tab (prototype): rider named, not yet sent.
    expect(
      orderOnStageTab(order({ status: 3, assignedRiderUserId: "r1" }), "give"),
    ).toBe(true);
    expect(orderOnStageTab(order({ status: 3 }), "give")).toBe(false);
  });

  it("legacy queue groups land on the same-work stage tab", () => {
    expect(stageTabForLegacyGroup("new")).toBe("accept");
    expect(stageTabForLegacyGroup("preparing")).toBe("cooking");
    expect(stageTabForLegacyGroup("ready")).toBe("ready");
    expect(stageTabForLegacyGroup("history")).toBe("done");
    expect(stageTabForLegacyGroup("bogus")).toBeNull();
  });
});
