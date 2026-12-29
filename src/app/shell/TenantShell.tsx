import { visibleRefetchInterval } from "@/lib/polling";
import { OrderAlertToasts, useOrderAlerts } from "@/lib/orderAlerts";
import { usePushForeground } from "@/lib/push/usePushForeground";
import { revokePushBindingForOtherUser } from "@/lib/push/pushClient";
import { PERM } from "@/lib/permissions";
import { Fragment, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Link, NavLink, Outlet, ScrollRestoration, useLocation, useMatches, useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Bell, ChevronLeft, ChevronRight, LayoutGrid as LayoutGridFallback, LogOut, Menu, PanelLeft, Plus, Search, Store as StoreIcon, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { getSessionTenantId } from "@/lib/auth/session";
import { useMyTenants, usePermissions, useTenantSession } from "@/lib/auth/useSession";
import { logout, switchTenant } from "@/features/auth/api";
import { ordersApi } from "@/features/orders/api";
import { qk } from "@/lib/api/queryKeys";
import { clearAllCachedData, resetAllCachedData } from "../providers";
import { CountBadge, SkeletonPage } from "@/components/ui/misc";
import { ThemeToggle } from "@/lib/theme/ThemeToggle";
import {
  activeNavGroup,
  breadcrumbFor,
  groupNavItems,
  NAV_GROUP_ICONS,
  parseCollapsedNavGroups,
  serializeCollapsedNavGroups,
  isMobileBarTabActive,
  isNavItemActive,
  mobileBarTabs,
  mobileMorePinned,
  mobileMoreRest,
  requirementMet,
  routeRequirement,
  searchNav,
  attemptNav,
  searchableNav,
  visibleNav,
  type NavItem,
} from "../nav";
import { BranchProvider, BranchSelector, useBranch } from "@/lib/branch/BranchContext";
import { shopStatusWords } from "@/lib/shopStatus";
import { isClosedBranchStatus } from "@/lib/branch/branchState";
import { AccessDeniedState, ErrorState, problemMessage } from "@/components/shared";
import { Input, Select } from "@/components/ui/input";
import { useModalBehaviour } from "@/components/ui/dialog";
import { PlanGateBanner } from "@/features/subscription/PlanGateBanner";
import { useNavVisibility } from "@/features/subscription/navVisibility";
import { SkipLink, useFocusMainOnRouteChange } from "./shared";
import { Breadcrumb } from "./Breadcrumb";
import { useLanguage } from "@/lib/i18n/language";
import { useT } from "@/lib/i18n/messages";
import { commonMessages, groupLabel, navLabel, navSearchSynonyms } from "@/lib/i18n/common";
import { LanguageSelector } from "@/lib/i18n/LanguageSelector";
import { Bidi, interpolateNodes } from "@/lib/i18n/bidi";
import { NavSearch } from "./NavSearch";


/** One nav list for sidebar, tablet drawer and phone More.
 *
 *  Collapsible groups (UX-022): in the expanded sidebar, the tablet
 *  drawer and the phone More sheet each group heading is a button —
 *  group icon + label + chevron, the whole row clickable (Settings
 *  included, no special case) — with aria-expanded/aria-controls.
 *  Collapsed state is owned/persisted by the shell per user+business
 *  and passed in; standalone use keeps it internally. Navigating into
 *  a collapsed group auto-opens it (shell effect when controlled,
 *  internal effect otherwise) so the lit screen is never hidden;
 *  manually collapsing the active group afterwards still works.
 *  Search results render with collapsible=false: a match is never
 *  hidden behind a collapsed group.
 *
 *  Icon-only rail (tablet 768–1023, or desktop collapsed): one button
 *  per group (group icon, aria-expanded) opens a labelled flyout of
 *  that group's visible items — fine-pointer hover, tap/click, or
 *  ArrowDown (which enters it; arrows move, Escape closes and returns
 *  focus). Focus alone never opens it, and the click that ends the
 *  same tap/hover gesture that opened it does not close it again —
 *  on a tablet the first tap must leave the flyout open. The flyout is
 *  portalled with fixed positioning because the nav's overflow-y-auto
 *  scroll box would clip it to the 72px rail (the old tooltip bug).
 *  Active = longest route match (no double-lighting). */
export function NavList({
  items,
  allItems,
  pathname,
  search = "",
  unreadCount,
  mode,
  collapsed = false,
  onNavigate,
  dark = false,
  collapsible = true,
  collapsedGroups,
  onToggleGroup,
  defaultCollapsedGroups,
}: {
  items: NavItem[];
  allItems: NavItem[];
  pathname: string;
  /** Query string, so tab deep links (Shop workspace) light correctly. */
  search?: string;
  unreadCount: number;
  mode: "rail" | "expanded" | "more";
  collapsed?: boolean;
  onNavigate?: () => void;
  dark?: boolean;
  /** False for search results: plain headings, every match visible. */
  collapsible?: boolean;
  /** Controlled collapsed groups (shell-persisted). Omit for internal. */
  collapsedGroups?: string[];
  onToggleGroup?: (group: string) => void;
  /** Initial collapsed groups when uncontrolled. */
  defaultCollapsedGroups?: string[];
}) {
  const { lang } = useLanguage();
  const t = useT(commonMessages);
  const uid = useId().replace(/[^a-zA-Z0-9]/g, "");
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

  const controlled = collapsedGroups !== undefined;
  const [internalCollapsed, setInternalCollapsed] = useState<string[]>(
    () => defaultCollapsedGroups ?? [],
  );
  const effectiveCollapsed = collapsedGroups ?? internalCollapsed;
  const toggleGroup = (group: string) => {
    if (controlled) onToggleGroup?.(group);
    else
      setInternalCollapsed((prev) =>
        prev.includes(group) ? prev.filter((g) => g !== group) : [...prev, group],
      );
  };
  // Active-group auto-open for uncontrolled use (the shell does the
  // same for the controlled, persisted state). Keyed on navigation
  // only, so collapsing the active group by hand is not undone.
  const latestRef = useRef({ effectiveCollapsed, items, allItems });
  latestRef.current = { effectiveCollapsed, items, allItems };
  useEffect(() => {
    if (controlled || !collapsible) return;
    const { effectiveCollapsed: groups, items: its, allItems: all } = latestRef.current;
    const active = activeNavGroup(its, all, pathname, search);
    if (active && groups.includes(active))
      setInternalCollapsed((prev) => prev.filter((g) => g !== active));
  }, [pathname, search, controlled, collapsible]);

  const [flyout, setFlyout] = useState<{ group: string; top: number; left: number } | null>(null);
  const flyoutRef = useRef<HTMLDivElement>(null);
  const triggerRefs = useRef(new Map<string, HTMLButtonElement>());
  const flyoutItemRefs = useRef<(HTMLAnchorElement | null)[]>([]);
  const closeTimer = useRef<number | undefined>(undefined);
  // A tap fires mouseEnter/focus before click: if hover opened the
  // flyout, the click ending that same gesture must not toggle it
  // shut. The suppression is consumed by that one click; the next
  // tap/click closes as usual.
  const suppressClickCloseRef = useRef(false);
  const cancelClose = () => window.clearTimeout(closeTimer.current);
  const scheduleClose = () => {
    cancelClose();
    closeTimer.current = window.setTimeout(() => setFlyout(null), 150);
  };
  const openFlyout = (group: string, el: HTMLElement, itemCount: number) => {
    cancelClose();
    const rect = el.getBoundingClientRect();
    const estimated = itemCount * 44 + 40;
    const top = Math.max(8, Math.min(rect.top, window.innerHeight - estimated - 8));
    // Rail sits at the inline-start edge: flyout opens toward the
    // content — right in LTR, left in RTL — clamped to viewport.
    const rtl = document.documentElement.dir === "rtl";
    const left = rtl
      ? Math.max(8, rect.left - 224 - 8)
      : Math.min(rect.right + 8, window.innerWidth - 224 - 8);
    setFlyout({ group, top, left });
  };
  useEffect(() => () => window.clearTimeout(closeTimer.current), []);
  // A fixed flyout must not float away from its trigger on scroll,
  // resize, or a tap/click outside it.
  useEffect(() => {
    if (!flyout) return;
    const close = () => setFlyout(null);
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (flyoutRef.current?.contains(target)) return;
      if (triggerRefs.current.get(flyout.group)?.contains(target)) return;
      close();
    };
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    document.addEventListener("pointerdown", onPointerDown);
    return () => {
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
      document.removeEventListener("pointerdown", onPointerDown);
    };
  }, [flyout]);
  useEffect(() => {
    if (!iconOnly) setFlyout(null);
  }, [iconOnly]);

  const isActive = (item: NavItem) => isNavItemActive(allItems, item, pathname, search);
  const hasBadge = (item: NavItem) =>
    (item.to === "/app/orders" || item.to === "/app/notifications") && unreadCount > 0;
  const segments = groupNavItems(items);

  const renderLink = (item: NavItem, variant: "list" | "flyout", flyoutIndex?: number) => {
    const active = isActive(item);
    const badge = hasBadge(item);
    const label = navLabel(lang, item.label);
    return (
      <Link
        key={item.to}
        ref={
          variant === "flyout"
            ? (el) => {
                flyoutItemRefs.current[flyoutIndex ?? 0] = el;
              }
            : undefined
        }
        to={item.to}
        title={iconOnly && variant === "list" ? label : undefined}
        onClick={() => {
          setFlyout(null);
          onNavigate?.();
        }}
        onMouseEnter={variant === "flyout" ? cancelClose : undefined}
        onMouseLeave={variant === "flyout" ? scheduleClose : undefined}
        onKeyDown={
          variant === "flyout"
            ? (e) => {
                const count = flyoutItemRefs.current.filter(Boolean).length;
                const idx = flyoutIndex ?? 0;
                if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                  e.preventDefault();
                  const next =
                    e.key === "ArrowDown" ? (idx + 1) % count : (idx - 1 + count) % count;
                  flyoutItemRefs.current[next]?.focus();
                } else if (e.key === "Home" || e.key === "End") {
                  e.preventDefault();
                  flyoutItemRefs.current[e.key === "Home" ? 0 : count - 1]?.focus();
                } else if (e.key === "Escape" || e.key === "Tab") {
                  e.preventDefault();
                  const group = flyout?.group;
                  setFlyout(null);
                  if (group) triggerRefs.current.get(group)?.focus();
                }
              }
            : undefined
        }
        aria-label={badge ? t("shell.unread", { label, count: unreadCount }) : label}
        aria-current={active ? "page" : undefined}
        className={cn(
          // Density (B6): 44px touch rows at/below 1023; compact 36px
          // rows only on desktop lg, where a pointer does the work.
          // The phone More sheet stays 44px at every width.
          "workspace-nav-link group relative flex min-h-touch items-center gap-2.5 rounded-control px-3 text-sm",
          iconOnly && variant === "list" && "justify-center",
          (mode === "rail" || variant === "flyout") && "lg:min-h-button",
          active
            ? dark || variant === "flyout"
              ? "is-active bg-brand font-semibold text-on-brand"
              : "is-active bg-brand-soft font-semibold text-brand-deep"
            : dark || variant === "flyout"
              ? "hover:bg-white/10"
              : "hover:bg-brand-soft/60",
        )}
      >
        <item.icon className="h-5 w-5 shrink-0" aria-hidden />
        <span className={cn("min-w-0 truncate", iconOnly && variant === "list" && "sr-only")}>{label}</span>
        {badge ? (
          iconOnly && variant === "list" ? (
            <span aria-hidden className="absolute end-1.5 top-1.5 h-2 w-2 rounded-full bg-danger" />
          ) : (
            <CountBadge count={unreadCount} className="ms-auto" />
          )
        ) : null}
      </Link>
    );
  };

  if (iconOnly) {
    const flyoutSegment = flyout ? segments.find((seg) => seg.group === flyout.group) : undefined;
    return (
      <>
        {segments.map((segment, segIdx) => {
          // Direct link when ungrouped OR reduced to a single visible item
          // (no misleading 1-item flyout on the icon rail).
          if (!segment.group || segment.items.length === 1)
            return <Fragment key={segment.group ?? `ungrouped-${segIdx}`}>{segment.items.map((i) => renderLink(i, "list"))}</Fragment>;
          const group = segment.group;
          const GroupIcon = NAV_GROUP_ICONS[group] ?? LayoutGridFallback;
          const groupActive = segment.items.some(isActive);
          const groupBadge = segment.items.some(hasBadge);
          const open = flyout?.group === group;
          return (
            <button
              key={group}
              ref={(el) => {
                if (el) triggerRefs.current.set(group, el);
                else triggerRefs.current.delete(group);
              }}
              type="button"
              aria-label={groupBadge ? t("shell.unread", { label: groupLabel(lang, group), count: unreadCount }) : groupLabel(lang, group)}
              aria-expanded={open}
              aria-haspopup="true"
              aria-controls={open ? `nav-flyout-${uid}` : undefined}
              onMouseEnter={(e) => {
                // Hover opens only for a fine pointer: a tablet tap
                // also fires mouseEnter, and opening here would let
                // the tap's own click toggle the flyout shut.
                if (
                  typeof window.matchMedia === "function" &&
                  !window.matchMedia("(hover: hover) and (pointer: fine)").matches
                )
                  return;
                suppressClickCloseRef.current = true;
                openFlyout(group, e.currentTarget, segment.items.length);
              }}
              onMouseLeave={scheduleClose}
              onClick={(e) => {
                if (open && suppressClickCloseRef.current) {
                  // Same gesture that hover-opened it: stay open.
                  suppressClickCloseRef.current = false;
                  return;
                }
                suppressClickCloseRef.current = false;
                if (open) setFlyout(null);
                else openFlyout(group, e.currentTarget, segment.items.length);
              }}
              onKeyDown={(e) => {
                if (e.key === "ArrowDown") {
                  e.preventDefault();
                  suppressClickCloseRef.current = false;
                  openFlyout(group, e.currentTarget, segment.items.length);
                  window.setTimeout(() => flyoutItemRefs.current[0]?.focus(), 0);
                } else if (e.key === "Escape") {
                  setFlyout(null);
                }
              }}
              className={cn(
                "workspace-nav-link relative flex min-h-touch w-full items-center justify-center rounded-control px-3 lg:min-h-button",
                groupActive ? "is-active bg-brand font-semibold text-on-brand" : "hover:bg-white/10",
              )}
            >
              <GroupIcon className="h-5 w-5 shrink-0" aria-hidden />
              {groupBadge ? (
                <span aria-hidden className="absolute end-1.5 top-1.5 h-2 w-2 rounded-full bg-danger" />
              ) : null}
            </button>
          );
        })}
        {flyout && flyoutSegment
          ? createPortal(
              <div
                ref={flyoutRef}
                id={`nav-flyout-${uid}`}
                data-nav-flyout
                role="group"
                aria-label={t("shell.groupMenu", { group: groupLabel(lang, flyout.group) })}
                style={{ top: flyout.top, left: flyout.left }}
                onMouseEnter={cancelClose}
                onMouseLeave={scheduleClose}
                className="workspace-sidebar fixed z-[70] max-h-[80vh] w-56 overflow-y-auto rounded-card border border-line p-1.5 shadow-pop"
              >
                <p className="flex items-center gap-2 px-3 pb-1 pt-2 text-xs font-bold uppercase tracking-wide text-muted">
                  {(() => {
                    const GroupIcon = NAV_GROUP_ICONS[flyout.group] ?? LayoutGridFallback;
                    return <GroupIcon className="h-4 w-4 shrink-0" aria-hidden />;
                  })()}
                  {groupLabel(lang, flyout.group)}
                </p>
                {flyoutSegment.items.map((item, idx) => renderLink(item, "flyout", idx))}
              </div>,
              document.body,
            )
          : null}
      </>
    );
  }

  return (
    <>
      {segments.map((segment, segIdx) => {
        // Direct link when ungrouped OR containing only a single visible item:
        // never wrap a single destination in a collapsible group header/chevron.
        if (!segment.group || segment.items.length === 1)
          return (
            <div key={segment.group ?? `ungrouped-${segIdx}`} className="space-y-0.5">
              {segment.items.map((i) => renderLink(i, "list"))}
            </div>
          );
        const group = segment.group;
        const GroupIcon = NAV_GROUP_ICONS[group] ?? LayoutGridFallback;
        const open = !collapsible || !effectiveCollapsed.includes(group);
        const groupActive = segment.items.some(isActive);
        const groupBadge = segment.items.some(hasBadge);
        const panelId = `nav-group-${uid}-${group.replace(/[^a-zA-Z0-9]/g, "")}`;
        return (
          <div key={group} className="space-y-0.5">
            {collapsible ? (
              <button
                type="button"
                aria-label={!open && groupBadge ? t("shell.groupUnread", { group: groupLabel(lang, group), count: unreadCount }) : t("shell.group", { group: groupLabel(lang, group) })}
                aria-expanded={open}
                aria-controls={panelId}
                onClick={() => toggleGroup(group)}
                className={cn(
                  "flex min-h-touch w-full items-center gap-2 rounded-control px-3 text-xs font-bold uppercase tracking-wide",
                  mode === "rail" && "lg:min-h-button",
                  groupActive && !open
                    ? dark
                      ? "text-white"
                      : "text-brand-deep"
                    : "text-muted",
                  dark ? "hover:bg-white/10" : "hover:bg-brand-soft/60",
                )}
              >
                <GroupIcon className="h-4 w-4 shrink-0" aria-hidden />
                <span className="min-w-0 truncate">{groupLabel(lang, group)}</span>
                {!open && groupBadge ? (
                  <CountBadge count={unreadCount} className="normal-case tracking-normal" />
                ) : null}
                <ChevronRight
                  className={cn("ms-auto h-4 w-4 shrink-0 transition-transform rtl:-scale-x-100", open && "rotate-90")}
                  aria-hidden
                />
              </button>
            ) : (
              <p className="flex items-center gap-2 px-3 pb-1 pt-3 text-xs font-bold uppercase tracking-wide text-muted">
                <GroupIcon className="h-4 w-4 shrink-0" aria-hidden />
                {groupLabel(lang, group)}
              </p>
            )}
            <div id={panelId} hidden={!open} className="space-y-0.5">
              {segment.items.map((i) => renderLink(i, "list"))}
            </div>
          </div>
        );
      })}
    </>
  );
}

/** Permission-aware tenant shell: the navigation renders only what
 *  GET /access/me allows (whole-business ∪ selected branch). */
export function TenantShell() {
  return (
    <BranchProvider>
      <TenantShellInner />
    </BranchProvider>
  );
}

/** Automatic bootstrap switch retries before the manual Try again. */
const BOOTSTRAP_RETRY_DELAYS_MS = [400, 1_200, 3_000];

function TenantShellInner() {
  const { lang } = useLanguage();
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
  const orderAlerts = useOrderAlerts(can(PERM.ordersView) && !!access);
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
  // More-sheet search matches labels/groups in English AND Urdu,
  // whichever interface language is showing (same as NavSearch);
  // NavList still displays the interface-language label.
  const attemptSearch = attempt.map((i) => ({
    ...i,
    synonyms: [...(i.synonyms ?? []), ...navSearchSynonyms(i.label, i.group)],
  }));
  // Phone navigation: Home / Orders / New order (centre) / Menu in the bottom bar
  // plus a labelled "More" button that opens a sheet with everything else
  // the person may open (permission-true, same rules as the sidebar).
  const barItems = mobileBarTabs(can, canTenant, navVisibility);
  const morePinned = mobileMorePinned(can, canTenant, navVisibility);
  const moreItems = mobileMoreRest(can, canTenant, navVisibility);
  const currentBusiness =
    myTenants.data?.find((t) => t.tenantId === getSessionTenantId()) ??
    myTenants.data?.find((t) => t.isDefault) ??
    myTenants.data?.[0];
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
  // Collapsed nav groups (UX-022), persisted per user+business like
  // the rail preference above — one state shared by the desktop
  // sidebar, tablet drawer and phone More, so a group collapsed on
  // one surface is collapsed on the others. Default: all open.
  const groupKey = `dk-nav-groups:${user?.id ?? ""}:${getSessionTenantId() ?? ""}`;
  const readGroups = (key: string): string[] => {
    try {
      return parseCollapsedNavGroups(window.localStorage.getItem(key));
    } catch {
      return [];
    }
  };
  const [groupState, setGroupState] = useState<{ key: string; groups: string[] }>(() => ({
    key: groupKey,
    groups: readGroups(groupKey),
  }));
  // Key-tagged: after a user/business switch this reads the new key's
  // stored groups at once, so toggle/auto-open can never write the
  // previous business's groups into the new key.
  const collapsedGroups = groupState.key === groupKey ? groupState.groups : readGroups(groupKey);
  const persistGroups = (next: string[]) => {
    setGroupState({ key: groupKey, groups: next });
    try {
      window.localStorage.setItem(groupKey, serializeCollapsedNavGroups(next));
    } catch {
      /* preference only */
    }
  };
  const autoOpenedForRef = useRef("");
  useEffect(() => {
    autoOpenedForRef.current = "";
  }, [groupKey]);
  const toggleGroup = (group: string) =>
    persistGroups(
      collapsedGroups.includes(group)
        ? collapsedGroups.filter((g) => g !== group)
        : [...collapsedGroups, group],
    );
  // Active group auto-opens on navigation (UX-022): wait until /access/me
  // finishes loading before marking the route handled, so a direct deep
  // link into a collapsed group always opens once visible nav populates.
  useEffect(() => {
    if (isLoading) return;
    const routeKey = `${location.pathname}${location.search}`;
    if (autoOpenedForRef.current === routeKey) return;
    const active = activeNavGroup(visible, visible, location.pathname, location.search);
    if (!active && !access) return;
    autoOpenedForRef.current = routeKey;
    if (active && collapsedGroups.includes(active))
      persistGroups(collapsedGroups.filter((g) => g !== active));
    // persistGroups reads the current groupKey; route + access load state are the triggers.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.pathname, location.search, collapsedGroups, visible, groupKey, isLoading, access]);
  // Drawer / More / search close on navigate (including ?tab= switches).
  useEffect(() => {
    setMenuOpen(false);
    setDrawerOpen(false);
    setMoreQuery("");
  }, [location.pathname, location.search]);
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
  const showBranch = branchCtx.branches.length > 0;
  // Plain-text form for title attributes; the rendered form below
  // bidi-isolates the branch name inside the translated sentence.
  const workingBranchLabel = branchCtx.selectedBranch
    ? `${t("shell.workingBranch")} ${branchCtx.selectedBranch.name}`
    : branchCtx.branches.length > 0
      ? t("shell.workingBranchAll")
      : null;
  const workingBranchNode = branchCtx.selectedBranch ? (
    <>
      {t("shell.workingBranch")} <Bidi>{branchCtx.selectedBranch.name}</Bidi>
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
          "workspace-sidebar sticky top-0 hidden h-screen w-[72px] shrink-0 flex-col border-e border-line bg-surface md:flex",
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
            <Bidi>{currentBusiness.tenantName}</Bidi>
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
            <NavList items={visible} allItems={visible} pathname={location.pathname} search={location.search} unreadCount={unreadCount} mode="rail" collapsed={collapsed} dark collapsedGroups={collapsedGroups} onToggleGroup={toggleGroup} />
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
          {collapsed ? <ChevronRight className="h-5 w-5 shrink-0 rtl:-scale-x-100" aria-hidden /> : <ChevronLeft className="h-5 w-5 shrink-0 rtl:-scale-x-100" aria-hidden />}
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

      {/* Tablet drawer (768–1023): full labels over the rail; closes on
          navigate, backdrop, or Escape (§16 modal behaviour). */}
      {drawerOpen ? (
        <div className="fixed inset-0 z-40 hidden md:block lg:hidden">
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
                <span className="block truncate text-sm font-bold text-brand-deep">{currentBusiness?.tenantName ? <Bidi>{currentBusiness.tenantName}</Bidi> : "Dastarkhwan"}</span>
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
              <NavList items={visible} allItems={visible} pathname={location.pathname} search={location.search} unreadCount={unreadCount} mode="expanded" dark onNavigate={() => setDrawerOpen(false)} collapsedGroups={collapsedGroups} onToggleGroup={toggleGroup} />
            )}
            <div className="px-2 pt-2">
              <LanguageSelector onDarkBar />
            </div>
            <button type="button" onClick={() => void signOut()} disabled={signingOut} aria-busy={signingOut} className="mt-2 flex min-h-touch w-full items-center gap-2.5 rounded-control border-t border-white/10 px-3 text-start text-sm hover:bg-white/10 disabled:opacity-60">
              <LogOut className="h-5 w-5 shrink-0" aria-hidden /> {signingOut ? t("shell.signingOut") : t("shell.signOut")}
            </button>
          </nav>
        </div>
      ) : null}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="workspace-topbar sticky top-0 z-30 hidden border-b border-line bg-surface md:block">
          <div className="mx-auto flex h-14 w-full max-w-7xl items-center gap-3 px-4 lg:px-6">
            <Breadcrumb pathname={location.pathname} handleGroup={handleGroup} />
            <LanguageSelector className="ms-auto hidden shrink-0 lg:inline-flex" />
            <button
              type="button"
              onClick={() => setSearchOpen(true)}
              aria-label={`${t("shell.findScreen")} (Ctrl+K)`}
              className="ms-auto flex min-h-touch items-center gap-2 rounded-control border border-line px-3 text-sm text-muted hover:bg-brand-soft lg:ms-0 lg:min-h-control"
            >
              <Search className="h-4 w-4" aria-hidden />
              <span className="hidden xl:inline">{t("shell.findScreen")}</span>
              <kbd className="hidden rounded border border-line px-1 text-caption font-normal xl:inline">Ctrl K</kbd>
            </button>
            {showBranch ? (
              <div className="w-44 shrink-0 lg:w-52">
                <BranchSelector compact />
              </div>
            ) : null}
            {can(PERM.ordersCreate) ? (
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
        <header className="sticky top-0 z-30 border-b border-line bg-surface md:hidden">
          <div className="flex h-14 items-center justify-between gap-1 px-3">
            <span className="flex min-w-0 items-center gap-2 font-bold text-brand-deep">
              <StoreIcon className="h-5 w-5 shrink-0" aria-hidden />
              <span className="truncate">{currentBusiness?.tenantName ? <Bidi>{currentBusiness.tenantName}</Bidi> : "Dastarkhwan"}</span>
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
              <ThemeToggle className="[&_span]:hidden px-2" />
              {can(PERM.ordersView) ? (
                <Link to="/app/notifications" aria-label={unreadCount > 0 ? t("shell.alertsUnread", { count: unreadCount }) : t("shell.alerts")} className="relative inline-flex min-h-touch min-w-touch items-center justify-center gap-1 rounded-control px-2 text-sm font-semibold sm:min-w-0">
                  <Bell className="h-5 w-5 shrink-0" aria-hidden />
                  <span className="hidden sm:inline">{t("shell.alerts")}</span>
                  <CountBadge count={unreadCount} />
                </Link>
              ) : null}
            </div>
          </div>
          {showBranch ? (
            <div className="flex items-center gap-2 border-t border-line px-3 py-1">
              <BranchSelector compact />
            </div>
          ) : null}
        </header>
        <main id="main" tabIndex={-1} className="workspace-main mx-auto w-full max-w-7xl flex-1 px-3 pb-[calc(5.5rem+env(safe-area-inset-bottom,0px))] pt-3 outline-none sm:px-4 md:pb-6 md:pt-4 lg:px-6">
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
                <div className="md:hidden">
                  <Breadcrumb pathname={location.pathname} handleGroup={handleGroup} />
                </div>
              ) : null}
              <PlanGateBanner />
              <Outlet />
              <OrderAlertToasts
                toasts={orderAlerts.toasts}
                dismiss={orderAlerts.dismiss}
                soundMode={orderAlerts.soundMode}
                setSound={orderAlerts.setSound}
                onOpen={(orderId, path) =>
                  navigate(path ?? `/app/orders/${orderId}`)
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
          <div className="fixed inset-0 z-40 flex flex-col justify-end md:hidden">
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
                    {currentBusiness?.tenantName ? <Bidi>{currentBusiness.tenantName}</Bidi> : "Dastarkhwan"}
                    {workingBranchLabel ? (
                      <span className="block truncate text-xs font-medium text-muted">{workingBranchNode}</span>
                    ) : null}
                  </p>
                  <div className="px-3 pb-2">
                    <LanguageSelector />
                  </div>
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
                        {interpolateNodes(t("shell.noScreenMatches"), { query: <Bidi>{moreQuery}</Bidi> })}
                      </p>
                    ) : (
                      <NavList items={searchNav(attemptSearch, moreQuery)} allItems={visible} pathname={location.pathname} search={location.search} unreadCount={unreadCount} mode="more" collapsible={false} onNavigate={() => setMenuOpen(false)} />
                    )
                  ) : (
                    <>
                      {morePinned.length > 0 ? (
                        <>
                          <p className="px-3 pb-1 pt-1 text-xs font-bold uppercase tracking-wide text-muted">{t("shell.pinned")}</p>
                          <NavList items={morePinned.map((i) => ({ ...i, group: undefined }))} allItems={visible} pathname={location.pathname} search={location.search} unreadCount={unreadCount} mode="more" onNavigate={() => setMenuOpen(false)} />
                        </>
                      ) : null}
                      <NavList items={moreItems} allItems={visible} pathname={location.pathname} search={location.search} unreadCount={unreadCount} mode="more" onNavigate={() => setMenuOpen(false)} collapsedGroups={collapsedGroups} onToggleGroup={toggleGroup} />
                    </>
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
          className="workspace-mobile-bar fixed inset-x-0 bottom-0 z-50 border-t border-line bg-surface pb-[env(safe-area-inset-bottom,0px)] md:hidden"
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
                      ? t("shell.unread", { label: navLabel(lang, item.label), count: unreadCount })
                      : navLabel(lang, item.label)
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
                        <span className="hidden sm:inline">{navLabel(lang, item.label)}</span>
                      </>
                    ) : (
                      navLabel(lang, item.label)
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

