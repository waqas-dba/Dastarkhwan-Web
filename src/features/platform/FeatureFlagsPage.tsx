import { useMemo, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Flag, Plus, Search } from "lucide-react";
import {
  ConfirmDialog,
  EmptyState,
  ErrorState,
  Field,
  PageHeader,
} from "@/components/shared";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input, Select, Textarea } from "@/components/ui/input";
import { Badge, Skeleton, Switch } from "@/components/ui/misc";
import { formatDateTime } from "@/lib/format";
import { BUNDLED_KNOWN_FEATURE_KEYS } from "./featureKeys";
import {
  LIFECYCLE_OPTIONS,
  OVERRIDE_STATE,
  OWNING_MODULES,
  auditOperationLabel,
  createFeatureFlag,
  emptyFlagForm,
  environmentLabel,
  environmentOptions,
  flagFormFromDto,
  lifecycleLabel,
  lifecycleOption,
  listFeatureFlagAudit,
  listFeatureFlags,
  removeTenantOverride,
  setTenantOverride,
  updateFeatureFlag,
  validateFeatureFlagForm,
  type FeatureFlagDto,
  type FeatureFlagForm,
  type OverrideStateValue,
} from "./featureFlags";
import { TenantPicker } from "./pickers";
import type { TenantDto } from "./api";
import { P, isGuid, usePlatformAccess } from "./platformAccess";
import { Feedback, TableShell, TenantCell, errText, tdCls, thCls } from "./shared";
import { shortId } from "./contract";

const AUDIT_PAGE_SIZE = 50;

/**
 * Feature flags (VER-02): platform release gates. This screen is the
 * only place flags change; the whole page sits behind
 * platform.feature_flags.manage (view gate + no query fires without
 * it), and the backend re-checks in-layer. Plain stage words, the
 * emergency stop always asks for a reason, and every change lands in
 * the history below. A flag is not a plan feature and not a job
 * permission — all three must pass for a shop to use a feature.
 */
export default function FeatureFlagsPage() {
  const { can } = usePlatformAccess();
  const allowed = can(P.featureFlagsManage);
  const qc = useQueryClient();
  const [search, setSearch] = useState("");
  const [success, setSuccess] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<FeatureFlagDto | "new" | null>(null);
  const [overridesFor, setOverridesFor] = useState<FeatureFlagDto | null>(null);
  const [stopFor, setStopFor] = useState<FeatureFlagDto | null>(null);
  const [showHistory, setShowHistory] = useState(false);

  const flags = useQuery({
    queryKey: ["platform", "feature-flags"],
    queryFn: listFeatureFlags,
    enabled: allowed,
  });

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ["platform", "feature-flags"] });
    void qc.invalidateQueries({ queryKey: ["platform", "feature-flags", "audit"] });
  };
  const done = (message: string) => {
    setSuccess(message);
    setError(null);
    refresh();
  };
  const failed = (e: unknown) => {
    setError(errText(e));
    setSuccess(null);
  };

  const all = flags.data ?? [];
  const q = search.trim().toLowerCase();
  const visible = q
    ? all.filter(
        (f) =>
          f.key.toLowerCase().includes(q)
          || f.name.toLowerCase().includes(q)
          || f.owningModule.toLowerCase().includes(q),
      )
    : all;

  if (!allowed) {
    return (
      <div>
        <PageHeader title="Feature flags" />
        <EmptyState
          title="You don't have access to feature flags"
          body="Feature flags are managed by platform administration only. Ask a platform administrator if you need a flag changed."
        />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <PageHeader
        title="Feature flags"
        subtitle="Release switches for the whole platform. A flag being on is not enough by itself — the shop's plan must include the feature and the person must hold the job permission too."
        action={
          <Button size="sm" onClick={() => setEditing("new")}>
            <Plus className="h-4 w-4" aria-hidden /> New flag
          </Button>
        }
      />
      <Feedback success={success} error={error} />
      {all.length > 0 ? (
        <div className="relative">
          <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden />
          <Input
            aria-label="Search feature flags"
            placeholder="Search by name, key or part of the system"
            className="ps-9"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
      ) : null}

      {flags.isLoading ? (
        <div className="space-y-3" role="status" aria-label="Loading">
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
        </div>
      ) : flags.isError ? (
        <ErrorState message="Feature flags could not be loaded." onRetry={() => void flags.refetch()} />
      ) : all.length === 0 ? (
        <EmptyState
          title="No feature flags yet"
          body="Nothing is gated by a flag right now. Create the first flag when a feature needs a careful release or an emergency stop."
          action={
            <Button size="sm" onClick={() => setEditing("new")}>
              <Plus className="h-4 w-4" aria-hidden /> New flag
            </Button>
          }
        />
      ) : visible.length === 0 ? (
        <EmptyState title="No flags match your search" body="Try a different name or key." />
      ) : (
        <TableShell minWidthClassName="min-w-[720px]">
          <thead>
            <tr className="border-b border-line">
              <th className={thCls}>Flag</th>
              <th className={thCls}>Stage</th>
              <th className={thCls}>Default</th>
              <th className={thCls}>Environments</th>
              <th className={thCls}>Businesses set individually</th>
              <th className={thCls}>Actions</th>
            </tr>
          </thead>
          <tbody>
            {visible.map((flag) => {
              const stage = lifecycleOption(flag.lifecycle);
              const allowCount = flag.overrides.filter((o) => o.state === OVERRIDE_STATE.Allow).length;
              const blockCount = flag.overrides.length - allowCount;
              return (
                <tr key={flag.key} className="border-b border-line/60 last:border-0">
                  <td className={tdCls}>
                    <span className="font-medium">{flag.name}</span>
                    <span className="block font-mono text-xs text-muted">{flag.key}</span>
                    <span className="block text-xs text-muted">
                      {flag.owningModule}
                      {flag.introducedInRelease ? ` · since ${flag.introducedInRelease}` : ""}
                      {flag.entitlementKeyDependency
                        ? ` · also needs plan feature ${flag.entitlementKeyDependency}`
                        : ""}
                    </span>
                    {flag.killSwitch ? (
                      <Badge tone="danger" className="mt-1">Emergency stop on — off for everyone</Badge>
                    ) : null}
                  </td>
                  <td className={tdCls}>
                    <Badge tone={stage.tone}>{stage.label}</Badge>
                  </td>
                  <td className={tdCls}>{flag.defaultEnabled ? "On" : "Off"}</td>
                  <td className={tdCls}>{flag.environments.map(environmentLabel).join(", ") || "None"}</td>
                  <td className={tdCls}>
                    {flag.overrides.length === 0
                      ? "None"
                      : `${allowCount} turned on · ${blockCount} turned off`}
                  </td>
                  <td className={tdCls}>
                    <span className="flex flex-wrap gap-1.5">
                      <Button size="sm" variant="outline" onClick={() => setEditing(flag)}>
                        Change
                      </Button>
                      <Button size="sm" variant="outline" onClick={() => setOverridesFor(flag)}>
                        Businesses
                      </Button>
                      {flag.killSwitch ? (
                        <Button size="sm" variant="outline" onClick={() => setStopFor(flag)}>
                          Release stop
                        </Button>
                      ) : (
                        <Button size="sm" variant="destructive" onClick={() => setStopFor(flag)}>
                          Emergency stop
                        </Button>
                      )}
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </TableShell>
      )}

      <div>
        <Button
          size="sm"
          variant="outline"
          aria-expanded={showHistory}
          onClick={() => setShowHistory((v) => !v)}
        >
          {showHistory ? "Hide history" : "Show history"}
        </Button>
        {showHistory ? <FlagHistory flags={all} /> : null}
      </div>

      {editing ? (
        <FlagFormDialog
          editing={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={(flag, mode) => {
            setEditing(null);
            done(
              mode === "created"
                ? `Flag ${flag.key} created. It is ${lifecycleLabel(flag.lifecycle).toLowerCase()} and ${flag.defaultEnabled ? "on" : "off"} by default.`
                : `Flag ${flag.key} saved.`,
            );
          }}
        />
      ) : null}

      {overridesFor ? (
        <OverridesDialog
          // Re-read the freshest copy after each save so the list inside
          // the dialog never shows stale settings.
          flag={all.find((f) => f.key === overridesFor.key) ?? overridesFor}
          onClose={() => setOverridesFor(null)}
          onChanged={done}
          onError={failed}
        />
      ) : null}

      {stopFor ? (
        <KillSwitchDialog
          flag={stopFor}
          onClose={() => setStopFor(null)}
          onDone={(message) => {
            setStopFor(null);
            done(message);
          }}
        />
      ) : null}
    </div>
  );
}

function FlagFormDialog({
  editing,
  onClose,
  onSaved,
}: {
  editing: FeatureFlagDto | null;
  onClose: () => void;
  onSaved: (flag: FeatureFlagDto, mode: "created" | "edited") => void;
}) {
  const [form, setForm] = useState<FeatureFlagForm>(() =>
    editing ? flagFormFromDto(editing) : emptyFlagForm(),
  );
  const [submitted, setSubmitted] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const errors = submitted ? validateFeatureFlagForm(form, !editing) : {};
  const stage = lifecycleOption(form.lifecycle);
  const envOptions = useMemo(
    () => environmentOptions(editing?.environments ?? []),
    [editing],
  );
  // Plan-feature dependency choices: the bundled catalogue mirror. A
  // value already saved that this build does not know stays selectable
  // so editing never silently drops it.
  const dependencyOptions = useMemo(() => {
    const known = BUNDLED_KNOWN_FEATURE_KEYS.map((k) => ({ key: k.key, name: k.name }));
    if (
      form.entitlementKeyDependency
      && !known.some((k) => k.key === form.entitlementKeyDependency)
    ) {
      known.push({ key: form.entitlementKeyDependency, name: form.entitlementKeyDependency });
    }
    return known;
  }, [form.entitlementKeyDependency]);

  const set = <K extends keyof FeatureFlagForm>(key: K, value: FeatureFlagForm[K]) => {
    setForm((f) => ({ ...f, [key]: value }));
    setServerError(null);
  };

  const saveMut = useMutation({
    mutationFn: () =>
      editing ? updateFeatureFlag(editing.key, form) : createFeatureFlag(form),
    onSuccess: (flag) => onSaved(flag, editing ? "edited" : "created"),
    onError: (e) => setServerError(errText(e)),
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    setSubmitted(true);
    if (Object.keys(validateFeatureFlagForm(form, !editing)).length > 0) return;
    saveMut.mutate();
  }

  return (
    <Dialog
      open
      onClose={saveMut.isPending ? () => {} : onClose}
      title={editing ? `Change flag — ${editing.name}` : "New feature flag"}
      size="md"
      footer={
        <div className="flex gap-2">
          <Button variant="outline" className="flex-1" disabled={saveMut.isPending} onClick={onClose}>
            Go back
          </Button>
          <Button className="flex-1" disabled={saveMut.isPending} onClick={submit}>
            {saveMut.isPending ? "Saving…" : editing ? "Save flag" : "Create flag"}
          </Button>
        </div>
      }
    >
      <form onSubmit={submit} noValidate>
        <Feedback error={serverError} />
        {editing ? (
          <p className="mb-3 text-sm text-muted">
            Key <span className="font-mono text-ink">{editing.key}</span> · {editing.owningModule} ·
            revision {editing.configRevision}. The key and the part of the system cannot be changed.
          </p>
        ) : (
          <>
            <Field
              label="Key"
              htmlFor="flag-key"
              helper="Dotted lowercase, for example reports.advanced. This cannot be changed later."
              error={errors.key}
            >
              <Input
                id="flag-key"
                value={form.key}
                onChange={(e) => set("key", e.target.value)}
                placeholder="reports.advanced"
                autoComplete="off"
              />
            </Field>
            <Field label="Part of the system it controls" htmlFor="flag-module" error={errors.owningModule}>
              <Select
                id="flag-module"
                value={form.owningModule}
                onChange={(e) => set("owningModule", e.target.value)}
              >
                {OWNING_MODULES.map((m) => (
                  <option key={m} value={m}>{m}</option>
                ))}
              </Select>
            </Field>
            <p className="mb-3 text-sm text-muted">
              Sign-in, permissions and tenant lifecycle can never be gated by a flag, so they are
              not in this list.
            </p>
          </>
        )}
        <Field label="Plain name" htmlFor="flag-name" error={errors.name}>
          <Input
            id="flag-name"
            value={form.name}
            maxLength={160}
            onChange={(e) => set("name", e.target.value)}
            placeholder="Advanced reports"
          />
        </Field>
        <Field label="Description" htmlFor="flag-description" optional error={errors.description}>
          <Textarea
            id="flag-description"
            value={form.description}
            maxLength={1000}
            onChange={(e) => set("description", e.target.value)}
            placeholder="What this flag turns on, and when it should be removed."
          />
        </Field>
        <Field label="Stage" htmlFor="flag-lifecycle" helper={stage.help} error={errors.lifecycle}>
          <Select
            id="flag-lifecycle"
            value={form.lifecycle}
            onChange={(e) => set("lifecycle", Number(e.target.value))}
          >
            {LIFECYCLE_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>{o.label}</option>
            ))}
          </Select>
        </Field>
        <Switch
          checked={form.defaultEnabled}
          onChange={(v) => set("defaultEnabled", v)}
          label="On by default when Released (businesses not set individually)"
        />
        <Field
          label="Environments"
          htmlFor="flag-environments"
          helper="The flag can only be on in these environments. Choosing none would turn it off everywhere, so at least one is required."
          error={errors.environments}
        >
          <div id="flag-environments" className="flex flex-wrap gap-x-4 gap-y-1">
            {envOptions.map((env) => (
              <label key={env} className="flex min-h-touch items-center gap-2 text-sm lg:min-h-control">
                <input
                  type="checkbox"
                  className="h-4 w-4"
                  checked={form.environments.some(
                    (e) => e.toLowerCase() === env.toLowerCase(),
                  )}
                  onChange={(e) =>
                    set(
                      "environments",
                      e.target.checked
                        ? [...form.environments, env]
                        : form.environments.filter(
                            (x) => x.toLowerCase() !== env.toLowerCase(),
                          ),
                    )
                  }
                />
                {environmentLabel(env)}
              </label>
            ))}
          </div>
        </Field>
        <Field
          label="Also needs this plan feature"
          htmlFor="flag-dependency"
          optional
          helper="For the record only — the flag never gives a shop a plan feature. Shops still need a plan that includes it."
          error={errors.entitlementKeyDependency}
        >
          <Select
            id="flag-dependency"
            value={form.entitlementKeyDependency}
            onChange={(e) => set("entitlementKeyDependency", e.target.value)}
          >
            <option value="">No plan feature needed</option>
            {dependencyOptions.map((k) => (
              <option key={k.key} value={k.key}>{k.name} ({k.key})</option>
            ))}
          </Select>
        </Field>
        <Field label="Introduced in release" htmlFor="flag-release" optional error={errors.introducedInRelease}>
          <Input
            id="flag-release"
            value={form.introducedInRelease}
            maxLength={40}
            onChange={(e) => set("introducedInRelease", e.target.value)}
            placeholder="e.g. 2026.12.20"
          />
        </Field>
        {editing ? (
          <>
            <Switch
              checked={form.killSwitch}
              onChange={(v) => set("killSwitch", v)}
              label="Emergency stop — off for every business, right away"
            />
            {form.killSwitch ? (
              <p className="mb-2 rounded-control bg-danger/10 px-3 py-2 text-sm font-medium text-danger" role="note">
                While the emergency stop is on, no business gets this feature — not even businesses
                turned on individually. Releasing the stop returns the flag to its stage settings.
              </p>
            ) : null}
          </>
        ) : null}
        <Field
          label={form.killSwitch ? "Reason (required for the emergency stop)" : "Reason for this change"}
          htmlFor="flag-reason"
          optional={!form.killSwitch}
          helper="Kept in the flag history."
          error={errors.reason}
        >
          <Textarea
            id="flag-reason"
            value={form.reason}
            maxLength={500}
            onChange={(e) => set("reason", e.target.value)}
          />
        </Field>
      </form>
    </Dialog>
  );
}

/** Engage/release the emergency stop without opening the full form.
 *  Engaging needs a reason (backend refuses without one); both
 *  directions confirm first because every business is affected. */
function KillSwitchDialog({
  flag,
  onClose,
  onDone,
}: {
  flag: FeatureFlagDto;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const engaging = !flag.killSwitch;
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const mut = useMutation({
    mutationFn: () => {
      const form = flagFormFromDto(flag);
      form.killSwitch = engaging;
      form.reason = reason;
      return updateFeatureFlag(flag.key, form);
    },
    onSuccess: () =>
      onDone(
        engaging
          ? `Emergency stop engaged for ${flag.key}. It is now off for every business.`
          : `Emergency stop released for ${flag.key}. Its stage settings apply again.`,
      ),
    onError: (e) => setError(errText(e)),
  });

  return (
    <Dialog
      open
      onClose={mut.isPending ? () => {} : onClose}
      title={engaging ? `Emergency stop — ${flag.name}?` : `Release emergency stop — ${flag.name}?`}
      size="sm"
      footer={
        <div className="flex gap-2">
          <Button variant="outline" className="flex-1" disabled={mut.isPending} onClick={onClose}>
            Go back
          </Button>
          <Button
            variant={engaging ? "destructive" : "primary"}
            className="flex-1"
            disabled={mut.isPending || (engaging && !reason.trim())}
            onClick={() => mut.mutate()}
          >
            {mut.isPending ? "Please wait…" : engaging ? "Engage emergency stop" : "Release stop"}
          </Button>
        </div>
      }
    >
      <Feedback error={error} />
      <p className="mb-3 text-sm leading-snug text-ink">
        {engaging
          ? "This turns the feature off for every business right away, including businesses turned on individually. The flag keeps its stage, so releasing the stop later restores it exactly."
          : "The flag returns to its stage and default settings, and businesses set individually apply again."}
      </p>
      <Field
        label={engaging ? "Reason (required)" : "Reason"}
        htmlFor="kill-reason"
        optional={!engaging}
        helper="Kept in the flag history."
      >
        <Textarea
          id="kill-reason"
          value={reason}
          maxLength={500}
          onChange={(e) => setReason(e.target.value)}
          placeholder={engaging ? "What is wrong, and why must it stop now?" : undefined}
        />
      </Field>
    </Dialog>
  );
}

/** Per-business Allow/Block settings for one flag. */
function OverridesDialog({
  flag,
  onClose,
  onChanged,
  onError,
}: {
  flag: FeatureFlagDto;
  onClose: () => void;
  onChanged: (message: string) => void;
  onError: (e: unknown) => void;
}) {
  const { can } = usePlatformAccess();
  const canSearchTenants = can(P.tenantsPlatform);
  const [tenant, setTenant] = useState<TenantDto | null>(null);
  const [tenantIdText, setTenantIdText] = useState("");
  const [state, setState] = useState<OverrideStateValue>(OVERRIDE_STATE.Allow);
  const [reason, setReason] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [localSuccess, setLocalSuccess] = useState<string | null>(null);
  const [removeTarget, setRemoveTarget] = useState<string | null>(null);
  const [removeReason, setRemoveReason] = useState("");

  const setMut = useMutation({
    mutationFn: (tenantId: string) => setTenantOverride(flag.key, tenantId, state, reason),
    onSuccess: () => {
      setTenant(null);
      setTenantIdText("");
      setReason("");
      setLocalSuccess(
        state === OVERRIDE_STATE.Allow
          ? "Business turned on individually."
          : "Business turned off individually.",
      );
      onChanged(
        state === OVERRIDE_STATE.Allow
          ? `Business turned on individually for ${flag.key}.`
          : `Business turned off individually for ${flag.key}.`,
      );
    },
    onError: (e) => setFormError(errText(e)),
  });
  const removeMut = useMutation({
    mutationFn: (tenantId: string) => removeTenantOverride(flag.key, tenantId, removeReason),
    onSuccess: () => {
      setRemoveTarget(null);
      setRemoveReason("");
      setLocalSuccess("Individual setting removed. The flag default applies again.");
      onChanged(`Individual setting removed for ${flag.key}. The flag default applies again.`);
    },
    onError: (e) => {
      setRemoveTarget(null);
      onError(e);
    },
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    const tenantId = tenant?.id ?? tenantIdText.trim();
    if (!isGuid(tenantId)) {
      setFormError(
        canSearchTenants
          ? "Pick the business first."
          : "Write the business ID (a GUID) — your role cannot search businesses.",
      );
      return;
    }
    if (reason.trim().length > 500) {
      setFormError("The reason is too long (max 500 characters).");
      return;
    }
    setFormError(null);
    setMut.mutate(tenantId);
  }

  return (
    <Dialog open onClose={onClose} title={`Businesses set individually — ${flag.name}`} size="md">
      <p className="mb-3 text-sm text-muted">
        One setting per business. Turning a business on here works even in Planned, Being built
        or Preview, or when the default is off — but it cannot beat the emergency stop, a Turned
        off / Retired stage, or an environment that is not allowed.
      </p>
      {flag.overrides.length === 0 ? (
        <EmptyState title="No business is set individually" body="Every business follows the flag stage and default." />
      ) : (
        <TableShell minWidthClassName="min-w-[520px]">
          <thead>
            <tr className="border-b border-line">
              <th className={thCls}>Business</th>
              <th className={thCls}>Setting</th>
              <th className={thCls}>Reason</th>
              <th className={thCls}>Changed</th>
              <th className={thCls}>Actions</th>
            </tr>
          </thead>
          <tbody>
            {flag.overrides.map((o) => (
              <tr key={o.tenantId} className="border-b border-line/60 last:border-0">
                <td className={tdCls}>
                  <TenantCell tenantId={o.tenantId} />
                  <span className="block font-mono text-xs text-muted">{o.tenantId}</span>
                </td>
                <td className={tdCls}>
                  {o.state === OVERRIDE_STATE.Allow ? (
                    <Badge tone="success">Turned on</Badge>
                  ) : (
                    <Badge tone="danger">Turned off</Badge>
                  )}
                </td>
                <td className={tdCls}>{o.reason ?? "—"}</td>
                <td className={tdCls}>{formatDateTime(o.changedAtUtc)}</td>
                <td className={tdCls}>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={removeMut.isPending}
                    onClick={() => setRemoveTarget(o.tenantId)}
                  >
                    Remove
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </TableShell>
      )}

      {localSuccess ? (
        <div className="mt-3">
          <Feedback success={localSuccess} />
        </div>
      ) : null}
      <form onSubmit={submit} noValidate className="mt-4 border-t border-line pt-3">
        <h3 className="mb-2 flex items-center gap-2 text-section text-ink">
          <Flag className="h-4 w-4" aria-hidden /> Set one business
        </h3>
        <Feedback error={formError} />
        {canSearchTenants ? (
          <TenantPicker
            idPrefix="flag-override-tenant"
            label="Business"
            value={tenant}
            onChange={setTenant}
          />
        ) : (
          <Field
            label="Business ID"
            htmlFor="flag-override-tenant-id"
            helper="Your role cannot search businesses, so paste the business ID (GUID)."
          >
            <Input
              id="flag-override-tenant-id"
              value={tenantIdText}
              onChange={(e) => setTenantIdText(e.target.value)}
              placeholder="00000000-0000-0000-0000-000000000000"
              autoComplete="off"
            />
          </Field>
        )}
        <Field label="Setting for this business" htmlFor="flag-override-state">
          <Select
            id="flag-override-state"
            value={state}
            onChange={(e) => setState(Number(e.target.value) as OverrideStateValue)}
          >
            <option value={OVERRIDE_STATE.Allow}>Turn on for this business</option>
            <option value={OVERRIDE_STATE.Block}>Turn off for this business</option>
          </Select>
        </Field>
        <Field label="Reason" htmlFor="flag-override-reason" optional helper="Kept in the flag history.">
          <Textarea
            id="flag-override-reason"
            value={reason}
            maxLength={500}
            onChange={(e) => setReason(e.target.value)}
          />
        </Field>
        <Button type="submit" size="sm" disabled={setMut.isPending}>
          {setMut.isPending ? "Saving…" : "Save business setting"}
        </Button>
      </form>

      <ConfirmDialog
        open={removeTarget !== null}
        title="Remove this business setting?"
        body="The business goes back to following the flag stage and default."
        confirmLabel="Remove setting"
        destructive
        busy={removeMut.isPending}
        onClose={() => setRemoveTarget(null)}
        onConfirm={() => {
          if (removeTarget) removeMut.mutate(removeTarget);
        }}
      >
        <Field label="Reason" htmlFor="flag-remove-reason" optional helper="Kept in the flag history.">
          <Textarea
            id="flag-remove-reason"
            value={removeReason}
            maxLength={500}
            onChange={(e) => setRemoveReason(e.target.value)}
          />
        </Field>
      </ConfirmDialog>
    </Dialog>
  );
}

/** Append-only history. The endpoint sends one page and no total, so
 *  paging is Previous/Next with Next only while a full page returned. */
function FlagHistory({ flags }: { flags: FeatureFlagDto[] }) {
  const [keyFilter, setKeyFilter] = useState("");
  const [page, setPage] = useState(1);
  const audit = useQuery({
    queryKey: ["platform", "feature-flags", "audit", keyFilter, page],
    queryFn: () => listFeatureFlagAudit(keyFilter || undefined, page, AUDIT_PAGE_SIZE),
  });
  const rows = audit.data ?? [];

  return (
    <div className="mt-3 space-y-3">
      <div className="flex flex-wrap items-end gap-2">
        <Field label="Only this flag" htmlFor="flag-history-filter">
          <Select
            id="flag-history-filter"
            className="w-auto"
            value={keyFilter}
            onChange={(e) => {
              setKeyFilter(e.target.value);
              setPage(1);
            }}
          >
            <option value="">All flags</option>
            {flags.map((f) => (
              <option key={f.key} value={f.key}>{f.name} ({f.key})</option>
            ))}
          </Select>
        </Field>
        <Button size="sm" variant="outline" disabled={audit.isFetching} onClick={() => void audit.refetch()}>
          {audit.isFetching ? "Refreshing…" : "Refresh"}
        </Button>
      </div>
      {audit.isLoading ? (
        <div className="space-y-3" role="status" aria-label="Loading history">
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
        </div>
      ) : audit.isError ? (
        <ErrorState message="Flag history could not be loaded." onRetry={() => void audit.refetch()} />
      ) : rows.length === 0 ? (
        <EmptyState
          title={page > 1 ? "No more history" : "No history yet"}
          body="Every flag change is recorded here and cannot be edited."
        />
      ) : (
        <TableShell minWidthClassName="min-w-[640px]">
          <thead>
            <tr className="border-b border-line">
              <th className={thCls}>When</th>
              <th className={thCls}>Flag</th>
              <th className={thCls}>What happened</th>
              <th className={thCls}>Business</th>
              <th className={thCls}>Reason</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id} className="border-b border-line/60 last:border-0">
                <td className={tdCls}>{formatDateTime(row.occurredAtUtc)}</td>
                <td className={`${tdCls} font-mono text-xs`}>{row.featureKey}</td>
                <td className={tdCls}>
                  {auditOperationLabel(row.operation)}
                  {row.actorId ? (
                    <span className="block text-xs text-muted">by {shortId(row.actorId)}</span>
                  ) : null}
                  {row.beforeJson || row.afterJson ? (
                    <details className="mt-1">
                      <summary className="cursor-pointer text-xs font-semibold text-brand">
                        Before / after
                      </summary>
                      <pre className="mt-1 max-w-full overflow-x-auto whitespace-pre-wrap break-all rounded-control bg-line/40 p-2 font-mono text-xs">
                        {`Before: ${row.beforeJson ?? "—"}\nAfter: ${row.afterJson ?? "—"}`}
                      </pre>
                    </details>
                  ) : null}
                </td>
                <td className={tdCls}>
                  {row.tenantId ? <TenantCell tenantId={row.tenantId} /> : "—"}
                </td>
                <td className={tdCls}>{row.reason ?? "—"}</td>
              </tr>
            ))}
          </tbody>
        </TableShell>
      )}
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm text-muted" role="status">
          {rows.length > 0 ? `Page ${page} · ${rows.length} change(s), newest first` : `Page ${page}`}
        </p>
        <span className="flex gap-2">
          <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage(page - 1)}>
            Previous
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={rows.length < AUDIT_PAGE_SIZE}
            onClick={() => setPage(page + 1)}
          >
            Next
          </Button>
        </span>
      </div>
    </div>
  );
}
