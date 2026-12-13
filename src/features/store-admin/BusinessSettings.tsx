import { useEffect, useState } from "react";
import { PERM } from "@/lib/permissions";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, History, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ConfirmDialog, Field, ErrorState, SuccessNote, problemMessage } from "@/components/shared";
import { useBusyGuard } from "@/features/catalog/catalogUi";
import { useCurrentTenant, usePermissions } from "@/lib/auth/useSession";
import { auditApi, downloadCsv, tenantApi, type AuditEntry } from "./api";

/**
 * "Shop settings" extras that live under My shop (there is no separate
 * business-settings route yet): the business (tenant) name, the business's
 * named settings, store + menu activity, and CSV downloads. Every block is
 * permission-gated with the same permission the backend enforces — a block
 * the signed-in person may not use is not rendered at all.
 */
export function BusinessSettings() {
  const { can, canTenant } = usePermissions();
  const tenant = useCurrentTenant();
  const tenantId = tenant?.tenantId ?? "";
  if (!tenantId) return null;
  return (
    <>
      {can(PERM.tenantsRead) ? <BusinessProfile tenantId={tenantId} canUpdate={can(PERM.tenantsUpdate)} /> : null}
      {can(PERM.tenantsSettingsRead) ? (
        <BusinessSettingRows tenantId={tenantId} canUpdate={can(PERM.tenantsSettingsUpdate)} />
      ) : null}
      {canTenant(PERM.catalogManage) ? <Downloads /> : null}
      {can(PERM.storeView) || can(PERM.catalogView) ? (
        <ShopActivity showStore={can(PERM.storeView)} showCatalog={can(PERM.catalogView)} />
      ) : null}
    </>
  );
}

function BusinessProfile({ tenantId, canUpdate }: { tenantId: string; canUpdate: boolean }) {
  const queryClient = useQueryClient();
  const { busy, guard } = useBusyGuard();
  const profile = useQuery({
    queryKey: ["tenants", tenantId, "profile"],
    queryFn: () => tenantApi.getTenant(tenantId),
  });
  const [name, setName] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    if (profile.data) setName(profile.data.name ?? "");
  }, [profile.data]);

  return (
    <section className="mb-6 rounded-xl border border-line bg-surface p-5" aria-label="Your business">
      <h2 className="mb-2 text-lg font-semibold">Your business</h2>
      <p className="mb-4 text-sm text-muted">
        This is the name of your business account with Dastarkhwan — for bills and records. Customers see your shop
        name above, not this one.
      </p>
      {msg ? <div className="mb-3"><SuccessNote>{msg}</SuccessNote></div> : null}
      {err ? <div className="mb-3"><ErrorState message={err} /></div> : null}
      {profile.isError ? (
        <ErrorState message={problemMessage(profile.error)} onRetry={() => void profile.refetch()} />
      ) : (
        <>
          <Field
            label="Business name"
            htmlFor="tenantName"
            error={name.trim().length > 200 ? "Your business name can be at most 200 characters." : undefined}
          >
            <Input id="tenantName" value={name} onChange={(e) => setName(e.target.value)} disabled={!canUpdate} />
          </Field>
          {canUpdate ? (
            <Button
              variant="outline"
              disabled={busy || !name.trim() || name.trim().length > 200 || name.trim() === (profile.data?.name ?? "")}
              onClick={() =>
                void guard(async () => {
                  setErr(null);
                  setMsg(null);
                  try {
                    await tenantApi.updateTenant(tenantId, name.trim());
                    setMsg("Business name saved.");
                    await queryClient.invalidateQueries({ queryKey: ["tenants"] });
                  } catch (e) {
                    setErr(problemMessage(e));
                  }
                })
              }
            >
              {busy ? "Saving…" : "Save business name"}
            </Button>
          ) : null}
        </>
      )}
    </section>
  );
}

const settingProblem = (key: string, value: string): string | null => {
  const k = key.trim().toLowerCase();
  if (!k) return "Please write the setting name.";
  if (k.length > 100) return "The setting name is too long — at most 100 characters.";
  if (!/^[a-z0-9]+([._-][a-z0-9]+)*$/.test(k))
    return "The setting name may only use small letters, numbers and . _ - between them, like general.timezone.";
  if (value.length > 4000) return "The setting value is too long — at most 4000 characters.";
  return null;
};

function BusinessSettingRows({ tenantId, canUpdate }: { tenantId: string; canUpdate: boolean }) {
  const queryClient = useQueryClient();
  const { busy, guard } = useBusyGuard();
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const settings = useQuery({
    queryKey: ["tenants", tenantId, "settings"],
    queryFn: () => tenantApi.listSettings(tenantId),
  });
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [newKey, setNewKey] = useState("");
  const [newValue, setNewValue] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const run = (fn: () => Promise<unknown>, ok: string) =>
    guard(async () => {
      setErr(null);
      setMsg(null);
      try {
        await fn();
        setMsg(ok);
        await queryClient.invalidateQueries({ queryKey: ["tenants", tenantId, "settings"] });
      } catch (e) {
        setErr(problemMessage(e));
      }
    });

  return (
    <section className="mb-6 rounded-xl border border-line bg-surface p-5" aria-label="Advanced business settings">
      <details>
      <summary className="min-h-touchlg cursor-pointer text-lg font-semibold">Advanced business settings</summary>
      <p className="mb-4 text-sm text-muted">
        Named settings saved on your business account. Only change these if Dastarkhwan support asks you to — most
        shops never need them.
      </p>
      {msg ? <div className="mb-3"><SuccessNote>{msg}</SuccessNote></div> : null}
      {err ? <div className="mb-3"><ErrorState message={err} /></div> : null}
      {settings.isError ? (
        <ErrorState message={problemMessage(settings.error)} onRetry={() => void settings.refetch()} />
      ) : (settings.data ?? []).length === 0 ? (
        <p className="mb-3 text-sm text-muted">No settings saved yet.</p>
      ) : (
        <ul className="mb-4 space-y-3">
          {(settings.data ?? []).map((s) => (
            <li key={s.key} className="flex flex-wrap items-end gap-2">
              <div className="min-w-[180px] flex-1">
                <Field label={s.key} htmlFor={`setting-${s.key}`}>
                  <Input
                    id={`setting-${s.key}`}
                    value={drafts[s.key] ?? s.value}
                    onChange={(e) => setDrafts((d) => ({ ...d, [s.key]: e.target.value }))}
                    disabled={!canUpdate}
                  />
                </Field>
              </div>
              {canUpdate ? (
                <>
                  <Button
                    variant="outline"
                    disabled={busy || (drafts[s.key] ?? s.value) === s.value}
                    onClick={() => {
                      const problem = settingProblem(s.key, drafts[s.key] ?? s.value);
                      if (problem) {
                        setErr(problem);
                        return;
                      }
                      void run(() => tenantApi.setSetting(tenantId, s.key, drafts[s.key] ?? s.value), "Setting saved.");
                    }}
                  >
                    Save
                  </Button>
                  <Button
                    variant="ghost"
                    aria-label={`Remove setting ${s.key}`}
                    disabled={busy}
                    onClick={() => setConfirmDelete(s.key)}
                  >
                    <Trash2 className="h-4 w-4" aria-hidden /> Remove
                  </Button>
                </>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {canUpdate ? (
        <div className="flex flex-wrap items-end gap-2">
          <div className="min-w-[160px] flex-1">
            <Field label="New setting name" htmlFor="newSettingKey">
              <Input id="newSettingKey" value={newKey} onChange={(e) => setNewKey(e.target.value)} />
            </Field>
          </div>
          <div className="min-w-[160px] flex-1">
            <Field label="Value" htmlFor="newSettingValue">
              <Input id="newSettingValue" value={newValue} onChange={(e) => setNewValue(e.target.value)} />
            </Field>
          </div>
          <Button
            variant="outline"
            disabled={busy || !newKey.trim()}
            onClick={() => {
              const problem = settingProblem(newKey, newValue);
              if (problem) {
                setErr(problem);
                return;
              }
              void run(async () => {
                await tenantApi.setSetting(tenantId, newKey.trim(), newValue);
                setNewKey("");
                setNewValue("");
              }, "Setting saved.");
            }}
          >
            Add setting
          </Button>
        </div>
      ) : null}
      </details>
      <ConfirmDialog
        open={confirmDelete !== null}
        title="Remove this setting?"
        body={`The setting “${confirmDelete ?? ""}” will be removed from your business account.`}
        confirmLabel="Remove setting"
        destructive
        busy={busy}
        onClose={() => setConfirmDelete(null)}
        onConfirm={() => {
          const key = confirmDelete;
          setConfirmDelete(null);
          if (key) void run(() => tenantApi.deleteSetting(tenantId, key), "Setting removed.");
        }}
      />
    </section>
  );
}

function Downloads() {
  const [err, setErr] = useState<string | null>(null);
  const { busy, guard } = useBusyGuard();
  return (
    <section className="mb-6 rounded-xl border border-line bg-surface p-5" aria-label="Downloads">
      <h2 className="mb-2 text-lg font-semibold">Downloads</h2>
      <p className="mb-4 text-sm text-muted">
        Your menu as a spreadsheet file (CSV) — open it in Excel or Google Sheets. To download orders, use the
        button on the Reports page.
      </p>
      {err ? <div className="mb-3"><ErrorState message={err} /></div> : null}
      <Button
        variant="outline"
        disabled={busy}
        onClick={() =>
          void guard(async () => {
            try {
              await downloadCsv("/catalog/export.csv", "dastarkhwan-menu.csv");
            } catch (e) {
              setErr(problemMessage(e));
            }
          })
        }
      >
        <Download className="h-5 w-5" aria-hidden /> Download my menu (CSV)
      </Button>
    </section>
  );
}

function ShopActivity({ showStore, showCatalog }: { showStore: boolean; showCatalog: boolean }) {
  const store = useQuery({ queryKey: ["store", "audit"], queryFn: auditApi.storeAudit, enabled: showStore });
  const catalog = useQuery({ queryKey: ["catalog", "audit"], queryFn: auditApi.catalogAudit, enabled: showCatalog });
  const rows: { entry: AuditEntry; source: string }[] = [
    ...(showStore ? (store.data?.items ?? []).map((entry) => ({ entry, source: "Shop" })) : []),
    ...(showCatalog ? (catalog.data?.items ?? []).map((entry) => ({ entry, source: "Menu" })) : []),
  ].sort((a, b) => (a.entry.occurredAtUtc < b.entry.occurredAtUtc ? 1 : -1));

  return (
    <section className="mb-6 rounded-xl border border-line bg-surface p-5" aria-label="Recent shop and menu activity">
      <h2 className="mb-2 flex items-center gap-2 text-lg font-semibold">
        <History className="h-5 w-5 text-brand" aria-hidden /> Recent shop &amp; menu activity
      </h2>
      <p className="mb-3 text-sm text-muted">The latest changes to your shop and menu — so you can always see what changed.</p>
      {store.isError || catalog.isError ? (
        <ErrorState
          message={problemMessage(store.error ?? catalog.error)}
          onRetry={() => {
            void store.refetch();
            void catalog.refetch();
          }}
        />
      ) : rows.length === 0 ? (
        <p className="text-sm text-muted">Nothing to show yet.</p>
      ) : (
        <ul className="divide-y divide-line">
          {rows.slice(0, 30).map(({ entry, source }) => (
            <li key={`${source}-${entry.id}`} className="py-2 text-sm">
              <span className="font-medium">{plainOperation(entry.operation)}</span>{" "}
              <span className="text-muted">
                · {source} · {plainEntity(entry.entityType)}
                {entry.occurredAtUtc ? ` · ${new Date(entry.occurredAtUtc).toLocaleString("en-PK")}` : ""}
                {entry.reason ? ` · ${entry.reason}` : ""}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Plain words for audit codes — owners never see raw operation names. */
function plainOperation(op: string): string {
  const words = op.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[._-]/g, " ").toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}
function plainEntity(entity: string): string {
  return plainOperation(entity.replace(/^Store/, "").replace(/^Catalog/, "") || entity).toLowerCase();
}
