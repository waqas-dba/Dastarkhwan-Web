/**
 * B7 (UX-018) guided Finish + pay-whole-table orchestration.
 *
 * Contract evidence (checked against the backend in this tree — no new
 * endpoint is needed, and no state machine changes):
 *  - Hand over: POST /orders/{id}/fulfillment {targetStatus:1}, only
 *    from Ready, non-delivery (OrderService.AdvanceFulfillmentAsync).
 *  - Counter/dine-in cash: POST /orders/{id}/payments, cash only, the
 *    FULL outstanding balance (partial payments are refused), idempotent
 *    per key (OrderService.RecordPaymentAsync). Delivery orders are
 *    refused here — their cash goes through COD collect.
 *  - COD cash: POST /payments/cod/orders/{id}/collect, exact amount,
 *    idempotent per key (Payments module, D-149).
 *  - Delivered: POST /delivery/orders/{id}/transition {targetStatus:4},
 *    only from Dispatched, and refused until COD is collected
 *    (delivery.cod_not_collected).
 *  - Complete: POST /orders/{id}/transition {targetStatus:4}, refused
 *    before fulfilment is finished and, for delivery, before COD is
 *    collected (orders.cod_not_collected).
 *  - Table close: POST /orders/table-sessions/{id}/close, refused while
 *    any order is unfinished or a Completed order is unsettled
 *    (orders.session_not_settled). Payments stay per order — there is
 *    deliberately no session-level payment in the backend.
 *
 * So Finish / pay-whole-table is UI orchestration over those existing
 * per-order steps, run in the only order the server accepts. It is NOT
 * atomic and never claims to be: every step reports its own result, a
 * failure stops that order (later orders on a table still settle), and
 * money is only counted when its collect/record step succeeded.
 */

export type FinishStepId = "handed" | "paid" | "delivered" | "completed";

export interface FinishOrderLike {
  id: string;
  orderNumber: string;
  /** Backend order status name, e.g. "Ready" | "Completed". */
  statusName: string;
  /** Backend order type name, e.g. "DineIn" | "Delivery" | "Takeaway". */
  typeName: string;
  /** Backend fulfilment name, e.g. "AwaitingPickup" | "Dispatched". */
  fulfillmentName: string;
  total: number;
  amountPaid: number;
  amountRefunded: number;
  concurrencyStamp?: string | null;
}

/** Cash still to take for one order. For delivery this is the COD due
 *  (the caller merges the Payments COD row); otherwise the order's own
 *  outstanding balance, net of refunds — the exact amount the backend
 *  demands. */
export function outstandingOf(order: FinishOrderLike): number {
  return Math.max(0, order.total - order.amountPaid + order.amountRefunded);
}

export interface FinishStep {
  id: FinishStepId;
  label: string;
  /** Already true on the server — nothing to do. */
  done: boolean;
  /** Cannot be done from here yet; plain-words reason. */
  blockedReason?: string;
}

/**
 * The checklist for one order, in the order the steps run.
 * Delivery runs collect → delivered → completed because the server
 * refuses Delivered before COD collection; counter/dine-in runs
 * handed over → paid → completed.
 */
export function finishSteps(
  order: FinishOrderLike,
  cashDue: number,
  moneyLabel: (amount: number) => string,
): FinishStep[] {
  const completed = order.statusName === "Completed";
  const paidStep: FinishStep = {
    id: "paid",
    label:
      cashDue > 0
        ? order.typeName === "Delivery"
          ? `Collect ${moneyLabel(cashDue)} cash on delivery`
          : `Take ${moneyLabel(cashDue)} cash`
        : "Cash taken",
    done: cashDue <= 0,
  };
  const completedStep: FinishStep = {
    id: "completed",
    label: "Order completed",
    done: completed,
  };
  if (order.typeName === "Delivery") {
    const delivered = order.fulfillmentName === "Delivered";
    return [
      paidStep,
      {
        id: "delivered",
        label: "Delivered to the customer",
        done: delivered,
        blockedReason: delivered
          ? undefined
          : order.fulfillmentName === "Dispatched"
            ? undefined
            : order.fulfillmentName === "DeliveryFailed"
              ? "Delivery failed — send it out again from the Delivery area first."
              : "Send it out from the Delivery area first.",
      },
      completedStep,
    ];
  }
  const handed = order.fulfillmentName === "HandedOver";
  return [
    {
      id: "handed",
      label: order.typeName === "DineIn" ? "Food given to the table" : "Handed to the customer",
      done: handed || completed,
      blockedReason:
        handed || completed || order.statusName === "Ready"
          ? undefined
          : "The food must be ready before it can be handed over.",
    },
    paidStep,
    completedStep,
  ];
}

/** Change to give back, or null when no cash-given amount was written.
 *  Negative means the customer still owes that much. */
export function changeDue(cashGivenText: string, due: number): number | null {
  const text = cashGivenText.trim();
  if (!text) return null;
  const given = Number(text);
  if (!Number.isFinite(given) || given < 0) return null;
  return Math.round((given - due) * 100) / 100;
}

export interface FinishDeps {
  /** Returns the order's fresh concurrency stamp when the API sends one. */
  handOver: (order: FinishOrderLike) => Promise<string | null>;
  /** Record the full outstanding counter/dine-in cash. */
  recordPayment: (order: FinishOrderLike, amount: number) => Promise<string | null>;
  /** Collect the exact COD cash for a delivery order. */
  collectCod: (order: FinishOrderLike, amount: number) => Promise<void>;
  markDelivered: (order: FinishOrderLike) => Promise<void>;
  complete: (order: FinishOrderLike, stamp: string | null) => Promise<void>;
}

export interface FinishStepResult {
  id: FinishStepId;
  label: string;
  outcome: "done" | "already-done" | "failed" | "not-tried" | "blocked";
  detail?: string;
}

export interface FinishResult {
  orderId: string;
  orderNumber: string;
  steps: FinishStepResult[];
  /** Cash actually collected/recorded by this run (0 when none/failed). */
  cashTaken: number;
  /** True only when every step is done on the server. */
  finished: boolean;
  /** Plain-words summary naming what still needs doing, if anything. */
  summary: string;
}

const plainError = (e: unknown): string =>
  e instanceof Error && e.message ? e.message : "Something went wrong.";

/**
 * Run the remaining Finish steps for one order, in server-legal order,
 * stopping at the first failure. Already-done steps are reported, never
 * re-sent. `cashDue` must be the fresh exact amount (COD row merged for
 * delivery). The caller owns the busy guard and the refresh afterwards.
 */
export async function runFinishOrder(
  deps: FinishDeps,
  order: FinishOrderLike,
  cashDue: number,
  moneyLabel: (amount: number) => string,
): Promise<FinishResult> {
  const steps = finishSteps(order, cashDue, moneyLabel);
  const results: FinishStepResult[] = [];
  let stamp: string | null = order.concurrencyStamp ?? null;
  let cashTaken = 0;
  let stopped = false;

  for (const step of steps) {
    if (step.done) {
      results.push({ id: step.id, label: step.label, outcome: "already-done" });
      continue;
    }
    if (stopped) {
      results.push({ id: step.id, label: step.label, outcome: "not-tried" });
      continue;
    }
    if (step.blockedReason) {
      results.push({
        id: step.id,
        label: step.label,
        outcome: "blocked",
        detail: step.blockedReason,
      });
      stopped = true;
      continue;
    }
    try {
      if (step.id === "handed") stamp = (await deps.handOver(order)) ?? stamp;
      else if (step.id === "paid") {
        if (order.typeName === "Delivery") await deps.collectCod(order, cashDue);
        else stamp = (await deps.recordPayment(order, cashDue)) ?? stamp;
        cashTaken = cashDue;
      } else if (step.id === "delivered") await deps.markDelivered(order);
      else if (step.id === "completed") await deps.complete(order, stamp);
      results.push({ id: step.id, label: step.label, outcome: "done" });
    } catch (e) {
      results.push({
        id: step.id,
        label: step.label,
        outcome: "failed",
        detail: plainError(e),
      });
      stopped = true;
    }
  }

  const finished = results.every(
    (r) => r.outcome === "done" || r.outcome === "already-done",
  );
  const problem = results.find((r) => r.outcome === "failed" || r.outcome === "blocked");
  return {
    orderId: order.id,
    orderNumber: order.orderNumber,
    steps: results,
    cashTaken,
    finished,
    summary: finished
      ? `Order ${order.orderNumber} is finished${cashTaken > 0 ? ` — ${moneyLabel(cashTaken)} cash taken` : ""}.`
      : `Order ${order.orderNumber} is not finished yet: ${problem?.label ?? "a step"} ${
          problem?.outcome === "blocked" ? "cannot be done yet" : "did not work"
        }${problem?.detail ? ` — ${problem.detail}` : ""}${
          cashTaken > 0 ? ` ${moneyLabel(cashTaken)} cash was taken and is recorded.` : ""
        }`,
  };
}

/** Orders on a table that pay-whole-table may settle now, and why the
 *  others cannot. Cancelled/Rejected and Completed-and-settled orders
 *  need nothing. Orders still being made are NOT paid early: taking
 *  their cash now would leave a paid-but-unfinished order the close
 *  rule still refuses, with no honest "table paid" state. */
export type TableOrderPlan =
  | { kind: "settle"; cashDue: number }
  | { kind: "nothing"; reason: string }
  | { kind: "blocked"; reason: string };

export function planTableOrder(order: FinishOrderLike): TableOrderPlan {
  const due = outstandingOf(order);
  switch (order.statusName) {
    case "Cancelled":
    case "Rejected":
      return { kind: "nothing", reason: "cancelled — not counted" };
    case "Completed":
      return due > 0
        ? { kind: "settle", cashDue: due }
        : { kind: "nothing", reason: "already finished and paid" };
    case "Ready":
      return { kind: "settle", cashDue: due };
    case "PendingConfirmation":
      return { kind: "blocked", reason: "waiting to be accepted — finish it first" };
    case "Confirmed":
      return { kind: "blocked", reason: "accepted but not started — finish it first" };
    case "Preparing":
      return { kind: "blocked", reason: "still being prepared — finish it first" };
    default:
      return { kind: "blocked", reason: "not finished — finish it first" };
  }
}

export interface TableSettleResult {
  perOrder: FinishResult[];
  /** Orders that could not be settled, with the reason. */
  blocked: { orderId: string; orderNumber: string; reason: string }[];
  /** Total cash actually taken by this run. */
  cashTaken: number;
  /** True only when every order is settled, so the table may close. */
  allSettled: boolean;
}

/**
 * Pay-whole-table: settle each order on its own (hand over → take its
 * cash → complete), continuing past a failure so one bad order does not
 * strand the rest. This is deliberately not atomic — the result names
 * every order's outcome and the exact cash taken, and the caller closes
 * the table only when `allSettled` (the server re-checks on close).
 * `loadOrder` re-reads each order fresh (fulfilment + stamp + amounts)
 * because the session bill carries none of those.
 */
export async function settleTableOrders(
  deps: FinishDeps,
  billOrders: { orderId: string; orderNumber: string }[],
  loadOrder: (orderId: string) => Promise<FinishOrderLike>,
  moneyLabel: (amount: number) => string,
): Promise<TableSettleResult> {
  const perOrder: FinishResult[] = [];
  const blocked: TableSettleResult["blocked"] = [];
  let cashTaken = 0;

  for (const billOrder of billOrders) {
    let order: FinishOrderLike;
    try {
      order = await loadOrder(billOrder.orderId);
    } catch (e) {
      blocked.push({
        orderId: billOrder.orderId,
        orderNumber: billOrder.orderNumber,
        reason: `could not be loaded — ${plainError(e)}`,
      });
      continue;
    }
    const plan = planTableOrder(order);
    if (plan.kind === "nothing") continue;
    if (plan.kind === "blocked") {
      blocked.push({ orderId: order.id, orderNumber: order.orderNumber, reason: plan.reason });
      continue;
    }
    const result = await runFinishOrder(deps, order, plan.cashDue, moneyLabel);
    perOrder.push(result);
    cashTaken += result.cashTaken;
    if (!result.finished)
      blocked.push({
        orderId: order.id,
        orderNumber: order.orderNumber,
        reason: result.summary,
      });
  }

  return {
    perOrder,
    blocked,
    cashTaken,
    allSettled: blocked.length === 0,
  };
}
