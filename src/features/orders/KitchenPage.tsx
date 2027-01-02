import { visibleRefetchInterval } from "@/lib/polling";
import { PERM } from "@/lib/permissions";
import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Ban, Bike, Check, Flame, MoreHorizontal, ShoppingBag, UtensilsCrossed, Volume2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { ErrorState, PageHeader, SectionCard, StaleDataBanner, SuccessNote, problemMessage } from "@/components/shared";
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
          ? `✓ Start cooking — ${orderNumber}. Next step: Food is ready.`
          : `✓ Food is ready — ${orderNumber}. Next: give out.`,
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
            ? `Watch the pass — ${cookingOrders.length} cooking, none waiting to start.`
            : readyOrders.length
              ? `Give out ${readyOrders.length} ready order${readyOrders.length === 1 ? "" : "s"}.`
              : "All caught up. New accepted orders will appear here.";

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
        <p className="mb-3 text-sm text-muted">Cook only — food, notes and time. No money, no customer phone. Oldest first.</p>
        <SectionCard className="mb-0 text-center" role="note">
          <h2 className="mb-1 text-base font-semibold">{heading}</h2>
          <p className="text-sm text-muted">{body}</p>
          <div className="mt-3 flex flex-wrap justify-center gap-2">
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
    );
  }

  const lateCount = [...waitingOrders, ...cookingOrders, ...readyOrders].filter((o) => orderAgeMinutes(o.createdAtUtc) >= 15).length;
  const inKitchen = waitingOrders.length + cookingOrders.length;
  const load =
    inKitchen >= 7
      ? { word: "Very busy", pct: 92 }
      : inKitchen >= 5
        ? { word: "Busy", pct: 68 }
        : inKitchen >= 3
          ? { word: "Steady", pct: 42 }
          : { word: "Quiet", pct: 18 };
  const filtering = jobSearch.trim() !== "" || jobKind !== "" || jobLate;

  return (
    <div>
      <PageHeader
        title="Kitchen"
        chip={
          queue.data
            ? waitingOrders.length > 0
              ? <span className="text-danger">{waitingOrders.length} waiting to cook</span>
              : "All caught up"
            : discovering
              ? "Finding your branch…"
              : "Checking…"
        }
        fact={activeBranchName ? `Working branch: ${activeBranchName}` : undefined}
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
      <p className="mb-3 text-sm text-muted">Cook only — food, notes and time. No money, no customer phone. Oldest first.</p>
      <p className="mb-2.5 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-card bg-brand-fixed px-3.5 py-2.5 text-[15px] text-white shadow-none">
        <b className="text-accent">Next:</b>
        <span className="min-w-0 break-words">{kitchenNext}</span>
      </p>
      <ol aria-label="How this job goes" className="mb-2.5 flex flex-wrap gap-2">
        {["Start cooking", "Food is ready", "Give out", "Done"].map((step, i) => (
          <li key={step} className="flex items-center gap-1.5 rounded-full border border-line bg-surface px-3 py-1.5 text-[13px] shadow-none">
            <b className="text-brand-deep">{i + 1}</b> {step}
          </li>
        ))}
      </ol>
      <div className="mb-3 grid grid-cols-2 gap-2.5 min-[700px]:grid-cols-4">
        {[
          { label: "Waiting to cook", value: queue.data ? waitingOrders.length : "—", hint: waitingOrders.length ? `oldest ${elapsedLabel(oldestWaiting!.createdAtUtc)}` : "nothing waiting", hot: waitingOrders.length > 0 },
          { label: "Cooking now", value: queue.data ? cookingOrders.length : "—", hint: "on the fire", hot: false },
          { label: "Ready — give out", value: queue.data ? readyOrders.length : "—", hint: "counter / rider / waiter", hot: false },
          { label: "Late (15+ min)", value: queue.data ? lateCount : "—", hint: "cook these first", hot: false },
        ].map((kpi) => (
          <div key={kpi.label} className={`min-w-0 rounded-card border p-3 shadow-none ${kpi.hot ? "border-danger/50 bg-danger-soft" : "border-line bg-surface"}`}>
            <p className="text-xs font-semibold text-muted">{kpi.label}</p>
            <p className={`text-[26px] font-extrabold leading-8 tabular-nums ${kpi.hot ? "text-danger" : "text-ink"}`}>{kpi.value}</p>
            <p className="text-xs text-muted">{kpi.hint}</p>
          </div>
        ))}
      </div>
      <section aria-label="Kitchen load" className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-card border border-line bg-surface px-3 py-2.5 shadow-none">
        <b className="text-sm">Kitchen load: {queue.data ? load.word : "—"}</b>
        <span className="text-[13px] text-muted">
          {queue.data ? `${inKitchen} order${inKitchen === 1 ? "" : "s"} in kitchen` : "checking…"}
        </span>
        <span className="h-2 min-w-[120px] flex-1 overflow-hidden rounded-full bg-line" aria-hidden>
          <span className="block h-full rounded-full bg-accent" style={{ width: queue.data ? `${load.pct}%` : "0%" }} />
        </span>
        {queue.data && load.word === "Very busy" ? (
          <PauseOrdersShortcut planBlocked={false} knownBranches={branches.data?.items} />
        ) : null}
        <button
          type="button"
          aria-pressed={soundOn}
          onClick={() => setSound(soundOn ? "off" : "on")}
          className="inline-flex min-h-touch items-center gap-1.5 rounded-control border border-line bg-surface px-3 text-sm font-semibold lg:min-h-control"
        >
          <Volume2 className="h-4 w-4" aria-hidden />
          New order sound: {soundOn ? "On" : "Off"}
        </button>
      </section>
      <div className="mb-3 flex flex-wrap gap-2">
        <Input
          aria-label="Search food or order number"
          placeholder="Search food or order no…"
          value={jobSearch}
          onChange={(e) => setJobSearch(e.target.value)}
          className="min-h-touch min-w-[160px] flex-[1_1_160px] lg:min-h-control"
        />
        <Select
          id="kitchenKind"
          aria-label="Order kind"
          value={jobKind}
          onChange={(e) => setJobKind(e.target.value)}
          className="min-h-touch w-auto min-w-[140px] flex-none lg:min-h-control"
        >
          <option value="">All kinds</option>
          <option value="Delivery">Delivery</option>
          <option value="Pickup">Pickup</option>
          <option value="Table">Table</option>
        </Select>
        <button
          type="button"
          aria-pressed={jobLate}
          onClick={() => setJobLate((v) => !v)}
          className={`inline-flex min-h-touch items-center rounded-control border px-3 text-sm font-semibold lg:min-h-control ${jobLate ? "border-accent bg-warning-soft text-ink" : "border-line bg-surface"}`}
        >
          Late only
        </button>
        <button
          type="button"
          onClick={() => setSoldOutOpen(true)}
          className="inline-flex min-h-touch items-center gap-1.5 rounded-control border border-line bg-surface px-3 text-sm font-semibold lg:min-h-control"
        >
          <Ban className="h-4 w-4" aria-hidden />
          Mark sold out
        </button>
      </div>
      {err ? <div className="mb-3"><ErrorState message={err} /></div> : null}
      {msg ? <div className="mb-3" aria-live="polite"><SuccessNote>{msg}</SuccessNote></div> : null}
      {branches.isError ? (
        <div className="mb-3">
          <ErrorState message={problemMessage(branches.error)} onRetry={() => void branches.refetch()} />
        </div>
      ) : null}
      {discoveryError ? (
        <div className="mb-3">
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
        <p className="mb-3 rounded-card border border-line bg-surface p-4 text-center" role="note">
          {PRINT_POLICY_DEGRADED_NOTE}
        </p>
      ) : null}
      <StaleDataBanner show={queue.isError && !!queue.data} />
      {queue.isError && !queue.data ? <ErrorState message={problemMessage(queue.error)} onRetry={() => void queue.refetch()} /> : null}
      {activeBranch && queue.isLoading ? (
        <p role="status" className="rounded-card border border-line bg-surface p-8 text-center text-xl">Loading kitchen orders…</p>
      ) : null}
      {!activeBranch && !discovering && !discoveryError ? (
        <p className="rounded-card border border-line bg-surface p-8 text-center text-xl">
          {canReadStore
            ? "No branch yet. Once the owner adds a branch, its kitchen orders will appear here."
            : "No branch found yet. This screen finds your branch from live orders — when an order is accepted, it will appear here. If orders are waiting and nothing shows, ask the owner to check your kitchen access."}
        </p>
      ) : null}
      {discovering && !activeBranch ? (
        <p role="status" className="rounded-card border border-line bg-surface p-8 text-center text-xl">Finding your branch…</p>
      ) : null}
      {queue.data?.hasMore ? (
        <p className="mb-3 rounded-card border border-line bg-surface p-4 text-center">
          Showing the oldest {queue.data.orders.length} of {queue.data.totalCount} orders. Finish
          some and newer orders will appear.
        </p>
      ) : null}
      {!canActFor(activeBranch) && (queue.data?.orders.length ?? 0) > 0 ? (
        <p className="mb-3 rounded-card border border-line bg-surface p-4 text-center">
          You can see the queue, but your access does not include starting or finishing orders.
        </p>
      ) : null}
      {queue.data ? (() => {
        const orders = queueOrders.filter((o) => {
          const q = jobSearch.trim().toLowerCase();
          if (q && !`${o.orderNumber} ${o.items.map((i) => i.productName).join(" ")}`.toLowerCase().includes(q)) return false;
          if (jobKind === "Table" && !dineInTableLabel(o)) return false;
          if (jobKind === "Pickup" && !["Takeaway", "Walk-in"].includes(orderTypeLabel(o.orderType))) return false;
          if (jobKind === "Delivery" && orderTypeLabel(o.orderType) !== "Delivery") return false;
          if (jobLate && orderAgeMinutes(o.createdAtUtc) < 15) return false;
          return true;
        });
        const columns = [
          { title: "Not started", hint: "Tap Start cooking when the pan goes on.", total: waitingOrders.length, list: orders.filter((o) => enumName(o.status, ORDER_STATUS) === "Confirmed"), empty: <>Nothing waiting.<br />Accepted orders appear here, oldest first.</> },
          { title: "Cooking now", hint: "Tap Food is ready when it leaves the pass.", total: cookingOrders.length, list: orders.filter((o) => enumName(o.status, ORDER_STATUS) === "Preparing"), empty: <>Nothing on the fire yet.<br />Start an order from Not started.</> },
          { title: "Ready — give out", hint: "Counter, rider or waiter gives it out. Kitchen only taps Given out.", total: readyOrders.length, list: orders.filter((o) => enumName(o.status, ORDER_STATUS) === "Ready"), empty: <>Nothing ready yet.<br />Finished food waits here to go out.</> },
        ];
        return (
          <div className="grid items-start gap-3 min-[700px]:grid-cols-3">
            {columns.map((col) => (
              <section key={col.title} aria-label={col.title} className="min-w-0 rounded-card border border-line bg-surface p-2.5 shadow-none min-[700px]:min-h-[300px]">
                <h2 className="flex items-center gap-2 text-base font-bold leading-6">
                  {col.title}
                  <span className={`rounded-full px-2 py-px text-xs font-bold text-white ${col.title === "Not started" ? "bg-danger" : col.title === "Ready — give out" ? "bg-brand" : "bg-brand-fixed"}`}>
                    {col.total}
                  </span>
                </h2>
                <p className="mb-2.5 mt-0.5 text-xs leading-4 text-muted">{col.hint}</p>
                {col.title === "Not started" ? (() => {
                  const counts = new Map<string, { qty: number; orders: number }>();
                  for (const o of waitingOrders)
                    for (const i of o.items) {
                      const c = counts.get(i.productName) ?? { qty: 0, orders: 0 };
                      c.qty += i.quantity;
                      c.orders += 1;
                      counts.set(i.productName, c);
                    }
                  const together = [...counts.entries()].filter(([, c]) => c.orders >= 2);
                  return together.length ? (
                    <p className="mb-2.5 rounded-control border border-dashed border-accent bg-warning-soft px-2.5 py-2 text-[13px]" role="note">
                      <b>Cook together:</b> {together.map(([name, c]) => `${c.qty}× ${name} in ${c.orders} orders`).join(" · ")}
                    </p>
                  ) : null;
                })() : null}
                {col.list.length === 0 ? (
                  <p className="rounded-card border border-dashed border-line p-4 text-center text-sm leading-6 text-muted">
                    {filtering && col.total > 0 ? "No orders here match your search or filters." : col.empty}
                  </p>
                ) : null}
                <div className="grid gap-2.5">
                  {col.list.map((o) => {
                    const status = enumName(o.status, ORDER_STATUS);
                    const ageMin = orderAgeMinutes(o.createdAtUtc);
                    const late = ageMin >= 15;
                    const kind = o.tableName?.trim() || orderTypeLabel(o.orderType);
                    const step = status === "Confirmed" ? 2 : status === "Ready" ? 4 : 3;
                    const nextOwner =
                      status !== "Ready"
                        ? "Kitchen"
                        : orderTypeLabel(o.orderType) === "Delivery"
                          ? "Rider"
                          : dineInTableLabel(o)
                            ? "Waiter"
                            : "Counter";
                    const now =
                      status === "Confirmed"
                        ? "Accepted — pan on, tap Start."
                        : status === "Ready"
                          ? orderTypeLabel(o.orderType) === "Delivery"
                            ? "Ready — rider takes it."
                            : dineInTableLabel(o)
                              ? `Ready — waiter serves ${kind}.`
                              : "Ready — counter hands over."
                          : "Cooking — tap at the pass.";
                    return (
                      <article
                        key={o.id}
                        className={`min-w-0 rounded-card border border-line border-s-4 bg-bg p-2.5 text-ink shadow-none ${late ? "border-s-danger" : "border-s-line"}`}
                      >
                        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                          <span className="text-base font-extrabold leading-6">
                            <bdi>{o.orderNumber}</bdi>
                          </span>
                          <span className="inline-flex items-center gap-1 rounded-full bg-brand-soft px-2 py-0.5 text-[11px] font-bold text-brand-deep">
                            {dineInTableLabel(o) ? <UtensilsCrossed className="h-3.5 w-3.5" aria-hidden /> : orderTypeLabel(o.orderType) === "Delivery" ? <Bike className="h-3.5 w-3.5" aria-hidden /> : <ShoppingBag className="h-3.5 w-3.5" aria-hidden />}
                            {kind}
                          </span>
                          {late ? (
                            <span className="rounded-full bg-danger-soft px-2 py-0.5 text-[11px] font-bold text-danger max-[1023px]:hidden" role="alert">
                              Late
                            </span>
                          ) : null}
                          <span className={`ms-auto text-[13px] font-bold ${ageMin >= 20 ? "text-danger" : ageMin >= 12 ? "text-warning" : "text-muted"}`}>
                            {elapsedLabel(o.createdAtUtc)}
                          </span>
                        </div>
                        <div className="mt-1.5 flex items-center" aria-label={`Step ${step} of 4. Next: ${nextOwner}`}>
                          {[1, 2, 3, 4].map((s) => (
                            <span key={s} className={`flex min-w-0 items-center ${s > 1 ? "flex-1" : ""}`} aria-hidden>
                              {s > 1 ? <span className={`h-0.5 min-w-[6px] flex-1 ${s < step ? "bg-brand" : "bg-line"}`} /> : null}
                              <span
                                className={`grid shrink-0 place-items-center rounded-full text-[10px] font-extrabold ${
                                  s < step
                                    ? "h-[15px] w-[15px] bg-brand text-on-brand"
                                    : s === step
                                      ? "h-[18px] w-[18px] bg-accent text-accent-foreground"
                                      : "h-[15px] w-[15px] bg-brand-soft text-muted"
                                }`}
                              >
                                {s < step ? "✓" : s}
                              </span>
                            </span>
                          ))}
                          <span className="ms-2.5 min-w-0 truncate text-[11px] text-muted" aria-hidden>
                            Step {step}/4 · Next: {nextOwner}
                          </span>
                        </div>
                        <ul className="mt-1 space-y-0.5 text-[15px] font-semibold leading-[21px]">
                          {o.items.map((item) => (
                            <li key={item.id} className="min-w-0 break-words">
                              <span className="me-2 inline-block min-w-[30px] rounded bg-brand-soft px-1 text-center font-extrabold text-brand-deep">
                                {item.quantity}×
                              </span>
                              {item.productName}
                              {item.variantName ? ` (${item.variantName})` : ""}
                              <DealComponentsLine item={item} mode="cook" />
                              {item.modifiers.length > 0 ? (
                                <span className="block ps-10 text-sm font-normal text-muted">{item.modifiers.map((m) => m.modifierName).join(", ")}</span>
                              ) : null}
                              {item.notes ? (
                                <span className="mt-1 block rounded-control bg-warning-soft px-2 py-1 text-[13px] font-semibold text-ink">Note: {item.notes}</span>
                              ) : null}
                              {item.prepNotes ? (
                                <span className="mt-1 block rounded-control bg-warning-soft px-2 py-1 text-[13px] font-semibold text-ink">{item.prepNotes}</span>
                              ) : null}
                            </li>
                          ))}
                        </ul>
                        {o.notes ? (
                          <p className="mt-1.5 break-words rounded-control bg-warning-soft px-2 py-1 text-[13px] font-semibold">Note: {o.notes}</p>
                        ) : null}
                        <p className="mt-1.5 text-[12.5px] leading-[18px] text-muted">
                          <b className="text-brand-deep">Now:</b> {now}
                        </p>
                        <div className="mt-2 flex gap-1.5">
                          {canActFor(activeBranch) && status === "Confirmed" ? (
                            <Button
                              className="h-[46px] min-h-[46px] flex-1 text-[15px] font-bold"
                              disabled={busyId !== null}
                              aria-label={`Start cooking order ${o.orderNumber}`}
                              onClick={() => void act(o.id, o.orderNumber, 2)}
                            >
                              <Flame className="h-5 w-5" aria-hidden />
                              {busyId === o.id ? "Please wait…" : "Start cooking"}
                            </Button>
                          ) : canActFor(activeBranch) && status !== "Confirmed" && status !== "Ready" ? (
                            <Button
                              className="h-[46px] min-h-[46px] flex-1 text-[15px] font-bold"
                              disabled={busyId !== null}
                              aria-label={`Mark order ${o.orderNumber} ready`}
                              onClick={() => void act(o.id, o.orderNumber, 3)}
                            >
                              <Check className="h-5 w-5" aria-hidden />
                              {busyId === o.id ? "Please wait…" : "Food is ready"}
                            </Button>
                          ) : status === "Ready" && can(PERM.ordersView) ? (
                            <Link
                              to="/app/orders?stage=ready"
                              aria-label={`Give out order ${o.orderNumber} in Orders`}
                              className="inline-flex h-[46px] flex-1 items-center justify-center gap-1.5 rounded-control border-[1.5px] border-brand bg-surface px-3 text-[15px] font-bold text-brand-deep"
                            >
                              <Check className="h-5 w-5" aria-hidden />
                              Given out
                            </Link>
                          ) : (
                            <span className="flex-1" />
                          )}
                          <button
                            type="button"
                            aria-label={`More for order ${o.orderNumber}`}
                            onClick={() => setMoreOrder(o.id)}
                            className="inline-flex h-[46px] w-11 shrink-0 items-center justify-center rounded-control border border-line bg-surface"
                          >
                            <MoreHorizontal className="h-5 w-5" aria-hidden />
                          </button>
                        </div>
                      </article>
                    );
                  })}
                </div>
              </section>
            ))}
          </div>
        );
      })() : null}
      <p className="mt-3.5 rounded-card border border-line bg-surface px-3.5 py-2.5 text-[13px] leading-6 text-muted shadow-none">
        <b className="text-ink">Required info only:</b> food + quantity, note, kind/table, waiting
        time, step and who is next. No money, customer name or phone — kitchen cannot use them
        and they slow the board. No station routing until station data exists.
      </p>
      {(() => {
        const o = queueOrders.find((x) => x.id === moreOrder);
        if (!o) return null;
        const status = enumName(o.status, ORDER_STATUS);
        const kind = o.tableName?.trim() || orderTypeLabel(o.orderType);
        const rowCls =
          "flex min-h-[50px] w-full items-center justify-between gap-2 border-t border-line bg-transparent px-0.5 text-start text-sm font-semibold";
        return (
          <Dialog open onClose={() => setMoreOrder(null)} title={`Order ${o.orderNumber} — ${kind}`} mobileSheet>
            <p className="mb-2 text-sm leading-6 text-muted">
              {o.items.map((i) => `${i.quantity}× ${i.productName}`).join(" · ")}
              {o.notes ? <><br />Note: {o.notes}</> : null}
            </p>
            {canPrintKitchen ? (
              <KitchenPrintButton order={o} branchName={activeBranchName} onError={setErr} />
            ) : null}
            {status === "Ready" ? (
              <p className="mt-2 rounded-control bg-warning-soft px-3 py-2 text-sm" role="note">
                <b>Not ready — back to Cooking:</b> tell the counter now — do not give it out.
                There is no “back to Cooking” tap yet, so the counter handles it from Orders.
              </p>
            ) : null}
            <button
              type="button"
              className={`${rowCls} mt-2`}
              onClick={() => { setMoreOrder(null); setSoldOutOpen(true); }}
            >
              <span>Food finished / sold out — tell counter</span>
              <span aria-hidden>›</span>
            </button>
            <button type="button" className={rowCls} onClick={() => setMoreOrder(null)}>
              <span>Close</span>
              <span aria-hidden>›</span>
            </button>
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
