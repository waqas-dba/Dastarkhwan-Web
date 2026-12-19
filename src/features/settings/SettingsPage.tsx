import { lazy, Suspense, useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { KeyRound, LogOut, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { Field, PageHeader, ErrorState, ScopeLabel, SectionCard, SuccessNote, ConfirmDialog, problemMessage } from "@/components/shared";
import { ApiProblem } from "@/lib/api/problem";
import { SkeletonPage } from "@/components/ui/misc";
import { Dialog } from "@/components/ui/dialog";
import { clearClientSessionData, endTenantSession, getSessionTenantId, getTenantSession, setTenantSession } from "@/lib/auth/session";
import { useMyTenants, useTenantSession } from "@/lib/auth/useSession";
import { cancelAccountDeletion, changePassword, fetchAccountDeletionRequest, fetchMe, logout, requestAccountDeletion, switchTenant, updateProfile } from "@/features/auth/api";
import { PasswordInput } from "@/features/auth/pages";
import {
  PASSWORD_HELPER,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  PASSWORD_TOO_LONG,
  PASSWORD_TOO_SHORT,
} from "@/features/auth/schemas";
import { AppearanceSection } from "./AppearanceSection";
import { OrderSoundSection } from "./OrderSoundSection";
import { usePermissions } from "@/lib/auth/useSession";
import { PERM } from "@/lib/permissions";
import { useUnsavedGuard } from "@/components/shared/unsavedGuard";

const OrdersPaymentsPage = lazy(() => import("@/features/store-admin/OrdersPaymentsPage"));

export default function SettingsPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { user } = useTenantSession();
  // Order alerts run only for people who can see orders (same gate as
  // TenantShell's useOrderAlerts), so the sound setting shows only to
  // them — nobody else is offered a control that would do nothing.
  const { can, canTenant } = usePermissions();
  const [searchParams] = useSearchParams();
  const canManageShop = canTenant(PERM.storeManage);
  const canSeePlan = canTenant(PERM.subscriptionView);
  useEffect(() => {
    if (searchParams.get("section") === "shop")
      document.getElementById("shop-tax")?.scrollIntoView({ block: "start" });
  }, [searchParams]);
  const receivesOrderAlerts = can(PERM.ordersView);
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
  const unsavedDialog = useUnsavedGuard(
    (!!currentPw || !!newPw || !!confirmPw || nameDraft !== null) && !pwBusy && !nameBusy,
  );

  // The session user only comes from login/refresh payloads and can be
  // stale (or blank after onboarding step 1 in older sessions). Refresh it
  // from GET /identity/auth/me so the account details shown here — above
  // all the account number given to an owner — are the real ones.
  const me = useQuery({ queryKey: ["identity", "me"], queryFn: fetchMe, retry: false });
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
  const account = me.data ?? user;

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

  return (
    <div>
      <PageHeader title="Settings" subtitle="My account, my shop and plan & bills — grouped, one door." />
      <div><ScopeLabel>Settings · my account first, shop settings named</ScopeLabel></div>
      <h2 className="mb-3 mt-2 text-base font-semibold text-ink">My account</h2>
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

      <section className="mb-6 rounded-card border border-line bg-surface p-4" aria-label="Your account">
        <h2 className="mb-3 text-base font-semibold">Your account</h2>
        <dl className="space-y-1.5 text-base">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <dt className="text-muted">Name</dt>
            <dd className="flex flex-wrap items-center gap-2">
              {nameDraft === null ? (
                <>
                  <span>{account?.displayName ?? "—"}</span>
                  <Button size="sm" variant="outline" className="min-h-touch sm:min-h-[38px]" onClick={() => setNameDraft(account?.displayName ?? "")}>
                    Change name
                  </Button>
                </>
              ) : (
                <>
                  <Input
                    aria-label="Your name"
                    value={nameDraft}
                    maxLength={200}
                    onChange={(e) => setNameDraft(e.target.value)}
                    className="w-56"
                  />
                  <Button size="sm" className="min-h-touch sm:min-h-[38px]" disabled={nameBusy || !nameDraft.trim()} onClick={() => void doSaveName()}>
                    {nameBusy ? "Saving…" : "Save name"}
                  </Button>
                  <Button size="sm" variant="ghost" className="min-h-touch sm:min-h-[38px]" disabled={nameBusy} onClick={() => setNameDraft(null)}>
                    Cancel
                  </Button>
                </>
              )}
            </dd>
          </div>
          <div className="flex flex-wrap justify-between gap-2"><dt className="text-muted">Email</dt><dd><bdi>{account?.email ?? "—"}</bdi></dd></div>
          <div className="flex flex-wrap justify-between gap-2"><dt className="text-muted">Mobile</dt><dd><bdi>{account?.mobile ?? "—"}</bdi></dd></div>
        </dl>
        <p className="mt-2 text-sm text-muted">Your email and mobile are how you sign in, so they cannot be changed here. If one is wrong, contact Dastarkhwan support.</p>
        {getSessionTenantId() && (tenants.data ?? []).length > 0
          && !(tenants.data ?? []).some((t) => t.tenantId === getSessionTenantId()) ? (
          <p className="mt-2 text-sm font-medium text-danger" role="alert">
            You are signed in to a business that is no longer in your list. Switch business
            below or sign out and back in — screens may show the wrong business until then.
          </p>
        ) : null}
        {(tenants.data ?? []).length > 1 ? (
          <div className="mt-4 max-w-sm">
            <Field label="Switch business" htmlFor="switchTenant">
              <Select
                id="switchTenant"
                value={getSessionTenantId() ?? tenants.data?.find((t) => t.isDefault)?.tenantId ?? ""}
                onChange={(e) => void doSwitch(e.target.value)}
              >
                {(tenants.data ?? []).map((t) => (
                  <option key={t.tenantId} value={t.tenantId}>
                    {t.tenantName ?? t.tenantId}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
        ) : null}
        <Button variant="outline" className="mt-2 min-h-touch sm:min-h-[38px]" onClick={() => void doLogout()}>
          <LogOut className="h-5 w-5" aria-hidden /> Sign out
        </Button>
      </section>

      {receivesOrderAlerts ? <OrderSoundSection /> : null}

      <AppearanceSection />

      <section className="mb-6 rounded-card border border-line bg-surface p-4" aria-label="Password">
        <h2 className="mb-3 flex items-center gap-2 text-base font-semibold">
          <KeyRound className="h-5 w-5 text-brand" aria-hidden /> Change password
        </h2>
        <div className="max-w-md">
          <Field label="Current password" htmlFor="curPw" error={pwErrors.curPw}>
            <PasswordInput label="Current password" id="curPw" value={currentPw} onChange={(e) => setCurrentPw(e.target.value)} />
          </Field>
          <Field label="New password" htmlFor="newPw" helper={PASSWORD_HELPER} error={pwErrors.newPw}>
            <PasswordInput label="New password" id="newPw" autoComplete="new-password" value={newPw} onChange={(e) => setNewPw(e.target.value)} />
          </Field>
          <Field label="Write the new password again" htmlFor="confirmPw" error={pwErrors.confirmPw}>
            <PasswordInput label="Write the new password again" id="confirmPw" autoComplete="new-password" value={confirmPw} onChange={(e) => setConfirmPw(e.target.value)} />
          </Field>
          <Button size="lg" className="min-h-touchlg sm:min-h-control" disabled={pwBusy} onClick={() => void doChangePassword()}>
            {pwBusy ? "Please wait…" : "Change password"}
          </Button>
        </div>
        <p className="mt-3 text-sm text-muted">
          For your safety, changing your password signs you out everywhere — this device too. You will sign in again
          with your new password.
        </p>
      </section>

      {canManageShop || canSeePlan ? (
        <>
          <h2 className="mb-3 mt-6 text-base font-semibold text-ink">My shop</h2>
          {canManageShop ? (
            <div id="shop-tax" className="scroll-mt-20">
              <Suspense fallback={<SkeletonPage />}>
                <OrdersPaymentsPage embedded mode="tax" />
              </Suspense>
              <p className="mb-4 text-sm text-muted">
                Shop name, branches, delivery and tables are in{" "}
                <Link className="font-semibold text-brand underline" to="/app/store">
                  Shop
                </Link>
                .
              </p>
            </div>
          ) : null}
          {canSeePlan ? (
            <>
              <h2 className="mb-3 mt-6 text-base font-semibold text-ink">Plan &amp; bills</h2>
              <SectionCard title="Your plan and bills">
                <p className="mb-3 text-sm text-muted">
                  Your plan, what it includes, bills and payments live in one place.
                </p>
                <Link
                  className="inline-flex min-h-touch items-center rounded-control border border-line bg-surface px-4 font-semibold text-brand lg:min-h-[38px]"
                  to="/app/subscription"
                >
                  Open Plan &amp; bills
                </Link>
              </SectionCard>
            </>
          ) : null}
        </>
      ) : null}

      <section className="rounded-card border border-danger/40 bg-surface p-4" aria-label="Delete account">
        <details open={deletionPending}>
        <summary className="flex min-h-touch cursor-pointer items-center gap-2 text-base font-semibold text-danger">
          <Trash2 className="h-5 w-5" aria-hidden /> Delete my account
        </summary>
        <p className="mb-3 text-sm text-muted">
          This asks for your account to be deleted and closes it straight away: you will be
          signed out now and will not be able to sign back in. The Dastarkhwan team then
          completes the deletion. You cannot undo this yourself.
        </p>
        {deletionPending ? (
          <div className="mb-3 rounded-control bg-warning/10 px-3 py-2 text-sm font-medium text-ink" role="note">
            <p className="mb-2">
              A request to delete this account is waiting. If you did not ask for this, or you
              changed your mind, cancel it now — cancelling stops the deletion.
            </p>
            <Button variant="outline" onClick={() => setCancelOpen(true)}>
              Cancel the deletion request
            </Button>
          </div>
        ) : null}
        <Button variant="destructive" className="min-h-touch sm:min-h-[38px]" onClick={() => { setDeletePw(""); setDeletePwError(null); setDeleteOpen(true); }}>
          <Trash2 className="h-5 w-5" aria-hidden /> Delete my account
        </Button>
        </details>
      </section>

      <Dialog open={deleteOpen} onClose={() => setDeleteOpen(false)} title="Ask to delete your account?">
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
