import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Globe, KeyRound, LogOut, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/input";
import { Field, PageHeader, ErrorState, SuccessNote, ConfirmDialog, problemMessage } from "@/components/shared";
import { applyLanguage, initialLanguage, type AppLanguage } from "@/lib/i18n";
import { getTenantSession } from "@/lib/auth/session";
import { useMyTenants, useTenantSession } from "@/lib/auth/useSession";
import { changePassword, logout, requestAccountDeletion, switchTenant } from "@/features/auth/api";
import { PasswordInput } from "@/features/auth/pages";
import { storeApi } from "@/features/store-admin/api";

export default function SettingsPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { user } = useTenantSession();
  const tenants = useMyTenants();
  const store = useQuery({ queryKey: ["store"], queryFn: storeApi.getStore });
  const [lang, setLang] = useState<AppLanguage>(initialLanguage());
  const [currentPw, setCurrentPw] = useState("");
  const [newPw, setNewPw] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);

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
      <PageHeader title="Settings" subtitle="Your account, language and safety." />
      {msg ? <div className="mb-4"><SuccessNote>{msg}</SuccessNote></div> : null}
      {err ? <div className="mb-4"><ErrorState message={err} /></div> : null}

      <section className="mb-6 rounded-xl border border-line bg-surface p-5" aria-label="Your account">
        <h2 className="mb-3 text-lg font-semibold">Your account</h2>
        <dl className="space-y-1.5 text-base">
          <div className="flex flex-wrap justify-between gap-2"><dt className="text-muted">Name</dt><dd>{user?.displayName ?? "—"}</dd></div>
          <div className="flex flex-wrap justify-between gap-2"><dt className="text-muted">Email</dt><dd><bdi>{user?.email ?? "—"}</bdi></dd></div>
          <div className="flex flex-wrap justify-between gap-2"><dt className="text-muted">Mobile</dt><dd><bdi>{user?.mobile ?? "—"}</bdi></dd></div>
          <div className="flex flex-wrap justify-between gap-2">
            <dt className="text-muted">Your account number</dt>
            <dd>
              <bdi className="font-mono text-sm">{user?.id ?? getTenantSession()?.user.id ?? "—"}</bdi>
              <span className="block text-sm text-muted">Give this number to a restaurant owner who wants to add you to their team.</span>
            </dd>
          </div>
        </dl>
        {(tenants.data ?? []).length > 1 ? (
          <div className="mt-4 max-w-sm">
            <Field label="Switch business" htmlFor="switchTenant">
              <Select
                id="switchTenant"
                value={tenants.data?.find((t) => t.isDefault)?.tenantId ?? ""}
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

      <section className="mb-6 rounded-xl border border-line bg-surface p-5" aria-label="Language">
        <h2 className="mb-3 flex items-center gap-2 text-lg font-semibold">
          <Globe className="h-5 w-5 text-brand" aria-hidden /> Language / زبان
        </h2>
        <div className="max-w-sm">
          <Field label="Choose your language" htmlFor="lang">
            <Select
              id="lang"
              value={lang}
              onChange={(e) => {
                const next = e.target.value as AppLanguage;
                setLang(next);
                applyLanguage(next);
              }}
            >
              <option value="en">English</option>
              <option value="ur">اردو (Urdu)</option>
            </Select>
          </Field>
        </div>
        <p className="text-sm text-muted">Urdu covers the customer menu and the main screens first; the rest is being translated step by step.</p>
      </section>

      <section className="mb-6 rounded-xl border border-line bg-surface p-5" aria-label="Password">
        <h2 className="mb-3 flex items-center gap-2 text-lg font-semibold">
          <KeyRound className="h-5 w-5 text-brand" aria-hidden /> Change password
        </h2>
        <div className="max-w-md">
          <Field label="Current password" htmlFor="curPw">
            <PasswordInput label="Current password" id="curPw" value={currentPw} onChange={(e) => setCurrentPw(e.target.value)} />
          </Field>
          <Field label="New password" htmlFor="newPw">
            <PasswordInput label="New password" id="newPw" autoComplete="new-password" value={newPw} onChange={(e) => setNewPw(e.target.value)} />
          </Field>
          <Button
            disabled={!currentPw || newPw.length < 8}
            onClick={() =>
              void (async () => {
                setErr(null);
                setMsg(null);
                try {
                  await changePassword(currentPw, newPw);
                  setCurrentPw("");
                  setNewPw("");
                  setMsg("Password changed. Other devices have been signed out.");
                } catch (e) {
                  setErr(problemMessage(e));
                }
              })()
            }
          >
            Change password
          </Button>
        </div>
        <p className="mt-3 text-sm text-muted">For your safety, changing your password signs out your other devices.</p>
      </section>

      <section className="mb-6 rounded-xl border border-line bg-surface p-5" aria-label="Your public links">
        <h2 className="mb-2 text-lg font-semibold">Your public links</h2>
        {store.data ? (
          <p className="text-base">
            Your online menu:{" "}
            <a className="font-semibold text-brand" href={`/s/${store.data.slug}`} target="_blank" rel="noreferrer">
              /s/{store.data.slug}
            </a>
            <span className="block text-sm text-muted">Share it on WhatsApp and print it as a QR code from the Branches page.</span>
          </p>
        ) : (
          <p className="text-sm text-muted">Your shop is not set up yet.</p>
        )}
      </section>

      <section className="rounded-xl border border-danger/40 bg-surface p-5" aria-label="Delete account">
        <h2 className="mb-2 flex items-center gap-2 text-lg font-semibold text-danger">
          <Trash2 className="h-5 w-5" aria-hidden /> Delete my account
        </h2>
        <p className="mb-3 text-sm text-muted">This asks us to delete your account. It cannot be undone once done.</p>
        <Button variant="destructive" onClick={() => setDeleteOpen(true)}>
          Ask to delete my account
        </Button>
      </section>

      <ConfirmDialog
        open={deleteOpen}
        title="Ask to delete your account?"
        body="We will start the deletion process for your account. This cannot be undone."
        confirmLabel="Yes, ask for deletion"
        destructive
        typed="DELETE"
        onClose={() => setDeleteOpen(false)}
        onConfirm={() => {
          setDeleteOpen(false);
          void (async () => {
            try {
              await requestAccountDeletion();
              setMsg("Your deletion request has been sent.");
            } catch (e) {
              setErr(problemMessage(e));
            }
          })();
        }}
      />
    </div>
  );
}
