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
import { Dialog } from "@/components/ui/dialog";
import { clearClientSessionData, endTenantSession, getSessionTenantId, getTenantSession, setTenantSession } from "@/lib/auth/session";
import { useCurrentTenant, useMyBranches, useMyTenants, useTenantSession } from "@/lib/auth/useSession";
import { cancelAccountDeletion, changePassword, fetchAccountDeletionRequest, fetchMe, logout, requestAccountDeletion, sendVerification, switchTenant, updateProfile } from "@/features/auth/api";
import { subscriptionApi } from "@/features/subscription/api";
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

/** My account card/row anatomy (approved prototype 2027-01-01):
 *  balanced equal-height card pairs, one Lucide icon+word system,
 *  icon box centred against its label/value block, no shadow. */
function AccountCard({
  title, hint, icon, tone = "brand", span = false, children,
}: {
  title: string; hint?: string; icon: React.ReactNode;
  tone?: "brand" | "saffron" | "danger"; span?: boolean; children: React.ReactNode;
}) {
  const top = tone === "danger" ? "border-t-danger" : tone === "saffron" ? "border-t-accent" : "border-t-brand";
  return (
    <section
      aria-label={title}
      className={`flex flex-col rounded-card border border-line border-t-[3px] ${top} bg-surface p-4 ${span ? "lg:col-span-2" : ""}`}
    >
      <h2 className={`flex items-center gap-2 text-base font-bold ${tone === "danger" ? "text-danger" : "text-ink"}`}>
        <span className={tone === "danger" ? "text-danger" : "text-brand"} aria-hidden>{icon}</span>
        {title}
      </h2>
      {hint ? <p className="mb-1 mt-0.5 pl-7 text-sm text-muted">{hint}</p> : null}
      <div className="flex flex-1 flex-col justify-center">{children}</div>
    </section>
  );
}

function AccountRow({
  icon, tone = "brand", label, value, action,
}: {
  icon: React.ReactNode; tone?: "brand" | "saffron" | "danger";
  label: string; value: React.ReactNode; action?: React.ReactNode;
}) {
  const box =
    tone === "danger" ? "bg-danger-soft text-danger"
    : tone === "saffron" ? "bg-warning-soft text-warning-ink"
    : "bg-brand-soft text-brand";
  return (
    <div className="flex min-h-[56px] flex-wrap items-center gap-x-3 gap-y-2 border-t border-line/70 py-2 first:border-t-0">
      <span className={`grid h-[38px] w-[38px] flex-none place-items-center rounded-control ${box}`} aria-hidden>
        {icon}
      </span>
      <div className="min-w-0 flex-1">
        <div className="text-sm text-muted">{label}</div>
        <div className="break-words font-semibold text-ink">{value}</div>
      </div>
      {action ? <div className="flex flex-none flex-wrap items-center gap-2 max-sm:ml-[50px] max-sm:flex-1">{action}</div> : null}
    </div>
  );
}

function AccountChip({ icon, children, warn = false }: { icon: React.ReactNode; children: React.ReactNode; warn?: boolean }) {
  return (
    <span className={`inline-flex items-center gap-1 rounded-control px-2 py-0.5 text-xs font-bold ${warn ? "bg-warning-soft text-warning-ink" : "bg-brand-soft text-brand"}`}>
      <span aria-hidden>{icon}</span>{children}
    </span>
  );
}

function AccountNote({ children }: { children: React.ReactNode }) {
  return (
    <p className="mt-2 flex items-start gap-1.5 text-sm text-muted">
      <Info className="mt-0.5 h-4 w-4 flex-none text-brand" aria-hidden />
      <span>{children}</span>
    </p>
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
  // branches from /access/me + /access/my-branches, plan line only for
  // subscription.view, alerts card only where phone alerts are in the
  // plan/registered or the person receives order sound. No plan /
  // not included = absent, never a dead control.
  const canSeePlan = canTenant(PERM.subscriptionView);
  const currentSub = useQuery({
    queryKey: ["subscription", "current", "account-card"],
    queryFn: () => subscriptionApi.current(),
    enabled: canSeePlan,
    retry: false,
  });
  const roleLabel = access?.isOwner
    ? "Owner"
    : access?.roles?.[0]
      ? access.roles[0].replace(/[-_]/g, " ").replace(/\b\w/g, (c) => c.toUpperCase())
      : null;
  const branchChip = (() => {
    const branches = myBranches.data ?? [];
    if (branches.length === 0) return null;
    if (branches.some((b) => b.accessLevel === "tenant")) return "All branches";
    return `${branches.map((b) => b.name).join(" + ")} only`;
  })();
  // Entitled alone is not available: while the provider/flag is off
  // (born-dark) phone alerts stay absent from ordinary Settings —
  // only an already-registered device keeps its controls so it can
  // be turned off. The attempt deep link explains instead.
  const phoneAlertsAvailable =
    !!push &&
    ((push.configured && !!push.firebase && push.flagEnabled && push.entitled) ||
      push.thisDeviceRegistered);
  const showAlertsCard = phoneAlertsAvailable || receivesOrderAlerts;
  const planLine = (() => {
    if (!canSeePlan) return currentTenant?.tenantName ? "The business you are working in now" : null;
    if (currentSub.isPending) return "Checking your plan…";
    const sub = currentSub.data;
    if (!sub?.planName) return "No plan yet — open Plan & bills to start";
    const ends = sub.trialEndsAtUtc ?? sub.currentPeriodEndsAtUtc;
    const date = ends
      ? new Date(ends).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })
      : null;
    return date ? `${sub.planName} plan · renews ${date}` : `${sub.planName} plan`;
  })();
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
      <div className="mx-auto grid max-w-[1020px] items-stretch gap-3.5 lg:grid-cols-2">
        {/* Identity | Sign-in & safety */}
        <AccountCard title={t("settings.yourAccount")} icon={<CircleUserRound className="h-5 w-5" />}>
          <div className="flex items-center gap-3 pb-2">
            <span className="grid h-[50px] w-[50px] flex-none place-items-center rounded-full bg-brand text-xl font-bold text-white" aria-hidden>
              {(account?.displayName ?? account?.email ?? "?").trim().charAt(0).toUpperCase() || "?"}
            </span>
            <div className="min-w-0">
              <div className="break-words text-lg font-bold text-ink">{account?.displayName ?? "—"}</div>
              <div className="mt-1 flex flex-wrap gap-1.5">
                {roleLabel ? (
                  <AccountChip icon={<CircleUserRound className="h-3.5 w-3.5" />}>{roleLabel}</AccountChip>
                ) : null}
                {branchChip ? (
                  <AccountChip icon={<MapPin className="h-3.5 w-3.5" />}>{branchChip}</AccountChip>
                ) : null}
              </div>
            </div>
          </div>
          <AccountRow
            icon={<CircleUserRound className="h-5 w-5" />}
            label="Your name"
            value={account?.displayName ?? "—"}
            action={nameDraft === null ? (
              <Button size="sm" variant="outline" className="min-h-touch lg:min-h-control" onClick={() => setNameDraft(account?.displayName ?? "")}>
                <Pencil className="h-[18px] w-[18px]" aria-hidden /> Change name
              </Button>
            ) : undefined}
          />
          {nameDraft !== null ? (
            <div className="pb-2 pl-[50px] max-sm:pl-0">
              <div className="flex flex-wrap items-center gap-2">
                <Input
                  aria-label="Your name"
                  value={nameDraft}
                  maxLength={200}
                  onChange={(e) => setNameDraft(e.target.value)}
                  className="min-h-touch w-full min-w-0 sm:w-56 lg:min-h-control"
                />
                <Button size="sm" className="min-h-touch lg:min-h-control" disabled={nameBusy || !nameDraft.trim()} onClick={() => void doSaveName()}>
                  <Check className="h-[18px] w-[18px]" aria-hidden /> {nameBusy ? "Saving…" : "Save name"}
                </Button>
                <Button size="sm" variant="ghost" className="min-h-touch lg:min-h-control" disabled={nameBusy} onClick={() => setNameDraft(null)}>
                  <X className="h-[18px] w-[18px]" aria-hidden /> Cancel
                </Button>
                <SaveStatus state={nameBusy ? "saving" : "unsaved"} what="Name" />
              </div>
            </div>
          ) : null}
          <AccountRow
            icon={<Mail className="h-5 w-5" />}
            label="Email — you sign in with this"
            value={<bdi>{account?.email ?? "—"}</bdi>}
            action={account?.emailConfirmed === true ? (
              <AccountChip icon={<Check className="h-3.5 w-3.5" />}>Verified</AccountChip>
            ) : account?.emailConfirmed === false ? (
              <>
                <AccountChip warn icon={<Mail className="h-3.5 w-3.5" />}>Not verified</AccountChip>
                <Button size="sm" variant="outline" className="min-h-touch lg:min-h-control" disabled={resendBusy} onClick={() => void doResendVerification()}>
                  <Send className="h-[18px] w-[18px]" aria-hidden /> {resendBusy ? "Sending…" : "Send email again"}
                </Button>
              </>
            ) : undefined}
          />
          <AccountRow
            icon={<Smartphone className="h-5 w-5" />}
            label="Mobile — you can sign in with this too"
            value={<bdi>{account?.mobile ?? "—"}</bdi>}
          />
          <AccountNote>
            Email and mobile cannot be changed here. If one is wrong, contact Dastarkhwan support.
          </AccountNote>
          {getSessionTenantId() && (tenants.data ?? []).length > 0
            && !(tenants.data ?? []).some((tn) => tn.tenantId === getSessionTenantId()) ? (
            <p className="mt-2 text-sm font-medium text-danger" role="alert">
              You are signed in to a business that is no longer in your list. Switch business
              below or sign out and back in — screens may show the wrong business until then.
            </p>
          ) : null}
        </AccountCard>

        <AccountCard title="Sign-in & safety" hint="Keep your account safe." icon={<ShieldCheck className="h-5 w-5" />}>
          <AccountRow
            icon={<KeyRound className="h-5 w-5" />}
            label={account?.hasPassword === false ? "Set a password" : "Password"}
            value={account?.hasPassword === false ? "No password yet" : "Changing it signs you out everywhere"}
            action={account?.hasPassword === false ? undefined : (
              <Button size="sm" variant="outline" className="min-h-touch lg:min-h-control" aria-expanded={pwOpen} onClick={() => setPwOpen((v) => !v)}>
                <Pencil className="h-[18px] w-[18px]" aria-hidden /> Change password
              </Button>
            )}
          />
          {account?.hasPassword === false ? (
            // Google-only account: first password only through the
            // verified-email reset flow (security review P1-2).
            <p className="pb-2 pl-[50px] text-base max-sm:pl-0">
              This account signs in with Google and has no password yet. To set a
              password, use{" "}
              <Link className="font-semibold text-brand underline" to="/forgot-password">
                Forgot password
              </Link>{" "}
              — we will email a link to your verified email address.
            </p>
          ) : pwOpen ? (
            <div className="max-w-md pb-2 pl-[50px] max-sm:pl-0">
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
                <Button className="min-h-touch lg:min-h-control" disabled={pwBusy} onClick={() => void doChangePassword()}>
                  <Check className="h-[18px] w-[18px]" aria-hidden /> {pwBusy ? "Please wait…" : "Change password"}
                </Button>
                <Button variant="ghost" className="min-h-touch lg:min-h-control" disabled={pwBusy} onClick={() => setPwOpen(false)}>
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
            label="Stay signed in on this device"
            value="Chosen at sign-in (“Remember me”). Sign out ends it."
          />
          <GoogleSection embedded />
          <AccountNote>
            Extra code (authenticator) is for Dastarkhwan platform admins only — there is no
            such control for shop accounts.
          </AccountNote>
        </AccountCard>

        {/* Your business | Alerts on this phone */}
        <AccountCard
          title="Your business"
          hint="The business you are working in now."
          icon={<Store className="h-5 w-5" />}
          tone="saffron"
          span={!showAlertsCard}
        >
          <AccountRow
            icon={<Store className="h-5 w-5" />}
            tone="saffron"
            label={planLine ?? "Your business"}
            value={currentTenant?.tenantName ?? (tenants.data ?? []).find((tn) => tn.tenantId === getSessionTenantId())?.tenantName ?? "—"}
            action={canSeePlan ? (
              <Button size="sm" variant="outline" className="min-h-touch lg:min-h-control" onClick={() => navigate("/app/subscription")}>
                <Wallet className="h-[18px] w-[18px]" aria-hidden /> Plan &amp; bills
                <ChevronRight className="h-[18px] w-[18px]" aria-hidden />
              </Button>
            ) : undefined}
          />
          {(tenants.data ?? []).length > 1 ? (
            <div className="py-2">
              <div className="flex min-h-[56px] flex-wrap items-center gap-x-3 gap-y-2">
                <span className="grid h-[38px] w-[38px] flex-none place-items-center rounded-control bg-warning-soft text-warning-ink" aria-hidden>
                  <Repeat className="h-5 w-5" />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="font-semibold text-ink">Switch business</div>
                  <div className="text-sm text-muted">Work in another of your businesses</div>
                </div>
              </div>
              <div className="mt-1 max-w-sm pl-[50px] max-sm:pl-0">
                <Field label="Switch business" htmlFor="switchTenant">
                  <Select
                    id="switchTenant"
                    value={getSessionTenantId() ?? tenants.data?.find((tn) => tn.isDefault)?.tenantId ?? ""}
                    onChange={(e) => void doSwitch(e.target.value)}
                  >
                    {(tenants.data ?? []).map((tn) => (
                      <option key={tn.tenantId} value={tn.tenantId}>
                        {tn.tenantName ?? tn.tenantId}
                      </option>
                    ))}
                  </Select>
                </Field>
              </div>
            </div>
          ) : null}
        </AccountCard>

        {showAlertsCard ? (
          <AccountCard
            title={phoneAlertsAvailable ? "Alerts on this phone" : "Order alerts in this browser"}
            hint={phoneAlertsAvailable ? "New-order alerts for this business." : "Sound while Dastarkhwan is open in this browser."}
            icon={<Bell className="h-5 w-5" />}
            tone="saffron"
          >
            {phoneAlertsAvailable ? (
              <AccountRow
                icon={<Bell className="h-5 w-5" />}
                tone="saffron"
                label="Phone alerts"
                value={push?.thisDeviceRegistered ? "This phone gets new-order alerts" : "Not set up on this phone yet"}
                action={showPhoneTab ? (
                  <Button size="sm" variant="outline" className="min-h-touch lg:min-h-control" onClick={() => setSection("phone-alerts")}>
                    <Bell className="h-[18px] w-[18px]" aria-hidden /> Phone alerts
                    <ChevronRight className="h-[18px] w-[18px]" aria-hidden />
                  </Button>
                ) : undefined}
              />
            ) : null}
            {receivesOrderAlerts ? (
              <AccountRow
                icon={<Volume2 className="h-5 w-5" />}
                tone="saffron"
                label="New order sound"
                value={soundMode === "on" ? "Sound on in this browser" : "Sound off in this browser"}
                action={(
                  <Button
                    size="sm"
                    variant="outline"
                    className="min-h-touch lg:min-h-control"
                    aria-pressed={soundMode === "on"}
                    onClick={() => setSound(soundMode === "on" ? "muted" : "on")}
                  >
                    <Volume2 className="h-[18px] w-[18px]" aria-hidden />
                    {soundMode === "on" ? "Turn sound off" : "Turn sound on"}
                  </Button>
                )}
              />
            ) : null}
          </AccountCard>
        ) : null}

        {/* Sign out | Delete my account */}
        <AccountCard title="Sign out" hint="You will need email or mobile and password to sign in again." icon={<LogOut className="h-5 w-5" />}>
          <Button variant="outline" className="mt-auto min-h-touch w-full text-danger lg:min-h-control" onClick={() => void doLogout()}>
            <LogOut className="h-[18px] w-[18px]" aria-hidden /> Sign out
          </Button>
        </AccountCard>

        <AccountCard title="Delete my account" hint="Closes your account straight away. You cannot undo this yourself." icon={<Trash2 className="h-5 w-5" />} tone="danger">
          <details open={deletionPending}>
            <summary className="flex min-h-touch cursor-pointer items-center gap-2 font-semibold text-danger">
              <Trash2 className="h-[18px] w-[18px]" aria-hidden /> Delete my account
              <ChevronRight className="h-[18px] w-[18px]" aria-hidden />
            </summary>
            <p className="mb-3 mt-2 text-sm text-muted">
              This asks for your account to be deleted and closes it straight away: you will be
              signed out now and will not be able to sign back in. The Dastarkhwan team then
              completes the deletion. You cannot undo this yourself.
            </p>
            {deletionPending ? (
              <div className="mb-3 rounded-control bg-warning-soft px-3 py-2 text-sm font-medium text-ink" role="note">
                <p className="mb-2">
                  A request to delete this account is waiting. If you did not ask for this, or you
                  changed your mind, cancel it now — cancelling stops the deletion.
                </p>
                <Button variant="outline" onClick={() => setCancelOpen(true)}>
                  <ShieldCheck className="h-[18px] w-[18px]" aria-hidden /> Cancel the deletion request
                </Button>
              </div>
            ) : null}
            <Button variant="destructive" className="min-h-touch lg:min-h-control" onClick={() => { setDeletePw(""); setDeletePwError(null); setDeleteOpen(true); }}>
              <Trash2 className="h-[18px] w-[18px]" aria-hidden /> Delete my account
            </Button>
          </details>
        </AccountCard>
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

      <Dialog
        open={deleteOpen}
        onClose={() => setDeleteOpen(false)}
        title="Ask to delete your account?"
        footer={
        <div className="flex gap-2">
          <Button variant="outline" className="flex-1" disabled={deleteBusy} onClick={() => setDeleteOpen(false)}>
            Keep my account
          </Button>
          <Button
            variant="destructive"
            className="flex-1"
            disabled={deleteBusy || !deletePw}
            onClick={() => {
              setDeleteBusy(true);
              setDeletePwError(null);
              void (async () => {
                try {
                  await requestAccountDeletion(deletePw);
                  // The account is deactivated and every session revoked
                  // in the same operation — clear locally (full clear:
                  // generation, hint, scratch, other tabs) and leave.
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
                    setDeletePwError(
                      `${problemMessage(e)} Your account has not been deleted.`,
                    );
                  }
                  setDeleteBusy(false);
                }
              })();
            }}
          >
            {deleteBusy ? "Please wait…" : "Yes, delete my account"}
          </Button>
        </div>
        }
      >
        <p className="mb-3 text-base text-ink">
          Your account will be closed straight away and a deletion request will be sent. You
          will be signed out now, on every device, and you will not be able to sign back in.
          The Dastarkhwan team completes the deletion; you cannot undo this yourself.
        </p>
        <p className="mb-3 text-sm text-muted">
          Write your password to prove it is really you asking.
        </p>
        <Field label="Your password" htmlFor="deletePw" error={deletePwError ?? undefined}>
          <PasswordInput label="Your password" id="deletePw" value={deletePw} onChange={(e) => setDeletePw(e.target.value)} />
        </Field>
      </Dialog>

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
