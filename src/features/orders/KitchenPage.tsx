import { visibleRefetchInterval } from "@/lib/polling";
import { PERM } from "@/lib/permissions";
import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, ChefHat, Clock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/input";
import { ErrorState, PageHeader, SectionCard, StaleDataBanner, SuccessNote, problemMessage } from "@/components/shared";
import { NowLine, OpsDashboardHeader, OrderStepper, orderStage } from "@/components/shared/OpsDashboard";
import { elapsedLabel } from "@/lib/format";
import { enumName } from "@/lib/utils";
import { ORDER_STATUS } from "@/lib/enums";
import { dineInTableLabel, orderTypeLabel } from "./model";
import { orderAgeMinutes, unacceptedThresholdMinutes } from "./urgency";
import { usePermissions } from "@/lib/auth/useSession";
import { useBranch } from "@/lib/branch/BranchContext";
import { showBranchSelector } from "@/lib/branch/branchScope";
import { storeApi } from "@/features/store-admin/api";
import { ordersApi } from "./api";
import { DealComponentsLine } from "./DealComponents";
import { PRINT_POLICY_DEGRADED_NOTE, useBranchPrintPolicy } from "@/features/printing/api";
import { KitchenPrintButton } from "@/features/printing/PrintActions";
import { Link } from "react-router-dom";
import { ApiProblem } from "@/lib/api/problem";
import { useKitchenBoardAccess } from "@/features/subscription/kitchenAccess";
import { JobTools, JobFilterSelect, JobFilterToggle } from "@/components/shared/JobTools";

/** A 403 from the queue / a kitchen move: the board is not available
 *  on this shop's plan right now. Polling stops and the board explains
 *  — it must never render the empty-queue state. */
export function isKitchenForbidden(error: unknown): boolean {
  return error instanceof ApiProblem && error.status === 403;
}

export type KitchenRefusalReason = "not-in-plan" | "paused" | "unavailable";

/** Why the board is refused, in reason classes — a paused plan is not
 *  "not in your plan", and an unclassified 403 must not claim either.
 *  The verdict wins; the 403 code classifies when the verdict is
 *  stale/unknown. */
export function kitchenRefusalReason(
  verdict: string | undefined,
  error: unknown,
): KitchenRefusalReason {
  if (verdict === "paused") return "paused";
  if (verdict === "not_included") return "not-in-plan";
  const code = error instanceof ApiProblem ? error.code.toLowerCase() : "";
  if (/paused|suspended/.test(code)) return "paused";
  if (/not_included|not_entitled|feature/.test(code)) return "not-in-plan";
  return "unavailable";
}


/**
 * Kitchen screen: a deliberately small, high-visibility view fed by
 * GET /orders/kitchen/queue — a need-to-know projection (no prices, no phone
 * numbers). Polls every 30s and pauses while the tab is hidden.
 *
 * The queue needs a branchId: the global branch context (authorized
 * branches only, persisted per tenant+user) provides it. For a custom role
 * without store.view and no branch assignment we still derive candidate
 * branchIds from live orders (orders.view: Confirmed + Preparing). Honest
 * limit: branch *names* and a branch with zero live orders cannot be
 * discovered that way.
 */
export default function KitchenPage() {
  const queryClient = useQueryClient();
  const { can, canTenant, canInBranch } = usePermissions();
  const branchCtx = useBranch();
  const canReadStore = can(PERM.storeView);
  // Contextual visibility (kitchen.display): known not-included =
  // explain, never poll. Unknown/paused/legacy/included = board as
  // before; a queue 403 (loss mid-service) also stops polling.
  const kitchenAccess = useKitchenBoardAccess();
  const [boardRefused, setBoardRefused] = useState(false);
  const [jobSearch, setJobSearch] = useState("");
  const [jobKind, setJobKind] = useState("");
  const [jobLate, setJobLate] = useState(false);
  const [jobNote, setJobNote] = useState(false);
  const gated = kitchenAccess.notIncluded || boardRefused;
  const boardMayPoll = kitchenAccess.settled && !gated;
  // Acting gates on the branch whose queue is shown, not any branch.
  const canActFor = (branchId: string) => canInBranch(PERM.kitchenUpdate, branchId);
  const branches = useQuery({
    queryKey: ["store", "branches"],
    queryFn: storeApi.listBranches,
    enabled: boardMayPoll && canReadStore && branchCtx.hasTenantWideAccess,
  });
  // Branch discovery for kitchen-only users (see B1 note above).
  const liveConfirmed = useQuery({
    queryKey: ["orders", "list", "kitchen-branch-discovery", "1"],
    queryFn: () => ordersApi.list({ status: "1", page: 1 }),
    enabled: boardMayPoll && !canReadStore && can(PERM.ordersView),
    refetchInterval: visibleRefetchInterval(30_000),
  });
  const livePreparing = useQuery({
    queryKey: ["orders", "list", "kitchen-branch-discovery", "2"],
    queryFn: () => ordersApi.list({ status: "2", page: 1 }),
    enabled: boardMayPoll && !canReadStore && can(PERM.ordersView),
    refetchInterval: visibleRefetchInterval(30_000),
  });
  const [branchId, setBranchId] = useState("");
  const derivedBranchIds = useMemo(() => {
    const ids = new Set<string>();
    for (const o of [...(liveConfirmed.data?.items ?? []), ...(livePreparing.data?.items ?? [])])
      if (o.branchId) ids.add(o.branchId);
    return [...ids];
  }, [liveConfirmed.data, livePreparing.data]);

  const namedBranches = branchCtx.isBranchOnly
    ? branchCtx.branches.map((b) => ({ id: b.branchId, name: b.name }))
    : (branches.data?.items ?? []);
  const activeBranch =
    (branchCtx.selectedBranchId &&
    (namedBranches.some((b) => b.id === branchCtx.selectedBranchId) || branchCtx.isBranchOnly)
      ? branchCtx.selectedBranchId
      : "") ||
    branchId ||
    namedBranches[0]?.id ||
    derivedBranchIds[0] ||
    "";
  const queue = useQuery({
    queryKey: ["orders", "kitchen", activeBranch],
    queryFn: () => ordersApi.kitchenQueue(activeBranch),
    enabled: boardMayPoll && !!activeBranch,
    // Loss mid-service: a 403 stops polling at once (never hammer a
    // refused board, never fake-empty); other errors keep cadence.
    refetchInterval: (query) =>
      isKitchenForbidden(query.state.error) ? false : visibleRefetchInterval(30_000)(),
    retry: false,
  });
  const queueForbidden = isKitchenForbidden(queue.error);
  // A queue 403 also stops branch-discovery/print polling, not just
  // the queue interval: latch into the gated state. Refresh the
  // verdict once so the copy can name the real reason class (paused
  // vs not-in-plan) instead of guessing from a stale verdict.
  const verdictRefreshedForRefusal = useRef(false);
  useEffect(() => {
    if (!queueForbidden) {
      verdictRefreshedForRefusal.current = false;
      return;
    }
    setBoardRefused(true);
    if (!verdictRefreshedForRefusal.current) {
      verdictRefreshedForRefusal.current = true;
      kitchenAccess.refetch();
    }
    // kitchenAccess.refetch is a fresh closure each render; the ref
    // above is what bounds this to once per refusal.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queueForbidden]);
  // Manual retry is the latch reset: after the plan is fixed (paid,
  // restarted, upgraded) staff can re-check without reloading. If the
  // board is still refused, the 403 re-latches at once.
  const retryBoard = () => {
    verdictRefreshedForRefusal.current = false;
    setBoardRefused(false);
    kitchenAccess.refetch();
    void queryClient.invalidateQueries({ queryKey: ["orders", "kitchen"] });
  };
  // Kitchen-ticket printing follows this branch's printer policy
  // (kitchen.view here); a failed policy read degrades to defaults
  // with a plain notice, never silently.
  const printPolicy = useBranchPrintPolicy(
    activeBranch,
    boardMayPoll && !!activeBranch && canInBranch(PERM.kitchenView, activeBranch),
  );
  const canPrintKitchen =
    !!activeBranch &&
    canInBranch(PERM.kitchenView, activeBranch) &&
    !printPolicy.isLoading &&
    printPolicy.settings.kitchenPrintingEnabled;
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const chooseBranch = (id: string) => {
    setBranchId(id);
    branchCtx.selectBranch(id);
  };

  const act = async (orderId: string, orderNumber: string, target: number) => {
    if (busyId !== null) return; // one tap, one move — never double-submit
    setBusyId(orderId);
    setErr(null);
    setMsg(null);
    try {
      await ordersApi.kitchenTransition(orderId, target, null);
      setMsg(
        target === 2
          ? `Order ${orderNumber} — cooking started.`
          : `Order ${orderNumber} — food is ready.`,
      );
      await queryClient.invalidateQueries({ queryKey: ["orders", "kitchen", activeBranch] });
      await queryClient.invalidateQueries({ queryKey: ["orders", "list"] });
      await queryClient.invalidateQueries({ queryKey: ["orders", "counts"] });
      await queryClient.invalidateQueries({ queryKey: ["orders", orderId] });
      await queryClient.invalidateQueries({ queryKey: ["delivery", "board"] });
      await queryClient.invalidateQueries({ queryKey: ["orders", "table-sessions"] });
    } catch (e) {
      if (isKitchenForbidden(e)) {
        setBoardRefused(true);
        kitchenAccess.refetch();
      } else setErr(problemMessage(e));
    } finally {
      setBusyId(null);
    }
  };

  const activeBranchName =
    namedBranches.find((b) => b.id === activeBranch)?.name ??
    (activeBranch
      ? `Branch ${derivedBranchIds.indexOf(activeBranch) + 1} (…${activeBranch.slice(-6)})`
      : null);
  const discovering = !canReadStore && (liveConfirmed.isLoading || livePreparing.isLoading);

  // Ops dashboard header (prototype): Next + guide + KPIs from the
  // real queue. Food only — no money, no customer name/phone.
  const queueOrders = queue.data?.orders ?? [];
  const byStatus = (name: string) => queueOrders.filter((o) => enumName(o.status, ORDER_STATUS) === name);
  const waitingOrders = byStatus("Confirmed");
  const cookingOrders = byStatus("Preparing");
  const readyOrders = byStatus("Ready");
  const oldestOf = (list: typeof queueOrders) =>
    list.length ? [...list].sort((a, b) => Date.parse(a.createdAtUtc) - Date.parse(b.createdAtUtc))[0] : undefined;
  const oldestWaiting = oldestOf(waitingOrders);
  const oldestAny = oldestOf(queueOrders);
  const kitchenNext = !activeBranch
    ? discovering
      ? "Finding your branch…"
      : "No branch yet — kitchen orders will appear here."
    : queue.isLoading && !queue.data
      ? "Loading kitchen orders…"
      : queue.isError && !queue.data
        ? "Kitchen queue could not be checked — try again below."
        : oldestWaiting
          ? `Start cooking ${oldestWaiting.orderNumber} — waiting ${elapsedLabel(oldestWaiting.createdAtUtc)}.`
          : cookingOrders.length
            ? `Finish cooking — ${cookingOrders.length} order${cookingOrders.length === 1 ? "" : "s"} on the fire.`
            : readyOrders.length
              ? `Give out ${readyOrders.length} ready order${readyOrders.length === 1 ? "" : "s"}.`
              : "No orders waiting. All caught up.";

  const discoveryError = !canReadStore && (liveConfirmed.isError || livePreparing.isError);

  if (gated || queueForbidden) {
    const canSeePlan = canTenant(PERM.subscriptionView);
    const reason = kitchenRefusalReason(kitchenAccess.state, queue.error);
    const heading =
      reason === "paused"
        ? "Kitchen board is paused with your plan"
        : reason === "not-in-plan"
          ? "Kitchen board is not in your plan"
          : "Kitchen board is not available right now";
    const body =
      reason === "paused"
        ? canSeePlan
          ? "Your shop's plan is paused right now, so the kitchen board is paused too — this is not the same as the board not being in your plan. Orders are not lost — cooking can still be done from the Orders screen, and kitchen tickets can still print. See Plan & bills for what restarts the plan."
          : "Ask the owner — the shop's plan is paused right now, so the kitchen board is paused too. Orders are not lost — cooking can still be done from the Orders screen."
        : reason === "not-in-plan"
          ? canSeePlan
            ? "Your shop's plan does not include the kitchen board screen right now. Orders are not lost — cooking can still be done from the Orders screen, and kitchen tickets can still print."
            : "Ask the owner — the kitchen screen is not in the shop's plan right now. Orders are not lost — cooking can still be done from the Orders screen."
          : "The kitchen board could not be opened just now. Orders are not lost — cooking can still be done from the Orders screen. If this keeps happening, ask the owner to check the plan in Plan & bills.";
    return (
      <div>
        <PageHeader title="Kitchen" />
        <div className="rounded-card bg-brand-fixed p-4 text-white sm:p-6">
        <SectionCard className="mb-0 text-ink" role="note">
          <h2 className="mb-1 text-base font-semibold">{heading}</h2>
          <p className="text-sm text-muted">{body}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            {can(PERM.ordersView) ? (
              <Link to="/app/orders">
                <Button size="lg">Cook from Orders</Button>
              </Link>
            ) : null}
            {canSeePlan ? (
              <Link to="/app/subscription">
                <Button size="lg" variant="outline">See plans in Plan &amp; bills</Button>
              </Link>
            ) : null}
            <Button size="lg" variant="outline" onClick={retryBoard}>
              Try again
            </Button>
          </div>
        </SectionCard>
        </div>
      </div>
    );
  }

  return (
    // DS-05b declared island: kitchen is always-dark (brand-fixed
    // in both themes); white text/panels inside are island colours.
    <div>
      <PageHeader
        title="Kitchen"
        subtitle="Oldest first: tap Start cooking, then Food is ready when it is done. This board updates by itself — no need to refresh."
        chip={
          activeBranchName
            ? `Working branch: ${activeBranchName}`
            : discovering
              ? "Working branch: finding your branch…"
              : "Working branch: none found yet"
        }
        action={
          showBranchSelector(Math.max(namedBranches.length, derivedBranchIds.length)) ? (
            <Select
              id="kitchenBranch"
              aria-label="Working branch"
              value={activeBranch}
              onChange={(e) => chooseBranch(e.target.value)}
              className="min-h-touch max-w-60 lg:min-h-button"
            >
              {namedBranches.length > 0
                ? namedBranches.map((b) => (
                    <option key={b.id} value={b.id}>{b.name}</option>
                  ))
                : derivedBranchIds.map((id, i) => (
                    <option key={id} value={id}>
                      Branch {i + 1} (…{id.slice(-6)})
                    </option>
                  ))}
            </Select>
          ) : undefined
        }
      />
      <OpsDashboardHeader
        next={kitchenNext}
        guide={["Start cooking", "Food is ready", "Give out", "Done"]}
        kpis={[
          { label: "Waiting to cook", value: queue.data ? waitingOrders.length : "—", urgent: waitingOrders.length > 0, hint: oldestWaiting ? `oldest ${elapsedLabel(oldestWaiting.createdAtUtc)}` : "not started" },
          { label: "Cooking now", value: queue.data ? cookingOrders.length : "—", hint: "on the fire" },
          { label: "Ready — give out", value: queue.data ? readyOrders.length : "—", hint: "waiting to go out" },
          { label: "Oldest wait", value: oldestAny ? elapsedLabel(oldestAny.createdAtUtc) : queue.data ? "—" : "—", urgent: !!oldestAny && orderAgeMinutes(oldestAny.createdAtUtc) >= unacceptedThresholdMinutes(), hint: queue.data?.hasMore ? `of ${queue.data.totalCount} in queue` : "in this queue" },
        ]}
      />
      <JobTools
        job="Kitchen"
        search={jobSearch}
        onSearch={setJobSearch}
        searchLabel="Search order no or food"
        activeFilters={[
          ...(jobKind ? [{ label: `Food for: ${jobKind}`, onRemove: () => setJobKind("") }] : []),
          ...(jobLate ? [{ label: "Late only", onRemove: () => setJobLate(false) }] : []),
          ...(jobNote ? [{ label: "Kitchen note", onRemove: () => setJobNote(false) }] : []),
        ]}
        onClearFilters={() => { setJobKind(""); setJobLate(false); setJobNote(false); setJobSearch(""); }}
        filterFields={<>
          <JobFilterSelect label="Food for" value={jobKind} onChange={setJobKind} options={[["", "All kinds"], ["Delivery", "Delivery"], ["Pickup", "Pickup"], ["Dine-in", "Table"]]} />
          <JobFilterToggle label="Late only (10+ min)" on={jobLate} onToggle={() => setJobLate((v) => !v)} />
          <JobFilterToggle label="With kitchen note" on={jobNote} onToggle={() => setJobNote((v) => !v)} />
        </>}
        options={[
          { label: "Mark food sold out", note: "Tell the counter fast; customers stop ordering it.", to: "/app/menu/products" },
          { label: "New order sound", note: "Sound when accepted food reaches the kitchen.", to: "/app/settings?section=preferences" },
          { label: "Cook from Orders", note: "Basic-plan fallback when the Kitchen board is not included.", to: "/app/orders" },
        ]}
      />
      <div className="kitchen-root min-h-[60vh] rounded-card bg-brand-fixed p-4 text-white sm:p-6">
      {err ? <div className="mb-4"><ErrorState message={err} /></div> : null}
      {msg ? <div className="mb-4" aria-live="polite"><SuccessNote>{msg}</SuccessNote></div> : null}
      {branches.isError ? (
        <div className="mb-4">
          <ErrorState message={problemMessage(branches.error)} onRetry={() => void branches.refetch()} />
        </div>
      ) : null}
      {discoveryError ? (
        <div className="mb-4">
          <ErrorState
            message={problemMessage(liveConfirmed.error ?? livePreparing.error)}
            onRetry={() => {
              void liveConfirmed.refetch();
              void livePreparing.refetch();
            }}
          />
        </div>
      ) : null}
      {printPolicy.degraded ? (
        <p className="mb-4 rounded-card bg-white/10 p-4 text-center" role="note">
          {PRINT_POLICY_DEGRADED_NOTE}
        </p>
      ) : null}
      <StaleDataBanner show={queue.isError && !!queue.data} />
      {queue.isError && !queue.data ? <ErrorState message={problemMessage(queue.error)} onRetry={() => void queue.refetch()} /> : null}
      {activeBranch && queue.isLoading ? (
        <p role="status" className="rounded-card bg-white/10 p-8 text-center text-xl">Loading kitchen orders…</p>
      ) : null}
      {!activeBranch && !discovering && !discoveryError ? (
        <p className="rounded-card bg-white/10 p-8 text-center text-xl">
          {canReadStore
            ? "No branch yet. Once the owner adds a branch, its kitchen orders will appear here."
            : "No branch found yet. This screen finds your branch from live orders — when an order is accepted, it will appear here. If orders are waiting and nothing shows, ask the owner to check your kitchen access."}
        </p>
      ) : null}
      {discovering && !activeBranch ? (
        <p role="status" className="rounded-card bg-white/10 p-8 text-center text-xl">Finding your branch…</p>
      ) : null}
      {queue.data?.hasMore ? (
        <p className="mb-4 rounded-card bg-white/10 p-4 text-center">
          Showing the oldest {queue.data.orders.length} of {queue.data.totalCount} orders. Finish
          some and newer orders will appear.
        </p>
      ) : null}
      {queue.data && queue.data.orders.length === 0 ? (
        <p className="rounded-card bg-white/10 p-8 text-center text-xl">No orders waiting. All caught up.</p>
      ) : null}
      {!canActFor(activeBranch) && (queue.data?.orders.length ?? 0) > 0 ? (
        <p className="mb-4 rounded-card bg-white/10 p-4 text-center">
          You can see the queue, but your access does not include starting or finishing orders.
        </p>
      ) : null}
      {(() => {
        const orders = (queue.data?.orders ?? []).filter((o) => {
          const q = jobSearch.trim().toLowerCase();
          if (q && !`${o.orderNumber} ${o.items.map((i) => i.productName).join(" ")}`.toLowerCase().includes(q)) return false;
          if (jobKind && orderTypeLabel(o.orderType) !== jobKind && !(jobKind === "Dine-in" && dineInTableLabel(o))) return false;
          if (jobLate && orderAgeMinutes(o.createdAtUtc) < 10) return false;
          if (jobNote && !o.notes && !o.items.some((i) => i.notes || i.prepNotes)) return false;
          return true;
        });
        const columns = [
          { title: "Not started", hint: "Tap Start cooking when the pan goes on.", list: orders.filter((o) => enumName(o.status, ORDER_STATUS) === "Confirmed") },
          { title: "Cooking now", hint: "Tap Food is ready when it leaves the pass.", list: orders.filter((o) => !["Confirmed", "Ready"].includes(enumName(o.status, ORDER_STATUS))) },
          { title: "Ready — give out", hint: "Counter, rider or waiter gives it out.", list: orders.filter((o) => enumName(o.status, ORDER_STATUS) === "Ready") },
        ];
        return (
          <div className="grid items-start gap-3 min-[700px]:grid-cols-3">
            {columns.map((col) => (
              <section key={col.title} aria-label={col.title} className="min-w-0 rounded-card bg-white/10 p-2.5 shadow-none">
                <h2 className="text-base font-extrabold leading-6">
                  {col.title} ({col.list.length})
                </h2>
                <p className="mb-2.5 text-xs leading-4 text-white/85">{col.hint}</p>
                {col.list.length === 0 ? (
                  <p className="rounded-card bg-white/10 p-3 text-center text-sm">Nothing here.</p>
                ) : null}
                <div className="grid gap-2">
                  {col.list.map((o) => {
                    const status = enumName(o.status, ORDER_STATUS);
                    const stage = orderStage(o.status) ?? 2;
                    const late = orderAgeMinutes(o.createdAtUtc) >= unacceptedThresholdMinutes();
                    return (
                      <article
                        key={o.id}
                        className={`min-w-0 rounded-card border border-line bg-surface p-2.5 text-ink shadow-none ${late ? "border-s-4 border-s-danger" : ""}`}
                      >
                        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                          <span className="text-base font-extrabold leading-6">
                            <bdi>{o.orderNumber}</bdi>
                          </span>
                          <span className="rounded-badge bg-brand-soft px-1.5 py-0.5 text-[11px] font-bold text-brand-deep">
                            {dineInTableLabel(o) ?? orderTypeLabel(o.orderType)}
                          </span>
                          {late ? (
                            <span className="rounded-badge bg-danger-soft px-1.5 py-0.5 text-[11px] font-bold text-danger" role="alert">
                              {status === "Confirmed" ? "Waiting to start — long" : status === "Ready" ? "Ready — long" : "Cooking long"}
                            </span>
                          ) : null}
                          <span className={`ms-auto flex items-center gap-1 text-[13px] font-semibold ${late ? "text-danger" : "text-warning"}`}>
                            <Clock className="h-4 w-4 shrink-0" aria-hidden /> {elapsedLabel(o.createdAtUtc)}
                          </span>
                        </div>
                        <ul className="mt-1 space-y-0.5 text-[15px] leading-[21px]">
                          {o.items.map((item) => (
                            <li key={item.id} className="min-w-0 break-words">
                              <bdi className="font-bold">{item.quantity} ×</bdi> {item.productName}
                              {item.variantName ? ` (${item.variantName})` : ""}
                              <DealComponentsLine item={item} mode="cook" />
                              {item.modifiers.length > 0 ? (
                                <span className="block ps-6 text-sm text-muted">{item.modifiers.map((m) => m.modifierName).join(", ")}</span>
                              ) : null}
                              {item.notes ? <span className="block ps-6 text-sm text-muted">Note: {item.notes}</span> : null}
                              {item.prepNotes ? <span className="block ps-6 text-sm font-medium text-warning">{item.prepNotes}</span> : null}
                            </li>
                          ))}
                        </ul>
                        {o.notes ? <p className="mt-1 break-words text-sm text-muted">Order note: {o.notes}</p> : null}
                        <OrderStepper stage={stage} className="mt-1.5" />
                        <NowLine
                          className="mt-0.5"
                          text={
                            status === "Confirmed"
                              ? "Accepted — tap Start cooking."
                              : status === "Ready"
                                ? "Food is ready. Give it out now."
                                : "Cooking now — tap Food is ready when done."
                          }
                        />
                        {canActFor(activeBranch) && status === "Confirmed" ? (
                          <Button
                            size="lg"
                            className="mt-2 w-full"
                            disabled={busyId !== null}
                            aria-label={`Start cooking order ${o.orderNumber}`}
                            onClick={() => void act(o.id, o.orderNumber, 2)}
                          >
                            <ChefHat className="h-5 w-5" aria-hidden />
                            {busyId === o.id ? "Please wait…" : "Start cooking"}
                          </Button>
                        ) : canActFor(activeBranch) && status !== "Confirmed" && status !== "Ready" ? (
                          <Button
                            variant="accent"
                            size="lg"
                            className="mt-2 w-full"
                            disabled={busyId !== null}
                            aria-label={`Mark order ${o.orderNumber} ready`}
                            onClick={() => void act(o.id, o.orderNumber, 3)}
                          >
                            <CheckCircle2 className="h-5 w-5" aria-hidden />
                            {busyId === o.id ? "Please wait…" : "Food is ready"}
                          </Button>
                        ) : status === "Ready" && can(PERM.ordersView) ? (
                          <Link
                            to="/app/orders?group=ready"
                            aria-label={`Give out order ${o.orderNumber} in Orders`}
                            className="mt-2 inline-flex min-h-touch w-full items-center justify-center rounded-control bg-brand px-3 text-base font-semibold text-on-brand lg:min-h-control"
                          >
                            Give out in Orders
                          </Link>
                        ) : null}
                        {canPrintKitchen ? (
                          <KitchenPrintButton order={o} branchName={activeBranchName} onError={setErr} />
                        ) : null}
                      </article>
                    );
                  })}
                </div>
              </section>
            ))}
          </div>
        );
      })()}
      </div>
    </div>
  );
}
