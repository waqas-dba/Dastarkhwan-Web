import { Suspense, lazy, useEffect, useState } from "react";
import { useT } from "@/lib/messages/messages";
import { workflowMessages } from "@/lib/messages/workflows";
import { Link, Navigate, useNavigate, useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Bell, Check, ChevronRight, CircleUserRound, Info, KeyRound, Lock, LogOut, Mail,
  MapPin, Palette, Pencil, Printer, Repeat, Send, ShieldCheck, Smartphone,
  Store, Trash2, Volume2, Wallet, X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { Field, PageHeader, ErrorState, SectionCard, SuccessNote, ConfirmDialog, problemMessage, SaveStatus } from "@/components/shared";
import { ApiProblem } from "@/lib/api/problem";
import { clearClientSessionData, endTenantSession, getSessionTenantId, getTenantSession, setTenantSession } from "@/lib/auth/session";
import { useCurrentTenant, useMyBranches, useMyTenants, useTenantSession } from "@/lib/auth/useSession";
import { cancelAccountDeletion, changePassword, fetchAccountDeletionRequest, fetchMe, logout, requestAccountDeletion, sendVerification, switchTenant, updateProfile } from "@/features/auth/api";
import { usePlanGate } from "@/features/subscription/gate";
import { useOrderSound } from "@/lib/orderAlerts";
import { PasswordInput } from "@/features/auth/components";
import {
  PASSWORD_HELPER,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  PASSWORD_TOO_LONG,
  PASSWORD_TOO_SHORT,
} from "@/features/auth/schemas";
import { AppearanceSection } from "./AppearanceSection";
import { GoogleSection } from "./GoogleSection";
import { OrderSoundSection } from "./OrderSoundSection";
// Lazy: the phone-alerts card (and its push client) must not ride the
// customer first-load entry chunk — Settings is a staff-only surface.
const PhoneAlertsSection = lazy(() =>
  import("./PhoneAlertsSection").then((m) => ({ default: m.PhoneAlertsSection })),
);
import { PrintingSection } from "./PrintingSection";
import { Tabs, TabPanel } from "@/components/ui/tabs";
import { usePrintingFlag } from "@/features/printing/printingFlag";
import { fetchPushStatus } from "@/lib/push/pushClient";
import { usePermissions } from "@/lib/auth/useSession";
import { PERM } from "@/lib/permissions";
import { useUnsavedGuard } from "@/components/shared/unsavedGuard";

/** My account anatomy (approved varied-cards prototype 2027-01-02):
 *  full-width deep-green identity banner, Sign-in & safety | Your
 *  business paired same top/bottom (7/5 desktop, halves tablet),
 *  full-width alerts strip, Sign out | Delete paired halves. Gaps are
 *  filled by flex-1 rows and bottom-pinned actions/notes — never
 *  same-size empty cards, no card shadows, one Lucide icon+word system. */
function AccountCard({
  title, hint, icon, tone = "brand", children,
}: {
  title: string; hint?: string; icon: React.ReactNode;
  tone?: "brand" | "saffron"; children: React.ReactNode;
}) {
  return (
    <section
      aria-label={title}
      className={`flex flex-col rounded-card border p-3.5 sm:p-4 ${
        tone === "saffron" ? "border-warning/50 bg-warning-soft/50" : "border-line bg-surface"
      }`}
    >
      <h2 className="flex items-center gap-2 text-base font-bold text-ink">
        <span className={tone === "saffron" ? "text-warning" : "text-brand"} aria-hidden>{icon}</span>
        {title}
      </h2>
      {hint ? <p className="mb-1 mt-0.5 pl-7 text-sm text-muted">{hint}</p> : null}
      <div className="flex flex-1 flex-col">{children}</div>
    </section>
  );
}

function IconBox({
  icon, tone = "brand",
}: {
  icon: React.ReactNode; tone?: "brand" | "saffron" | "danger";
}) {
  const box =
    tone === "danger" ? "bg-danger-soft text-danger"
    : tone === "saffron" ? "bg-warning-soft text-warning"
    : "bg-brand-soft text-brand";
  return (
    <span className={`grid h-9 w-9 flex-none place-items-center rounded-control ${box}`} aria-hidden>
      {icon}
    </span>
  );
}

function AccountRow({
  icon, tone = "brand", title, sub, action, first = false, className = "",
}: {
  icon: React.ReactNode; tone?: "brand" | "saffron" | "danger";
  title: string; sub?: string; action?: React.ReactNode;
  first?: boolean; className?: string;
}) {
  return (
    <div
      className={`flex min-h-[52px] flex-wrap items-center gap-x-2.5 gap-y-2 py-2 ${
        first ? "" : "border-t border-line/70"
      } ${className}`}
    >
      <IconBox icon={icon} tone={tone} />
      <div className="min-w-0 flex-1">
        <div className="font-semibold text-ink">{title}</div>
        {sub ? <div className="text-sm text-muted">{sub}</div> : null}
      </div>
      {action ? (
        <div className="flex flex-none flex-wrap items-center gap-2 max-sm:ml-[46px] max-sm:flex-1 [&>button]:max-sm:w-full">
          {action}
        </div>
      ) : null}
    </div>
  );
}

function AccountNote({
  children, pinned = false,
}: {
  children: React.ReactNode; pinned?: boolean;
}) {
  return (
    <p className={`flex items-start gap-1.5 text-sm text-muted ${pinned ? "mt-auto pt-2.5" : "mt-2"}`}>
      <Info className="mt-0.5 h-4 w-4 flex-none text-brand" aria-hidden />
      <span>{children}</span>
    </p>
  );
}

/** Switch visual for the alerts tiles. The sound tile's switch is a
 *  real toggle; the phone tile's opens Phone alerts settings, where
 *  turning push on/off actually happens (browser permission + device
 *  registration) — never a fake instant toggle. */
function SwitchVisual({ on }: { on: boolean }) {
  return (
    <span
      aria-hidden
      className={`relative h-7 w-[50px] flex-none rounded-full transition-colors ${on ? "bg-brand" : "bg-strong/50"}`}
    >
      <span
        className={`absolute top-[3px] h-[22px] w-[22px] rounded-full bg-white transition-all ${on ? "right-[3px]" : "left-[3px]"}`}
      />
    </span>
  );
}

function AlertTile({
  icon, title, sub, control,
}: {
  icon: React.ReactNode; title: string; sub: string; control: React.ReactNode;
}) {
  return (
    <div className="flex min-h-16 items-center gap-2.5 rounded-control border border-brand/20 bg-surface px-3 py-2.5">
      <IconBox icon={icon} />
      <div className="min-w-0 flex-1">
        <div className="font-semibold text-ink">{title}</div>
        <div className="text-sm text-muted">{sub}</div>
      </div>
      {control}
    </div>
  );
}

export default function SettingsPage() {
  const t = useT(workflowMessages);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { user } = useTenantSession();
  // Order alerts run only for people who can see orders (same gate as
  // TenantShell's useOrderAlerts), so the sound setting shows only to
  // them — nobody else is offered a control that would do nothing.
  const { can, canTenant, canInAnyBranch, access } = usePermissions();
  const currentTenant = useCurrentTenant();
  const myBranches = useMyBranches();
  const { soundMode, setSound } = useOrderSound();
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedSection = searchParams.get("section");
  const receivesOrderAlerts = can(PERM.ordersView);
  // Device printing settings belong to people who print receipts or
  // kitchen tickets — nobody else is offered a control that would
  // do nothing for them. Any-branch, not selected-branch (review
  // F-4b): the paper size belongs to this device, so a branch-only
  // printer user sees it whichever branch is currently selected.
  const canPrint =
    canInAnyBranch(PERM.ordersView) || canInAnyBranch(PERM.kitchenView);
  const tenants = useMyTenants();
  const [currentPw, setCurrentPw] = useState("");
  const [newPw, setNewPw] = useState("");
  const [confirmPw, setConfirmPw] = useState("");
  const [pwErrors, setPwErrors] = useState<Record<string, string>>({});
  const [pwBusy, setPwBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deletePw, setDeletePw] = useState("");
  const [deletePwError, setDeletePwError] = useState<string | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  // A pending deletion request can exist on a signed-in account when an
  // admin switched it back on; offer cancelling it here.
  const deletionRequest = useQuery({
    queryKey: ["identity", "account-deletion-request"],
    queryFn: fetchAccountDeletionRequest,
    retry: false,
  });
  const deletionPending = deletionRequest.data?.status === 0;
  const [nameDraft, setNameDraft] = useState<string | null>(null);
  const [nameBusy, setNameBusy] = useState(false);
  const [pwOpen, setPwOpen] = useState(false);
  const [resendBusy, setResendBusy] = useState(false);
  // P2 discoverable sections: My account and Preferences are always
  // visible tabs; Printing / Phone alerts tabs are contextual —
  // absent ordinarily while born-dark / not in plan / no permission,
  // present on attempt (typed search / deep link) to explain, and
  // present while this device is already set up so existing device
  // settings can be seen and turned off (never silently stranded).
  // A loading verdict shows no tab yet (no born-dark flash); an
  // unreadable verdict keeps the tab (unknown never hides).
  const printingFlag = usePrintingFlag();
  // The session user only comes from login/refresh payloads and can be
  // stale (or blank after onboarding step 1 in older sessions). Refresh
  // it from GET /identity/auth/me so the account details shown here —
  // above all the account number given to an owner — are the real ones.
  const me = useQuery({ queryKey: ["identity", "me"], queryFn: fetchMe, retry: false });
  const account = me.data ?? user;
  // One identity for the Phone alerts tab verdict AND the section
  // itself: the refreshed account id (session id only as the fallback
  // when /me cannot be read). Checking the tab as the stale session
  // person while the section binds/presents the account person would
  // hide a registered phone (binding mismatch) or strand it. Until
  // /me settles neither side checks — the panel says it is checking.
  const phoneIdentityReady = me.isSuccess || me.isError;
  const phoneUserId = account?.id ?? user?.id ?? "";
  const pushStatus = useQuery({
    queryKey: ["notifications", "push-status", "tenant", phoneUserId, getSessionTenantId()],
    queryFn: () =>
      fetchPushStatus("tenant", { userId: phoneUserId, tenantId: getSessionTenantId() }),
    enabled: phoneIdentityReady,
    retry: false,
  });
  const push = pushStatus.data;
  const phoneGatedOff =
    !!push &&
    (!push.configured || !push.firebase || !push.flagEnabled || !push.entitled) &&
    !push.thisDeviceRegistered;
  const showPrintingTab =
    canPrint &&
    (requestedSection === "printing" ||
      printingFlag.state === "on" ||
      printingFlag.state === "error");
  const showPhoneTab =
    requestedSection === "phone-alerts" ||
    pushStatus.isError ||
    (!!push && !phoneGatedOff);
  // My account role/plan truth (approved prototype): role + assigned
  // branches from /access/me + /access/my-branches. The plan gate is
  // the one existing reader: owners read the plan figure/renewal,
  // staff get the entitled / ordering-off verdict through the
  // non-billing operations check — no plan details leak to staff,
  // and a known ordering-off state hides the alerts strip (no new
  // orders to alert about) while unknown/loading never hides.
  const isOwner = !!access?.isOwner;
  const canSeePlan = canTenant(PERM.subscriptionView);
  const gate = usePlanGate();
  const planState = gate.state;
  const planKnownOff =
    planState === "no-plan" || planState === "pending-payment" ||
    planState === "suspended" || planState === "ended";
  const roleLabel = access?.isOwner
    ? "Owner"
    : access?.roles?.[0]
      ? access.roles[0].replace(/[-_]/g, " ").replace(/\b\w/g, (c) => c.toUpperCase())
      : null;
  const branchChip = (() => {
    const branches = myBranches.data ?? [];
    if (branches.length === 0) return null;
    if (branches.some((b) => b.accessLevel === "tenant")) return "All branches";
    if (branches.length === 1) return `${branches[0]?.name ?? "Branch"} only`;
    return `${branches.length} assigned branches`;
  })();
  // Entitled alone is not available: while the provider/flag is off
  // (born-dark) phone alerts stay absent from ordinary Settings —
  // only an already-registered device keeps its controls so it can
  // be turned off. The attempt deep link explains instead.
  const phoneAlertsAvailable =
    !!push &&
    ((push.configured && !!push.firebase && push.flagEnabled && push.entitled) ||
      push.thisDeviceRegistered);
  const showAlertsCard =
    (phoneAlertsAvailable || receivesOrderAlerts) && !planKnownOff;
  const alertTileCount =
    (phoneAlertsAvailable ? 1 : 0) + (receivesOrderAlerts ? 1 : 0);
  const sub = gate.subscription;
  const fmtPlanDate = (iso?: string | null) =>
    iso
      ? new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })
      : null;
  // Plan figure: Basic/Premium + renewal only where the plan is
  // readable (subscription.view); No plan / Ordering is off for every
  // role once the gate knows; staff on a working plan see no figure
  // (the owner-looks-after row fills the card instead).
  const planFigure = sub?.planName
    ? sub.planName
    : planKnownOff
      ? planState === "no-plan"
        ? "No plan"
        : "Ordering is off"
      : canSeePlan && planState === "loading"
        ? "Checking your plan…"
        : null;
  const planFigureSub = (() => {
    if (sub?.planName) {
      if (planState === "entitled") {
        // Only future dates are promised: a past trial end is history,
        // a past period end inside grace is payment due, not a renewal.
        const future = (iso?: string | null) =>
          iso && new Date(iso).getTime() > Date.now() ? fmtPlanDate(iso) : null;
        const trialEnd = future(sub.trialEndsAtUtc);
        if (trialEnd) return `free trial · ends ${trialEnd}`;
        const renews = future(sub.currentPeriodEndsAtUtc);
        if (renews) return `plan · renews ${renews}`;
        return sub.currentPeriodEndsAtUtc ? "plan · payment due" : "plan";
      }
      if (planState === "pending-payment") return "plan · waiting for payment";
      if (planState === "suspended") return "plan · paused";
      if (planState === "ended") return "plan · ended";
      return "plan";
    }
    if (planState === "no-plan") return "ordering is off";
    if (planState === "pending-payment") return "waiting for payment";
    if (planState === "suspended") return "paused by Dastarkhwan";
    if (planState === "ended") return "plan has ended";
    return null;
  })();
  const businessSub =
    planState === "entitled"
      ? "Ordering is on"
      : planKnownOff
        ? "Your details and menu stay saved"
        : undefined;
  const planButtonLabel =
    planState === "no-plan" || planState === "pending-payment"
      ? "Pay bill"
      : "Plan & bills";
  const showOwnerPlanRow = !isOwner && !canSeePlan && !planKnownOff;
  const showAskOwner = !isOwner && !canSeePlan && planKnownOff;
  const settingsTabs = [
    { value: "account", label: "My account", shortLabel: "Account", icon: CircleUserRound },
    { value: "preferences", label: "Preferences", shortLabel: "Look", icon: Palette },
    ...(showPrintingTab ? [{ value: "printing", label: "Printing on this device", shortLabel: "Printing", icon: Printer }] : []),
    ...(showPhoneTab ? [{ value: "phone-alerts", label: "Phone alerts", shortLabel: "Alerts", icon: Bell }] : []),
  ];
  const activeSection = settingsTabs.some((tab) => tab.value === requestedSection)
    ? requestedSection!
    : "account";
  const setSection = (section: string) => {
    const next = new URLSearchParams(searchParams);
    next.set("section", section);
    setSearchParams(next);
  };
  const unsavedDialog = useUnsavedGuard(
    (!!currentPw || !!newPw || !!confirmPw || nameDraft !== null) && !pwBusy && !nameBusy,
    true,
    undefined,
    true,
  );

  useEffect(() => {
    const session = getTenantSession();
    if (me.data && session && me.data.id && session.user.id !== me.data.id) {
      setTenantSession({ ...session, user: me.data });
    } else if (me.data && session && me.data.id === session.user.id) {
      const u = session.user;
      if (u.email !== me.data.email || u.mobile !== me.data.mobile || u.displayName !== me.data.displayName) {
        setTenantSession({ ...session, user: me.data });
      }
    }
  }, [me.data]);

  /** The server revokes EVERY session on a password change, this device
   *  included — so on success the local session is cleared and the user
   *  signs in again with the new password, instead of being dumped to
   *  login by the next failed request. */
  const doChangePassword = async () => {
    const errs: Record<string, string> = {};
    if (!currentPw) errs.curPw = "Please write your current password.";
    if (newPw.length < PASSWORD_MIN_LENGTH) errs.newPw = PASSWORD_TOO_SHORT;
    else if (newPw.length > PASSWORD_MAX_LENGTH) errs.newPw = PASSWORD_TOO_LONG;
    else if (newPw === currentPw) errs.newPw = "Your new password must be different from your current password.";
    else if (account?.email && newPw.toLowerCase() === account.email.toLowerCase())
      errs.newPw = "Your password cannot be your email address.";
    if (confirmPw !== newPw) errs.confirmPw = "The two passwords do not match.";
    setPwErrors(errs);
    if (Object.keys(errs).length > 0) return;
    setErr(null);
    setMsg(null);
    setPwBusy(true);
    try {
      await changePassword(currentPw, newPw);
      // Full local clear (AUTH-FE-07): generation bump so an in-flight
      // refresh cannot resurrect, hint + branch/cart scratch dropped,
      // other tabs signed out — not just the in-memory token.
      endTenantSession();
      clearClientSessionData();
      queryClient.clear();
      navigate("/login?changed=1", { replace: true });
    } catch (e) {
      setErr(problemMessage(e));
      setPwBusy(false);
    }
  };

  /** Self-service name edit (D-146A). Email/mobile stay read-only: email is
   *  immutable and the mobile is a login identifier. */
  const doSaveName = async () => {
    if (nameDraft === null) return;
    setErr(null);
    setMsg(null);
    setNameBusy(true);
    try {
      const updated = await updateProfile(nameDraft.trim());
      const session = getTenantSession();
      if (session) setTenantSession({ ...session, user: updated });
      await queryClient.invalidateQueries({ queryKey: ["identity", "me"] });
      setNameDraft(null);
      setMsg("Your name is saved.");
    } catch (e) {
      setErr(problemMessage(e));
    } finally {
      setNameBusy(false);
    }
  };

  /** Email stays read-only (no change-email); an unverified account
   *  can only ask for the verification email again. */
  const doResendVerification = async () => {
    setErr(null);
    setMsg(null);
    setResendBusy(true);
    try {
      await sendVerification();
      setMsg("Verification email sent — check your inbox.");
    } catch (e) {
      setErr(problemMessage(e));
    } finally {
      setResendBusy(false);
    }
  };

  const doLogout = async () => {
    const confirmed = await logout();
    queryClient.clear();
    navigate(confirmed ? "/login" : "/login?logoutFailed=1", { replace: true });
  };

  // A waiting deletion request opens the delete half by itself so it
  // can be cancelled; "Keep my account" collapses it again.
  useEffect(() => {
    if (deletionPending) setDeleteOpen(true);
  }, [deletionPending]);

  const doDeleteAccount = () => {
    setDeleteBusy(true);
    setDeletePwError(null);
    void (async () => {
      try {
        await requestAccountDeletion(deletePw);
        // The account is deactivated and every session revoked in the
        // same operation — clear locally (full clear: generation,
        // hint, scratch, other tabs) and leave.
        endTenantSession();
        clearClientSessionData();
        queryClient.clear();
        navigate("/login?deleted=1", { replace: true });
      } catch (e) {
        if (e instanceof ApiProblem && (e.status === 400 || e.status === 401 || e.status === 403 || e.code.includes("password"))) {
          setDeletePwError(
            "That password was not accepted. Check it and try again — your account has not been deleted.",
          );
        } else {
          setDeletePwError(`${problemMessage(e)} Your account has not been deleted.`);
        }
        setDeleteBusy(false);
      }
    })();
  };

  const doSwitch = async (tenantId: string) => {
    setErr(null);
    try {
      await switchTenant(tenantId);
      // Tenant changed: EVERY cached server value belongs to the old tenant.
      queryClient.clear();
      navigate("/app", { replace: true });
    } catch (e) {
      setErr(problemMessage(e));
    }
  };

  // Phone alerts panel while the lazy section loads or the account
  // identity is still being refreshed: say it is checking (the same
  // words the section itself uses), never a blank panel.
  const phoneAlertsChecking = (
    <SectionCard ariaLabel="Alerts on this phone" className="mb-6">
      <h2 className="mb-1 text-base font-semibold">Alerts on this phone</h2>
      <p className="text-sm text-muted" role="status">
        Checking phone alerts…
      </p>
    </SectionCard>
  );

  // Legacy deep links: shop tax moved to Store setup > Tax & charges;
  // plan & bills lives directly in Administration > Plan & bills.
  if (requestedSection === "shop") return <Navigate to="/app/store?tab=tax" replace />;
  if (requestedSection === "plan") return <Navigate to="/app/subscription" replace />;

  return (
    <div>
      <PageHeader
        title={t("settings.title")}
        subtitle={t("settings.subtitle")}
      />
      {unsavedDialog}
      {msg ? <div className="mb-4"><SuccessNote>{msg}</SuccessNote></div> : null}
      {err ? <div className="mb-4"><ErrorState message={err} /></div> : null}
      {me.isError ? (
        <div className="mb-4">
          <ErrorState message="Your account details could not be refreshed — what you see may be old." onRetry={() => void me.refetch()} />
        </div>
      ) : null}
      {deletionRequest.isError ? (
        <div className="mb-4">
          <ErrorState message="We could not check whether a deletion request is waiting on this account." onRetry={() => void deletionRequest.refetch()} />
        </div>
      ) : null}
      {tenants.isError ? (
        <div className="mb-4">
          <ErrorState message="Your businesses could not be loaded, so switching business is unavailable." onRetry={() => void tenants.refetch()} />
        </div>
      ) : null}

      <Tabs
        idPrefix="settings"
        label="Settings sections"
        variant="app"
        className="mb-2"
        items={settingsTabs}
        value={activeSection}
        onChange={setSection}
      />
      {activeSection === "account" ? (
      <TabPanel idPrefix="settings" value="account">
      <div className="mx-auto max-w-[1040px]">
        {/* Identity banner — full width, deep green */}
        <section
          aria-label={t("settings.yourAccount")}
          className="flex flex-wrap items-center gap-3.5 rounded-card bg-brand-fixed p-3.5 text-white sm:p-4"
        >
          <span className="grid h-14 w-14 flex-none place-items-center rounded-full bg-accent text-[23px] font-extrabold text-accent-foreground max-sm:h-12 max-sm:w-12" aria-hidden>
            {(account?.displayName ?? account?.email ?? "?").trim().charAt(0).toUpperCase() || "?"}
          </span>
          <div className="min-w-[180px] flex-1">
            <div className="break-words text-xl font-bold">{account?.displayName ?? "—"}</div>
            <div className="mt-1 flex flex-wrap gap-1.5">
              {roleLabel ? (
                <span className="inline-flex items-center gap-1 rounded-[5px] bg-white/15 px-2 py-0.5 text-xs font-bold">
                  <CircleUserRound className="h-3.5 w-3.5" aria-hidden /> {roleLabel}
                </span>
              ) : null}
              {branchChip ? (
                <span className="inline-flex items-center gap-1 rounded-[5px] bg-white/15 px-2 py-0.5 text-xs font-bold">
                  <MapPin className="h-3.5 w-3.5" aria-hidden /> {branchChip}
                </span>
              ) : null}
            </div>
          </div>
          <div className="flex flex-wrap gap-2 max-sm:w-full max-sm:flex-col">
            <div className="min-w-[190px] flex-1 rounded-control border border-white/25 bg-white/10 px-3 py-2 max-sm:min-w-0">
              <div className="flex items-center gap-1.5 text-xs text-white/85">
                <Mail className="h-3.5 w-3.5" aria-hidden /> Email — you sign in with this
              </div>
              <div className="mt-0.5 flex flex-wrap items-center gap-2 font-bold [overflow-wrap:anywhere]">
                <bdi>{account?.email ?? "—"}</bdi>
                {account?.emailConfirmed === true ? (
                  <span className="inline-flex items-center gap-1 rounded-[5px] bg-brand-soft px-2 py-0.5 text-xs font-bold text-brand-deep">
                    <Check className="h-3.5 w-3.5" aria-hidden /> Verified
                  </span>
                ) : account?.emailConfirmed === false ? (
                  <>
                    <span className="inline-flex items-center gap-1 rounded-[5px] bg-warning-soft px-2 py-0.5 text-xs font-bold text-warning">
                      Not verified
                    </span>
                    <Button
                      size="sm"
                      variant="outline"
                      className="min-h-touch border-white/50 bg-white/10 text-white hover:bg-white/20"
                      disabled={resendBusy}
                      onClick={() => void doResendVerification()}
                    >
                      <Send className="h-[18px] w-[18px]" aria-hidden /> {resendBusy ? "Sending…" : "Send email again"}
                    </Button>
                  </>
                ) : null}
              </div>
            </div>
            <div className="min-w-[190px] flex-1 rounded-control border border-white/25 bg-white/10 px-3 py-2 max-sm:min-w-0">
              <div className="flex items-center gap-1.5 text-xs text-white/85">
                <Smartphone className="h-3.5 w-3.5" aria-hidden /> Mobile — sign in with this too
              </div>
              <div className="mt-0.5 font-bold [overflow-wrap:anywhere]">
                <bdi>{account?.mobile ?? "—"}</bdi>
              </div>
            </div>
          </div>
          {nameDraft === null ? (
            <Button
              variant="outline"
              className="min-h-touch border-white/50 bg-white/10 text-white hover:bg-white/20 max-sm:w-full"
              onClick={() => setNameDraft(account?.displayName ?? "")}
            >
              <Pencil className="h-[18px] w-[18px]" aria-hidden /> Change name
            </Button>
          ) : (
            <div className="w-full rounded-control border border-white/25 bg-white/10 p-3">
              <label htmlFor="accountName" className="text-sm font-semibold">Your name</label>
              <div className="mt-1.5 flex flex-wrap items-center gap-2">
                <Input
                  id="accountName"
                  aria-label="Your name"
                  value={nameDraft}
                  maxLength={200}
                  onChange={(e) => setNameDraft(e.target.value)}
                  className="min-h-touch min-w-[200px] flex-1 bg-surface text-ink"
                />
                <Button
                  variant="accent"
                  className="min-h-touch"
                  disabled={nameBusy || !nameDraft.trim()}
                  onClick={() => void doSaveName()}
                >
                  <Check className="h-[18px] w-[18px]" aria-hidden /> {nameBusy ? "Saving…" : "Save name"}
                </Button>
                <Button
                  variant="ghost"
                  className="min-h-touch text-white hover:bg-white/10"
                  disabled={nameBusy}
                  onClick={() => setNameDraft(null)}
                >
                  <X className="h-[18px] w-[18px]" aria-hidden /> Cancel
                </Button>
                <span className="[&_span]:text-white/85">
                  <SaveStatus state={nameBusy ? "saving" : "unsaved"} what="Name" />
                </span>
              </div>
            </div>
          )}
        </section>
        <AccountNote>
          Email and mobile cannot be changed here. If one is wrong, contact Dastarkhwan support.
        </AccountNote>
        {getSessionTenantId() && (tenants.data ?? []).length > 0
          && !(tenants.data ?? []).some((tn) => tn.tenantId === getSessionTenantId()) ? (
          <p className="mt-2 text-sm font-medium text-danger" role="alert">
            You are signed in to a business that is no longer in your list.{" "}
            {isOwner && (tenants.data ?? []).length > 1
              ? "Switch business below or sign out and back in"
              : "Sign out and back in"}{" "}
            — screens may show the wrong business until then.
          </p>
        ) : null}

        {/* Sign-in & safety | Your business — same top and bottom */}
        <div className="mt-3 grid items-stretch gap-3 md:grid-cols-2 lg:grid-cols-[7fr_5fr]">
          <AccountCard title="Sign-in & safety" hint="Keep your account safe." icon={<ShieldCheck className="h-5 w-5" />}>
            <AccountRow
              first
              icon={<KeyRound className="h-5 w-5" />}
              title={account?.hasPassword === false ? "Set a password" : "Password"}
              sub={account?.hasPassword === false ? "No password yet" : "Changing it signs you out everywhere"}
              action={account?.hasPassword === false ? undefined : (
                <Button variant="outline" className="min-h-touch" aria-expanded={pwOpen} onClick={() => setPwOpen((v) => !v)}>
                  <Pencil className="h-[18px] w-[18px]" aria-hidden /> Change password
                </Button>
              )}
            />
            {account?.hasPassword === false ? (
              // Google-only account: first password only through the
              // verified-email reset flow (security review P1-2).
              <p className="pb-2 pl-[46px] text-base max-sm:pl-0">
                This account signs in with Google and has no password yet. To set a
                password, use{" "}
                <Link className="font-semibold text-brand underline" to="/forgot-password">
                  Forgot password
                </Link>{" "}
                — we will email a link to your verified email address.
              </p>
            ) : pwOpen ? (
              <div className="max-w-md pb-2 pl-[46px] max-sm:pl-0">
                <Field label="Current password" htmlFor="curPw" error={pwErrors.curPw}>
                  <PasswordInput label="Current password" id="curPw" value={currentPw} onChange={(e) => setCurrentPw(e.target.value)} />
                </Field>
                <Field label="New password" htmlFor="newPw" helper={PASSWORD_HELPER} error={pwErrors.newPw}>
                  <PasswordInput label="New password" id="newPw" autoComplete="new-password" value={newPw} onChange={(e) => setNewPw(e.target.value)} />
                </Field>
                <Field label="Write the new password again" htmlFor="confirmPw" error={pwErrors.confirmPw}>
                  <PasswordInput label="Write the new password again" id="confirmPw" autoComplete="new-password" value={confirmPw} onChange={(e) => setConfirmPw(e.target.value)} />
                </Field>
                <div className="flex flex-wrap gap-2">
                  <Button className="min-h-touch" disabled={pwBusy} onClick={() => void doChangePassword()}>
                    <Check className="h-[18px] w-[18px]" aria-hidden /> {pwBusy ? "Please wait…" : "Change password"}
                  </Button>
                  <Button variant="ghost" className="min-h-touch" disabled={pwBusy} onClick={() => setPwOpen(false)}>
                    <X className="h-[18px] w-[18px]" aria-hidden /> Cancel
                  </Button>
                </div>
                <p className="mt-3 text-sm text-muted">
                  For your safety, changing your password signs you out everywhere — this device too. You will sign in again
                  with your new password.
                </p>
              </div>
            ) : null}
            <AccountRow
              icon={<Lock className="h-5 w-5" />}
              title="Stay signed in on this device"
              sub={'Chosen at sign-in ("Remember me"). Sign out ends it.'}
            />
            <GoogleSection embedded />
            <AccountNote pinned>
              Extra code (authenticator) is for Dastarkhwan platform admins only — there is no
              such control for shop accounts.
            </AccountNote>
          </AccountCard>

          <AccountCard
            title="Your business"
            hint="The business you are working in now."
            icon={<Store className="h-5 w-5" />}
            tone="saffron"
          >
            {planFigure ? (
              <div className="flex flex-wrap items-baseline gap-x-2 pb-1">
                <span className="text-[26px] font-extrabold leading-tight text-ink">{planFigure}</span>
                {planFigureSub ? (
                  <span className="text-sm font-bold text-warning">{planFigureSub}</span>
                ) : null}
              </div>
            ) : null}
            <AccountRow
              first={!planFigure}
              className="flex-1"
              icon={<Store className="h-5 w-5" />}
              tone="saffron"
              title={currentTenant?.tenantName ?? (tenants.data ?? []).find((tn) => tn.tenantId === getSessionTenantId())?.tenantName ?? "—"}
              sub={businessSub}
            />
            {isOwner && (tenants.data ?? []).length > 1 ? (
              <div className="flex flex-1 flex-wrap items-center gap-x-2.5 gap-y-2 border-t border-line/70 py-2">
                <IconBox icon={<Repeat className="h-5 w-5" />} tone="saffron" />
                <div className="min-w-[130px] flex-1">
                  <div className="font-semibold text-ink">Switch business</div>
                  <div className="text-sm text-muted">Work in another of your businesses</div>
                </div>
                <div className="min-w-[170px] flex-1 max-lg:ml-[46px] max-lg:basis-[calc(100%-46px)]">
                  <Select
                    id="switchTenant"
                    aria-label="Switch business"
                    className="min-h-touch w-full"
                    value={getSessionTenantId() ?? tenants.data?.find((tn) => tn.isDefault)?.tenantId ?? ""}
                    onChange={(e) => void doSwitch(e.target.value)}
                  >
                    {(tenants.data ?? []).map((tn) => (
                      <option key={tn.tenantId} value={tn.tenantId}>
                        {tn.tenantName ?? tn.tenantId}
                      </option>
                    ))}
                  </Select>
                </div>
              </div>
            ) : null}
            {showOwnerPlanRow ? (
              <AccountRow
                className="flex-1"
                icon={<Wallet className="h-5 w-5" />}
                tone="saffron"
                title="Plan & bills"
                sub="The owner looks after the plan and bills"
              />
            ) : null}
            {showAskOwner ? (
              <AccountNote pinned>
                Ask the owner to pay the bill to start ordering again.
              </AccountNote>
            ) : null}
            {canSeePlan ? (
              <div className="mt-auto pt-2.5">
                <Button className="min-h-touch w-full" onClick={() => navigate("/app/subscription")}>
                  <Wallet className="h-[18px] w-[18px]" aria-hidden /> {planButtonLabel}
                  <ChevronRight className="h-[18px] w-[18px]" aria-hidden />
                </Button>
              </div>
            ) : null}
          </AccountCard>
        </div>

        {/* Alerts strip — full width, absent when ordering is off */}
        {showAlertsCard ? (
          <section
            aria-label={phoneAlertsAvailable ? "Alerts on this phone" : "Order alerts in this browser"}
            className="mt-3 flex flex-col gap-3 rounded-card border border-brand/25 bg-brand-soft/50 p-3.5 sm:p-4 lg:flex-row lg:items-stretch"
          >
            <div className="flex flex-col justify-center lg:flex-1">
              <h2 className="flex items-center gap-2 text-base font-bold text-ink">
                <Bell className="h-5 w-5 text-brand" aria-hidden />
                {phoneAlertsAvailable ? "Alerts on this phone" : "Order alerts in this browser"}
              </h2>
              <p className="mt-0.5 pl-7 text-sm text-muted">
                {phoneAlertsAvailable
                  ? "New-order alerts for this business."
                  : "Sound while Dastarkhwan is open in this browser."}
              </p>
            </div>
            <div className={`grid flex-[2] gap-2.5 ${alertTileCount === 2 ? "sm:grid-cols-2" : "sm:grid-cols-1"}`}>
              {phoneAlertsAvailable ? (
                <AlertTile
                  icon={<Bell className="h-5 w-5" />}
                  title="Phone alerts"
                  sub={push?.thisDeviceRegistered ? "This phone gets new-order alerts" : "Not set up on this phone yet"}
                  control={(
                    <button
                      type="button"
                      className="grid min-h-touch min-w-[56px] flex-none place-items-center rounded-control"
                      aria-label={`Phone alerts ${push?.thisDeviceRegistered ? "on" : "off"} — open phone alerts settings`}
                      onClick={() => setSection("phone-alerts")}
                    >
                      <SwitchVisual on={!!push?.thisDeviceRegistered} />
                    </button>
                  )}
                />
              ) : null}
              {receivesOrderAlerts ? (
                <AlertTile
                  icon={<Volume2 className="h-5 w-5" />}
                  title="New order sound"
                  sub="Sound in this browser"
                  control={(
                    <button
                      type="button"
                      role="switch"
                      aria-checked={soundMode === "on"}
                      aria-label="New order sound"
                      className="grid min-h-touch min-w-[56px] flex-none place-items-center rounded-control"
                      onClick={() => setSound(soundMode === "on" ? "muted" : "on")}
                    >
                      <SwitchVisual on={soundMode === "on"} />
                    </button>
                  )}
                />
              ) : null}
            </div>
          </section>
        ) : null}

        {/* Sign out | Delete — paired halves, actions pinned bottom */}
        <section
          aria-label="Sign out and delete"
          className="mt-3 grid overflow-hidden rounded-card border border-line bg-surface md:grid-cols-2"
        >
          <div className="flex flex-col gap-2 p-3.5 sm:p-4">
            <div className="flex items-center gap-2.5">
              <IconBox icon={<LogOut className="h-5 w-5" />} />
              <div className="min-w-0">
                <div className="font-semibold text-ink">Sign out</div>
                <div className="text-sm text-muted">You will need email or mobile and password to sign in again.</div>
              </div>
            </div>
            <Button variant="outlineDanger" className="mt-auto min-h-touch w-full" onClick={() => void doLogout()}>
              <LogOut className="h-[18px] w-[18px]" aria-hidden /> Sign out
            </Button>
          </div>
          <div className="flex flex-col gap-2 border-t border-line/70 p-3.5 sm:p-4 md:border-l md:border-t-0">
            <div className="flex items-center gap-2.5">
              <IconBox icon={<Trash2 className="h-5 w-5" />} tone="danger" />
              <div className="min-w-0">
                <div className="font-semibold text-danger">Delete my account</div>
                <div className="text-sm text-muted">Closes your account straight away. You cannot undo this yourself.</div>
              </div>
            </div>
            {deleteOpen ? (
              <div className="mt-auto" role="region" aria-label="Confirm deleting your account">
                <p className="mb-3 text-sm text-muted">
                  This asks for your account to be deleted and closes it straight away: you will be
                  signed out now, on every device, and will not be able to sign back in. The
                  Dastarkhwan team then completes the deletion. You cannot undo this yourself.
                </p>
                {deletionPending ? (
                  <div className="mb-3 rounded-control bg-warning-soft px-3 py-2 text-sm font-medium text-ink" role="note">
                    <p className="mb-2">
                      A request to delete this account is waiting. If you did not ask for this, or you
                      changed your mind, cancel it now — cancelling stops the deletion.
                    </p>
                    <Button variant="outline" className="min-h-touch" onClick={() => setCancelOpen(true)}>
                      <ShieldCheck className="h-[18px] w-[18px]" aria-hidden /> Cancel the deletion request
                    </Button>
                  </div>
                ) : null}
                <Field label="Write your password to prove it is you" htmlFor="deletePw" error={deletePwError ?? undefined}>
                  <PasswordInput label="Write your password to prove it is you" id="deletePw" value={deletePw} onChange={(e) => setDeletePw(e.target.value)} />
                </Field>
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="outline"
                    className="min-h-touch flex-1"
                    disabled={deleteBusy}
                    onClick={() => { setDeleteOpen(false); setDeletePw(""); setDeletePwError(null); }}
                  >
                    <ShieldCheck className="h-[18px] w-[18px]" aria-hidden /> Keep my account
                  </Button>
                  <Button
                    variant="destructive"
                    className="min-h-touch flex-1"
                    disabled={deleteBusy || !deletePw}
                    onClick={doDeleteAccount}
                  >
                    <Trash2 className="h-[18px] w-[18px]" aria-hidden /> {deleteBusy ? "Please wait…" : "Yes, delete my account"}
                  </Button>
                </div>
              </div>
            ) : (
              <Button
                variant="outlineDanger"
                className="mt-auto min-h-touch w-full"
                aria-expanded={false}
                onClick={() => { setDeletePw(""); setDeletePwError(null); setDeleteOpen(true); }}
              >
                <Trash2 className="h-[18px] w-[18px]" aria-hidden /> Delete my account
                <ChevronRight className="h-[18px] w-[18px]" aria-hidden />
              </Button>
            )}
          </div>
        </section>
      </div>
      </TabPanel>
      ) : null}
      {activeSection === "preferences" ? (
      <TabPanel idPrefix="settings" value="preferences">
      {receivesOrderAlerts ? <OrderSoundSection /> : null}

      <AppearanceSection />

      </TabPanel>
      ) : null}
      {activeSection === "printing" && showPrintingTab ? (
      <TabPanel idPrefix="settings" value="printing">
      <PrintingSection attempt={requestedSection === "printing"} />

      </TabPanel>
      ) : null}
      {activeSection === "phone-alerts" && showPhoneTab ? (
      <TabPanel idPrefix="settings" value="phone-alerts">
      {/* Phone alerts sit beside New order sound, for every signed-in
          person whose plan/flag allows them (kitchen-only and
          billing/safety roles included). Contextual visibility: flag
          off / not in plan = absent ordinary; ?section=phone-alerts
          (typed search / deep link) is the attempt that explains. */}
      <div id="settings-phone-alerts" className="scroll-mt-28 sm:scroll-mt-4">
      {phoneIdentityReady ? (
      <Suspense fallback={phoneAlertsChecking}>
      <PhoneAlertsSection
        attempt={requestedSection === "phone-alerts"}
        plane="tenant"
        userId={phoneUserId}
        tenantId={getSessionTenantId()}
        businessName={
          (tenants.data ?? []).find((t) => t.tenantId === getSessionTenantId())?.tenantName ??
          null
        }
      />
      </Suspense>
      ) : (
        phoneAlertsChecking
      )}
      </div>

      </TabPanel>
      ) : null}


      <ConfirmDialog
        open={cancelOpen}
        title="Cancel the deletion request?"
        body="The waiting request to delete this account will be cancelled, so the account will not be deleted. Nothing else changes."
        confirmLabel="Yes, cancel the request"
        onClose={() => setCancelOpen(false)}
        onConfirm={() => {
          setCancelOpen(false);
          void (async () => {
            try {
              await cancelAccountDeletion();
              await queryClient.invalidateQueries({ queryKey: ["identity", "account-deletion-request"] });
              setMsg("Done — the deletion request is cancelled. Your account stays as it is.");
            } catch (e) {
              setErr(problemMessage(e));
            }
          })();
        }}
      />
    </div>
  );
}
