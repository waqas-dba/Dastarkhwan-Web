import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { KeyRound, LogOut, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { Field, PageHeader, ErrorState, SuccessNote, ConfirmDialog, problemMessage } from "@/components/shared";
import { getSessionTenantId, getTenantSession, setTenantSession } from "@/lib/auth/session";
import { useMyTenants, usePermissions, useTenantSession } from "@/lib/auth/useSession";
import { changePassword, fetchMe, logout, requestAccountDeletion, switchTenant, updateProfile } from "@/features/auth/api";
import { PasswordInput } from "@/features/auth/pages";
import {
  PASSWORD_HELPER,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  PASSWORD_TOO_LONG,
  PASSWORD_TOO_SHORT,
} from "@/features/auth/schemas";
import { storeApi } from "@/features/store-admin/api";
import { ApiProblem } from "@/lib/api/problem";
import { AppearanceSection } from "./AppearanceSection";

export default function SettingsPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { user } = useTenantSession();
  const tenants = useMyTenants();
  const { can } = usePermissions();
  const canReadStore = can("store.view") || can("store.manage");
  const store = useQuery({
    queryKey: ["store"],
    queryFn: storeApi.getStore,
    enabled: canReadStore,
    retry: false,
  });
  const [currentPw, setCurrentPw] = useState("");
  const [newPw, setNewPw] = useState("");
  const [confirmPw, setConfirmPw] = useState("");
  const [pwErrors, setPwErrors] = useState<Record<string, string>>({});
  const [pwBusy, setPwBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [nameDraft, setNameDraft] = useState<string | null>(null);
  const [nameBusy, setNameBusy] = useState(false);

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
      setTenantSession(null);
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
    await logout();
    queryClient.clear();
    navigate("/login", { replace: true });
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
      <PageHeader title="Settings" subtitle="Your account and safety." />
      {msg ? <div className="mb-4"><SuccessNote>{msg}</SuccessNote></div> : null}
      {err ? <div className="mb-4"><ErrorState message={err} /></div> : null}

      <section className="mb-6 rounded-xl border border-line bg-surface p-5" aria-label="Your account">
        <h2 className="mb-3 text-lg font-semibold">Your account</h2>
        <dl className="space-y-1.5 text-base">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <dt className="text-muted">Name</dt>
            <dd className="flex flex-wrap items-center gap-2">
              {nameDraft === null ? (
                <>
                  <span>{account?.displayName ?? "—"}</span>
                  <Button size="sm" variant="outline" onClick={() => setNameDraft(account?.displayName ?? "")}>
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
                  <Button size="sm" disabled={nameBusy} onClick={() => void doSaveName()}>
                    {nameBusy ? "Saving…" : "Save name"}
                  </Button>
                  <Button size="sm" variant="ghost" disabled={nameBusy} onClick={() => setNameDraft(null)}>
                    Cancel
                  </Button>
                </>
              )}
            </dd>
          </div>
          <div className="flex flex-wrap justify-between gap-2"><dt className="text-muted">Email</dt><dd><bdi>{account?.email ?? "—"}</bdi></dd></div>
          <div className="flex flex-wrap justify-between gap-2"><dt className="text-muted">Mobile</dt><dd><bdi>{account?.mobile ?? "—"}</bdi></dd></div>
          <div className="flex flex-wrap justify-between gap-2">
            <dt className="text-muted">Your account number</dt>
            <dd>
              <bdi className="font-mono text-sm">{account?.id ?? getTenantSession()?.user.id ?? "—"}</bdi>
              <span className="block text-sm text-muted">Give this number to a restaurant owner who wants to add you to their team.</span>
            </dd>
          </div>
        </dl>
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
        <Button variant="outline" className="mt-2" onClick={() => void doLogout()}>
          <LogOut className="h-5 w-5" aria-hidden /> Sign out
        </Button>
      </section>

      <AppearanceSection />

      <section className="mb-6 rounded-xl border border-line bg-surface p-5" aria-label="Password">
        <h2 className="mb-3 flex items-center gap-2 text-lg font-semibold">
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
          <Button disabled={pwBusy} onClick={() => void doChangePassword()}>
            {pwBusy ? "Please wait…" : "Change password"}
          </Button>
        </div>
        <p className="mt-3 text-sm text-muted">
          For your safety, changing your password signs you out everywhere — this device too. You will sign in again
          with your new password.
        </p>
      </section>

      {canReadStore ? (
      <section className="mb-6 rounded-xl border border-line bg-surface p-5" aria-label="Your public links">
        <h2 className="mb-2 text-lg font-semibold">Your public links</h2>
        {store.data ? (
          // The public address only works when the shop is open (Active)
          // and public — a Draft or private shop's link 404s for customers,
          // so never present it as live before then.
          store.data.isPublic && (store.data.status === 1 || store.data.status === "Active") ? (
            <p className="text-base">
              Your online menu:{" "}
              <a className="break-all font-semibold text-brand" href={`/s/${store.data.slug}`} target="_blank" rel="noreferrer">
                /s/{store.data.slug}
              </a>
              <span className="block text-sm text-muted">Share it on WhatsApp and print it as a QR code from the Branches page.</span>
            </p>
          ) : (
            <p className="text-base">
              Your online menu address will be{" "}
              <span className="break-all font-semibold">/s/{store.data.slug}</span>
              <span className="block text-sm text-muted">
                It does not work for customers yet — your shop is not open and public. Open it from My shop, then
                share this address.
              </span>
            </p>
          )
        ) : store.isError && !(store.error instanceof ApiProblem && store.error.isNotFound) ? (
          <p className="text-sm text-muted">
            Your shop link could not be loaded just now. {problemMessage(store.error)}
          </p>
        ) : store.isLoading ? (
          <p className="text-sm text-muted">Loading your shop link…</p>
        ) : (
          <p className="text-sm text-muted">Your shop is not set up yet.</p>
        )}
      </section>
      ) : null}

      <section className="rounded-xl border border-danger/40 bg-surface p-5" aria-label="Delete account">
        <h2 className="mb-2 flex items-center gap-2 text-lg font-semibold text-danger">
          <Trash2 className="h-5 w-5" aria-hidden /> Delete my account
        </h2>
        <p className="mb-3 text-sm text-muted">
          This closes your account straight away: you will be signed out now and will not be able to sign back in.
          It cannot be undone.
        </p>
        <Button variant="destructive" onClick={() => setDeleteOpen(true)}>
          <Trash2 className="h-5 w-5" aria-hidden /> Delete my account
        </Button>
      </section>

      <ConfirmDialog
        open={deleteOpen}
        title="Delete your account now?"
        body="Your account will be closed straight away. You will be signed out now, on every device, and you will not be able to sign back in. This cannot be undone."
        confirmLabel="Yes, delete my account"
        destructive
        onClose={() => setDeleteOpen(false)}
        onConfirm={() => {
          setDeleteOpen(false);
          void (async () => {
            try {
              await requestAccountDeletion();
              // The account is deactivated and every session revoked in
              // the same operation — clear locally and leave the app.
              setTenantSession(null);
              queryClient.clear();
              navigate("/login?deleted=1", { replace: true });
            } catch (e) {
              setErr(problemMessage(e));
            }
          })();
        }}
      />
    </div>
  );
}
