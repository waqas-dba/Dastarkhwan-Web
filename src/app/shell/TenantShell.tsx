import { visibleRefetchInterval } from "@/lib/polling";
import { originState, readOrigin, readParentOrigin, readRestoreScroll } from "@/lib/navigation/origin";
import { OrderAlertToasts, useOrderAlerts } from "@/lib/orderAlerts";
import { usePushForeground } from "@/lib/push/usePushForeground";
import { revokePushBindingForOtherUser } from "@/lib/push/pushClient";
import { PERM } from "@/lib/permissions";
import { Fragment, useEffect, useRef, useState } from "react";
import { Link, NavLink, Outlet, ScrollRestoration, useLocation, useMatches, useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Bell, ChevronLeft, ChevronRight, Ellipsis, LogOut, Menu, PanelLeft, Plus, Search, Store as StoreIcon, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { getSessionTenantId } from "@/lib/auth/session";
import { useMyTenants, usePermissions, useTenantSession } from "@/lib/auth/useSession";
import { logout, switchTenant } from "@/features/auth/api";
import { ordersApi } from "@/features/orders/api";
import { qk } from "@/lib/api/queryKeys";
import { clearAllCachedData, resetAllCachedData } from "../providers";
import { CountBadge, SkeletonPage } from "@/components/ui/misc";
import { MoreTabsSheet, labelInName, tabCapForWidth } from "@/components/ui/tabs";
import { ThemeToggle } from "@/lib/theme/ThemeToggle";
import {
  breadcrumbFor,
  homeActions,
  homeChildren,
  homeForPath,
  isMobileBarTabActive,
  isNavItemActive,
  mobileBarTabs,
  mobileMoreNav,
  navHomeLabel,
  requirementMet,
  routeRequirement,
  searchNav,
  attemptNav,
  searchableNav,
  visibleNav,
  type NavItem,
} from "../nav";
import { BranchProvider, useBranch } from "@/lib/branch/BranchContext";
import { shopStatusWords } from "@/lib/shopStatus";
import { isClosedBranchStatus } from "@/lib/branch/branchState";
import { AccessDeniedState, ErrorState, HeaderSlotProvider, PageHeaderSlot, PreTabsSlot, TabToolsSlot, problemMessage } from "@/components/shared";
import { Input, Select } from "@/components/ui/input";
import { useModalBehaviour } from "@/components/ui/dialog";
import { PlanGateBanner } from "@/features/subscription/PlanGateBanner";
import { newOrderVisible, usePlanGate } from "@/features/subscription/gate";
import { useNavVisibility } from "@/features/subscription/navVisibility";
import { SkipLink, useFocusMainOnRouteChange } from "./shared";
import { Breadcrumb } from "./Breadcrumb";
import { useT } from "@/lib/messages/messages";
import { commonMessages } from "@/lib/messages/common";
import { NavSearch } from "./NavSearch";
import { ContextualShortcutsBar, shortcutRole } from "./contextualShortcuts";
import { subscriptionApi } from "@/features/subscription/api";
import { onboardingApi } from "@/features/onboarding/api";
import { useKitchenBoardAccess } from "@/features/subscription/kitchenAccess";


/** Flat one-level nav list (P0, owner approved 2026-12-30): the
 *  sidebar, tablet rail/drawer and phone More all render the same
 *  at-most-eight homes as direct icon+label links — no expandable
 *  groups, no flyouts, nothing hidden behind a heading. Icon-only
 *  rail (tablet 768–1023, or desktop collapsed) keeps every home a
 *  direct link with its label as title/screen-reader text; the
 *  tablet drawer gives full labels. Search results reuse the same
 *  flat rows for child destinations. Active = the home the current
 *  route belongs to (children: longest route match). */
export function NavList({
  items,
  allItems,
  pathname,
  search = "",
  unreadCount,
  homeCounts = {},
  mode,
  collapsed = false,
  onNavigate,
  dark = false,
}: {
  items: NavItem[];
  allItems: NavItem[];
  pathname: string;
  /** Query string, so tab deep links (Shop workspace) light correctly. */
  search?: string;
  unreadCount: number;
  /** Real waiting counts by home (Orders new, Kitchen waiting). */
  homeCounts?: Partial<Record<string, number>>;
  mode: "rail" | "expanded" | "more";
  collapsed?: boolean;
  onNavigate?: () => void;
  dark?: boolean;
}) {
  const t = useT(commonMessages);
  // Match the exact CSS breakpoint (index.css @media (max-width: 1023.98px))
  // so icon-only mode never drifts from Tailwind lg: during resize/zoom.
  const [belowLg, setBelowLg] = useState(() =>
    typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? window.matchMedia("(max-width: 1023.98px)").matches
      : typeof window !== "undefined"
        ? window.innerWidth < 1024
        : false,
  );
  useEffect(() => {
    if (typeof window.matchMedia !== "function") {
      const onResize = () => setBelowLg(window.innerWidth < 1024);
      window.addEventListener("resize", onResize);
      return () => window.removeEventListener("resize", onResize);
    }
    const mq = window.matchMedia("(max-width: 1023.98px)");
    const onChange = (e: MediaQueryListEvent) => setBelowLg(e.matches);
    setBelowLg(mq.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);
  const iconOnly = mode === "rail" && (collapsed || belowLg);

  const isActive = (item: NavItem) => isNavItemActive(allItems, item, pathname, search);
  const badgeCount = (item: NavItem) =>
    item.homeKey && homeCounts[item.homeKey]
      ? homeCounts[item.homeKey]!
      : (item.homeKey === "orders" || item.to === "/app/orders" || item.to === "/app/notifications")
        ? unreadCount
        : 0;
  const hasBadge = (item: NavItem) => badgeCount(item) > 0;

  return (
    <div className="space-y-0.5">
      {items.map((item, idx) => {
        const active = isActive(item);
        const badge = hasBadge(item);
        const showGroup =
          mode !== "rail" && item.group && item.group !== items[idx - 1]?.group;
        return (
          <Fragment key={`${item.homeKey ?? item.to}`}>
          {showGroup ? (
            <h3 className={cn("px-3 pb-1 pt-3 text-[11px] font-bold uppercase tracking-wide", dark ? "text-white/60" : "text-muted")}>
              {item.group}
            </h3>
          ) : null}
          <Link
            key={`${item.homeKey ?? item.to}`}
            to={item.to}
            title={iconOnly ? item.label : undefined}
            onClick={onNavigate}
            aria-label={badge ? t("shell.unread", { label: item.label, count: badgeCount(item) }) : item.label}
            aria-current={active ? "page" : undefined}
            className={cn(
              // Density (B6): 44px touch rows at/below 1023; compact 36px
              // rows only on desktop lg, where a pointer does the work.
              // The phone More sheet stays 44px at every width.
              "workspace-nav-link group relative flex min-h-touch items-center gap-2.5 rounded-control px-3 text-sm",
              iconOnly && "justify-center",
              mode === "rail" && "lg:min-h-button",
              active
                ? dark
                  ? "is-active bg-brand font-semibold text-on-brand"
                  : "is-active bg-brand-soft font-semibold text-brand-deep"
                : dark
                  ? "hover:bg-white/10"
                  : "hover:bg-brand-soft/60",
            )}
          >
            <item.icon className="h-5 w-5 shrink-0" aria-hidden />
            <span className={cn("min-w-0", iconOnly && "sr-only")}>
              <span className="block truncate">{item.label}</span>
              {(mode === "more" || mode === "expanded") && item.description ? (
                <span className={cn("block truncate text-xs font-normal", active ? "text-brand-deep/80" : "text-muted")}>
                  {item.description}
                </span>
              ) : null}
            </span>
            {badge ? (
              iconOnly ? (
                <span aria-hidden className="absolute end-1.5 top-1.5 h-2 w-2 rounded-badge bg-danger" />
              ) : (
                <CountBadge count={badgeCount(item)} className="ms-auto" />
              )
            ) : null}
          </Link>
          </Fragment>
        );
      })}
      {mode === "expanded" ? (
        <div className={cn("mx-1 mt-3 rounded-control border p-3 text-xs", dark ? "border-white/15 text-white/80" : "border-line text-muted")}>
          <b className={dark ? "text-white" : "text-ink"}>One order travels</b>
          <p className="mt-1">Separate homes are separate staff jobs — not separate order kinds. The green button moves the order to the next job.</p>
          <p className="mt-2 font-semibold">1 Answer · 2 Cook · 3 Send · 4 Table</p>
        </div>
      ) : null}
    </div>
  );
}

/** Workspace tabs (P1 + owner deep review visual levels): main
 *  navigation is icon+text (sidebar / phone bar / More); this second
 *  level is app tabs on phone (owner 2026-12-30: icon over word,
 *  one row, active tint + saffron top mark, real red count only
 *  when action is needed) and underline tabs on desktop —
 *  Foods/Extra choices/Deals/Menu/Prices and
 *  Orders/Kitchen/Delivery/Tables, each permission/entitlement-true
 *  (absent, never disabled, when not included). Import & export
 *  sits beside the Menu tabs as a visible action, not a tab
 *  (Preview is search/deep-link only; "See as customer" is the one
 *  visible customer view). New order never appears here: the shell
 *  header (tablet/desktop) or phone centre owns exactly one. No
 *  permanent workflow sentence under the tabs (necessary-text rule,
 *  2026-12-31): the tab order itself is the guidance.
 *
 *  Overlap fix (owner 2026-12-31): the tabs nav NEVER shrinks below
 *  its label width on desktop (flex-none) — the old flex-1 nav
 *  shrank under its shrink-0 tabs while the tools painted over the
 *  last tab. The tools container wraps as a unit to the next row
 *  when it cannot fit beside the tabs, and wraps inside itself
 *  (max-w-full) when it cannot fit a row alone. No overlap and no
 *  tab scrolling in any home. `inBar` = the Menu one-bar desktop
 *  layout (title + tabs + tools in one flex-wrap row owned by the
 *  shell); below lg the stacked slim rows are unchanged. */
export function HomeSubNav({
  homeLabel,
  items,
  actions = [],
  pathname,
  search = "",
  counts = {},
  inBar = false,
}: {
  homeLabel: string;
  items: NavItem[];
  actions?: NavItem[];
  pathname: string;
  search?: string;
  /** Real counts by destination; red only when action is needed. */
  counts?: Record<string, number>;
  /** Menu home: sit in the shell's one-bar row on lg (the shell
   *  owns the sticky bar there); stacked + sticky below lg. */
  inBar?: boolean;
}) {
  const navigate = useNavigate();
  const [moreOpen, setMoreOpen] = useState(false);
  const moreRef = useRef<HTMLButtonElement>(null);
  const [cap, setCap] = useState(() =>
    typeof window === "undefined" ? 8 : tabCapForWidth(window.innerWidth, items.length),
  );
  useEffect(() => {
    const onResize = () => setCap(tabCapForWidth(window.innerWidth, items.length));
    onResize();
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [items.length]);
  if (items.length < 2 && actions.length === 0) return null;
  // Fit-or-More (owner 2027-01-01): same caps/labels/order as the
  // shared Tabs; active promoted, rest in searchable More sheet.
  const overflow = items.length > cap;
  const activeItem = items.find((i) => isNavItemActive(items, i, pathname, search));
  const visibleItems = !overflow
    ? items
    : activeItem && !items.slice(0, cap).includes(activeItem)
      ? [...items.slice(0, cap - 1), activeItem]
      : items.slice(0, cap);
  const overflowItems = items.filter((i) => !visibleItems.includes(i));
  return (
    <div
      data-home-subnav
      className={cn(
        "sticky top-14 z-20 -mx-1 mb-2 bg-warm px-1 pb-1",
        // One-bar: on lg the sub-nav dissolves into the bar
        // (display:contents) so title + tabs share row 1 and the
        // pickers/tools wrap as one slim row 2 across the full
        // bar width — never squeezed beside the tabs.
        inBar && "lg:contents",
      )}
    >
      <div className={cn("flex flex-wrap items-end gap-x-3 gap-y-2", inBar && "lg:contents")}>
        <nav
          aria-label={`${homeLabel} sections`}
          className="w-full shrink-0 lg:w-auto lg:flex-none"
        >
          <ul
            className={cn(
              "flex items-end gap-1 border-b border-line",
              "max-lg:grid max-lg:gap-0 max-lg:rounded-control max-lg:border max-lg:border-line max-lg:bg-surface",
              visibleItems.length + (overflow ? 1 : 0) === 2 && "max-lg:grid-cols-2",
              visibleItems.length + (overflow ? 1 : 0) === 3 && "max-lg:grid-cols-3",
              visibleItems.length + (overflow ? 1 : 0) === 4 && "max-lg:grid-cols-4",
              visibleItems.length + (overflow ? 1 : 0) >= 5 && "max-lg:grid-cols-5",
              visibleItems.length + (overflow ? 1 : 0) === 6 && "max-lg:grid-cols-6",
              visibleItems.length + (overflow ? 1 : 0) === 7 && "max-lg:grid-cols-7",
            )}
          >
            {visibleItems.map((item) => {
              const active = isNavItemActive(items, item, pathname, search);
              const count = counts[item.to] ?? 0;
              const short = item.label === "Extra choices" ? "Extras" : item.label;
              return (
                <li key={item.to} className="shrink-0 max-lg:min-w-0">
                  <Link
                    to={item.to}
                    aria-current={active ? "page" : undefined}
                    aria-label={labelInName(count > 0 ? `${item.label}, ${count} needing attention` : item.label, short)}
                    className={cn(
                      "relative flex min-h-touch items-center justify-center gap-1.5 px-3 text-sm",
                      "max-lg:min-h-[52px] max-lg:flex-col max-lg:gap-0.5 max-lg:px-1 max-lg:text-center max-lg:text-xs max-lg:leading-tight lg:h-[40px] lg:min-h-[40px] lg:whitespace-nowrap lg:rounded-t-control lg:px-3",
                      active
                        ? "font-bold text-brand-deep max-lg:border-t-[3px] max-lg:border-t-accent max-lg:bg-brand-soft lg:-mb-px lg:border lg:border-b-0 lg:border-line lg:border-t-[3px] lg:border-t-accent lg:bg-surface"
                        : "font-medium text-muted hover:text-ink max-lg:border-t-[3px] max-lg:border-t-transparent lg:-mb-px lg:border lg:border-b-0 lg:border-transparent lg:bg-brand-soft/50 lg:hover:bg-brand-soft",
                    )}
                  >
                    <item.icon className="h-5 w-5 shrink-0 lg:h-[18px] lg:w-[18px]" aria-hidden />
                    {short === item.label ? (
                      <span>{item.label}</span>
                    ) : (
                      <>
                        <span className="max-lg:hidden" aria-hidden>{item.label}</span>
                        <span className="lg:hidden" aria-hidden>{short}</span>
                      </>
                    )}
                    {count > 0 ? (
                      <span aria-hidden className="absolute end-1 top-1 min-w-5 rounded-badge bg-danger px-1 text-center text-[11px] font-bold leading-5 text-white lg:static lg:ms-1">
                        {count}
                      </span>
                    ) : null}
                  </Link>
                </li>
              );
            })}
            {overflow ? (
              <li className="shrink-0 max-lg:min-w-0">
                <button
                  ref={moreRef}
                  type="button"
                  aria-haspopup="dialog"
                  aria-expanded={moreOpen}
                  aria-label={`More — ${homeLabel} sections, ${overflowItems.length} more`}
                  onClick={() => setMoreOpen(true)}
                  className="relative flex min-h-touch w-full items-center justify-center gap-1.5 px-3 text-sm font-medium text-muted hover:text-ink max-lg:min-h-[52px] max-lg:flex-col max-lg:gap-0.5 max-lg:border-t-[3px] max-lg:border-t-transparent max-lg:px-1 max-lg:text-center max-lg:text-xs max-lg:leading-tight lg:h-[40px] lg:min-h-[40px] lg:-mb-px lg:whitespace-nowrap lg:rounded-t-control lg:border lg:border-b-0 lg:border-transparent lg:bg-brand-soft/50 lg:px-3 lg:font-semibold lg:hover:bg-brand-soft"
                >
                  <Ellipsis className="h-5 w-5 shrink-0 lg:h-[18px] lg:w-[18px]" aria-hidden />
                  <span aria-hidden>More</span>
                </button>
              </li>
            ) : null}
          </ul>
        </nav>
        {overflow ? (
          <MoreTabsSheet
            open={moreOpen}
            onClose={() => { setMoreOpen(false); moreRef.current?.focus(); }}
            title={`${homeLabel} sections`}
            rows={overflowItems.map((i) => ({
              value: i.to,
              label: i.label,
              shortLabel: i.label === "Extra choices" ? "Extras" : undefined,
              fact: i.description,
              icon: i.icon,
              count: counts[i.to] ?? 0,
            }))}
            value={activeItem?.to ?? ""}
            onPick={(to) => {
              setMoreOpen(false);
              navigate(to);
            }}
          />
        ) : null}
        {/* Tools right end: page tools (TabTools portal) then quiet
            shell actions. Wraps as a unit under the tabs when it
            cannot fit beside them; phone = one equal-column row
            with short visible labels (full accessible names). */}
        <div
          data-subnav-tools
          className={cn(
            "flex w-full min-w-0 max-w-full flex-wrap items-center gap-1 lg:ms-auto lg:w-auto",
            inBar && "lg:min-w-0 lg:flex-[1_1_auto]",
            // Phone: Menu/Branch pickers take their own slim row
            // (data-pickers, basis-full from the page), tools share
            // one equal row under them with short labels.
            "[&>*]:max-sm:min-w-0 [&>*>*:not([data-pickers])]:max-sm:min-w-0 [&>*>*:not([data-pickers])]:max-sm:flex-1 [&>*>*:not([data-pickers])]:max-sm:justify-center [&>*>*:not([data-pickers])]:max-sm:px-1 [&>*>*:not([data-pickers])]:max-sm:text-center [&>*>*:not([data-pickers])]:max-sm:text-[13px] [&>*>*:not([data-pickers])]:max-sm:leading-tight",
          )}
        >
          <TabToolsSlot className={cn("flex min-w-0 max-w-full flex-wrap items-center gap-1 max-lg:contents", inBar && "lg:flex-1 lg:justify-end")} />
          {actions.length > 0 ? (
            <div className="flex min-w-0 max-w-full flex-wrap items-center gap-1 max-lg:contents" role="group" aria-label={`${homeLabel} actions`}>
              {actions.map((item) => {
                const active = pathname === item.to;
                const shortAction = item.label === "Import & export" ? "Import" : null;
                return (
                  <Link
                    key={item.to}
                    to={item.to}
                    aria-current={active ? "page" : undefined}
                    aria-label={shortAction ? item.label : undefined}
                    className={cn(
                      "flex min-h-touch items-center justify-center gap-1.5 rounded-control px-2.5 text-sm font-semibold max-sm:px-1 max-sm:text-[13px] max-sm:leading-tight lg:min-h-10",
                      active ? "bg-brand-soft text-brand-deep" : "text-brand hover:bg-brand-soft/60",
                    )}
                  >
                    <item.icon className="h-4 w-4 shrink-0 max-sm:hidden" aria-hidden />
                    {shortAction ? (
                      <>
                        <span className="max-sm:hidden" aria-hidden>{item.label}</span>
                        <span className="sm:hidden" aria-hidden>{shortAction}</span>
                      </>
                    ) : (
                      item.label
                    )}
                  </Link>
                );
              })}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}

/** Permission-aware tenant shell: the navigation renders only what
 *  GET /access/me allows (whole-business ∪ selected branch). */
export function TenantShell() {
  return (
    <BranchProvider>
      <HeaderSlotProvider>
        <TenantShellInner />
      </HeaderSlotProvider>
    </BranchProvider>
  );
}

/** Automatic bootstrap switch retries before the manual Try again. */
const BOOTSTRAP_RETRY_DELAYS_MS = [400, 1_200, 3_000];

function TenantShellInner() {
  const t = useT(commonMessages);
  useFocusMainOnRouteChange();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { can, canTenant, isLoading, access, isError: accessError, error: accessErr, refetch: refetchAccess } = usePermissions();
  const branchCtx = useBranch();
  const location = useLocation();

  // Session bootstrap: sign-in and silent refresh issue UNSCOPED tokens (no
  // tenant claim) by design, and every workspace API needs a tenant scope —
  // without this step a returning owner lands on a dashboard that can only
  // say "no shop yet" and a navigation with no permissions, even though they
  // have a business. Enter the default (else first) business automatically;
  // the Settings "Switch business" action remains for changing it later.
  const { isSignedIn, accessToken, user } = useTenantSession();
  const myTenants = useMyTenants();
  const switchAttemptedFor = useRef<string | null>(null);
  // A failed switch must not strand the workspace empty and silent:
  // retry automatically with backoff, then show a plain error with a
  // manual Try again (main render below). Clearing the attempt guard
  // alone never re-ran the effect — nothing it depended on changed.
  const [bootstrapFailure, setBootstrapFailure] = useState<{
    key: string;
    failures: number;
    error: unknown;
    exhausted: boolean;
  } | null>(null);
  const [bootstrapNonce, setBootstrapNonce] = useState(0);
  const bootstrapTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(bootstrapTimer.current), []);
  const bootstrapTarget =
    myTenants.data?.find((x) => x.isDefault) ?? myTenants.data?.[0];
  const bootstrapKey = bootstrapTarget?.tenantId
    ? `${user?.id ?? ""}:${bootstrapTarget.tenantId}:${accessToken ?? ""}`
    : null;
  // A new token/user/target supersedes any pending backoff retry.
  useEffect(() => {
    window.clearTimeout(bootstrapTimer.current);
  }, [bootstrapKey]);
  useEffect(() => {
    if (!isSignedIn || getSessionTenantId()) return;
    const target = bootstrapTarget;
    if (!target?.tenantId || !bootstrapKey) return;
    // Re-key the attempt guard by the CURRENT token (AUTH-FE-02): a
    // silent refresh un-scopes the token, and the guard that only
    // remembered the tenant id blocked re-scoping forever — the
    // workspace stayed unscoped until reload/re-login. A fresh
    // unscoped token is a fresh attempt; the same token only retries
    // via the backoff timer / manual Try again (nonce), never loops.
    const attemptId = `${bootstrapKey}:${bootstrapNonce}`;
    if (switchAttemptedFor.current === attemptId) return;
    switchAttemptedFor.current = attemptId;
    const failures =
      bootstrapFailure?.key === bootstrapKey ? bootstrapFailure.failures : 0;
    void switchTenant(target.tenantId)
      .then(() => {
        // A switch that answers without a tenant claim leaves the
        // workspace just as stranded: count it as a failed attempt.
        if (!getSessionTenantId()) throw new Error("switch-tenant returned an unscoped token");
        setBootstrapFailure(null);
        resetAllCachedData(queryClient);
      })
      .catch((error: unknown) => {
        const nextFailures = failures + 1;
        const exhausted = nextFailures > BOOTSTRAP_RETRY_DELAYS_MS.length;
        setBootstrapFailure({ key: bootstrapKey, failures: nextFailures, error, exhausted });
        if (!exhausted) {
          window.clearTimeout(bootstrapTimer.current);
          bootstrapTimer.current = window.setTimeout(
            () => setBootstrapNonce((n) => n + 1),
            BOOTSTRAP_RETRY_DELAYS_MS[failures],
          );
        }
      });
    // bootstrapFailure is read for the failure count of THIS key; its
    // change alone must not re-attempt (the attemptId guard stops it).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isSignedIn, accessToken, user?.id, bootstrapTarget, bootstrapKey, bootstrapNonce, queryClient]);
  const retryBootstrap = () => {
    window.clearTimeout(bootstrapTimer.current);
    setBootstrapFailure(null);
    setBootstrapNonce((n) => n + 1);
  };
  // Signed in, has a business, token not scoped yet: the workspace
  // cannot answer anything truthfully until the switch lands.
  const bootstrapPending =
    isSignedIn && !getSessionTenantId() && !!bootstrapTarget?.tenantId;
  const bootstrapExhausted =
    bootstrapPending &&
    bootstrapFailure?.key === bootstrapKey &&
    bootstrapFailure.exhausted;
  const unread = useQuery({
    queryKey: qk.unreadCount(branchCtx.selectedBranchId),
    queryFn: () => ordersApi.unreadCount(branchCtx.selectedBranchId ?? undefined),
    enabled: can(PERM.ordersView),
    refetchInterval: visibleRefetchInterval(30_000),
  });
  // Incremental order polling (~5s, cursor) + toast/beep for new orders.
  // Branch/permission scoping is server-side; targeted cache updates only.
  const orderAlerts = useOrderAlerts(
    can(PERM.ordersView) && !!access,
    // Dedupe/cursor scope: a different person, business or working
    // branch must not inherit claimed alert keys (a new order for
    // them would stay silent) or the previous scope's cursor.
    `${user?.id ?? ""}:${getSessionTenantId() ?? ""}:${branchCtx.selectedBranchId ?? ""}`,
  );
  // Foreground phone alerts join the same toast stack, deduped against
  // the poll by the shared claim registry (one toast per alert). Runs
  // for any signed-in person whose phone turned alerts on — including
  // kitchen-only staff with no order poll. No permission prompt here.
  usePushForeground("tenant", !!access, orderAlerts.addToast, {
    userId: user?.id,
    tenantId: getSessionTenantId(),
  });
  // New-session shared-device guard: retry a pending revoke (offline
  // logout) and revoke a prior person/business binding, before any
  // opt-in. Runs on sign-in and on a remembered-session reload alike;
  // a no-op when this phone's binding is already this person's.
  const pushUserId = user?.id;
  const pushTenantId = getSessionTenantId();
  useEffect(() => {
    if (!pushUserId) return;
    void revokePushBindingForOtherUser("tenant", pushUserId, pushTenantId);
  }, [pushUserId, pushTenantId]);
  // J-06: ordinary nav is entitlement-true; typed search is the
  // attempt surface (landing page explains + routes to Plan & bills).
  const navVisibility = useNavVisibility();
  const visible = visibleNav(can, canTenant, navVisibility);
  const searchable = searchableNav(can, canTenant, navVisibility);
  const attempt = attemptNav(can, canTenant);
  // More-sheet typed search is the attempt surface (same list as
  // NavSearch); searchNav matches label, group and synonyms.
  const attemptSearch = attempt;
  // Phone navigation: Home / Orders / New order (centre) / Menu in the bottom bar
  // plus a labelled "More" button that opens a sheet with everything else
  // the person may open (permission-true, same rules as the sidebar).
  const planGate = usePlanGate();
  const showNewOrder = newOrderVisible(planGate.state, can(PERM.ordersCreate));
  // No-plan: phone centre New order is absent too; the bar falls
  // back to the person's next job (Kitchen/Tables/Team/...).
  const barItems = mobileBarTabs(
    (p) => can(p) && (p !== PERM.ordersCreate || showNewOrder),
    canTenant,
    navVisibility,
  );
  const moreItems = mobileMoreNav(can, canTenant, navVisibility);
  // In-home section strip for homes whose children have no hub of
  // their own (Shop hub / Settings sections cover theirs).
  const currentHome = homeForPath(location.pathname, location.search);
  const subNavItems =
    currentHome === "orders" || currentHome === "menu" || currentHome === "reports"
      ? homeChildren(can, canTenant, navVisibility, currentHome)
      : [];
  const subNavActions =
    currentHome === "menu" && location.pathname !== "/app/menu/products"
      ? homeActions(can, canTenant, navVisibility, currentHome)
      : [];
  const currentBusiness =
    myTenants.data?.find((t) => t.tenantId === getSessionTenantId()) ??
    myTenants.data?.find((t) => t.isDefault) ??
    myTenants.data?.[0];
  // Contextual shortcuts (expert main-menu app prototype
  // 2027-01-02): one row outside the main menu, derived from real
  // waiting/setup/bill signals + role/plan/branch + active home.
  // Counts/invoices/onboarding share the Dashboard/Plan caches —
  // no second read of the same truth. Dashboard itself is exempt
  // below: Today already carries Do-now + Frequent tools (the same
  // contextual set with live badges), so the row would duplicate.
  const shortcutCounts = useQuery({
    queryKey: ["orders", "counts", branchCtx.selectedBranchId ?? "all"],
    queryFn: () => ordersApi.counts(branchCtx.selectedBranchId ?? undefined),
    enabled: can(PERM.ordersView),
    refetchInterval: visibleRefetchInterval(30_000),
    retry: false,
  });
  const shortcutInvoices = useQuery({
    queryKey: ["subscription", "invoices"],
    queryFn: subscriptionApi.invoices,
    enabled: canTenant(PERM.subscriptionView),
    retry: false,
  });
  const shortcutIsOwner = access?.isOwner === true || currentBusiness?.isOwner === true;
  const shortcutSetup = useQuery({
    queryKey: ["onboarding", "status"],
    queryFn: onboardingApi.status,
    enabled: shortcutIsOwner,
    retry: false,
  });
  const shortcutKitchen = useKitchenBoardAccess();
  const shortcutInput = {
    role: shortcutRole(shortcutIsOwner, [
      ...(access?.roles ?? []),
      ...branchCtx.branches.flatMap((b) => b.roles),
    ]),
    planBlocked: ["no-plan", "pending-payment", "suspended", "ended"].includes(planGate.state),
    kitchenNotIncluded: shortcutKitchen.notIncluded,
    waitingCount: shortcutCounts.data ? shortcutCounts.data.pendingConfirmation : null,
    setupDue:
      shortcutSetup.data?.readiness?.scope === "tenant" &&
      shortcutSetup.data.readiness.setupComplete === false,
    billDue: (shortcutInvoices.data ?? []).some(
      (i) =>
        Number(i.outstanding) > 0 &&
        (!i.dueAtUtc || new Date(i.dueAtUtc).getTime() <= Date.now() + 7 * 86_400_000),
    ),
    activeHome: currentHome,
    permissions: {
      ordersView: can(PERM.ordersView),
      catalogManage: can(PERM.catalogManage) || canTenant(PERM.catalogManage),
      storeManageTenant: canTenant(PERM.storeManage),
      branchesManage: can(PERM.branchesManage),
      paymentsConfirm: can(PERM.paymentsConfirm),
      tablesView: can(PERM.tablesView) || can(PERM.tablesManage),
      kitchenView: can(PERM.kitchenView),
      subscriptionView: canTenant(PERM.subscriptionView),
    },
  };
  const [switchError, setSwitchError] = useState<string | null>(null);
  const switchBusiness = async (tenantId: string) => {
    if (!tenantId || tenantId === currentBusiness?.tenantId) return;
    setSwitchError(null);
    try {
      await switchTenant(tenantId);
      resetAllCachedData(queryClient);
      navigate("/app", { replace: true });
    } catch {
      setSwitchError(t("shell.switchBusinessFailed"));
    }
  };
  const [menuOpen, setMenuOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [moreQuery, setMoreQuery] = useState("");
  const moreSheetRef = useRef<HTMLElement>(null);
  const drawerRef = useRef<HTMLElement>(null);
  // Desktop sidebar collapsed-to-rail preference, persisted per
  // user+business (never a token; same discipline as branchState).
  // Default expanded — icon-only is opt-in, never forced.
  const collapseKey = `dk-shell-collapsed:${user?.id ?? ""}:${getSessionTenantId() ?? ""}`;
  const [collapsed, setCollapsed] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(collapseKey) === "1";
    } catch {
      return false;
    }
  });
  useEffect(() => {
    try {
      setCollapsed(window.localStorage.getItem(collapseKey) === "1");
    } catch {
      setCollapsed(false);
    }
  }, [collapseKey]);
  const toggleCollapsed = () =>
    setCollapsed((c) => {
      try {
        window.localStorage.setItem(collapseKey, c ? "0" : "1");
      } catch {
        /* preference only */
      }
      return !c;
    });
  // Drawer / More / search close on navigate (including ?tab= switches).
  useEffect(() => {
    setMenuOpen(false);
    setDrawerOpen(false);
    setMoreQuery("");
  }, [location.pathname, location.search]);
  // NAV: contextual Back restores the origin scroll position (queue
  // filters/branch ride in the origin URL itself). Browser
  // Back/Forward keep ScrollRestoration; this covers Link Back.
  useEffect(() => {
    const y = readRestoreScroll(location.state);
    if (y === null) return;
    const restore = () => window.scrollTo(0, y);
    const raf = requestAnimationFrame(restore);
    const t = window.setTimeout(restore, 350);
    return () => { cancelAnimationFrame(raf); window.clearTimeout(t); };
  }, [location.key]); // eslint-disable-line react-hooks/exhaustive-deps
  useModalBehaviour(drawerOpen, () => setDrawerOpen(false), drawerRef);
  // Ctrl/Cmd+K opens searchable navigation from anywhere in the workspace.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setSearchOpen((o) => !o);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  let matches: ReturnType<typeof useMatches> = [];
  try {
    // eslint-disable-next-line react-hooks/rules-of-hooks -- unconditional; throws only outside a data router (tests)
    matches = useMatches();
  } catch {
    matches = [];
  }
  const handleGroup = [...matches]
    .reverse()
    .map((m) => (m.handle as { group?: string } | undefined)?.group)
    .find(Boolean);
  // B3 (UX-029): business + working-branch context is always visible,
  // on every screen — not only where the selector changes the list.
  // Plain-text form for title attributes; the rendered form below
  const workingBranchLabel = branchCtx.selectedBranch
    ? `${t("shell.workingBranch")} ${branchCtx.selectedBranch.name}`
    : branchCtx.branches.length > 0
      ? t("shell.workingBranchAll")
      : null;
  const workingBranchNode = branchCtx.selectedBranch ? (
    <>
      {t("shell.workingBranch")} {branchCtx.selectedBranch.name}
    </>
  ) : (
    workingBranchLabel
  );
  // §16 standard behaviour: scroll-lock, focus trap, Escape, focus back.
  // focusContainer (F-1): opening More must not focus its search field
  // and raise the phone keyboard over the pinned Plan & bills; the
  // sheet itself takes focus and search focuses only on tap.
  useModalBehaviour(menuOpen, () => setMenuOpen(false), moreSheetRef, false, true, true);
  // Direct-URL guard: an unassigned screen shows a plain refusal, never a
  // broken screen or raw server error. Only enforced once /access/me has
  // answered — pre-setup owners (no tenant yet) are not locked out.
  const requirement = routeRequirement(location.pathname, location.search);
  const refused = !!access && !!requirement && !requirementMet(can, canTenant, requirement);
  // D-10 + REV-E-01: a gated direct URL waits for /access/me instead
  // of mounting the page and firing queries that can only refuse.
  // "Access not answered yet" is loading even when the query is
  // disabled (pre-scope bootstrap) or was cache-cleared by the
  // re-scope — isLoading alone is false in both, which mounted the
  // page (manager saw "no store yet", never the refusal). Only a
  // signed-in person with NO business at all is exempt (pre-setup).
  // O-02: /access/me only runs once /tenants/me has answered (the
  // permissions query is keyed/enabled by the current tenant), so a
  // myTenants failure with no data leaves access forever unanswered
  // and accessError forever false — guardLoading hung on the
  // skeleton. A blocking myTenants error is a guard error with its
  // own retry, exactly like an access error. (Cached tenants data
  // does not block: access can still answer from it.)
  const myTenantsBlockingError = myTenants.isError && !myTenants.data;
  // Home is ungated, but access pending/errored there must still read
  // as loading/error — never a silently empty workspace (owner live
  // report 2026-12-18: sketches over an empty Today).
  const guardApplies = !!requirement || location.pathname === "/app";
  const guardLoading =
    guardApplies &&
    !access &&
    !accessError &&
    !myTenantsBlockingError &&
    !(myTenants.data && myTenants.data.length === 0);
  const guardError = guardApplies && !access && (accessError || myTenantsBlockingError);
  const retryGuard = async () => {
    if (myTenantsBlockingError) await myTenants.refetch();
    else await refetchAccess();
  };
  // No branch and no whole-business job: say so plainly instead of empty
  // screens. Settings stays reachable so the person can sign out.
  const noBranchAccess =
    !!access &&
    !branchCtx.isLoading &&
    !branchCtx.branchesUnavailable &&
    branchCtx.branches.length === 0 &&
    !branchCtx.hasTenantWideAccess &&
    !location.pathname.startsWith("/app/settings");
  // R-04: every branch this person works at is Closed — no operational
  // context exists (backend reports no permissions), so say so plainly
  // instead of rendering screens that can only refuse. Settings stays
  // reachable; whole-business users keep working across the business.
  const closedOnlyAccess =
    !!access &&
    !branchCtx.isLoading &&
    !branchCtx.branchesUnavailable &&
    branchCtx.branches.length > 0 &&
    branchCtx.branches.every((b) => isClosedBranchStatus(b.status)) &&
    !branchCtx.hasTenantWideAccess &&
    !location.pathname.startsWith("/app/settings");
  // One status vocabulary (UX-010), branch lifecycle only: hours are
  // not read in the shell (Active stays the plain "Open", no banner),
  // and plan-paused is already named by PlanGateBanner directly below
  // from its cached gate read — a second stacked banner would only
  // repeat it.
  const selectedWords = branchCtx.selectedBranch
    ? shopStatusWords({ status: branchCtx.selectedBranch.status, subject: "branch" })
    : null;
  const unreadCount = unread.data ?? 0;

  const signOut = async () => {
    if (signingOut) return;
    setSigningOut(true);
    let confirmed = false;
    try {
      confirmed = await logout();
    } catch {
      // D-02: sign-out must never be blocked by a pre-step failure.
      // Treat it as unconfirmed: local clear + login with the honest
      // note, and the pending-logout marker retries the server leg.
      confirmed = false;
    }
    // G-01: no cached orders/customers/billing may survive sign-out on a
    // shared device (the providers subscription is the safety net).
    clearAllCachedData(queryClient);
    // An unconfirmed server logout is surfaced on the login screen;
    // the pending-logout marker retries it instead of resurrecting.
    navigate(confirmed ? "/login" : "/login?logoutFailed=1", { replace: true });
  };

  return (
    <div className="workspace-shell flex min-h-screen bg-warm">
      <SkipLink />
      {matches.length > 0 ? <ScrollRestoration /> : null}
      <NavSearch open={searchOpen} onClose={() => setSearchOpen(false)} items={searchable} attemptItems={attempt} />
      <aside
        className={cn(
          "workspace-sidebar sticky top-0 hidden h-screen w-[72px] shrink-0 flex-col border-e border-line bg-surface sm:flex",
          collapsed ? "lg:w-[72px]" : "lg:w-64",
        )}
        aria-label={t("shell.mainMenu")}
      >
        <div className="flex items-center gap-2.5 px-3 pb-1 pt-3 lg:px-4">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-card bg-brand text-on-brand">
            <StoreIcon className="h-5 w-5" aria-hidden />
          </span>
          <span className={cn("min-w-0", collapsed ? "hidden" : "hidden lg:block")}>
            <span className="block text-base font-bold leading-tight text-brand-deep">Dastarkhwan</span>
            <span className="block text-caption font-medium tracking-wide text-muted">{t("shell.restaurantWorkspace")}</span>
          </span>
        </div>
        {currentBusiness?.tenantName ? (
          <p
            title={currentBusiness.tenantName}
            className={cn("truncate px-4 pb-1 text-sm font-semibold text-ink", collapsed ? "px-2 text-center text-xs lg:block" : "px-2 text-center text-xs lg:px-4 lg:text-start lg:text-sm")}
          >
            {currentBusiness.tenantName}
          </p>
        ) : null}
        {workingBranchLabel ? (
          <p
            title={workingBranchLabel}
            className={cn("truncate pb-1 text-muted", collapsed ? "px-2 text-center text-caption font-normal" : "px-2 text-center text-caption font-normal lg:px-4 lg:text-start lg:text-xs")}
          >
            {workingBranchNode}
          </p>
        ) : null}
        {(myTenants.data?.length ?? 0) > 1 ? (
          <div className={cn("px-2 py-1", collapsed ? "hidden" : "hidden lg:block")}>
            <label htmlFor="business-select" className="sr-only">{t("shell.business")}</label>
            <Select
              id="business-select"
              aria-label={t("shell.business")}
              value={currentBusiness?.tenantId ?? ""}
              onChange={(e) => void switchBusiness(e.target.value)}
              className="w-full"
            >
              {(myTenants.data ?? []).map((t) => (
                <option key={t.tenantId} value={t.tenantId}>{t.tenantName ?? "Business"}</option>
              ))}
            </Select>
          </div>
        ) : null}
        <nav className="flex-1 space-y-0.5 overflow-y-auto px-2 lg:space-y-px" aria-label={t("shell.workspace")}>
          {isLoading ? (
            <p className="px-3 py-2 text-sm text-muted">{t("shell.loading")}</p>
          ) : (
            <NavList items={visible} allItems={visible} pathname={location.pathname} search={location.search} unreadCount={unreadCount} homeCounts={{ orders: shortcutCounts.data?.pendingConfirmation ?? 0, kitchen: shortcutCounts.data?.confirmed ?? 0 }} mode="rail" collapsed={collapsed} dark />
          )}
        </nav>
        {/* Tablet: expand the rail into a drawer. Desktop: collapse toggle. */}
        <button
          type="button"
          onClick={() => setDrawerOpen(true)}
          aria-expanded={drawerOpen}
          aria-controls="tenant-tablet-drawer"
          aria-label={t("shell.openFullMenu")}
          title={t("shell.openFullMenu")}
          className="m-2 flex min-h-touch items-center justify-center gap-2.5 rounded-control px-3 hover:bg-white/10 lg:hidden"
        >
          <PanelLeft className="h-5 w-5 shrink-0" aria-hidden />
        </button>
        <button
          type="button"
          onClick={toggleCollapsed}
          aria-expanded={!collapsed}
          aria-label={collapsed ? t("shell.expandMenu") : t("shell.collapseMenu")}
          title={collapsed ? t("shell.expandMenu") : t("shell.collapseMenu")}
          className={cn(
            "m-2 hidden min-h-touch items-center gap-2.5 rounded-control px-3 text-sm hover:bg-white/10 lg:m-1 lg:flex lg:min-h-button",
            collapsed && "justify-center",
          )}
        >
          {collapsed ? <ChevronRight className="h-5 w-5 shrink-0" aria-hidden /> : <ChevronLeft className="h-5 w-5 shrink-0" aria-hidden />}
          <span className={collapsed ? "hidden" : "inline"}>{t("shell.collapse")}</span>
        </button>
        <ThemeToggle
          onDarkBar
          className={cn("m-2 justify-start px-3 lg:m-1 lg:min-h-button", collapsed ? "[&_span]:hidden" : "max-lg:[&_span]:hidden max-lg:justify-center")}
        />
        <button
          type="button"
          onClick={() => void signOut()}
          disabled={signingOut}
          aria-busy={signingOut}
          aria-label={t("shell.signOut")}
          title={t("shell.signOut")}
          className={cn(
            "m-2 flex min-h-touch items-center gap-2.5 rounded-control px-3 text-start hover:bg-white/10 lg:m-1 lg:min-h-button",
            collapsed ? "justify-center" : "max-lg:justify-center",
          )}
        >
          <LogOut className="h-5 w-5 shrink-0" aria-hidden />
          <span className={collapsed ? "hidden" : "hidden lg:inline"}>{signingOut ? t("shell.signingOut") : t("shell.signOut")}</span>
        </button>
      </aside>

      {/* Tablet drawer (640–1023): full labels over the rail; closes on
          navigate, backdrop, or Escape (§16 modal behaviour). */}
      {drawerOpen ? (
        <div className="fixed inset-0 z-40 hidden sm:block lg:hidden">
          <button type="button" aria-label={t("shell.closeMenu")} tabIndex={-1} onClick={() => setDrawerOpen(false)} className="absolute inset-0 cursor-default bg-ink/40" />
          <nav
            ref={drawerRef}
            id="tenant-tablet-drawer"
            role="dialog"
            aria-modal="true"
            aria-label={t("shell.mainMenu")}
            tabIndex={-1}
            className="workspace-sidebar absolute inset-y-0 start-0 flex w-64 flex-col overflow-y-auto border-e border-line px-2 py-3 shadow-pop outline-none"
          >
            <div className="flex items-center justify-between px-2 pb-2">
              <span className="min-w-0">
                <span className="block truncate text-sm font-bold text-brand-deep">{currentBusiness?.tenantName ? currentBusiness.tenantName : "Dastarkhwan"}</span>
                {workingBranchLabel ? (
                  <span className="block truncate text-xs text-muted">{workingBranchNode}</span>
                ) : null}
              </span>
              <button type="button" aria-label={t("shell.closeMenu")} onClick={() => setDrawerOpen(false)} className="flex min-h-touch min-w-touch items-center justify-center rounded-control hover:bg-white/10">
                <X className="h-5 w-5" aria-hidden />
              </button>
            </div>
            {isLoading ? (
              <p className="px-3 py-2 text-sm text-muted">{t("shell.loading")}</p>
            ) : (
              <NavList items={visible} allItems={visible} pathname={location.pathname} search={location.search} unreadCount={unreadCount} homeCounts={{ orders: shortcutCounts.data?.pendingConfirmation ?? 0, kitchen: shortcutCounts.data?.confirmed ?? 0 }} mode="expanded" dark onNavigate={() => setDrawerOpen(false)} />
            )}
            <button type="button" onClick={() => void signOut()} disabled={signingOut} aria-busy={signingOut} className="mt-2 flex min-h-touch w-full items-center gap-2.5 rounded-control border-t border-white/10 px-3 text-start text-sm hover:bg-white/10 disabled:opacity-60">
              <LogOut className="h-5 w-5 shrink-0" aria-hidden /> {signingOut ? t("shell.signingOut") : t("shell.signOut")}
            </button>
          </nav>
        </div>
      ) : null}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="workspace-topbar sticky top-0 z-30 hidden border-b border-line bg-surface sm:block">
          <div className="mx-auto flex h-14 w-full max-w-[1400px] items-center gap-3 px-4 lg:px-6">
            <Breadcrumb pathname={location.pathname} handleGroup={handleGroup} origin={readOrigin(location.state)} parentOrigin={readParentOrigin(location.state)} />
            <button
              type="button"
              onClick={() => setSearchOpen(true)}
              aria-label={`${t("shell.findScreen")} (Ctrl+K)`}
              className="flex min-h-touch shrink-0 items-center gap-2 rounded-control border border-line px-3 text-sm text-muted hover:bg-brand-soft lg:min-h-control"
            >
              <Search className="h-4 w-4" aria-hidden />
              <span className="hidden xl:inline">{t("shell.findScreen")}</span>
              <kbd className="hidden rounded border border-line px-1 text-caption font-normal xl:inline">Ctrl K</kbd>
            </button>
            {/* No branch chip/dropdown in the top header (owner
                2027-01-01): branch choice lives where it changes
                work. Find a screen left; New order + Alerts far
                right. */}
            <span aria-hidden className="flex-1" />
            {showNewOrder ? (
              <Link to="/app/orders/new" className="inline-flex min-h-touch shrink-0 items-center gap-2 rounded-control bg-brand px-3 text-sm font-semibold text-on-brand shadow-card transition hover:bg-brand-deep lg:min-h-control">
                <Plus className="h-4 w-4" aria-hidden /> {t("shell.newOrder")}
              </Link>
            ) : null}
            {can(PERM.ordersView) ? (
              <Link to="/app/notifications" aria-label={unreadCount > 0 ? t("shell.alertsUnread", { count: unreadCount }) : t("shell.alerts")} className="relative inline-flex min-h-touch shrink-0 items-center gap-2 rounded-control px-2 text-sm font-semibold text-ink hover:bg-brand-soft lg:min-h-control">
                <Bell className="h-5 w-5" aria-hidden />
                <span className="hidden lg:inline">{t("shell.alerts")}</span>
                <CountBadge count={unreadCount} />
              </Link>
            ) : null}
          </div>
        </header>
        <header className="sticky top-0 z-30 border-b border-line bg-surface sm:hidden">
          <div className="flex h-14 items-center justify-between gap-1 px-3">
            <span className="flex min-w-0 items-center gap-2 font-bold text-brand-deep">
              <StoreIcon className="h-5 w-5 shrink-0" aria-hidden />
              <span className="truncate">{currentBusiness?.tenantName ? currentBusiness.tenantName : "Dastarkhwan"}</span>
            </span>
            <div className="flex shrink-0 items-center gap-0.5">
              <button
                type="button"
                onClick={() => setSearchOpen(true)}
                aria-label={t("shell.findScreen")}
                className="flex min-h-touch min-w-touch items-center justify-center rounded-control text-ink hover:bg-brand-soft"
              >
                <Search className="h-5 w-5" aria-hidden />
              </button>
              {/* No phone-header New order: the bottom-bar centre
                  owns it on phone (exactly one visible); the header
                  button above owns tablet/desktop. */}
              {can(PERM.ordersView) ? (
                <Link to="/app/notifications" aria-label={unreadCount > 0 ? t("shell.alertsUnread", { count: unreadCount }) : t("shell.alerts")} className="relative inline-flex min-h-touch min-w-touch items-center justify-center gap-1 rounded-control px-2 text-sm font-semibold sm:min-w-0">
                  <Bell className="h-5 w-5 shrink-0" aria-hidden />
                  <span className="hidden sm:inline">{t("shell.alerts")}</span>
                  <CountBadge count={unreadCount} />
                </Link>
              ) : null}
            </div>
          </div>
        </header>
        <main id="main" tabIndex={-1} className="workspace-main mx-auto w-full max-w-[1400px] flex-1 px-3 pb-[calc(5.5rem+env(safe-area-inset-bottom,0px))] pt-3 outline-none sm:px-4 sm:pb-6 sm:pt-4 lg:px-6">
          {bootstrapExhausted && !location.pathname.startsWith("/app/settings") ? (
            <ErrorState
              message={`We could not open your business. ${problemMessage(bootstrapFailure?.error)}`}
              onRetry={retryBootstrap}
            />
          ) : bootstrapPending && !location.pathname.startsWith("/app/settings") ? (
            <SkeletonPage />
          ) : guardLoading ? (
            <SkeletonPage />
          ) : guardError ? (
            <ErrorState
              message={problemMessage(myTenantsBlockingError ? myTenants.error : accessErr)}
              onRetry={() => void retryGuard()}
            />
          ) : refused ? (
            <>
              <AccessDeniedState />
              <p className="text-center">
                <Link to="/app" className="font-semibold text-brand">{t("shell.goHome")}</Link>
              </p>
            </>
          ) : noBranchAccess ? (
            <AccessDeniedState
              title="No branch yet"
              body="You are not assigned to any branch in this business yet, so there is no work to show. Ask the owner to add you to a branch on the Team page."
              action={
                <>
                  <Link to="/app/settings" className="inline-flex min-h-touch items-center rounded-control border border-strong bg-surface px-4 text-sm font-semibold text-ink hover:bg-brand-soft lg:min-h-button">
                    {t("shell.accountSettings")}
                  </Link>
                  <button
                    type="button"
                    onClick={() => void signOut()}
                    disabled={signingOut}
                    aria-busy={signingOut}
                    className="inline-flex min-h-touch items-center rounded-control px-4 text-sm font-semibold text-ink hover:bg-brand-soft disabled:opacity-60 lg:min-h-button"
                  >
                    {signingOut ? t("shell.signingOut") : t("shell.signOut")}
                  </button>
                </>
              }
            />
          ) : closedOnlyAccess ? (
            <AccessDeniedState
              title={branchCtx.branches.length === 1 ? "This branch is closed" : "Your branches are closed"}
              body="There is no work to show here while the branch is closed. Ask the owner if you should be working at another branch."
              action={
                <Link to="/app/settings" className="inline-flex min-h-touch items-center rounded-control border border-strong bg-surface px-4 text-sm font-semibold text-ink hover:bg-brand-soft lg:min-h-button">
                  Account settings
                </Link>
              }
            />
          ) : (
            <>
              {switchError ? (
                <p className="mb-3 rounded-control border border-danger/40 bg-danger/10 px-3 py-2 text-sm font-medium text-danger" role="alert">
                  {switchError}
                </p>
              ) : null}
              {branchCtx.selectedBranch?.status &&
              selectedWords &&
              selectedWords.key !== "open-hours-unknown" ? (
                <p className="mb-4 rounded-control bg-warning/10 px-3 py-2 text-sm font-medium text-warning" role="note">
                  {branchCtx.selectedBranch.name} — {selectedWords.label}. {selectedWords.helper}
                </p>
              ) : null}
              {breadcrumbFor(location.pathname)?.parent ? (
                <div className="sm:hidden">
                  <Breadcrumb pathname={location.pathname} handleGroup={handleGroup} origin={readOrigin(location.state)} parentOrigin={readParentOrigin(location.state)} />
                </div>
              ) : null}
              {location.pathname !== "/app" ? (
                <ContextualShortcutsBar input={shortcutInput} />
              ) : null}
              <PlanGateBanner />
              {/* Exact order (owner 2027-01-01 Foods): shell header >
                  title/Live/info/See as customer > dropdowns/status
                  (PreTabs) > tabs > page Add tools > filters/groups.
                  No one-bar merge of title+tabs. */}
              <PageHeaderSlot />
              <PreTabsSlot />
              {currentHome && (subNavItems.length > 1 || subNavActions.length > 0) ? (
                <HomeSubNav
                  homeLabel={navHomeLabel(currentHome)}
                  items={subNavItems}
                  actions={subNavActions}
                  pathname={location.pathname}
                  search={location.search}
                  counts={unread.data && unread.data > 0 ? { "/app/orders": unread.data } : {}}
                />
              ) : null}
              <Outlet />
              <OrderAlertToasts
                toasts={orderAlerts.toasts}
                dismiss={orderAlerts.dismiss}
                soundMode={orderAlerts.soundMode}
                setSound={orderAlerts.setSound}
                onOpen={(orderId, path) =>
                  navigate(path ?? `/app/orders/${orderId}`, {
                    state: originState(
                      `${location.pathname}${location.search}`,
                      location.pathname.startsWith("/app/notifications") ? "Order alerts" : "Orders",
                    ),
                  })
                }
              />
            </>
          )}
        </main>

        {/* Phone "More" sheet: everything the person may open that is not in
            the bottom bar (Plan & bills for the owner, My shop, Manage employees,
            Settings…) plus Sign out. It sits below the bottom bar (z-40 vs
            z-50) so the More button stays tappable to close it. */}
        {menuOpen ? (
          <div className="fixed inset-0 z-40 flex flex-col justify-end sm:hidden">
            <button
              type="button"
              aria-label={t("shell.closeMenu")}
              tabIndex={-1}
              onClick={() => setMenuOpen(false)}
              className="flex-1 cursor-default bg-ink/40"
            />
            <nav
              ref={moreSheetRef}
              id="tenant-mobile-nav"
              role="dialog"
              aria-modal="true"
              aria-label={t("shell.more")}
              tabIndex={-1}
              className="max-h-[75vh] overflow-y-auto rounded-t-sheet border-t border-line bg-surface px-2 pb-[calc(6.5rem+env(safe-area-inset-bottom,0px))] pt-3 shadow-pop outline-none"
            >
              {isLoading ? (
                <p className="px-3 py-2 text-sm text-muted">{t("shell.loading")}</p>
              ) : (
                <>
                  <p className="truncate px-3 pb-2 text-sm font-semibold text-ink">
                    {currentBusiness?.tenantName ? currentBusiness.tenantName : "Dastarkhwan"}
                    {workingBranchLabel ? (
                      <span className="block truncate text-xs font-medium text-muted">{workingBranchNode}</span>
                    ) : null}
                  </p>
                  <div className="relative px-1 pb-2">
                    <Search className="absolute start-3 top-3 h-5 w-5 text-muted" aria-hidden />
                    <Input
                      type="search"
                      inputMode="search"
                      autoComplete="off"
                      aria-label={t("shell.findScreen")}
                      placeholder={t("shell.findScreenHint")}
                      value={moreQuery}
                      onChange={(e) => setMoreQuery(e.target.value)}
                      className="min-h-touch ps-10"
                    />
                  </div>
                  {moreQuery.trim() ? (
                    searchNav(attemptSearch, moreQuery).length === 0 ? (
                      <p className="px-3 py-3 text-sm text-muted" role="status">
                        {t("shell.noScreenMatches", { query: moreQuery })}
                      </p>
                    ) : (
                      <NavList items={searchNav(attemptSearch, moreQuery)} allItems={visible} pathname={location.pathname} search={location.search} unreadCount={unreadCount} mode="more" onNavigate={() => setMenuOpen(false)} />
                    )
                  ) : (
                    <NavList items={moreItems} allItems={visible} pathname={location.pathname} search={location.search} unreadCount={unreadCount} mode="more" onNavigate={() => setMenuOpen(false)} />
                  )}
                  <button
                    type="button"
                    onClick={() => void signOut()}
                    disabled={signingOut}
                    aria-busy={signingOut}
                    className="mt-2 flex min-h-touch w-full items-center gap-2.5 rounded-control border-t border-line px-3 text-start text-sm hover:bg-brand-soft/60 disabled:opacity-60"
                  >
                    <LogOut className="h-5 w-5 shrink-0" aria-hidden /> {signingOut ? t("shell.signingOut") : t("shell.signOut")}
                  </button>
                </>
              )}
            </nav>
          </div>
        ) : null}

        <nav
          data-keep-active
          className="workspace-mobile-bar fixed inset-x-0 bottom-0 z-50 border-t border-line bg-surface pb-[env(safe-area-inset-bottom,0px)] sm:hidden"
          aria-label={t("shell.quickMenu")}
        >
          <div className="grid" style={{ gridTemplateColumns: `repeat(${barItems.length + 1}, 1fr)` }}>
            {barItems.map((item) => {
              const isActive = isMobileBarTabActive(barItems, item, location.pathname);
              return (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.to === "/app"}
                  aria-label={
                    (item.to === "/app/orders" || item.to === "/app/notifications") && unreadCount > 0
                      ? t("shell.unread", { label: item.label, count: unreadCount })
                      : item.label
                  }
                  aria-current={isActive ? "page" : undefined}
                  className={cn(
                    "flex min-h-touchxl min-w-0 flex-col items-center justify-center gap-0.5 px-0.5 py-1 text-caption",
                    item.prominent
                      ? "font-extrabold text-white"
                      : isActive
                        ? "font-semibold text-brand-deep"
                        : "text-muted",
                  )}
                >
                  <span
                    className={cn(
                      "relative flex items-center justify-center",
                      item.prominent
                        ? "-mt-6 h-14 w-14 rounded-full border-4 border-brand-fixed bg-accent text-accent-foreground shadow-bar ring-2 ring-white/50"
                        : "h-7 w-12 rounded-control",
                      item.prominent && isActive && "ring-4 ring-white/80",
                      !item.prominent && isActive && "bg-brand-soft",
                    )}
                  >
                    <item.icon className={item.prominent ? "h-7 w-7" : "h-5 w-5"} aria-hidden />
                    {item.to === "/app/orders" || item.to === "/app/notifications" ? (
                      <CountBadge count={unreadCount} className="absolute -end-1 -top-1.5" />
                    ) : null}
                  </span>
                  <span className={cn("max-w-full truncate text-center leading-tight", item.prominent && isActive && "underline underline-offset-4")}>
                    {item.to === "/app/orders/new" ? (
                      <>
                        <span className="sm:hidden">{t("shell.new")}</span>
                        <span className="hidden sm:inline">{item.label}</span>
                      </>
                    ) : (
                      item.label
                    )}
                  </span>
                </NavLink>
              );
            })}
            <button
              type="button"
              aria-expanded={menuOpen}
              aria-controls="tenant-mobile-nav"
              onClick={() => setMenuOpen((open) => !open)}
              className={cn(
                "flex min-h-touchxl min-w-0 flex-col items-center justify-center gap-0.5 px-0.5 py-1 text-caption",
                menuOpen ? "font-semibold text-brand-deep" : "text-muted",
              )}
            >
              <span
                className={cn(
                  "flex h-7 w-12 items-center justify-center rounded-control",
                  menuOpen && "bg-brand-soft",
                )}
              >
                {menuOpen ? <X className="h-5 w-5" aria-hidden /> : <Menu className="h-5 w-5" aria-hidden />}
              </span>
              <span>{t("shell.more")}</span>
            </button>
          </div>
        </nav>
      </div>
    </div>
  );
}

