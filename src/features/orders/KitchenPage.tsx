import { visibleRefetchInterval } from "@/lib/polling";
import { PERM } from "@/lib/permissions";
import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Bike, CheckCircle2, ChefHat, Clock, MoreHorizontal, ShoppingBag, UtensilsCrossed, Volume2, VolumeX } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/input";
import { ErrorState, PageHeader, SectionCard, StaleDataBanner, SuccessNote, problemMessage } from "@/components/shared";
import { NowLine, OpsDashboardHeader, OrderStepper, orderStage } from "@/components/shared/OpsDashboard";
import { elapsedLabel } from "@/lib/format";
import { enumName } from "@/lib/utils";
import { ORDER_STATUS } from "@/lib/enums";
import { dineInTableLabel, orderTypeLabel } from "./model";
import { orderAgeMinutes } from "./urgency";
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
import { Dialog } from "@/components/ui/dialog";
import PauseOrdersShortcut from "./PauseOrdersShortcut";
import { MarkSoldOutSheet } from "./todayExtras";
import { catalogApi, publishAffectedMenus, publishOutcomeNote } from "@/features/catalog/api";
import { useOrderSound } from "@/lib/orderAlerts";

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
  const [moreOrder, setMoreOrder] = useState<string | null>(null);
  const [soldOutOpen, setSoldOutOpen] = useState(false);
  const { soundMode, setSound } = useOrderSound();
  const soundOn = soundMode === "on";
  const canMarkSoldOut = canTenant(PERM.catalogManage);
  const soldOutMenu = useQuery({
    queryKey: ["catalog", "menus", "default"],
    queryFn: catalogApi.getDefaultMenu,
    enabled: soldOutOpen && canMarkSoldOut,
  });
  const soldOutDetail = useQuery({
    queryKey: ["catalog", "menus", soldOutMenu.data?.id],
    queryFn: () => catalogApi.getMenu(soldOutMenu.data!.id),
    enabled: soldOutOpen && canMarkSoldOut && !!soldOutMenu.data?.id,
  });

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
          { label: "Late (15+ min)", value: queue.data ? queueOrders.filter((o) => orderAgeMinutes(o.createdAtUtc) >= 15).length : "—", urgent: queueOrders.some((o) => orderAgeMinutes(o.createdAtUtc) >= 15), hint: oldestAny ? `oldest ${elapsedLabel(oldestAny.createdAtUtc)}` : "none late" },
        ]}
      />
      {(() => {
        const inKitchen = waitingOrders.length + cookingOrders.length;
        const load = inKitchen <= 2 ? 0 : inKitchen <= 5 ? 1 : inKitchen <= 8 ? 2 : 3;
        const loadWords = ["Quiet", "Steady", "Busy", "Very busy"][load];
        return (
          <section aria-label="Kitchen load" className="mb-3 rounded-card border border-line bg-surface p-3">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <b className="text-sm">Kitchen load: {queue.data ? loadWords : "—"}</b>
              <span className="text-xs text-muted">
                {queue.data ? `${inKitchen} order${inKitchen === 1 ? "" : "s"} waiting or cooking` : "checking…"}
              </span>
              <span className="ms-auto flex items-center gap-2">
                <span className="text-xs font-semibold text-muted">New-order sound</span>
                <button
                  type="button"
                  aria-pressed={soundOn}
                  aria-label={`New-order sound ${soundOn ? "on" : "off"} — tap to turn ${soundOn ? "off" : "on"}`}
                  onClick={() => setSound(soundOn ? "off" : "on")}
                  className="inline-flex min-h-touch items-center gap-1.5 rounded-control border border-line px-2.5 text-sm font-semibold lg:min-h-control"
                >
                  {soundOn ? <Volume2 className="h-4 w-4" aria-hidden /> : <VolumeX className="h-4 w-4" aria-hidden />}
                  {soundOn ? "On" : "Off"}
                </button>
              </span>
            </div>
            <div className="mt-2 grid grid-cols-4 gap-1" aria-hidden>
              {[0, 1, 2, 3].map((i) => (
                <span key={i} className={`h-2 rounded-full ${queue.data && i <= load ? (load >= 3 ? "bg-danger" : load === 2 ? "bg-warning" : "bg-brand") : "bg-line"}`} />
              ))}
            </div>
            <div className="mt-1 flex justify-between text-[11px] font-semibold text-muted" aria-hidden>
              <span>Quiet</span><span>Steady</span><span>Busy</span><span>Very busy</span>
            </div>
            {queue.data && load >= 3 ? (
              <div className="mt-2">
                <p className="text-sm text-muted">Kitchen is very busy. Owner or manager can pause new orders for a short time — accepted orders keep cooking.</p>
                <PauseOrdersShortcut planBlocked={false} knownBranches={branches.data?.items} />
              </div>
            ) : null}
          </section>
        );
      })()}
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
                {col.title === "Not started" ? (() => {
                  const counts = new Map<string, number>();
                  for (const o of col.list) for (const i of o.items) counts.set(i.productName, (counts.get(i.productName) ?? 0) + 1);
                  const together = [...counts.entries()].filter(([, n]) => n >= 2);
                  return together.length ? (
                    <p className="mb-2 rounded-control bg-white/10 px-2 py-1.5 text-xs font-semibold" role="note">
                      Cook together: {together.map(([name, n]) => `${name} in ${n} waiting orders`).join(" · ")}
                    </p>
                  ) : null;
                })() : null}
                {col.list.length === 0 ? (
                  <p className="rounded-card bg-white/10 p-3 text-center text-sm">Nothing here.</p>
                ) : null}
                <div className="grid gap-2">
                  {col.list.map((o) => {
                    const status = enumName(o.status, ORDER_STATUS);
                    const stage = orderStage(o.status) ?? 2;
                    const ageMin = orderAgeMinutes(o.createdAtUtc);
                    const late = ageMin >= 15;
                    return (
                      <article
                        key={o.id}
                        className={`min-w-0 rounded-card border border-line bg-surface p-2.5 text-ink shadow-none ${late ? "border-s-4 border-s-danger" : ""}`}
                      >
                        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                          <span className="text-base font-extrabold leading-6">
                            <bdi>{o.orderNumber}</bdi>
                          </span>
                          <span className="inline-flex items-center gap-1 rounded-badge bg-brand-soft px-1.5 py-0.5 text-[11px] font-bold text-brand-deep">
                            {dineInTableLabel(o) ? <UtensilsCrossed className="h-3.5 w-3.5" aria-hidden /> : orderTypeLabel(o.orderType) === "Delivery" ? <Bike className="h-3.5 w-3.5" aria-hidden /> : <ShoppingBag className="h-3.5 w-3.5" aria-hidden />}
                            {dineInTableLabel(o) ?? orderTypeLabel(o.orderType)}
                          </span>
                          <button
                            type="button"
                            aria-label={`More for order ${o.orderNumber}`}
                            onClick={() => setMoreOrder(o.id)}
                            className="inline-flex min-h-touch min-w-touch items-center justify-center rounded-control border border-line lg:min-h-control lg:min-w-control"
                          >
                            <MoreHorizontal className="h-5 w-5" aria-hidden />
                          </button>
                          {late ? (
                            <span className="rounded-badge bg-danger-soft px-1.5 py-0.5 text-[11px] font-bold text-danger" role="alert">
                              {status === "Confirmed" ? "Waiting to start — long" : status === "Ready" ? "Ready — long" : "Cooking long"}
                            </span>
                          ) : null}
                          <span className={`ms-auto flex items-center gap-1 text-[13px] font-semibold ${ageMin >= 20 ? "text-danger" : ageMin >= 12 ? "text-warning" : "text-muted"}`}>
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
                        <span className="block text-[12.5px] leading-[18px] text-muted">
                          Step {status === "Confirmed" ? 2 : status === "Ready" ? 4 : 3} of 4 · Next:{" "}
                          {status === "Ready" ? "Counter gives out" : "Kitchen"}
                        </span>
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
                            to="/app/orders?stage=ready"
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
      {(() => {
        const o = queueOrders.find((x) => x.id === moreOrder);
        if (!o) return null;
        const status = enumName(o.status, ORDER_STATUS);
        return (
          <Dialog open onClose={() => setMoreOrder(null)} title={`Order ${o.orderNumber}`} mobileSheet>
            <div className="grid gap-2">
              <p className="text-sm text-muted">
                {dineInTableLabel(o) ?? orderTypeLabel(o.orderType)} · waiting {elapsedLabel(o.createdAtUtc)}.
                Kitchen sees food only — no money, no customer phone.
              </p>
              <Button
                variant="outline" size="lg" className="min-h-touch justify-start"
                onClick={() => { setMoreOrder(null); setSoldOutOpen(true); }}
              >
                Food finished — tell counter
              </Button>
              {status === "Ready" ? (
                <p className="rounded-control bg-warning-soft px-3 py-2 text-sm" role="note">
                  Not ready after all? Tell the counter now — do not give it out. There is no
                  “back to Cooking” tap yet, so the counter handles it from Orders.
                </p>
              ) : null}
              {can(PERM.ordersView) ? (
                <Link to={`/app/orders/${o.id}`} className="inline-flex min-h-touch items-center rounded-control border border-line px-3 text-sm font-semibold">
                  Open full order
                </Link>
              ) : null}
            </div>
          </Dialog>
        );
      })()}
      {canMarkSoldOut ? (
        <MarkSoldOutSheet
          open={soldOutOpen}
          onClose={() => setSoldOutOpen(false)}
          foods={(soldOutDetail.data?.items ?? []).map((i) => ({ id: i.id, name: i.productName, isAvailable: i.isAvailable !== false }))}
          onMark={async (food, mode) => {
            if (!soldOutMenu.data) throw new Error("Menu is still loading — wait a moment and tap again.");
            await catalogApi.bulkAvailability({ menuId: soldOutMenu.data.id, menuItemIds: [food.id], target: 0, isAvailable: false, branchId: null, soldOutMode: mode });
            const outcome = await publishAffectedMenus({ onlyMenuIds: [soldOutMenu.data.id] });
            await queryClient.invalidateQueries({ queryKey: ["catalog"] });
            if (outcome.failed.length > 0)
              throw new Error(`${food.name} is marked sold out, but customers do not see it yet. Tap “Mark sold out” again to put it live.`);
            setMsg(`${mode === "today" ? `${food.name} is sold out today. It comes back tomorrow morning by itself.` : `${food.name} is sold out until you turn it back on in Menu.`} Orders already accepted still cook. ${publishOutcomeNote(outcome)}`);
          }}
        />
      ) : (
        <Dialog open={soldOutOpen} onClose={() => setSoldOutOpen(false)} title="Food finished — tell counter" mobileSheet>
          <p className="text-sm text-muted">
            Tell the counter which food is finished. Counter or manager marks it sold out in
            Menu so customers stop ordering it. Orders already accepted still cook. Turn it
            back on in Menu when food is back.
          </p>
          {can(PERM.ordersView) ? (
            <Link to="/app/orders" className="mt-3 inline-flex min-h-touch items-center rounded-control bg-brand px-3 font-semibold text-on-brand">
              Go to Orders (counter)
            </Link>
          ) : null}
        </Dialog>
      )}
    </div>
  );
}
