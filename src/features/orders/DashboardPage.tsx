import { useRef, useState } from "react";
import { useT } from "@/lib/messages/messages";
import { workflowMessages } from "@/lib/messages/workflows";
import { commonMessages } from "@/lib/messages/common";
import { visibleRefetchInterval } from "@/lib/polling";
import { PERM } from "@/lib/permissions";
import { Link } from "react-router-dom";
import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  BellRing,
  Check,
  CheckCircle2,
  ChefHat,
  ChevronRight,
  ClipboardCheck,
  Clock,
  ConciergeBell,
  CreditCard,
  OctagonX,
  Plus,
  Store as StoreIcon,
  UtensilsCrossed,
} from "lucide-react";
import { Button, buttonClasses } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Badge, Skeleton, SkeletonPage } from "@/components/ui/misc";
import { ErrorState, PageHeader, SectionCard, SuccessNote, problemMessage, ListCard } from "@/components/shared";
import { elapsedLabel, formatDate, pkr } from "@/lib/format";
import { isEscalated } from "./urgency";
import { FulfillmentBadge, OrderStatusBadge, PaymentStatusBadge } from "@/components/shared/StatusBadge";
import { useHasTenantScope, useMyTenants, usePermissions } from "@/lib/auth/useSession";
import { useBranch } from "@/lib/branch/BranchContext";
import { shopStatusWords } from "@/lib/shopStatus";
import { ApiProblem } from "@/lib/api/problem";
import { storeApi } from "@/features/store-admin/api";
import { catalogApi } from "@/features/catalog/api";
import { subscriptionApi } from "@/features/subscription/api";
import { setupPlanSatisfied, usePlanGate } from "@/features/subscription/gate";
import { AssignedPlanNotice } from "@/features/subscription/AssignedPlan";
import { useKitchenBoardAccess } from "@/features/subscription/kitchenAccess";
import { money } from "@/features/subscription/model";
import { deliveryApi } from "@/features/delivery/api";
import { qk } from "@/lib/api/queryKeys";
import { getSessionTenantId } from "@/lib/auth/session";
import {
  ONBOARDING_STEP_NAMES,
  ONBOARDING_TOTAL_STEPS,
  deriveResumeStep,
  mainBranch,
  readinessNextRequirement,
  readinessResumeStep,
} from "@/features/onboarding/resume";
import { onboardingApi } from "@/features/onboarding/api";
import { useMenuPlanBlocked } from "@/features/catalog/PlanMenuNote";
import { ordersApi, type OrderSummary } from "./api";
import { REFUSE_REASONS, ReasonPicker, composeReason, reasonReady } from "./ReasonPicker";
import { dineInTableLabel, orderTypeLabel, zonedDayWindow } from "./model";
import { Checklist } from "@/components/shared/guidance";
import { todaySetupComplete, todaySetupTasks } from "./todaySetup";
import { branchAddressComplete, lifecycleState } from "@/features/onboarding/resume";

/** A count that is honest about its state: "…" while loading, "—" when the
 *  request failed. A failed or pending request must never read as "0". */
function shownCount(loading: boolean, failed: boolean, value: number | undefined): string {
  if (failed) return "—";
  if (loading || value === undefined) return "…";
  return String(value);
}

/**
 * Today: the shift home. New orders come first and can be answered right
 * here (Accept one tap; Refuse asks for the reason the backend requires),
 * then what is being cooked, a sold-out shortcut, and one honest line each
 * for sales, shop/menu state and alerts. Everything is permission-true:
 * queries only fire for people whose job includes them.
 */
export default function DashboardPage() {
  const t = useT(workflowMessages);
  const tc = useT(commonMessages);
  const queryClient = useQueryClient();
  const {
    can,
    access,
    canTenant,
    effectivePermissions,
    isLoading: accessLoading,
    isError: accessError,
    error: accessErr,
    refetch: refetchAccess,
  } = usePermissions();
  const hasScope = useHasTenantScope();
  const myTenants = useMyTenants();
  const branchCtx = useBranch();
  const planBlocked = useMenuPlanBlocked();
  // Branch scope (review cycle 1): the header names the selected branch,
  // so every count/list/sales query below is filtered to that branch
  // (list + summary both accept branchId). With no branch selected the
  // queries stay unfiltered and the header says "All branches" (or the
  // shop name for a single-branch shop) — header and numbers always
  // describe the same scope.
  const scopeBranchId = branchCtx.selectedBranchId ?? undefined;
  // Brand-new user: signed in, no business yet, token unscoped. Tenant
  // queries must not fire (they only answer access.scope_required); the
  // setup card below is driven by the membership answer instead.
  const noTenantYet = myTenants.isSuccess && myTenants.data.length === 0;

  // Permission-true sections (owner directive 2026-12-10): shop/menu state
  // is for people who run the shop or menu; sales totals are for billing /
  // manager eyes, not every orders.view holder (waiter, kitchen). Queries
  // are gated the same way so unassigned roles never fire calls that 403.
  // The store read waits until access is known AND store.view is held:
  // firing it earlier sent staff without store.view into a doomed
  // GET /store on every Home load (02 §4.9). Pre-setup owners hold
  // store.view, so its not-found answer still drives the setup card;
  // a brand-new user with no business is driven by membership instead.
  const canSeeShopCard =
    can(PERM.storeView) && (canTenant(PERM.storeManage) || canTenant(PERM.catalogManage));
  const canSeeSales = can(PERM.ordersView) && (can(PERM.billingView) || can(PERM.tenantsMembersRead));
  // Owner-setup audience (checklist / Continue setup): staff never
  // trigger those reads. Computed early for query gating; the
  // derivation below reuses it.
  const scopedTenantIdEarly = getSessionTenantId();
  const ownerSetupEarly =
    myTenants.isSuccess &&
    (myTenants.data.length === 0 ||
      myTenants.data.some((t) => t.isOwner && (!scopedTenantIdEarly || t.tenantId === scopedTenantIdEarly)));
  const ownerBusinessIdEarly = myTenants.data?.find(
    (t) => t.isOwner && (!scopedTenantIdEarly || t.tenantId === scopedTenantIdEarly),
  )?.tenantId;
  const canAnswer = can(PERM.ordersUpdate);
  const store = useQuery({
    queryKey: ["store"],
    queryFn: storeApi.getStore,
    enabled: hasScope && !!access && can(PERM.storeView),
  });
  const branches = useQuery({
    queryKey: ["store", "branches"],
    queryFn: storeApi.listBranches,
    enabled: canSeeShopCard && can(PERM.storeView),
  });
  // "Today" is the shop's day, not the UTC day (M14): the selected branch's
  // timezone when known, Asia/Karachi otherwise, as a UTC window.
  const selectedBranchRow = (branches.data?.items ?? []).find(
    (b) => b.id === branchCtx.selectedBranchId,
  );
  const { fromUtc: from, toUtc: to } = zonedDayWindow(
    new Date(),
    selectedBranchRow?.timezone || branches.data?.items[0]?.timezone || "Asia/Karachi",
  );
  const menu = useQuery({
    queryKey: ["catalog", "menus", "default"],
    queryFn: catalogApi.getDefaultMenu,
    enabled: canSeeShopCard && can(PERM.catalogView),
  });
  // MVP-02/OB-03: the backend's derived readiness is the Continue-setup
  // authority when it answers; the local derivation below is only the
  // older-backend fallback, so dashboard and wizard cannot disagree.
  const onboardingStatus = useQuery({
    queryKey: ["onboarding", "status"],
    queryFn: onboardingApi.status,
    retry: false,
    // Only the owner-setup audience needs readiness on Today.
    enabled: ownerSetupEarly,
  });
  // Checklist leg reads (hours / delivery / menu detail) only when
  // needed: owner audience, readiness has answered, and it does not
  // already say setup is complete for this business. A ready shop
  // (the common load) skips all three; an older backend without
  // readiness still gets the local-facts fallback reads.
  const readinessComplete =
    onboardingStatus.data?.readiness?.scope === "tenant" &&
    onboardingStatus.data.readiness.tenantId === ownerBusinessIdEarly &&
    onboardingStatus.data.readiness.setupComplete === true;
  const checklistReadsNeeded =
    ownerSetupEarly && canSeeShopCard && onboardingStatus.isFetched && !readinessComplete;
  // Continue-setup derivation facts (UX-003): the same resume
  // derivation the wizard uses, so stopping at any step shows the
  // correct next step here instead of the card vanishing after step 2.
  // P1 checklist is flexible-order, so each leg reads independently;
  // a failed read is "unknown" (Could not check), never a false nag.
  const contactsOk =
    !!store.data && (!!store.data.phone?.trim() || !!store.data.whatsAppNumber?.trim());
  const setupGate = usePlanGate(canSeeShopCard);
  // D1: restricted (unpaid upgrade bill) means the plan is ON — it
  // satisfies the setup plan leg and must not trigger the
  // onboarding-needed story for a set-up, open shop. Operations
  // stay paused via the gate/banner; setup truth is separate.
  const setupPlanOn = setupPlanSatisfied(setupGate.state);
  const setupMainBranch = mainBranch(branches.data?.items);
  const setupBranchReads = checklistReadsNeeded && !!setupMainBranch;
  const setupHours = useQuery({
    queryKey: ["store", "branches", setupMainBranch?.id, "hours"],
    queryFn: () => storeApi.getHours(setupMainBranch!.id),
    enabled: setupBranchReads,
    retry: false,
  });
  const setupDelivery = useQuery({
    queryKey: qk.deliverySettings(setupMainBranch?.id ?? ""),
    queryFn: () => deliveryApi.getSettings(setupMainBranch!.id),
    enabled: setupBranchReads,
    retry: false,
  });
  const setupMenuDetail = useQuery({
    queryKey: ["catalog", "menus", "detail", menu.data?.id],
    queryFn: () => catalogApi.getMenu(menu.data!.id),
    enabled: checklistReadsNeeded && !!menu.data && can(PERM.catalogView),
    retry: false,
  });
  const unread = useQuery({
    queryKey: qk.unreadCount(scopeBranchId),
    queryFn: () => ordersApi.unreadCount(scopeBranchId),
    enabled: can(PERM.ordersView),
    refetchInterval: visibleRefetchInterval(30_000),
  });
  const newOrders = useQuery({
    queryKey: ["orders", "list", "dashboard-new", scopeBranchId ?? "all"],
    queryFn: () => ordersApi.list({ status: "0", page: 1, branchId: scopeBranchId }),
    enabled: can(PERM.ordersView),
    refetchInterval: visibleRefetchInterval(30_000),
  });
  // The list DTO carries no item count and no concurrency stamp, so the
  // (at most three) answerable orders read their detail: the count shown
  // and the stamp sent back are both real, never guessed.
  // The list API answers newest-first; the orders that have waited longest
  // are the ones to answer first, so the fetched page is re-sorted here.
  const answerable = [...(newOrders.data?.items ?? [])]
    .sort((a, b) => a.createdAtUtc.localeCompare(b.createdAtUtc))
    .slice(0, 3);
  const answerableDetails = useQueries({
    queries: answerable.map((o) => ({
      queryKey: ["orders", o.id],
      queryFn: () => ordersApi.get(o.id),
      enabled: can(PERM.ordersView),
    })),
  });
  // Being worked on = Accepted + Preparing + Ready, from the one grouped
  // counts query (GET /orders/counts, PERF-04) — never counted from a
  // page, and no longer three filtered lists polled for their totals.
  const counts = useQuery({
    queryKey: ["orders", "counts", scopeBranchId ?? "all"],
    queryFn: () => ordersApi.counts(scopeBranchId),
    enabled: can(PERM.ordersView),
    refetchInterval: visibleRefetchInterval(30_000),
  });
  const summary = useQuery({
    queryKey: ["orders", "reports", "summary", "today", from, to, scopeBranchId ?? "all"],
    queryFn: () => ordersApi.summary(from, to, scopeBranchId),
    enabled: canSeeSales,
  });
  const subAlerts = useQuery({
    queryKey: ["subscription", "alerts", "unread"],
    queryFn: subscriptionApi.alertsUnread,
    enabled: canTenant(PERM.subscriptionView),
  });

  // Assigned-plan summary (owner 2026-12-28): same truth as Plan &
  // bills, compact. Only for subscription.view holders.
  const planSummaryGate = usePlanGate(canTenant(PERM.subscriptionView));
  const kitchenAccess = useKitchenBoardAccess();
  const planInvoices = useQuery({
    queryKey: ["subscription", "invoices"],
    queryFn: subscriptionApi.invoices,
    enabled:
      canTenant(PERM.subscriptionView) &&
      (planSummaryGate.state === "pending-payment" ||
        !!planSummaryGate.subscription?.pendingPlanChangeStatus),
    retry: false,
  });
  const [planRetryBusy, setPlanRetryBusy] = useState(false);
  const [planRetryNote, setPlanRetryNote] = useState<string | null>(null);
  const retryPlanSetup = async () => {
    setPlanRetryBusy(true);
    setPlanRetryNote(null);
    try {
      const result = await subscriptionApi.retryDefaultAssignment();
      setPlanRetryNote(
        result.assignmentState === "setup_pending"
          ? (result.message?.trim() ??
            "Your plan is still being set up. Please try again in a little while, or contact support.")
          : result.planName
            ? `Your plan is set up: ${result.planName}.`
            : "Your plan is set up.",
      );
      await queryClient.invalidateQueries({ queryKey: ["subscription"] });
    } catch (e) {
      setPlanRetryNote(problemMessage(e));
    } finally {
      setPlanRetryBusy(false);
    }
  };

  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const busyRef = useRef(false);
  const [refusing, setRefusing] = useState<OrderSummary | null>(null);
  const [refuseChoice, setRefuseChoice] = useState<string>("");
  const [refuseText, setRefuseText] = useState("");
  // Same refuse pattern as order detail (UX-043): chips + optional note.
  const refuseReason = composeReason(refuseChoice, refuseText);
  const refuseReady = reasonReady(refuseChoice, refuseText);
  const refusingDetailReady =
    !refusing ||
    !!answerableDetails[answerable.findIndex((o) => o.id === refusing.id)]?.data;

  const refreshAfterAnswer = async (orderId: string) => {
    await queryClient.invalidateQueries({ queryKey: ["orders", "list"] });
    await queryClient.invalidateQueries({ queryKey: ["orders", "counts"] });
    await queryClient.invalidateQueries({ queryKey: ["orders", "notifications"] });
    await queryClient.invalidateQueries({ queryKey: ["orders", orderId] });
    await queryClient.invalidateQueries({ queryKey: ["orders", "kitchen"] });
  };

  /** One answer at a time: a second tap while a request is in flight is
   *  ignored, so an order can never be accepted/refused twice. */
  const answer = async (
    order: OrderSummary,
    targetStatus: number,
    reason: string | null,
    done: string,
  ): Promise<boolean> => {
    if (busyRef.current) return false;
    busyRef.current = true;
    setBusyId(order.id);
    setErr(null);
    setMsg(null);
    const stamp =
      answerableDetails[answerable.findIndex((o) => o.id === order.id)]?.data
        ?.concurrencyStamp;
    // Never send a null stamp: without the detail read we cannot prove
    // the order has not changed under us. The buttons stay disabled
    // until the detail lands; this guard is the backstop.
    if (!stamp) {
      busyRef.current = false;
      setBusyId(null);
      setErr("Order details are still loading. Wait a moment, then try again.");
      return false;
    }
    try {
      await ordersApi.transition(order.id, targetStatus, reason, stamp);
      setMsg(done);
      await refreshAfterAnswer(order.id);
      return true;
    } catch (e) {
      setErr(problemMessage(e));
      // The order may have changed under us (another person answered it);
      // refresh so the screen tells the truth either way.
      await refreshAfterAnswer(order.id);
      return false;
    } finally {
      busyRef.current = false;
      setBusyId(null);
    }
  };

  // A brand-new user has no tenant yet, and a tenant who finished step 1 has
  // no store yet: GET /store answers access.scope_required / store.not_found
  // for those NORMAL pre-setup states. They must render as "not set up yet"
  // (the setup card already offers Continue setup), never as a raw error.
  const storeNotSetUp =
    noTenantYet ||
    (store.isError &&
      store.error instanceof ApiProblem &&
      (store.error.code === "access.scope_required" || store.error.code === "store.not_found"));
  // Continue setup (UX-003): driven by the wizard's own resume
  // derivation, for the owner of this business (or a brand-new user
  // with no business yet) — staff are never sent into owner setup, and
  // a ready shop never sees the card. Unknown reads hide it rather
  // than guessing a step.
  const ownerSetup = ownerSetupEarly;
  const ownerBusinessId = ownerBusinessIdEarly;
  const setupResult =
    ownerSetup && (noTenantYet || canSeeShopCard)
      ? (readinessResumeStep(onboardingStatus.data?.readiness, ownerBusinessId, {
          planLegSatisfied: setupPlanOn === true,
        }) ??
        deriveResumeStep({
          hasBusiness: myTenants.data.some((t) => t.isOwner),
          store:
            store.data ??
            (store.isError &&
            store.error instanceof ApiProblem &&
            store.error.code === "store.not_found"
              ? null
              : undefined),
          entitled: setupPlanOn,
          branches: branches.data?.items ?? null,
          // A failed read is unknown, never known-missing: isFetched
          // is also true after an error, and []/null here nagged a
          // ready shop with a false Continue-setup card (MF1).
          weekly:
            setupHours.isFetched && !setupHours.isError
              ? (setupHours.data?.weekly ?? [])
              : undefined,
          delivery:
            setupDelivery.isFetched && !setupDelivery.isError
              ? (setupDelivery.data ?? null)
              : undefined,
          menu:
            menu.data && setupMenuDetail.data
              ? {
                  itemCount: setupMenuDetail.data.items.length,
                  isPublished: setupMenuDetail.data.menu.isPublished,
                }
              : undefined,
        }))
      : ({ kind: "unknown" } as const);
  const setupStep = setupResult.kind === "step" ? setupResult.step : null;
  const readinessNextLabel = readinessNextRequirement(onboardingStatus.data?.readiness, {
    planLegSatisfied: setupPlanOn === true,
  })?.label;
  const onboardingIncomplete = setupStep !== null;
  const menuNotLive =
    canSeeShopCard && !!menu.data && !menu.data.isPublished && setupResult.kind === "ready";
  // P1 six-task checklist (flexible order, real status). Readiness is
  // authority; local facts are the older-backend fallback with
  // unknown explicit. Shown only to the owner-side setup audience,
  // and only once a shop exists — before that the guided Continue
  // setup card below is the one safe path.
  const setupTasks = todaySetupTasks(
    onboardingStatus.data?.readiness,
    ownerBusinessId,
    {
      shopContact: store.data ? contactsOk : storeNotSetUp ? false : null,
      planOn: setupPlanOn,
      branchAddressHours: !setupMainBranch
        ? branches.data
          ? false
          : null
        : !branchAddressComplete(setupMainBranch)
          ? false
          : setupHours.isError || !setupHours.isFetched
            ? null
            : (setupHours.data?.weekly ?? []).some((d) => d.intervals.length > 0),
      orderingWays: !setupMainBranch
        ? branches.data
          ? false
          : null
        : setupDelivery.isError || !setupDelivery.isFetched
          ? setupMainBranch.takeawayEnabled || setupMainBranch.dineInEnabled || setupMainBranch.whatsAppOrderingEnabled
            ? true
            : null
          : Boolean(
              setupMainBranch.takeawayEnabled ||
                setupMainBranch.dineInEnabled ||
                setupMainBranch.whatsAppOrderingEnabled ||
                (setupDelivery.data?.enabled &&
                  (setupDelivery.data.deliveryAreaType === "polygon" ||
                    (setupDelivery.data.deliveryRadiusKm ?? 0) > 0)),
            ),
      menuFoods: setupMenuDetail.data
        ? setupMenuDetail.data.items.length > 0
        : null,
      menuLiveShopOpen:
        menu.data && store.data && setupMainBranch
          ? menu.data.isPublished &&
            lifecycleState(store.data.status) === "active" &&
            store.data.isPublic === true &&
            lifecycleState(setupMainBranch.status) === "active"
          : null,
      mainBranchId: setupMainBranch?.id ?? null,
    },
    { planLegSatisfied: setupPlanOn === true },
  );
  const setupChecklistDone = todaySetupComplete(setupTasks);
  // Unknown alone never nags: a ready shop whose reads are still
  // loading (or one leg failed, MF1) gets no checklist. A known
  // blocked task shows it, with unknown rows named Could not check.
  const showSetupChecklist =
    ownerSetup &&
    canSeeShopCard &&
    !!store.data &&
    !setupChecklistDone &&
    setupTasks.some((t) => t.state === "blocked");
  const setupDoneCount = setupTasks.filter((t) => t.state === "done").length;
  const taskActionAllowed = (id: (typeof setupTasks)[number]["id"]) =>
    id === "plan"
      ? canTenant(PERM.subscriptionView)
      : id === "menu" || id === "open"
        ? canTenant(PERM.catalogManage)
        : id === "branch" || id === "ordering"
          ? canTenant(PERM.storeManage) || can(PERM.branchesManage)
          : canTenant(PERM.storeManage);

  // Owner live report 2026-12-18: sketches showed over a silently
  // empty Today. Home is ungated, so access pending/errored/empty
  // rendered header-only with no explanation. Name each state.
  if (!access && accessError)
    return <ErrorState message={problemMessage(accessErr)} onRetry={() => void refetchAccess()} />;
  if ((store.isLoading || (!hasScope && myTenants.isLoading) || accessLoading) && !access)
    return <SkeletonPage />;
  const noWorkAssigned =
    !!access && effectivePermissions.size === 0 && !onboardingIncomplete && !noTenantYet;

  const countTile = (value: number | undefined) => ({
    loading: counts.isLoading,
    failed: counts.isError,
    value,
  });
  const newCount = newOrders.data?.totalCount;
  const escalatedCount = (newOrders.data?.items ?? []).filter((o) => isEscalated(o)).length;
  const s = (summary.data ?? {}) as Record<string, unknown>;
  const kitchenTo = can(PERM.kitchenView) ? "/app/kitchen" : null;
  // Sold-out shortcut follows the route rules exactly: the builder needs
  // whole-business catalog.manage; catalog.view alone can look at products.
  const soldOutTo = canTenant(PERM.catalogManage)
    ? "/app/menu/builder"
    : can(PERM.catalogView) || can(PERM.catalogManage)
      ? "/app/menu/products"
      : null;
  const branchParam = scopeBranchId ? `&branchId=${scopeBranchId}` : "";
  const selectedBranch = branchCtx.selectedBranch;
  // One status vocabulary (UX-010): hours are not read for the badge,
  // so Active stays the plain "Open" — never a faked "Open now". The
  // plan gate above is reused only when it has already answered for
  // the setup derivation; while it is loading/disabled the plan axis
  // stays unknown rather than assumed (the shell PlanGateBanner still
  // names plan-paused for everyone).
  const branchWords = selectedBranch
    ? shopStatusWords({
        status: selectedBranch.status,
        // Restricted is "Upgrade waiting", never "Paused — plan
        // needed": the plan is on (D1).
        planPaused:
          canTenant(PERM.subscriptionView) && planSummaryGate.state !== "loading"
            ? planSummaryGate.state !== "entitled" && planSummaryGate.state !== "restricted"
            : setupPlanOn === null
              ? undefined
              : !setupPlanOn,
        upgradeRestricted:
          planSummaryGate.state === "restricted" || setupGate.state === "restricted",
        subject: "branch",
      })
    : null;

  // P1 attention-first facts: shop state, new/active orders,
  // payment/subscription issue, incomplete setup — each real and
  // permission-true, unknown named as Could not check with retry.
  const activeParts = counts.data
    ? [counts.data.confirmed, counts.data.preparing, counts.data.ready]
    : [];
  const activeCount =
    activeParts.length === 3 && activeParts.every((n) => typeof n === "number" && Number.isFinite(n))
      ? activeParts.reduce((a, b) => a + b, 0)
      : undefined;
  const planIssue =
    canTenant(PERM.subscriptionView) &&
    planSummaryGate.state !== "loading" &&
    planSummaryGate.state !== "entitled";
  const shopAttention = selectedBranch && branchWords
    ? `${selectedBranch.name}: ${branchWords.label}`
    : branchCtx.branches.length > 1
      ? `${branchCtx.branches.length} branches: ${branchCtx.branches.filter((b) => b.status === "Active" || String(b.status) === "1").length} open`
      : store.data?.name
        ? `${store.data.name}: ${shopStatusWords({ status: store.data.status, planPaused: planSummaryGate.state === "loading" || !canTenant(PERM.subscriptionView) ? undefined : planSummaryGate.state !== "entitled" && planSummaryGate.state !== "restricted", upgradeRestricted: planSummaryGate.state === "restricted" }).label}`
        : null;
  // Duplication reduce: the attention row names only what needs an
  // answer. Shop-open already sits in the header badge + Your shop
  // card; setup progress sits in the checklist card right below;
  // known order totals sit in Needs you now / Working orders.
  const shopWords =
    branchWords ??
    (store.data
      ? shopStatusWords({
          status: store.data.status,
          planPaused:
            planSummaryGate.state === "loading" || !canTenant(PERM.subscriptionView)
              ? undefined
              : planSummaryGate.state !== "entitled" && planSummaryGate.state !== "restricted",
          upgradeRestricted: planSummaryGate.state === "restricted",
        })
      : null);
  const openBranchCount = branchCtx.branches.filter(
    (b) => b.status === "Active" || String(b.status) === "1",
  ).length;
  const shopNeedsAttention =
    !shopAttention ||
    (!selectedBranch && branchCtx.branches.length > 1
      ? openBranchCount < branchCtx.branches.length
      : shopWords === null ||
        (shopWords.key !== "open-now" && shopWords.key !== "open-hours-unknown"));
  const newNeedsAttention =
    can(PERM.ordersView) && (newOrders.isError || newOrders.isLoading || (newCount ?? 0) > 0);
  const activeNeedsAttention =
    can(PERM.ordersView) &&
    (counts.isError || counts.isLoading || (!counts.isLoading && activeCount === undefined));
  const planNeedsAttention =
    planIssue || (canTenant(PERM.subscriptionView) && (subAlerts.data ?? 0) > 0);
  const anythingNeedsAttention =
    shopNeedsAttention || newNeedsAttention || activeNeedsAttention || planNeedsAttention || showSetupChecklist;
  const salesKnown =
    summary.data != null &&
    ["salesTotal", "totalOrders", "collectedAmount", "outstandingAmount"].every(
      (k) => typeof s[k] === "number" && Number.isFinite(s[k] as number),
    );

  return (
    <div>
      {/* No page-level New order button here (owner, 2026-12-17): the
          shell owns the one persistent action. */}
      <PageHeader
        title={t("dash.title")}
        scope={
          selectedBranch ? (
            <>
              {tc("shell.workingBranch")} {selectedBranch.name}
              {selectedBranch.status && branchWords ? (
                <Badge tone={branchWords.tone}>{branchWords.label}</Badge>
              ) : null}
            </>
          ) : branchCtx.hasTenantWideAccess && branchCtx.branches.length > 1 ? (
            tc("shell.workingBranchAll")
          ) : store.data?.name ? (
            t("dash.wholeShopNamed", { name: store.data.name })
          ) : (
            t("dash.wholeShop")
          )
        }
      />

      <section aria-label="Needs attention" className="mb-3">
        <h2 className="mb-1.5 text-base font-bold text-ink">Needs your attention</h2>
        <ul className="flex flex-wrap gap-1.5">
          {!anythingNeedsAttention ? (
            <li className="flex min-h-touch items-center gap-2 rounded-control border border-line bg-surface px-3 text-sm font-semibold lg:min-h-button">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-success" aria-hidden />
              Nothing needs your answer right now.
            </li>
          ) : null}
          {shopNeedsAttention ? (
          <li className="flex min-h-touch items-center gap-2 rounded-control border border-line bg-surface px-3 text-sm font-semibold lg:min-h-button">
            <StoreIcon className="h-4 w-4 shrink-0 text-brand" aria-hidden />
            {shopAttention ?? (
              <>
                Shop status: could not check{" "}
                <button type="button" className="font-semibold text-brand underline" onClick={() => { void store.refetch(); branchCtx.refetch?.(); }}>
                  Try again
                </button>
              </>
            )}
          </li>
          ) : null}
          {newNeedsAttention ? (
            <li>
              <Link to={`/app/orders?status=0${branchParam}`} className="flex min-h-touch items-center gap-2 rounded-control border border-line bg-surface px-3 text-sm font-semibold hover:bg-brand-soft/60 lg:min-h-button">
                <BellRing className="h-4 w-4 shrink-0 text-warning" aria-hidden />
                {newOrders.isError
                  ? "New orders: could not check"
                  : newOrders.isLoading || newCount === undefined
                    ? "Checking new orders…"
                    : newCount === 0
                      ? "No new orders waiting"
                      : `${newCount} new order${newCount === 1 ? "" : "s"} waiting for your answer`}
              </Link>
            </li>
          ) : null}
          {activeNeedsAttention ? (
            <li>
              <Link to={`/app/orders${branchParam ? `?branchId=${scopeBranchId}` : ""}`} className="flex min-h-touch items-center gap-2 rounded-control border border-line bg-surface px-3 text-sm font-semibold hover:bg-brand-soft/60 lg:min-h-button">
                <ClipboardCheck className="h-4 w-4 shrink-0 text-brand" aria-hidden />
                {counts.isError || (!counts.isLoading && activeCount === undefined)
                  ? "Orders being made: could not check"
                  : counts.isLoading || activeCount === undefined
                    ? "Checking orders being made…"
                    : activeCount === 0
                      ? "No orders being made now"
                      : `${activeCount} order${activeCount === 1 ? "" : "s"} being made or ready`}
              </Link>
            </li>
          ) : null}
          {planIssue ? (
            <li>
              <Link to="/app/subscription" className="flex min-h-touch items-center gap-2 rounded-control border border-warning/60 bg-warning/10 px-3 text-sm font-bold text-warning lg:min-h-button">
                <CreditCard className="h-4 w-4 shrink-0" aria-hidden />
                {planSummaryGate.state === "pending-payment"
                  ? "Plan payment waiting — see Plan & bills"
                  : planSummaryGate.state === "restricted"
                    ? "Upgrade bill waiting — see Plan & bills"
                    : planSummaryGate.state === "suspended"
                      ? "Plan paused — see Plan & bills"
                      : planSummaryGate.state === "no-plan"
                        ? "Plan being set up — see Plan & bills"
                        : "Plan ended — see Plan & bills"}
              </Link>
            </li>
          ) : canTenant(PERM.subscriptionView) && (subAlerts.data ?? 0) > 0 ? (
            <li>
              <Link to="/app/subscription" className="flex min-h-touch items-center gap-2 rounded-control border border-line bg-surface px-3 text-sm font-semibold hover:bg-brand-soft/60 lg:min-h-button">
                <CreditCard className="h-4 w-4 shrink-0 text-brand" aria-hidden />
                Plan &amp; bills: {subAlerts.data} message{subAlerts.data === 1 ? "" : "s"} not read
              </Link>
            </li>
          ) : null}
        </ul>
        {can(PERM.ordersView) && (newOrders.isError || counts.isError) ? (
          <p className="mt-1 text-sm text-muted" role="note">
            Some order counts could not be checked.{" "}
            <button type="button" className="font-semibold text-brand underline" onClick={() => { void newOrders.refetch(); void counts.refetch(); }}>
              Try again
            </button>
          </p>
        ) : null}
      </section>

      {showSetupChecklist ? (
        <SectionCard ariaLabel="Finish setting up" variant="warning" className="mb-3">
          <div id="today-setup">
          <h2 className="mb-1 text-base font-bold">{t("dash.finishSetup")}</h2>
          <p className="mb-2 text-sm text-muted" role="status">
            {setupDoneCount} of {setupTasks.length} done. Do these in any order — each one opens
            the exact place to finish it.
            {onboardingIncomplete && setupStep !== null
              ? ` Guided setup is at Step ${setupStep} of ${ONBOARDING_TOTAL_STEPS} — ${ONBOARDING_STEP_NAMES[setupStep - 1]}.`
              : ""}
            {readinessNextLabel ? ` Next task: ${readinessNextLabel}.` : ""}
          </p>
          <Checklist
            label="Setup checklist"
            items={setupTasks.map((task) => ({
              id: task.id,
              label: task.label,
              state: task.state === "done" ? "done" : task.state === "unknown" ? "unknown" : "blocked",
              consequence: task.why,
              action:
                task.state !== "done" && task.to && taskActionAllowed(task.id) ? (
                  <Link
                    to={task.id === "open" && menu.data?.isPublished ? "/onboarding" : task.to}
                    className={buttonClasses({ variant: "outline", size: "compact" })}
                  >
                    {task.id === "open" && menu.data?.isPublished ? "Open shop" : task.actionLabel}
                  </Link>
                ) : task.state === "unknown" ? (
                  <Button variant="outline" size="compact" onClick={() => { void onboardingStatus.refetch(); void store.refetch(); void branches.refetch(); void setupHours.refetch(); void setupDelivery.refetch(); void setupMenuDetail.refetch(); }}>
                    Try again
                  </Button>
                ) : undefined,
            }))}
          />
          {onboardingIncomplete ? (
            <Link to="/onboarding" className={buttonClasses({ size: "lg", className: "mt-3 min-h-touchxl" })}>
              Continue setup
            </Link>
          ) : null}
          </div>
        </SectionCard>
      ) : onboardingIncomplete || menuNotLive ? (
        <SectionCard ariaLabel="Finish setting up" variant="warning" className="mb-3">
          <h2 className="mb-2 text-base font-bold">{t("dash.finishSetup")}</h2>
          <ul className="mb-3 space-y-1 text-base">
            {onboardingIncomplete && setupStep !== null ? (
              <li>
                Step {setupStep} of {ONBOARDING_TOTAL_STEPS} — {ONBOARDING_STEP_NAMES[setupStep - 1]}.
                {readinessNextLabel && readinessNextLabel !== ONBOARDING_STEP_NAMES[setupStep - 1]
                  ? ` Next task: ${readinessNextLabel}.`
                  : ""}{" "}
                Finish this before customers can order.
              </li>
            ) : null}
            {menuNotLive ? <li>Your menu is not live yet — customers cannot see it.</li> : null}
          </ul>
          <div className="flex flex-wrap gap-2">
            {onboardingIncomplete ? (
              <Link to="/onboarding" className={buttonClasses({ size: "lg", className: "min-h-touchxl" })}>
                Continue setup
              </Link>
            ) : null}
            {menuNotLive && canTenant(PERM.catalogManage) ? (
              <Link to="/app/menu/builder" className={buttonClasses({ variant: "outline", size: "lg", className: "min-h-touchxl" })}>
                Put menu live
              </Link>
            ) : null}
          </div>
        </SectionCard>
      ) : null}

      {noWorkAssigned ? (
        <SectionCard ariaLabel="No work assigned" className="mb-3">
          <h2 className="text-base font-bold">No work is assigned to your account yet</h2>
          <p className="mt-1 text-base text-muted">
            Your sign-in worked, but this business has not given your account any job yet, so
            there is nothing to show here. Ask the owner to check your role and branch on the
            Team page. If you are the owner, tap Try again — if this stays, the
            server is not returning your permissions.
          </p>
          <Button variant="outline" className="mt-2 min-h-touch" onClick={() => void refetchAccess()}>
            Try again
          </Button>
        </SectionCard>
      ) : null}

      {msg ? (
        <div className="mb-3" aria-live="polite">
          <SuccessNote>{msg}</SuccessNote>
        </div>
      ) : null}
      {err ? (
        <div className="mb-3">
          <ErrorState message={err} />
        </div>
      ) : null}

      <div className="grid items-start gap-3 lg:grid-cols-[minmax(0,1fr)_336px] lg:gap-4">
        <div className="min-w-0">
          {can(PERM.ordersView) ? (
            <section aria-label="Needs you now">
              <h2 className="mb-2 flex items-center gap-2 text-section"><BellRing className="h-6 w-6 text-warning" aria-hidden /> {t("dash.needsYouNow")}</h2>
              {newOrders.isError ? (
                <ErrorState
                  message={problemMessage(newOrders.error)}
                  onRetry={() => void newOrders.refetch()}
                />
              ) : newCount === undefined ? (
                <div role="status" aria-label="Loading new orders">
                  <Skeleton className="h-36 w-full" />
                </div>
              ) : newCount === 0 ? (
                <SectionCard variant="stat" className="flex items-center gap-3 mb-0">
                  <CheckCircle2 className="h-9 w-9 shrink-0 text-success" aria-hidden />
                  <div>
                    <p className="text-base font-bold">No new orders right now</p>
                    <p className="text-base text-muted">
                      This page checks for new orders every 30 seconds.
                    </p>
                  </div>
                </SectionCard>
              ) : (
                <>
                  {escalatedCount > 0 ? (
                    <p className="mb-3 bg-danger/10 px-3 py-2 text-base font-bold text-danger rounded-control" role="alert">
                      {escalatedCount} order(s) waiting too long to be accepted — please answer them now.
                    </p>
                  ) : null}
                  {!canAnswer ? (
                    <p className="mb-3 bg-brand-soft px-3 py-2 text-base font-medium text-brand-deep rounded-control" role="note">
                      You can see new orders, but your job does not include accepting or
                      refusing them.
                    </p>
                  ) : null}
                  <ul className="space-y-2.5">
                    {answerable.map((o, i) => {
                      const detail = answerableDetails[i];
                      const itemCount = detail?.data
                        ? detail.data.items.reduce((n, item) => n + item.quantity, 0)
                        : undefined;
                      const busy = busyId === o.id;
                      const detailReady = !!detail?.data;
                      const detailFailed = !!detail?.isError;
                      return (
                        <li
                          key={o.id}
                          className="border-2 border-warning/60 bg-surface px-4 py-3 rounded-card"
                        >
                          <Link
                            to={`/app/orders/${o.id}`}
                            className="block min-h-touch lg:min-h-control"
                            aria-label={`Open order ${o.orderNumber}`}
                          >
                            <span className="flex flex-wrap items-baseline justify-between gap-2">
                              <span className="text-base font-bold">
                                Order <bdi>{o.orderNumber}</bdi>
                              </span>
                              <span className="font-extrabold text-price">
                                {pkr(o.total)}
                              </span>
                            </span>
                            <span className="mt-1 block break-words text-base text-muted">
                              {o.customerName} ·{" "}
                              <span className="font-bold text-ink">
                                {dineInTableLabel(o) ?? orderTypeLabel(o.orderType)}
                              </span>
                              {itemCount !== undefined
                                ? ` · ${itemCount} item${itemCount === 1 ? "" : "s"}`
                                : detail?.isError
                                  ? ""
                                  : " · … items"}
                            </span>
                            <span className="mt-2 flex flex-wrap items-center gap-2">
                              <OrderStatusBadge status={o.status} />
                              <FulfillmentBadge status={o.fulfillmentStatus} />
                              <PaymentStatusBadge status={o.paymentStatus} />
                              <span className="flex items-center gap-1 text-base font-medium text-warning">
                                <Clock className="h-5 w-5" aria-hidden />
                                Waiting {elapsedLabel(o.createdAtUtc)}
                              </span>
                            </span>
                          </Link>
                          {canAnswer ? (
                            <>
                              <div className="mt-2.5 flex gap-2">
                                <Button
                                  size="lg"
                                  className="flex-1 text-base min-h-touchxl"
                                  disabled={busyId !== null || !detailReady}
                                  aria-label={`Accept order ${o.orderNumber}`}
                                  onClick={() =>
                                    void answer(o, 1, null, `Order ${o.orderNumber} accepted.`)
                                  }
                                >
                                  <Check className="h-6 w-6" aria-hidden />
                                  {busy || !detailReady ? "Please wait…" : "Accept"}
                                </Button>
                                <Button
                                  size="lg"
                                  variant="outline"
                                  className="flex-1 border-danger text-base text-danger min-h-touchxl"
                                  disabled={busyId !== null || !detailReady}
                                  aria-label={`Refuse order ${o.orderNumber}`}
                                  onClick={() => {
                                    setErr(null);
                                    setRefuseChoice("");
                                    setRefuseText("");
                                    setRefusing(o);
                                  }}
                                >
                                  <OctagonX className="h-6 w-6" aria-hidden />
                                  {busy || !detailReady ? "Please wait…" : "Refuse"}
                                </Button>
                              </div>
                              {!detailReady ? (
                                detailFailed ? (
                                  <p className="mt-2 text-base text-muted" role="note">
                                    Order details could not be loaded, so this order cannot be
                                    answered yet.{" "}
                                    <button
                                      type="button"
                                      className="font-semibold text-brand underline min-h-touch lg:min-h-control"
                                      onClick={() => void detail?.refetch()}
                                    >
                                      Try again
                                    </button>
                                  </p>
                                ) : (
                                  <p className="mt-2 text-base text-muted" role="status">
                                    Loading order details…
                                  </p>
                                )
                              ) : null}
                            </>
                          ) : null}
                        </li>
                      );
                    })}
                  </ul>
                  <Link
                    to={`/app/orders?status=0${branchParam}`}
                    className="mt-2.5 flex items-center justify-center gap-1 border border-strong bg-surface px-4 text-base font-semibold text-brand min-h-touch lg:min-h-control rounded-control"
                  >
                    {newCount > answerable.length
                      ? `Showing ${answerable.length} of ${newCount} new orders — see all`
                      : "See all new orders"}
                    <ChevronRight className="h-5 w-5" aria-hidden />
                  </Link>
                </>
              )}
            </section>
          ) : null}
        </div>

        <div className="min-w-0 space-y-3">
          {can(PERM.ordersView) ? (
            <section aria-label="Working orders">
              <h2 className="mb-2 text-section">{t("dash.workingOrders")}</h2>
              <ListCard divide={false} className="grid grid-cols-3 divide-x divide-line">
                {(
                  [
                    { label: "Accepted", icon: ClipboardCheck, value: counts.data?.confirmed, to: `/app/orders?status=1${branchParam}` },
                    { label: "Preparing", icon: ChefHat, value: counts.data?.preparing, to: kitchenTo ?? `/app/orders?status=2${branchParam}` },
                    { label: "Ready", icon: ConciergeBell, value: counts.data?.ready, to: kitchenTo ?? `/app/orders?status=3${branchParam}` },
                  ] as const
                ).map((tile) => {
                  const c = countTile(tile.value);
                  return (
                    <Link
                      key={tile.label}
                      to={tile.to}
                      className="flex min-h-[84px] min-w-0 flex-col items-center justify-center px-2 py-3 text-center hover:bg-brand-soft"
                      aria-label={`${tile.label}: ${shownCount(c.loading, c.failed, c.value)} orders`}
                    >
                      <span className="text-[28px] font-extrabold leading-none">
                        {shownCount(c.loading, c.failed, c.value)}
                      </span>
                      <span className="mt-1.5 flex flex-col items-center gap-0.5 text-center text-xs leading-tight text-muted sm:flex-row sm:gap-1 sm:text-sm">
                        <tile.icon className="h-3.5 w-3.5 shrink-0 sm:h-4 sm:w-4" aria-hidden /> {tile.label}
                      </span>
                    </Link>
                  );
                })}
              </ListCard>
              {(counts.data?.needsCheck ?? 0) > 0 ? (
                <Link
                  to={`/app/orders?needsCheck=1${branchParam}`}
                  className="mt-2 flex min-h-touch items-center rounded-control bg-warning/10 px-3 py-2 text-base font-semibold text-ink lg:min-h-control"
                >
                  {counts.data!.needsCheck} order{counts.data!.needsCheck === 1 ? "" : "s"} need
                  {counts.data!.needsCheck === 1 ? "s" : ""} a check before cooking — tap to see them
                </Link>
              ) : null}
              {counts.isError ? (
                <p className="mt-2 text-base text-muted" role="note">
                  Some counts could not be loaded.{" "}
                  <button
                    type="button"
                    className="font-semibold text-brand underline min-h-touch lg:min-h-control"
                    onClick={() => void counts.refetch()}
                  >
                    Try again
                  </button>
                </p>
              ) : null}
            </section>
          ) : null}

          {soldOutTo ? (
            <Link
              to={soldOutTo}
              className="flex min-h-[64px] items-center gap-3 border border-line bg-surface px-4 py-3 hover:border-brand rounded-card"
            >
              <UtensilsCrossed className="h-7 w-7 shrink-0 text-brand" aria-hidden />
              <span className="min-w-0 flex-1">
                <span className="block text-base font-bold">Something sold out?</span>
                <span className="block text-base text-muted">
                  {planBlocked && soldOutTo === "/app/menu/builder"
                    ? "Menu changes are paused by your plan, so sold-out cannot be marked right now. You can still look at the menu."
                    : soldOutTo === "/app/menu/builder"
                      ? "Mark it sold out so customers stop ordering it."
                      : "Check what is on the menu."}
                </span>
              </span>
              <ChevronRight className="h-6 w-6 shrink-0 text-muted" aria-hidden />
            </Link>
          ) : null}

          {canSeeSales ? (
            <SectionCard ariaLabel="Today's money">
              <h2 className="mb-1 text-section">{t("dash.todaysMoney")}</h2>
              {summary.isError || (summary.data && !salesKnown) ? (
                <p className="text-base" role="alert">
                  Could not check today&apos;s sales.{" "}
                  <button
                    type="button"
                    className="font-semibold text-brand underline min-h-touch lg:min-h-control"
                    onClick={() => void summary.refetch()}
                  >
                    Try again
                  </button>
                </p>
              ) : salesKnown ? (
                <>
                  <p className="text-base">
                    Today so far:{" "}
                    <span className="font-extrabold text-price">
                      {pkr(Number(s.salesTotal))}
                    </span>{" "}
                    · {String(s.totalOrders)} order
                    {Number(s.totalOrders) === 1 ? "" : "s"}
                  </p>
                  <p className="mt-1 text-base text-muted">
                    Collected {pkr(Number(s.collectedAmount))} · still to collect{" "}
                    {pkr(Number(s.outstandingAmount))}
                  </p>
                </>
              ) : (
                <p className="text-base text-muted" role="status">
                  Checking today&apos;s sales…
                </p>
              )}
            </SectionCard>
          ) : null}

          {canSeeShopCard ? (
            <SectionCard ariaLabel="Your shop">
              {storeNotSetUp ? (
                <>
                  <p className="flex items-center gap-2 text-base font-bold">
                    <StoreIcon className="h-6 w-6 text-brand" aria-hidden /> No shop yet
                  </p>
                  <p className="mt-1 text-base text-muted">Finish setup to open your shop.</p>
                </>
              ) : store.isError ? (
                <ErrorState
                  message={problemMessage(store.error)}
                  onRetry={() => void store.refetch()}
                />
              ) : (
                <>
                  <p className="flex items-center gap-2 text-base font-bold">
                    <StoreIcon className="h-6 w-6 shrink-0 text-brand" aria-hidden />
                    <span className="min-w-0 truncate">{store.data?.name ?? "…"}</span>
                  </p>
                  <p className="mt-1 flex flex-wrap items-center gap-2 text-base text-muted">
                    {branches.isError ? (
                      <span>
                        Branches could not be loaded.{" "}
                        <button type="button" className="font-semibold text-brand underline" onClick={() => void branches.refetch()}>
                          Try again
                        </button>
                      </span>
                    ) : (branches.data?.items ?? []).length > 0 ? (
                      <span>
                        {(branches.data?.items ?? []).length} branch
                        {(branches.data?.items ?? []).length === 1 ? "" : "es"}
                      </span>
                    ) : null}
                    {menu.data ? (
                      menu.data.isPublished ? (
                        <Badge tone="success">Menu is live</Badge>
                      ) : (
                        <Badge tone="warning">Menu not live yet</Badge>
                      )
                    ) : menu.isError ? (
                      <span>Menu state could not be loaded.</span>
                    ) : can(PERM.catalogView) ? (
                      <span>Menu…</span>
                    ) : null}
                  </p>
                  {store.data?.slug ? (
                    <a
                      href={`/s/${store.data.slug}`}
                      target="_blank"
                      rel="noreferrer"
                      className="mt-1 flex items-center font-semibold text-brand min-h-touch lg:min-h-control"
                    >
                      See my shop as customers see it
                    </a>
                  ) : null}
                </>
              )}
            </SectionCard>
          ) : null}

          {can(PERM.ordersView) ? (
            <Link
              to="/app/notifications"
              className="flex items-center gap-3 border border-line bg-surface px-4 py-2 hover:border-brand min-h-touchxl rounded-card"
            >
              <BellRing className="h-6 w-6 shrink-0 text-brand" aria-hidden />
              <span className="flex-1 text-base">
                Order alerts not seen yet:{" "}
                <strong>{shownCount(unread.isLoading, unread.isError, unread.data)}</strong>
              </span>
              <ChevronRight className="h-5 w-5 shrink-0 text-muted" aria-hidden />
            </Link>
          ) : null}

          {canTenant(PERM.subscriptionView) && planSummaryGate.state !== "loading" ? (
            <SectionCard ariaLabel="Your plan">
              <h2 className="mb-2 flex items-center gap-2 text-base font-bold">
                <CreditCard className="h-5 w-5 shrink-0 text-brand" aria-hidden /> Your plan
              </h2>
              {planSummaryGate.subscription ? (
                <>
                  <p className="text-base">
                    <strong>{planSummaryGate.subscription.planName}</strong>
                    {" — "}
                    {planSummaryGate.state === "pending-payment"
                      ? "payment pending (being given the plan is not the same as paying for it)"
                      : planSummaryGate.state === "entitled"
                        ? planSummaryGate.subscription.pendingPlanChangeStatus &&
                          (planSummaryGate.subscription.pendingChangeDirection ?? "").trim().toLowerCase() === "upgrade"
                          ? "active — upgrade waiting"
                          : planSummaryGate.subscription.agreedPrice === 0
                            ? "active, no payment due for this plan"
                            : "active"
                        : planSummaryGate.state === "restricted"
                          ? "active — upgrade waiting"
                          : planSummaryGate.state === "suspended"
                            ? "paused by Dastarkhwan"
                            : "ended"}
                    {planSummaryGate.subscription.currentPeriodEndsAtUtc
                      ? `. This plan period ends on ${formatDate(planSummaryGate.subscription.currentPeriodEndsAtUtc)}.`
                      : ""}
                  </p>
                  {planSummaryGate.state === "pending-payment" ? (
                    <p className="mt-1 text-sm text-muted">
                      {(planInvoices.data ?? []).find((i) => Number(i.outstanding) > 0)
                        ? `${money(
                            Number(
                              (planInvoices.data ?? []).find((i) => Number(i.outstanding) > 0)!
                                .outstanding,
                            ),
                            (planInvoices.data ?? []).find((i) => Number(i.outstanding) > 0)!
                              .currency,
                          )} is due. `
                        : ""}
                      Pay by bank transfer, JazzCash or Easypaisa in Plan &amp; bills and tell us;
                      opening your shop and putting your menu live wait until we confirm it.
                    </p>
                  ) : null}
                  {planSummaryGate.subscription.pendingPlanChangeStatus ? (
                    <p className="mt-1 text-sm font-medium" role="status">
                      {/* Pending upgrade (2027-01-01): current plan keeps
                          working normally; new plan waits for confirmed
                          payment. Downgrade starts at renewal. */}
                      {(planSummaryGate.subscription.pendingChangeDirection ?? "")
                        .trim()
                        .toLowerCase() === "upgrade"
                        ? planSummaryGate.subscription.pendingChangeAwaitingAdminAcceptance
                          ? `Upgrade to ${planSummaryGate.subscription.pendingPlanName ?? "another plan"} is not active yet. Your shop is working normally on ${planSummaryGate.subscription.planName} — nothing is left to pay, and the new plan starts as soon as Dastarkhwan accepts your request. You can cancel the upgrade in Plan & bills before it is accepted.`
                          : `Upgrade to ${planSummaryGate.subscription.pendingPlanName ?? "another plan"} is not active yet. Your shop is working normally on ${planSummaryGate.subscription.planName} — the new plan starts as soon as we confirm the difference payment. You can cancel the upgrade in Plan & bills before we confirm.`
                        : `Plan change waiting: ${planSummaryGate.subscription.pendingPlanName ?? "another plan"} starts at renewal${planSummaryGate.subscription.currentPeriodEndsAtUtc ? ` on ${formatDate(planSummaryGate.subscription.currentPeriodEndsAtUtc)}` : ""}. ${planSummaryGate.subscription.planName} keeps working normally until then. One plan change at a time — you can cancel it in Plan & bills.`}
                    </p>
                  ) : null}
                  <Link
                    to="/app/subscription"
                    className="mt-1 inline-flex min-h-touch items-center font-semibold text-brand underline lg:min-h-control"
                  >
                    See Plan &amp; bills
                  </Link>
                </>
              ) : (
                <>
                  <AssignedPlanNotice
                    facts={{ assignmentState: "setup_pending" }}
                    onRetry={
                      canTenant(PERM.subscriptionManage)
                        ? () => void retryPlanSetup()
                        : undefined
                    }
                    retryBusy={planRetryBusy}
                    showPayLink={false}
                  />
                  {planRetryNote ? (
                    <p className="mt-2 text-sm font-medium" role="status">{planRetryNote}</p>
                  ) : null}
                </>
              )}
            </SectionCard>
          ) : null}

          {canTenant(PERM.subscriptionView) &&
          (subAlerts.isError || (subAlerts.data ?? 0) > 0) ? (
            <Link
              to="/app/subscription"
              className="flex items-center gap-3 border border-line bg-surface px-4 py-2 hover:border-brand min-h-touchxl rounded-card"
            >
              <CreditCard className="h-6 w-6 shrink-0 text-brand" aria-hidden />
              <span className="flex-1 text-base">
                Plan &amp; bills: messages not read:{" "}
                <strong>
                  {shownCount(subAlerts.isLoading, subAlerts.isError, subAlerts.data)}
                </strong>
              </span>
              <ChevronRight className="h-5 w-5 shrink-0 text-muted" aria-hidden />
            </Link>
          ) : null}

          {can(PERM.kitchenView) && !kitchenAccess.notIncluded ? (
            <Link to="/app/kitchen" className={buttonClasses({ variant: "outline", size: "lg", className: "w-full min-h-touchxl" })}>
              Open kitchen screen
            </Link>
          ) : null}
          {canTenant(PERM.catalogManage) ? (
            <Link to="/app/menu/products/new" className={buttonClasses({ variant: "outline", size: "lg", className: "w-full min-h-touchxl" })}>
              <Plus className="h-5 w-5" aria-hidden /> Add a menu item
            </Link>
          ) : null}
        </div>
      </div>

      <Dialog
        open={refusing !== null}
        onClose={() => {
          if (busyId === null) {
            setRefusing(null);
            setErr(null);
          }
        }}
        title={refusing ? `Refuse order ${refusing.orderNumber}?` : "Refuse order?"}
        footer={
        <>
        <div className="mt-4 flex gap-2">
          <Button
            variant="outline"
            size="lg"
            className="flex-1 min-h-touchxl"
            disabled={busyId !== null}
            onClick={() => {
              setRefusing(null);
              setErr(null);
            }}
          >
            Go back
          </Button>
          <Button
            variant="destructive"
            size="lg"
            className="flex-1 min-h-touchxl"
            disabled={!refuseReady || busyId !== null || !refusingDetailReady}
            onClick={() => {
              if (!refusing || !refuseReady) return;
              void answer(
                refusing,
                5,
                refuseReason,
                `Order ${refusing.orderNumber} refused.`,
              ).then((ok) => {
                if (ok) {
                  setRefusing(null);
                  setErr(null);
                }
              });
            }}
          >
            {busyId !== null ? "Please wait…" : "Refuse order"}
          </Button>
        </div>
        {!refusingDetailReady && busyId === null ? (
          <p className="mt-2 text-sm text-muted" role="status">
            Loading order details before refusing — wait a moment.
          </p>
        ) : null}
        </>
        }
      >
        <p className="mb-3 text-base">
          This order will be refused and will not be cooked. Please say why — a reason is
          required.
        </p>
        {err ? (
          <p className="mb-3 rounded-control bg-danger/10 px-3 py-2 text-base font-medium text-danger" role="alert">
            {err}
          </p>
        ) : null}
        <ReasonPicker
          reasons={REFUSE_REASONS}
          choice={refuseChoice}
          onChoice={setRefuseChoice}
          note={refuseText}
          onNote={setRefuseText}
          noteId="refuse-reason-text"
          groupLabel="Reason for refusing"
          disabled={busyId !== null}
        />
      </Dialog>
    </div>
  );
}
