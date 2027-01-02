import { useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Bike, Check, Ellipsis, Phone } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ErrorState, SuccessNote, problemMessage } from "@/components/shared";
import { DetailPane } from "@/components/shared/PageTemplates";
import { FulfillmentBadge, OrderStatusBadge, PaymentStatusBadge } from "@/components/shared/StatusBadge";
import { TeamMemberPicker } from "@/components/shared/TeamMemberPicker";
import { PERM } from "@/lib/permissions";
import { useCurrentTenant, usePermissions, useTenantSession } from "@/lib/auth/useSession";
import { originState } from "@/lib/navigation/origin";
import { formatDateTime, pkr } from "@/lib/format";
import { cn } from "@/lib/utils";
import { newIdempotencyKey } from "@/lib/idempotency";
import { deliveryApi } from "@/features/delivery/api";
import { teamApi } from "@/features/team/api";
import { memberLabel } from "@/features/team/model";
import { ordersApi, type OrderSummary } from "./api";
import { codState, codStatusName } from "./cod";
import { outstandingOf, runFinishOrder, type FinishOrderLike } from "./finish";
import { dineInTableLabel, orderChannelLabel, orderTypeLabel } from "./model";
import {
  STAGE_DEFS,
  canAssignEarly,
  canAssignRider,
  canTapStage,
  cashDueOf,
  currentStage,
  fulfillmentNameOf,
  nextActionLabel,
  nowWords,
  stageKeysFor,
  statusNameOf,
  typeNameOf,
  waitingForWords,
  type StagePermissions,
} from "./onePageWorkflow";

/**
 * One-page order panel (owner-approved prototype
 * prototype-order-one-page-roles.html): the selected order's whole
 * journey on the Orders page — queue, journey, assign rider and the
 * one next tap together, no page-hopping. Each stage has one
 * job-owner; everyone else sees "Waiting for …", never a dead
 * button. Refuse / cancel / refund / print stay on the full order
 * page (manager exceptions), linked as "More".
 *
 * Every tap runs the existing endpoints in the only order the
 * server accepts; cash finish reuses runFinishOrder (collect →
 * delivered → complete, honest stop, never double-collect).
 */
export function OnePageOrderPanel({
  summary,
  planBlocked,
  here,
  onClose,
}: {
  summary: OrderSummary;
  planBlocked: boolean;
  here: string;
  onClose: () => void;
}) {
  const { can, canTenant, canInBranch } = usePermissions();
  const queryClient = useQueryClient();
  const tenant = useCurrentTenant();
  const { user } = useTenantSession();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [pick, setPick] = useState<string>("");
  const [noRiderChoice, setNoRiderChoice] = useState(false);
  const paymentKey = useRef<string>(newIdempotencyKey());

  const detail = useQuery({
    queryKey: ["orders", summary.id],
    queryFn: () => ordersApi.get(summary.id),
  });
  const o = detail.data ?? null;
  // The summary row is the fallback while detail loads, so the
  // journey never blanks; money/items sharpen when detail lands.
  const order = o ?? summary;
  const typeName = typeNameOf(order);
  const stage = currentStage(order);
  const keys = stageKeysFor(typeName);
  const perms: StagePermissions = {
    ordersUpdate: canInBranch(PERM.ordersUpdate, order.branchId),
    kitchenUpdate: canInBranch(PERM.kitchenUpdate, order.branchId),
    paymentsConfirm: canInBranch(PERM.paymentsConfirm, order.branchId),
  };
  const needsCheck = !!summary.needsSuspiciousCheck && stage === "accept";
  const mine = !planBlocked && !needsCheck && canTapStage(order, perms);
  const assignMine = !planBlocked && canAssignRider(perms);

  // Rider names + chips: branch staff first, whole-business list
  // when readable (same reads as TeamMemberPicker / Delivery board).
  // Without either, the picker still offers Me + nobody — never a
  // raw account number as a name.
  const branchStaff = useQuery({
    queryKey: ["access", "branch-staff", order.branchId],
    queryFn: () => teamApi.branchStaff(order.branchId),
    enabled: canInBranch(PERM.accessAssignmentsRead, order.branchId),
    retry: false,
  });
  const members = useQuery({
    queryKey: ["tenants", tenant?.tenantId ?? "", "members"],
    queryFn: () => teamApi.members(tenant!.tenantId),
    enabled: !!tenant?.tenantId && canTenant(PERM.tenantsMembersRead),
    retry: false,
  });
  const people =
    branchStaff.isSuccess && branchStaff.data.length > 0
      ? branchStaff.data.map((p) => ({ userId: p.userId, displayName: p.displayName, email: p.email }))
      : (members.data?.items ?? []).map((m) => ({
          userId: m.userId,
          displayName: m.displayName,
          email: m.email,
        }));
  const riderId = order.assignedRiderUserId ?? null;
  const riderName = !riderId
    ? null
    : o?.riderName?.trim()
      ? o.riderName.trim()
      : riderId === user?.id
        ? "Me"
        : (() => {
            const person = people.find((p) => p.userId === riderId);
            return person ? memberLabel(person) : null;
          })();
  const pickName = pick
    ? pick === user?.id
      ? "Me"
      : (() => {
          const person = people.find((p) => p.userId === pick);
          return person ? memberLabel(person) : null;
        })()
    : null;

  // Rider free/out state from the real delivery board (bounded
  // active set) — shown on chips only when the board read landed.
  const board = useQuery({
    queryKey: ["delivery", "board", order.branchId],
    queryFn: () => deliveryApi.board(order.branchId),
    enabled: typeName === "Delivery" && can(PERM.ordersView),
    retry: false,
  });
  const riderState = (userId: string): string | null => {
    if (!board.data) return null;
    const jobs = board.data.items.filter((i) => i.assignedRiderUserId === userId);
    const out = jobs.filter((i) => Number(i.deliveryStatus) === 3).length;
    if (out > 0) return `Out · ${out} order${out === 1 ? "" : "s"}`;
    if (jobs.length > 0) return "Assigned";
    return "Free";
  };

  const refresh = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["orders", "list"] }),
      queryClient.invalidateQueries({ queryKey: ["orders", "counts"] }),
      queryClient.invalidateQueries({ queryKey: ["orders", summary.id] }),
      queryClient.invalidateQueries({ queryKey: ["orders", "kitchen"] }),
      queryClient.invalidateQueries({ queryKey: ["delivery", "board"] }),
      queryClient.invalidateQueries({ queryKey: ["payments", "cod"] }),
      queryClient.invalidateQueries({ queryKey: ["orders", "table-sessions"] }),
    ]);
  };

  const run = async (fn: () => Promise<string>) => {
    if (busy) return;
    setBusy(true);
    setMsg(null);
    setErr(null);
    try {
      const ok = await fn();
      setMsg(ok);
      await refresh();
    } catch (e) {
      setErr(e instanceof Error && e.message ? e.message : problemMessage(e));
      // A step may have landed before the failure (cash taken, then
      // a refused step) — refresh so the panel tells the truth.
      await refresh().catch(() => undefined);
    } finally {
      setBusy(false);
    }
  };

  const plain = async <T,>(fn: () => Promise<T>): Promise<T> => {
    try {
      return await fn();
    } catch (e) {
      throw new Error(problemMessage(e));
    }
  };

  /** The one green next tap for the current stage. */
  const tapNext = () =>
    run(async () => {
      if (!stage) return "";
      if (stage === "accept" || stage === "cook" || stage === "ready") {
        const target = stage === "accept" ? 1 : stage === "cook" ? 2 : 3;
        if (!perms.ordersUpdate && perms.kitchenUpdate) {
          await plain(() => ordersApi.kitchenTransition(order.id, target, null));
        } else {
          await plain(() =>
            ordersApi.transition(order.id, target, null, o?.concurrencyStamp ?? summary.concurrencyStamp ?? undefined),
          );
        }
        return stage === "accept"
          ? `Order ${order.orderNumber} accepted. Next: kitchen starts cooking.`
          : stage === "cook"
            ? `Order ${order.orderNumber} — cooking started. Next: Food is ready.`
            : `Order ${order.orderNumber} — food is ready. ${
                typeName === "Delivery"
                  ? riderId
                    ? `Next: send it out${riderName ? ` with ${riderName}` : ""}.`
                    : "Next: assign the rider, then send."
                  : "Give it out now."
              }`;
      }
      if (stage === "assign") {
        if (!pick) {
          throw new Error(
            "Pick a rider first — tap a rider above, or choose “Send without rider”.",
          );
        }
        await plain(() => deliveryApi.assignRider(order.id, pick));
        setPick("");
        return `✓ ${pickName ?? "Rider"} assigned to order ${order.orderNumber}. Next: send it out with ${pickName ?? "the rider"}.`;
      }
      if (stage === "give") {
        if (typeName === "Delivery") {
          await plain(() => deliveryApi.transition(order.id, 3));
          return `Order ${order.orderNumber} sent out${riderName ? ` with ${riderName}` : ""}. Next: cash when ${riderName ?? "the rider"} is back.`;
        }
        await plain(() => ordersApi.fulfillment(order.id, 1));
        return typeName === "DineIn"
          ? `Order ${order.orderNumber} served to the table. Next: take the cash.`
          : `Order ${order.orderNumber} handed to the customer. Next: take the cash.`;
      }
      // Cash: one tap finishes — collect/record → delivered →
      // complete, in server order, honest stop, never double-collect.
      const fresh = await plain(() => ordersApi.get(order.id));
      const finishOrder: FinishOrderLike = {
        id: fresh.id,
        orderNumber: fresh.orderNumber,
        statusName: statusNameOf(fresh),
        typeName: typeNameOf(fresh),
        fulfillmentName: fulfillmentNameOf(fresh),
        total: fresh.total,
        amountPaid: fresh.amountPaid,
        amountRefunded: fresh.amountRefunded,
        concurrencyStamp: fresh.concurrencyStamp,
      };
      const cashDue =
        typeName === "Delivery"
          ? codState(fresh, await plain(() => ordersApi.getCod(fresh.id)).catch(() => null)).due
          : outstandingOf(finishOrder);
      const result = await runFinishOrder(
        {
          handOver: () =>
            plain(async () => (await ordersApi.fulfillment(fresh.id, 1)).concurrencyStamp),
          recordPayment: (_ord, amount) =>
            plain(async () => {
              const d = await ordersApi.recordPayment(fresh.id, {
                amount,
                method: 0,
                idempotencyKey: paymentKey.current,
                reference: null,
              });
              paymentKey.current = newIdempotencyKey();
              return d.concurrencyStamp;
            }),
          collectCod: () =>
            plain(async () => {
              const row = await ordersApi.getCod(fresh.id);
              if (codStatusName(row.status) === "Collected") return;
              await ordersApi.collectCod(
                fresh.id,
                codState(fresh, row).due,
                paymentKey.current,
                row.isSynthetic ? null : row.concurrencyStamp,
              );
              paymentKey.current = newIdempotencyKey();
            }),
          markDelivered: () =>
            plain(async () => {
              await deliveryApi.transition(fresh.id, 4);
            }),
          complete: (_ord, stamp) =>
            plain(async () => {
              await ordersApi.transition(fresh.id, 4, null, stamp ?? fresh.concurrencyStamp);
            }),
        },
        finishOrder,
        cashDue,
        pkr,
      );
      if (!result.finished) throw new Error(result.summary);
      return result.summary;
    });

  const assignEarly = () =>
    run(async () => {
      if (!pick) throw new Error("Pick a rider first — tap a rider above.");
      await plain(() => deliveryApi.assignRider(order.id, pick));
      const name = pickName ?? "Rider";
      setPick("");
      return `✓ ${name} assigned early to order ${order.orderNumber}. At Ready, tap Send with ${name}.`;
    });

  const changeRider = () =>
    run(async () => {
      await plain(() => deliveryApi.assignRider(order.id, null));
      setPick("");
      setNoRiderChoice(false);
      return `Rider cleared on order ${order.orderNumber} — pick the new rider on this page.`;
    });

  const sendWithoutRider = () =>
    run(async () => {
      await plain(() => deliveryApi.transition(order.id, 3));
      setNoRiderChoice(true);
      return `Order ${order.orderNumber} sent out without a named rider — recorded as your choice. Next: cash when it is back.`;
    });

  const showAssignPanel =
    typeName === "Delivery" &&
    (stage === "assign" || canAssignEarly(order)) &&
    assignMine;
  const due = cashDueOf(order);
  const label =
    stage === "assign" && pick
      ? `Assign ${pickName ?? "rider"}`
      : nextActionLabel(order, riderName, pkr);

  return (
    <DetailPane title={`Order ${order.orderNumber}`} onClose={onClose}>
      <p className="text-sm text-muted">
        {order.customerName} ·{" "}
        <span className="font-bold text-ink">
          {dineInTableLabel(order) ?? orderTypeLabel(order.orderType)}
        </span>{" "}
        · {orderChannelLabel(order.channel)} · {formatDateTime(order.createdAtUtc)}
        {order.branchName ? ` · ${order.branchName}` : ""}
      </p>
      {o?.customerPhone ? (
        <p className="mt-1 flex flex-wrap items-center gap-2 text-sm">
          <a
            href={`tel:${o.customerPhone}`}
            className="inline-flex min-h-touch items-center gap-1 font-semibold text-brand underline lg:min-h-control"
          >
            <Phone className="h-4 w-4" aria-hidden /> {o.customerPhone}
          </a>
          {o.deliveryAddress ? <span className="text-muted">{o.deliveryAddress}</span> : null}
        </p>
      ) : null}
      <p className="mt-2 text-lg font-extrabold text-price">
        {pkr(order.total)}
        <span className="ms-2 align-middle text-sm font-semibold text-muted">
          {due > 0 ? `Still to take ${pkr(due)}` : "Paid"}
        </span>
      </p>
      <div className="mt-1 flex flex-wrap items-center gap-2">
        <OrderStatusBadge status={order.status} />
        <PaymentStatusBadge status={order.paymentStatus} />
        <FulfillmentBadge status={order.fulfillmentStatus} />
        {riderId ? (
          <span className="inline-flex items-center gap-1 rounded-badge bg-brand-soft px-1.5 py-0.5 text-[11px] font-bold text-brand-deep">
            <Bike className="h-3.5 w-3.5" aria-hidden /> Rider: {riderName ?? "assigned"}
          </span>
        ) : null}
      </div>

      {o && o.items.length > 0 ? (
        <ul className="mt-3 space-y-1 border-t border-line pt-2 text-sm">
          {o.items.map((item) => (
            <li key={item.id} className="flex min-w-0 items-baseline justify-between gap-2">
              <span className="min-w-0 break-words">
                {item.quantity}× {item.productName}
                {item.variantName ? ` (${item.variantName})` : ""}
                {item.notes ? <span className="block text-xs font-semibold text-warning">{item.notes}</span> : null}
              </span>
              <span className="shrink-0 tabular-nums text-muted">{pkr(item.lineTotal)}</span>
            </li>
          ))}
        </ul>
      ) : detail.isLoading ? (
        <p className="mt-3 text-sm text-muted" role="status">Loading food…</p>
      ) : null}
      {detail.isError && !o ? (
        <div className="mt-3">
          <ErrorState message={problemMessage(detail.error)} onRetry={() => void detail.refetch()} />
        </div>
      ) : null}

      {/* The journey: every stage, its owner, where this order is. */}
      <ol aria-label="Order journey" className="mt-3 space-y-1 border-t border-line pt-2">
        {keys.map((key, i) => {
          const cur = stage ? keys.indexOf(stage) : -1;
          const done = stage === "done" ? key === "done" || i < cur : i < cur;
          const hereStage = key === stage;
          const def = STAGE_DEFS[key];
          return (
            <li
              key={key}
              aria-current={hereStage ? "step" : undefined}
              className={cn(
                "flex min-w-0 gap-2 rounded-control px-2 py-1.5",
                hereStage && "bg-brand-soft/60",
              )}
            >
              <span
                aria-hidden
                className={cn(
                  "grid h-6 w-6 shrink-0 place-items-center rounded-full text-xs font-extrabold",
                  hereStage
                    ? "bg-accent text-accent-foreground"
                    : done
                      ? "bg-brand text-on-brand"
                      : "bg-brand-soft text-muted",
                )}
              >
                {done && !hereStage ? <Check className="h-3.5 w-3.5" aria-hidden /> : i + 1}
              </span>
              <span className="min-w-0">
                <span className={cn("block text-sm leading-5", hereStage ? "font-extrabold" : "font-semibold")}>
                  {def.label}
                  {hereStage ? <span className="font-bold text-brand-deep"> — you are here</span> : null}
                  {key === "assign" && riderId ? (
                    <span className="font-semibold text-brand-deep">
                      {" "}· Rider assigned{riderName ? `: ${riderName}` : ""}
                    </span>
                  ) : null}
                </span>
                <span className="block text-xs leading-4 text-muted">
                  {def.ownerWords}
                  {hereStage ? ` · ${def.meaning}` : ""}
                </span>
              </span>
              {hereStage && mine ? (
                <span className="ms-auto shrink-0 self-center rounded-badge bg-warning-soft px-1.5 py-0.5 text-[11px] font-bold text-warning">
                  Your step
                </span>
              ) : null}
            </li>
          );
        })}
      </ol>

      {msg ? (
        <div className="mt-3" aria-live="polite">
          <SuccessNote>{msg}</SuccessNote>
        </div>
      ) : null}
      {err ? (
        <div className="mt-3">
          <ErrorState message={err} />
        </div>
      ) : null}

      {planBlocked ? (
        <p className="mt-3 rounded-control border border-line bg-surface p-3 text-sm font-medium" role="note">
          Locked: no active plan. Orders are saved, nothing is deleted. Owner: pay the bill in
          Plan &amp; bills. Staff: ask the owner.
        </p>
      ) : needsCheck ? (
        <p className="mt-3 rounded-control border border-warning bg-warning-soft p-3 text-sm font-medium" role="note">
          Needs check before accepting — open the full order to check it first.
        </p>
      ) : stage === "done" ? (
        <p className="mt-3 text-sm font-semibold text-brand-deep">
          ✓ Order finished — History and Reports. The record shows who did each stage.
        </p>
      ) : stage === null ? (
        <p className="mt-3 text-sm text-muted">
          This order was refused or cancelled. Open the full order for the reason.
        </p>
      ) : (
        <>
          <p className="mt-3 text-sm">
            <b className="text-brand-deep">Now:</b> {nowWords(order, riderName)}
          </p>

          {showAssignPanel ? (
            <section
              aria-label="Assign rider"
              className="mt-2 rounded-control border border-line bg-surface p-3"
            >
              <h3 className="flex items-center gap-1.5 text-sm font-bold">
                <Bike className="h-4 w-4 text-brand-deep" aria-hidden />
                {stage === "assign"
                  ? "Assign rider — who will take this order?"
                  : "Assign rider early (optional)"}
              </h3>
              <p className="mt-0.5 text-xs text-muted">
                {stage === "assign"
                  ? "Food is ready. Pick the rider, then send. No rider picked = the order cannot go out quietly."
                  : "Pick now and the rider can come while the food cooks — food will not wait at Ready. You can also assign at Ready."}
              </p>
              {riderId ? (
                <p className="mt-2 text-sm">
                  Rider: <b>{riderName ?? "assigned"}</b> ✓ Assigned by counter. Cash will be
                  taken in {riderName ? `${riderName}’s` : "the rider’s"} name.{" "}
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void changeRider()}
                    className="min-h-touch font-semibold text-brand underline lg:min-h-control"
                  >
                    Change rider
                  </button>
                </p>
              ) : people.length > 0 ? (
                <>
                  <div className="mt-2 flex flex-wrap gap-2" role="group" aria-label="Pick a rider">
                    {people.map((person) => {
                      const state = riderState(person.userId);
                      const selected = pick === person.userId;
                      return (
                        <button
                          key={person.userId}
                          type="button"
                          aria-pressed={selected}
                          disabled={busy}
                          onClick={() => setPick(person.userId)}
                          className={cn(
                            "min-h-touch rounded-control border px-3 py-1.5 text-start text-sm font-semibold lg:min-h-control",
                            selected
                              ? "border-brand bg-brand-soft text-brand-deep"
                              : "border-line bg-surface hover:bg-brand-soft/50",
                          )}
                        >
                          {memberLabel(person)}
                          {state ? (
                            <span className="block text-xs font-medium text-muted">{state}</span>
                          ) : null}
                        </button>
                      );
                    })}
                    {user && !people.some((p) => p.userId === user.id) ? (
                      <button
                        type="button"
                        aria-pressed={pick === user.id}
                        disabled={busy}
                        onClick={() => setPick(user.id)}
                        className={cn(
                          "min-h-touch rounded-control border px-3 py-1.5 text-start text-sm font-semibold lg:min-h-control",
                          pick === user.id
                            ? "border-brand bg-brand-soft text-brand-deep"
                            : "border-line bg-surface hover:bg-brand-soft/50",
                        )}
                      >
                        Me
                        {riderState(user.id) ? (
                          <span className="block text-xs font-medium text-muted">
                            {riderState(user.id)}
                          </span>
                        ) : null}
                      </button>
                    ) : null}
                  </div>
                  {pick && riderState(pick)?.startsWith("Out") ? (
                    <p className="mt-2 text-sm font-medium text-warning" role="note">
                      {pickName ?? "That rider"} is out — this order will wait for them. A free
                      rider is faster.
                    </p>
                  ) : null}
                </>
              ) : (
                <div className="mt-2">
                  <TeamMemberPicker
                    id={`onepage-rider-${order.id}`}
                    value={pick}
                    onChange={setPick}
                    nobodyLabel="No rider"
                    branchId={order.branchId}
                  />
                </div>
              )}
              {stage !== "assign" && !riderId ? (
                <Button
                  variant="outline"
                  className="mt-2 min-h-touch w-full lg:min-h-control"
                  disabled={busy || !pick}
                  onClick={() => void assignEarly()}
                >
                  {busy ? "Please wait…" : pick ? `Assign ${pickName ?? "rider"} now` : "Pick a rider to assign early"}
                </Button>
              ) : null}
              {stage === "assign" && !riderId ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void sendWithoutRider()}
                  className="mt-2 min-h-touch text-sm font-semibold text-brand underline lg:min-h-control"
                >
                  Send without rider (own vehicle / manager goes)
                </button>
              ) : null}
            </section>
          ) : null}

          {mine && label ? (
            <Button
              size="lg"
              variant={stage === "assign" && !pick ? "outline" : "primary"}
              className={cn(
                "mt-3 min-h-touchxl w-full whitespace-normal",
                stage === "assign" && !pick && "border-warning bg-warning-soft text-warning",
              )}
              disabled={busy}
              aria-label={`${label} ${order.orderNumber}`}
              onClick={() => void tapNext()}
            >
              {busy ? "Please wait…" : `${label} →`}
            </Button>
          ) : (
            <p className="mt-3 rounded-control border border-dashed border-line p-3 text-sm font-medium" role="note">
              {waitingForWords(order)} — not your step. Same page, same order. No need to open
              another screen.
            </p>
          )}
          {stage === "give" && typeName === "Delivery" && riderId && assignMine ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => void changeRider()}
              className="mt-1 min-h-touch text-sm font-semibold text-brand underline lg:min-h-control"
            >
              Change rider before sending
            </button>
          ) : null}
          {noRiderChoice && stage === "cash" ? (
            <p className="mt-1 text-xs text-muted">Sent without a named rider, as chosen.</p>
          ) : null}
        </>
      )}

      <Link
        to={`/app/orders/${order.id}`}
        state={originState(here, "Orders")}
        className="mt-3 inline-flex min-h-touch items-center gap-1 rounded-control border border-line px-3 text-sm font-semibold hover:bg-brand-soft/50 lg:min-h-control"
      >
        <Ellipsis className="h-4 w-4" aria-hidden /> More — refuse, cancel, refund, print
      </Link>
    </DetailPane>
  );
}
