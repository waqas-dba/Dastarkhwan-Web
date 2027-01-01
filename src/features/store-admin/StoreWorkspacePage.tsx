import { lazy, Suspense, useCallback, useEffect, useState } from "react";
import { Navigate, useBlocker, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { PERM } from "@/lib/permissions";
import { navItemInOrdinaryNav, requirementMet, type NavItem } from "@/app/nav";
import { useNavVisibility } from "@/features/subscription/navVisibility";
import { NotInPlanExplain } from "@/features/subscription/NotInPlan";
import { usePermissions } from "@/lib/auth/useSession";
import { useBranch } from "@/lib/branch/BranchContext";
import { resolveBranchIdParam } from "@/lib/branch/branchScope";
import { qk } from "@/lib/api/queryKeys";
import { SkeletonPage } from "@/components/ui/misc";
import {
  AccessDeniedState,
  ConfirmDialog,
  ErrorState,
  PageHeader,
  SectionCard,
  problemMessage,
} from "@/components/shared";
import { Tabs } from "@/components/ui/tabs";
import { Bike, Building2, Globe, Link2, MapPin, Palette, PencilLine, Percent, QrCode, ShieldCheck, SquareDashed } from "lucide-react";

const STORE_TAB_ICONS: Record<StoreTabKey, typeof Globe> = {
  branches: MapPin, delivery: Bike, "tables-qr": QrCode, details: PencilLine,
  online: Globe, look: Palette, policies: ShieldCheck, tax: Percent,
  boundary: SquareDashed, domain: Link2, business: Building2,
};
/** Short phone word (icon over word, one row with More). */
const STORE_TAB_SHORT: Record<StoreTabKey, string> = {
  branches: "Branch", delivery: "Delivery", "tables-qr": "Tables",
  details: "Details", online: "Online", look: "Look", policies: "Policy",
  tax: "Tax", boundary: "Area", domain: "Domain", business: "Business",
};
/** One plain fact per section for the More sheet cards — what the
 *  section is for, never invented state. */
const STORE_TAB_FACT: Record<StoreTabKey, string> = {
  branches: "Open, hours, team",
  delivery: "On or off, fee, areas",
  "tables-qr": "Tables and QR codes",
  details: "Name, phone, pictures",
  online: "Shop link and sharing",
  look: "Logo, cover, colour",
  policies: "Customer policies",
  tax: "Tax and service charge",
  boundary: "Where table ordering is allowed",
  domain: "Your own web address",
  business: "Account, downloads, activity",
};
import { storeApi } from "./api";
import { BoundaryEditor } from "./BoundaryEditor";
import { BusinessSettings } from "./BusinessSettings";
import {
  STORE_TABS,
  TAX_SETTINGS_URL,
  storeTab,
  type StoreTabKey,
  type StoreTabPageProps,
} from "./storeTabs";

// Tab pages stay in their own files/chunks (snapshot pushes cannot
// delete files, and lazy tabs keep the workspace first paint light).
// Each is the same component its old route rendered, embedded.
const ShopSetupStrip = lazy(() =>
  import("./StoreOverviewPage").then((m) => ({ default: m.ShopSetupStrip })),
);
const ShopLifecycle = lazy(() =>
  import("./StoreOverviewPage").then((m) => ({ default: m.ShopLifecycle })),
);
const StorePage = lazy(() => import("./StorePage"));
const OnlineShopPage = lazy(() => import("./OnlineShopPage"));
const StorefrontThemePage = lazy(() => import("@/features/storefront-theme/StorefrontThemePage"));
const DomainsPage = lazy(() => import("@/features/domains/DomainsPage"));
const BranchesPage = lazy(() => import("./BranchesPage"));
const DeliverySettings = lazy(() =>
  import("@/features/delivery/DeliverySettings").then((m) => ({ default: m.DeliverySettings })),
);
const TablesQrPage = lazy(() => import("./TablesQrPage"));
const OrdersPaymentsPage = lazy(() => import("./OrdersPaymentsPage"));
const CustomerPoliciesPage = lazy(() => import("./CustomerPoliciesPage"));



/**
 * Store setup workspace: one compact Shop tab strip (owner
 * 2026-12-31 final order, frequent first, NO Overview tab) —
 * Branches · Delivery · Tables & QR · Details · Online · Look ·
 * Policies · Tax · Area · Domain · Business. Fit-or-More tabs
 * (owner 2027-01-01): desktop 8 folder tabs + More, tablet 6 +
 * More, phone 4 + More, active promoted, searchable More sheet. Shop opens on Branches (first
 * tab this person may ordinarily open). No Back inside Shop —
 * tabs are always visible; detail screens keep their own Back.
 * Setup strip on the Branches landing while unfinished; shop
 * lifecycle (pause/close) in Business account. Contextual absence
 * by permission/plan, order never changes.
 *
 * Unsaved edits: visited tabs stay mounted (hidden), so edits survive a
 * tab switch; switching away from a dirty tab warns first and keeps the
 * edits, and leaving the workspace with any dirty tab is blocked by the
 * usual leave dialog. Each tab keeps its own save boundary.
 */
export default function StoreWorkspacePage() {
  const { can, canTenant } = usePermissions();
  const branchCtx = useBranch();
  const [params, setParams] = useSearchParams();
  const visibleTabs = STORE_TABS.filter((t) => requirementMet(can, canTenant, t.requirement));
  // Contextual visibility: a tab the plan does not include leaves the
  // ordinary tab strip (grandfathered domain keeps its home); a
  // deep-linked / typed-search attempt still lands and explains below.
  // Unknown verdicts keep every tab.
  const navVisibility = useNavVisibility();
  const tabEntitlement: Partial<Record<StoreTabKey, Pick<NavItem, "entitlement" | "grandfatheredBy">>> = {
    online: { entitlement: "store.digital_menu" },
    look: { entitlement: "storefront.customization" },
    domain: { entitlement: "store.custom_domain", grandfatheredBy: "domains" },
    delivery: { entitlement: "ordering.delivery" },
    "tables-qr": { entitlement: "ordering.dine_in" },
    boundary: { entitlement: "ordering.dine_in" },
  };
  const ordinaryTabs = visibleTabs.filter((t) =>
    navItemInOrdinaryNav({ to: "", label: t.label, icon: undefined as never, home: "shop", ...tabEntitlement[t.key] }, navVisibility),
  );
  const requested = storeTab(params.get("tab"));
  // Landing: Branches for owners, else the first tab in final
  // order this person may ordinarily open (tables-only -> Tables,
  // delivery-only -> Delivery). Not-in-plan tabs never land.
  const landingTab =
    ordinaryTabs[0] ?? visibleTabs[0] ?? null;
  const active: StoreTabKey | null =
    requested?.key ?? (landingTab?.key ?? null);
  const activeVisible = !!active && visibleTabs.some((t) => t.key === active);

  const [visited, setVisited] = useState<StoreTabKey[]>(() => (active ? [active] : []));
  useEffect(() => {
    if (active && activeVisible)
      setVisited((v) => (v.includes(active) ? v : [...v, active]));
  }, [active, activeVisible]);

  const [dirtyTabs, setDirtyTabs] = useState<Partial<Record<StoreTabKey, boolean>>>({});
  const reportDirty = useCallback((tab: StoreTabKey, dirty: boolean) => {
    setDirtyTabs((prev) => (prev[tab] === dirty ? prev : { ...prev, [tab]: dirty }));
  }, []);
  const anyDirty = Object.values(dirtyTabs).some(Boolean);

  // Leaving the workspace with unsaved edits warns; moving between tabs
  // (same pathname, new ?tab=) never loses them, so it is not blocked.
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
      ({ currentLocation, nextLocation }) =>
        anyDirty && nextLocation.pathname !== currentLocation.pathname,
    );
  } catch {
    blocker = null;
  }

  const [pendingTab, setPendingTab] = useState<StoreTabKey | null>(null);

  // Stale ?branchId=: at one branch the editing branch is that
  // branch whatever the param says; unknown against the authorized
  // list it is dropped. The URL is replaced so tab pages reading
  // the param (delivery, tables, orders & payments) agree with the
  // scope line instead of editing a ghost branch.
  const branchOptions = branchCtx.branches.map((b) => ({ id: b.branchId, name: b.name }));
  const paramBranchId = params.get("branchId");
  const resolvedBranchId = resolveBranchIdParam(
    paramBranchId ?? branchCtx.selectedBranchId,
    branchOptions,
  );
  useEffect(() => {
    if (!paramBranchId || branchOptions.length === 0) return;
    if (paramBranchId === resolvedBranchId) return;
    const next = new URLSearchParams(params);
    if (resolvedBranchId) next.set("branchId", resolvedBranchId);
    else next.delete("branchId");
    setParams(next, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paramBranchId, resolvedBranchId, branchOptions.length]);

  if (params.get("tab") === "orders-payments")
    return <Navigate to={TAX_SETTINGS_URL} replace />;
  if (visibleTabs.length === 0) return <AccessDeniedState />;
  // Bare /app/store, unknown ?tab=, and the retired ?tab=overview
  // deep link all land on the landing tab (Branches for owners),
  // keeping other params (branchId) — never a dead end.
  if (!requested && landingTab) {
    const next = new URLSearchParams(params);
    next.set("tab", landingTab.key);
    return <Navigate to={`/app/store?${next.toString()}`} replace />;
  }

  const goToTab = (key: StoreTabKey) => {
    const next = new URLSearchParams(params);
    next.set("tab", key);
    setParams(next);
  };
  const requestTab = (key: StoreTabKey) => {
    if (key === active) return;
    if (active && dirtyTabs[active]) setPendingTab(key);
    else goToTab(key);
  };

  const renderTab = (key: StoreTabKey) => {
    const props: StoreTabPageProps = {
      embedded: true,
      onDirtyChange: (dirty) => reportDirty(key, dirty),
    };
    switch (key) {
      case "details":
        return <StorePage {...props} />;
      case "online":
        return <OnlineShopPage {...props} />;
      case "look":
        return <StorefrontThemePage {...props} />;
      case "domain":
        return <DomainsPage {...props} />;
      case "policies":
        return <CustomerPoliciesPage {...props} />;
      case "boundary":
        return <BoundaryTab {...props} />;
      case "branches":
        return <BranchesPage embedded />;
      case "delivery":
        return (
          <DeliverySettings
            embedded
            mode="all"
            initialBranchId={resolvedBranchId ?? undefined}
            onDirtyChange={props.onDirtyChange}
          />
        );
      case "tables-qr":
        return <TablesQrPage {...props} />;
      case "tax":
        return <OrdersPaymentsPage embedded mode="tax" onDirtyChange={props.onDirtyChange} />;
      case "business":
        return <BusinessTab {...props} />;
    }
  };

  const activeTab = STORE_TABS.find((t) => t.key === active);
  const editingBranchId = resolvedBranchId;
  const editingBranchName = editingBranchId
    ? branchCtx.branches.find((b) => b.branchId === editingBranchId)?.name
    : undefined;
  const scope =
    activeTab && !activeTab.wholeShop && editingBranchName
      ? `Editing branch: ${editingBranchName}`
      : (activeTab?.scope ?? "Whole shop");

  // One compact Shop tab strip (owner 2026-12-31): folder tabs on
  // desktop, app tabs on tablet/phone, logical sequence, contextual
  // absence (not-in-plan/permission tabs absent; a deep-linked
  // attempt tab stays visible so its explanation has a home).
  const shopTabs = visibleTabs.filter(
    (t) => ordinaryTabs.some((o) => o.key === t.key) || t.key === active,
  );
  const headerTitle = activeTab?.label ?? "Shop";
  const headerSubtitle =
    active === "online"
      ? "Your shop link and sharing it with customers."
      : active === "look"
        ? "Colours and layout customers see on your shop page."
        : active === "domain"
          ? "Connect a web address you own to this shop."
          : active === "policies"
            ? "Privacy, terms and other customer policies."
            : active === "delivery"
              ? "Delivery on or off, fee and areas — per branch."
              : active === "tax"
                ? "Tax, service charge and discount approval for the whole shop."
                : active === "details"
                  ? "Shop name, contacts, location and pictures — whole shop."
                  : active === "business"
                    ? "Business name, downloads and activity — whole business."
                    : active === "tables-qr"
                      ? "Tables, QR codes and table checks — per branch, plus the whole-shop QR code."
                      : active === "boundary"
                        ? "One building area for every branch, where table ordering is allowed."
                        : active === "branches"
                          ? "Open a branch to edit its details and team."
                          : "Branches, delivery, tables and shop setup.";

  return (
    <div>
      {/* Every section, Branches included, gets the same heading
          above the tabs: title + scope chip ("Editing branch:
          Main Branch" on branch sections, owner 2026-12-31). */}
      <PageHeader
        title={headerTitle}
        subtitle={headerSubtitle}
        scope={scope}
      />
      {shopTabs.length > 1 ? (
        <Tabs
          idPrefix="store"
          label="Shop sections"
          variant="app"
          overflowSheetTitle="All shop sections"
          className="mb-2"
          items={shopTabs.map((tab) => ({
            value: tab.key,
            icon: STORE_TAB_ICONS[tab.key],
            shortLabel: STORE_TAB_SHORT[tab.key],
            fact: STORE_TAB_FACT[tab.key],
            dirty: !!dirtyTabs[tab.key],
            textLabel: tab.label,
            ariaLabel: dirtyTabs[tab.key] ? `${tab.label} (unsaved changes)` : tab.label,
            label: (
              <>
                {tab.label}
                {dirtyTabs[tab.key] ? (
                  <span className="ms-1.5 text-xs font-semibold">• unsaved</span>
                ) : null}
              </>
            ),
          }))}
          value={active ?? shopTabs[0]!.key}
          onChange={requestTab}
        />
      ) : null}

      {activeVisible && (active === "branches" || !visibleTabs.some((t) => t.key === "branches")) ? (
        <Suspense fallback={null}>
          <ShopSetupStrip />
        </Suspense>
      ) : null}
      {activeVisible && active && (active === "online" || active === "tables-qr" || active === "boundary") &&
      !ordinaryTabs.some((t) => t.key === active) ? (
        <NotInPlanExplain
          title={`${activeTab?.label ?? "This"} is not in your plan`}
          body={
            active === "online"
              ? "Your plan does not include the online menu, so customers cannot browse or order from your shop link. Anything already set up here stays saved."
              : "Your plan does not include dine-in ordering at tables, so table setup, QR codes and the building area are paused. Anything already set up here stays saved."
          }
        />
      ) : null}
      {!activeVisible ? (
        <AccessDeniedState />
      ) : (
        visited
          .filter((key) => visibleTabs.some((t) => t.key === key))
          .map((key) => (
            <div
              key={key}
              role={shopTabs.length > 1 ? "tabpanel" : undefined}
              id={shopTabs.length > 1 ? `store-panel-${key}` : undefined}
              aria-labelledby={shopTabs.length > 1 ? `store-tab-${key}` : undefined}
              hidden={key !== active}
            >
              <Suspense fallback={<SkeletonPage />}>{renderTab(key)}</Suspense>
            </div>
          ))
      )}

      <ConfirmDialog
        open={pendingTab !== null}
        title="You have unsaved changes here"
        body={`Your changes in ${activeTab?.label ?? "this tab"} are not saved yet. They will stay here while you look at another tab — come back to this tab to save them. Nothing is lost.`}
        confirmLabel="Switch tab — keep my changes"
        onClose={() => setPendingTab(null)}
        onConfirm={() => {
          const key = pendingTab;
          setPendingTab(null);
          if (key) goToTab(key);
        }}
      />
      {blocker && blocker.state === "blocked" ? (
        <ConfirmDialog
          open
          title="Leave without saving?"
          body="You have changes in Shop that are not saved yet. If you leave now, they will be lost."
          confirmLabel="Yes, leave"
          destructive
          onClose={() => blocker.reset?.()}
          onConfirm={() => blocker.proceed?.()}
        />
      ) : null}
    </div>
  );
}

/** Building boundary's home (UX-025): the store-owned boundary, edited
 *  here in Shop — the branch Address tab now only points here. The shop
 *  pin is the reference centre; branch pins do not move here. */
function BoundaryTab({ onDirtyChange }: StoreTabPageProps) {
  const { canTenant } = usePermissions();
  const canManage = canTenant(PERM.storeManage);
  const store = useQuery({ queryKey: qk.store, queryFn: storeApi.getStore });
  if (store.isLoading) return <SkeletonPage />;
  if (store.isError || !store.data)
    return (
      <ErrorState message={problemMessage(store.error)} onRetry={() => void store.refetch()} />
    );
  return (
    <SectionCard
        title="Building area"
        help="The building area is one area for the whole shop, where table ordering is allowed. Delivery areas are different — each branch sets where it delivers to customers."
        helpWord
      >
      <BoundaryEditor
        canManage={canManage}
        branchLatitude={store.data.latitude ?? null}
        branchLongitude={store.data.longitude ?? null}
        onDirtyChange={onDirtyChange}
      />
    </SectionCard>
  );
}

/** Business identity's home (UX-011): the tenant/business name and
 *  status, out of the old Advanced fold, with downloads and activity. */
function BusinessTab({ onDirtyChange }: StoreTabPageProps) {
  return (
    <>
      <BusinessSettings onDirtyChange={onDirtyChange} />
      {/* Shop lifecycle's home without an Overview tab (owner
          2026-12-31): status, pause and close live with the
          business account; Start/Re-open also sits on the setup
          strip so activation is never stranded here. */}
      <Suspense fallback={<SkeletonPage />}>
        <ShopLifecycle />
      </Suspense>
    </>
  );
}
