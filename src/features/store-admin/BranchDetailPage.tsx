import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { PERM } from "@/lib/permissions";
import { Link, Navigate, useBlocker, useLocation, useNavigate, useParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Banknote, Bell, Bike, ChefHat, ChevronDown, ChevronRight, Clock, Download, Eye, LayoutGrid, LocateFixed, Lock, Map as MapIcon, MapPin, MessageCircle, Pause, Phone, QrCode, ReceiptText, ShoppingBag, Store, TriangleAlert, Users, UtensilsCrossed } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { Badge, Switch, SkeletonPage } from "@/components/ui/misc";
import { AccessDeniedState, Field, ErrorState, ErrorSummary, SectionCard, SuccessNote, ConfirmDialog, problemMessage, SaveStatus } from "@/components/shared";
import { StickyActionBar, stickyActionBarContentClass } from "@/components/shared/guidance";
import { Tabs } from "@/components/ui/tabs";
import { useBranch } from "@/lib/branch/BranchContext";
import { EditedBranchNote } from "@/lib/branch/branchPicker";
import {
  BRANCH_SECTIONS,
  branchSectionUrl,
  branchTab,
  branchTabUrl,
  isSameBranchWorkspaceUrl,
  resolveBranchSection,
  sectionOfPart,
  visibleBranchTabs,
  type BranchSectionKey,
  type BranchTabKey,
} from "./branchTabs";
import { useBusyGuard } from "@/features/catalog/catalogUi";
import { useUnsavedGuard } from "@/components/shared/unsavedGuard";
import { qk } from "@/lib/api/queryKeys";
import { enumName } from "@/lib/utils";
import { useCurrentTenant, usePermissions } from "@/lib/auth/useSession";
import { downloadQrPng, storeApi, type BranchDto } from "./api";
import { TableSetup } from "@/features/tables/TableSetup";
import { tablesApi } from "@/features/tables/api";
import { ApiProblem } from "@/lib/api/problem";
import { hasUsableWhatsAppNumber } from "@/lib/whatsapp";
import { usePlanEntitlements } from "./planEntitlements";
import {
  addressLengthError,
  dayHoursErrorDetail,
  emailError,
  phoneError,
  whatsAppError,
  branchTodayKey,
  specialDateError,
  weekHoursErrorDetail,
  type HourInterval,
} from "./validate";
import { BeforeYouOpen } from "./BeforeYouOpen";
import { requestCurrentPosition } from "@/lib/geolocation";
import { deliveryApi } from "@/features/delivery/api";
import { canReadDeliverySettings } from "@/features/delivery/model";
import { branchChecklist, checklistComplete } from "./completeness";
import { formatClock } from "@/features/storefront/orderType";
import { shopStatusWords } from "@/lib/shopStatus";
import { PrinterSettings } from "@/features/printing/PrinterSettings";
import { useNavVisibility } from "@/features/subscription/navVisibility";
import { NotInPlanExplain } from "@/features/subscription/NotInPlan";
import { usePrintingFlag } from "@/features/printing/printingFlag";

const MapEditorDialog = lazy(() =>
  import("@/components/shared/map-editor/MapEditorDialog").then((m) => ({
    default: m.MapEditorDialog,
  })),
);
const BRANCH_STATUS = ["Draft", "Active", "Suspended", "Closed"] as const;
const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
// Delivery / Orders & payments / Tables & QR embed the same page
// components their other homes render, branch fixed (B3). Lazy: those
// pages import PaymentTab/BranchTablesTab/QrTab from this file, and
// lazy tabs keep the branch first paint light.
const OrdersPaymentsPage = lazy(() => import("./OrdersPaymentsPage"));
const DeliverySettings = lazy(() =>
  import("@/features/delivery/DeliverySettings").then((m) => ({ default: m.DeliverySettings })),
);
const TablesQrPage = lazy(() => import("./TablesQrPage"));
const EmployeesSection = lazy(() =>
  import("@/features/team/EmployeesSection").then((m) => ({
    default: m.EmployeesSection,
  })),
);

export default function BranchDetailPage() {
  const { branchId: id = "", section } = useParams();
  // Keyed by branch: opening another branch starts a fresh workspace
  // (visited tabs and dirty state never carry across branches).
  return <BranchWorkspace key={id} branchId={id} section={section} />;
}

/**
 * Branch workspace (P0b, owner approved 2026-12-30): nine branch
 * settings in three sections — Details (Basics, Address & map,
 * Opening hours), Ordering (Ways to order, Delivery areas, Payment
 * ways, Tables & QR codes, building area), Team & equipment (Team
 * at this branch, Branch printers). Parts stack inside their
 * section, each with its own editor, save boundary and permission
 * gate; Delivery/Tables embed their editors branch-fixed. Visited
 * sections stay mounted (hidden) so unsaved edits survive a section
 * switch, and a part the person has visited (including a deep-linked
 * attempt surface) or edited stays mounted even if a later plan/flag
 * verdict would drop it from the ordinary section; switching away
 * from a dirty section warns and keeps the edits, leaving the
 * branch with any dirty part is blocked. Old tab
 * URLs redirect to their section anchored to the part.
 */
function BranchWorkspace({ branchId: id, section }: { branchId: string; section?: string }) {
  const navigate = useNavigate();
  const location = useLocation();
  const queryClient = useQueryClient();
  const currentTenant = useCurrentTenant();
  const { can, canTenant, canInBranch } = usePermissions();
  const canManageShop = canTenant(PERM.storeManage);
  const canManage = canManageShop || canInBranch(PERM.branchesManage, id);
  const branchCtx = useBranch();
  const canSeePeople =
    canInBranch(PERM.accessAssignmentsRead, id) || canTenant(PERM.accessAssignmentsRead);
  const sections = visibleBranchTabs({
    canManageShop,
    canManageBranch: canManage,
    // tables.manage in THIS branch (or whole-business) — holding it
    // in another branch must not open this branch's table setup.
    canManageTables: canInBranch(PERM.tablesManage, id),
    canSeePeople,
    // Print-settings write gate: store.manage or branches.manage here.
    canManagePrinters: canManage,
  });
  // Contextual visibility: Delivery areas / Tables & QR codes leave
  // the ordinary section when the plan is known not to include them,
  // and Branch printers leaves it while printing is known off
  // (born-dark flag). Permission-hidden parts still redirect to
  // Details; a deep-linked plan/flag part still lands (attempt) and
  // explains. Unknown verdicts keep every part — but a part only
  // transiently shown while its verdict is unknown does not count as
  // visited (below), so it still leaves once the verdict lands,
  // unless the person deep-linked to it or edited it.
  const navVisibility = useNavVisibility();
  const printingFlag = usePrintingFlag();
  const knownNotInPlan = (key: string) =>
    Boolean(
      navVisibility.entitlementsKnown &&
        navVisibility.hasEntitlement &&
        !navVisibility.hasEntitlement(key),
    );
  const deliveryNotInPlan = knownNotInPlan("ordering.delivery");
  const dineInNotInPlan = knownNotInPlan("ordering.dine_in");
  const creationNotice = location.state as { branchCreated?: boolean; copyFailed?: string[] } | null;
  const branch = useQuery({ queryKey: qk.branch(id), queryFn: () => storeApi.getBranch(id) });
  const store = useQuery({ queryKey: qk.store, queryFn: storeApi.getStore });
  const hours = useQuery({
    queryKey: ["store", "hours", id],
    queryFn: () => storeApi.getHours(id),
    retry: false,
  });
  // Settings read is anyOf(store.manage, orders.view); editing is
  // store.manage or branches.manage here. Staff with neither get an "unknown" checklist
  // item, never a false "incomplete".
  const canReadDelivery = canReadDeliverySettings(can);
  const delivery = useQuery({
    queryKey: qk.deliverySettings(id),
    queryFn: () => deliveryApi.getSettings(id),
    enabled: canReadDelivery,
    retry: false,
  });
  const deliveryAccess = { canRead: canReadDelivery, canManage };
  const ordinaryParts = sections.filter((t) => {
    // Already-on keyed features keep their part so they can be turned
    // off / seen (delivery editor handles turn-off; tables read-only).
    if (t.key === "delivery") return !deliveryNotInPlan || delivery.data?.enabled === true;
    if (t.key === "tables-qr") return !dineInNotInPlan || branch.data?.dineInEnabled === true;
    if (t.key === "printers") return printingFlag.state !== "off";
    return true;
  });
  // OB-07: dine-in needs an active table before the branch can open.
  const tables = useQuery({
    queryKey: ["store", "tables", id],
    queryFn: () => tablesApi.listTables(id),
    enabled: branch.data?.dineInEnabled === true,
    retry: false,
  });
  const hasActiveTable = tables.isSuccess
    ? tables.data.some((t) => t.isActive)
    : null;
  const { guard } = useBusyGuard();
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const invalidate = async () => {
    await queryClient.invalidateQueries({ queryKey: qk.branch(id) });
    await queryClient.invalidateQueries({ queryKey: qk.branches });
    // H2: hours/delivery feed the checklist + Open gate on this page.
    await queryClient.invalidateQueries({ queryKey: ["store", "hours", id] });
    await queryClient.invalidateQueries({ queryKey: qk.deliverySettings(id) });
  };
  const run = (fn: () => Promise<unknown>, ok: string) =>
    guard(async () => {
      setErr(null);
      setMsg(null);
      try {
        await fn();
        setMsg(ok);
        await invalidate();
      } catch (e) {
        setErr(problemMessage(e));
      }
    });

  // Old tab names land on their section inside this branch, anchored
  // to the part; a section/part this person may not open lands on
  // Details (role matrix unchanged).
  const resolved = resolveBranchSection(id, section, sections.map((t) => t.key));
  const activeSection: BranchSectionKey = "section" in resolved ? resolved.section : "details";
  // Deep-linked part (#part-hours): shown even when plan/flag would
  // keep it out of the ordinary section (attempt surface explains),
  // and scrolled to once rendered.
  const deepLinkPart = (() => {
    const m = location.hash.match(/^#part-(.+)$/);
    const part = m ? branchTab(m[1])?.key : undefined;
    return part && sectionOfPart(part).key === activeSection ? part : undefined;
  })();
  const ordinaryKey = ordinaryParts.map((t) => t.key).join(",");
  const branchLoaded = Boolean(branch.data);
  // Cold deep link: the anchor part does not exist until the branch
  // query (and any plan/flag verdict that admits the part) lands —
  // the page is a skeleton until then, so a one-shot effect on mount
  // scrolls nowhere and never retries. Retry until the part renders,
  // re-run when the branch/ordinary set changes, and scroll only
  // once per navigation (a later refetch must not yank the person
  // back to the anchor).
  const scrolledFor = useRef<string | null>(null);
  useEffect(() => {
    if (!deepLinkPart) return;
    const scrollKey = `${location.key}:${activeSection}:${deepLinkPart}`;
    if (scrolledFor.current === scrollKey) return;
    let attempts = 0;
    let timer: number | undefined;
    let settleTimer: number | undefined;
    const tryScroll = () => {
      const el = document.getElementById(`part-${deepLinkPart}`);
      if (el && typeof el.scrollIntoView === "function") {
        scrolledFor.current = scrollKey;
        el.scrollIntoView({ block: "start" });
        // Lazy parts above the anchor can still grow and push it
        // down; one short settle re-check, only if it ended up far
        // below where the deep link aimed.
        settleTimer = window.setTimeout(() => {
          if (el.isConnected && el.getBoundingClientRect().top > 240)
            el.scrollIntoView({ block: "start" });
        }, 400);
        return;
      }
      attempts += 1;
      if (attempts < 100) timer = window.setTimeout(tryScroll, 50);
    };
    tryScroll();
    return () => {
      window.clearTimeout(timer);
      window.clearTimeout(settleTimer);
    };
  }, [deepLinkPart, activeSection, location.key, branchLoaded, ordinaryKey]);

  const [visited, setVisited] = useState<BranchSectionKey[]>([activeSection]);
  useEffect(() => {
    setVisited((v) => (v.includes(activeSection) ? v : [...v, activeSection]));
  }, [activeSection]);
  // Parts the person has actually visited in this branch session.
  // A visited part stays mounted (and its section stays reachable)
  // even when it is not an ordinary part and the URL no longer
  // deep-links to it: returning from another section, or a plan/flag
  // verdict flipping mid-edit, must never unmount it and lose edits.
  const [visitedParts, setVisitedParts] = useState<BranchTabKey[]>([]);
  const markVisitedPart = useCallback((part: BranchTabKey) => {
    setVisitedParts((v) => (v.includes(part) ? v : [...v, part]));
  }, []);
  const gateKnown = (part: BranchTabKey) =>
    part === "delivery" || part === "tables-qr"
      ? navVisibility.entitlementsKnown
      : part === "printers"
        ? printingFlag.state === "on" || printingFlag.state === "off"
        : true;
  const markableKey = BRANCH_SECTIONS.find((sec) => sec.key === activeSection)!
    .parts.filter(
      (part) =>
        sections.some((t) => t.key === part) &&
        (ordinaryParts.some((t) => t.key === part) || part === deepLinkPart) &&
        (part === deepLinkPart || gateKnown(part)),
    )
    .join(",");
  useEffect(() => {
    // Only once the branch has loaded are parts really on screen;
    // before that the skeleton shows and nothing counts as visited.
    if (!branchLoaded || !markableKey) return;
    const parts = markableKey.split(",") as BranchTabKey[];
    setVisitedParts((v) => {
      const missing = parts.filter((part) => !v.includes(part));
      return missing.length ? [...v, ...missing] : v;
    });
  }, [branchLoaded, markableKey]);
  const [dirtyTabs, setDirtyTabs] = useState<Partial<Record<BranchTabKey, boolean>>>({});
  const reportDirty = useCallback(
    (tab: BranchTabKey, dirty: boolean) => {
      // An edited part is visited by definition: it must survive any
      // later ordinary/deep-link change until the person saves.
      if (dirty) markVisitedPart(tab);
      setDirtyTabs((prev) => (prev[tab] === dirty ? prev : { ...prev, [tab]: dirty }));
    },
    [markVisitedPart],
  );
  const anyDirty = Object.values(dirtyTabs).some(Boolean);
  const sectionDirty = (key: BranchSectionKey) =>
    BRANCH_SECTIONS.find((sec) => sec.key === key)!.parts.some((part) => dirtyTabs[part]);
  useEffect(() => {
    if (!anyDirty) return;
    const handler = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [anyDirty]);
  let blocker: ReturnType<typeof useBlocker> | null = null;
  try {
    // eslint-disable-next-line react-hooks/rules-of-hooks -- unconditional; throws only outside a data router (tests)
    blocker = useBlocker(
      ({ nextLocation }) =>
        // Section URLs change the pathname, but edits stay mounted
        // inside this branch: exempt same-branch section moves (the
        // switch-section confirm already ran) — never double-prompt
        // with false "lost" wording. Leaving the branch still blocks.
        anyDirty && !isSameBranchWorkspaceUrl(id, nextLocation.pathname),
    );
  } catch {
    blocker = null;
  }
  const [pendingSection, setPendingSection] = useState<BranchSectionKey | null>(null);
  const requestSection = (key: BranchSectionKey) => {
    if (key === activeSection) return;
    if (sectionDirty(activeSection)) setPendingSection(key);
    else navigate(branchSectionUrl(id, key));
  };
  if ("redirect" in resolved) return <Navigate to={resolved.redirect} replace />;
  // Branch detail read is for authorized branches only: a branch-only person
  // opening another branch by URL gets a plain refusal (server enforces too).
  if (
    !branchCtx.isLoading &&
    !branchCtx.branchesUnavailable &&
    !branchCtx.hasTenantWideAccess &&
    (branchCtx.branches?.length ?? 0) > 0 &&
    !branchCtx.branches.some((b) => b.branchId === id)
  ) {
    return (
      <AccessDeniedState
        title="This is not your branch"
        body="You can only open branches you work at. Choose your branch above, or ask the owner if you need this one."
      />
    );
  }
  if (branch.isLoading) return <SkeletonPage />;
  if (branch.isError || !branch.data)
    return <ErrorState message={problemMessage(branch.error)} onRetry={() => void branch.refetch()} />;
  const b = branch.data;
  const status = enumName(b.status, BRANCH_STATUS);
  const storeStatus = store.data ? enumName(store.data.status, BRANCH_STATUS) : null;
  // M9: backend freezes every branch write when the branch (or its shop) is
  // Closed — present read-only instead of editors that always 409.
  const frozen = status === "Closed" || storeStatus === "Closed";
  const canEdit = canManage && !frozen;
  // UX-010: one status vocabulary — an Active branch outside its
  // opening hours must not badge "Open". Hours unreadable stays the
  // plain "Open", never a faked "Open now".
  // Q-11: backend verdict (hours + plan legs), never a device-clock
  // recomputation. No verdict = unknown, plain "Open".
  const statusWords = shopStatusWords({
    status: b.status,
    planPaused: hours.data?.status?.planPaused ?? undefined,
    withinHours: hours.data?.status ? hours.data.status.withinHours : null,
    subject: "branch",
  });
  // Prototype header chip: ONE status chip. Pause (all/delivery) and
  // no-plan win over the lifecycle words; open-now carries the real
  // closing time from the backend verdict, never a device guess.
  const planPaused = hours.data?.status?.planPaused === true;
  const allPaused =
    b.isPaused ??
    (!!b.pausedAtUtc && (!b.pausedUntilUtc || new Date(b.pausedUntilUtc).getTime() > Date.now()));
  const headerChip =
    planPaused && status === "Active"
      ? { label: "No active plan", tone: "danger" as const }
      : allPaused && status === "Active"
        ? { label: "Orders paused", tone: "warning" as const }
        : b.deliveryPaused && status === "Active"
          ? { label: "Delivery paused", tone: "warning" as const }
          : statusWords.key === "open-now" && hours.data?.status?.nextClosingUtc
            ? {
                label: `Open now · till ${formatClock(hours.data.status.nextClosingUtc, hours.data.timezone)}`,
                tone: statusWords.tone,
              }
            : { label: statusWords.label, tone: statusWords.tone };
  const scopeChip = canManageShop ? "Owner" : canManage ? "Your assigned branch" : "This branch";
  // Staff with no ordering/team part beyond reading Ways to order get
  // the prototype lock in those tabs (Details stays view-only);
  // anyone holding a real part (tables, people, printers) keeps it.
  const staffOrderingLock =
    !canManage && !sections.some((t) => ["delivery", "orders-payments", "tables-qr"].includes(t.key));
  const staffTeamLock = !sections.some((t) => ["people", "printers"].includes(t.key));
  // No-plan lock (prototype) for a live branch; a Draft branch still
  // being set up keeps its editors, and unsaved work is never
  // unmounted by a plan verdict landing mid-edit.
  const noPlanLock = planPaused && status === "Active" && !anyDirty;
  const channelsOn = [
    delivery.data?.enabled ? "Delivery" : null,
    b.takeawayEnabled ? "Pickup" : null,
    b.dineInEnabled ? "Dine-in" : null,
    b.whatsAppOrderingEnabled ? "WhatsApp" : null,
  ].filter(Boolean) as string[];
  const todayKey = branchTodayKey(hours.data?.timezone);
  const todayDay = new Date(`${todayKey}T12:00:00Z`).getUTCDay();
  const todayIntervals = hours.data?.weekly.find((d) => Number(d.day) === todayDay)?.intervals ?? [];
  const todayLine = hours.isError
    ? "Opening hours could not be loaded"
    : todayIntervals.length
      ? `Today ${todayIntervals.map((iv) => `${String(iv.opensAt).slice(0, 5)}–${String(iv.closesAt).slice(0, 5)}`).join(", ")}`
      : "Closed today";
  const addressLine =
    [b.address?.building, b.address?.street, b.address?.locality, b.address?.city]
      .filter(Boolean)
      .join(", ") || "No address yet";

  return (
    <div>
      {/* One header anatomy on every tab (branch expert prototype):
          back icon, branch name, one status chip, one scope chip,
          See as customer. No subtitle repeating the tabs. */}
      <div className="mb-3 flex flex-wrap items-center gap-x-2.5 gap-y-2">
        <Link
          to="/app/store?tab=branches"
          aria-label="Back to Branches"
          className="grid h-11 w-11 shrink-0 place-items-center rounded-control border border-line bg-surface text-brand"
        >
          <ArrowLeft className="h-[18px] w-[18px]" aria-hidden />
        </Link>
        <h1 className="min-w-0 text-xl font-bold text-ink">{b.name}</h1>
        <Badge tone={headerChip.tone} size="status">{headerChip.label}</Badge>
        <Badge tone="neutral" size="status">{scopeChip}</Badge>
        <div className="ms-auto shrink-0">
          {store.data?.slug ? (
            <Link
              to={`/${store.data.slug}/b/${b.code}`}
              aria-label="See as customer"
              className="inline-flex min-h-touch items-center gap-1.5 rounded-control border border-line bg-surface px-3 text-sm font-semibold text-brand lg:min-h-[40px]"
            >
              <Eye className="h-4 w-4" aria-hidden />
              <span className="hidden min-[400px]:inline">See as customer</span>
            </Link>
          ) : null}
        </div>
      </div>
      {creationNotice?.branchCreated ? (
        <p className="mb-3 rounded-control border border-success/30 bg-success/10 px-3 py-2 text-sm font-medium text-ink" role="status">
          Branch added. It stays closed until required setup is complete. Use the checklist below to finish it.
          {creationNotice.copyFailed?.length ? ` We could not copy ${creationNotice.copyFailed.join(", ")}; set those up here.` : ""}
        </p>
      ) : null}
      {msg ? <div className="mb-3"><SuccessNote>{msg}</SuccessNote></div> : null}
      {err ? <div className="mb-3"><ErrorState message={err} /></div> : null}
      {frozen ? (
        <p className="mb-3 rounded-control bg-warning/10 px-3 py-2 text-sm font-medium text-warning" role="note">
          {status === "Closed"
            ? "This branch is closed — its settings can no longer be changed. It no longer counts against the branches in your plan."
            : "Your shop is closed — branch settings can no longer be changed."}
        </p>
      ) : null}
      <EditedBranchNote editedId={id} editedName={b.name} />
      <Tabs
        idPrefix="branch"
        label="Branch settings"
        variant="app"
        items={BRANCH_SECTIONS.map((sec) => ({
          value: sec.key,
          icon: sec.key === "details" ? Store : sec.key === "ordering" ? ShoppingBag : Users,
          shortLabel: sec.key === "team-equipment" ? "Team" : sec.label,
          dirty: sectionDirty(sec.key),
          textLabel: sec.label,
          ariaLabel: sectionDirty(sec.key) ? `${sec.label} (unsaved changes)` : sec.label,
          label: sec.label,
        }))}
        value={activeSection}
        onChange={requestSection}
      />
      <div className="rounded-b-card border border-line border-t-0 bg-surface p-3 sm:p-4">
        {status === "Draft" || status === "Suspended" ? (
          <BeforeYouOpen
            items={branchChecklist(store.data, b, hours.data, delivery.data ?? null, deliveryAccess, hasActiveTable)}
            onRetry={() => { void branch.refetch(); void hours.refetch(); void delivery.refetch(); void tables.refetch(); }}
          />
        ) : null}
        {noPlanLock ? (
          <LockCard
            title="No active plan"
            body={`Branch settings are saved — nothing is deleted. ${canManageShop ? "Pay the bill to start again." : "Ask the owner to pay the bill."}`}
            action={canManageShop ? { label: "Pay bill", to: "/app/subscription" } : undefined}
          />
        ) : visited.map((sectionKey) => {
          const sectionDef = BRANCH_SECTIONS.find((sec) => sec.key === sectionKey)!;
          const parts = sectionDef.parts.filter(
            (part) =>
              sections.some((t) => t.key === part) &&
              (ordinaryParts.some((t) => t.key === part) ||
                part === deepLinkPart ||
                visitedParts.includes(part) ||
                dirtyTabs[part]),
          );
          return (
            <div
              key={sectionKey}
              role="tabpanel"
              id={`branch-panel-${sectionKey}`}
              aria-labelledby={`branch-tab-${sectionKey}`}
              hidden={sectionKey !== activeSection}
            >
              {sectionKey === "details" ? (
                <DetailsSection
                  b={b}
                  storeName={store.data?.name}
                  statusLabel={headerChip.label}
                  addressLine={addressLine}
                  todayLine={todayLine}
                  channelsLine={channelsOn.length ? channelsOn.join(" · ") : "No way to order is on"}
                  orderingFact={channelsOn.length ? `${channelsOn.join(", ")} on` : "No way to order is on yet"}
                  deliveryEnabled={delivery.data?.enabled === true}
                  complete={checklistComplete(branchChecklist(store.data, b, hours.data, delivery.data ?? null, deliveryAccess, hasActiveTable))}
                  canManage={canEdit}
                  canClose={canManageShop && !frozen}
                  sectionIsDirty={sectionDirty("details")}
                  hoursDefaultOpen={deepLinkPart === "hours"}
                  onGoto={requestSection}
                  run={run}
                  reportDirty={reportDirty}
                />
              ) : sectionKey === "ordering" ? (
                staffOrderingLock ? (
                  <LockCard
                    title="Owner and manager only"
                    body="Ordering and team settings are changed by the owner or the branch manager. Your work is in Orders and Dashboard."
                    action={{ label: "Go to Orders", to: "/app/orders" }}
                  />
                ) : (
                  <OrderingSection
                    b={b}
                    parts={parts}
                    delivery={delivery.data ?? null}
                    deliveryEnabled={delivery.data?.enabled === true}
                    tablesCount={tables.isSuccess ? tables.data.filter((t) => t.isActive).length : null}
                    hasActiveTable={hasActiveTable}
                    canManage={canEdit}
                    canOpenTables={canInBranch(PERM.tablesManage, id) || canManageShop}
                    dineInNotInPlan={dineInNotInPlan}
                    frozen={frozen}
                    run={run}
                    reportDirty={reportDirty}
                  />
                )
              ) : staffTeamLock ? (
                <LockCard
                  title="Owner and manager only"
                  body="Ordering and team settings are changed by the owner or the branch manager. Your work is in Orders and Dashboard."
                  action={{ label: "Go to Orders", to: "/app/orders" }}
                />
              ) : (
                <TeamSection
                  b={b}
                  parts={parts}
                  storeName={store.data?.name}
                  storeLogoUrl={store.data?.logoUrl}
                  tenantId={currentTenant?.tenantId}
                  canManage={canManage}
                  frozen={frozen}
                  kitchenState={navVisibility.kitchenBoardState}
                  reportDirty={reportDirty}
                />
              )}
            </div>
          );
        })}
      </div>

      <ConfirmDialog
        open={pendingSection !== null}
        title="You have unsaved changes here"
        body={`Your changes in ${BRANCH_SECTIONS.find((sec) => sec.key === activeSection)?.label ?? "this section"} are not saved yet. They will stay here while you look at another section — come back to this section to save them. Nothing is lost.`}
        confirmLabel="Switch section — keep my changes"
        onClose={() => setPendingSection(null)}
        onConfirm={() => {
          const key = pendingSection;
          setPendingSection(null);
          if (key) navigate(branchSectionUrl(id, key));
        }}
      />
      {blocker && blocker.state === "blocked" ? (
        <ConfirmDialog
          open
          title="Leave without saving?"
          body={`You have changes for ${b.name} that are not saved yet. If you leave now, they will be lost.`}
          confirmLabel="Yes, leave"
          destructive
          onClose={() => blocker.reset?.()}
          onConfirm={() => blocker.proceed?.()}
        />
      ) : null}
    </div>
  );
}

type Run = (fn: () => Promise<unknown>, ok: string) => Promise<void>;

/** Link into this branch's Delivery areas part (editor embedded,
 *  branch fixed). Only for people who may open that part
 *  (store.manage or branches.manage here); others get plain words. */
function DeliveryAreaLink({ branchId, canManage }: { branchId: string; canManage: boolean }) {
  if (!canManage) return <>this branch&apos;s Delivery areas part</>;
  return (
    <Link className="font-semibold text-brand" to={branchTabUrl(branchId, "delivery")}>
      this branch&apos;s Delivery areas part
    </Link>
  );
}

/** Report a part's dirty state to the workspace guard (B3): the
 *  workspace owns leaving, so parts run no router blocker of their
 *  own — that would prompt "leave and lose" on a mere section switch. */
function useReportDirty(dirty: boolean, onDirtyChange?: (dirty: boolean) => void) {
  useEffect(() => {
    onDirtyChange?.(dirty);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- report value only
  }, [dirty]);
  useEffect(
    () => () => onDirtyChange?.(false),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- unmount only
    [],
  );
}

/** Numbered section card (branch expert prototype): the number is
 *  the reading order on every device — desktop two columns keep
 *  1 → 2 → 3 obvious, tablet/phone stack in the same order. Soft
 *  green header band, no shadow. */
function NumberedCard({
  n,
  title,
  subtitle,
  right,
  amber = false,
  icon,
  children,
  className = "",
  bodyClassName = "p-3.5",
  id,
}: {
  n?: number;
  title: string;
  subtitle: string;
  right?: React.ReactNode;
  amber?: boolean;
  icon?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  bodyClassName?: string;
  id?: string;
}) {
  return (
    <section id={id} className={`min-w-0 scroll-mt-24 overflow-hidden rounded-card border border-line bg-surface ${className}`}>
      <div className={`flex items-center gap-2.5 px-3.5 py-2.5 ${amber ? "bg-warning-soft" : "bg-brand-soft"}`}>
        <span
          aria-hidden
          className={`grid h-[30px] w-[30px] shrink-0 place-items-center rounded-full text-sm font-bold text-white ${amber ? "bg-warning" : "bg-brand"}`}
        >
          {icon ?? n}
        </span>
        <span className="min-w-0 flex-1">
          <h2 className="text-[15px] font-bold leading-tight text-ink">{title}</h2>
          <p className="text-[12.5px] leading-snug text-muted">{subtitle}</p>
        </span>
        {right}
      </div>
      <div className={bodyClassName}>{children}</div>
    </section>
  );
}

function RowIcon({ children }: { children: React.ReactNode }) {
  return (
    <span aria-hidden className="grid h-[38px] w-[38px] shrink-0 place-items-center rounded-[7px] bg-brand-soft text-brand [&>svg]:h-[19px] [&>svg]:w-[19px]">
      {children}
    </span>
  );
}

/** Prototype lock: one plain card naming whose job it is and where
 *  this person's work is — never a dead end. */
function LockCard({ title, body, action }: { title: string; body: string; action?: { label: string; to: string } }) {
  return (
    <div className="mx-auto max-w-xl rounded-card border border-line bg-surface px-5 py-7 text-center">
      <span className="mx-auto grid h-[52px] w-[52px] place-items-center rounded-full bg-brand-soft text-brand">
        <Lock className="h-6 w-6" aria-hidden />
      </span>
      <h2 className="mt-3 text-[17px] font-bold text-ink">{title}</h2>
      <p className="mx-auto mt-1 max-w-md text-sm leading-relaxed text-muted">{body}</p>
      {action ? (
        <Link
          to={action.to}
          className="mt-4 inline-flex min-h-touch items-center rounded-control bg-brand px-4 text-sm font-bold text-on-brand lg:min-h-[40px]"
        >
          {action.label}
        </Link>
      ) : null}
    </div>
  );
}

const PAUSE_DURATIONS = ["30 min", "1 hour", "Rest of today"] as const;

/** Immediate pause (prototype second save model): labelled "no Save
 *  needed", auto-resume for all-orders, Resume now while paused.
 *  Delivery-only pause is until resumed — the backend carries no
 *  duration for it, so no duration is promised there. */
function PauseBox({
  b,
  canManage,
  run,
  scope,
  deliveryOn,
}: {
  b: BranchDto;
  canManage: boolean;
  run: Run;
  scope: "all" | "ordering";
  deliveryOn: boolean;
}) {
  const status = enumName(b.status, BRANCH_STATUS);
  const [pickedKind, setKind] = useState<"delivery" | "all" | null>(null);
  const kind = pickedKind ?? (scope === "ordering" && deliveryOn ? "delivery" : "all");
  const [duration, setDuration] = useState<(typeof PAUSE_DURATIONS)[number]>("30 min");
  const allPaused =
    b.isPaused ??
    (!!b.pausedAtUtc && (!b.pausedUntilUtc || new Date(b.pausedUntilUtc).getTime() > Date.now()));
  const pauseUntilLabel = b.pausedUntilUtc
    ? new Intl.DateTimeFormat("en-PK", { weekday: "short", hour: "numeric", minute: "2-digit" }).format(new Date(b.pausedUntilUtc))
    : null;
  if (status !== "Active") return null;
  if (allPaused) {
    return (
      <div className="mt-3 flex flex-wrap items-center gap-2 rounded-control bg-warning-soft px-3 py-2.5 text-sm text-ink" role="note">
        <Pause className="h-4 w-4 shrink-0 text-warning" aria-hidden />
        <span className="min-w-0 flex-1">
          <b>All orders paused</b>
          {pauseUntilLabel ? <> — starts again by itself at {pauseUntilLabel}.</> : <> — until you resume.</>}{" "}
          Placed orders and bills stay safe.
        </span>
        {canManage ? (
          <Button size="sm" variant="outline" onClick={() => void run(() => storeApi.resumeBranch(b.id), "Orders are on again.")}>
            Resume now
          </Button>
        ) : null}
      </div>
    );
  }
  if (!canManage) {
    return b.deliveryPaused ? (
      <p className="mt-3 rounded-control bg-warning-soft px-3 py-2.5 text-sm text-ink" role="note">
        <b>Delivery paused</b> — pickup and dine-in keep working.
      </p>
    ) : null;
  }
  const untilFor = () => {
    if (duration === "30 min") return new Date(Date.now() + 30 * 60 * 1000);
    if (duration === "1 hour") return new Date(Date.now() + 60 * 60 * 1000);
    const end = new Date();
    end.setHours(23, 59, 0, 0);
    return end;
  };
  const deliveryKind = scope === "ordering" && deliveryOn && kind === "delivery";
  return (
    <div className="mt-3">
      {scope === "all" ? <p className="text-sm font-bold text-ink">Too busy? Pause for a short time</p> : null}
      <p className="mb-2.5 mt-0.5 text-[13px] text-muted">
        {deliveryKind
          ? "Delivery pauses until you resume it. This is immediate — no Save needed."
          : "Starts again by itself. This is immediate — no Save needed."}
      </p>
      {scope === "ordering" && deliveryOn ? (
        <div className="mb-2.5 flex overflow-hidden rounded-control border border-line" role="group" aria-label="Pause what">
          {(
            [
              ["delivery", "Delivery only"],
              ["all", "All orders"],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              aria-pressed={kind === value}
              onClick={() => setKind(value)}
              className={`min-h-touch flex-1 px-2 text-sm font-semibold lg:min-h-[44px] ${kind === value ? "bg-warning text-white" : "bg-surface text-ink"}`}
            >
              {label}
            </button>
          ))}
        </div>
      ) : null}
      {b.deliveryPaused && deliveryKind ? (
        <div className="flex flex-wrap items-center gap-2 rounded-control bg-warning-soft px-3 py-2.5 text-sm text-ink" role="note">
          <Pause className="h-4 w-4 shrink-0 text-warning" aria-hidden />
          <span className="min-w-0 flex-1"><b>Delivery paused</b> — pickup and dine-in keep working.</span>
          <Button size="sm" variant="outline" onClick={() => void run(() => storeApi.resumeDelivery(b.id), "Delivery is on again.")}>
            Resume delivery
          </Button>
        </div>
      ) : (
        <>
          {!deliveryKind ? (
            <div className="mb-2.5 flex flex-wrap gap-1.5" role="group" aria-label="Pause for how long">
              {PAUSE_DURATIONS.map((d) => (
                <button
                  key={d}
                  type="button"
                  aria-pressed={duration === d}
                  onClick={() => setDuration(d)}
                  className={`min-h-touch rounded-full border px-3.5 text-sm font-semibold lg:min-h-[40px] ${duration === d ? "border-brand bg-brand text-on-brand" : "border-line bg-surface text-ink"}`}
                >
                  {d}
                </button>
              ))}
            </div>
          ) : null}
          <Button
            variant="outline"
            onClick={() =>
              deliveryKind
                ? void run(() => storeApi.pauseDelivery(b.id), "Delivery paused. Pickup and dine-in keep working.")
                : void run(
                    () => storeApi.pauseBranch(b.id, untilFor().toISOString()),
                    "Orders paused. They will start again by themselves.",
                  )
            }
          >
            <Pause className="h-4 w-4" aria-hidden />
            {deliveryKind ? "Pause delivery · until you resume" : `Pause orders · ${duration}`}
          </Button>
          {b.deliveryPaused && !deliveryKind ? (
            <p className="mt-2 text-sm text-muted" role="note">
              Delivery is already paused.{" "}
              <button
                type="button"
                className="min-h-touch font-semibold text-brand underline lg:min-h-control"
                onClick={() => void run(() => storeApi.resumeDelivery(b.id), "Delivery is on again.")}
              >
                Resume delivery
              </button>
            </p>
          ) : null}
        </>
      )}
    </div>
  );
}

/**
 * Details tab (branch expert prototype): 1 What customers see
 * (name, phone, WhatsApp-same switch hiding the duplicate field,
 * address, map pin) → 2 When this branch is open (hours one line +
 * Change days, Accepting switch, immediate Pause) → right rail
 * Customer-sees preview + at-a-glance + 3 More (optional contact
 * and owner-only close, collapsed). Per-part save boundaries stay:
 * branch details, address and hours each save separately.
 */
function DetailsSection({
  b,
  storeName,
  statusLabel,
  addressLine,
  todayLine,
  channelsLine,
  orderingFact,
  deliveryEnabled,
  complete,
  canManage,
  canClose,
  sectionIsDirty,
  hoursDefaultOpen,
  onGoto,
  run,
  reportDirty,
}: {
  b: BranchDto;
  storeName?: string;
  statusLabel: string;
  addressLine: string;
  todayLine: string;
  channelsLine: string;
  orderingFact: string;
  deliveryEnabled: boolean;
  complete: boolean;
  canManage: boolean;
  canClose: boolean;
  sectionIsDirty: boolean;
  hoursDefaultOpen: boolean;
  onGoto: (key: BranchSectionKey) => void;
  run: Run;
  reportDirty: (tab: BranchTabKey, dirty: boolean) => void;
}) {
  const [confirmClose, setConfirmClose] = useState(false);
  const [confirmSuspend, setConfirmSuspend] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [closeOpen, setCloseOpen] = useState(false);
  const [fieldErr, setFieldErr] = useState<Record<string, string>>({});
  const status = enumName(b.status, BRANCH_STATUS);
  const initial = { name: b.name, phone: b.phone ?? "", whatsAppNumber: b.whatsAppNumber ?? "", email: b.email ?? "", timezone: b.timezone || "Asia/Karachi" };
  const [form, setForm] = useState(initial);
  const [waSame, setWaSame] = useState(() => !!b.phone && b.whatsAppNumber === b.phone);
  const [savedThisVisit, setSavedThisVisit] = useState(false);
  const [baseline, setBaseline] = useState(JSON.stringify(initial));
  const dirty = JSON.stringify(form) !== baseline;
  useReportDirty(dirty, (d) => reportDirty("basics", d));
  useEffect(() => {
    const next = { name: b.name, phone: b.phone ?? "", whatsAppNumber: b.whatsAppNumber ?? "", email: b.email ?? "", timezone: b.timezone || "Asia/Karachi" };
    if (JSON.stringify(form) === JSON.stringify(next)) { setBaseline(JSON.stringify(next)); return; }
    if (dirty) return; // refetch must not overwrite unsaved edits (A-02)
    setForm(next);
    setBaseline(JSON.stringify(next));
    setWaSame(!!next.phone && next.whatsAppNumber === next.phone);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [b]);
  const allBranches = useQuery({ queryKey: qk.branches, queryFn: storeApi.listBranches, enabled: canManage });
  const otherOpenBranches = (allBranches.data?.items ?? []).filter(
    (x) => x.id !== b.id && enumName(x.status, BRANCH_STATUS) !== "Closed",
  ).length;
  const mainLocked = b.isMain && (otherOpenBranches > 0 || !allBranches.isSuccess);
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setForm((f) => {
      const next = { ...f, [k]: e.target.value };
      if (k === "phone" && waSame) next.whatsAppNumber = e.target.value;
      return next;
    });
  const saveBasics = () => {
    const errors: Record<string, string> = {};
    if (!form.name.trim()) errors.bname = "Branch name is needed.";
    else if (form.name.trim().length > 160) errors.bname = "The branch name is too long — at most 160 letters.";
    if (!form.phone.trim()) errors.bphone = "Phone is needed — customers call this number.";
    else {
      const phone = phoneError("branch phone number", form.phone);
      if (phone) errors.bphone = phone;
    }
    const wa = whatsAppError("branch WhatsApp number", form.whatsAppNumber);
    if (wa) errors.bwa = wa;
    if (emailError(form.email))
      errors.bemail = "This email looks wrong — fix it, or clear it. Empty is fine.";
    setFieldErr(errors);
    if (Object.keys(errors).length > 0) {
      if (errors.bemail) setMoreOpen(true);
      return;
    }
    void run(
      async () => {
        await storeApi.updateBranch(b.id, {
          name: form.name,
          phone: form.phone || null,
          whatsAppNumber: form.whatsAppNumber || null,
          email: form.email || null,
          timezone: form.timezone,
          expectedConcurrencyStamp: b.concurrencyStamp ?? null,
        });
        setBaseline(JSON.stringify(form));
        setSavedThisVisit(true);
      },
      "Branch saved.",
    );
  };
  const accepting = status === "Active";
  return (
    <div className={`grid items-start gap-3.5 lg:grid-cols-12 ${canManage ? stickyActionBarContentClass : ""}`}>
      <div className="flex min-w-0 flex-col gap-3.5 lg:col-span-7">
        {!canManage ? (
          <p className="flex items-start gap-2 rounded-control bg-warm px-3 py-2.5 text-sm text-muted" role="note">
            <Eye className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            <span><b className="text-ink">View only.</b> The owner or branch manager changes these details.</span>
          </p>
        ) : null}
        <NumberedCard
          n={1}
          title="What customers see"
          subtitle="Name, phone and address on your shop page"
          right={<span className="hidden shrink-0 text-[12.5px] font-semibold text-brand min-[400px]:inline">Customers see this</span>}
          id="part-basics"
        >
          <ErrorSummary errors={Object.entries(fieldErr).map(([fieldId, message]) => ({ fieldId, message }))} />
          <Field label="Branch name (needed)" htmlFor="bname" error={fieldErr.bname}>
            <Input id="bname" value={form.name} onChange={set("name")} disabled={!canManage} />
          </Field>
          <div className="grid gap-x-4 sm:grid-cols-2">
            <Field label="Phone (needed)" htmlFor="bphone" example="0300 1234567" error={fieldErr.bphone}>
              <Input id="bphone" type="tel" inputMode="tel" value={form.phone} onChange={set("phone")} disabled={!canManage} />
            </Field>
            <Field label="WhatsApp" htmlFor="bwa" optional example="0300 1234567" error={fieldErr.bwa}>
              {waSame ? (
                <Input id="bwa" value="Same as phone" disabled aria-label="WhatsApp (optional) — same as phone" />
              ) : (
                <Input id="bwa" type="tel" inputMode="tel" value={form.whatsAppNumber} onChange={set("whatsAppNumber")} disabled={!canManage} />
              )}
            </Field>
          </div>
          <div className="flex items-center gap-3 border-b border-line py-2.5">
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-ink">WhatsApp is the same number</p>
              <p className="text-[13px] text-muted">Turn off only if WhatsApp is a different number.</p>
            </div>
            <Switch
              checked={waSame}
              disabled={!canManage}
              onChange={(v) => {
                setWaSame(v);
                if (v) setForm((f) => ({ ...f, whatsAppNumber: f.phone }));
              }}
              label=""
              ariaLabel="WhatsApp is the same number"
              layout="track-word"
              wordAfter={waSame ? "On" : "Off"}
            />
          </div>
          {(deliveryEnabled || b.takeawayEnabled || b.dineInEnabled) &&
          !hasUsableWhatsAppNumber(form.whatsAppNumber.trim() || null) ? (
            <p className="mt-3 rounded-control bg-warning/10 px-3 py-2 text-sm font-medium text-ink" role="note">
              Customers will not get a WhatsApp message for their orders. Add this branch&apos;s own
              WhatsApp number above — orders still reach your portal without it.
            </p>
          ) : null}
          <div id="part-address" className="scroll-mt-24 pt-1">
            <AddressTab
              b={b}
              canManage={canManage}
              run={run}
              onDirtyChange={(d) => reportDirty("address", d)}
            />
          </div>
          {canManage ? (
            <StickyActionBar
              label="Save branch details"
              inset="card"
              status={<SaveStatus state={dirty ? "unsaved" : savedThisVisit ? "saved" : "pristine"} what="Branch details" model="live-now" />}
            >
              <Button className="flex-1 sm:flex-none" disabled={!dirty} onClick={saveBasics}>
                Save branch details
              </Button>
            </StickyActionBar>
          ) : null}
        </NumberedCard>

        <NumberedCard n={2} title="When this branch is open" subtitle="Hours customers see, and pausing for a short time" id="part-hours">
          <HoursTab
            branchId={b.id}
            canManage={canManage}
            defaultOpen={hoursDefaultOpen}
            run={run}
            onDirtyChange={(d) => reportDirty("hours", d)}
          />
          <div className="mt-1 flex items-center gap-3 border-t border-line py-2.5">
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-ink">Accepting orders</p>
              <p className="text-[13px] text-muted">
                {accepting
                  ? "Open — new orders can come in."
                  : status === "Draft"
                    ? complete
                      ? "Not open yet — turn on to open this branch."
                      : "Not open yet — finish the setup list above first."
                    : "Off — customers see this branch as closed."}
              </p>
            </div>
            <Switch
              checked={accepting}
              disabled={!canManage || status === "Closed" || (!accepting && !complete)}
              onChange={(v) => {
                if (v && status === "Draft") void run(() => storeApi.branchLifecycle(b.id, "activate"), "Branch is open.");
                else if (v && status === "Suspended") void run(() => storeApi.branchLifecycle(b.id, "reactivate"), "Branch is open again.");
                else if (!v && accepting) setConfirmSuspend(true);
              }}
              label=""
              ariaLabel="Accepting orders"
              layout="track-word"
              wordAfter={accepting ? "On" : "Off"}
            />
          </div>
          <PauseBox b={b} canManage={canManage} run={run} scope="all" deliveryOn={deliveryEnabled} />
        </NumberedCard>
      </div>

      <div className="grid min-w-0 items-start gap-3.5 md:grid-cols-2 lg:col-span-5 lg:grid-cols-1">
        <NumberedCard
          title="Customer sees"
          subtitle={sectionIsDirty ? "Unsaved preview — saved version is live" : "Saved version"}
          icon={<Eye className="h-[17px] w-[17px]" aria-hidden />}
          bodyClassName="p-0"
        >
          <div className="flex items-center gap-2.5 bg-brand-deep px-3.5 py-3 text-white">
            <span aria-hidden className="grid h-[42px] w-[42px] shrink-0 place-items-center rounded-control bg-brand-soft font-bold text-brand-deep">
              {(form.name.trim() || b.name).charAt(0).toUpperCase()}
            </span>
            <span className="min-w-0">
              <b className="block truncate text-base">{form.name.trim() || b.name}</b>
              <span className="block truncate text-[12.5px] opacity-85">
                {storeName ? `${storeName} · ` : ""}{statusLabel}
              </span>
            </span>
          </div>
          <div className="px-3.5 py-1.5 text-[13.5px] text-ink">
            {[
              [<MapPin key="i" className="h-[17px] w-[17px] shrink-0 text-muted" aria-hidden />, addressLine],
              [<Phone key="i" className="h-[17px] w-[17px] shrink-0 text-muted" aria-hidden />, form.phone || b.phone || "No phone yet"],
              [<Clock key="i" className="h-[17px] w-[17px] shrink-0 text-muted" aria-hidden />, todayLine],
              [<Bike key="i" className="h-[17px] w-[17px] shrink-0 text-muted" aria-hidden />, channelsLine],
            ].map(([icon, text], i) => (
              <p key={i} className="flex items-center gap-2.5 border-b border-line py-2 last:border-b-0">
                {icon}
                <span className="min-w-0">{text}</span>
              </p>
            ))}
          </div>
        </NumberedCard>

        <NumberedCard
          title="This branch at a glance"
          subtitle="Tap to open that tab"
          icon={<LayoutGrid className="h-4 w-4" aria-hidden />}
          bodyClassName="px-3.5 py-1.5"
        >
          {(
            [
              ["ordering", <ShoppingBag key="i" className="h-[17px] w-[17px]" aria-hidden />, "Ordering", orderingFact],
              ["team-equipment", <Users key="i" className="h-[17px] w-[17px]" aria-hidden />, "Team & equipment", "People and printers at this branch"],
            ] as const
          ).map(([key, icon, label, fact]) => (
            <button
              key={key}
              type="button"
              onClick={() => onGoto(key)}
              className="flex min-h-touch w-full items-center gap-2.5 border-b border-line py-2 text-left last:border-b-0 lg:min-h-[44px]"
            >
              <span className="shrink-0 text-brand">{icon}</span>
              <span className="min-w-0 flex-1">
                <b className="block text-sm text-ink">{label}</b>
                <span className="block truncate text-[13px] text-muted">{fact}</span>
              </span>
              <ChevronRight className="h-4 w-4 shrink-0 text-muted" aria-hidden />
            </button>
          ))}
        </NumberedCard>

        <NumberedCard n={3} title="More" subtitle="Optional contact and closing — rarely changed" className="md:col-span-2 lg:col-span-1" bodyClassName="px-3.5 py-1.5">
          <button
            type="button"
            aria-expanded={moreOpen}
            onClick={() => setMoreOpen((v) => !v)}
            className="flex min-h-touch w-full items-center gap-2.5 border-b border-line py-2 text-left lg:min-h-[44px]"
          >
            <MessageCircle className="h-[17px] w-[17px] shrink-0 text-brand" aria-hidden />
            <span className="text-sm font-semibold text-ink">More contact</span>
            <span className="min-w-0 flex-1 truncate text-[13px] text-muted">
              {form.email ? `Email ${form.email}` : "Email (optional)"}
            </span>
            <ChevronDown className={`h-4 w-4 shrink-0 text-muted transition-transform ${moreOpen ? "rotate-180" : ""}`} aria-hidden />
          </button>
          {moreOpen ? (
            <div className="py-2">
              <Field label="Email — empty is fine, no error" htmlFor="bemail" optional example="branch@example.com" error={fieldErr.bemail}>
                <Input id="bemail" type="email" inputMode="email" value={form.email} onChange={set("email")} disabled={!canManage} />
              </Field>
              <Field label="Time zone" htmlFor="btz" helper="The branch clock for opening times.">
                <Select id="btz" value={form.timezone} onChange={set("timezone")} disabled={!canManage}>
                  <option value="Asia/Karachi">Pakistan (Asia/Karachi)</option>
                  {form.timezone !== "Asia/Karachi" ? <option value={form.timezone}>{form.timezone}</option> : null}
                </Select>
              </Field>
              <p className="text-[13px] text-muted">
                Branch code: {b.code}{b.isMain ? " · Main branch" : ""}
              </p>
              {canManage && !b.isMain && status !== "Closed" ? (
                <Button variant="outline" size="sm" className="mt-2" onClick={() => void run(() => storeApi.setMain(b.id), "This is now your main branch.")}>
                  Make main branch
                </Button>
              ) : null}
              {canManage ? (
                <p className="mt-2 text-[13px] text-muted">Email and time zone save with “Save branch details” in section 1.</p>
              ) : null}
            </div>
          ) : null}
          {canClose && status !== "Closed" ? (
            <>
              <button
                type="button"
                aria-expanded={closeOpen}
                onClick={() => setCloseOpen((v) => !v)}
                className="flex min-h-touch w-full items-center gap-2.5 py-2 text-left lg:min-h-[44px]"
              >
                <TriangleAlert className="h-[17px] w-[17px] shrink-0 text-warning" aria-hidden />
                <span className="text-sm font-semibold text-ink">Close this branch</span>
                <span className="min-w-0 flex-1 truncate text-[13px] text-muted">Owner only · history is kept</span>
                <ChevronDown className={`h-4 w-4 shrink-0 text-muted transition-transform ${closeOpen ? "rotate-180" : ""}`} aria-hidden />
              </button>
              {closeOpen ? (
                <div className="pb-2.5">
                  {mainLocked ? (
                    <p className="text-sm text-muted" role="note">
                      Make another branch the main branch before closing this one. You can still pause orders.
                    </p>
                  ) : (
                    <>
                      <p className="mb-2.5 flex items-start gap-2 rounded-control bg-warning-soft px-3 py-2.5 text-sm text-ink" role="note">
                        <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden />
                        <span>Closing stops new orders here. Past orders, bills and team history stay saved.</span>
                      </p>
                      <Button variant="destructive" onClick={() => setConfirmClose(true)}>
                        Close branch
                      </Button>
                    </>
                  )}
                </div>
              ) : null}
            </>
          ) : null}
        </NumberedCard>
      </div>

      <ConfirmDialog
        open={confirmSuspend}
        title="Stop accepting orders?"
        body="Customers will not be able to order from this branch until you turn Accepting orders back on. Your other branches keep working. For a short break, use Pause instead."
        confirmLabel="Stop accepting orders"
        onClose={() => setConfirmSuspend(false)}
        onConfirm={() => {
          setConfirmSuspend(false);
          void run(() => storeApi.branchLifecycle(b.id, "suspend"), "Branch suspended by you.");
        }}
      />
      <ConfirmDialog
        open={confirmClose}
        title="Close this branch forever?"
        body={
          b.isMain
            ? "This cannot be undone. This is your only open branch and your main branch. The branch stops counting against your plan, its table QR codes stop working, and its settings can no longer be changed."
            : "This cannot be undone. The branch stops counting against your plan, its table QR codes stop working, and its settings can no longer be changed."
        }
        confirmLabel="Close branch forever"
        destructive
        onClose={() => setConfirmClose(false)}
        onConfirm={() => {
          setConfirmClose(false);
          void run(() => storeApi.branchLifecycle(b.id, "close"), "Branch closed.");
        }}
      />
    </div>
  );
}

function AddressTab({ b, canManage, run, onDirtyChange }: { b: BranchDto; canManage: boolean; run: Run; onDirtyChange?: (dirty: boolean) => void }) {
  const a = b.address ?? {};
  const [form, setForm] = useState({
    country: a.country ?? "PK",
    province: a.province ?? "",
    district: a.district ?? "",
    city: a.city ?? "",
    locality: a.locality ?? "",
    street: a.street ?? "",
    building: a.building ?? "",
    landmark: a.landmark ?? "",
    postalCode: a.postalCode ?? "",
  });
  const [pin, setPin] = useState<{ latitude: number | null; longitude: number | null; radiusKm: number | null }>({
    latitude: b.latitude ?? null,
    longitude: b.longitude ?? null,
    radiusKm: null,
  });
  const [fieldErr, setFieldErr] = useState<Record<string, string>>({});
  const [confirmRemovePin, setConfirmRemovePin] = useState(false);
  const [mapOpen, setMapOpen] = useState(false);
  const [locNote, setLocNote] = useState<string | null>(null);
  const [locDenied, setLocDenied] = useState(false);
  const [locBusy, setLocBusy] = useState(false);
  const [baseline, setBaseline] = useState(() => JSON.stringify({ form, pin }));
  const dirty = JSON.stringify({ form, pin }) !== baseline;
  useEffect(() => {
    const serverForm = {
      country: b.address?.country ?? "PK", province: b.address?.province ?? "", district: b.address?.district ?? "",
      city: b.address?.city ?? "", locality: b.address?.locality ?? "", street: b.address?.street ?? "",
      building: b.address?.building ?? "", landmark: b.address?.landmark ?? "", postalCode: b.address?.postalCode ?? "",
    };
    const serverPin = { latitude: b.latitude ?? null, longitude: b.longitude ?? null, radiusKm: null };
    const serverSnap = JSON.stringify({ form: serverForm, pin: serverPin });
    if (JSON.stringify({ form, pin }) === serverSnap) { setBaseline(serverSnap); return; }
    if (dirty) return;
    setForm(serverForm); setPin(serverPin); setBaseline(serverSnap);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [b]);
  useReportDirty(dirty, onDirtyChange);
  // MVP-20: a half-typed address survives leaving the page (draft on this
  // device only); city/province suggest values already used on branches.
  useEffect(() => {
    try {
      const raw = localStorage.getItem(`dk.addressDraft.${b.id}`);
      if (raw) {
        const draft = JSON.parse(raw) as typeof form;
        if (JSON.stringify(draft) !== JSON.stringify(form)) setForm({ ...form, ...draft });
      }
    } catch { /* ignore */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [b.id]);
  const knownPlaces = (() => {
    try {
      const raw = localStorage.getItem("dk.knownPlaces");
      return raw ? (JSON.parse(raw) as { cities: string[]; provinces: string[] }) : { cities: [], provinces: [] };
    } catch { return { cities: [], provinces: [] }; }
  })();
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setForm((f) => {
      const next = { ...f, [k]: e.target.value };
      try { localStorage.setItem(`dk.addressDraft.${b.id}`, JSON.stringify(next)); } catch { /* ignore */ }
      return next;
    });
  const addressErrors = (): Record<string, string> => {
    const errors: Record<string, string> = {};
    const country = form.country.trim().toUpperCase();
    if (country && !/^[A-Z]{2}$/.test(country))
      errors.country = "The country code must be 2 letters, like PK for Pakistan.";
    if (!form.province.trim()) errors.province = "Please write the province or region.";
    if (!form.district.trim()) errors.district = "Please write the district.";
    if (!form.city.trim()) errors.city = "Please write the city.";
    if (!form.street.trim()) errors.street = "Please write the street.";
    const length = addressLengthError(form);
    if (length && Object.keys(errors).length === 0) errors.street = length;
    return errors;
  };
  return (
    <div>
      <ErrorSummary errors={Object.entries(fieldErr).map(([fieldId, message]) => ({ fieldId, message }))} />
      <div className="grid gap-x-4 sm:grid-cols-2">
        <Field label="Address" htmlFor="street" error={fieldErr.street}><Input id="street" placeholder="e.g. Main Boulevard, Gulberg" value={form.street} onChange={set("street")} disabled={!canManage} required /></Field>
        <Field label="City" htmlFor="city" helper="Customers pick their city first, then your branch." error={fieldErr.city}><Input id="city" list="known-cities" placeholder="e.g. Lahore" value={form.city} onChange={set("city")} disabled={!canManage} required /><datalist id="known-cities">{knownPlaces.cities.map((v) => <option key={v} value={v} />)}</datalist></Field>
        <Field label="Area / Locality" htmlFor="locality" optional><Input id="locality" placeholder="e.g. DHA Phase 2" value={form.locality} onChange={set("locality")} disabled={!canManage} /></Field>
        <Field label="Province / Region" htmlFor="province" error={fieldErr.province}><Input id="province" list="known-provinces" value={form.province} onChange={set("province")} disabled={!canManage} placeholder="e.g. Punjab, AJK" required /><datalist id="known-provinces">{knownPlaces.provinces.map((v) => <option key={v} value={v} />)}</datalist></Field>
        <Field label="District" htmlFor="district" error={fieldErr.district}><Input id="district" placeholder="e.g. Lahore" value={form.district} onChange={set("district")} disabled={!canManage} required /></Field>
        <Field label="Building" htmlFor="building" optional><Input id="building" placeholder="e.g. Plaza 12, Ground floor" value={form.building} onChange={set("building")} disabled={!canManage} /></Field>
        <Field label="Landmark" htmlFor="landmark" optional helper="Something people know nearby — helps riders find you."><Input id="landmark" value={form.landmark} onChange={set("landmark")} disabled={!canManage} /></Field>
        <Field label="Country code" htmlFor="country" helper="2 letters — PK for Pakistan." error={fieldErr.country}><Input id="country" value={form.country} onChange={set("country")} disabled={!canManage} maxLength={2} autoComplete="country" /></Field>
        <Field label="Postal code" htmlFor="postal" optional><Input id="postal" inputMode="numeric" placeholder="e.g. 54000" value={form.postalCode} onChange={set("postalCode")} disabled={!canManage} /></Field>
      </div>
      {canManage ? (
        <div className="flex flex-wrap items-center gap-3">
        <Button
          disabled={!dirty}
          onClick={() => {
            const pinProblem =
              (pin.latitude == null) !== (pin.longitude == null)
                ? "The map place needs both numbers (latitude and longitude), or clear both to remove the pin."
                : pin.latitude != null && (!Number.isFinite(pin.latitude) || pin.latitude < -90 || pin.latitude > 90)
                  ? "Latitude must be a number between -90 and 90."
                  : pin.longitude != null && (!Number.isFinite(pin.longitude) || pin.longitude < -180 || pin.longitude > 180)
                    ? "Longitude must be a number between -180 and 180."
                    : null;
            const errors = addressErrors();
            if (pinProblem) errors.pinLat = pinProblem;
            setFieldErr(errors);
            if (Object.keys(errors).length > 0) return;
            // One save flow: address then pin, partial failure named.
            void run(async () => {
              await storeApi.updateAddress(b.id, {
                country: form.country.trim().toUpperCase() || null,
                province: form.province || null,
                district: form.district || null,
                city: form.city || null,
                locality: form.locality || null,
                street: form.street || null,
                building: form.building || null,
                landmark: form.landmark || null,
                postalCode: form.postalCode || null,
              }, b.concurrencyStamp ?? null);
              try {
                localStorage.removeItem(`dk.addressDraft.${b.id}`);
                const raw = localStorage.getItem("dk.knownPlaces");
                const known = raw ? JSON.parse(raw) as { cities: string[]; provinces: string[] } : { cities: [], provinces: [] };
                if (form.city && !known.cities.includes(form.city)) known.cities.push(form.city);
                if (form.province && !known.provinces.includes(form.province)) known.provinces.push(form.province);
                localStorage.setItem("dk.knownPlaces", JSON.stringify(known));
              } catch { /* ignore */ }
              // H3: both coordinates save the pin; both cleared removes it.
              // Never claim success for a pin change that was not sent.
              try {
                await storeApi.updateLocation(b.id, pin.latitude, pin.longitude);
              } catch (e) {
                throw new Error(`Address saved, but the map pin could not be saved: ${problemMessage(e)} Please press save again.`);
              }
              setBaseline(JSON.stringify({ form, pin }));
            }, "Address and map place saved.");
          }}
        >
          Save address and map place
        </Button>
        <SaveStatus state={dirty ? "unsaved" : "pristine"} what="Address and map place" />
        </div>
      ) : null}

      <div className="mt-1 flex items-center gap-3 border-t border-line py-2.5">
        <MapPin className="h-[18px] w-[18px] shrink-0 text-brand" aria-hidden />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-ink">{pin.latitude != null ? "Map pin is set" : "No map pin yet"}</p>
          <p className="text-[13px] text-muted">Delivery distance is checked from this pin. Moving it moves circle delivery areas with it.</p>
        </div>
        <Button variant="outline" size="sm" onClick={() => setMapOpen(true)}>
          <MapIcon className="h-4 w-4" aria-hidden />
          {canManage ? (pin.latitude != null ? "Move pin" : "Select on Map") : "View on map"}
        </Button>
      </div>
      {pin.latitude == null ? (
        <p className="mb-2 rounded-control bg-warning/10 px-3 py-2 text-sm font-medium text-warning" role="note">
          No pin yet — press “Select on Map”, put the pin on your branch, then press “Save address and map place”.
        </p>
      ) : null}
      {canManage && !locDenied ? (
        <div className="mb-2">
          <Button
            variant="outline"
            disabled={locBusy}
            onClick={() => {
              // §19: explicit tap only. The found place goes on the
              // movable pin for checking — nothing is saved until the
              // owner presses Save. Denial is not re-asked.
              setLocBusy(true);
              setLocNote(null);
              void requestCurrentPosition().then((result) => {
                setLocBusy(false);
                if (result.status === "ok") {
                  setPin({ latitude: result.coords.lat, longitude: result.coords.lng, radiusKm: null });
                  setLocNote(
                    "We found your place and put the pin there. Check it with “Select on Map” if it is not exact, then press “Save address and map place”. Nothing is saved yet.",
                  );
                } else {
                  if (result.status === "denied") setLocDenied(true);
                  setLocNote(
                    result.status === "denied"
                      ? "Location permission was not given, so we cannot find your place for you. You can put the pin yourself on the map."
                      : result.status === "timeout"
                        ? "Finding your place took too long. You can put the pin yourself on the map."
                        : "This phone cannot share its location right now. You can put the pin yourself on the map.",
                  );
                }
              });
            }}
          >
            <LocateFixed className="h-4 w-4" aria-hidden />
            {locBusy ? "Finding your place…" : "Use my current location"}
          </Button>
        </div>
      ) : null}
      {locNote ? (
        <p className="mb-2 rounded-control bg-brand-soft/60 px-3 py-2 text-sm font-medium text-ink" role="status">
          {locNote}
        </p>
      ) : null}
      {mapOpen ? (
        <Suspense fallback={null}>
          <MapEditorDialog
            open
            mode={canManage ? "branch-location" : "view-only"}
            saveLabel="Use this place"
            title={`Where is ${b.name}?`}
            initial={{
              point:
                pin.latitude != null && pin.longitude != null
                  ? { lat: pin.latitude, lng: pin.longitude }
                  : null,
            }}
            referenceItems={
              !canManage && pin.latitude != null && pin.longitude != null
                ? [
                    {
                      id: "branch",
                      kind: "branch" as const,
                      name: b.name,
                      point: { lat: pin.latitude, lng: pin.longitude },
                    },
                  ]
                : []
            }
            onClose={() => setMapOpen(false)}
            onSave={(result) => {
              // Pin returns to this form; "Save address and map
              // place" above still does the existing API save.
              if (result.kind === "location") {
                setPin({ latitude: result.latitude, longitude: result.longitude, radiusKm: null });
                setLocNote("Pin set from the map. Press “Save address and map place” to keep it.");
              }
            }}
          />
        </Suspense>
      ) : null}
      {pin.latitude != null && pin.longitude != null ? (
        <p className="mt-2 text-sm text-muted" role="status">
          Pin place: {pin.latitude.toFixed(5)}, {pin.longitude.toFixed(5)}
        </p>
      ) : null}
      {canManage ? (
        <details className="mt-2">
          <summary className="min-h-touch cursor-pointer text-sm font-semibold text-brand lg:min-h-control">Map numbers (only if you know them)</summary>
        <div className="mt-2 grid max-w-md gap-4 sm:grid-cols-2">
          <Field label="Latitude (map number)" htmlFor="pinLat" optional helper="Only if you know it — tapping the map is easier." error={fieldErr.pinLat}>
            <Input id="pinLat" inputMode="decimal" value={pin.latitude ?? ""} onChange={(e) => setPin((p) => ({ ...p, latitude: e.target.value === "" ? null : Number(e.target.value) }))} />
          </Field>
          <Field label="Longitude (map number)" htmlFor="pinLng" optional helper="Only if you know it — tapping the map is easier.">
            <Input id="pinLng" inputMode="decimal" value={pin.longitude ?? ""} onChange={(e) => setPin((p) => ({ ...p, longitude: e.target.value === "" ? null : Number(e.target.value) }))} />
          </Field>
        </div>
        </details>
      ) : null}
      {canManage && (b.latitude != null || pin.latitude != null) ? (
        <div className="mt-3">
          <Button variant="ghost" onClick={() => setConfirmRemovePin(true)}>
            Remove map place
          </Button>
        </div>
      ) : null}
      <ConfirmDialog
        open={confirmRemovePin}
        title="Remove the map pin?"
        body="The branch will have no place on the map. It cannot open (or re-open) until you put the pin back."
        confirmLabel="Remove pin"
        destructive
        onClose={() => setConfirmRemovePin(false)}
        onConfirm={() => {
          setConfirmRemovePin(false);
          const cleared = { latitude: null, longitude: null, radiusKm: null };
          setPin(cleared);
          void run(async () => {
            await storeApi.updateLocation(b.id, null, null);
            setBaseline((prev) => {
              try { const parsed = JSON.parse(prev); return JSON.stringify({ form: parsed.form, pin: cleared }); }
              catch { return prev; }
            });
          }, "Map place removed.");
        }}
      />
    </div>
  );
}

function HoursTab({ branchId, canManage, defaultOpen = false, run, onDirtyChange }: { branchId: string; canManage: boolean; defaultOpen?: boolean; run: Run; onDirtyChange?: (dirty: boolean) => void }) {
  const [daysOpen, setDaysOpen] = useState(defaultOpen);
  const hours = useQuery({ queryKey: ["store", "hours", branchId], queryFn: () => storeApi.getHours(branchId) });
  const allBranches = useQuery({ queryKey: ["store", "branches", "summary"], queryFn: storeApi.listBranchSummaries });
  const [copyTarget, setCopyTarget] = useState("");
  const [confirmCopy, setConfirmCopy] = useState(false);
  const [days, setDays] = useState<{ day: number; intervals: { opensAt: string; closesAt: string }[] }[]>([]);
  const [special, setSpecial] = useState({ date: "", endDate: "", closed: true, reason: "" });
  const [specialIntervals, setSpecialIntervals] = useState<HourInterval[]>([
    { opensAt: "09:00", closesAt: "22:00" },
  ]);
  // One structured error: the summary jumps to fieldId and the same
  // words repeat inline at that field (SM-08) — never a summary
  // pointing at a default/wrong field.
  const [localError, setLocalError] = useState<{ fieldId: string; message: string } | null>(null);
  const inlineError = (fieldId: string) =>
    localError?.fieldId === fieldId ? localError.message : undefined;
  const [confirmRemoveSpecial, setConfirmRemoveSpecial] = useState<string | null>(null);
  const [undoDay, setUndoDay] = useState<{ day: number; intervals: HourInterval[] } | null>(null);
  const [hoursBaseline, setHoursBaseline] = useState("");
  const hoursDirty = hoursBaseline !== "" && JSON.stringify(days) !== hoursBaseline;
  const specialDirty = special.date !== "" || special.endDate !== "" || special.reason !== "" || !special.closed;
  useReportDirty(hoursDirty || specialDirty, onDirtyChange);
  useEffect(() => {
    if (hours.data) {
      if (hoursDirty) return; // refetch must not wipe unsaved hours (A-02)
      const map = new Map(hours.data.weekly.map((d) => [Number(d.day), d.intervals]));
      const next = DAY_NAMES.map((_, i) => ({
        day: i,
        intervals: (map.get(i) ?? []).map((iv) => ({ opensAt: String(iv.opensAt).slice(0, 5), closesAt: String(iv.closesAt).slice(0, 5) })),
      }));
      setDays(next);
      setHoursBaseline(JSON.stringify(next));
    }
  }, [hours.data, hoursDirty]);
  if (hours.isLoading) return <SkeletonPage />;
  // Never open a blank editor on a failed read: Save full-replaces the week,
  // so editing from blank would wipe the branch's real hours.
  if (hours.isError)
    return (
      <div>
        <ErrorState
          message={`Your opening hours could not be loaded, so they are not shown for editing. ${problemMessage(hours.error)}`}
          onRetry={() => void hours.refetch()}
        />
      </div>
    );
  const setInterval = (dayIdx: number, ivIdx: number, key: "opensAt" | "closesAt", value: string) => {
    setLocalError(null); // edited: the old problem may be fixed
    setDays((ds) => ds.map((d, i) => (i === dayIdx ? { ...d, intervals: d.intervals.map((iv, j) => (j === ivIdx ? { ...iv, [key]: value } : iv)) } : d)));
  };
  // Q-11: past specials collapse away instead of cluttering forever.
  const todayKey = branchTodayKey(hours.data?.timezone);
  const sortedSpecials = [...(hours.data?.specialDates ?? [])].sort((a, b) => a.date.localeCompare(b.date));
  const upcomingSpecials = sortedSpecials.filter((sd) => sd.date >= todayKey);
  const pastSpecials = sortedSpecials.filter((sd) => sd.date < todayKey);
  const renderSpecialRow = (sd: (typeof sortedSpecials)[number]) => (
    <li key={sd.date} className="flex flex-wrap items-center justify-between gap-2 rounded-control border border-line px-3 py-2">
      <span>
        {sd.date}: {sd.isClosed ? "Closed" : sd.intervals.map((iv) => `${String(iv.opensAt).slice(0, 5)}–${String(iv.closesAt).slice(0, 5)}`).join(", ")} {sd.reason ?? ""}
      </span>
      {canManage ? (
        <span className="flex flex-wrap gap-1">
          <Button
            size="sm" variant="outline"
            onClick={() => {
              setSpecial({ date: sd.date, endDate: "", closed: sd.isClosed, reason: sd.reason ?? "" });
              setSpecialIntervals(
                sd.intervals.length
                  ? sd.intervals.map((iv) => ({
                      opensAt: String(iv.opensAt).slice(0, 5),
                      closesAt: String(iv.closesAt).slice(0, 5),
                    }))
                  : [{ opensAt: "09:00", closesAt: "22:00" }],
              );
            }}
          >
            Change
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setConfirmRemoveSpecial(sd.date)}>
            Remove this special day
          </Button>
        </span>
      ) : null}
    </li>
  );
  const openDays = [1, 2, 3, 4, 5, 6, 0].map((di) => days[di]).filter((d) => d && d.intervals.length > 0);
  const sameEveryDay =
    days.length === 7 &&
    days.every((d) => d.intervals.length > 0) &&
    days.every((d) => JSON.stringify(d.intervals) === JSON.stringify(days[0]!.intervals));
  const hoursSummary = sameEveryDay
    ? `Every day ${days[0]!.intervals.map((iv) => `${iv.opensAt}–${iv.closesAt}`).join(", ")}`
    : openDays.length === 0
      ? "Closed every day"
      : `Open ${openDays.map((d) => DAY_NAMES[d!.day]).join(", ")}`;
  const nextSpecial = upcomingSpecials[0];
  return (
    <div>
      <div className="flex items-center gap-3 py-1">
        <Clock className="h-[18px] w-[18px] shrink-0 text-brand" aria-hidden />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-ink">{hoursSummary}</p>
          <p className="text-[13px] text-muted">
            {nextSpecial
              ? `Special: ${nextSpecial.date} ${nextSpecial.isClosed ? "closed" : "different hours"}${nextSpecial.reason ? ` (${nextSpecial.reason})` : ""} · `
              : ""}
            Hours use {hours.data?.timezone ?? "Asia/Karachi"} time.
          </p>
        </div>
        <Button variant="outline" size="sm" aria-expanded={daysOpen} onClick={() => setDaysOpen((v) => !v)}>
          {daysOpen ? "Hide days" : "Change days"}
        </Button>
      </div>
      {daysOpen ? (
      <>
      {localError ? <ErrorSummary errors={[localError]} /> : null}
      <p className="mb-4 mt-2 text-sm text-muted">Hours use {hours.data?.timezone ?? "Asia/Karachi"} time. A day with no times is closed that day. Closing after midnight is fine — write the closing time and it counts as the next day. For 24 hours, use 00:00–23:59. Special hours override these times.</p>
      {hours.data?.status ? (
        <p className="mb-4 rounded-control bg-brand-soft px-3 py-2 text-sm font-semibold text-ink" role="status">
          Customers see:{" "}
          {hours.data.status.planPaused
            ? "Paused — plan needed (ordering is paused until a plan is active)"
            : hours.data.status.withinHours
              ? `Open now${hours.data.status.nextClosingUtc ? ` · till ${formatClock(hours.data.status.nextClosingUtc, hours.data.timezone)}` : ""}`
              : `Closed now${hours.data.status.nextOpeningUtc ? ` · opens ${formatClock(hours.data.status.nextOpeningUtc, hours.data.timezone)}` : ""}`}
        </p>
      ) : null}
      {undoDay ? (
        <p className="mb-3 rounded-control bg-warning/10 px-3 py-2 text-sm font-medium text-ink" role="status">
          {DAY_NAMES[undoDay.day]} is now closed.{" "}
          <button type="button" className="min-h-touch lg:min-h-control font-semibold text-brand underline" onClick={() => { setDays((ds) => ds.map((x) => (x.day === undoDay.day ? { ...x, intervals: undoDay.intervals } : x))); setUndoDay(null); }}>
            Undo
          </button>
        </p>
      ) : null}
      <div className="space-y-3">
        {/* Q-11: Monday first, like the customer timetable — Sunday-first
            invited off-by-one-day mistakes. days[] stays Sunday-indexed. */}
        {[1, 2, 3, 4, 5, 6, 0].flatMap((di) => (days[di] ? [days[di]] : [])).map((d) => { const di = d.day; return (
          <div key={d.day} className="rounded-control border border-line p-3">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold">{DAY_NAMES[d.day]}</span>
              {canManage ? (
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" variant="outline" disabled={d.intervals.length >= 4} onClick={() => setDays((ds) => ds.map((x, i) => (i === di ? { ...x, intervals: [...x.intervals, { opensAt: "09:00", closesAt: "22:00" }] } : x)))}>
                    Add time
                  </Button>
                  <Button size="sm" variant="ghost" aria-label={`Mark ${DAY_NAMES[d.day]} closed`} onClick={() => { setUndoDay({ day: d.day, intervals: d.intervals }); setDays((ds) => ds.map((x, i) => (i === di ? { ...x, intervals: [] } : x))); }}>
                    Closed
                  </Button>
                  {d.intervals.length > 0 ? (
                    <Button size="sm" variant="ghost" aria-label={`Copy ${DAY_NAMES[d.day]} times to every day`} onClick={() => setDays((ds) => ds.map((x) => ({ ...x, intervals: d.intervals.map((iv) => ({ ...iv })) })))}>
                      Same every day
                    </Button>
                  ) : null}
                </div>
              ) : null}
            </div>
            {d.intervals.length === 0 ? <p className="text-sm text-muted">Closed</p> : null}
            {d.intervals.map((iv, ii) => {
              const openId = `hours-${d.day}-${ii}-open`;
              const closeId = `hours-${d.day}-${ii}-close`;
              const rowError =
                inlineError(openId) ?? inlineError(closeId);
              return (
              <div key={ii} className="mb-2">
                <div className="flex flex-wrap items-center gap-2">
                <label className="text-sm">Open <Input id={openId} type="time" className="w-36" aria-label={`${DAY_NAMES[d.day]} open time ${ii + 1}`} aria-invalid={!!inlineError(openId)} aria-describedby={inlineError(openId) ? `${openId}-error` : undefined} value={iv.opensAt} disabled={!canManage} onChange={(e) => setInterval(di, ii, "opensAt", e.target.value)} /></label>
                <label className="text-sm">Close <Input id={closeId} type="time" className="w-36" aria-label={`${DAY_NAMES[d.day]} close time ${ii + 1}`} aria-invalid={!!inlineError(closeId)} aria-describedby={inlineError(closeId) ? `${closeId}-error` : undefined} value={iv.closesAt} disabled={!canManage} onChange={(e) => setInterval(di, ii, "closesAt", e.target.value)} /></label>
                {canManage ? (
                  <Button size="sm" variant="ghost" onClick={() => setDays((ds) => ds.map((x, i) => (i === di ? { ...x, intervals: x.intervals.filter((_, j) => j !== ii) } : x)))}>
                    Remove
                  </Button>
                ) : null}
                </div>
                {rowError ? (
                  <p id={`${localError!.fieldId}-error`} role="alert" className="mt-1 text-label font-medium text-danger">
                    {rowError}
                  </p>
                ) : null}
              </div>
              );
            })}
          </div>
        ); })}
      </div>
      <p className="mt-3 text-sm text-muted" role="status">
        {days.every((d) => d.intervals.length === 0)
          ? "Closed every day."
          : `Open ${[1, 2, 3, 4, 5, 6, 0].map((di) => days[di]).filter((d) => d && d.intervals.length > 0).map((d) => DAY_NAMES[d!.day]).join(", ")}.`}
      </p>
      {canManage ? (
        <div className="mt-4 flex flex-wrap items-center gap-3">
        <Button
          disabled={!hoursDirty}
          onClick={() => {
            const weekProblem = weekHoursErrorDetail(DAY_NAMES, days);
            if (weekProblem) {
              setLocalError({
                fieldId: `hours-${weekProblem.day}-${weekProblem.intervalIndex}-${weekProblem.field === "opensAt" ? "open" : "close"}`,
                message: weekProblem.message,
              });
              return;
            }
            setLocalError(null);
            void run(
              async () => {
                await storeApi.updateHours(
                  branchId,
                  days
                    .filter((d) => d.intervals.length > 0)
                    .map((d) => ({
                      day: d.day,
                      intervals: d.intervals.map((iv) => ({
                        opensAt: `${iv.opensAt}:00`,
                        closesAt: `${iv.closesAt}:00`,
                      })),
                    })),
                );
                // Baseline only on success — a failed save stays dirty.
                setHoursBaseline(JSON.stringify(days));
              },
              "Opening hours saved.",
            );
          }}
        >
          Save opening hours
        </Button>
        <SaveStatus state={hoursDirty ? "unsaved" : "pristine"} what="Opening hours" />
        </div>
      ) : null}

      {canManage && (allBranches.data ?? []).filter((b) => b.id !== branchId).length > 0 ? (
        <div className="mt-6 rounded-control border border-line p-3">
          <p className="text-base font-semibold">Same hours at another branch?</p>
          <p className="mb-3 text-sm text-muted">
            Copy weekly hours to another branch. Its special hours stay unchanged.
            {hoursDirty ? " You have unsaved changes above — save first, or the copy uses the last saved hours." : ""}
          </p>
          <div className="flex flex-wrap items-end gap-2">
            <label className="block">
              <span className="mb-1 block text-sm font-medium">Copy to</span>
              <Select
                aria-label="Branch to copy hours to"
                value={copyTarget}
                onChange={(e) => setCopyTarget(e.target.value)}
                className="max-w-60"
              >
                <option value="">Choose a branch…</option>
                {(allBranches.data ?? [])
                  .filter((b) => b.id !== branchId)
                  .map((b) => (
                    <option key={b.id} value={b.id}>{b.name}</option>
                  ))}
              </Select>
            </label>
            <Button variant="outline" disabled={!copyTarget} onClick={() => setConfirmCopy(true)}>
              Copy hours there
            </Button>
          </div>
        </div>
      ) : null}
      <ConfirmDialog
        open={confirmCopy}
        title="Copy these hours?"
        body={`The weekly hours saved here will replace the weekly hours at ${(allBranches.data ?? []).find((b) => b.id === copyTarget)?.name ?? "that branch"}. Its special days will not change.`}
        confirmLabel="Copy hours"
        onClose={() => setConfirmCopy(false)}
        onConfirm={() => {
          const target = copyTarget;
          const targetName = (allBranches.data ?? []).find((b) => b.id === target)?.name ?? "that branch";
          setConfirmCopy(false);
          if (target && hours.data)
            void run(async () => {
              await storeApi.updateHours(
                target,
                hours.data.weekly
                  .filter((d) => d.intervals.length > 0)
                  .map((d) => ({
                    day: d.day,
                    intervals: d.intervals.map((iv) => ({
                      opensAt: String(iv.opensAt).slice(0, 8).padEnd(8, ":00"),
                      closesAt: String(iv.closesAt).slice(0, 8).padEnd(8, ":00"),
                    })),
                  })),
              );
            }, `Hours copied to ${targetName}.`);
        }}
      />

      <h3 className="mb-2 mt-8 text-base font-semibold">Special days (holiday or different hours)</h3>
      <p className="mb-3 text-sm text-muted">Choose a start and end date to apply the same hours across several days.</p>
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="First date" htmlFor="spDate" error={inlineError("spDate")}><Input id="spDate" type="date" value={special.date} onChange={(e) => { setLocalError(null); setSpecial((s) => ({ ...s, date: e.target.value })); }} disabled={!canManage} /></Field>
        <Field label="Last date (only if more than one day)" htmlFor="spEndDate" optional error={inlineError("spEndDate")}><Input id="spEndDate" type="date" value={special.endDate} min={special.date || undefined} onChange={(e) => { setLocalError(null); setSpecial((s) => ({ ...s, endDate: e.target.value })); }} disabled={!canManage} /></Field>
        <Field label="Reason" htmlFor="spReason" optional error={inlineError("spReason")}><Input id="spReason" value={special.reason} onChange={(e) => { setLocalError(null); setSpecial((s) => ({ ...s, reason: e.target.value })); }} disabled={!canManage} placeholder="e.g. Eid" /></Field>
        <div className="flex items-end pb-4">
          <Switch checked={special.closed} disabled={!canManage} onChange={(v) => setSpecial((s) => ({ ...s, closed: v }))} label="Closed all day" layout="label-track-word" wordAfter={special.closed ? "On" : "Off"} />
        </div>
      </div>
      {!special.closed ? (
        <div className="mb-3" id="spHours" tabIndex={-1}>
          <p className="mb-2 text-sm text-muted">Open times for this day only (instead of the normal times):</p>
          {inlineError("spHours") ? (
            <p id="spHours-error" role="alert" className="mb-2 text-label font-medium text-danger">
              {inlineError("spHours")}
            </p>
          ) : null}
          {specialIntervals.map((iv, ii) => {
            const openId = `sp-hours-${ii}-open`;
            const closeId = `sp-hours-${ii}-close`;
            const rowError = inlineError(openId) ?? inlineError(closeId);
            return (
            <div key={ii} className="mb-2">
              <div className="flex flex-wrap items-center gap-2">
              <label className="text-sm">Open <Input id={openId} type="time" className="w-36" aria-label={`Special day open time ${ii + 1}`} aria-invalid={!!inlineError(openId)} aria-describedby={inlineError(openId) ? `${openId}-error` : undefined} value={iv.opensAt} disabled={!canManage} onChange={(e) => { setLocalError(null); setSpecialIntervals((xs) => xs.map((x, j) => (j === ii ? { ...x, opensAt: e.target.value } : x))); }} /></label>
              <label className="text-sm">Close <Input id={closeId} type="time" className="w-36" aria-label={`Special day close time ${ii + 1}`} aria-invalid={!!inlineError(closeId)} aria-describedby={inlineError(closeId) ? `${closeId}-error` : undefined} value={iv.closesAt} disabled={!canManage} onChange={(e) => { setLocalError(null); setSpecialIntervals((xs) => xs.map((x, j) => (j === ii ? { ...x, closesAt: e.target.value } : x))); }} /></label>
              {canManage && specialIntervals.length > 1 ? (
                <Button size="sm" variant="ghost" onClick={() => setSpecialIntervals((xs) => xs.filter((_, j) => j !== ii))}>
                  Remove
                </Button>
              ) : null}
              </div>
              {rowError ? (
                <p id={`${localError!.fieldId}-error`} role="alert" className="mt-1 text-label font-medium text-danger">
                  {rowError}
                </p>
              ) : null}
            </div>
            );
          })}
          {canManage ? (
            <Button size="sm" variant="outline" disabled={specialIntervals.length >= 4} onClick={() => setSpecialIntervals((xs) => [...xs, { opensAt: "09:00", closesAt: "22:00" }])}>
              Add time
            </Button>
          ) : null}
        </div>
      ) : null}
      {upcomingSpecials.length ? (
        <ul className="mb-3 space-y-2 text-sm text-muted">
          {upcomingSpecials.map(renderSpecialRow)}
        </ul>
      ) : null}
      {pastSpecials.length ? (
        <details className="mb-3">
          <summary className="cursor-pointer text-sm font-semibold text-muted">
            Past special days ({pastSpecials.length}) — kept for your records
          </summary>
          <ul className="mt-2 space-y-2 text-sm text-muted">
            {pastSpecials.map(renderSpecialRow)}
          </ul>
        </details>
      ) : null}
      {canManage ? (
        <Button
          variant="outline"
          disabled={!special.date}
          onClick={() => {
            const rangeDates: string[] = [];
            if (special.date) {
              const start = new Date(`${special.date}T00:00:00Z`);
              const end = special.endDate ? new Date(`${special.endDate}T00:00:00Z`) : start;
              if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end < start) {
                setLocalError({
                  fieldId: Number.isNaN(start.getTime()) ? "spDate" : "spEndDate",
                  message: "The last date must be the same day or after the first date.",
                });
                return;
              }
              for (let d = new Date(start); d <= end; d.setUTCDate(d.getUTCDate() + 1)) {
                rangeDates.push(d.toISOString().slice(0, 10));
                if (rangeDates.length > 92) break;
              }
            }
            // Each problem names its own field: summary target and
            // inline error are the same words at that field.
            const startProblem = specialDateError(special.date, new Date(), hours.data?.timezone);
            const endProblem = special.endDate
              ? specialDateError(special.endDate, new Date(), hours.data?.timezone)
              : null;
            const dateProblem =
              rangeDates.length > 92
                ? { fieldId: "spEndDate", message: "That is more than 92 days — save it in smaller stretches." }
                : startProblem
                  ? { fieldId: "spDate", message: startProblem }
                  : endProblem
                    ? { fieldId: "spEndDate", message: endProblem }
                    : special.reason.trim().length > 160
                      ? { fieldId: "spReason", message: "The reason is too long — at most 160 letters." }
                      : null;
            if (dateProblem) {
              setLocalError(dateProblem);
              return;
            }
            // M3: saving with the switch off must send real intervals —
            // isClosed:false + no intervals is the backend's CLEAR call.
            if (!special.closed) {
              if (specialIntervals.length === 0) {
                setLocalError({
                  fieldId: "spHours",
                  message: "Please add at least one open time for this day, or turn on “Closed all day”.",
                });
                return;
              }
              const problem = dayHoursErrorDetail("This special day", 0, specialIntervals);
              if (problem) {
                setLocalError({
                  fieldId: `sp-hours-${problem.intervalIndex}-${problem.field === "opensAt" ? "open" : "close"}`,
                  message: problem.message,
                });
                return;
              }
            }
            setLocalError(null);
            void run(
              async () => {
                const specialBody = {
                  isClosed: special.closed,
                  intervals: special.closed
                    ? []
                    : specialIntervals.map((iv) => ({
                        opensAt: `${iv.opensAt}:00`,
                        closesAt: `${iv.closesAt}:00`,
                      })),
                  reason: special.reason || null,
                };
                if (special.endDate && special.endDate > special.date) {
                  await storeApi.addSpecialRange(branchId, {
                    startDate: special.date, endDate: special.endDate, ...specialBody,
                  });
                } else await storeApi.addSpecialDate(branchId, {
                  date: special.date,
                  isClosed: special.closed,
                  intervals: special.closed
                    ? []
                    : specialIntervals.map((iv) => ({
                        opensAt: `${iv.opensAt}:00`,
                        closesAt: `${iv.closesAt}:00`,
                      })),
                  reason: special.reason || null,
                });
                setSpecial({ date: "", endDate: "", closed: true, reason: "" });
                setSpecialIntervals([{ opensAt: "09:00", closesAt: "22:00" }]);
                await hours.refetch();
              },
              rangeDates.length > 1
                ? `Special days saved for ${rangeDates.length} days.`
                : "Special day saved.",
            );
          }}
        >
          {special.endDate && special.endDate !== special.date ? "Save special days" : "Save special day"}
        </Button>
      ) : null}
      </>
      ) : null}
      <ConfirmDialog
        open={confirmRemoveSpecial !== null}
        title="Remove this special day?"
        body={`On ${confirmRemoveSpecial ?? ""} your normal opening hours will apply again.`}
        confirmLabel="Remove special day"
        destructive
        onClose={() => setConfirmRemoveSpecial(null)}
        onConfirm={() => {
          const date = confirmRemoveSpecial;
          setConfirmRemoveSpecial(null);
          if (date)
            void run(async () => {
              await storeApi.removeSpecialDate(branchId, date);
              await hours.refetch();
            }, "Special day removed. Normal hours apply on that day.");
        }}
      />
    </div>
  );
}

/**
 * Ordering tab (branch expert prototype): 1 How can customers
 * order? (each way carries only its own setup) → 2 How do they
 * pay? (cash rows only for ways that are on) → 3 Too busy right
 * now? (amber pause). The full Delivery areas / Tables & QR
 * editors stay below as the setup each row opens.
 */
function OrderingSection({
  b,
  parts,
  delivery,
  deliveryEnabled,
  tablesCount,
  hasActiveTable,
  canManage,
  canOpenTables,
  dineInNotInPlan,
  frozen,
  run,
  reportDirty,
}: {
  b: BranchDto;
  parts: BranchTabKey[];
  delivery: { deliveryFeeAmount: number; deliveryRadiusKm: number | null; zones?: { isActive: boolean }[] | null } | null;
  deliveryEnabled: boolean;
  tablesCount: number | null;
  hasActiveTable: boolean | null;
  canManage: boolean;
  canOpenTables: boolean;
  dineInNotInPlan: boolean;
  frozen: boolean;
  run: Run;
  reportDirty: (tab: BranchTabKey, dirty: boolean) => void;
}) {
  const zonesOn = delivery?.zones ? delivery.zones.filter((z) => z.isActive).length : null;
  const showPayment = parts.includes("orders-payments");
  return (
    <div>
      <div className="grid items-start gap-3.5 lg:grid-cols-12">
        <div className="min-w-0 lg:col-span-7" id="part-ways-to-order">
          <NumberedCard n={1} title="How can customers order?" subtitle="Turn on only what this branch really does" bodyClassName="px-3.5 py-1.5">
            <ChannelsTab
              b={b}
              deliveryEnabled={deliveryEnabled}
              deliveryFee={delivery?.deliveryFeeAmount ?? null}
              zonesOn={zonesOn}
              hasDeliveryArea={zonesOn != null ? zonesOn > 0 : delivery?.deliveryRadiusKm != null}
              tablesCount={tablesCount}
              hasActiveTable={hasActiveTable}
              canManage={canManage}
              canOpenTables={canOpenTables}
              canOpenDelivery={parts.includes("delivery")}
              run={run}
              onDirtyChange={(d) => reportDirty("ways-to-order", d)}
            />
          </NumberedCard>
        </div>
        <div className="flex min-w-0 flex-col gap-3.5 lg:col-span-5">
          {showPayment ? (
            <div id="part-orders-payments" className="scroll-mt-24">
              <NumberedCard n={2} title="How do they pay?" subtitle="Cash only — no online payment, nothing to set up" bodyClassName="px-3.5 py-1.5">
                <Suspense fallback={<SkeletonPage />}>
                  <OrdersPaymentsPage
                    fixedBranchId={b.id}
                    embedded
                    mode="branch-payments"
                    readOnly={frozen}
                    onDirtyChange={(d) => reportDirty("orders-payments", d)}
                  />
                </Suspense>
              </NumberedCard>
            </div>
          ) : null}
          <NumberedCard
            n={showPayment ? 3 : 2}
            title="Too busy right now?"
            subtitle="Pause for a short time — different from turning a way off"
            amber
          >
            <PauseBox b={b} canManage={canManage} run={run} scope="ordering" deliveryOn={deliveryEnabled} />
            {enumName(b.status, BRANCH_STATUS) !== "Active" ? (
              <p className="text-sm text-muted">Pausing is available once this branch is open and accepting orders.</p>
            ) : null}
          </NumberedCard>
        </div>
      </div>

      {parts.includes("delivery") ? (
        <div id="part-delivery" className="mt-6 scroll-mt-24">
          <h2 className="mb-2 text-section text-ink">
            Delivery areas
          </h2>
          <Suspense fallback={<SkeletonPage />}>
            <DeliverySettings
              embedded
              mode="all"
              fixedBranchId={b.id}
              readOnly={frozen}
              onDirtyChange={(d) => reportDirty("delivery", d)}
            />
          </Suspense>
        </div>
      ) : null}
      {parts.includes("tables-qr") ? (
        <div id="part-tables-qr" className="mt-6 scroll-mt-24">
          <h2 className="mb-2 text-section text-ink">Tables &amp; QR codes</h2>
          {dineInNotInPlan && !b.dineInEnabled ? (
            <NotInPlanExplain
              title="Tables & QR codes is not in your plan"
              body="Your plan does not include dine-in ordering at tables, so tables and QR codes for this branch are not shown. Anything already set up stays saved."
            />
          ) : (
            <div>
              {dineInNotInPlan ? (
                <NotInPlanExplain
                  title="Tables & QR codes is not in your plan"
                  body="Dine-in is on at this branch but not in your plan, so this setup is shown read-only. Turn dine-in off in Ways to order, or see plans to change it."
                />
              ) : null}
              <Suspense fallback={<SkeletonPage />}>
                <TablesQrPage
                  embedded
                  fixedBranchId={b.id}
                  readOnly={frozen || dineInNotInPlan}
                  onDirtyChange={(d) => reportDirty("tables-qr", d)}
                />
              </Suspense>
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
}

/**
 * Team & equipment tab (branch expert prototype): 1 Who works
 * here? (search, role chips with counts, pagination, Add person —
 * the shared Employees editor) → 2 Equipment here (printers +
 * test print, kitchen screen when the plan includes it, alerts
 * one-line pointer inside, not its own card).
 */
function TeamSection({
  b,
  parts,
  storeName,
  storeLogoUrl,
  tenantId,
  canManage,
  frozen,
  kitchenState,
  reportDirty,
}: {
  b: BranchDto;
  parts: BranchTabKey[];
  storeName?: string;
  storeLogoUrl?: string | null;
  tenantId?: string;
  canManage: boolean;
  frozen: boolean;
  kitchenState?: string;
  reportDirty: (tab: BranchTabKey, dirty: boolean) => void;
}) {
  const showPeople = parts.includes("people");
  const showPrinters = parts.includes("printers");
  const kitchenOn = kitchenState === "included" || kitchenState === "legacy_included";
  return (
    <div className="grid items-start gap-3.5 lg:grid-cols-12">
      {showPeople ? (
        <div className="min-w-0 lg:col-span-7" id="part-people">
          <NumberedCard n={1} title="Who works here?" subtitle={`Only these people can work at ${b.name}`} bodyClassName="p-3.5 [&>div>section]:mb-0">
            <Suspense fallback={<SkeletonPage />}>
              <div className="space-y-3">
                {tenantId ? (
                  <EmployeesSection tenantId={tenantId} fixedBranchId={b.id} fixedBranchName={b.name} />
                ) : null}
                <p className="text-sm text-muted">
                  Need whole-business jobs or team activity?{" "}
                  <Link className="font-semibold text-brand underline" to={`/app/team?branchId=${b.id}`}>
                    Open full Team page
                  </Link>
                  .
                </p>
              </div>
            </Suspense>
          </NumberedCard>
        </div>
      ) : null}
      <div className={`min-w-0 ${showPeople ? "lg:col-span-5" : "lg:col-span-12"}`} id="part-printers">
        <NumberedCard n={showPeople ? 2 : 1} title="Equipment here" subtitle="What prints where, and the kitchen screen" bodyClassName="px-3.5 py-1.5">
          {showPrinters ? (
            <div className="[&>section]:mb-0 [&>section]:border-0 [&>section]:p-0 [&>section]:shadow-none">
              <p className="py-2 text-[13px] text-muted">
                Branch printers are the printers at {b.name}. Paper size and a test print for the
                device in your hand are under{" "}
                <Link className="font-semibold text-brand underline" to="/app/settings?section=printing">
                  Printing on this device
                </Link>
                .
              </p>
              <PrinterSettings
                branchId={b.id}
                branchName={b.name}
                storeName={storeName}
                logoUrl={storeLogoUrl}
                branchPhone={b.phone}
                branchAddress={
                  [b.address?.building, b.address?.street, b.address?.locality, b.address?.city]
                    .filter(Boolean)
                    .join(", ") || null
                }
                canEdit={canManage}
                frozen={frozen}
                onDirtyChange={(d) => reportDirty("printers", d)}
              />
            </div>
          ) : null}
          {kitchenOn ? (
            <div className="flex items-start gap-3 border-t border-line py-3">
              <RowIcon><ChefHat aria-hidden /></RowIcon>
              <div className="min-w-0 flex-1">
                <h3 className="text-[14.5px] font-semibold text-ink">Kitchen screen</h3>
                <p className="mt-0.5 text-[13px] leading-snug text-muted">
                  Cooking queue — kitchen sees accepted orders and marks them ready.
                </p>
                <div className="mt-2">
                  <Link
                    to="/app/kitchen"
                    className="inline-flex min-h-touch items-center gap-1.5 rounded-control border border-line bg-surface px-3 text-sm font-semibold text-brand lg:min-h-[36px]"
                  >
                    <Eye className="h-4 w-4" aria-hidden /> Open kitchen board
                  </Link>
                </div>
              </div>
              <Badge tone="success">On</Badge>
            </div>
          ) : null}
          <p className="mb-2 mt-2 flex items-start gap-2 rounded-control bg-warm px-3 py-2.5 text-[13px] text-muted" role="note">
            <Bell className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            <span>
              Order sound and phone alerts belong to each person&apos;s phone — change yours in{" "}
              <Link className="font-semibold text-brand underline" to="/app/settings?section=account">My account</Link>.
            </span>
          </p>
        </NumberedCard>
      </div>
    </div>
  );
}

function ChannelsTab({ b, deliveryEnabled, deliveryFee, zonesOn, hasDeliveryArea, tablesCount, hasActiveTable, canManage, canOpenTables, canOpenDelivery, run, onDirtyChange }: { b: BranchDto; deliveryEnabled: boolean; deliveryFee: number | null; zonesOn: number | null; hasDeliveryArea: boolean; tablesCount: number | null; hasActiveTable: boolean | null; canManage: boolean; canOpenTables: boolean; canOpenDelivery: boolean; run: Run; onDirtyChange?: (dirty: boolean) => void }) {
  const [savedThisVisit, setSavedThisVisit] = useState(false);
  const [ch, setCh] = useState({
    dineIn: b.dineInEnabled,
    takeaway: b.takeawayEnabled,
    whatsApp: b.whatsAppOrderingEnabled,
  });
  const chDirty =
    ch.dineIn !== b.dineInEnabled || ch.takeaway !== b.takeawayEnabled || ch.whatsApp !== b.whatsAppOrderingEnabled;
  useReportDirty(chDirty, onDirtyChange);
  useEffect(() => {
    if (chDirty) return;
    setCh({ dineIn: b.dineInEnabled, takeaway: b.takeawayEnabled, whatsApp: b.whatsAppOrderingEnabled });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [b]);
  const plan = usePlanEntitlements();
  // Contextual visibility: a channel the plan is known not to include
  // is absent here — unless it is saved ON, when its switch stays so it
  // can be turned off (turning off is always allowed; it cannot be
  // turned on again without the plan). Visibility follows the SAVED
  // state, so turning it off in the draft never makes the row vanish
  // before Save. Unknown plan keeps every switch. Basic collapses
  // dine-in + WhatsApp (both off, neither in plan) behind one
  // "More ways to order" attempt row (prototype).
  const savedOn = {
    takeaway: b.takeawayEnabled,
    dineIn: b.dineInEnabled,
    whatsApp: b.whatsAppOrderingEnabled,
  };
  const notInPlan = (featureKey: string) => plan.known && !plan.has(featureKey);
  const scrollToPart = (partId: string) =>
    document.getElementById(partId)?.scrollIntoView({ block: "start", behavior: "smooth" });
  const setupNote = (text: React.ReactNode, action: React.ReactNode) => (
    <div className="mt-2 flex flex-wrap items-center gap-2 rounded-control border border-dashed border-warning/60 bg-warning-soft/50 px-3 py-2 text-[13px] text-ink" role="note">
      <TriangleAlert className="h-4 w-4 shrink-0 text-warning" aria-hidden />
      <span className="min-w-0 flex-1"><b className="text-warning">One thing left:</b> {text}</span>
      {action}
    </div>
  );
  const channelRow = (
    key: "takeaway" | "dineIn" | "whatsApp",
    featureKey: string,
    icon: React.ReactNode,
    title: string,
    desc: React.ReactNode,
    setup: React.ReactNode,
  ) => {
    const excluded = notInPlan(featureKey);
    if (excluded && !savedOn[key] && !ch[key]) return null;
    return (
      <div key={key} className={`flex items-start gap-3 border-b border-line py-3 last:border-b-0 ${ch[key] ? "" : "opacity-70"}`}>
        <RowIcon>{icon}</RowIcon>
        <div className="min-w-0 flex-1">
          <h3 className="text-[14.5px] font-semibold text-ink">{title}</h3>
          <p className="mt-0.5 text-[13px] leading-snug text-muted">{desc}</p>
          {ch[key] ? setup : null}
          {excluded ? (
            <p className="mt-1 text-[13px] text-muted">
              Not in your plan. It is on now — you can turn it off, but you cannot turn it on
              again with your plan.{" "}
              <Link className="font-semibold text-brand" to="/app/subscription">
                See plans
              </Link>
            </p>
          ) : null}
        </div>
        <Switch
          checked={ch[key]}
          disabled={!canManage || (excluded && !ch[key])}
          onChange={(v) => setCh((c) => ({ ...c, [key]: v }))}
          label=""
          ariaLabel={`${title} — ${key === "takeaway" ? "customers order and collect" : key === "dineIn" ? "customers order at the table" : "customers send their placed order on WhatsApp"}`}
          layout="track-word"
          wordAfter={ch[key] ? "On" : "Off"}
        />
      </div>
    );
  };
  const deliveryNotInPlan = notInPlan("ordering.delivery");
  const basicMoreWays =
    notInPlan("ordering.dine_in") && notInPlan("ordering.whatsapp") &&
    !savedOn.dineIn && !savedOn.whatsApp && !ch.dineIn && !ch.whatsApp;
  const waNumber = b.whatsAppNumber?.trim() ? b.whatsAppNumber : null;
  return (
    <div>
      {!deliveryNotInPlan || deliveryEnabled ? (
        <div className={`flex items-start gap-3 border-b border-line py-3 ${deliveryEnabled ? "" : "opacity-70"}`}>
          <RowIcon><Bike aria-hidden /></RowIcon>
          <div className="min-w-0 flex-1">
            <h3 className="text-[14.5px] font-semibold text-ink">Delivery</h3>
            <p className="mt-0.5 text-[13px] leading-snug text-muted">
              We take the order to the customer.
              {deliveryFee != null ? <> Fee Rs. {deliveryFee} · one fee for every area.</> : null}
            </p>
            {deliveryEnabled && !hasDeliveryArea
              ? setupNote(
                  "no delivery area is on, so customers cannot order delivery yet.",
                  canOpenDelivery ? (
                    <Button size="sm" onClick={() => scrollToPart("part-delivery")}>Set delivery area</Button>
                  ) : null,
                )
              : canOpenDelivery ? (
                  <div className="mt-2 flex flex-wrap gap-2">
                    <Button size="sm" variant="outline" onClick={() => scrollToPart("part-delivery")}>
                      <MapPin className="h-4 w-4" aria-hidden />
                      Delivery areas{zonesOn != null ? ` (${zonesOn} on)` : ""}
                    </Button>
                  </div>
                ) : (
                  <p className="mt-1 text-[13px] text-muted">
                    Delivery {deliveryEnabled ? "is on" : "is turned off"} — change it, the fee and the
                    areas on <DeliveryAreaLink branchId={b.id} canManage={canManage} />.
                  </p>
                )}
          </div>
          <span className="shrink-0 text-center">
            <Badge tone={deliveryEnabled ? "success" : "neutral"}>{deliveryEnabled ? "On" : "Off"}</Badge>
          </span>
        </div>
      ) : null}
      {channelRow(
        "takeaway",
        "ordering.takeaway",
        <ShoppingBag aria-hidden />,
        "Pickup",
        "Customer orders, then collects from the counter. No fee, no setup.",
        null,
      )}
      {basicMoreWays ? (
        <div className="flex items-start gap-3 py-3 opacity-70">
          <RowIcon><UtensilsCrossed aria-hidden /></RowIcon>
          <div className="min-w-0 flex-1">
            <h3 className="text-[14.5px] font-semibold text-ink">More ways to order</h3>
            <p className="mt-0.5 text-[13px] leading-snug text-muted">
              Dine-in QR and WhatsApp ordering are in Premium. Delivery and pickup keep working.
            </p>
            <div className="mt-2">
              <Link
                to="/app/subscription"
                className="inline-flex min-h-touch items-center rounded-control border border-line bg-surface px-3 text-sm font-semibold text-brand lg:min-h-[36px]"
              >
                See plans
              </Link>
            </div>
          </div>
        </div>
      ) : (
        <>
          {channelRow(
            "dineIn",
            "ordering.dine_in",
            <UtensilsCrossed aria-hidden />,
            "Dine-in",
            <>Customers order at the table by QR code.{tablesCount != null ? <> {tablesCount} active {tablesCount === 1 ? "table" : "tables"} · guests order themselves.</> : null}</>,
            hasActiveTable === false
              ? setupNote(
                  "add at least one table for QR ordering.",
                  canOpenTables ? (
                    <Button size="sm" onClick={() => scrollToPart("part-tables-qr")}>Add tables</Button>
                  ) : null,
                )
              : canOpenTables ? (
                  <div className="mt-2">
                    <Button size="sm" variant="outline" onClick={() => scrollToPart("part-tables-qr")}>
                      Tables &amp; QR{tablesCount != null ? ` (${tablesCount})` : ""}
                    </Button>
                  </div>
                ) : (
                  <p className="mt-1 text-[13px] text-muted">Dine-in needs tables with QR codes — set them up on this branch&apos;s Tables &amp; QR codes part.</p>
                ),
          )}
          {channelRow(
            "whatsApp",
            "ordering.whatsapp",
            <MessageCircle aria-hidden />,
            "WhatsApp orders",
            waNumber ? <>Placed order is sent to this branch on WhatsApp: <b className="text-ink">{waNumber}</b></> : "Placed order is sent to this branch on WhatsApp.",
            !hasUsableWhatsAppNumber(waNumber)
              ? setupNote(
                  "add the WhatsApp number orders are sent to.",
                  <Link
                    to={branchTabUrl(b.id, "basics")}
                    className="inline-flex min-h-touch items-center rounded-control bg-brand px-3 text-sm font-bold text-on-brand lg:min-h-[36px]"
                  >
                    Add number
                  </Link>,
                )
              : (
                  <div className="mt-2">
                    <Link
                      to={branchTabUrl(b.id, "basics")}
                      className="inline-flex min-h-touch items-center rounded-control border border-line bg-surface px-3 text-sm font-semibold text-brand lg:min-h-[36px]"
                    >
                      Change number
                    </Link>
                  </div>
                ),
          )}
        </>
      )}
      {(deliveryEnabled || ch.takeaway || ch.dineIn) && !hasUsableWhatsAppNumber(waNumber) ? (
        <p className="mt-2 rounded-control bg-warning/10 px-3 py-2 text-sm font-medium text-ink" role="note">
          Customers will not get a WhatsApp message for their orders. Add this branch&apos;s own
          WhatsApp number (under Details) — orders still reach your portal without it. This does
          not stop you saving.
        </p>
      ) : null}
      {canManage ? (
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <Button
            disabled={!chDirty}
            onClick={() =>
              void run(async () => {
                await storeApi.updateChannels(b.id, {
                  dineInEnabled: ch.dineIn,
                  takeawayEnabled: ch.takeaway,
                  whatsAppOrderingEnabled: ch.whatsApp,
                });
                setSavedThisVisit(true);
              }, "Ways to order saved.")
            }
          >
            Save ways to order
          </Button>
          <SaveStatus state={chDirty ? "unsaved" : savedThisVisit ? "saved" : "pristine"} what="Ways to order" model="live-now" />
        </div>
      ) : null}
    </div>
  );
}

export function PaymentTab({
  b,
  canManage,
  run,
  embedded = false,
  bare = false,
  onDirtyChange,
}: {
  b: BranchDto;
  canManage: boolean;
  run: Run;
  /** Inside the Shop workspace tab: the workspace owns the leave guard
   *  and dirty marker, so this sub-form must not run its own router
   *  blocker (it would false-block a mere tab switch) and must report
   *  its dirty state up instead. */
  embedded?: boolean;
  /** Inside the branch Ordering "How do they pay?" card: no own card
   *  or heading, cash rows only for ways that are on (prototype). */
  bare?: boolean;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const [methods, setMethods] = useState({
    cashAtCounter: b.cashAtCounterEnabled,
    cashOnDelivery: b.cashOnDeliveryEnabled,
    manualTransfer: b.manualTransferEnabled,
  });
  const payDirty =
    methods.cashAtCounter !== b.cashAtCounterEnabled ||
    methods.cashOnDelivery !== b.cashOnDeliveryEnabled ||
    methods.manualTransfer !== b.manualTransferEnabled;
  const unsavedPayDialog = useUnsavedGuard(payDirty, !embedded);
  useEffect(() => {
    onDirtyChange?.(payDirty);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- report value only
  }, [payDirty]);
  useEffect(
    () => () => onDirtyChange?.(false),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- unmount only
    [],
  );
  useEffect(() => {
    if (payDirty) return;
    setMethods({ cashAtCounter: b.cashAtCounterEnabled, cashOnDelivery: b.cashOnDeliveryEnabled, manualTransfer: b.manualTransferEnabled });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [b]);
  // Cash rows only for ways that are on (prototype). Delivery on/off
  // lives in the Delivery module; unknown keeps the row.
  const delivery = useQuery({
    queryKey: qk.deliverySettings(b.id),
    queryFn: () => deliveryApi.getSettings(b.id),
    enabled: bare,
    retry: false,
  });
  const showArrival = !bare || delivery.isError || delivery.data?.enabled === true || delivery.isLoading;
  const showCounter = !bare || b.takeawayEnabled || b.dineInEnabled;
  const allCashOff =
    (showArrival || showCounter) &&
    (!showArrival || !methods.cashOnDelivery) &&
    (!showCounter || !methods.cashAtCounter);
  const payRow = (
    key: "cashOnDelivery" | "cashAtCounter",
    icon: React.ReactNode,
    title: string,
    desc: string,
    ariaLabel: string,
  ) => (
    <div className={`flex items-start gap-3 border-b border-line py-3 last:border-b-0 ${methods[key] ? "" : "opacity-70"}`}>
      <RowIcon>{icon}</RowIcon>
      <div className="min-w-0 flex-1">
        <h3 className="text-[14.5px] font-semibold text-ink">{title}</h3>
        <p className="mt-0.5 text-[13px] leading-snug text-muted">{desc}</p>
      </div>
      <Switch
        checked={methods[key]}
        disabled={!canManage}
        onChange={(v) => setMethods((m) => ({ ...m, [key]: v }))}
        label=""
        ariaLabel={ariaLabel}
        layout="track-word"
        wordAfter={methods[key] ? "On" : "Off"}
      />
    </div>
  );
  const body = (
    <>
      {bare ? null : (
        <>
          <p className="mb-3 text-sm text-muted">
            Delivery on/off, fee and areas are on{" "}
            <DeliveryAreaLink branchId={b.id} canManage={canManage} />
            .
          </p>
          <h3 className="mb-1 text-base font-semibold">Payment ways — {b.name}</h3>
          <p className="mb-2 text-sm text-muted">Cash at the counter and cash on delivery, per branch.</p>
        </>
      )}
      {unsavedPayDialog}
      {showArrival
        ? payRow("cashOnDelivery", <Banknote aria-hidden />, "Cash when order arrives", "Delivery orders finish only after cash is collected.", "Cash when the order arrives (cash on delivery)")
        : null}
      {showCounter
        ? payRow("cashAtCounter", <ReceiptText aria-hidden />, "Cash at the counter", "Pickup and dine-in orders, paid at this branch.", "Cash at the counter")
        : null}
      {!showArrival && !showCounter ? (
        <p className="py-3 text-sm text-muted">Turn on a way to order first.</p>
      ) : null}
      {allCashOff ? (
        <p className="mt-2 flex items-start gap-2 rounded-control bg-warning-soft px-3 py-2.5 text-sm text-ink" role="note">
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden />
          <span><b>No cash way is on.</b> Customers will have no way to pay — turn one on.</span>
        </p>
      ) : null}
      {canManage ? (
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <Button
            variant="outline"
            disabled={!payDirty || (!methods.cashAtCounter && !methods.cashOnDelivery)}
            onClick={() =>
              void run(
                () =>
                  storeApi.updatePaymentMethods(b.id, {
                    cashAtCounterEnabled: methods.cashAtCounter,
                    cashOnDeliveryEnabled: methods.cashOnDelivery,
                    manualTransferEnabled: methods.manualTransfer,
                  }),
                "Payment ways saved.",
              )
            }
          >
            Save payment ways
          </Button>
          <SaveStatus state={payDirty ? "unsaved" : "pristine"} what="Payment ways" />
        </div>
      ) : null}
    </>
  );
  return bare ? <div>{body}</div> : <SectionCard variant="stat" className="mb-0">{body}</SectionCard>;
}

/**
 * M10: one table-setup UI only — the shared TableSetup (bulk create,
 * rename/reorder areas, edit seats/notes, QR rotate/revoke with confirms,
 * hasActiveQr badges, failed-QR warning). The old branch-tab duplicate is
 * deleted; this wrapper only feeds it the branch's sections/tables.
 */
export function BranchTablesTab({
  branchId,
  branchName,
  storeName,
  readOnly,
  isOwner = false,
}: {
  branchId: string;
  branchName?: string;
  storeName: string;
  readOnly: boolean;
  isOwner?: boolean;
}) {
  const queryClient = useQueryClient();
  const sections = useQuery({
    queryKey: ["store", "sections", branchId],
    queryFn: () => tablesApi.listSections(branchId),
  });
  const tables = useQuery({
    queryKey: ["store", "tables", branchId],
    queryFn: () => tablesApi.listTables(branchId),
  });
  if (sections.isLoading || tables.isLoading) return <SkeletonPage />;
  if (sections.isError || tables.isError)
    return (
      <ErrorState
        message={problemMessage(sections.error ?? tables.error)}
        onRetry={() => {
          void sections.refetch();
          void tables.refetch();
        }}
      />
    );
  return (
    <TableSetup
      branchId={branchId}
      branchName={branchName}
      storeName={storeName}
      isOwner={isOwner}
      sections={sections.data ?? []}
      tables={tables.data ?? []}
      readOnly={readOnly}
      onChanged={async () => {
        await queryClient.invalidateQueries({ queryKey: ["store", "sections", branchId] });
        await queryClient.invalidateQueries({ queryKey: ["store", "tables", branchId] });
      }}
    />
  );
}

type QrState = "active" | "none" | "unknown";

/** Read QR metadata defensively: a 404 or an explicit inactive/revoked
 *  marker means no live code; a returned record with no such marker is
 *  live; anything else stays "unknown" and the UI keeps its old buttons. */
function qrState(query: {
  data?: Record<string, unknown> | null;
  error: unknown;
  isError: boolean;
  isSuccess: boolean;
}): QrState {
  if (query.isError)
    return query.error instanceof ApiProblem && query.error.isNotFound ? "none" : "unknown";
  if (!query.isSuccess) return "unknown";
  const d = query.data;
  if (!d || Object.keys(d).length === 0) return "none";
  const qr = (d.qr ?? d) as Record<string, unknown>;
  if (qr.isActive === false || qr.active === false || qr.hasActiveQr === false) return "none";
  if (qr.revokedAtUtc) return "none";
  if (typeof qr.status === "string" && /revok|inactive|stopped/i.test(qr.status)) return "none";
  return "active";
}

/** Shop QR only (2027-01-02): one business address/QR — no branch
 *  QR or branch links; the customer chooses the branch inside.
 *  Table QR stays separate per table. Making/stopping a code stops
 *  printed copies immediately (truthful consequence copy below). */
export function QrTab({ canManage, run }: { b?: BranchDto; canManage: boolean; run: Run }) {
  const queryClient = useQueryClient();
  const [confirmDownload, setConfirmDownload] = useState(false);
  const [confirmRotate, setConfirmRotate] = useState(false);
  const [confirmRevoke, setConfirmRevoke] = useState(false);
  const [link, setLink] = useState<string | null>(null);
  const storeQr = useQuery({
    queryKey: ["store", "qr"],
    queryFn: storeApi.getStoreQr,
    retry: false,
  });
  const storeState = qrState(storeQr);
  const refreshQr = async () => {
    await queryClient.invalidateQueries({ queryKey: ["store", "qr"] });
  };
  const issue = async () => {
    const r = await storeApi.issueStoreQr();
    const token = String(r.rawToken ?? r.token ?? "");
    const url = String(r.payloadUrl ?? r.url ?? (token ? `${window.location.origin}/qr/${token}` : ""));
    setLink(url || "QR made. Download the picture to print it.");
    await refreshQr();
  };
  const startIssue = () => {
    // M8: "unknown" (read failed) may hide a live printed code — confirm too.
    if (storeState === "active" || storeState === "unknown") setConfirmRotate(true);
    else void run(issue, "Shop QR made.");
  };
  return (
    <div>
      <SectionCard variant="stat" className="mb-3" ariaLabel="Shop QR code — whole shop">
        <h3 className="mb-1 text-base font-semibold">Shop QR code — Whole shop</h3>
        <p className="mb-3 text-sm text-muted">
          One QR for the whole business. Scan opens the shop, then the customer chooses the
          branch inside. Table QR stays separate for each table.
        </p>
        {storeState === "active" ? (
          <p className="mb-3 text-sm font-medium text-success">A QR code is live now.</p>
        ) : storeState === "none" ? (
          <p className="mb-3 text-sm font-medium text-warning">No QR code yet — make one below.</p>
        ) : null}
        {link ? (
          <div className="mb-3 rounded-control bg-brand-soft px-3 py-2 text-sm" role="status">
            Shop QR link: <bdi className="break-all font-semibold">{link}</bdi>
          </div>
        ) : null}
        {canManage ? (
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={startIssue}>
              <QrCode className="h-5 w-5" aria-hidden />
              {storeState === "none" ? "Make shop QR" : "Make new shop QR"}
            </Button>
            <Button variant="outline" onClick={() => setConfirmDownload(true)}>
              <Download className="h-5 w-5" aria-hidden /> Download new QR picture (old prints stop working)
            </Button>
            {storeState !== "none" ? (
              <Button variant="ghost" onClick={() => setConfirmRevoke(true)}>
                Stop shop QR
              </Button>
            ) : null}
          </div>
        ) : null}
      </SectionCard>
      <ConfirmDialog
        open={confirmRotate}
        title="Make a new shop QR?"
        body="The old QR code stops working immediately. Print the new code and replace the old one."
        confirmLabel="Make new QR"
        onClose={() => setConfirmRotate(false)}
        onConfirm={() => {
          setConfirmRotate(false);
          void run(issue, "New shop QR made. The old one has stopped.");
        }}
      />
      <ConfirmDialog
        open={confirmRevoke}
        title="Stop the shop QR?"
        body="Printed copies stop working immediately. You can create a new code later."
        confirmLabel="Stop QR code"
        destructive
        onClose={() => setConfirmRevoke(false)}
        onConfirm={() => {
          setConfirmRevoke(false);
          void run(async () => {
            await storeApi.revokeStoreQr();
            await refreshQr();
          }, "Shop QR stopped.");
        }}
      />
      <ConfirmDialog
        open={confirmDownload}
        title="Download a new QR picture?"
        body="Downloading creates a new QR code. Old prints stop working. Print and replace them."
        confirmLabel="Yes, download new QR"
        onClose={() => setConfirmDownload(false)}
        onConfirm={() => {
          setConfirmDownload(false);
          void run(async () => {
            await downloadQrPng("store");
            await refreshQr();
          }, "New QR picture downloaded. Old prints have stopped working.");
        }}
      />
    </div>
  );
}
