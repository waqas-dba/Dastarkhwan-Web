import { Suspense, lazy, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { HeaderSlotProvider, PageHeaderSlot, SectionCard } from "@/components/shared";
import { Link, NavLink, Navigate, Outlet, useLocation, useNavigate } from "react-router-dom";
import {
  Banknote,
  Bell,
  Building2,
  Ellipsis,
  Inbox,
  KeyRound,
  Layers,
  LayoutDashboard,
  LogOut,
  Menu,
  Settings as SettingsIcon,
  ShieldAlert,
  Users,
  X,
  type LucideIcon,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, useModalBehaviour } from "@/components/ui/dialog";
import { CountBadge, Skeleton, SlowLoadingNote } from "@/components/ui/misc";
import {
  getPlatformMustChangePassword,
  getPlatformToken,
  subscribeSession,
} from "@/lib/auth/session";
import { probePlatformSession } from "@/lib/api/client";
import { resetServerDownCircuit } from "@/lib/api/circuit";
import { SessionServerDown } from "@/app/shells";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { clearAllCachedData } from "@/app/providers";
import { cn } from "@/lib/utils";
import { countDues, countPendingPayments, getCommissionQueueCounts, getPlatformAttention, getPlatformMe, getPlatformNotificationReadState, listPendingPayments, listTenantSubscriptions, markAllPlatformNotificationsRead, markPlatformNotificationRead, platformLogout, updatePlatformProfile } from "./api";
import { buildNotifications, buildRequests, isTodayUtc, loadReadNotifications, saveReadNotifications } from "./requests";
import { Sheet } from "@/components/ui/sheet";
import { money } from "@/lib/format";
import { pendingPurposeBreakdown } from "./attention";
import {
  P,
  firstAllowedPath,
  platformRouteAllowed,
  usePlatformAccess,
  visiblePlatformNav,
} from "./platformAccess";
import { ThemeToggle } from "@/lib/theme/ThemeToggle";
import { useT } from "@/lib/messages/messages";
import { commonMessages } from "@/lib/messages/common";
import { OrderAlertToasts, useOrderAlerts } from "@/lib/orderAlerts";
import { usePushForeground } from "@/lib/push/usePushForeground";
import { revokePushBindingForOtherUser } from "@/lib/push/pushClient";
import { visibleRefetchInterval } from "@/lib/polling";
// Lazy for the same bundle reason as Settings: push code stays out of
// the customer first-load entry chunk.
const PhoneAlertsSection = lazy(() =>
  import("@/features/settings/PhoneAlertsSection").then((m) => ({
    default: m.PhoneAlertsSection,
  })),
);

// Approved icon set (owner 2026-12-30): one meaning, one icon,
// icon + plain word always. Money is banknote (manual transfer —
// never a card: no online payment), Plans is layers, Settings cog.
const ICONS: Record<string, LucideIcon> = {
  "/platform": LayoutDashboard,
  "/platform/requests": Inbox,
  "/platform/tenants": Building2,
  "/platform/plans": Layers,
  "/platform/money": Banknote,
  "/platform/access": KeyRound,
  "/platform/settings": SettingsIcon,
};

function navCls({ isActive }: { isActive: boolean }): string {
  return cn(
    "platform-nav-link relative flex shrink-0 items-center gap-2 rounded-card px-3 min-h-touch text-sm font-medium max-lg:min-h-[58px] max-lg:flex-col max-lg:justify-center max-lg:gap-0.5 max-lg:px-1 max-lg:text-center max-lg:text-[11px] lg:min-h-control",
    isActive ? "is-active" : "",
  );
}

function sheetCls({ isActive }: { isActive: boolean }): string {
  return cn(
    "platform-nav-link flex min-h-touch items-center gap-3 rounded-card px-3 text-sm font-medium lg:min-h-control",
    isActive ? "is-active" : "",
  );
}

/**
 * Platform staff shell. Guard: no in-memory platform token → one silent
 * cookie refresh (T5 remember-me: reload / browser restart must not ask
 * for credentials while dk_platform_refresh is valid), then login.
 * Permission-true (owner directive 2026-12-10): six destinations
 * (Overview / Tenants / Plans / Money / Platform access / Settings),
 * each showing only the views the signed-in member's backend
 * permissions open; a direct URL
 * outside their scope gets a plain explanation, not a broken screen.
 * Desktop (>=1024px): approved fixed sidebar preserved verbatim.
 * Tablet & mobile (<1024px): compact top bar with a Menu button opening
 * a left-side slide-over drawer styled to match the desktop rail.
 */
export default function PlatformShell() {
  const t = useT(commonMessages);
  const navigate = useNavigate();
  const location = useLocation();
  const [signingOut, setSigningOut] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const drawerRef = useRef<HTMLElement>(null);
  useModalBehaviour(menuOpen, () => setMenuOpen(false), drawerRef, true);
  useEffect(() => {
    setMenuOpen(false);
  }, [location.pathname, location.search]);
  const [profileOpen, setProfileOpen] = useState(false);
  const [profileName, setProfileName] = useState<string | null>(null);
  const [profileSaved, setProfileSaved] = useState(false);
  const me = useQuery({
    queryKey: ["platform", "auth", "me"],
    queryFn: getPlatformMe,
    enabled: profileOpen || !!getPlatformToken(),
  });
  const saveProfile = useMutation({
    mutationFn: () => updatePlatformProfile(profileName ?? me.data?.displayName ?? ""),
    onSuccess: () => {
      setProfileSaved(true);
      void queryClient.invalidateQueries({ queryKey: ["platform", "auth", "me"] });
    },
  });
  const queryClient = useQueryClient();
  const access = usePlatformAccess();
  // B9 (UX-062): waiting-work badge on Money. Permission-true and
  // cheap (count legs, never fetch-all lists). Payments/dues counts
  // are subscriptions-key-only; commission queue counts come from
  // queue-counts with EITHER money key (never overview/attention,
  // whose commission fields read 0 for subscriptions-only callers).
  // Neither key = no calls, no badge; a failed/loading leg qualifies
  // the badge (n+ / ?) rather than letting a partial sum read as the
  // complete total or rendering a wrong zero.
  const canMoney = access.isSuccess && access.can(P.subscriptionsManage);
  const canCommissionQueues =
    access.isSuccess && (canMoney || access.can(P.commissionManage));
  const pendingCount = useQuery({
    queryKey: ["platform", "payments", "pending-count"],
    queryFn: countPendingPayments,
    enabled: canMoney,
    staleTime: 30_000,
    refetchInterval: visibleRefetchInterval(30_000),
    refetchOnWindowFocus: true,
  });
  const duesCount = useQuery({
    queryKey: ["platform", "payments", "due-count"],
    queryFn: countDues,
    enabled: canMoney,
    staleTime: 30_000,
    refetchInterval: visibleRefetchInterval(30_000),
    refetchOnWindowFocus: true,
  });
  // Purpose split for the pending-payments badge leg (plan vs
  // commission, ageing included) from the attention read — shared
  // query key with Overview. Breakdown only: the badge total still
  // comes from the count legs above, so this leg loading/failing
  // never qualifies the total, it just omits the breakdown.
  const attention = useQuery({
    queryKey: ["platform", "attention"],
    queryFn: getPlatformAttention,
    enabled: canMoney,
    staleTime: 30_000,
    refetchInterval: visibleRefetchInterval(30_000),
    refetchOnWindowFocus: true,
  });
  const commissionQueues = useQuery({
    queryKey: ["platform", "commission", "queue-counts"],
    queryFn: getCommissionQueueCounts,
    enabled: canCommissionQueues,
    staleTime: 30_000,
    refetchInterval: visibleRefetchInterval(30_000),
    refetchOnWindowFocus: true,
  });
  // Requests inbox + bell (owner 2027-01-01): derived from the
  // real pending-payment and plan-change queues (shared query keys
  // with the inbox page). Read state is server-persisted per
  // platform user; the device-local copy is only a fallback cache
  // when the read-state endpoint fails, and the bell says so.
  const requestsPayments = useQuery({
    queryKey: ["platform", "payments", "pending"],
    queryFn: listPendingPayments,
    enabled: canMoney,
    staleTime: 30_000,
    refetchInterval: visibleRefetchInterval(30_000),
    refetchOnWindowFocus: true,
  });
  const requestsSubs = useQuery({
    queryKey: ["platform", "subscriptions", "plan-change-acceptance"],
    queryFn: () => listTenantSubscriptions(),
    enabled: canMoney,
    staleTime: 30_000,
    refetchInterval: visibleRefetchInterval(30_000),
    refetchOnWindowFocus: true,
  });
  const platformRequests = canMoney
    ? buildRequests(requestsPayments.data?.items ?? [], requestsSubs.data?.items ?? [])
    : [];
  const requestsNeedsCount = platformRequests.filter((r) => r.needsAction).length;
  const notifications = buildNotifications(platformRequests, (a, c) => money(a, c));
  const [bellOpen, setBellOpen] = useState(false);
  const [localRead, setLocalRead] = useState<Set<string>>(new Set());
  const [readSyncFailed, setReadSyncFailed] = useState(false);
  const meIdForRead = me.data?.id;
  useEffect(() => {
    setLocalRead(loadReadNotifications(meIdForRead));
  }, [meIdForRead]);
  const readState = useQuery({
    queryKey: ["platform", "notifications", "read-state"],
    queryFn: getPlatformNotificationReadState,
    enabled: canMoney,
    retry: false,
    staleTime: 30_000,
    refetchInterval: visibleRefetchInterval(30_000),
    refetchOnWindowFocus: true,
  });
  const serverRead = new Set(readState.data?.readKeys ?? []);
  const readNotifs = new Set([...serverRead, ...localRead]);
  // Marks made while the endpoint was unreachable (or before server
  // sync existed) are pushed up once the server answers, so the
  // fallback cache converges instead of being silently dropped.
  const pushedUpRef = useRef("");
  useEffect(() => {
    if (!readState.isSuccess) return;
    const extra = [...localRead].filter((k) => !serverRead.has(k));
    const stamp = extra.slice().sort().join(",");
    if (extra.length === 0 || pushedUpRef.current === stamp) return;
    pushedUpRef.current = stamp;
    markAllPlatformNotificationsRead(extra)
      .then(() => {
        setReadSyncFailed(false);
        void queryClient.invalidateQueries({
          queryKey: ["platform", "notifications", "read-state"],
        });
      })
      .catch(() => setReadSyncFailed(true));
    // serverRead is rebuilt each render; its content is in `stamp`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [readState.isSuccess, localRead, queryClient]);
  const unreadCount = notifications.filter((n) => !readNotifs.has(n.key)).length;
  const markRead = (keys: string[], all = false) => {
    if (keys.length === 0) return;
    setLocalRead((prev) => {
      const next = new Set([...prev, ...keys]);
      saveReadNotifications(meIdForRead, next);
      return next;
    });
    const send =
      all || keys.length > 1
        ? markAllPlatformNotificationsRead(keys)
        : markPlatformNotificationRead(keys[0]!);
    send
      .then(() => {
        setReadSyncFailed(false);
        void queryClient.invalidateQueries({
          queryKey: ["platform", "notifications", "read-state"],
        });
      })
      .catch(() => setReadSyncFailed(true));
  };
  const badgeParts = (): { n: number; title: string }[] => {
    const parts: { n: number; title: string }[] = [];
    if (canMoney && pendingCount.data != null) {
      const split = attention.data
        ? pendingPurposeBreakdown(
            attention.data.pendingPlanPayments,
            attention.data.pendingCommissionPayments,
            pendingCount.data,
          )
        : null;
      const ageingSplit = attention.data
        ? pendingPurposeBreakdown(
            attention.data.ageingPendingPlanPayments,
            attention.data.ageingPendingCommissionPayments,
            attention.data.ageingPendingPayments,
          )
        : null;
      const ageing =
        attention.data && attention.data.ageingPendingPayments > 0
          ? `; ${attention.data.ageingPendingPayments} waiting over 3 days${ageingSplit ? ` (${ageingSplit})` : ""}`
          : "";
      parts.push({
        n: pendingCount.data,
        title: `${pendingCount.data} payment(s) to review${split ? ` (${split})` : ""}${ageing}`,
      });
    }
    if (canMoney && duesCount.data != null)
      parts.push({ n: duesCount.data, title: `${duesCount.data} open due(s)` });
    if (canCommissionQueues && commissionQueues.data) {
      parts.push({
        n: commissionQueues.data.openExceptions,
        title: `${commissionQueues.data.openExceptions} order(s) waiting for a commission rate`,
      });
      parts.push({
        n: commissionQueues.data.pendingFinalStatements,
        title: `${commissionQueues.data.pendingFinalStatements} final commission bill(s) waiting`,
      });
    }
    return parts;
  };
  const badgeEl = (to: string, label: string, className = "ms-auto", decorative = false) => {
    if (to === "/platform/requests") {
      if (!canMoney || requestsNeedsCount <= 0) return null;
      return (
        <CountBadge
          count={requestsNeedsCount}
          tone="danger"
          className={className}
          ariaLabel={decorative ? undefined : `${requestsNeedsCount} requests need action`}
          title={decorative ? undefined : `${requestsNeedsCount} request(s) need action`}
        />
      );
    }
    if (to !== "/platform/money") return null;
    const parts = badgeParts();
    const n = parts.reduce((sum, part) => sum + part.n, 0);
    // P2-2: ANY leg still loading / failed (payments, dues or
    // commission — including a refetch error that kept stale data)
    // must not let the known number read as the complete total. The
    // badge shows "n+" (or "?" when the known legs are zero and a leg
    // failed) and title/aria itemise the incomplete legs. A plain
    // background refetch (no error yet) adds no qualifier, so the
    // badge does not flicker. BILL-12 P2-3: a failed leg with NO
    // known data at all (commission-only queue-counts error, or every
    // leg errored) still shows "?" — silent absence would read as
    // "nothing waiting". Initial loading with nothing known yet
    // shows no badge (it is not an error and makes no claim); the
    // badge appears once a leg lands or fails. Neither key = no
    // legs, no calls, no badge.
    const legs = [
      ...(canMoney
        ? [
            { q: pendingCount, name: "payment counts" },
            { q: duesCount, name: "due counts" },
          ]
        : []),
      ...(canCommissionQueues
        ? [{ q: commissionQueues, name: "commission counts" }]
        : []),
    ];
    const incomplete = legs.filter(({ q }) => q.isLoading || q.isError);
    const unknownOnly =
      n <= 0 && incomplete.some(({ q }) => q.isError);
    if (n <= 0 && !unknownOnly) return null;
    const detail = [
      ...parts.map((part) => part.title),
      ...incomplete.map(({ q, name }) =>
        q.isError
          ? q.data != null
            ? `${name} could not be refreshed, so the total may have changed`
            : `${name} could not be loaded, so the total may be higher`
          : `${name} are still loading, so the total may be higher`,
      ),
    ].join(" · ");
    return (
      <CountBadge
        count={n}
        tone="danger"
        className={className}
        title={decorative ? undefined : detail}
        display={unknownOnly ? "?" : incomplete.length > 0 ? `${n}+` : undefined}
        ariaLabel={decorative ? undefined :
          unknownOnly
            ? `Waiting count on ${label} is not complete (${detail})`
            : incomplete.length > 0
              ? `At least ${n} waiting on ${label} (${detail})`
              : `${n} waiting on ${label} (${detail})`
        }
      />
    );
  };
  // Reactive guard (G-02): token expiry mid-work returns to platform
  // sign-in with the destination preserved, instead of a shell of errors.
  const platformToken = useSyncExternalStore(subscribeSession, getPlatformToken);
  // Foreground phone alerts for the platform plane: same toast stack
  // as the tenant shell (no order poll here — addToast only), started
  // only for this member's own binding, and restarted in-visit when
  // alerts are turned on in My profile. The sign-in guard retries a
  // pending revoke / revokes a prior person's binding before opt-in.
  const platformAlerts = useOrderAlerts(false);
  usePushForeground("platform", !!platformToken && !!me.data?.id, platformAlerts.addToast, {
    userId: me.data?.id,
  });
  const platformUserId = me.data?.id;
  useEffect(() => {
    if (!platformToken || !platformUserId) return;
    void revokePushBindingForOtherUser("platform", platformUserId);
  }, [platformToken, platformUserId]);
  const mustChangePassword = useSyncExternalStore(
    subscribeSession,
    getPlatformMustChangePassword,
  );
  const hadToken = useRef(!!platformToken);
  if (platformToken) hadToken.current = true;
  // Guard-miss probe (AUTH-FE-01/03): in-app arrival here without a
  // token may still hold a valid platform refresh cookie (boot probe
  // only runs on load). Once-per-load/single-flight in the client,
  // suppressed after a deliberate/definitive end so mid-work expiry
  // redirects at once with its expired note.
  const [probeOutcome, setProbeOutcome] = useState<"pending" | "rejected" | "transient">(
    platformToken ? "rejected" : "pending",
  );
  const [probeAttempt, setProbeAttempt] = useState(0);
  useEffect(() => {
    if (platformToken) return;
    let cancelled = false;
    // Retry from server-down returns to loading; mid-work expiry
    // keeps its definitive outcome (immediate redirect).
    setProbeOutcome((prev) => (prev === "transient" ? "pending" : prev));
    void probePlatformSession().then((outcome) => {
      if (cancelled || outcome === "ok") return;
      setProbeOutcome(outcome);
    });
    return () => {
      cancelled = true;
    };
  }, [platformToken, probeAttempt]);

  if (!platformToken && probeOutcome === "pending") {
    return (
      <div className="platform-shell min-h-screen bg-page p-4" aria-busy="true">
        <Skeleton className="h-20 w-full" />
        <SlowLoadingNote />
      </div>
    );
  }
  // One-time password (REV-C-06): no platform shell until it is
  // changed through the tenant flow.
  if (!platformToken && mustChangePassword) {
    return <Navigate to="/login?mustChange=1" replace />;
  }
  // H2: a transient probe outcome (server unreachable) must not
  // bounce staff to the login form — plain server-down + retry;
  // only a definitive rejection redirects.
  if (!platformToken && probeOutcome === "transient") {
    return (
      <SessionServerDown
        onRetry={() => {
          resetServerDownCircuit();
          setProbeAttempt((n) => n + 1);
        }}
      />
    );
  }
  if (!platformToken) {
    const returnTo = encodeURIComponent(`${location.pathname}${location.search}`);
    const expired = hadToken.current ? "&expired=1" : "";
    return <Navigate to={`/platform/login?returnTo=${returnTo}${expired}`} replace />;
  }

  async function signOut() {
    setSigningOut(true);
    // Local sign-out always happens inside platformLogout (token,
    // hint, other tabs); the boolean says whether the server
    // confirmed, and an unconfirmed logout is surfaced on the login
    // screen while the pending marker retries it.
    const confirmed = await platformLogout().catch(() => false);
    // G-01: platform cached data must not survive sign-out.
    clearAllCachedData(queryClient);
    navigate(confirmed ? "/platform/login" : "/platform/login?logoutFailed=1", { replace: true });
  }

  const navItems = access.isSuccess ? visiblePlatformNav(access.can) : [];
  const currentLabel =
    navItems.find((i) =>
      i.end ? location.pathname === i.to : location.pathname.startsWith(i.to),
    )?.label ?? "Platform";
  const allowed =
    access.isSuccess && platformRouteAllowed(location.pathname, access.can, location.search);

  return (
    <div className="platform-shell min-h-screen bg-page sm:flex">
      <a href="#platform-main" className="sr-only focus:not-sr-only focus:fixed focus:start-3 focus:top-3 focus:z-50 focus:rounded-control focus:bg-accent focus:px-4 focus:py-2 focus:font-semibold focus:text-accent-foreground">{t("platform.skip")}</a>
      <aside className="platform-sidebar sticky top-0 hidden h-screen w-20 shrink-0 flex-col sm:flex lg:w-64" aria-label={t("platform.administration")}>
        <Link to="/platform" className="platform-brand flex items-center justify-center gap-3 px-2 py-5 lg:justify-start lg:px-5">
          <span className="platform-mark"><ShieldAlert className="h-5 w-5" aria-hidden /></span>
          <span className="hidden lg:block"><span className="block text-base font-bold leading-tight">Dastarkhwan</span><span className="block text-caption font-semibold uppercase tracking-[0.14em]">{t("platform.word")}</span></span>
        </Link>
        <div className="platform-rail-note mx-4 mb-4 hidden items-center gap-2 rounded-card px-3 py-2.5 lg:flex">
          <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden />
          <span><strong className="block text-xs">{t("platform.staffWorkspace")}</strong><span className="block text-caption font-normal">{t("platform.privilegedLogged")}</span></span>
        </div>
        <nav className="platform-rail-nav flex-1 overflow-y-auto px-3 pb-4" aria-label={t("platform.sections")}>
          <div className="flex flex-col gap-1">
            {navItems.map((item) => {
              const Icon = ICONS[item.to] ?? LayoutDashboard;
              return <NavLink key={item.to} to={item.to} end={item.end} className={navCls}><Icon className="h-5 w-5 shrink-0 lg:h-4 lg:w-4" aria-hidden /><span className="max-lg:leading-tight">{item.label}</span>{badgeEl(item.to, item.label, "ms-auto max-lg:absolute max-lg:end-1 max-lg:top-1 max-lg:ms-0")}</NavLink>;
            })}
          </div>
        </nav>
        <button type="button" onClick={() => { setProfileSaved(false); setProfileName(null); setProfileOpen(true); }} className="platform-nav-link m-2 flex min-h-[58px] flex-col items-center justify-center gap-0.5 rounded-card px-1 text-[11px] font-medium lg:hidden">
          <Users className="h-5 w-5 shrink-0" aria-hidden />
          {t("platform.myProfile")}
        </button>
        <div className="platform-rail-footer hidden px-5 py-4 text-xs lg:block">
          <button
            type="button"
            className="flex min-h-touch lg:min-h-control items-center font-semibold underline"
            onClick={() => { setProfileSaved(false); setProfileName(null); setProfileOpen(true); }}
          >
            {t("platform.myProfile")}
          </button>
          <Link to="/platform/login?setup=1" className="mb-2 flex min-h-touch lg:min-h-control items-center font-semibold underline">
            Set up my authenticator
          </Link>
          Dastarkhwan · {t("platform.internalAdministration")}
        </div>
      </aside>

      <div className="platform-main min-w-0 flex-1">
        <header className="platform-topbar sticky top-0 z-30">
          <div className="mx-auto flex min-h-[68px] max-w-[1400px] items-center justify-between gap-2 px-3 sm:gap-3 sm:px-6">
            <div className="flex min-w-0 items-center gap-2">
              <Button
                variant="outline"
                className="min-h-touch shrink-0 px-2.5 sm:hidden"
                aria-haspopup="dialog"
                aria-expanded={menuOpen}
                aria-controls="platform-mobile-drawer"
                onClick={() => setMenuOpen(true)}
              >
                <Menu className="h-4 w-4 shrink-0" aria-hidden />
                <span className="max-[359px]:sr-only">{t("platform.menu")}</span>
              </Button>
              <div className="min-w-0">
                <p className="hidden text-caption font-bold uppercase tracking-[0.17em] sm:block">Dastarkhwan / Platform</p>
                <p className="truncate text-sm font-semibold">
                  <span className="sm:hidden">{currentLabel}</span>
                  <span className="hidden sm:inline">{t("platform.internalAdministration")}</span>
                </p>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
              {access.roles.length > 0 ? <span className="platform-role-pill hidden max-w-40 truncate sm:inline-flex lg:max-w-none">{access.roles.map((role, i) => (<span key={role}>{i > 0 ? " · " : ""}{role}</span>))}</span> : null}
              {canMoney ? (
                <>
                  <Button
                    variant="outline"
                    className="relative min-h-touch max-sm:px-2.5 lg:min-h-control"
                    aria-label={requestsNeedsCount > 0 ? `Requests, ${requestsNeedsCount} need action` : "Requests"}
                    onClick={() => navigate("/platform/requests")}
                  >
                    <Inbox className="h-[18px] w-[18px] shrink-0" aria-hidden />
                    <span className="max-lg:sr-only" aria-hidden>Requests</span>
                    {requestsNeedsCount > 0 ? (
                      <span aria-hidden className="absolute -end-1 -top-1 min-w-5 rounded-badge bg-danger px-1 text-center text-[11px] font-bold leading-5 text-white">
                        {requestsNeedsCount}
                      </span>
                    ) : null}
                  </Button>
                  <Button
                    variant="outline"
                    className="relative min-h-touch px-2.5 lg:min-h-control"
                    aria-label={unreadCount > 0 ? `Notifications, ${unreadCount} unread` : "Notifications"}
                    aria-haspopup="dialog"
                    aria-expanded={bellOpen}
                    onClick={() => setBellOpen(true)}
                  >
                    <Bell className="h-[18px] w-[18px] shrink-0" aria-hidden />
                    {unreadCount > 0 ? (
                      <span aria-hidden className="absolute -end-1 -top-1 min-w-5 rounded-badge bg-danger px-1 text-center text-[11px] font-bold leading-5 text-white">
                        {unreadCount}
                      </span>
                    ) : null}
                  </Button>
                </>
              ) : null}
              <ThemeToggle className="max-sm:px-2.5 max-sm:[&_span]:hidden" />
              <Button variant="outline" className="platform-signout min-h-touch max-sm:px-2.5 lg:min-h-control" aria-label={t("shell.signOut")} onClick={signOut} disabled={signingOut}>
                <LogOut className="h-4 w-4 shrink-0" aria-hidden />
                <span className="max-sm:sr-only">{signingOut ? t("shell.signingOut") : t("shell.signOut")}</span>
              </Button>
            </div>
          </div>
        </header>
        {menuOpen ? (
          <div className="fixed inset-0 z-[60] sm:hidden">
            <button
              type="button"
              aria-label={t("platform.closeMenu")}
              tabIndex={-1}
              onClick={() => setMenuOpen(false)}
              className="absolute inset-0 cursor-default bg-black/50"
            />
            <nav
              ref={drawerRef}
              id="platform-mobile-drawer"
              role="dialog"
              aria-modal="true"
              aria-label={t("platform.menu")}
              tabIndex={-1}
              className="platform-sidebar absolute inset-y-0 start-0 flex w-72 max-w-[85vw] flex-col overflow-y-auto shadow-pop outline-none"
            >
              <div className="platform-brand flex items-center justify-between gap-2 px-4 py-4">
                <Link to="/platform" onClick={() => setMenuOpen(false)} className="flex min-w-0 items-center gap-3">
                  <span className="platform-mark shrink-0"><ShieldAlert className="h-5 w-5" aria-hidden /></span>
                  <span className="min-w-0">
                    <span className="block truncate text-base font-bold leading-tight">Dastarkhwan</span>
                    <span className="block text-caption font-semibold uppercase tracking-[0.14em]">{t("platform.word")}</span>
                  </span>
                </Link>
                <button
                  type="button"
                  data-dialog-close
                  aria-label={t("shell.closeMenu")}
                  onClick={() => setMenuOpen(false)}
                  className="flex min-h-touch min-w-touch shrink-0 items-center justify-center rounded-control text-[#e7f0eb] hover:bg-white/10"
                >
                  <X className="h-5 w-5" aria-hidden />
                </button>
              </div>
              <div className="platform-rail-note mx-4 my-3 flex items-center gap-2 rounded-card px-3 py-2.5">
                <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden />
                <span><strong className="block text-xs">{t("platform.staffWorkspace")}</strong><span className="block text-caption font-normal">{t("platform.privilegedLogged")}</span></span>
              </div>
              <div className="flex flex-1 flex-col gap-1 px-3 pb-4">
                {navItems.map((item) => {
                  const Icon = ICONS[item.to] ?? LayoutDashboard;
                  return (
                    <NavLink
                      key={item.to}
                      to={item.to}
                      end={item.end}
                      className={sheetCls}
                      onClick={() => setMenuOpen(false)}
                    >
                      <Icon className="h-5 w-5 shrink-0" aria-hidden />
                      <span className="min-w-0 truncate">{item.label}</span>
                      {badgeEl(item.to, item.label)}
                    </NavLink>
                  );
                })}
              </div>
              <div className="platform-rail-footer border-t border-white/10 px-4 py-4 pb-[max(1rem,env(safe-area-inset-bottom))] text-xs">
                {access.roles.length > 0 ? (
                  <p className="mb-2 truncate text-caption font-normal text-[#a8b5ad]">{t("platform.signedInAs", { roles: access.roles.join(" · ") })}</p>
                ) : null}
                <button
                  type="button"
                  className="platform-nav-link flex min-h-touch w-full items-center gap-3 rounded-card px-2 text-start text-sm font-medium"
                  onClick={() => {
                    setMenuOpen(false);
                    setProfileSaved(false);
                    setProfileName(null);
                    setProfileOpen(true);
                  }}
                >
                  <Users className="h-4 w-4 shrink-0" aria-hidden />
                  {t("platform.myProfile")}
                </button>
                <Link
                  to="/platform/login?setup=1"
                  className="platform-nav-link flex min-h-touch items-center gap-3 rounded-card px-2 text-sm font-medium"
                  onClick={() => setMenuOpen(false)}
                >
                  <KeyRound className="h-4 w-4 shrink-0" aria-hidden />
                  Set up my authenticator
                </Link>
                <button
                  type="button"
                  className="platform-nav-link mt-1 flex min-h-touch w-full items-center gap-3 rounded-card px-2 text-start text-sm font-medium disabled:opacity-60"
                  disabled={signingOut}
                  onClick={() => {
                    setMenuOpen(false);
                    void signOut();
                  }}
                >
                  <LogOut className="h-4 w-4 shrink-0" aria-hidden />
                  {signingOut ? t("shell.signingOut") : t("shell.signOut")}
                </button>
              </div>
            </nav>
          </div>
        ) : null}
        <Dialog open={profileOpen} onClose={() => setProfileOpen(false)} title={t("platform.myProfile")}>
          {me.isLoading ? (
            <Skeleton className="h-24 w-full" />
          ) : me.isError || !me.data ? (
            <div className="space-y-3">
              <p className="text-sm text-ink" role="alert">Your profile could not be loaded.</p>
              <Button variant="outline" onClick={() => void me.refetch()}>{t("common.tryAgain")}</Button>
            </div>
          ) : (
            <>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                setProfileSaved(false);
                saveProfile.mutate();
              }}
              className="space-y-3"
            >
              <div className="text-sm">
                <p><span className="text-muted">Email:</span> <span className="font-medium">{me.data.email}</span></p>
                {me.data.mobile ? (
                  <p><span className="text-muted">Mobile:</span> <span className="font-medium">{me.data.mobile}</span></p>
                ) : null}
                <p className="text-muted">Email and mobile cannot be changed here.</p>
              </div>
              <label className="block text-sm font-medium text-ink" htmlFor="platform-profile-name">
                Display name
                <input
                  id="platform-profile-name"
                  className="mt-1 min-h-touch lg:min-h-control w-full rounded-control border border-strong bg-surface px-3 text-base text-ink"
                  maxLength={200}
                  value={profileName ?? me.data.displayName ?? ""}
                  onChange={(e) => setProfileName(e.target.value)}
                />
              </label>
              {profileSaved ? (
                <p className="text-sm font-medium text-brand-deep" role="status">Profile saved.</p>
              ) : null}
              {saveProfile.isError ? (
                <p className="text-sm font-medium text-danger" role="alert">
                  Profile could not be saved. Try again.
                </p>
              ) : null}
              <Button type="submit" className="w-full" disabled={saveProfile.isPending}>
                {saveProfile.isPending ? "Saving…" : "Save profile"}
              </Button>
            </form>
            {/* Phone alerts live in My profile — the existing platform
                account-settings home; no new navigation. Platform
                alerts have no plan entitlement; the flag/config gates
                are stated by the card itself. */}
            <div className="mt-4">
              <Suspense
                fallback={
                  <SectionCard ariaLabel="Alerts on this phone" className="mb-6">
                    <h2 className="mb-1 text-base font-semibold">Alerts on this phone</h2>
                    <p className="text-sm text-muted" role="status">
                      Checking phone alerts…
                    </p>
                  </SectionCard>
                }
              >
                <PhoneAlertsSection plane="platform" userId={me.data.id} />
              </Suspense>
            </div>
            </>
          )}
        </Dialog>

        <main id="platform-main" tabIndex={-1} className="platform-content mx-auto min-w-0 max-w-[1400px] flex-1 px-4 py-4 pb-[calc(5.5rem+env(safe-area-inset-bottom,0px))] outline-none sm:px-6 sm:pb-6 lg:py-5">
          <HeaderSlotProvider>
          <PageHeaderSlot />
          {access.isLoading ? (
            <div className="space-y-3" role="status" aria-label="Loading your access">
              <Skeleton className="h-10 w-64" />
              <Skeleton className="h-24 w-full" />
            </div>
          ) : access.isError ? (
            <SectionCard variant="stat" className="text-center mb-0">
              <p className="text-base font-medium text-ink">We could not load your platform access.</p>
              <p className="mt-1 text-sm text-muted">
                Nothing is shown until we know what your role may open. Check your connection and try again.
              </p>
              <Button className="mt-4 min-h-touch lg:min-h-control" onClick={() => void access.refetch()}>
                Try again
              </Button>
            </SectionCard>
          ) : !access.data?.isMember ? (
            <SectionCard variant="stat" className="text-center mb-0">
              <p className="text-base font-medium text-ink">This account is not a platform member.</p>
              <p className="mt-1 text-sm text-muted">
                Ask a platform administrator to add you under Platform access, then sign in again.
              </p>
            </SectionCard>
          ) : !allowed ? (
            <SectionCard variant="stat" className="text-center mb-0">
              <p className="text-base font-medium text-ink">This screen is not part of your role.</p>
              <p className="mt-1 text-sm text-muted">
                Your role ({access.roles.length > 0 ? access.roles.map((role, i) => (<span key={role}>{i > 0 ? ", " : ""}{role}</span>)) : "no role yet"}) does not include it. If you need it,
                ask a platform administrator to change your role.
              </p>
              <Button className="mt-4 min-h-touch lg:min-h-control" onClick={() => navigate(firstAllowedPath(access.can))}>
                Go to my work
              </Button>
            </SectionCard>
          ) : (
            <Outlet />
          )}
          </HeaderSlotProvider>
        </main>
      </div>
      {/* Phone (<640): mobile-app bottom navigation — first four
          sections + More (drawer holds the rest, profile, sign out).
          Tablet (640–1023) uses the touch rail above; desktop the
          full sidebar. Same labels, order and counts. */}
      <nav aria-label={t("platform.sections")} className="platform-mobile-nav fixed inset-x-0 bottom-0 z-50 border-t border-white/10 pb-[env(safe-area-inset-bottom,0px)] sm:hidden">
        <ul className="grid" style={{ gridTemplateColumns: `repeat(${Math.min(navItems.length, 4) + (navItems.length > 4 ? 1 : 0)}, minmax(0,1fr))` }}>
          {navItems.slice(0, 4).map((item) => {
            const Icon = ICONS[item.to] ?? LayoutDashboard;
            return (
              <li key={item.to} className="min-w-0">
                <NavLink to={item.to} end={item.end} className={({ isActive }) => cn("platform-mobile-link relative flex min-h-[58px] flex-col items-center justify-center gap-0.5 px-1 text-[11px] font-medium", isActive ? "is-active" : "")}>
                  <Icon className="h-5 w-5 shrink-0" aria-hidden />
                  <span className="max-w-full truncate">{item.label}</span>
                  <span aria-hidden>{badgeEl(item.to, item.label, "absolute end-1 top-1", true)}</span>
                </NavLink>
              </li>
            );
          })}
          {navItems.length > 4 ? (
            <li className="min-w-0">
              <button type="button" aria-haspopup="dialog" aria-expanded={menuOpen} aria-controls="platform-mobile-drawer" onClick={() => setMenuOpen(true)} className="platform-mobile-link flex min-h-[58px] w-full flex-col items-center justify-center gap-0.5 px-1 text-[11px] font-medium">
                <Ellipsis className="h-5 w-5 shrink-0" aria-hidden />
                More
              </button>
            </li>
          ) : null}
        </ul>
      </nav>
      {canMoney ? (
        <Sheet open={bellOpen} onClose={() => setBellOpen(false)} title="Notifications" initialFocusContainer>
          <div className="mb-2 flex items-center justify-between gap-2">
            <p className="text-sm text-muted">
              {unreadCount > 0 ? `${unreadCount} unread` : "All read"} ·{" "}
              {readState.isError || readSyncFailed
                ? "read marks could not sync — saved on this device only"
                : readState.isLoading
                  ? "checking read marks…"
                  : "read marks sync across your devices"}
            </p>
            {unreadCount > 0 ? (
              <Button
                variant="outline"
                size="sm"
                onClick={() =>
                  markRead(
                    notifications.filter((n) => !readNotifs.has(n.key)).map((n) => n.key),
                    true,
                  )
                }
              >
                Mark all read
              </Button>
            ) : null}
          </div>
          {notifications.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted">
              No notifications. New plan and payment requests will appear here.
            </p>
          ) : (
            (["Today", "Earlier"] as const).map((group) => {
              const rows = notifications.filter((n) =>
                group === "Today" ? isTodayUtc(n.atUtc) : !isTodayUtc(n.atUtc),
              );
              if (rows.length === 0) return null;
              return (
                <section key={group} aria-label={`${group} notifications`} className="mb-3">
                  <h3 className="mb-1 text-xs font-bold uppercase tracking-wide text-muted">{group}</h3>
                  <ul className="overflow-hidden rounded-card border border-line bg-surface">
                    {rows.map((n) => {
                      const unread = !readNotifs.has(n.key);
                      return (
                        <li key={n.key} className="border-b border-line/60 last:border-b-0">
                          <button
                            type="button"
                            onClick={() => {
                              markRead([n.key]);
                              setBellOpen(false);
                              navigate(`/platform/requests?request=${encodeURIComponent(n.requestKey)}`);
                            }}
                            className={`flex min-h-[56px] w-full items-center gap-2.5 px-3 py-2 text-start hover:bg-warm/70 ${unread ? "bg-brand-soft/50" : ""}`}
                          >
                            <span aria-hidden className={`h-2 w-2 shrink-0 rounded-full ${unread ? "bg-danger" : "bg-line"}`} />
                            <span className="min-w-0 flex-1">
                              <span className={`block text-[15px] text-ink ${unread ? "font-bold" : "font-medium"}`}>
                                {n.title}
                                {n.overdue ? <span className="ms-2 text-xs font-bold text-danger">Overdue</span> : null}
                              </span>
                              <span className="block truncate text-[12.5px] text-muted">{n.body}</span>
                            </span>
                            {unread ? <span className="sr-only">Unread</span> : null}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              );
            })
          )}
        </Sheet>
      ) : null}
      <OrderAlertToasts
        toasts={platformAlerts.toasts}
        dismiss={platformAlerts.dismiss}
        soundMode={platformAlerts.soundMode}
        setSound={platformAlerts.setSound}
        onOpen={(_orderId, path) => navigate(path ?? "/platform")}
      />
    </div>
  );
}
