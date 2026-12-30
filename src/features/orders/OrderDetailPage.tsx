import { useRef, useState } from "react";
import { PERM } from "@/lib/permissions";
import { Link, useLocation, useParams } from "react-router-dom";
import { originState, readOrigin, resolveBack } from "@/lib/navigation/origin";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Check, MessageCircle, Phone, Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SkeletonPage } from "@/components/ui/misc";
import { ConfirmDialog, Field, PageHeader, ErrorState, SuccessNote, problemMessage, SectionCard } from "@/components/shared";
import { Dialog } from "@/components/ui/dialog";
import { FulfillmentBadge, OrderStatusBadge, PaymentStatusBadge, orderStatusName } from "@/components/shared/StatusBadge";
import {
  dineInTableLabel,
  dineInVerificationOutcomeLabel,
  dineInVerificationPolicyLabel,
  fulfillmentLabel,
  orderChannelLabel,
  orderTypeLabel,
  paymentStatusLabel,
} from "./model";
import { formatDateTime, pkr } from "@/lib/format";
import { enumName } from "@/lib/utils";
import { FULFILLMENT_STATUS, ORDER_STATUS, ORDER_TYPE, PAYMENT_INTENT } from "@/lib/enums";
import { newIdempotencyKey } from "@/lib/idempotency";
import { usePermissions } from "@/lib/auth/useSession";
import { ordersApi } from "./api";
import { DealComponentsLine } from "./DealComponents";
import { AcceptedTermsEvidence } from "./AcceptedTermsEvidence";
import SuspiciousPanel from "./SuspiciousPanel";
import { codState, codStatusName } from "./cod";
import { PaymentForm } from "./PaymentForm";
import { AmendOrder } from "./AmendOrder";
import {
  CANCEL_REASONS,
  REFUSE_REASONS,
  ReasonPicker,
  composeReason,
  reasonReady,
} from "./ReasonPicker";
import { hasUsableWhatsAppNumber, openStaffWhatsApp } from "@/lib/whatsapp";
import { deliveryApi } from "@/features/delivery/api";
import { OrderPrintButtons } from "@/features/printing/PrintActions";
import {
  changeDue,
  finishSteps,
  outstandingOf,
  runFinishOrder,
  type FinishOrderLike,
  type FinishStepResult,
} from "./finish";

interface NextAction {
  to: number;
  label: string;
  /** Plain-words result shown after the step worked (replaces a bare "Done."). */
  done: string;
  danger?: boolean;
  /** The backend needs a written reason for this step. */
  reason?: boolean;
}

/** The legal next steps, mirroring the backend's transition table (display
 *  only — the server decides and refuses anything illegal). */
const NEXT: Record<string, NextAction[]> = {
  PendingConfirmation: [
    { to: 1, label: "Accept order", done: "Order accepted." },
    { to: 5, label: "Refuse order", done: "Order refused.", danger: true, reason: true },
    // Cancel from Pending is legal and needs no reason (backend table).
    { to: 6, label: "Cancel order", done: "Order cancelled.", danger: true },
  ],
  Confirmed: [
    { to: 2, label: "Start preparing", done: "Preparing started." },
    { to: 6, label: "Cancel order", done: "Order cancelled.", danger: true, reason: true },
  ],
  Preparing: [
    { to: 3, label: "Food is ready", done: "Marked as ready." },
    { to: 6, label: "Cancel order", done: "Order cancelled.", danger: true, reason: true },
  ],
  Ready: [
    { to: 4, label: "Complete order", done: "Order completed." },
    { to: 6, label: "Cancel order", done: "Order cancelled.", danger: true, reason: true },
  ],
  Completed: [],
  Rejected: [],
  Cancelled: [],
};

/** One plain sentence under "What to do now" so the person knows where the
 *  order stands before they read any button. */
const STATUS_HINT: Record<string, string> = {
  PendingConfirmation: "This order is waiting for your answer.",
  Confirmed: "You accepted this order. Start preparing when you are ready.",
  Preparing: "The food is being prepared.",
  Ready: "The food is ready.",
};

/** Cash-not-collected reasons a person can tap instead of typing. The
 *  backend takes a free-text reason (required, ≤500 chars); the tapped
 *  words are sent exactly as written, or their own under "Other". */
const COD_FAIL_REASONS = [
  "Customer had no cash",
  "Customer refused to pay",
  "Customer was not there",
  "Customer asked to pay later",
] as const;
const COD_FAIL_OTHER = "Other — write the reason";

/** A phone number safe to put in a tel: link, or null when it is too short to
 *  be a real number. */
function dialablePhone(phone: string | null | undefined): string | null {
  const cleaned = (phone ?? "").replace(/[^\d+]/g, "");
  return cleaned.replace(/\D/g, "").length >= 7 ? cleaned : null;
}

export default function OrderDetailPage() {
  const { id = "" } = useParams();
  const location = useLocation();
  const queryClient = useQueryClient();
  const { canInBranch } = usePermissions();
  const order = useQuery({ queryKey: ["orders", id], queryFn: () => ordersApi.get(id) });
  // Cash state lives in Payments, not on the order DTO.
  const codQuery = useQuery({
    queryKey: ["payments", "cod", "order", id],
    queryFn: () => ordersApi.getCod(id),
    enabled: !!order.data && enumName(order.data.orderType, ORDER_TYPE) === "Delivery",
    retry: false,
  });
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [pendingAction, setPendingAction] = useState<NextAction | null>(null);
  const [reasonChoice, setReasonChoice] = useState("");
  const [reasonNote, setReasonNote] = useState("");
  const [pendingRefund, setPendingRefund] = useState<{ method: number; reference: string | null; amount: number } | null>(null);
  // UX-017: ONE busy state for every transition/collect action on this
  // page. While any request is in flight all of them are disabled, and
  // the ref guard ignores a second tap that lands before React
  // re-renders — a double-tap does nothing, so it can never turn a
  // success into an error message.
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [waBusy, setWaBusy] = useState(false);
  const [codFailOpen, setCodFailOpen] = useState(false);
  const [codFailChoice, setCodFailChoice] = useState("");
  const [codFailText, setCodFailText] = useState("");
  // The COD dialog owns its error: a stale page error must not appear
  // inside it, and a COD error must not linger on the page (R2-FE-06).
  const [codFailError, setCodFailError] = useState<string | null>(null);
  const [cashGiven, setCashGiven] = useState("");
  const [finishResults, setFinishResults] = useState<FinishStepResult[] | null>(null);
  const paymentKey = useRef<string>(newIdempotencyKey());
  const refundKey = useRef<string>(newIdempotencyKey());

  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: ["orders", id] });
    await queryClient.invalidateQueries({ queryKey: ["orders", "list"] });
    await queryClient.invalidateQueries({ queryKey: ["payments", "cod"] });
  };
  /** Runs fn under the single busy guard; a call made while busy is
   *  ignored entirely (returns false, touches no message state). Busy
   *  is held across the refresh too, so no action can fire against the
   *  stale stamp still on screen. */
  const runBusy = async (fn: () => Promise<void>): Promise<boolean> => {
    if (busyRef.current) return false;
    busyRef.current = true;
    setBusy(true);
    try {
      await fn();
      return true;
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };
  const run = (fn: () => Promise<unknown>, ok: string) =>
    runBusy(async () => {
      setErr(null);
      setMsg(null);
      try {
        await fn();
        setMsg(ok);
        await refresh();
      } catch (e) {
        setErr(problemMessage(e));
        // The order may have changed under us; refresh so the screen
        // tells the truth either way.
        await refresh().catch(() => undefined);
      }
    });

  if (order.isLoading) return <SkeletonPage />;
  if (order.isError || !order.data)
    return <ErrorState message={problemMessage(order.error)} onRetry={() => void order.refetch()} />;
  const o = order.data;
  const statusName = enumName(o.status, ORDER_STATUS);
  const typeName = enumName(o.orderType, ORDER_TYPE);
  const outstanding = Math.max(0, o.total - o.amountPaid + o.amountRefunded);
  // Actions gate on THIS order's branch (like money below): a deep-linked
  // order from a branch where the person holds no job must not offer
  // buttons the backend branch-guard would refuse.
  const canUpdate = canInBranch(PERM.ordersUpdate, o.branchId);
  const canKitchen = canInBranch(PERM.kitchenUpdate, o.branchId);
  // Money controls gate on THIS order's branch, not the selected one:
  // a deep-linked order from another branch must not offer collect /
  // fail / refund controls the backend branch-guard would refuse.
  const canPay = canInBranch(PERM.paymentsConfirm, o.branchId);
  const fulfillmentName = enumName(o.fulfillmentStatus, FULFILLMENT_STATUS);
  // Kitchen moves (Preparing/Ready) are open to kitchen.update via the
  // kitchen route; every other transition needs orders.update (M15).
  const actions = (NEXT[statusName] ?? []).filter(
    (a) => canUpdate || (canKitchen && (a.to === 2 || a.to === 3)),
  );
  // B7: at Ready the Finish checklist below owns Complete (handed/
  // delivered → cash → completed in one place); the danger actions stay.
  const showFinish =
    statusName === "Ready" || (statusName === "Completed" && outstanding > 0 && typeName !== "Delivery");
  const mainActions = actions.filter((a) => !a.danger && !(showFinish && a.to === 4));
  const stopActions = actions.filter((a) => a.danger);
  const terminal = ["Completed", "Rejected", "Cancelled"].includes(statusName);
  const fulfillmentDone =
    typeName === "Delivery" ? fulfillmentName === "Delivered" : fulfillmentName === "HandedOver";
  const refundable = o.amountPaid - o.amountRefunded;
  const callPhone = dialablePhone(o.customerPhone);
  const whatsAppAvailable = !!o.customerWhatsAppUrl || hasUsableWhatsAppNumber(o.customerPhone);

  const codDue =
    typeName === "Delivery" ? codState(o, codQuery.data ?? null).due : 0;
  const renderAction = (a: NextAction) => {
    // Completed needs fulfilment finished AND (delivery) COD collected.
    const completeBlocked = a.to === 4 && (!fulfillmentDone || codDue > 0);
    // Backend refuses refuse/cancel while collected money is
    // unrefunded (orders.refund_required) — do not offer a
    // button that must fail; the hint below names the step.
    const refundBlocked = (a.to === 5 || a.to === 6) && refundable > 0;
    return (
      <Button
        key={a.to}
        variant={a.danger ? "ghost" : "primary"}
        size="lg"
        className={a.danger ? "min-h-touch w-full text-danger underline-offset-4 hover:underline" : "min-h-touchxl w-full"}
        disabled={busy || completeBlocked || refundBlocked}
        onClick={() => {
          if (a.danger) {
            // Refuse and cancel always ask first; reasons are only
            // collected where the backend requires one.
            setReasonChoice("");
            setReasonNote("");
            setPendingAction(a);
          } else if (!canUpdate && canKitchen && (a.to === 2 || a.to === 3)) {
            void run(() => ordersApi.kitchenTransition(o.id, a.to, null), a.done);
          } else {
            void run(() => ordersApi.transition(o.id, a.to, null, o.concurrencyStamp), a.done);
          }
        }}
      >
        {a.label}
      </Button>
    );
  };

  // B7 guided Finish: one checklist, steps run in the only order the
  // server accepts, under the same single busy guard (A6). A failure
  // stops the run and each step reports its own result — the order is
  // never claimed finished unless every step is done on the server.
  const finishOrder: FinishOrderLike = {
    id: o.id,
    orderNumber: o.orderNumber,
    statusName,
    typeName,
    fulfillmentName,
    total: o.total,
    amountPaid: o.amountPaid,
    amountRefunded: o.amountRefunded,
    concurrencyStamp: o.concurrencyStamp,
  };
  const finishCashDue = typeName === "Delivery" ? codDue : outstandingOf(finishOrder);
  const finishChecklist = finishSteps(finishOrder, finishCashDue, pkr);
  const finishBlocked = finishChecklist.find((step) => !step.done && step.blockedReason);
  const finishNeedsUpdate = finishChecklist.some(
    (step) => !step.done && step.id !== "paid",
  );
  const finishChange = changeDue(cashGiven, finishCashDue);
  const finishDisabledReason = finishBlocked
    ? finishBlocked.blockedReason
    : finishNeedsUpdate && !canUpdate
      ? canPay && finishCashDue > 0
        ? "Your job does not include finishing orders, but you can take the cash below. A team member who can update orders finishes the rest."
        : "Your job does not include finishing orders. Ask a team member who can update orders."
      : finishCashDue > 0 && !canPay
        ? canUpdate
          ? typeName === "Delivery"
            ? "Cash still needs taking, and you do not have permission to take payments. A team member who can take payments collects the cash first — delivered and completed stay blocked until then."
            : "Cash still needs taking, and you do not have permission to take payments. You can hand the food over below; a team member who can take payments collects the cash."
          : "Cash still needs taking, and you do not have permission to take payments. Ask a team member who can take payments."
        : finishChange !== null && finishChange < 0
          ? `That is ${pkr(-finishChange)} short — the full ${pkr(finishCashDue)} must be taken before the order can finish.`
          : null;
  // Cashier regression guard: Finish needs BOTH permissions when cash
  // is due, but a person holding only one must still be able to do
  // their permitted step — it stays visible below the checklist.
  const showHandOverStep =
    showFinish && canUpdate && !canPay && finishCashDue > 0 &&
    statusName === "Ready" && fulfillmentName === "AwaitingPickup" &&
    typeName !== "Delivery";
  const showTakePaymentStep =
    showFinish && canPay && !canUpdate && finishNeedsUpdate && typeName !== "Delivery";
  const showCollectCodStep =
    showFinish && canPay && !canUpdate && typeName === "Delivery";
  const plain = async <T,>(fn: () => Promise<T>): Promise<T> => {
    try {
      return await fn();
    } catch (e) {
      throw new Error(problemMessage(e));
    }
  };
  const runFinish = () =>
    runBusy(async () => {
      setErr(null);
      setMsg(null);
      setFinishResults(null);
      const result = await runFinishOrder(
        {
          handOver: () =>
            plain(async () => (await ordersApi.fulfillment(o.id, 1)).concurrencyStamp),
          recordPayment: (_order, amount) =>
            plain(async () => {
              const detail = await ordersApi.recordPayment(o.id, {
                amount,
                method: 0,
                idempotencyKey: paymentKey.current,
                reference: null,
              });
              paymentKey.current = newIdempotencyKey();
              return detail.concurrencyStamp;
            }),
          collectCod: () =>
            plain(async () => {
              // Exact amount + stamp from a fresh COD read, as before;
              // already-collected is a done step, never a second take.
              const row = await ordersApi.getCod(o.id);
              if (codStatusName(row.status) === "Collected") return;
              await ordersApi.collectCod(
                o.id,
                codState(o, row).due,
                paymentKey.current,
                row.isSynthetic ? null : row.concurrencyStamp,
              );
              paymentKey.current = newIdempotencyKey();
            }),
          markDelivered: () => plain(async () => { await deliveryApi.transition(o.id, 4); }),
          complete: (_order, stamp) =>
            plain(async () => { await ordersApi.transition(o.id, 4, null, stamp ?? o.concurrencyStamp); }),
        },
        finishOrder,
        finishCashDue,
        pkr,
      );
      setFinishResults(result.steps);
      if (result.finished) setMsg(result.summary);
      else setErr(result.summary);
      await refresh().catch(() => undefined);
    });

  return (
    <div>
      {(() => {
        const back = resolveBack(location.state, location.pathname, { to: "/app/orders", label: "Orders" });
        return (
          <Link to={back.to} state={back.state} className="mb-2 inline-flex min-h-touch items-center gap-1 font-semibold text-brand">
            <ArrowLeft className="h-5 w-5" aria-hidden /> Back to {back.label}
          </Link>
        );
      })()}
      <PageHeader
        title={`Order ${o.orderNumber}`}
        scope={`Order branch: ${o.branchName ?? "this branch"}`}
        subtitle={`${o.customerName} · ${o.customerPhone} · ${dineInTableLabel(o) ?? orderTypeLabel(o.orderType)} · ${orderChannelLabel(o.channel)} · ${formatDateTime(o.createdAtUtc)}${o.acceptedByName ? ` · Accepted by ${o.acceptedByName}` : ""}${o.waiterName ? ` · Waiter ${o.waiterName}` : ""}`}
        action={
          <div className="flex flex-wrap items-start gap-2">
            <Link to={`/app/orders/${o.id}/receipt`} state={originState(`/app/orders/${o.id}`, "order", readOrigin(location.state))}>
              <Button variant="outline" className="min-h-touch lg:min-h-control">
                <Printer className="h-5 w-5" aria-hidden /> Bill / receipt
              </Button>
            </Link>
            {/* Thermal print actions (outline; status actions stay
                primary). Header placement keeps reprint reachable on
                finished/cancelled orders; gated on this order's
                branch policy + orders.view there. */}
            <OrderPrintButtons orderId={o.id} branchId={o.branchId} />
          </div>
        }
      />
      <div className="mb-4 flex flex-wrap gap-2">
        <OrderStatusBadge status={o.status} />
        <PaymentStatusBadge status={o.paymentStatus} />
        <FulfillmentBadge status={o.fulfillmentStatus} />
      </div>
      {dineInTableLabel(o) || dineInVerificationOutcomeLabel(o.dineInVerificationOutcome) ? (
        <SectionCard ariaLabel="Dine-in table" role="note" className="mb-4 bg-brand-soft">
          {dineInTableLabel(o) ? (
            <p className="text-lg font-extrabold text-brand-deep">{dineInTableLabel(o)}</p>
          ) : null}
          {dineInVerificationOutcomeLabel(o.dineInVerificationOutcome) ? (
            <p className="text-base font-medium text-ink">
              {dineInVerificationOutcomeLabel(o.dineInVerificationOutcome)}
              {dineInVerificationPolicyLabel(o.dineInVerificationPolicy)
                ? ` (${dineInVerificationPolicyLabel(o.dineInVerificationPolicy)})`
                : ""}
            </p>
          ) : null}
        </SectionCard>
      ) : null}
      <SuspiciousPanel order={o} canReview={canUpdate} />
      {o.discountApprovalExercised ? (
        <p className="mb-3 rounded-control bg-warning/10 px-3 py-2 text-sm font-medium text-ink" role="note">
          Large discount — approved at order time
          {o.discountApprovalThresholdPercent != null ? ` (over ${o.discountApprovalThresholdPercent}%)` : ""}.
        </p>
      ) : null}
      {msg ? <div className="mb-4"><SuccessNote>{msg}</SuccessNote></div> : null}
      {err ? <div className="mb-4"><ErrorState message={err} /></div> : null}

      <div className="grid gap-4 lg:grid-cols-3">
        {/* On a phone this wrapper disappears (display: contents) so its boxes
            join the page grid and "What to do now" / "Hand over" can sit above
            the item list (order-first). From lg up it is the right-hand
            column again. */}
        <div className="contents lg:block lg:space-y-4">
          {actions.length === 0 && !showFinish ? (
            <SectionCard ariaLabel="Next step" className="order-first mb-0">
              <h2 className="mb-1 text-base font-semibold">Next step</h2>
              <p className="text-base text-muted">
                {terminal
                  ? statusName === "Completed"
                    ? codDue > 0
                      ? "This order is completed, but cash on delivery is still to collect below."
                      : outstanding > 0
                        ? "This order is completed, but cash is still to take below."
                        : "This order is finished. Nothing more to do."
                    : refundable > 0
                      ? `This order was ${statusName === "Rejected" ? "refused" : "cancelled"}, but ${pkr(refundable)} taken for it still needs giving back below.`
                      : statusName === "Rejected"
                        ? "This order was refused. Nothing more to do."
                        : "This order was cancelled. Nothing more to do."
                  : "You can see this order, but your job does not include changing it. Ask a team member who can update orders."}
              </p>
            </SectionCard>
          ) : null}
          {actions.length > 0 && !(showFinish && mainActions.length === 0) ? (
            <SectionCard ariaLabel="Next step" className="order-first mb-0">
              <h2 className="mb-1 text-base font-semibold">Next step</h2>
              {STATUS_HINT[statusName] ? <p className="mb-3 text-sm text-muted">{STATUS_HINT[statusName]}</p> : null}
              {!canUpdate && canKitchen ? (
                <p className="mb-3 text-sm text-muted">Your job covers the kitchen steps for this order. Accepting, payment and finishing need a team member who can update orders.</p>
              ) : null}
              <div className="space-y-2" aria-busy={busy}>
                {mainActions.map(renderAction)}
                {busy ? (
                  <p className="text-base text-muted" role="status">
                    Please wait…
                  </p>
                ) : null}
                {!showFinish && statusName === "Ready" && (!fulfillmentDone || codDue > 0) && canUpdate ? (
                  <p className="text-base text-muted">
                    {typeName === "Delivery" && codDue > 0
                      ? `Collect the ${pkr(codDue)} cash on delivery first — the order cannot be completed while cash is still to collect.`
                      : typeName === "Delivery"
                        ? "Mark the order delivered in the Delivery area first, then it can be completed."
                        : "Hand the food to the customer below first, then the order can be completed."}
                  </p>
                ) : null}
                {stopActions.length > 0 ? (
                  <div className="mt-4 space-y-4 border-t border-line pt-4">
                    <p className="text-sm text-muted">Not going ahead with this order?</p>
                    {stopActions.map(renderAction)}
                  </div>
                ) : null}
                {refundable > 0 && !terminal ? (
                  <p className="text-sm text-muted">
                    Money was taken for this order ({pkr(refundable)}). Give a refund{" "}
                    {canPay ? "below" : "(ask a team member who can take payments)"}{" "}
                    before refusing or cancelling — the system will not cancel a paid order.
                  </p>
                ) : null}
              </div>
            </SectionCard>
          ) : null}


          {showFinish ? (
            <SectionCard ariaLabel="Next step — finish this order" variant="emphasis" className="order-first mb-0">
              <h2 className="mb-1 text-base font-semibold">Next step — finish this order</h2>
              <p className="mb-3 text-sm text-muted">
                {typeName === "Delivery"
                  ? "Delivery ending: collect the cash on delivery first, then mark Delivered, then Complete. Delivered and Complete stay blocked until the cash is collected."
                  : typeName === "DineIn"
                    ? `Dine-in ending: give the food to ${o.tableName ?? "the table"} and take any cash for this order, then Complete. The table bill is separate — it closes from Tables when the guests finish.`
                    : "Pickup ending: hand the food to the customer and take any cash, then Complete."}{" "}
                One place, in order. Nothing is finished until every step below is done.
              </p>
              {typeName === "DineIn" && o.tableSessionId ? (
                <p className="mb-3 text-sm">
                  <Link to={`/app/tables/sessions/${o.tableSessionId}`} state={originState(`/app/orders/${o.id}`, "order", readOrigin(location.state))} className="inline-flex min-h-touch items-center font-semibold text-brand lg:min-h-control">
                    Open {o.tableName ? `${o.tableName}'s` : "this table's"} bill
                  </Link>
                </p>
              ) : null}
              <ol className="mb-3 space-y-2" aria-label="Finish checklist">
                {finishChecklist.map((step) => {
                  const result = finishResults?.find((r) => r.id === step.id);
                  const doneNow = step.done || result?.outcome === "done" || result?.outcome === "already-done";
                  return (
                    <li key={step.id} className="flex items-start gap-2 text-base">
                      <span
                        aria-hidden
                        className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full border ${doneNow ? "border-success bg-success/10 text-success" : "border-strong text-muted"}`}
                      >
                        {doneNow ? <Check className="h-4 w-4" /> : null}
                      </span>
                      <span>
                        <span className={doneNow ? "font-medium text-muted line-through" : "font-medium text-ink"}>
                          {step.label}
                        </span>
                        {doneNow ? <span className="sr-only"> (done)</span> : null}
                        {result?.outcome === "failed" ? (
                          <span className="block text-sm font-medium text-danger" role="alert">
                            Did not work{result.detail ? `: ${result.detail}` : ""}. Fix it and tap Finish again — done steps are not repeated.
                          </span>
                        ) : result?.outcome === "blocked" || (!step.done && step.blockedReason) ? (
                          <span className="block text-sm text-muted">{result?.detail ?? step.blockedReason}</span>
                        ) : result?.outcome === "not-tried" ? (
                          <span className="block text-sm text-muted">Not tried yet.</span>
                        ) : null}
                      </span>
                    </li>
                  );
                })}
              </ol>
              {finishCashDue > 0 ? (
                <Field
                  label="Cash the customer gave (optional)"
                  htmlFor="finishCashGiven"
                  optional
                  helper={
                    finishChange === null
                      ? `Write it to see the change. Cash to take: ${pkr(finishCashDue)}.`
                      : finishChange >= 0
                        ? `Change to give back: ${pkr(finishChange)}.`
                        : `Still short by ${pkr(-finishChange)}.`
                  }
                >
                  <Input
                    id="finishCashGiven"
                    type="text"
                    inputMode="decimal"
                    min="0"
                    value={cashGiven}
                    disabled={busy}
                    onChange={(e) => setCashGiven(e.target.value)}
                    placeholder={String(finishCashDue)}
                  />
                </Field>
              ) : null}
              <Button
                size="lg"
                className="min-h-touchxl w-full"
                disabled={busy || !!finishDisabledReason}
                onClick={() => void runFinish()}
              >
                {busy ? "Please wait…" : finishCashDue > 0 ? `Finish order — take ${pkr(finishCashDue)} cash` : "Finish order"}
              </Button>
              {finishDisabledReason && !busy ? (
                <p className="mt-2 text-sm text-muted" role="note">{finishDisabledReason}</p>
              ) : null}
              {typeName === "Delivery" && finishBlocked ? (
                <Link to="/app/delivery" state={originState(`/app/orders/${o.id}`, "order", readOrigin(location.state))} className="mt-2 inline-flex min-h-touch items-center font-semibold text-brand lg:min-h-control">
                  Open Delivery
                </Link>
              ) : null}
              {mainActions.length === 0 && stopActions.length > 0 ? (
                <div className="mt-4 border-t border-line pt-3">
                  <p className="text-sm text-muted">Not going ahead with this order?</p>
                  {stopActions.map(renderAction)}
                  {refundable > 0 && !terminal ? (
                    <p className="text-sm text-muted">
                      Money was taken for this order ({pkr(refundable)}). Give a refund{" "}
                      {canPay ? "below" : "(ask a team member who can take payments)"}{" "}
                      before cancelling — the system will not cancel a paid order.
                    </p>
                  ) : null}
                </div>
              ) : null}
            </SectionCard>
          ) : null}

          {(!showFinish || showHandOverStep) &&
          canUpdate &&
          statusName === "Ready" &&
          (typeName === "Takeaway" || typeName === "WalkIn" || typeName === "DineIn") &&
          fulfillmentName === "AwaitingPickup" ? (
            <SectionCard ariaLabel="Hand over" className="order-first mb-0">
              <h2 className="mb-3 text-base font-semibold">Hand over</h2>
              <Button className="min-h-touchxl w-full" size="lg" variant="outline" disabled={busy} onClick={() => void run(() => ordersApi.fulfillment(o.id, 1), "Handed over.")}>
                Handed to customer
              </Button>
            </SectionCard>
          ) : null}

          {typeName === "Delivery" ? (
            <SectionCard ariaLabel="Delivery" className="mb-0">
              <h2 className="mb-2 text-base font-semibold">Delivery</h2>
              <p className="mb-1 text-base text-ink">
                {fulfillmentName === "AwaitingDispatch"
                  ? statusName === "Ready"
                    ? "Ready to send"
                    : statusName === "PendingConfirmation"
                      ? "Not sent yet — waiting for your answer first"
                      : terminal
                        ? "Not sent"
                        : "Not sent yet — the kitchen has not marked it ready"
                  : ({
                      Dispatched: "On its way",
                      Delivered: "Delivered",
                      DeliveryFailed: "Delivery failed",
                    }[fulfillmentName] ?? fulfillmentName)}
              </p>
              <p className="mb-3 text-sm text-muted">
                {o.riderName ? `Rider: ${o.riderName}.` : o.assignedRiderUserId ? "A rider is assigned." : "No rider yet."}
                {o.dispatchedAtUtc ? ` Sent out ${formatDateTime(o.dispatchedAtUtc)}.` : ""}
                {o.deliveredAtUtc ? ` Delivered ${formatDateTime(o.deliveredAtUtc)}.` : ""}{" "}
                Rider and delivery steps are managed in the Delivery area.
              </p>
              <Link to="/app/delivery" state={originState(`/app/orders/${o.id}`, "order", readOrigin(location.state))}>
                <Button variant="outline" className="w-full">
                  Open Delivery
                </Button>
              </Link>
            </SectionCard>
          ) : null}

          {typeName === "Delivery" && statusName !== "Cancelled" && statusName !== "Rejected" ? (
            <SectionCard ariaLabel="Cash on delivery" className="mb-0">
              <h2 className="mb-2 text-base font-semibold">Cash on delivery</h2>
              {codQuery.isError ? (
                <p className="mb-3 text-base text-muted" role="note">
                  Cash details could not be loaded, so the amounts below come from the order
                  total.{" "}
                  <button
                    type="button"
                    className="min-h-touch lg:min-h-control font-semibold text-brand underline"
                    onClick={() => void codQuery.refetch()}
                  >
                    Try again
                  </button>
                </p>
              ) : null}
              {(() => {
                const cod = codState(o, codQuery.data ?? null);
                return (
                  <>
                    <dl className="mb-3 space-y-1 text-base">
                      <div className="flex justify-between"><dt>Cash to collect</dt><dd className="font-bold">{pkr(cod.due)}</dd></div>
                      {o.deliveryCharge > 0 ? (
                        <div className="flex justify-between text-sm text-muted"><dt>Includes delivery fee</dt><dd>{pkr(o.deliveryCharge)}</dd></div>
                      ) : null}
                      <div className="flex justify-between"><dt>Collected</dt><dd>{pkr(cod.collected)}</dd></div>
                    </dl>
                    {cod.collected > 0 ? (
                      <p className="mb-3 text-sm text-muted">
                        Collected{cod.collectedByName ? ` by ${cod.collectedByName}` : ""}
                        {cod.collectedAtUtc ? ` · ${formatDateTime(cod.collectedAtUtc)}` : ""}.
                      </p>
                    ) : null}
                    {cod.status === "failed" ? (
                      <p className="mb-3 rounded-control bg-warning/10 px-3 py-2 text-sm font-medium text-ink" role="note">
                        Collecting the cash did not work{cod.failureReason ? `: ${cod.failureReason}` : ""}. You can collect it when the customer pays.
                      </p>
                    ) : null}
                    {cod.status === "cancelled" ? (
                      <p className="mb-3 text-sm font-medium text-ink">Cash on delivery cancelled — nothing to collect.</p>
                    ) : cod.due > 0 ? (
                      canPay ? (
                        <>
                        {!(showFinish && !finishBlocked && !showCollectCodStep) ? (
                        <Button
                          className="w-full"
                          disabled={busy}
                          onClick={() =>
                            void run(async () => {
                              // Exact amount + stamp from a fresh COD
                              // read; payments.confirm is checked fresh
                              // by the server on collect.
                              const row = await ordersApi.getCod(o.id);
                              if (codStatusName(row.status) !== "Collected") {
                                await ordersApi.collectCod(
                                  o.id,
                                  codState(o, row).due,
                                  paymentKey.current,
                                  row.isSynthetic ? null : row.concurrencyStamp,
                                );
                                paymentKey.current = newIdempotencyKey();
                              }
                            }, "Cash collected. Thank you.")
                          }
                        >
                          Cash collected — {pkr(cod.due)}
                        </Button>
                        ) : (
                          <p className="mb-2 text-sm text-muted">Collect it with “Next step — finish this order” above — cash first, then delivered, then completed.</p>
                        )}
                        {cod.status !== "failed" ? (
                          <Button
                            variant="outline"
                            className="mt-2 w-full"
                            disabled={busy}
                            onClick={() => {
                              setCodFailChoice("");
                              setCodFailText("");
                              setCodFailError(null);
                              setCodFailOpen(true);
                            }}
                          >
                            Cash not collected
                          </Button>
                        ) : null}
                        </>
                      ) : (
                        <p className="text-sm text-muted">You do not have permission to take payments. Ask a team member who can take payments to collect and record the cash.</p>
                      )
                    ) : (
                      <p className="text-sm font-medium text-ink">All cash collected.</p>
                    )}
                    <p className="mt-2 text-sm text-muted">Cash on delivery only — there is no card or online payment.</p>
                  </>
                );
              })()}
            </SectionCard>
          ) : null}

          {(!showFinish || showTakePaymentStep) && typeName !== "Delivery" && canPay && outstanding > 0 && statusName !== "Cancelled" && statusName !== "Rejected" ? (
            <SectionCard ariaLabel="Take payment" className="mb-0">
              <h2 className="mb-2 text-base font-semibold">Take payment</h2>
              <p className="mb-3 text-base text-muted">
                Still to collect: <bdi className="font-semibold text-ink">{pkr(outstanding)}</bdi>.
                You can take it all, or take part now and the rest later.
              </p>
              <PaymentForm
                disabled={busy}
                key={outstanding}
                amount={outstanding}
                editableAmount
                amountLabel="How much cash did you take?"
                onSubmit={(method, reference, amount) =>
                  void run(async () => {
                    await ordersApi.recordPayment(o.id, { amount, method, idempotencyKey: paymentKey.current, reference });
                    paymentKey.current = newIdempotencyKey();
                  }, "Payment recorded. Thank you.")
                }
              />
            </SectionCard>
          ) : null}

          {canPay && refundable > 0 ? (
            <SectionCard ariaLabel="Refund" className="mb-0">
              <h2 className="mb-2 text-base font-semibold">Give a refund</h2>
              <p className="mb-3 text-sm text-muted">
                You can give back part or all of the {pkr(refundable)} taken.
              </p>
              <PaymentForm
                disabled={busy}
                key={refundable}
                amount={refundable}
                editableAmount
                submitLabel="Give refund"
                onSubmit={(method, reference, amount) =>
                  setPendingRefund({ method, reference, amount })
                }
              />
              <ConfirmDialog
                open={pendingRefund !== null}
                title={pendingRefund ? `Refund ${pkr(pendingRefund.amount)}?` : "Give refund?"}
                body={
                  pendingRefund
                    ? `This records giving ${pkr(pendingRefund.amount)} back to the customer for order ${o.orderNumber}.`
                    : ""
                }
                confirmLabel="Yes, record refund"
                destructive
                busy={busy}
                onClose={() => setPendingRefund(null)}
                onConfirm={() => {
                  const req = pendingRefund;
                  setPendingRefund(null);
                  if (!req) return;
                  void run(async () => {
                    await ordersApi.refund(o.id, {
                      amount: req.amount,
                      method: req.method,
                      idempotencyKey: refundKey.current,
                      reference: req.reference,
                    });
                    refundKey.current = newIdempotencyKey();
                  }, "Refund recorded.");
                }}
              />
            </SectionCard>
          ) : null}

          <AcceptedTermsEvidence accepted={o.acceptedOrderingTerms} />

          <SectionCard ariaLabel="Other — what happened" className="mb-0">
            <h2 className="mb-3 text-base font-semibold">What happened</h2>
            <ol className="space-y-2 text-sm">
              {[...o.history].reverse().map((h) => (
                <li key={h.id} className="border-s-2 border-brand-soft ps-3">
                  <span className="font-medium">
                    {Number(h.kind ?? 0) === 1
                      ? `Delivery step: ${fulfillmentLabel(h.toFulfillmentStatus ?? "")}`
                      : orderStatusName(h.toStatus)}
                  </span>{" "}
                  <span className="text-muted">{formatDateTime(h.createdAtUtc)}</span>
                  {h.reason ? <span className="block text-muted">Reason: {h.reason}</span> : null}
                </li>
              ))}
            </ol>
            {o.payments.length > 0 ? (
              <>
                <h3 className="pt-2 font-semibold">Payments</h3>
                <ul className="space-y-1 text-sm">
                  {o.payments.map((p) => (
                    <li key={p.id}>
                      {pkr(p.amount)} — {Number(p.method) === 0 ? "Cash" : "Bank transfer"} · {paymentStatusLabel(p.status)} · {formatDateTime(p.createdAtUtc)}
                      {p.collectedByName || p.recordedByName ? ` · by ${p.collectedByName ?? p.recordedByName}` : ""}
                      {p.reference ? ` · Ref: ${p.reference}` : ""}
                    </li>
                  ))}
                </ul>
              </>
            ) : null}
          </SectionCard>
        </div>

        {canUpdate && ["PendingConfirmation", "Confirmed", "Preparing"].includes(statusName)
          && o.amountPaid - o.amountRefunded <= 0 ? (
          <div className="lg:col-span-2"><AmendOrder order={o} onDone={() => void refresh()} /></div>
        ) : null}
        <SectionCard ariaLabel="Order information" className="mb-0 lg:col-span-2">
          <h2 className="mb-3 text-base font-semibold">Order information</h2>
          <ul className="divide-y divide-line">
            {o.items.map((item) => (
              <li key={item.id} className="py-2">
                <div className="flex justify-between gap-2">
                  <span>
                    <bdi className="font-semibold">{item.quantity} ×</bdi> {item.productName}
                    {item.variantName ? <span className="text-muted"> ({item.variantName})</span> : ""}
                  </span>
                  <bdi className="font-semibold">{pkr(item.lineTotal)}</bdi>
                </div>
                <DealComponentsLine item={item} mode="contents" />
                {item.modifiers.length > 0 ? (
                  <p className="text-sm text-muted">
                    {item.modifiers.map((m) => `${m.modifierName}${m.priceDelta > 0 ? ` (+${pkr(m.priceDelta)})` : ""}`).join(", ")}
                  </p>
                ) : null}
                {item.notes ? <p className="text-sm text-muted">Customer note: {item.notes}</p> : null}
                {item.prepNotes ? <p className="text-sm text-warning">Kitchen note: {item.prepNotes}</p> : null}
              </li>
            ))}
          </ul>
          <dl className="mt-4 space-y-1 border-t border-line pt-3 text-base">
            <div className="flex justify-between"><dt>Items total</dt><dd>{pkr(o.subtotal)}</dd></div>
            {o.discountAmount > 0 ? (
              <div className="flex justify-between"><dt>Discount{o.discountReason ? ` (${o.discountReason})` : ""}</dt><dd>−{pkr(o.discountAmount)}</dd></div>
            ) : null}
            {o.taxAmount > 0 ? (
              <div className="flex justify-between"><dt>Tax ({o.taxRatePercent}%)</dt><dd>{pkr(o.taxAmount)}</dd></div>
            ) : null}
            {o.serviceChargeAmount > 0 ? (
              <div className="flex justify-between"><dt>Service charge ({o.serviceChargeRatePercent}%)</dt><dd>{pkr(o.serviceChargeAmount)}</dd></div>
            ) : null}
            {o.deliveryCharge > 0 ? (
              <div className="flex justify-between"><dt>Delivery</dt><dd>{pkr(o.deliveryCharge)}</dd></div>
            ) : null}
            <div className="flex justify-between text-base font-bold"><dt>Total</dt><dd>{pkr(o.total)}</dd></div>
            <div className="flex justify-between"><dt>Paid</dt><dd>{pkr(o.amountPaid)}</dd></div>
            {o.amountRefunded > 0 ? (
              <div className="flex justify-between"><dt>Refunded</dt><dd>{pkr(o.amountRefunded)}</dd></div>
            ) : null}
            <div className="flex justify-between font-semibold"><dt>Still to collect</dt><dd>{pkr(outstanding)}</dd></div>
          </dl>
          {o.deliveryAddress ? (
            <p className="mt-3 text-sm">
              <span className="font-semibold">Deliver to:</span> {o.deliveryAddress}
              {o.deliveryInstructions ? ` — ${o.deliveryInstructions}` : ""}
            </p>
          ) : null}
          {o.notes ? <p className="mt-2 text-sm"><span className="font-semibold">Note:</span> {o.notes}</p> : null}
          {o.paymentIntent != null ? (
            <p className="mt-2 text-sm">
              <span className="font-semibold">To pay:</span>{" "}
              {{ CashAtCounter: "cash at the counter", CashOnDelivery: "cash on delivery", ManualTransfer: "bank transfer" }[enumName(o.paymentIntent, PAYMENT_INTENT)] ?? enumName(o.paymentIntent, PAYMENT_INTENT)}
            </p>
          ) : null}
          {o.deliveryZoneName ? (
            <p className="mt-2 text-sm"><span className="font-semibold">Delivery area:</span> {o.deliveryZoneName}</p>
          ) : null}
          {o.deliveryDistanceKm != null ? (
            <p className="mt-2 text-sm"><span className="font-semibold">Delivery distance:</span> {o.deliveryDistanceKm} km</p>
          ) : null}
          {o.dispatchedAtUtc ? <p className="mt-2 text-sm">Sent out {formatDateTime(o.dispatchedAtUtc)}{o.deliveredAtUtc ? ` · delivered ${formatDateTime(o.deliveredAtUtc)}` : ""}</p> : null}
          {o.tableSessionId ? (
            <p className="mt-2 text-sm">
              <Link to={`/app/tables/sessions/${o.tableSessionId}`} state={originState(`/app/orders/${o.id}`, "order", readOrigin(location.state))} className="inline-flex min-h-touch items-center font-semibold text-brand lg:min-h-control">
                Open {o.tableName ? `${o.tableName}'s` : "this table's"} bill
              </Link>
            </p>
          ) : null}
          {callPhone || whatsAppAvailable ? (
            <div className="mt-3 flex flex-wrap gap-2">
              {callPhone ? (
                <a
                  href={`tel:${callPhone}`}
                  className="inline-flex min-h-touch items-center justify-center gap-2 rounded-control border border-strong bg-surface px-4 text-sm font-semibold text-ink hover:bg-brand-soft"
                >
                  <Phone className="h-5 w-5" aria-hidden /> Call customer
                </a>
              ) : null}
              {whatsAppAvailable ? (
                <Button
                  variant="accent"
                  disabled={waBusy}
                  onClick={() => {
                    // D-06: gate on a usable (incl. legacy 0300…) phone, not
                    // only the DTO URL; pre-open inside the tap so popup
                    // blockers cannot silently eat it; honest retry text
                    // when blocked. A person presses send in WhatsApp —
                    // nothing is sent automatically.
                    setWaBusy(true);
                    setErr(null);
                    void openStaffWhatsApp({
                      fetchLink: () => ordersApi.whatsAppLink(o.id),
                      customerPhone: o.customerPhone,
                      customerWhatsAppUrl: o.customerWhatsAppUrl,
                    })
                      .then((outcome) => {
                        if (outcome === "blocked")
                          setErr("Your browser blocked the WhatsApp window. Please allow pop-ups for this site, then tap the WhatsApp button again.");
                        else if (outcome === "failed")
                          setErr("We could not open WhatsApp for this customer. Please check the phone number and try again.");
                      })
                      .finally(() => setWaBusy(false));
                  }}
                >
                  <MessageCircle className="h-5 w-5" aria-hidden /> {waBusy ? "Opening WhatsApp…" : "Message customer on WhatsApp"}
                </Button>
              ) : null}
            </div>
          ) : null}
        </SectionCard>

      </div>

      <Dialog
        open={pendingAction !== null}
        onClose={() => {
          if (!busy) setPendingAction(null);
        }}
        title={pendingAction?.label ?? ""}
        footer={
        <div className="mt-4 flex gap-2">
          <Button
            variant="outline"
            size="lg"
            className="flex-1 min-h-touchxl"
            disabled={busy}
            onClick={() => setPendingAction(null)}
          >
            Go back
          </Button>
          <Button
            variant="destructive"
            size="lg"
            className="flex-1 min-h-touchxl"
            disabled={busy || (!!pendingAction?.reason && !reasonReady(reasonChoice, reasonNote))}
            onClick={() => {
              const action = pendingAction;
              if (!action || busy) return;
              const reason = action.reason ? composeReason(reasonChoice, reasonNote) : null;
              setPendingAction(null);
              void run(
                () => ordersApi.transition(o.id, action.to, reason, o.concurrencyStamp),
                action.done,
              );
            }}
          >
            {busy ? "Please wait…" : (pendingAction?.label ?? "Confirm")}
          </Button>
        </div>
        }
      >
        <p className="mb-3 text-base">
          {pendingAction?.to === 5
            ? "The customer will see this order as refused and it will not be cooked. Please say why — a reason is required."
            : pendingAction?.reason
              ? "This order will be cancelled. Please say why — a reason is required."
              : "This order will be cancelled, and a cancelled order cannot be changed back. Are you sure?"}
        </p>
        {pendingAction?.reason ? (
          <ReasonPicker
            reasons={pendingAction.to === 5 ? REFUSE_REASONS : CANCEL_REASONS}
            choice={reasonChoice}
            onChoice={setReasonChoice}
            note={reasonNote}
            onNote={setReasonNote}
            noteId="actionReason"
            groupLabel={pendingAction.to === 5 ? "Reason for refusing" : "Reason for cancelling"}
            disabled={busy}
          />
        ) : null}
      </Dialog>

      <Dialog
        open={codFailOpen}
        onClose={() => {
          if (!busy) setCodFailOpen(false);
        }}
        title={`Cash not collected — order ${o.orderNumber}?`}
        footer={
        <div className="mt-4 flex gap-2">
          <Button
            variant="outline"
            size="lg"
            className="flex-1 min-h-touchxl"
            disabled={busy}
            onClick={() => setCodFailOpen(false)}
          >
            Go back
          </Button>
          <Button
            variant="destructive"
            size="lg"
            className="flex-1 min-h-touchxl"
            disabled={
              busy ||
              !(codFailChoice === COD_FAIL_OTHER ? codFailText.trim() : codFailChoice)
            }
            onClick={() => {
              const reason =
                codFailChoice === COD_FAIL_OTHER ? codFailText.trim() : codFailChoice;
              if (!reason || busy) return;
              setCodFailError(null);
              setMsg(null);
              void runBusy(async () => {
                try {
                  // Fresh COD read for the stamp, like collect; a repeat
                  // fail is idempotent on the server.
                  const row = await ordersApi.getCod(o.id);
                  if (codStatusName(row.status) !== "Failed") {
                    await ordersApi.failCod(
                      o.id,
                      reason,
                      row.isSynthetic ? null : row.concurrencyStamp,
                    );
                  }
                  setMsg(
                    "Marked as cash not collected. You can collect it later when the customer pays.",
                  );
                  setCodFailOpen(false);
                  await refresh();
                } catch (e) {
                  // Stay in the dialog with the plain reason; nothing was
                  // marked, and the cash is still to collect.
                  setCodFailError(problemMessage(e));
                  await refresh().catch(() => undefined);
                }
              });
            }}
          >
            {busy ? "Please wait…" : "Cash not collected"}
          </Button>
        </div>
        }
      >
        <p className="mb-3 text-base">
          The cash for this order was not collected. Please say why — a reason is
          required. The order cannot be marked delivered or finished until the
          cash is collected, and you can still collect it later when the
          customer pays.
        </p>
        {codFailError ? (
          <p className="mb-3 rounded-control bg-danger/10 px-3 py-2 text-base font-medium text-danger" role="alert">
            {codFailError}
          </p>
        ) : null}
        <div className="space-y-2" role="group" aria-label="Reason the cash was not collected">
          {[...COD_FAIL_REASONS, COD_FAIL_OTHER].map((reason) => (
            <button
              key={reason}
              type="button"
              aria-pressed={codFailChoice === reason}
              disabled={busy}
              onClick={() => setCodFailChoice(reason)}
              className={`flex min-h-touchxl w-full items-center border px-4 text-start text-base font-medium rounded-control ${codFailChoice === reason ? "border-brand bg-brand-soft text-brand-deep" : "border-strong bg-surface text-ink"}`}
            >
              {reason}
            </button>
          ))}
        </div>
        {codFailChoice === COD_FAIL_OTHER ? (
          <div className="mt-3">
            <Field label="Write the reason" htmlFor="codFailReason">
              <Input
                id="codFailReason"
                value={codFailText}
                maxLength={500}
                disabled={busy}
                onChange={(e) => setCodFailText(e.target.value)}
                placeholder="Write the reason"
              />
            </Field>
          </div>
        ) : null}
      </Dialog>
    </div>
  );
}
