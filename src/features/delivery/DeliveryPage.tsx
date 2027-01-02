import { visibleRefetchInterval } from "@/lib/polling";
import { PERM } from "@/lib/permissions";
import { useEffect, useRef, useState } from "react";
import { Link, Navigate, useSearchParams } from "react-router-dom";
import { originState } from "@/lib/navigation/origin";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Banknote, Bike, CircleCheck, CircleX, Clock, MapPin, Phone, Truck } from "lucide-react";
import { NowLine, OpsDashboardHeader, OrderStepper, orderStage, type OrderStage } from "@/components/shared/OpsDashboard";
import { Button } from "@/components/ui/button";
import { TabPanel, Tabs } from "@/components/ui/tabs";
import { Input, Select } from "@/components/ui/input";
import { Badge, SkeletonPage } from "@/components/ui/misc";
import {
  EmptyState,
  ErrorState,
  Field,
  PageHeader,
  SuccessNote,
  problemMessage, ListCard } from "@/components/shared";
import { Dialog } from "@/components/ui/dialog";
import { TeamMemberPicker } from "@/components/shared/TeamMemberPicker";
import { qk } from "@/lib/api/queryKeys";
import { formatDateTime, pkr } from "@/lib/format";
import { useCurrentTenant, usePermissions, useTenantSession } from "@/lib/auth/useSession";
import { useBranch } from "@/lib/branch/BranchContext";
import { branchScopeLine, showBranchSelector } from "@/lib/branch/branchScope";
import { storeApi } from "@/features/store-admin/api";
import { teamApi } from "@/features/team/api";
import { memberLabel } from "@/features/team/model";
import { deliveryApi, type DeliveryBoardItem } from "./api";
import { codState, codStatusName, type CodPaymentDto } from "@/features/orders/cod";
import { ordersApi } from "@/features/orders/api";
import { NotInPlanExplain, useKnownNotInPlan } from "@/features/subscription/NotInPlan";
import { newIdempotencyKey } from "@/lib/idempotency";
import {
  DELIVERY_TABS,
  FAILURE_REASONS,
  deliveryActions,
  deliveryStatusLabel,
  failureReasonText,
  isOrderReady,
  mapsLink,
} from "./model";
import { JobTools, JobFilterSelect, JobFilterToggle } from "@/components/shared/JobTools";

/**
 * Delivery board (admin IA): orders to deliver only. Delivery settings
 * have one home — Shop > Delivery — and the old ?tab=settings deep
 * link redirects there with its branch preserved.
 */
export default function DeliveryPage() {
  const { can, canTenant } = usePermissions();
  const [params] = useSearchParams();
  const canBoard = can(PERM.ordersView);
  const canSettings = canTenant(PERM.storeManage) || can(PERM.branchesManage);
  if (params.get("tab") === "settings" || (!canBoard && canSettings)) {
    const branchId = params.get("branchId");
    return (
      <Navigate
        to={`/app/store?tab=delivery${branchId ? `&branchId=${encodeURIComponent(branchId)}` : ""}`}
        replace
      />
    );
  }
  return <DeliveryBoard />;
}

function DeliveryBoard() {
  const { can, canTenant, canInBranch } = usePermissions();
  // P1 attempt surface: Delivery tab absent when ordering.delivery is
  // not included; a deep link/search landing explains, existing
  // delivery orders below stay finishable.
  const deliveryNotInPlan = useKnownNotInPlan("ordering.delivery");
  const branchCtx = useBranch();
  const queryClient = useQueryClient();
  // Actions gate on each order's own branch: holding orders.update /
  // payments.confirm in one branch must not offer buttons on another
  // branch's delivery that the backend would refuse. Collecting cash
  // needs payments.confirm (checked fresh by the server) —
  // orders.update alone is refused; the combined button needs both.
  const canUpdateFor = (branchId: string) => canInBranch(PERM.ordersUpdate, branchId);
  const canCollectCodFor = (branchId: string) =>
    canInBranch(PERM.paymentsConfirm, branchId);
  const [codFor, setCodFor] = useState<DeliveryBoardItem | null>(null);
  const codKey = useRef<string>(newIdempotencyKey());
  const canReadBranches = can(PERM.storeView);
  const [status, setStatus] = useState<number>(2);
  const [branchId, setBranchId] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busyKeys, setBusyKeys] = useState<ReadonlySet<string>>(new Set());
  const [failFor, setFailFor] = useState<DeliveryBoardItem | null>(null);
  const [jobSearch, setJobSearch] = useState("");
  const [jobRider, setJobRider] = useState("");
  const [jobCash, setJobCash] = useState("");
  const [jobLate, setJobLate] = useState(false);

  const branches = useQuery({
    queryKey: qk.branches,
    queryFn: storeApi.listBranches,
    enabled: canReadBranches && branchCtx.hasTenantWideAccess,
    retry: false,
  });
  // Branch-only staff see their selected authorized branch; "all branches"
  // is whole-business only.
  const effectiveBranchId = branchCtx.isBranchOnly
    ? branchCtx.branches.some((b) => b.branchId === branchId)
      ? branchId
      : (branchCtx.selectedBranchId ?? "")
    : branchId;
  const branchOptions = branchCtx.isBranchOnly
    ? branchCtx.branches.map((b) => ({ id: b.branchId, name: b.name }))
    : (branches.data?.items ?? []);
  // J-06 state 2: delivery included but turned off at this branch is a
  // setup action, not an empty board that reads as "no orders".
  const settingsBranchId =
    effectiveBranchId || (branchOptions.length === 1 ? branchOptions[0]!.id : "");
  const deliverySettings = useQuery({
    queryKey: qk.deliverySettings(settingsBranchId),
    queryFn: () => deliveryApi.getSettings(settingsBranchId),
    enabled: !!settingsBranchId && can(PERM.ordersView),
    retry: false,
    staleTime: 60_000,
  });
  const board = useQuery({
    queryKey: qk.deliveryBoard(effectiveBranchId || "all"),
    queryFn: () => deliveryApi.board(effectiveBranchId || undefined),
    refetchInterval: visibleRefetchInterval(20_000),
  });
  // Cash state lives in Payments, not on the board DTO: read the COD
  // rows (orders.view, same permission as the board) and merge by
  // orderId. If this read fails the cards fall back to order totals for
  // display, and collecting re-reads the one row before sending money.
  const codRows = useQuery({
    queryKey: ["payments", "cod", effectiveBranchId || "all"],
    queryFn: () => ordersApi.listCod(effectiveBranchId || undefined),
    refetchInterval: visibleRefetchInterval(20_000),
    retry: false,
  });
  const codByOrder = new Map<string, CodPaymentDto>(
    (codRows.data?.items ?? []).map((r) => [r.orderId, r]),
  );
  // Rider names when the team list may be read; without it the card
  // still says a rider is assigned, never a raw account number.
  const tenant = useCurrentTenant();
  const { user } = useTenantSession();
  const members = useQuery({
    queryKey: ["tenants", tenant?.tenantId ?? "", "members"],
    queryFn: () => teamApi.members(tenant!.tenantId),
    // Whole-business permission only: a branch job holding the same name
    // for its branch would only earn a 403 from the tenant member list.
    enabled: !!tenant?.tenantId && canTenant(PERM.tenantsMembersRead),
    retry: false,
  });
  const riderName = (userId: string | null): string => {
    if (!userId) return "No rider yet";
    if (userId === user?.id) return "Me";
    const member = members.data?.items.find((m) => m.userId === userId);
    return member ? memberLabel(member) : "Rider assigned";
  };
  const branchName = (id: string): string | null =>
    branches.data?.items.find((b) => b.id === id)?.name ??
    branchCtx.branches.find((b) => b.branchId === id)?.name ??
    null;

  // Per-order busy guard: a double-tap on the SAME order does nothing,
  // but other cards stay usable — their taps are never silently dropped.
  const busyRef = useRef<Set<string>>(new Set());
  const run = async (
    key: string,
    fn: () => Promise<unknown>,
    ok: string,
    describeError: (e: unknown) => string = problemMessage,
  ) => {
    const orderKey = key.slice(key.indexOf("-") + 1);
    if (busyRef.current.has(orderKey)) return;
    busyRef.current.add(orderKey);
    setBusyKeys((prev) => new Set(prev).add(key));
    setErr(null);
    setMsg(null);
    try {
      await fn();
      setMsg(ok);
      await queryClient.invalidateQueries({ queryKey: ["delivery", "board"] });
      await queryClient.invalidateQueries({ queryKey: ["payments", "cod"] });
      await queryClient.invalidateQueries({ queryKey: ["orders", "list"] });
      await queryClient.invalidateQueries({ queryKey: ["orders", "counts"] });
      await queryClient.invalidateQueries({ queryKey: ["orders", "kitchen"] });
    } catch (e) {
      setErr(describeError(e));
      // A step may have landed before the failure (cash taken, then a
      // refused step) — refresh so the board tells the truth.
      await queryClient.invalidateQueries({ queryKey: ["delivery", "board"] }).catch(() => undefined);
      await queryClient.invalidateQueries({ queryKey: ["payments", "cod"] }).catch(() => undefined);
    } finally {
      busyRef.current.delete(orderKey);
      setBusyKeys((prev) => {
        const next = new Set(prev);
        next.delete(key);
        return next;
      });
    }
  };

  /** Multi-step finish (collect → delivered → completed): each step is
   *  named, so a failure says exactly what already landed — e.g. cash
   *  collected and delivered, but completing failed — and where to
   *  finish it. Never a bare error after money moved. */
  const runSteps = (
    item: DeliveryBoardItem,
    steps: { doneLabel: string; failLabel: string; fn: () => Promise<unknown> }[],
    ok: string,
  ) =>
    run(
      `step-${item.orderId}`,
      async () => {
        const done: string[] = [];
        for (const step of steps) {
          try {
            await step.fn();
            done.push(step.doneLabel);
          } catch (e) {
            throw new Error(
              `Order ${item.orderNumber}: ${done.length > 0 ? `${done.join(" and ")} — done. ` : ""}` +
                `${step.failLabel} did not work: ${problemMessage(e)} ` +
                (done.length > 0
                  ? "Nothing was repeated; finish the remaining step from this board or the order page."
                  : "Nothing was changed."),
            );
          }
        }
      },
      ok,
      // The composed step message is already plain words naming what
      // landed; problemMessage would swallow a plain Error whole.
      (e) => (e instanceof Error ? e.message : problemMessage(e)),
    );

  // Scope = board query truth: the filtered branch, or every branch
  // when the filter is empty (branch-only staff are narrowed by the
  // server to their selected branch, named here).
  const scopeOptions = branchOptions.length
    ? branchOptions
    : branchCtx.branches.map((b) => ({ id: b.branchId, name: b.name }));
  const header = (
    <PageHeader
      title="Delivery"
      subtitle="Orders to deliver and who is taking them. Give each order to a rider, then collect the cash when it is delivered."
      scope={branchScopeLine("Show branch", scopeOptions, effectiveBranchId)}
    />
  );
  if (board.isLoading)
    return (
      <div>
        {header}
        <SkeletonPage />
      </div>
    );
  if (board.isError && !board.data)
    return (
      <div>
        {header}
        <ErrorState message={problemMessage(board.error)} onRetry={() => void board.refetch()} />
      </div>
    );

  const items = board.data?.items ?? [];
  const shown = items.filter((i) => {
    if (Number(i.deliveryStatus) !== status) return false;
    const q = jobSearch.trim().toLowerCase();
    if (q && !`${i.orderNumber} ${i.customerName}`.toLowerCase().includes(q)) return false;
    if (jobRider === "none" && i.assignedRiderUserId) return false;
    if (jobRider && jobRider !== "none" && i.assignedRiderUserId !== jobRider) return false;
    if (jobCash === "due" && !(Number(i.total) > 0)) return false;
    if (jobLate && Date.now() - new Date(i.createdAtUtc).getTime() < 15 * 60_000) return false;
    return true;
  });
  const activeTab = DELIVERY_TABS.find((t) => t.status === status) ?? DELIVERY_TABS[0];

  // Ops dashboard (prototype-ops-dashboards): Next strip + guide + KPIs
  // from the real board only. Cash sums the real COD due per order
  // (order-total fallback inside codState); a truncated board/COD list
  // is labelled, never presented as the whole truth.
  const byOldest = [...items].sort(
    (a, b) => new Date(a.createdAtUtc).getTime() - new Date(b.createdAtUtc).getTime(),
  );
  const toSend = byOldest.filter((i) => Number(i.deliveryStatus) === 2);
  const onItsWay = byOldest.filter((i) => Number(i.deliveryStatus) === 3);
  const failed = byOldest.filter((i) => Number(i.deliveryStatus) === 5);
  const readyToSend = toSend.filter((i) => isOrderReady(i.orderStatus));
  const readyNoRider = readyToSend.filter((i) => !i.assignedRiderUserId);
  const cashDueOf = (i: DeliveryBoardItem) => codState(i, codByOrder.get(i.orderId) ?? null).due;
  const cashToCollect = items.reduce((sum, i) => sum + cashDueOf(i), 0);
  const cashTruncated = !!board.data?.truncated || !!codRows.data?.truncated;
  const oldestCashOut = onItsWay.find((i) => cashDueOf(i) > 0);
  const opsNext = readyNoRider[0]
    ? `Pick a rider for order ${readyNoRider[0].orderNumber}, then send it out.`
    : readyToSend[0]
      ? `Send order ${readyToSend[0].orderNumber} out with ${riderName(readyToSend[0].assignedRiderUserId)}.`
      : failed[0]
        ? `Delivery failed for order ${failed[0].orderNumber} — check it and send it out again.`
        : oldestCashOut
          ? `Collect ${pkr(cashDueOf(oldestCashOut))} cash for order ${oldestCashOut.orderNumber} when it is delivered.`
          : toSend[0]
            ? `Order ${toSend[0].orderNumber} is waiting for the kitchen — pick its rider while it cooks.`
            : onItsWay[0]
              ? `Order ${onItsWay[0].orderNumber} is on its way — mark it delivered when the rider is back.`
              : "Nothing to send right now — new delivery orders will appear here by themselves.";
  const opsHeader = (
    <OpsDashboardHeader
      next={opsNext}
      guide={["Pick rider", "Send out", "Collect cash", "Mark delivered"]}
      kpis={[
        {
          label: "To send",
          value: toSend.length,
          urgent: readyToSend.length > 0,
          hint:
            toSend.length === 0
              ? "nothing waiting"
              : `${readyToSend.length} ready${readyNoRider.length ? ` · ${readyNoRider.length} no rider` : ""}${toSend.length > readyToSend.length ? ` · ${toSend.length - readyToSend.length} with kitchen` : ""}`,
          icon: Bike,
        },
        {
          label: "On its way",
          value: onItsWay.length,
          hint: onItsWay.length === 0 ? "no riders out" : "riders out now",
          icon: Truck,
        },
        {
          label: "Cash to collect",
          value: pkr(cashToCollect),
          hint: cashTruncated
            ? "shown orders only — list is truncated, real total may be more"
            : codRows.isError
              ? "from order totals — cash list could not load"
              : "cash on delivery still due",
          icon: Banknote,
        },
        {
          label: "Failed",
          value: failed.length,
          urgent: failed.length > 0,
          hint: failed.length === 0 ? "none failed" : "send again or check",
          icon: CircleX,
        },
      ]}
    />
  );

  return (
    <div>
      {header}
      {deliveryNotInPlan ? (
        <NotInPlanExplain
          title="Delivery is not in your plan"
          body="Your plan does not include delivery ordering, so new delivery orders cannot come in. Orders already placed can still be finished here."
        />
      ) : null}
      {deliverySettings.data && !deliverySettings.data.enabled ? (
        <p className="mb-3 rounded-control bg-warning/10 px-3 py-2 text-sm font-medium text-warning" role="note">
          Delivery is turned off at this branch, so no delivery orders can come in.{" "}
          {canTenant(PERM.storeManage) || can(PERM.branchesManage) ? (
            <Link
              className="font-semibold underline"
              to={`/app/store?tab=delivery&branchId=${settingsBranchId}`}
            >
              Turn on delivery
            </Link>
          ) : (
            "Ask the owner to turn on delivery."
          )}
        </p>
      ) : null}
      {opsHeader}
      {msg ? (
        <div className="mb-3">
          <SuccessNote>{msg}</SuccessNote>
        </div>
      ) : null}
      {err ? (
        <div className="mb-3">
          <ErrorState message={err} />
        </div>
      ) : null}
      {board.isError ? (
        <div className="mb-3">
          <ErrorState
            message={`The list could not be refreshed. ${problemMessage(board.error)}`}
            onRetry={() => void board.refetch()}
          />
        </div>
      ) : null}

      {board.data?.truncated ? (
        <p className="mb-3 rounded-control bg-warning/10 px-3 py-2 text-sm font-medium text-warning" role="status">
          Showing the oldest {items.length} of {board.data.total} delivery orders. Finish some orders and the
          rest will appear here.
        </p>
      ) : null}

      {codRows.data?.truncated ? (
        <p className="mb-3 rounded-control bg-warning/10 px-3 py-2 text-base font-medium text-warning" role="status">
          Cash list is long: showing {codRows.data.items.length} of {codRows.data.total} cash
          records. Some cards use the order total for cash due — collecting always re-checks the
          exact amount first.
        </p>
      ) : null}
      {codRows.isError ? (
        <div className="mb-3">
          <ErrorState
            message="Cash details could not be loaded, so cash due below comes from order totals."
            onRetry={() => void codRows.refetch()}
          />
        </div>
      ) : null}

      {showBranchSelector(branchOptions.length) ? (
        <Field label="Show branch" htmlFor="boardBranch">
          <Select id="boardBranch" value={effectiveBranchId} onChange={(e) => setBranchId(e.target.value)}>
            {branchCtx.hasTenantWideAccess ? <option value="">All branches</option> : null}
            {branchOptions.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </Select>
        </Field>
      ) : null}

      <JobTools
        job="Delivery"
        search={jobSearch}
        onSearch={setJobSearch}
        searchLabel="Search order or customer"
        activeFilters={[
          ...(jobRider ? [{ label: jobRider === "none" ? "No rider yet" : "Rider chosen", onRemove: () => setJobRider("") }] : []),
          ...(jobCash ? [{ label: "Cash to collect", onRemove: () => setJobCash("") }] : []),
          ...(jobLate ? [{ label: "Late only", onRemove: () => setJobLate(false) }] : []),
        ]}
        onClearFilters={() => { setJobRider(""); setJobCash(""); setJobLate(false); setJobSearch(""); }}
        filterFields={<>
          <JobFilterSelect label="Rider" value={jobRider} onChange={setJobRider} options={[["", "All riders"], ["none", "No rider yet"]]} />
          <JobFilterSelect label="Cash" value={jobCash} onChange={setJobCash} options={[["", "Any cash"], ["due", "Cash to collect"]]} />
          <JobFilterToggle label="Late only (15+ min)" on={jobLate} onToggle={() => setJobLate((v) => !v)} />
        </>}
        options={[
          { label: "Delivery settings", note: "Fee, area and delivery ON/OFF live in Shop.", to: "/app/store?tab=delivery" },
          { label: "Orders", note: "Answer new orders before they reach delivery.", to: "/app/orders" },
        ]}
      />
      <p className="mb-2 text-sm text-muted">This board updates by itself when orders change — no need to refresh. Cash is collected before Delivered, always.</p>
      <Tabs
        idPrefix="delivery-step"
        label="Delivery step"
        variant="underline"
        responsive
        className="mb-3 gap-1"
        tabClassName={() => "font-medium"}
        items={DELIVERY_TABS.map((t) => ({
          value: String(t.status),
          label: `${t.label} (${items.filter((i) => Number(i.deliveryStatus) === t.status).length})`,
        }))}
        value={String(status)}
        onChange={(v) => setStatus(Number(v))}
      />

      <TabPanel idPrefix="delivery-step" value={String(status)}>
      {shown.length === 0 ? (
        <EmptyState kind="waiting" title={activeTab.empty} body="Orders in this step will appear here when they reach it." />
      ) : (
        <ul className="grid min-w-0 gap-3 md:grid-cols-2 2xl:grid-cols-3">
          {shown.map((item) => (
            <DeliveryCard
              key={item.orderId}
              item={item}
              branchName={branchName(item.branchId)}
              riderName={riderName(item.assignedRiderUserId)}
              canUpdate={canUpdateFor(item.branchId)}
              canCollectCod={canCollectCodFor(item.branchId)}
              codRow={codByOrder.get(item.orderId) ?? null}
              onDeliverWithCod={() => setCodFor(item)}
              busyKeys={busyKeys}
              onAssign={(riderUserId) =>
                void run(`assign-${item.orderId}`, () => deliveryApi.assignRider(item.orderId, riderUserId), "Rider updated.")
              }
              onTransition={(target, ok) =>
                void run(`step-${item.orderId}`, () => deliveryApi.transition(item.orderId, target), ok)
              }
              onFinishDelivered={() =>
                void runSteps(
                  item,
                  [
                    { doneLabel: "Delivered", failLabel: "Marking delivered", fn: () => deliveryApi.transition(item.orderId, 4) },
                    { doneLabel: "Completed", failLabel: "Completing the order", fn: () => ordersApi.transition(item.orderId, 4, null) },
                  ],
                  "Delivered and order completed.",
                )
              }
              onComplete={() =>
                void runSteps(
                  item,
                  [{ doneLabel: "Completed", failLabel: "Completing the order", fn: () => ordersApi.transition(item.orderId, 4, null) }],
                  "Order completed.",
                )
              }
              onFail={() => setFailFor(item)}
            />
          ))}
        </ul>
      )}
      </TabPanel>

      <Dialog
        open={codFor !== null}
        onClose={() => setCodFor(null)}
        title={codFor ? `Collect cash — order ${codFor.orderNumber}` : "Collect cash"}
        footer={codFor ? (
            <div className="flex gap-2">
              <Button variant="outline" size="lg" className="min-h-touchxl flex-1" onClick={() => setCodFor(null)}>
                Not yet
              </Button>
              <Button
                size="lg"
                className="min-h-touchxl flex-1"
                disabled={busyKeys.has(`step-${codFor.orderId}`)}
                onClick={() => {
                  const item = codFor;
                  setCodFor(null);
                  void runSteps(
                    item,
                    [
                      {
                        doneLabel: "Cash collected",
                        failLabel: "Collecting the cash",
                        fn: async () => {
                          // Collect first, with the exact amount + stamp
                          // from a fresh COD read — the server refuses
                          // delivery completion before collection
                          // (orders.cod_not_collected) and refuses any
                          // amount that is not the exact outstanding cash.
                          const row = await ordersApi.getCod(item.orderId);
                          if (codStatusName(row.status) !== "Collected") {
                            const due = codState(item, row).due;
                            await ordersApi.collectCod(
                              item.orderId,
                              due,
                              codKey.current,
                              row.isSynthetic ? null : row.concurrencyStamp,
                            );
                            codKey.current = newIdempotencyKey();
                          }
                        },
                      },
                      { doneLabel: "Delivered", failLabel: "Marking delivered", fn: () => deliveryApi.transition(item.orderId, 4) },
                      { doneLabel: "Completed", failLabel: "Completing the order", fn: () => ordersApi.transition(item.orderId, 4, null) },
                    ],
                    "Cash collected, order delivered and completed.",
                  );
                }}
              >
                Cash collected — finish order
              </Button>
            </div>
        ) : undefined}
      >
        {codFor ? (
          <>
            <p className="mb-3 text-base text-ink">
              Collect <bdi className="font-bold">{pkr(codState(codFor, codByOrder.get(codFor.orderId) ?? null).due)}</bdi> cash from the customer
              {codFor.deliveryCharge > 0 ? ` (includes delivery fee ${pkr(codFor.deliveryCharge)})` : ""}. The order is
              then marked delivered and completed — cash first, because the system refuses
              delivered/completed while cash is still to collect. Cash on delivery only —
              there is no card or online payment.
            </p>
          </>
        ) : null}
      </Dialog>

      <FailureDialog
        item={failFor}
        busy={!!failFor && busyKeys.has(`fail-${failFor.orderId}`)}
        onClose={() => setFailFor(null)}
        onConfirm={(reason) => {
          const item = failFor;
          setFailFor(null);
          if (item)
            void run(
              `fail-${item.orderId}`,
              () => deliveryApi.transition(item.orderId, 5, reason),
              "Marked as delivery failed. You can send it out again from the Failed tab.",
            );
        }}
      />
    </div>
  );
}

function DeliveryCard({
  item,
  branchName,
  riderName,
  canUpdate,
  canCollectCod,
  codRow,
  busyKeys,
  onAssign,
  onTransition,
  onFinishDelivered,
  onComplete,
  onDeliverWithCod,
  onFail,
}: {
  item: DeliveryBoardItem;
  branchName: string | null;
  riderName: string;
  canUpdate: boolean;
  canCollectCod: boolean;
  codRow: CodPaymentDto | null;
  onDeliverWithCod: () => void;
  busyKeys: ReadonlySet<string>;
  onAssign: (riderUserId: string | null) => void;
  onTransition: (targetStatus: number, ok: string) => void;
  onFinishDelivered: () => void;
  onComplete: () => void;
  onFail: () => void;
}) {
  const [riderId, setRiderId] = useState<string | null>(null);
  const riderValue = riderId ?? item.assignedRiderUserId ?? "";
  const status = Number(item.deliveryStatus);
  const actions = deliveryActions(status);
  const ready = isOrderReady(item.orderStatus);
  const busy = [...busyKeys].some((k) => k.endsWith(item.orderId));
  const map = mapsLink(item.deliveryLatitude, item.deliveryLongitude);
  const cod = codState(item, codRow);
  // Compact tracking, same journey as Dashboard: delivery step wins
  // once sent (Ready = give out, Delivered = Done, Failed = back at
  // Ready to send again); before that the order's own stage shows.
  const stage: OrderStage =
    status === 4 ? 4 : status === 3 || status === 5 ? 3 : (orderStage(item.orderStatus) ?? (ready ? 3 : 2));
  const nowText =
    status === 4
      ? cod.due > 0
        ? `Delivered — ${pkr(cod.due)} cash is still to collect.`
        : ready
          ? "Delivered and paid — complete the order to finish."
          : "Delivered."
      : status === 5
        ? item.assignedRiderUserId
          ? `Delivery failed — send it out again with ${riderName}, or pick another rider.`
          : "Delivery failed — pick a rider, then send it out again."
        : status === 3
          ? cod.due > 0
            ? `On its way${item.assignedRiderUserId ? ` with ${riderName}` : ""} — collect ${pkr(cod.due)} cash, then mark delivered.`
            : `On its way${item.assignedRiderUserId ? ` with ${riderName}` : ""} — mark delivered when it reaches the customer.`
          : !ready
            ? item.assignedRiderUserId
              ? `Waiting for kitchen — ${riderName} takes it when it is ready.`
              : "Waiting for kitchen — pick the rider while it cooks."
            : item.assignedRiderUserId
              ? `Food is ready — send it out with ${riderName}.`
              : "Food is ready — pick a rider first, then send it out.";

  return (
    <ListCard as="li" divide={false} className="min-w-0 break-words p-3 shadow-none sm:p-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-base font-semibold text-ink">Order {item.orderNumber}</span>
        <Badge tone={status === 4 ? "success" : status === 5 ? "danger" : status === 3 ? "info" : "warning"}>
          {status === 4 ? (
            <CircleCheck className="h-4 w-4" aria-hidden />
          ) : status === 5 ? (
            <CircleX className="h-4 w-4" aria-hidden />
          ) : status === 3 ? (
            <Truck className="h-4 w-4" aria-hidden />
          ) : status === 2 ? (
            <Bike className="h-4 w-4" aria-hidden />
          ) : (
            <Clock className="h-4 w-4" aria-hidden />
          )}
          {deliveryStatusLabel(status)}
        </Badge>
        {branchName ? <span className="text-sm text-muted">{branchName}</span> : null}
        <span className="ms-auto text-sm text-muted">{formatDateTime(item.createdAtUtc)}</span>
      </div>

      <p className="mt-2 text-base text-ink">
        <span className="font-semibold">{item.customerName}</span>{" "}
        {item.customerPhone ? (
          <a
            href={`tel:${item.customerPhone}`}
            className="inline-flex min-h-touch lg:min-h-control items-center gap-1 font-semibold text-brand"
          >
            <Phone className="h-4 w-4" aria-hidden /> {item.customerPhone}
          </a>
        ) : null}
      </p>
      {item.deliveryZoneName ? (
        <p className="text-base text-ink">
          <span className="font-semibold">Delivery area:</span> {item.deliveryZoneName}
        </p>
      ) : null}
      {item.deliveryAddress ? (
        <p className="text-base text-ink">
          <span className="font-semibold">Deliver to:</span> {item.deliveryAddress}
          {item.deliveryInstructions ? <span className="text-muted"> — {item.deliveryInstructions}</span> : null}
        </p>
      ) : null}
      <p className="mt-1 text-base text-ink">
        Total <bdi className="font-bold">{pkr(item.total)}</bdi>
        {item.deliveryCharge > 0 ? (
          <span className="text-muted"> (includes delivery fee {pkr(item.deliveryCharge)})</span>
        ) : null}
      </p>
      {(() => {
        const cod = codState(item, codRow);
        return cod.due > 0 ? (
          <p className="mt-1 text-base font-semibold text-ink">
            {cod.status === "failed" ? (
              <span className="block font-medium text-warning">
                Cash was not collected{cod.failureReason ? `: ${cod.failureReason}` : ""}. It can
                still be collected when the customer pays.
              </span>
            ) : null}
            Cash to collect: <bdi>{pkr(cod.due)}</bdi>
            {item.deliveryCharge > 0 ? <span className="font-normal text-muted"> (includes delivery fee {pkr(item.deliveryCharge)})</span> : null}
          </p>
        ) : cod.status === "cancelled" ? (
          <p className="mt-1 text-base font-semibold text-ink">Cash on delivery cancelled — nothing to collect.</p>
        ) : cod.collected > 0 ? (
          <p className="mt-1 text-base font-semibold text-ink">
            Cash collected: <bdi>{pkr(cod.collected)}</bdi>
            {cod.collectedByName ? <span className="font-normal text-muted"> by {cod.collectedByName}</span> : null}
            {cod.collectedAtUtc ? <span className="font-normal text-muted"> · {formatDateTime(cod.collectedAtUtc)}</span> : null}
          </p>
        ) : null;
      })()}
      <p className="mt-1 text-sm text-muted">
        Rider: <span className="font-medium text-ink">{riderName}</span>
        {item.dispatchedAtUtc ? ` · Sent out ${formatDateTime(item.dispatchedAtUtc)}` : ""}
        {item.deliveredAtUtc ? ` · Delivered ${formatDateTime(item.deliveredAtUtc)}` : ""}
      </p>
      <OrderStepper stage={stage} className="mt-2" />
      <NowLine text={nowText} className="mt-1" />

      <div className="mt-2 flex flex-wrap gap-2">
        {map ? (
          <a
            href={map}
            target="_blank"
            rel="noreferrer"
            className="inline-flex min-h-touch lg:min-h-control items-center gap-1 rounded-control border border-strong bg-surface px-3 font-semibold text-ink"
          >
            <MapPin className="h-4 w-4" aria-hidden /> Open location in maps
          </a>
        ) : null}
        <Link
          to={`/app/orders/${item.orderId}`}
          state={originState("/app/delivery", "Delivery")}
          className="inline-flex min-h-touch lg:min-h-control items-center rounded-control border border-strong bg-surface px-3 font-semibold text-ink"
        >
          View order
        </Link>
      </div>

      {status === 4 && ready && canUpdate ? (
        <div className="mt-3 border-t border-line pt-3">
          <p className="mb-2 text-sm text-muted">
            Delivered{codState(item, codRow).due > 0 ? ", but cash is still to collect — collect it from the order page first" : " and paid"}.
            One last step finishes the order.
          </p>
          <Button
            size="lg"
            className="w-full sm:w-auto"
            disabled={busy || codState(item, codRow).due > 0}
            onClick={onComplete}
          >
            {busy ? "Please wait…" : "Complete order"}
          </Button>
        </div>
      ) : null}
      {!canUpdate && status !== 4 ? (
        <p className="mt-3 rounded-control bg-brand-soft px-3 py-2 text-base font-medium text-brand-deep" role="note">
          You can see this delivery, but your job does not include sending it out or finishing
          it.
        </p>
      ) : null}
      {!canUpdate && canCollectCod && codState(item, codRow).due > 0 && status !== 4 ? (
        <p className="mt-3 rounded-control bg-warning/10 px-3 py-2 text-sm font-medium text-ink" role="note">
          You can take the cash for this order from its order page, but finishing the delivery
          needs a team member who can update orders.
        </p>
      ) : null}
      {canUpdate && status !== 4 ? (
        <div className="mt-3 border-t border-line pt-3">
          <Field label="Who will deliver?" htmlFor={`rider-${item.orderId}`} helper="Only someone who works at this branch can be the rider.">
            <TeamMemberPicker
              id={`rider-${item.orderId}`}
              branchId={item.branchId}
              value={riderValue}
              onChange={setRiderId}
              nobodyLabel="No rider"
              disabled={busy}
            />
          </Field>
          {ready && actions.sendOut && !riderValue ? (
            <Button
              variant="accent"
              size="lg"
              className="mb-2 min-h-touch w-full"
              disabled={busy}
              onClick={() => {
                const picker = document.getElementById(`rider-${item.orderId}`);
                picker?.scrollIntoView({ block: "center" });
                picker?.focus();
              }}
            >
              <Bike className="h-4 w-4" aria-hidden /> Pick rider first
            </Button>
          ) : null}
          <Button
            variant="outline"
            className="w-full sm:w-auto"
            disabled={busy || riderValue === (item.assignedRiderUserId ?? "")}
            onClick={() => onAssign(riderValue || null)}
          >
            {busyKeys.has(`assign-${item.orderId}`) ? "Please wait…" : "Save rider"}
          </Button>
          {!busy && riderValue === (item.assignedRiderUserId ?? "") ? (
            <p className="mt-1 text-sm text-muted" role="note">
              {item.assignedRiderUserId
                ? `${riderName} is saved as the rider — pick someone else above to change.`
                : "No rider picked yet — pick one above, then tap Save rider."}
            </p>
          ) : null}

          {actions.delivered && codState(item, codRow).due > 0 && !canCollectCod ? (
            <p className="mt-3 rounded-control bg-warning/10 px-3 py-2 text-sm font-medium text-ink" role="note">
              Cash still needs collecting for this order, and you do not have permission to take
              payments. Ask a team member who can take payments to collect the cash and finish it.
            </p>
          ) : null}
          {!ready ? (
            <p className="mt-3 rounded-control bg-warning/10 px-3 py-2 text-sm font-medium text-ink" role="note">
              Send out appears once the kitchen marks this order ready. Picking the rider now saves time then.
            </p>
          ) : (
            <div className="mt-3 flex flex-col gap-2 sm:flex-row">
              {actions.sendOut ? (
                <Button
                  size="lg"
                  className="min-h-touch flex-1"
                  disabled={busy}
                  onClick={() =>
                    onTransition(3, status === 5 ? "Sent out again." : "Sent out for delivery.")
                  }
                >
                  {busy ? "Please wait…" : status === 5 ? "Send again" : "Send out"}
                </Button>
              ) : null}
              {actions.delivered ? (
                codState(item, codRow).due > 0 ? (
                  <Button
                    size="lg"
                    className="min-h-touch flex-1"
                    disabled={busy || !canCollectCod}
                    onClick={onDeliverWithCod}
                  >
                    {busy ? "Please wait…" : <>Collect {pkr(cod.due)} &amp; delivered</>}
                  </Button>
                ) : (
                  <Button size="lg" className="min-h-touch flex-1" disabled={busy} onClick={onFinishDelivered}>
                    {busy ? "Please wait…" : "Delivered — finish order"}
                  </Button>
                )
              ) : null}
              {actions.failed ? (
                <Button size="lg" variant="outline" className="min-h-touch flex-1" disabled={busy} onClick={onFail}>
                  {busy ? "Please wait…" : "Delivery failed"}
                </Button>
              ) : null}
            </div>
          )}
        </div>
      ) : null}
    </ListCard>
  );
}

function FailureDialog({
  item,
  busy,
  onClose,
  onConfirm,
}: {
  item: DeliveryBoardItem | null;
  busy: boolean;
  onClose: () => void;
  onConfirm: (reason: string) => void;
}) {
  const [picked, setPicked] = useState<string>(FAILURE_REASONS[0]);
  const [note, setNote] = useState("");
  const itemId = item?.orderId ?? null;
  useEffect(() => {
    if (itemId) {
      setPicked(FAILURE_REASONS[0]);
      setNote("");
    }
  }, [itemId]);
  return (
    <Dialog
      open={item !== null}
      onClose={onClose}
      title={item ? `Delivery failed — order ${item.orderNumber}` : "Delivery failed"}
        footer={
      <div className="flex gap-2">
        <Button variant="outline" className="flex-1" onClick={onClose}>
          Go back
        </Button>
        <Button
          variant="destructive"
          className="flex-1"
          disabled={busy}
          onClick={() => onConfirm(failureReasonText(picked, note))}
        >
          {busy ? "Please wait…" : "Delivery failed"}
        </Button>
      </div>
        }
    >
      <p className="mb-3 text-base text-ink">
        What happened? It is kept in the order&apos;s history. You can send the order out again
        afterwards.
      </p>
      <div className="space-y-1" role="radiogroup" aria-label="What happened?">
        {FAILURE_REASONS.map((reason) => (
          <button
            key={reason}
            type="button"
            role="radio"
            aria-checked={picked === reason}
            onClick={() => setPicked(reason)}
            className={`min-h-touch lg:min-h-control w-full rounded-control border-2 px-3 text-start font-medium ${picked === reason ? "border-brand bg-brand-soft/50 text-ink" : "border-line bg-surface text-ink"}`}
          >
            {reason}
          </button>
        ))}
      </div>
      <div className="mt-3">
        <Field label="Anything else?" htmlFor="failNote" optional>
          <Input
            id="failNote"
            value={note}
            maxLength={400}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Write a short note"
          />
        </Field>
      </div>
    </Dialog>
  );
}
