import { useRef, useState } from "react";
import { useT } from "@/lib/messages/messages";
import { workflowMessages } from "@/lib/messages/workflows";
import { commonMessages } from "@/lib/messages/common";
import { visibleRefetchInterval } from "@/lib/polling";
import { PERM } from "@/lib/permissions";
import { Link } from "react-router-dom";
import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  Banknote,
  Bike,
  CalendarDays,
  ChartColumn,
  Check,
  CheckCircle2,
  ChefHat,
  ChevronRight,
  CircleCheck,
  ClipboardList,
  Clock,
  CreditCard,
  Flame,
  ListChecks,
  MapPin,
  OctagonX,
  Percent,
  Plus,
  ReceiptText,
  Search,
  Share2,
  ShieldCheck,
  ShoppingBag,
  Store as StoreIcon,
  UtensilsCrossed,
  Wallet,
  Zap,
} from "lucide-react";
import { Button, buttonClasses } from "@/components/ui/button";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { Dialog } from "@/components/ui/dialog";
import { Skeleton, SkeletonPage } from "@/components/ui/misc";
import { ErrorState, SectionCard, SuccessNote, problemMessage } from "@/components/shared";
import { elapsedLabel, formatDate, pkr } from "@/lib/format";
import { isEscalated } from "./urgency";
import { MasonryCards, OrderStepper } from "./dashboardMasonry";
import { OrderStatusBadge } from "@/components/shared/StatusBadge";
import { useHasTenantScope, useMyTenants, usePermissions } from "@/lib/auth/useSession";
import { useBranch } from "@/lib/branch/BranchContext";
import { shopStatusWords } from "@/lib/shopStatus";
import { ApiProblem } from "@/lib/api/problem";
import { storeApi } from "@/features/store-admin/api";
import { catalogApi, publishAffectedMenus, publishOutcomeNote } from "@/features/catalog/api";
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
import { employeeApi, teamApi } from "@/features/team/api";
import { whatsAppShareUrl } from "@/features/store-admin/shopAddress";
import { daysLeft, daysLeftWords, todayTools, type TodayToolId } from "./todayDashboard";
import { commissionTabVisible, type CommissionSummary } from "@/features/subscription/commission";
import PauseOrdersShortcut from "./PauseOrdersShortcut";
import {
  BranchesToday,
  ChangesToday,
  FindOrderButton,
  MarkSoldOutSheet,
  TeamToday,
  UrgentStrip,
  type UrgentItem,
} from "./todayExtras";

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
  // Changes today audience: menu runners — tenant catalog.manage
  // (owner) OR branch-scoped catalog.manage in an assigned branch
  // (branch manager, who has no tenant store.manage and so no Menu
  // card). Cashier/waiter/kitchen hold no catalog.manage anywhere.
  const canSeeChanges =
    canTenant(PERM.catalogManage) ||
    (access?.branches ?? []).some((b) => b.permissions.includes(PERM.catalogManage));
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
  // Commission is owner-only (manager/cashier/waiter/kitchen never see
  // an amount): the owner of THIS business, not merely a
  // subscription.view holder.
  const isOwner = !!ownerBusinessIdEarly;
  // Cashier money view is collected-only: no sales total, no top
  // food. Role-named when roles are known; otherwise the cashier
  // permission shape (billing.view without manager/owner legs).
  const roleNames = access?.roles ?? [];
  const collectedOnly =
    canSeeSales &&
    !isOwner &&
    (roleNames.includes("Cashier")
      ? !roleNames.some((r) => r === "Manager" || r === "Branch Manager" || r === "Owner")
      : roleNames.length === 0 &&
        can(PERM.billingView) &&
        !can(PERM.tenantsMembersRead) &&
        !canTenant(PERM.catalogManage) &&
        !canTenant(PERM.storeManage));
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
    enabled: (checklistReadsNeeded || canSeeShopCard) && !!menu.data && can(PERM.catalogView),
    retry: false,
  });
  const newOrders = useQuery({
    queryKey: ["orders", "list", "dashboard-new", scopeBranchId ?? "all"],
    queryFn: () => ordersApi.list({ status: "0", page: 1, branchId: scopeBranchId }),
    // Waiter/kitchen are denied this summary server-side — never fire it
    // for a session whose only roles are those two.
    enabled:
      can(PERM.ordersView) &&
      !(access?.roles?.length && access.roles.every((r) => r === "Waiter" || r === "Kitchen")),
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
  const shopTimeZone =
    selectedBranchRow?.timezone || branches.data?.items[0]?.timezone || "Asia/Karachi";
  // Top foods today: reports.advanced only. Entitlement is read from
  // the subscription below; the query itself is gated further down
  // once that verdict is known (see topFoodsEnabled).
  // Assigned-plan summary (owner 2026-12-28): same truth as Plan &
  // bills, compact. Only for subscription.view holders.
  const planSummaryGate = usePlanGate(canTenant(PERM.subscriptionView));
  // Commission strip beside Income: owner-only, same summary read
  // and cache key as Plan & bills. Born-dark (None/ShadowHidden, no
  // history, no exceptions) renders nothing anywhere on Dashboard;
  // a failed read also renders nothing here (Plan & bills keeps the
  // error-reachable tab) so a dark shop never flashes commission.
  const commission = useQuery({
    queryKey: ["subscription", "commission", "summary"],
    queryFn: subscriptionApi.commissionSummaryLite,
    enabled: isOwner && canTenant(PERM.subscriptionView),
    retry: false,
  });
  const kitchenAccess = useKitchenBoardAccess();
  // reports.advanced verdict from the pinned subscription's own
  // entitlements. Known-absent = card absent and no query fired.
  // Unknown (no subscription.view, e.g. cashier) = query runs and
  // the card appears only on success; a server refusal stays absent.
  const planEntitlements = planSummaryGate.subscription?.entitlements;
  const advancedKnown = Array.isArray(planEntitlements);
  const advancedIncluded =
    advancedKnown &&
    planEntitlements.some(
      (e) => e.featureKey === "reports.advanced" && (e.booleanValue === true || e.unlimited === true),
    );
  const topFoods = useQuery({
    queryKey: ["orders", "reports", "top-products", "today", from, to, scopeBranchId ?? "all"],
    queryFn: () => ordersApi.topProducts(from, to, scopeBranchId, 1),
    // Wait for the plan verdict when this person may read it, so a
    // known-absent feature never fires (or flashes) before it lands.
    enabled:
      canSeeSales &&
      !collectedOnly &&
      (!canTenant(PERM.subscriptionView) || planSummaryGate.state !== "loading") &&
      (!advancedKnown || advancedIncluded),
    retry: false,
  });
  // Orders now: oldest active orders (accepted / preparing / ready),
  // merged with the waiting queue below. Counts stay the one grouped
  // query; these bounded oldest-first lists only name the orders.
  const activeLists = useQueries({
    queries: ["1", "2", "3"].map((status) => ({
      queryKey: ["orders", "list", "dashboard-active", status, scopeBranchId ?? "all"],
      queryFn: () =>
        ordersApi.list({ status, page: 1, branchId: scopeBranchId, oldestFirst: true }),
      enabled: can(PERM.ordersView),
      refetchInterval: visibleRefetchInterval(30_000),
    })),
  });
  // Header open chip: backend hours verdict for the working branch
  // (withinHours + nextClosingUtc), never recomputed in the browser.
  const branchHours = useQuery({
    queryKey: ["store", "branches", scopeBranchId, "hours"],
    queryFn: () => storeApi.getHours(scopeBranchId!),
    enabled: !!scopeBranchId && can(PERM.storeView),
    retry: false,
  });
  // Employees used vs limit for the working branch (Shop & plan).
  const employeeUsage = useQuery({
    queryKey: ["access", "branch-employee-usage", scopeBranchId],
    queryFn: () => employeeApi.employeeUsage(scopeBranchId!),
    enabled:
      !!scopeBranchId &&
      (can(PERM.accessAssignmentsRead) || canTenant(PERM.tenantsMembersRead)),
    retry: false,
  });
  const planInvoices = useQuery({
    queryKey: ["subscription", "invoices"],
    queryFn: subscriptionApi.invoices,
    enabled: canTenant(PERM.subscriptionView),
    retry: false,
  });
  // Today live summary (channel counts) + menu activity (Changes
  // today / Check strip). Both server-scoped; failure = unknown,
  // never zero. Activity only for menu runners (owner/manager).
  const liveSummary = useQuery({
    queryKey: ["orders", "today-live-summary", scopeBranchId ?? "all"],
    queryFn: () => ordersApi.todayLiveSummary(scopeBranchId),
    // Sales-shaped summary: same gate as income/reports, never
    // orders.view alone — cashier/waiter/kitchen must not poll a
    // 403 every 30s (review 2027-01-02).
    enabled: canSeeSales,
    refetchInterval: visibleRefetchInterval(30_000),
    retry: false,
  });
  const activityToday = useQuery({
    queryKey: ["catalog", "activity", "today"],
    queryFn: catalogApi.activityToday,
    enabled: canSeeChanges,
    retry: false,
  });
  const teamMembers = useQuery({
    queryKey: ["access", "members", scopedTenantIdEarly],
    queryFn: () => teamApi.members(scopedTenantIdEarly!),
    enabled: !!scopedTenantIdEarly && canTenant(PERM.tenantsMembersRead),
    retry: false,
  });
  const [soldOutOpen, setSoldOutOpen] = useState(false);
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

  const newCount = newOrders.data?.totalCount;
  const s = (summary.data ?? {}) as Record<string, unknown>;
  // Sold-out shortcut follows the route rules exactly: the builder needs
  // whole-business catalog.manage; catalog.view alone can look at products.
  const soldOutTo = canTenant(PERM.catalogManage)
    ? "/app/menu/builder"
    : can(PERM.catalogView) || can(PERM.catalogManage)
      ? "/app/menu/products"
      : null;
  const branchParam = scopeBranchId ? `&branchId=${scopeBranchId}` : "";
  const selectedBranch = branchCtx.selectedBranch;
  // One status vocabulary (UX-010). The plan gate is reused only when
  // it has already answered; while loading the plan axis stays unknown
  // rather than assumed. Hours come from the backend verdict
  // (branchHours.status) — Active with hours unknown stays plain
  // "Open", never a faked "Open now".
  const planPausedKnown =
    canTenant(PERM.subscriptionView) && planSummaryGate.state !== "loading"
      ? planSummaryGate.state !== "entitled" && planSummaryGate.state !== "restricted"
      : setupPlanOn === null
        ? undefined
        : !setupPlanOn;
  const upgradeWaiting =
    planSummaryGate.state === "restricted" || setupGate.state === "restricted";
  const branchWords = selectedBranch
    ? shopStatusWords({
        status: selectedBranch.status,
        planPaused: planPausedKnown,
        upgradeRestricted: upgradeWaiting,
        withinHours: branchHours.data?.status ? branchHours.data.status.withinHours : undefined,
        subject: "branch",
      })
    : null;
  const shopWords =
    branchWords ??
    (store.data
      ? shopStatusWords({
          status: store.data.status,
          planPaused: planPausedKnown,
          upgradeRestricted: upgradeWaiting,
        })
      : null);
  const closingClock = branchHours.data?.status?.nextClosingUtc
    ? new Intl.DateTimeFormat("en-PK", {
        hour: "numeric",
        minute: "2-digit",
        timeZone: branchHours.data.timezone || shopTimeZone,
      }).format(new Date(branchHours.data.status.nextClosingUtc))
    : null;
  const openChip =
    branchWords?.key === "open-now" && closingClock
      ? `Open till ${closingClock}`
      : (branchWords?.label ?? shopWords?.label ?? null);

  // No-plan / unpaid / paused / ended (known via subscription.view):
  // Today is pay + setup only — operational cards and tools are
  // absent, not disabled. Staff who cannot read the plan keep the
  // operational view (existing orders can still be finished; the
  // server and shell banner name the plan state).
  const planBlockedKnown =
    canTenant(PERM.subscriptionView) &&
    (planSummaryGate.state === "no-plan" ||
      planSummaryGate.state === "pending-payment" ||
      planSummaryGate.state === "suspended" ||
      planSummaryGate.state === "ended");

  const salesKnown =
    summary.data != null &&
    ["salesTotal", "totalOrders", "collectedAmount", "outstandingAmount"].every(
      (k) => typeof s[k] === "number" && Number.isFinite(s[k] as number),
    );
  const income = salesKnown
    ? {
        salesTotal: Number(s.salesTotal),
        totalOrders: Number(s.totalOrders),
        collectedAmount: Number(s.collectedAmount),
        outstandingAmount: Number(s.outstandingAmount),
        finishedOrders:
          typeof s.completedOrders === "number" && Number.isFinite(s.completedOrders)
            ? Number(s.completedOrders)
            : undefined,
      }
    : null;

  const countsKnown =
    counts.data != null &&
    [counts.data.pendingConfirmation, counts.data.confirmed, counts.data.preparing, counts.data.ready].every(
      (n) => typeof n === "number" && Number.isFinite(n),
    );
  const activeTotal = countsKnown
    ? counts.data!.confirmed + counts.data!.preparing + counts.data!.ready
    : undefined;
  const ordersNow = (() => {
    const seen = new Set<string>();
    return activeLists
      .flatMap((q) => q.data?.items ?? [])
      .filter((o) => (seen.has(o.id) ? false : (seen.add(o.id), true)))
      .sort((a, b) => a.createdAtUtc.localeCompare(b.createdAtUtc))
      .slice(0, 3);
  })();
  const ordersNowLoading = activeLists.some((q) => q.isLoading);
  const ordersNowError = activeLists.some((q) => q.isError);

  // One top-food line inside Income (Premium/reports.advanced only;
  // Basic known-absent never fires the query, cashier never either).
  // Unknown entitlement + server success is itself the proof.
  const topFood =
    canSeeSales && !collectedOnly && !planBlockedKnown &&
    (advancedIncluded || (!advancedKnown && topFoods.isSuccess))
      ? (topFoods.data?.[0] ?? null)
      : null;

  const menuDetail = setupMenuDetail.data;
  const soldOutCount = menuDetail
    ? menuDetail.items.filter((i) => i.isAvailable === false).length
    : undefined;
  const menuLive = menu.data?.isPublished === true;
  const menuDraft = !!menu.data && (!menu.data.isPublished || menu.data.hasUnpublishedChanges);
  const menuCheckCount = activityToday.data?.checkCount;

  const live = liveSummary.data;
  const tools = todayTools({
    planBlocked: planBlockedKnown,
    canCreateOrder: can(PERM.ordersCreate),
    pauseShown:
      canTenant(PERM.storeManage) || can(PERM.branchesManage),
    needsCheck: (counts.data?.needsCheck ?? 0) > 0 && can(PERM.ordersView),
    deliveryLive:
      can(PERM.ordersView) &&
      ((live?.deliveryToSend ?? 0) > 0 || (live?.deliveryOnWay ?? 0) > 0),
    tablesLive:
      can(PERM.ordersView) &&
      ((live?.tablesBillAsked ?? 0) > 0 || (live?.tablesEating ?? 0) > 0),
    canKitchen: can(PERM.kitchenView) && kitchenAccess.settled && !kitchenAccess.notIncluded,
    pickupReady: countsKnown ? counts.data!.ready > 0 : undefined,
    canSeeOrders: can(PERM.ordersView),
    canCollectCash: can(PERM.paymentsConfirm) && (income?.outstandingAmount ?? 0) > 0,
    canMarkSoldOut: canSeeShopCard && canTenant(PERM.catalogManage) && menuLive,
    canFindOrder: false,
    canShareMenu:
      !!store.data?.slug &&
      store.data.isPublic === true &&
      menuLive &&
      (canTenant(PERM.storeManage) || canTenant(PERM.catalogManage)),
  });
  const toolDefs: Record<
    TodayToolId,
    { label: string; icon: typeof Plus; to: string; badge?: string; external?: boolean; action?: () => void }
  > = {
    "needs-check": {
      label: "Needs check",
      icon: AlertTriangle,
      to: `/app/orders?needsCheck=1${branchParam}`,
      badge: String(counts.data?.needsCheck ?? ""),
    },
    "delivery-send": {
      label: (live?.deliveryToSend ?? 0) > 0 ? "Delivery to send" : "Delivery on its way",
      icon: Bike,
      to: "/app/delivery",
      badge: String((live?.deliveryToSend ?? 0) + (live?.deliveryOnWay ?? 0)),
    },
    "tables-bill": {
      label: (live?.tablesBillAsked ?? 0) > 0 ? "Bill asked" : "Tables",
      icon: UtensilsCrossed,
      to: "/app/tables",
      badge: String((live?.tablesBillAsked ?? 0) || (live?.tablesEating ?? 0)),
    },
    "mark-sold-out": {
      label: "Mark sold out",
      icon: OctagonX,
      to: "#",
      action: () => setSoldOutOpen(true),
    },
    "find-order": {
      label: "Find order",
      icon: Search,
      to: `/app/orders${scopeBranchId ? `?branchId=${scopeBranchId}` : ""}`,
    },
    "kitchen-ready": {
      label: "Kitchen ready",
      icon: ChefHat,
      to: "/app/kitchen",
      badge: countsKnown && counts.data!.preparing > 0 ? String(counts.data!.preparing) : undefined,
    },
    "pickup-ready": {
      label: "Pickup ready",
      icon: ShoppingBag,
      to: `/app/orders?status=3${branchParam}`,
      badge: countsKnown && counts.data!.ready > 0 ? String(counts.data!.ready) : undefined,
    },
    "collect-cash": {
      label: "Collect cash",
      icon: Banknote,
      to: `/app/orders?paymentStatus=0${branchParam}`,
      badge: income ? pkr(income.outstandingAmount) : undefined,
    },
    "share-menu": {
      label: "Share menu",
      icon: Share2,
      to:
        store.data?.slug && typeof window !== "undefined"
          ? whatsAppShareUrl(window.location.origin, store.data.slug, store.data.name)
          : "#",
      external: true,
    },
  };

  // Shop & plan facts.
  const sub = planSummaryGate.subscription;
  const outstandingInvoices = (planInvoices.data ?? []).filter((i) => Number(i.outstanding) > 0);
  const amountDue = planInvoices.data
    ? outstandingInvoices.reduce((n, i) => n + Number(i.outstanding), 0)
    : undefined;
  const dueInvoice = [...outstandingInvoices].sort((a, b) =>
    String(a.dueAtUtc).localeCompare(String(b.dueAtUtc)),
  )[0];
  const dueDateIso =
    dueInvoice?.dueAtUtc ?? sub?.currentPeriodEndsAtUtc ?? sub?.trialEndsAtUtc ?? null;
  const dueDays = daysLeft(dueDateIso);
  const planStatusWord =
    planSummaryGate.state === "pending-payment"
      ? "payment pending"
      : planSummaryGate.state === "entitled"
        ? sub?.pendingPlanChangeStatus &&
          (sub.pendingChangeDirection ?? "").trim().toLowerCase() === "upgrade"
          ? "active — upgrade waiting"
          : sub?.agreedPrice === 0
            ? "active, no payment due for this plan"
            : "active"
        : planSummaryGate.state === "restricted"
          ? "active — upgrade waiting"
          : planSummaryGate.state === "suspended"
            ? "paused by Dastarkhwan"
            : planSummaryGate.state === "no-plan"
              ? "being set up"
              : "ended";
  const pendingWord = sub?.pendingPlanChangeStatus
    ? `${(sub.pendingChangeDirection ?? "").trim().toLowerCase() === "downgrade" ? "Plan change" : "Upgrade"} to ${sub.pendingPlanName ?? "another plan"}${sub.pendingChangeAwaitingAdminAcceptance ? " · waiting for Dastarkhwan to accept" : (amountDue ?? 0) > 0 ? " · payment under review" : " · starts at renewal"}`
    : planSummaryGate.state === "pending-payment" && (amountDue ?? 0) > 0
      ? "Payment waiting to be checked"
      : "Nothing pending";
  const usage = employeeUsage.data;
  const employeesWord = usage
    ? usage.isUnlimited
      ? `${usage.used} · unlimited per branch`
      : usage.isConfigured && usage.limit != null
        ? `${usage.used} of ${usage.limit} per branch`
        : `${usage.used} · limit not set in plan`
    : null;
  const showShopPlan =
    canSeeShopCard || canTenant(PERM.subscriptionView) || can(PERM.ordersView);
  const showMenuCard = canSeeShopCard && !planBlockedKnown && !!store.data;
  const showIncome = canSeeSales && !planBlockedKnown;
  const showDoNow = can(PERM.ordersView) && !planBlockedKnown;
  const showOrdersNow = can(PERM.ordersView) && !planBlockedKnown;

  // Commission strip state (owner-only; born-dark absent). Amounts
  // show ONLY for live+accepted commission or a real issued bill /
  // credit from before — preview/shadow/not-accepted amounts never
  // show. A missing rate reads "Not known yet", never Rs. 0.
  const comm = commission.data;
  const commVisible =
    isOwner &&
    !!comm &&
    commissionTabVisible(comm as unknown as CommissionSummary, "ready");
  const commLive = comm?.enablementMode === "Live";
  const commExceptions = comm?.openExceptionCount ?? 0;
  const commRate = comm?.effectiveRatePercent ?? null;
  const commNotAccepted =
    commLive &&
    (comm?.consentRecorded === false || comm?.consentNeedsReacknowledgement === true);
  const commRateMissing = commLive && commRate === null;
  const commOutstanding = comm?.outstandingCommission ?? 0;
  const commCredit = comm?.commissionCreditBalance ?? 0;
  const commAccrued = comm?.currentPeriod?.accruedCommission ?? comm?.accruedUnbilled;
  const commMoney = (n: number) => money(n, comm?.currency ?? "PKR");
  const commStrip = !commVisible
    ? null
    : commExceptions > 0 || commRateMissing
      ? {
          chip: "Rate missing",
          amount: "Not known yet",
          sub:
            (commExceptions > 0
              ? `${commExceptions} order${commExceptions === 1 ? "" : "s"} waiting for a rate — not counted as Rs. 0. Dastarkhwan sets the rate; ordering keeps working.`
              : "No rate is set for your shop yet — the amount is not known, not Rs. 0.") +
            (commOutstanding > 0
              ? ` Bill still to pay: ${commMoney(commOutstanding)}.`
              : ""),
        }
      : commNotAccepted
        ? {
            chip: "Not accepted",
            amount: null as string | null,
            sub:
              "Commission terms not accepted — no charge until you accept them in Plan & bills." +
              (commOutstanding > 0
                ? ` Bill still to pay: ${commMoney(commOutstanding)}.`
                : ""),
          }
        : commLive
          ? {
              chip: comm?.paused ? "Paused" : commRate === 0 ? "0% rate" : "Live",
              amount:
                commAccrued === undefined
                  ? "Not known yet"
                  : commAccrued < 0
                    ? commMoney(-commAccrued)
                    : commMoney(commAccrued),
              sub: [
                comm?.paused
                  ? "Commission is paused by Dastarkhwan right now — your figures are safe."
                  : commRate === 0
                    ? "0% rate — no commission bill."
                    : commAccrued !== undefined && commAccrued < 0
                      ? "Coming back to you as a reduction on your next commission bill."
                      : "So far this period — a separate bill from your plan bill.",
                comm?.currentPeriod && commRate !== null && commRate !== 0
                  ? `${commRate}% on ${commMoney(comm.currentPeriod.eligibleOrderTotal)} completed sales · ${comm.currentPeriod.orderCount} orders.`
                  : null,
                comm?.nextStatementAtUtc
                  ? `Next bill ${formatDate(comm.nextStatementAtUtc)}.`
                  : null,
                commOutstanding > 0
                  ? `Bill still to pay: ${commMoney(commOutstanding)}.`
                  : null,
              ]
                .filter(Boolean)
                .join(" "),
            }
          : commOutstanding > 0
            ? {
                chip: "Bill to pay",
                amount: commMoney(commOutstanding),
                sub: "Commission bill still to pay — separate from your plan bill. Unpaid commission never stops ordering.",
              }
            : commCredit > 0
              ? {
                  chip: "Credit saved up",
                  amount: commMoney(commCredit),
                  sub: "Commission credit saved up — it will reduce your next commission bill.",
                }
              : {
                  chip: "Past bills",
                  amount: "No bill to pay",
                  sub: "Commission is not on for your shop right now. Past commission bills are in Plan & bills.",
                };

  // Urgent strip: ONLY no-plan and commission exceptions. Late
  // orders, bill-asked, needs-check, draft and routine plan-due
  // live in their own cards/tools — never duplicated here.
  const urgentItems: UrgentItem[] = [
    ...(planBlockedKnown
      ? [
          {
            id: "no-plan",
            text:
              planSummaryGate.state === "suspended"
                ? "Your plan is paused by Dastarkhwan. Please contact Dastarkhwan to restart it — your data is saved."
                : planSummaryGate.state === "no-plan"
                  ? "Your plan is being set up. Your data is saved."
                  : isOwner
                    ? "No active plan — pay the bill to start again. Your data is saved."
                    : "No active plan — ask the owner to pay the bill. Your data is saved.",
            actionLabel:
              isOwner && (amountDue ?? 0) > 0 && canTenant(PERM.subscriptionPaymentsSubmit)
                ? "Pay bill"
                : "See Plan & bills",
            to: "/app/subscription",
          },
        ]
      : []),
    ...(commVisible && commExceptions > 0
      ? [
          {
            id: "commission-rate-missing",
            text: `Commission rate missing for ${commExceptions} order${commExceptions === 1 ? "" : "s"} — amount not known yet, not Rs. 0.`,
            actionLabel: "See commission",
            to: "/app/subscription?tab=commission",
          },
        ]
      : []),
    ...(commVisible && commNotAccepted
      ? [
          {
            id: "commission-not-accepted",
            text: "Commission terms not accepted — no charge until you accept.",
            actionLabel: "Review",
            to: "/app/subscription?tab=commission",
          },
        ]
      : []),
    ...(commVisible && commOutstanding > 0 && commExceptions === 0
      ? [
          {
            id: "commission-bill",
            text: `Commission bill ${commMoney(commOutstanding)} still to pay — separate from your plan bill.`,
            actionLabel: "See commission",
            to: "/app/subscription?tab=commission",
          },
        ]
      : []),
  ];

  const cardCls =
    "flex min-w-0 flex-col gap-3 rounded-card border border-line border-t-[3px] bg-surface p-4 shadow-card";
  const headCls = "flex flex-wrap items-center gap-2 text-base font-bold text-ink";
  const hintCls = "ml-auto text-xs font-medium text-muted";
  const cellCls = "min-w-0 rounded-control border border-line bg-bg/40 px-3 py-2";
  const cellLabelCls = "flex items-center gap-1.5 text-xs font-medium text-muted";
  const toolCls =
    "flex min-h-touch items-center justify-center gap-2 rounded-control border border-line bg-surface px-3 text-sm font-medium text-ink hover:bg-brand-soft/60 lg:min-h-[42px]";

  return (
    <div className="text-sm">
      {/* Header: Dashboard + open chip; branch scope + Find order far
          right (shell header owns New order + Alerts far right). No
          Today/plan chips, no priority subtitle. */}
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-semibold text-ink">Dashboard</h1>
        {openChip ? (
          <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold ${
              branchWords?.tone === "success" || shopWords?.tone === "success"
                ? "border-success/40 bg-success-soft text-success"
                : "border-warning/50 bg-warning-soft text-warning"
            }`}
          >
            <span className="h-2 w-2 shrink-0 rounded-full bg-current" aria-hidden />
            {openChip}
          </span>
        ) : null}
        {branchCtx.branches.length > 1 ? (
        <div className="w-full sm:ml-auto sm:w-56">
            <SearchableSelect
              id="today-branch"
              listLabel={tc("shell.workingBranch")}
              value={branchCtx.selectedBranchId ?? "all"}
              options={[
                ...(branchCtx.hasTenantWideAccess
                  ? [{ value: "all", label: "All branches", icon: MapPin }]
                  : []),
                ...branchCtx.branches.map((b) => ({
                  value: b.branchId,
                  label: b.name,
                  icon: MapPin,
                })),
              ]}
              onChange={(v) => branchCtx.selectBranch(v === "all" ? null : v)}
              placeholder="All branches"
              icon={MapPin}
            />
        </div>
        ) : null}
        {can(PERM.ordersView) && !planBlockedKnown ? (
          <span className={branchCtx.branches.length > 1 ? "" : "ml-auto"}>
            <FindOrderButton branchId={scopeBranchId} />
          </span>
        ) : null}
      </div>

      <UrgentStrip items={urgentItems} />

      <div className="mb-4 flex flex-wrap items-center gap-2">
      <PauseOrdersShortcut planBlocked={planBlockedKnown} knownBranches={branches.data?.items} />
      {tools.length > 0 ? (
        <nav aria-label="Frequent tools" className="flex flex-wrap items-center gap-2 max-sm:flex-1">
          {tools.map((id) => {
            const def = toolDefs[id];
            const Icon = def.icon;
            const inner = (
              <>
                <Icon className="h-[18px] w-[18px] shrink-0 text-brand" aria-hidden />
                <span>{def.label}</span>
                {def.badge ? (
                  <span
                    className={`rounded-full px-1.5 py-0.5 text-[11px] font-semibold ${
                      id === "collect-cash"
                        ? "bg-warning-soft text-warning"
                        : "bg-brand-soft text-brand-deep"
                    }`}
                  >
                    {def.badge}
                  </span>
                ) : null}
              </>
            );
            return def.action ? (
              <button key={id} type="button" onClick={def.action} className={toolCls}>
                {inner}
              </button>
            ) : def.external ? (
              <a key={id} href={def.to} target="_blank" rel="noreferrer" className={toolCls}>
                {inner}
              </a>
            ) : (
              <Link key={id} to={def.to} className={toolCls}>
                {inner}
              </Link>
            );
          })}
        </nav>
      ) : null}
      </div>

      <div
        className="mb-3.5 flex gap-1.5 rounded-card border border-brand/25 bg-brand-soft/50 px-2.5 py-2 text-xs font-semibold"
        aria-label="Order steps: Accept, Cook, Serve, Cash"
      >
        {["Accept", "Cook", "Serve", "Cash"].map((s, i) => (
          <span key={s} className="flex min-w-0 flex-1 items-center gap-1.5">
            <span
              aria-hidden
              className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-brand text-[11px] font-bold text-white"
            >
              {i + 1}
            </span>
            <span className="truncate">{s}</span>
          </span>
        ))}
      </div>

      {msg ? (
        <div className="mb-4" aria-live="polite">
          <SuccessNote>{msg}</SuccessNote>
        </div>
      ) : null}
      {err ? (
        <div className="mb-4">
          <ErrorState message={err} />
        </div>
      ) : null}

      {noWorkAssigned ? (
        <SectionCard ariaLabel="No work assigned" className="mb-4">
          <h2 className="text-base font-bold">No work is assigned to your account yet</h2>
          <p className="mt-1 text-sm text-muted">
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

      <MasonryCards>
        {showDoNow ? (
          <section
            aria-label="Do now"
            data-span="2"
            className={`${cardCls} border-t-danger`}
          >
            <h2 className={headCls}>
              <Zap className="h-[18px] w-[18px] text-brand" aria-hidden /> Do now
              {newCount !== undefined ? (
                <span
                  className={`rounded-full px-2 py-0.5 text-xs font-semibold ${
                    newCount > 0 ? "bg-danger text-on-danger" : "bg-success-soft text-success"
                  }`}
                >
                  {newCount > 0 ? `${newCount} waiting` : "All clear"}
                </span>
              ) : null}
            </h2>
            {newCount !== undefined && newCount > 0 && answerable[0] ? (
              <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] font-medium text-muted">
                <span className="inline-flex items-center gap-1.5">
                  <Clock className="h-4 w-4 text-brand" aria-hidden />
                  Oldest wait {elapsedLabel(answerable[0].createdAtUtc)}
                  {isEscalated(answerable[0]) ? (
                    <span className="font-semibold text-danger">· late</span>
                  ) : null}
                </span>
                {(counts.data?.needsCheck ?? 0) > 0 ? (
                  <Link
                    to={`/app/orders?needsCheck=1${branchParam}`}
                    className="inline-flex min-h-touch items-center rounded-full bg-warning-soft px-2 py-0.5 text-xs font-semibold text-warning lg:min-h-[32px]"
                  >
                    Needs check {counts.data!.needsCheck}
                  </Link>
                ) : null}
              </p>
            ) : null}
            {newOrders.isError ? (
              <ErrorState
                message={problemMessage(newOrders.error)}
                onRetry={() => void newOrders.refetch()}
              />
            ) : newCount === undefined ? (
              <div role="status" aria-label="Loading new orders">
                <Skeleton className="h-32 w-full" />
              </div>
            ) : newCount === 0 ? (
              <div className="flex flex-1 items-center gap-3 py-1">
                <span aria-hidden className="flex h-[42px] w-[42px] shrink-0 items-center justify-center rounded-full bg-success-soft">
                  <CheckCircle2 className="h-5 w-5 text-success" aria-hidden />
                </span>
                <div>
                  <p className="text-sm font-semibold">No new orders right now</p>
                  <p className="text-[13px] text-muted">
                    New orders appear here. Checks every 30 seconds.
                  </p>
                </div>
              </div>
            ) : (
              <>
                {!canAnswer ? (
                  <p className="rounded-control bg-brand-soft px-3 py-2 text-sm font-medium text-brand-deep" role="note">
                    You can see new orders, but your job does not include accepting or
                    refusing them.
                  </p>
                ) : null}
                <ul className="divide-y divide-line">
                  {answerable.map((o, i) => {
                    const detail = answerableDetails[i];
                    const itemCount = detail?.data
                      ? detail.data.items.reduce((n, item) => n + item.quantity, 0)
                      : undefined;
                    const busy = busyId === o.id;
                    const detailReady = !!detail?.data;
                    const detailFailed = !!detail?.isError;
                    const late = isEscalated(o);
                    return (
                      <li key={o.id} className="py-3 first:pt-0 last:pb-0">
                        <div className="flex flex-wrap items-start gap-x-3 gap-y-2">
                          <Link
                            to={`/app/orders/${o.id}`}
                            className="min-w-[150px] flex-1"
                            aria-label={`Open order ${o.orderNumber}`}
                          >
                            <span className="block text-sm">
                              <strong>
                                #<bdi>{o.orderNumber}</bdi>
                              </strong>{" "}
                              · {dineInTableLabel(o) ?? orderTypeLabel(o.orderType)} ·{" "}
                              {o.customerName}
                            </span>
                            <span className="mt-0.5 block text-sm">
                              <span className={late ? "font-semibold text-danger" : "text-muted"}>
                                Waiting {elapsedLabel(o.createdAtUtc)}
                                {late ? " · late" : ""}
                              </span>
                              <span className="text-muted">
                                {itemCount !== undefined
                                  ? ` · ${itemCount} item${itemCount === 1 ? "" : "s"}`
                                  : detail?.isError
                                    ? ""
                                    : " · … items"}
                              </span>
                            </span>
                          </Link>
                          <span className="text-sm font-semibold">{pkr(o.total)}</span>
                          <div className="w-full"><OrderStepper status={0} /></div>
                          {canAnswer ? (
                            <span className="flex gap-2 max-sm:w-full">
                              <Button
                                className="min-h-touch flex-1 px-4 text-sm lg:min-h-[40px] sm:flex-none"
                                disabled={busyId !== null || !detailReady}
                                aria-label={`Accept order ${o.orderNumber}`}
                                onClick={() =>
                                  void answer(o, 1, null, `Order ${o.orderNumber} accepted.`)
                                }
                              >
                                {busy || !detailReady ? "Please wait…" : "Accept"}
                              </Button>
                              <Button
                                variant="outline"
                                className="min-h-touch flex-1 px-4 text-sm lg:min-h-[40px] sm:flex-none"
                                disabled={busyId !== null || !detailReady}
                                aria-label={`Refuse order ${o.orderNumber}`}
                                onClick={() => {
                                  setErr(null);
                                  setRefuseChoice("");
                                  setRefuseText("");
                                  setRefusing(o);
                                }}
                              >
                                {busy || !detailReady ? "Please wait…" : "Refuse"}
                              </Button>
                            </span>
                          ) : null}
                        </div>
                        {canAnswer && !detailReady ? (
                          detailFailed ? (
                            <p className="mt-2 text-sm text-muted" role="note">
                              Order details could not be loaded, so this order cannot be
                              answered yet.{" "}
                              <button
                                type="button"
                                className="min-h-touch font-semibold text-brand underline lg:min-h-control"
                                onClick={() => void detail?.refetch()}
                              >
                                Try again
                              </button>
                            </p>
                          ) : (
                            <p className="mt-2 text-sm text-muted" role="status">
                              Loading order details…
                            </p>
                          )
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
                <Link
                  to={`/app/orders?status=0${branchParam}`}
                  className="flex min-h-touch items-center gap-1 self-start text-sm font-semibold text-brand lg:min-h-[40px]"
                >
                  {newCount > answerable.length
                    ? `+${newCount - answerable.length} more · See all`
                    : "See all orders"}
                  <ChevronRight className="h-4 w-4" aria-hidden />
                </Link>
              </>
            )}
          </section>
        ) : null}

        {showOrdersNow ? (
          <section
            aria-label="Orders now"
            className={`${cardCls} border-t-accent`}
          >
            <h2 className={headCls}>
              <ReceiptText className="h-[18px] w-[18px] text-brand" aria-hidden /> Orders now
              <span className={hintCls}>
                {counts.isError
                  ? "could not check"
                  : activeTotal === undefined
                    ? "checking…"
                    : `${activeTotal} active`}
              </span>
            </h2>
            {countsKnown ? (
              <div className="flex gap-2">
                {([
                  { label: "Accepted", value: counts.data!.confirmed, to: `/app/orders?status=1${branchParam}`, icon: Check },
                  { label: "Preparing", value: counts.data!.preparing, to: can(PERM.kitchenView) && !kitchenAccess.notIncluded ? "/app/kitchen" : `/app/orders?status=2${branchParam}`, icon: ChefHat },
                  { label: "Ready", value: counts.data!.ready, to: `/app/orders?status=3${branchParam}`, icon: ShoppingBag },
                ] as const).map((c) => (
                  <Link key={c.label} to={c.to} aria-label={`${c.label} ${c.value}`} className="flex min-w-0 flex-1 items-center gap-1.5 rounded-control border border-line bg-bg/40 px-2.5 py-2 hover:bg-brand-soft/60">
                    <c.icon className="h-4 w-4 shrink-0 text-brand" aria-hidden />
                    <b className="text-base font-semibold">{c.value}</b>
                    <span className="truncate text-xs font-medium text-muted">{c.label}</span>
                  </Link>
                ))}
              </div>
            ) : null}
            {ordersNowError && ordersNow.length === 0 ? (
              <p className="text-sm" role="alert">
                Orders now could not be checked.{" "}
                <button
                  type="button"
                  className="min-h-touch font-semibold text-brand underline lg:min-h-control"
                  onClick={() => {
                    activeLists.forEach((q) => void q.refetch());
                    void counts.refetch();
                  }}
                >
                  Try again
                </button>
              </p>
            ) : ordersNowLoading && ordersNow.length === 0 ? (
              <div role="status" aria-label="Loading orders now">
                <Skeleton className="h-24 w-full" />
              </div>
            ) : ordersNow.length === 0 ? (
              <div className="flex flex-1 items-center gap-3 py-1">
                <span aria-hidden className="flex h-[42px] w-[42px] shrink-0 items-center justify-center rounded-full bg-warning-soft">
                  <ShoppingBag className="h-5 w-5 text-warning" aria-hidden />
                </span>
                <div>
                  <p className="text-sm font-semibold">No orders being made</p>
                  <p className="text-[13px] text-muted">Accepted, preparing and ready orders show here.</p>
                </div>
              </div>
            ) : (
              <ul className="divide-y divide-line">
                {ordersNow.map((o) => {
                  const type = dineInTableLabel(o) ?? orderTypeLabel(o.orderType);
                  const Icon =
                    type === "Delivery" ? Bike : type.startsWith("Dine-in") ? UtensilsCrossed : ShoppingBag;
                  return (
                    <li key={o.id}>
                      <Link
                        to={`/app/orders/${o.id}`}
                        className="flex min-h-touch flex-wrap items-center gap-x-3 gap-y-1 py-2 lg:min-h-[44px]"
                        aria-label={`Open order ${o.orderNumber}`}
                      >
                        <span className="flex min-w-[140px] flex-1 items-center gap-2">
                          <Icon className="h-[18px] w-[18px] shrink-0 text-brand" aria-hidden />
                          <span className="min-w-0">
                            <strong>
                              #<bdi>{o.orderNumber}</bdi>
                            </strong>{" "}
                            · {type}{" "}
                            <span className="text-muted">· {elapsedLabel(o.createdAtUtc)}</span>
                          </span>
                        </span>
                        <span className="font-semibold">{pkr(o.total)}</span>
                        <OrderStatusBadge status={o.status} />
                        <span className="block w-full"><OrderStepper status={typeof o.status === "number" ? o.status : 1} /></span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}
            {live &&
            (((live.deliveryToSend ?? 0) > 0 || (live.deliveryOnWay ?? 0) > 0) ||
              ((live.tablesEating ?? 0) > 0 || (live.tablesBillAsked ?? 0) > 0)) ? (
              <p className="mt-auto flex flex-wrap gap-x-4 gap-y-1 border-t border-line pt-2.5 text-[13px] font-medium text-muted">
                {(live.deliveryToSend ?? 0) > 0 || (live.deliveryOnWay ?? 0) > 0 ? (
                  <Link to="/app/delivery" className="inline-flex min-h-touch items-center gap-1.5 font-semibold text-brand lg:min-h-[32px]">
                    <Bike className="h-4 w-4" aria-hidden />
                    Delivery {live.deliveryToSend ?? 0} to send · {live.deliveryOnWay ?? 0} on its way
                  </Link>
                ) : null}
                {(live.tablesEating ?? 0) > 0 || (live.tablesBillAsked ?? 0) > 0 ? (
                  <Link to="/app/tables" className="inline-flex min-h-touch items-center gap-1.5 font-semibold text-brand lg:min-h-[32px]">
                    <UtensilsCrossed className="h-4 w-4" aria-hidden />
                    Tables {live.tablesEating ?? 0} eating · {live.tablesBillAsked ?? 0} bill asked
                  </Link>
                ) : null}
              </p>
            ) : null}
          </section>
        ) : null}

        {showIncome ? (
          <section
            aria-label={collectedOnly ? "Collected today" : "Income today"}
            className={`${cardCls} border-t-brand`}
          >
            <h2 className={headCls}>
              <ChartColumn className="h-[18px] w-[18px] text-brand" aria-hidden />{" "}
              {collectedOnly ? "Collected today" : "Income today"}
              {!collectedOnly ? (
                <Link to="/app/reports" className={`${hintCls} font-semibold text-brand`}>
                  Reports
                </Link>
              ) : null}
            </h2>
            {income ? (
              <>
                <div>
                  <p className="text-[26px] font-semibold leading-tight">
                    {pkr(collectedOnly ? income.collectedAmount : income.salesTotal)}
                  </p>
                  {!collectedOnly ? (
                    <p className="mt-0.5 text-[13px] text-muted">
                      {income.finishedOrders !== undefined
                        ? `${income.finishedOrders} finished of ${income.totalOrders} orders`
                        : `${income.totalOrders} orders`}
                    </p>
                  ) : null}
                </div>
                <dl className="mt-auto divide-y divide-line border-t border-line">
                  {live?.cashCollected != null ? (
                    <div className="flex items-center justify-between gap-3 py-2">
                      <dt className="inline-flex items-center gap-2 text-sm">
                        <Banknote className="h-4 w-4 text-brand" aria-hidden /> Cash
                      </dt>
                      <dd className="font-semibold">{pkr(live.cashCollected)}</dd>
                    </div>
                  ) : null}
                  {live?.bankCollected != null ? (
                    <div className="flex items-center justify-between gap-3 py-2">
                      <dt className="inline-flex items-center gap-2 text-sm">
                        <Wallet className="h-4 w-4 text-brand" aria-hidden /> Bank
                      </dt>
                      <dd className="font-semibold">{pkr(live.bankCollected)}</dd>
                    </div>
                  ) : null}
                  {live?.cashCollected == null && live?.bankCollected == null && !collectedOnly ? (
                    <div className="flex items-center justify-between gap-3 py-2">
                      <dt className="inline-flex items-center gap-2 text-sm">
                        <CircleCheck className="h-4 w-4 text-brand" aria-hidden /> Collected
                      </dt>
                      <dd className="font-semibold">{pkr(income.collectedAmount)}</dd>
                    </div>
                  ) : null}
                  <div className="flex items-center justify-between gap-3 py-2">
                    <dt className="inline-flex items-center gap-2 text-sm">
                      <AlertTriangle className="h-4 w-4 text-brand" aria-hidden /> Still due / to
                      collect
                    </dt>
                    <dd className="font-semibold">{pkr(income.outstandingAmount)}</dd>
                  </div>
                  {topFood ? (
                    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2">
                      <dt className="inline-flex items-center gap-2 text-sm">
                        <Flame className="h-4 w-4 text-brand" aria-hidden /> Top food today
                      </dt>
                      <dd className="min-w-0 break-words text-end font-semibold">
                        {topFood.productName}
                        {topFood.variantName ? ` · ${topFood.variantName}` : ""} ·{" "}
                        {topFood.quantitySold} sold
                      </dd>
                    </div>
                  ) : null}
                </dl>
              </>
            ) : summary.isLoading ? (
              <div role="status" aria-label="Loading income">
                <Skeleton className="h-24 w-full" />
                <p className="mt-2 text-sm text-muted">Checking today&apos;s sales…</p>
              </div>
            ) : (
              <p className="text-sm" role="alert">
                Could not check today&apos;s sales.{" "}
                <button
                  type="button"
                  className="min-h-touch font-semibold text-brand underline lg:min-h-control"
                  onClick={() => void summary.refetch()}
                >
                  Try again
                </button>
              </p>
            )}
          </section>
        ) : null}

        {commStrip ? (
          <Link
            to="/app/subscription?tab=commission"
            aria-label="Open commission billing"
            className="flex min-w-0 flex-col gap-2 rounded-card border border-brand bg-brand p-4 text-on-brand shadow-card"
          >
            <span className="flex flex-wrap items-center gap-2 text-base font-bold">
              <Percent className="h-[18px] w-[18px]" aria-hidden /> Commission
              <span className="rounded-full bg-white/20 px-2 py-0.5 text-xs font-semibold">
                {commStrip.chip}
              </span>
            </span>
            {commStrip.amount ? (
              <span className="text-[26px] font-semibold leading-tight">{commStrip.amount}</span>
            ) : null}
            <span className="text-sm opacity-95">{commStrip.sub}</span>
            <span className="mt-auto inline-flex min-h-touch items-center gap-1 self-start rounded-control bg-surface px-3 py-1.5 text-sm font-bold text-brand-deep lg:min-h-[40px]">
              <CalendarDays className="h-4 w-4" aria-hidden /> See commission
              <ChevronRight className="h-4 w-4" aria-hidden />
            </span>
          </Link>
        ) : null}

        {showMenuCard ? (
          <section aria-label="Menu" className={`${cardCls} border-t-brand`}>
            <h2 className={headCls}>
              <ClipboardList className="h-[18px] w-[18px] text-brand" aria-hidden /> Menu
              {menu.data ? (
                <span
                  className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold ${
                    menuLive && !menu.data.hasUnpublishedChanges
                      ? "bg-success-soft text-success"
                      : "bg-warning-soft text-warning"
                  }`}
                >
                  <Check className="h-3.5 w-3.5" aria-hidden />
                  {menuLive
                    ? menu.data.hasUnpublishedChanges
                      ? "Draft changes not live"
                      : "Live"
                    : "Not live yet"}
                </span>
              ) : null}
              {menu.isError ? (
                <span className={hintCls}>Menu state could not be loaded</span>
              ) : menuLive && menu.data?.hasUnpublishedChanges ? (
                <span className={hintCls}>Customers see the old menu</span>
              ) : menu.data && !menuLive ? (
                <span className={hintCls}>Customers cannot see it yet</span>
              ) : null}
            </h2>
            <div className="grid grid-cols-3 gap-2">
              <div className={cellCls}>
                <span className={cellLabelCls}>
                  <OctagonX className="h-4 w-4 shrink-0 text-brand" aria-hidden /> Sold out
                </span>
                <span className="mt-0.5 block text-base font-semibold">
                  {shownCount(setupMenuDetail.isLoading, setupMenuDetail.isError, soldOutCount)}
                </span>
              </div>
              <div className={cellCls}>
                <span className={cellLabelCls}>
                  <ClipboardList className="h-4 w-4 shrink-0 text-brand" aria-hidden /> Draft
                  changes
                </span>
                <span className="mt-0.5 block text-base font-semibold">
                  {menu.isError
                    ? "—"
                    : !menu.data
                      ? "…"
                      : menu.data.hasUnpublishedChanges || !menuLive
                        ? "Waiting"
                        : "None"}
                </span>
              </div>
              <div className={cellCls}>
                <span className={cellLabelCls}>
                  <AlertTriangle className="h-4 w-4 shrink-0 text-brand" aria-hidden /> To check
                </span>
                <span className="mt-0.5 block text-base font-semibold">
                  {shownCount(activityToday.isLoading, activityToday.isError, menuCheckCount)}
                </span>
              </div>
            </div>
            {menuDraft && canTenant(PERM.catalogManage) ? (
              <div className="flex flex-wrap gap-2">
                <Link
                  to="/app/menu/builder"
                  className={buttonClasses({ className: "min-h-touch lg:min-h-[42px]" })}
                >
                  <CheckCircle2 className="h-[18px] w-[18px]" aria-hidden /> Put live now
                </Link>
              </div>
            ) : null}
            <ChangesToday enabled={canSeeChanges} />
            {planBlocked && soldOutTo === "/app/menu/builder" ? (
              <p className="text-sm text-muted" role="note">
                Menu changes are paused by your plan, so sold-out cannot be marked right now.
                You can still look at the menu.
              </p>
            ) : null}
          </section>
        ) : null}

        {!showMenuCard && canSeeChanges && !planBlockedKnown ? (
          <ChangesToday enabled={canSeeChanges} card />
        ) : null}

        {canSeeShopCard && !planBlockedKnown ? (
          <BranchesToday
            branches={(branches.data?.items ?? []).map((b) => ({
              id: b.id,
              name: b.name,
              state: b.pausedAtUtc
                ? "Paused"
                : lifecycleState(b.status) === "active"
                  ? "Open"
                  : lifecycleState(b.status) === "draft"
                    ? "Not open yet"
                    : "Closed",
              attention: !!b.pausedAtUtc || lifecycleState(b.status) !== "active",
            }))}
            selectedBranchId={branchCtx.selectedBranchId}
            onPick={(id) => branchCtx.selectBranch(id)}
          />
        ) : null}

        {!planBlockedKnown ? (
          <TeamToday
            membersWord={
              teamMembers.data ? String(teamMembers.data.totalCount ?? teamMembers.data.items.length) : null
            }
            employeesWord={employeesWord}
            branchName={selectedBranch?.name ?? null}
          />
        ) : null}

        {showShopPlan ? (
          <section aria-label="Shop and plan" className={`${cardCls} border-t-brand`}>
            <h2 className={headCls}>
              <StoreIcon className="h-[18px] w-[18px] text-brand" aria-hidden /> Shop &amp; plan
              {!canTenant(PERM.subscriptionView) ? (
                <span className={hintCls}>Plan &amp; money: owner only</span>
              ) : null}
            </h2>
            {storeNotSetUp && canSeeShopCard ? (
              <p className="text-sm text-muted">
                <strong className="text-ink">No shop yet.</strong> Finish setup to open your shop.
              </p>
            ) : store.isError && canSeeShopCard ? (
              <ErrorState message={problemMessage(store.error)} onRetry={() => void store.refetch()} />
            ) : null}
            {canTenant(PERM.subscriptionView) && planSummaryGate.state !== "loading" ? (
              <dl className="divide-y divide-line">
                <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2">
                  <dt className="inline-flex items-center gap-2 text-sm">
                    <ShieldCheck className="h-4 w-4 text-brand" aria-hidden /> Plan
                  </dt>
                  <dd className="font-semibold">
                    {sub ? `${sub.planName} · ${planStatusWord}` : "No plan yet"}
                  </dd>
                </div>
                {dueDateIso ? (
                  <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2">
                    <dt className="inline-flex items-center gap-2 text-sm">
                      <CalendarDays className="h-4 w-4 text-brand" aria-hidden />{" "}
                      {(amountDue ?? 0) > 0 ? "Due date" : "Renews"}
                    </dt>
                    <dd className="font-semibold">
                      {formatDate(dueDateIso)}
                      {daysLeftWords(dueDays) ? ` · ${daysLeftWords(dueDays)}` : ""}
                    </dd>
                  </div>
                ) : null}
                <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2">
                  <dt className="inline-flex items-center gap-2 text-sm">
                    <Banknote className="h-4 w-4 text-brand" aria-hidden /> Plan amount due
                  </dt>
                  <dd className="font-semibold">
                    {planInvoices.isError
                      ? "—"
                      : amountDue === undefined
                        ? "…"
                        : amountDue === 0
                          ? `${pkr(0)} · Paid`
                          : pkr(amountDue)}
                  </dd>
                </div>
                {pendingWord !== "Nothing pending" ? (
                  <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2">
                    <dt className="inline-flex items-center gap-2 text-sm">
                      <Clock className="h-4 w-4 text-brand" aria-hidden /> Pending
                    </dt>
                    <dd className="min-w-0 break-words text-end font-semibold">{pendingWord}</dd>
                  </div>
                ) : null}
              </dl>
            ) : !canTenant(PERM.subscriptionView) ? (
              <dl className="divide-y divide-line">
                <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2">
                  <dt className="inline-flex items-center gap-2 text-sm">
                    <StoreIcon className="h-4 w-4 text-brand" aria-hidden /> Shop
                  </dt>
                  <dd className="font-semibold">{store.data?.name ?? "…"}</dd>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2">
                  <dt className="inline-flex items-center gap-2 text-sm">
                    <MapPin className="h-4 w-4 text-brand" aria-hidden /> Branch
                  </dt>
                  <dd className="font-semibold">
                    {selectedBranch?.name ??
                      (branchCtx.branches.length > 1 ? "All branches" : "Your branch")}
                  </dd>
                </div>
              </dl>
            ) : null}

            {canTenant(PERM.subscriptionView) && planSummaryGate.state !== "loading" ? (
              sub ? (
                <>
                  {planSummaryGate.state === "pending-payment" ? (
                    <p className="text-sm text-muted">
                      {dueInvoice
                        ? `${money(Number(dueInvoice.outstanding), dueInvoice.currency)} is due. `
                        : ""}
                      Pay by bank transfer, JazzCash or Easypaisa in Plan &amp; bills and tell us;
                      opening your shop and putting your menu live wait until we confirm it.
                      Being given the plan is not the same as paying for it.
                    </p>
                  ) : null}
                  {sub.pendingPlanChangeStatus ? (
                    <p className="text-sm" role="status">
                      {(sub.pendingChangeDirection ?? "").trim().toLowerCase() === "upgrade"
                        ? sub.pendingChangeAwaitingAdminAcceptance
                          ? `Upgrade to ${sub.pendingPlanName ?? "another plan"} is not active yet. Your shop is working normally on ${sub.planName} — nothing is left to pay, and the new plan starts as soon as Dastarkhwan accepts your request. You can cancel the upgrade in Plan & bills before it is accepted.`
                          : `Upgrade to ${sub.pendingPlanName ?? "another plan"} is not active yet. Your shop is working normally on ${sub.planName} — the new plan starts as soon as we confirm the difference payment. You can cancel the upgrade in Plan & bills before we confirm.`
                        : `Plan change waiting: ${sub.pendingPlanName ?? "another plan"} starts at renewal${sub.currentPeriodEndsAtUtc ? ` on ${formatDate(sub.currentPeriodEndsAtUtc)}` : ""}. ${sub.planName} keeps working normally until then. One plan change at a time — you can cancel it in Plan & bills.`}
                    </p>
                  ) : null}
                  {canTenant(PERM.subscriptionPaymentsSubmit) && (amountDue ?? 0) > 0 ? (
                    <Link
                      to="/app/subscription"
                      className="flex min-h-touch flex-wrap items-center gap-2 rounded-control bg-brand px-4 py-2 text-sm font-semibold text-on-brand lg:min-h-[48px]"
                    >
                      <CreditCard className="h-[18px] w-[18px] shrink-0" aria-hidden />
                      Pay bill
                      <span className="ml-auto text-[13px] font-medium">
                        {pkr(amountDue!)}
                        {dueDateIso ? ` · Due ${formatDate(dueDateIso)}` : ""}
                      </span>
                    </Link>
                  ) : (
                    <Link
                      to="/app/subscription"
                      className="inline-flex min-h-touch items-center gap-2 self-start rounded-control border border-line px-3 py-1.5 font-semibold text-brand-deep hover:bg-brand-soft/60 lg:min-h-[42px]"
                    >
                      <CreditCard className="h-[18px] w-[18px] text-brand" aria-hidden />
                      Plan &amp; bills
                    </Link>
                  )}
                </>
              ) : (
                <>
                  <AssignedPlanNotice
                    facts={{ assignmentState: "setup_pending" }}
                    onRetry={
                      canTenant(PERM.subscriptionManage) ? () => void retryPlanSetup() : undefined
                    }
                    retryBusy={planRetryBusy}
                    showPayLink={false}
                  />
                  {planRetryNote ? (
                    <p className="text-sm font-medium" role="status">
                      {planRetryNote}
                    </p>
                  ) : null}
                </>
              )
            ) : null}
          </section>
        ) : null}

        {showSetupChecklist || onboardingIncomplete || menuNotLive ? (
          <section
            aria-label="Shop setup"
            className={`${cardCls} border-t-accent`}
          >
            <div id="today-setup">
              <h2 className={headCls}>
                <ListChecks className="h-[18px] w-[18px] text-brand" aria-hidden /> Shop setup
              </h2>
              <p className="mb-3 mt-1 text-sm text-muted" role="status">
                {t("dash.finishSetup")}. Do these in any order — each one opens the exact place
                to finish it.
                {onboardingIncomplete && setupStep !== null
                  ? ` Guided setup is at Step ${setupStep} of ${ONBOARDING_TOTAL_STEPS} — ${ONBOARDING_STEP_NAMES[setupStep - 1]}.`
                  : ""}
                {readinessNextLabel ? ` Next task: ${readinessNextLabel}.` : ""}
                {menuNotLive && !showSetupChecklist
                  ? " Your menu is not live yet — customers cannot see it."
                  : ""}
              </p>
              {showSetupChecklist ? (
                <Checklist
                  label="Setup checklist"
                  items={setupTasks.filter((task) => task.state !== "done").map((task) => ({
                    id: task.id,
                    label: task.label,
                    state:
                      task.state === "done"
                        ? "done"
                        : task.state === "unknown"
                          ? "unknown"
                          : "blocked",
                    consequence: task.why,
                    action:
                      task.state !== "done" && task.to && taskActionAllowed(task.id) ? (
                        <Link
                          to={task.id === "open" && menu.data?.isPublished ? "/onboarding" : task.to}
                          className={buttonClasses({ variant: "outline", size: "compact" })}
                        >
                          {task.id === "open" && menu.data?.isPublished
                            ? "Open shop"
                            : task.actionLabel}
                        </Link>
                      ) : task.state === "unknown" ? (
                        <Button
                          variant="outline"
                          size="compact"
                          onClick={() => {
                            void onboardingStatus.refetch();
                            void store.refetch();
                            void branches.refetch();
                            void setupHours.refetch();
                            void setupDelivery.refetch();
                            void setupMenuDetail.refetch();
                          }}
                        >
                          Try again
                        </Button>
                      ) : undefined,
                  }))}
                />
              ) : null}
              <div className="mt-3 flex flex-wrap gap-2">
                {onboardingIncomplete ? (
                  <Link
                    to="/onboarding"
                    className={buttonClasses({ size: "lg", className: "min-h-touch flex-1 sm:flex-none" })}
                  >
                    Continue setup
                  </Link>
                ) : showSetupChecklist ? (
                  <Link
                    to="/onboarding"
                    className={buttonClasses({ size: "lg", className: "min-h-touch flex-1 sm:flex-none" })}
                  >
                    Continue setup
                  </Link>
                ) : null}
                {menuNotLive && canTenant(PERM.catalogManage) ? (
                  <Link
                    to="/app/menu/builder"
                    className={buttonClasses({
                      variant: "outline",
                      size: "lg",
                      className: "min-h-touch",
                    })}
                  >
                    Put menu live
                  </Link>
                ) : null}
              </div>
            </div>
          </section>
        ) : null}
      </MasonryCards>

      <MarkSoldOutSheet
        open={soldOutOpen}
        onClose={() => setSoldOutOpen(false)}
        foods={(menuDetail?.items ?? []).map((i) => ({
          id: i.id,
          name: i.productName,
          isAvailable: i.isAvailable !== false,
        }))}
        onMark={async (food, mode) => {
          if (!menu.data) throw new Error("Menu is still loading.");
          await catalogApi.bulkAvailability({
            menuId: menu.data.id,
            menuItemIds: [food.id],
            target: 0,
            isAvailable: false,
            branchId: null,
            soldOutMode: mode,
          });
          // Overall sold-out is a menu write: customers see the
          // published snapshot, so republish this menu before
          // claiming they see it (useBranchChange pattern). A
          // failed republish keeps the sheet open with a plain
          // retry — tapping Mark sold out again re-sends the same
          // sold-out write and republishes.
          const outcome = await publishAffectedMenus({ onlyMenuIds: [menu.data.id] });
          await queryClient.invalidateQueries({ queryKey: ["catalog"] });
          if (outcome.failed.length > 0)
            throw new Error(
              `${food.name} is marked sold out, but customers do not see it yet. Tap “Mark sold out” again to put it live.`,
            );
          setMsg(
            `${
              mode === "today"
                ? `${food.name} is sold out today. It comes back tomorrow morning by itself.`
                : `${food.name} is sold out until you turn it back on.`
            } ${publishOutcomeNote(outcome)}`,
          );
        }}
      />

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
