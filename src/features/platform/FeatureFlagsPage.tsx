import { useMemo, useState, type FormEvent } from "react";
import { ConfirmDialog, EmptyState, ErrorState, Field, PageHeader, TableShell, tdCls, thCls } from "@/components/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Search, ToggleLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input, Select, Textarea } from "@/components/ui/input";
import { Badge, Skeleton } from "@/components/ui/misc";
import { formatDateTime } from "@/lib/format";
import {
  AUDIENCE_OPTIONS,
  FLAG_CONFLICT_MESSAGE,
  INDIVIDUAL_ONLY_HELP,
  INDIVIDUAL_ONLY_LABEL,
  LIFECYCLE,
  LIFECYCLE_OPTIONS,
  OVERRIDE_STATE,
  afterSavingSummary,
  applyAudience,
  audienceOf,
  audienceOption,
  auditOperationLabel,
  engagesStop,
  environmentLabel,
  environmentOptions,
  flagFormFromDto,
  isEveryoneOn,
  isFlagConflict,
  isIndividualOnly,
  lifecycleLabel,
  listFeatureFlagAudit,
  listFeatureFlags,
  listTenantOverrides,
  planFeatureNeededLabel,
  reasonRequired,
  removeTenantOverride,
  setTenantOverride,
  turnsOnForAnyone,
  updateFeatureFlag,
  validateFeatureFlagForm,
  type FeatureFlagDto,
  type FeatureFlagForm,
  type FlagAudience,
  type OverrideStateValue,
} from "./featureFlags";
import { TenantPicker } from "./pickers";
import type { TenantDto } from "./api";
import { P, isGuid, usePlatformAccess } from "./platformAccess";
import { Feedback, TenantCell, errText } from "./shared";
import { shortId } from "./contract";

const AUDIT_PAGE_SIZE = 50;

/** Plain "who gets it" badge for list rows, with the stage named
 *  underneath only when it adds something the badge does not say. */
function AudienceBadge({ flag }: { flag: FeatureFlagDto }) {
  const audience = audienceOption(audienceOf(flag));
  const tone = audience.value === "nobody" && !flag.killSwitch ? "neutral" : audience.tone;
  // Released/Being-removed with the default off is not Preview:
  // internal/test businesses do not get it, only individually
  // turned-on businesses do — the badge says exactly that.
  const individualOnly = isIndividualOnly(flag);
  const note = flag.killSwitch
    ? "Emergency stop is on"
    : individualOnly
      ? `${lifecycleLabel(flag.lifecycle)} · off by default`
      : flag.lifecycle === LIFECYCLE.Preview ||
          (flag.lifecycle === LIFECYCLE.Released && flag.defaultEnabled)
        ? null
        : lifecycleLabel(flag.lifecycle);
  return (
    <>
      <Badge tone={tone}>{individualOnly ? INDIVIDUAL_ONLY_LABEL : audience.label}</Badge>
      {note ? <span className="block text-xs text-muted">{note}</span> : null}
    </>
  );
}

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
  const [editing, setEditing] = useState<FeatureFlagDto | null>(null);
  const [overridesFor, setOverridesFor] = useState<FeatureFlagDto | null>(null);
  const [stopFor, setStopFor] = useState<FeatureFlagDto | null>(null);
  const [showHistory, setShowHistory] = useState(false);
  const [stageFilter, setStageFilter] = useState("");
  const [availabilityFilter, setAvailabilityFilter] = useState("");
  const [environmentFilter, setEnvironmentFilter] = useState("");
  const [planFilter, setPlanFilter] = useState("");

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
  const environments = [...new Set(all.flatMap((f) => f.environments))].sort();
  const visible = all.filter((f) =>
    (!q || f.key.toLowerCase().includes(q) || f.name.toLowerCase().includes(q))
    && (!stageFilter || String(f.lifecycle) === stageFilter)
    && (!availabilityFilter || String(f.defaultEnabled) === availabilityFilter)
    && (!environmentFilter || f.environments.includes(environmentFilter))
    && (!planFilter || Boolean(f.entitlementKeyDependency) === (planFilter === "required")),
  );

  if (!allowed) {
    return (
      <div>
        <PageHeader icon={<ToggleLeft />} title="Feature flags" />
        <EmptyState
          kind="blocked" title="You don't have access to feature flags"
          body="Feature flags are managed by platform administration only. Ask a platform administrator if you need a flag changed."
        />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <PageHeader icon={<ToggleLeft />}
        title="Feature flags"
        subtitle="Control registered features. A feature is available only when its release switch, subscription plan and staff permission all allow it."
      />
      <Feedback success={success} error={error} />
      {all.length > 0 ? (
        <div className="space-y-2">
          <div className="relative">
            <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden />
            <Input
              aria-label="Search feature flags"
              placeholder="Search by feature name"
              className="ps-9"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-4">
            <Select aria-label="Filter by release status" value={stageFilter} onChange={(e) => setStageFilter(e.target.value)}>
              <option value="">All release statuses</option>
              {LIFECYCLE_OPTIONS.map((stage) => <option key={stage.value} value={stage.value}>{stage.label}</option>)}
            </Select>
            <Select aria-label="Filter by default availability" value={availabilityFilter} onChange={(e) => setAvailabilityFilter(e.target.value)}>
              <option value="">Any default setting</option>
              <option value="true">On by default</option>
              <option value="false">Off by default</option>
            </Select>
            <Select aria-label="Filter by environment" value={environmentFilter} onChange={(e) => setEnvironmentFilter(e.target.value)}>
              <option value="">Any environment</option>
              {environments.map((env) => <option key={env} value={env}>{environmentLabel(env)}</option>)}
            </Select>
            <Select aria-label="Filter by subscription requirement" value={planFilter} onChange={(e) => setPlanFilter(e.target.value)}>
              <option value="">Any subscription requirement</option>
              <option value="required">Plan feature needed</option>
              <option value="none">No plan feature needed</option>
            </Select>
          </div>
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
          kind="waiting" title="No registered features to configure"
          body="Feature switches are added by developers alongside the working feature they control. When a registered feature ships, it will appear here automatically with safe, off-by-default settings."
        />
      ) : visible.length === 0 ? (
        <EmptyState kind="filtered" title="No features match these filters" body="Clear the filters to see every feature." action={<Button variant="outline" onClick={() => { setSearch(""); setStageFilter(""); setAvailabilityFilter(""); setEnvironmentFilter(""); setPlanFilter(""); }}>Clear filters</Button>} />
      ) : (
        <>
        <div className="space-y-2 lg:hidden">
          {visible.map((flag) => {
            const registered = flag.isRegistered !== false;
            const allows = flag.allowOverrideCount ?? flag.overrides.filter((o) => o.state === OVERRIDE_STATE.Allow).length;
            const blocks = flag.blockOverrideCount ?? (flag.overrides.length - allows);
            return (
              <article key={flag.key} className="rounded-control border border-line bg-surface px-3 py-2">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h2 className="text-sm font-semibold">{flag.name}</h2>
                  </div>
                  <div className="shrink-0 text-end"><AudienceBadge flag={flag} /></div>
                </div>
                {!registered ? (
                  <p className="mt-2 rounded-control bg-warning/10 px-2 py-1 text-xs font-medium text-warning">
                    This feature is not registered in this app version, so it is off. Its saved settings and history are kept.
                  </p>
                ) : null}
                <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
                  <div><dt className="text-muted">Environments</dt><dd className="break-words">{flag.environments.map(environmentLabel).join(", ") || "None"}</dd></div>
                  <div><dt className="text-muted">Business settings</dt><dd>{allows} on · {blocks} off</dd></div>
                </dl>
                {flag.entitlementKeyDependency ? (
                  <p className="mt-1 break-words text-xs text-muted">{planFeatureNeededLabel(flag.entitlementKeyDependency)}</p>
                ) : null}
                {registered ? (
                  <div className="mt-2 flex flex-wrap gap-2">
                    <Button size="sm" variant="outline" onClick={() => setEditing(flag)}>Settings</Button>
                    {/* Retired is terminal: businesses and the stop can no longer change. */}
                    <Button size="sm" variant="outline" disabled={flag.lifecycle === LIFECYCLE.Retired} onClick={() => setOverridesFor(flag)}>Businesses</Button>
                    <Button size="sm" variant={flag.killSwitch ? "outline" : "destructive"} disabled={flag.lifecycle === LIFECYCLE.Retired} onClick={() => setStopFor(flag)}>
                      {flag.killSwitch ? "Release stop" : "Emergency stop"}
                    </Button>
                  </div>
                ) : null}
              </article>
            );
          })}
        </div>
        <div className="hidden lg:block">
        <TableShell minWidthClassName="min-w-[720px]">
          <thead>
            <tr className="border-b border-line">
              <th className={thCls}>Feature</th>
              <th className={thCls}>Who gets it</th>
              <th className={thCls}>Environments</th>
              <th className={thCls}>Businesses set individually</th>
              <th className={thCls}>Actions</th>
            </tr>
          </thead>
          <tbody>
            {visible.map((flag) => {
              const registered = flag.isRegistered !== false;
              const allowCount = flag.allowOverrideCount ?? flag.overrides.filter((o) => o.state === OVERRIDE_STATE.Allow).length;
              const blockCount = flag.blockOverrideCount ?? (flag.overrides.length - allowCount);
              return (
                <tr key={flag.key} className="border-b border-line/60 last:border-0">
                  <td className={tdCls}>
                    <span className="font-medium">{flag.name}</span>
                    {flag.entitlementKeyDependency || flag.introducedInRelease ? (
                      <span className="block text-xs text-muted">
                        {[
                          flag.entitlementKeyDependency
                            ? planFeatureNeededLabel(flag.entitlementKeyDependency)
                            : null,
                          flag.introducedInRelease ? `Since ${flag.introducedInRelease}` : null,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                    ) : null}
                    {!registered ? (
                      <Badge tone="warning" className="mt-1">Not registered in this app version — off; settings kept</Badge>
                    ) : null}
                  </td>
                  <td className={tdCls}>
                    <AudienceBadge flag={flag} />
                  </td>
                  <td className={tdCls}>{flag.environments.map(environmentLabel).join(", ") || "None"}</td>
                  <td className={tdCls}>
                    {(flag.overrideCount ?? flag.overrides.length) === 0
                      ? "None"
                      : `${allowCount} turned on · ${blockCount} turned off`}
                  </td>
                  <td className={tdCls}>
                    {registered ? (
                      <span className="flex flex-wrap gap-1.5">
                        <Button size="sm" variant="outline" onClick={() => setEditing(flag)}>Change</Button>
                        {/* Retired is terminal: businesses and the stop can no longer change. */}
                        <Button size="sm" variant="outline" disabled={flag.lifecycle === LIFECYCLE.Retired} onClick={() => setOverridesFor(flag)}>Businesses</Button>
                        {flag.killSwitch ? (
                          <Button size="sm" variant="outline" disabled={flag.lifecycle === LIFECYCLE.Retired} onClick={() => setStopFor(flag)}>Release stop</Button>
                        ) : (
                          <Button size="sm" variant="destructive" disabled={flag.lifecycle === LIFECYCLE.Retired} onClick={() => setStopFor(flag)}>Emergency stop</Button>
                        )}
                      </span>
                    ) : "—"}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </TableShell>
        </div>
        </>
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
          editing={editing}
          onClose={() => setEditing(null)}
          onSaved={(flag) => {
            setEditing(null);
            done(`Settings saved for ${flag.name}.`);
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

/**
 * Slim settings dialog: one "Who gets it?" choice, a live after-saving
 * summary, environments behind More settings, and the registry details
 * collapsed to a muted line (key/module only under Technical details).
 * A 409 keeps the dialog open with a plain reload message and refreshes
 * the list behind it.
 */
function FlagFormDialog({
  editing,
  onClose,
  onSaved,
}: {
  editing: FeatureFlagDto;
  onClose: () => void;
  onSaved: (flag: FeatureFlagDto) => void;
}) {
  const qc = useQueryClient();
  const [form, setForm] = useState<FeatureFlagForm>(() => flagFormFromDto(editing));
  const [submitted, setSubmitted] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const errors = submitted ? validateFeatureFlagForm(form) : {};
  const retired = editing.lifecycle === LIFECYCLE.Retired;
  const envOptions = useMemo(
    () => {
      const supported = editing.supportedEnvironments ?? editing.environments;
      // Options follow the seeded (effective) allowlist, so a legacy
      // "*" or unsupported stored name is not offered back for saving.
      return environmentOptions(editing.effectiveEnvironments ?? editing.environments, supported);
    },
    [editing.supportedEnvironments, editing.environments, editing.effectiveEnvironments],
  );
  const blockCount =
    editing.blockOverrideCount ??
    editing.overrides.filter((o) => o.state === OVERRIDE_STATE.Block).length;
  const summary = afterSavingSummary(form, {
    entitlementKeyDependency: editing.entitlementKeyDependency,
    blockOverrideCount: blockCount,
  });
  const needsReason = reasonRequired(form);
  // Choosing the middle option from Released/Being-removed never
  // reaches true Preview (the stage cannot move back): it lands on
  // individual-only, so the choice is labelled that way up front.
  const previewIsIndividualOnly =
    form.before.lifecycle === LIFECYCLE.Released ||
    form.before.lifecycle === LIFECYCLE.Deprecated;
  // The label names the actual transition: engaging the stop, turning
  // it on for everyone, or turning it on for more businesses (Preview,
  // an added environment, releasing the stop). Narrowing and no-op
  // saves demand nothing and say so.
  const reasonLabel = engagesStop(form)
    ? "Reason (required for the emergency stop)"
    : turnsOnForAnyone(form.before, form)
      ? isEveryoneOn(form) && !isEveryoneOn(form.before)
        ? "Reason (required — this turns it on for everyone)"
        : "Reason (required — this turns it on for more businesses)"
      : "Reason for this change";

  const chooseAudience = (audience: FlagAudience) => {
    setServerError(null);
    // Re-picking the current choice changes nothing, so a flag that is
    // already off for everyone (e.g. still Planned) is not forced into
    // the emergency stop just by opening and saving this dialog.
    setForm((f) => (f.audience === audience ? f : applyAudience(f, audience)));
  };

  const saveMut = useMutation({
    mutationFn: () => updateFeatureFlag(editing.key, form),
    onSuccess: (flag) => onSaved(flag),
    onError: (e) => {
      if (isFlagConflict(e)) {
        setServerError(FLAG_CONFLICT_MESSAGE);
        void qc.invalidateQueries({ queryKey: ["platform", "feature-flags"] });
      } else {
        setServerError(errText(e));
      }
    },
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    setSubmitted(true);
    const problems = validateFeatureFlagForm(form);
    if (problems.environments) setMoreOpen(true);
    if (Object.keys(problems).length > 0) return;
    saveMut.mutate();
  }

  const mutedLine = [
    editing.description,
    editing.entitlementKeyDependency
      ? planFeatureNeededLabel(editing.entitlementKeyDependency)
      : null,
    editing.introducedInRelease ? `Since ${editing.introducedInRelease}` : null,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <Dialog
      open
      onClose={saveMut.isPending ? () => {} : onClose}
      title={`Feature settings — ${editing.name}`}
      size="md"
      footer={
        <div className="flex gap-2">
          <Button variant="outline" className="flex-1" disabled={saveMut.isPending} onClick={onClose}>
            Go back
          </Button>
          <Button className="flex-1" disabled={saveMut.isPending || retired} onClick={submit}>
            {saveMut.isPending ? "Saving…" : "Save settings"}
          </Button>
        </div>
      }
    >
      <form onSubmit={submit} noValidate>
        <Feedback error={serverError} />
        {mutedLine ? <p className="mb-1 text-sm text-muted">{mutedLine}</p> : null}
        <details className="mb-3">
          <summary className="cursor-pointer text-xs font-semibold text-brand">
            Technical details
          </summary>
          <dl className="mt-1 grid grid-cols-1 gap-1 text-xs sm:grid-cols-2">
            <div><dt className="text-muted">System identifier</dt><dd className="break-all font-mono">{editing.key}</dd></div>
            <div><dt className="text-muted">Application area</dt><dd>{editing.owningModule}</dd></div>
          </dl>
          <p className="mt-1 text-xs text-muted">
            These details are set by the application and cannot be changed here.
          </p>
        </details>
        <fieldset className="mb-3">
          <legend className="mb-1 text-sm font-semibold">Who gets it?</legend>
          {retired ? (
            <p className="mb-2 text-sm text-muted">
              This feature has been removed, so who gets it cannot be changed.
            </p>
          ) : null}
          <div className="space-y-2">
            {AUDIENCE_OPTIONS.map((option) => (
              <label
                key={option.value}
                htmlFor={`flag-audience-${option.value}`}
                className="flex min-h-touch cursor-pointer items-start gap-2 rounded-control border border-line px-3 py-2 lg:min-h-control"
              >
                <input
                  id={`flag-audience-${option.value}`}
                  type="radio"
                  name="flag-audience"
                  className="mt-1 h-4 w-4 shrink-0"
                  checked={form.audience === option.value}
                  disabled={retired}
                  onChange={() => chooseAudience(option.value)}
                />
                <span className="text-sm font-medium">
                  {option.value === "preview" && previewIsIndividualOnly
                    ? INDIVIDUAL_ONLY_LABEL
                    : option.label}
                  <span className="block text-xs font-normal text-muted">
                    {option.value === "preview" && previewIsIndividualOnly
                      ? INDIVIDUAL_ONLY_HELP
                      : option.value === "everyone" && editing.entitlementKeyDependency
                        ? `Every business whose plan includes it, except any business you turned off individually.`
                        : option.help}
                  </span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
        <p
          className="mb-3 rounded-control bg-line/40 px-3 py-2 text-sm font-medium text-ink"
          role="status"
          aria-live="polite"
        >
          {summary}
        </p>
        <details
          className="mb-3"
          open={moreOpen}
          onToggle={(e) => setMoreOpen((e.target as HTMLDetailsElement).open)}
        >
          <summary className="cursor-pointer text-sm font-semibold text-brand">
            More settings
          </summary>
          <Field
            label="Environments"
            htmlFor="flag-environments"
            helper="Only environments supported by this feature are listed."
            error={errors.environments}
          >
            <div id="flag-environments" className="flex flex-wrap gap-x-4 gap-y-1">
              {envOptions.map((env) => (
                <label key={env} className="flex min-h-touch items-center gap-2 text-sm lg:min-h-control">
                  <input
                    type="checkbox"
                    className="h-4 w-4"
                    disabled={retired}
                    checked={form.environments.some(
                      (e) => e.toLowerCase() === env.toLowerCase(),
                    )}
                    onChange={(e) => {
                      setServerError(null);
                      setForm((f) => ({
                        ...f,
                        environments: e.target.checked
                          ? [...f.environments, env]
                          : f.environments.filter(
                              (x) => x.toLowerCase() !== env.toLowerCase(),
                            ),
                      }));
                    }}
                  />
                  {environmentLabel(env)}
                </label>
              ))}
            </div>
          </Field>
        </details>
        <Field
          label={reasonLabel}
          htmlFor="flag-reason"
          optional={!needsReason}
          helper="Kept in the flag history."
          error={errors.reason}
        >
          <Textarea
            id="flag-reason"
            disabled={retired}
            value={form.reason}
            maxLength={500}
            onChange={(e) => {
              setServerError(null);
              setForm((f) => ({ ...f, reason: e.target.value }));
            }}
          />
        </Field>
      </form>
    </Dialog>
  );
}

/** Engage/release the emergency stop without opening the full form.
 *  Engaging needs a reason, and so does releasing it back to any
 *  on-audience (Preview, everyone, or businesses turned on
 *  individually) — the backend transition rule, via reasonRequired.
 *  Both directions confirm first because every business is affected.
 *  The save omits environments (P1-4): the emergency path never
 *  round-trips the effective list, so it cannot be refused for an
 *  empty effective list and releasing restores the stored allowlist
 *  exactly. The concurrency stamp still rides along. */
function KillSwitchDialog({
  flag,
  onClose,
  onDone,
}: {
  flag: FeatureFlagDto;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const qc = useQueryClient();
  const engaging = !flag.killSwitch;
  const base = flagFormFromDto(flag);
  const form = engaging
    ? applyAudience(base, "nobody")
    : { ...base, killSwitch: false, audience: audienceOf({ ...flag, killSwitch: false }) };
  const reasonNeeded = reasonRequired(form);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const mut = useMutation({
    mutationFn: () =>
      updateFeatureFlag(flag.key, { ...form, reason }, { omitEnvironments: true }),
    onSuccess: () =>
      onDone(
        engaging
          ? `Emergency stop engaged for ${flag.name}. All app instances apply the change within 30 seconds.`
          : `Emergency stop released for ${flag.name}. Its previous settings apply again.`,
      ),
    onError: (e) => {
      if (isFlagConflict(e)) {
        setError(FLAG_CONFLICT_MESSAGE);
        void qc.invalidateQueries({ queryKey: ["platform", "feature-flags"] });
      } else {
        setError(errText(e));
      }
    },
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
            disabled={mut.isPending || (reasonNeeded && !reason.trim())}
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
          ? "This turns the feature off for every business, including businesses turned on individually. Every app instance applies the change within 30 seconds. Releasing the stop later restores the previous settings exactly."
          : "The feature returns to its previous settings. Business-specific settings apply again within 30 seconds on all app instances."}
      </p>
      <Field
        label={
          engaging
            ? "Reason (required)"
            : reasonNeeded
              ? isEveryoneOn(form)
                ? "Reason (required — this turns it back on for everyone)"
                : "Reason (required — this turns it back on)"
              : "Reason"
        }
        htmlFor="kill-reason"
        optional={!reasonNeeded}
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
  const [page, setPage] = useState(1);
  const [filterTenant, setFilterTenant] = useState<TenantDto | null>(null);
  const overridesQuery = useQuery({
    queryKey: ["platform", "feature-flags", flag.key, "tenant-overrides", filterTenant?.id ?? null, page],
    queryFn: () => listTenantOverrides(flag.key, page, 25, filterTenant?.id),
  });
  const overrides = overridesQuery.data?.items ?? [];
  const [tenant, setTenant] = useState<TenantDto | null>(null);
  const [tenantIdText, setTenantIdText] = useState("");
  const [state, setState] = useState<OverrideStateValue>(OVERRIDE_STATE.Allow);
  const [reason, setReason] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [localSuccess, setLocalSuccess] = useState<string | null>(null);
  const [removeTarget, setRemoveTarget] = useState<{ tenantId: string; state: number } | null>(null);
  const [removeReason, setRemoveReason] = useState("");
  const retired = flag.lifecycle === LIFECYCLE.Retired;
  // Backend reason gates: turning one business ON (Allow) always
  // needs a reason; turning one off (Block) does not. Removing a
  // turn-off (Block) needs one too — the business may get the
  // feature back — while removing a turn-on (Allow) does not.
  const allowReasonMissing = state === OVERRIDE_STATE.Allow && !reason.trim();
  const removeReasonMissing =
    removeTarget?.state === OVERRIDE_STATE.Block && !removeReason.trim();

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
          ? `Business turned on individually for ${flag.name}.`
          : `Business turned off individually for ${flag.name}.`,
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
      onChanged(`Individual setting removed for ${flag.name}. The usual setting applies again.`);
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
    if (allowReasonMissing) {
      setFormError("Give a reason when turning this feature on for a business.");
      return;
    }
    setFormError(null);
    setMut.mutate(tenantId);
  }

  return (
    <Dialog open onClose={onClose} title={`Businesses set individually — ${flag.name}`} size="md">
      <p className="mb-3 text-sm text-muted">
        One setting per business. Turning a business on here works from Preview onward, but it
        cannot bypass the emergency stop, environment restrictions, or the plan feature needed.
      </p>
      {canSearchTenants ? (
        <div className="mb-3 flex items-end gap-2">
          <div className="min-w-0 flex-1">
            <TenantPicker
              idPrefix="flag-override-filter"
              label="Find a business setting"
              value={filterTenant}
              onChange={(next) => { setFilterTenant(next); setPage(1); }}
            />
          </div>
          {filterTenant ? <Button size="sm" variant="outline" onClick={() => { setFilterTenant(null); setPage(1); }}>Clear</Button> : null}
        </div>
      ) : null}
      {overridesQuery.isError ? (
        <ErrorState message="Could not load business settings. Try again; no saved settings were changed." onRetry={() => void overridesQuery.refetch()} />
      ) : overridesQuery.isPending ? (
        <Skeleton className="h-24 w-full" />
      ) : (overridesQuery.data?.total ?? 0) === 0 ? (
        <EmptyState kind="waiting" title="No business is set individually" body="Every business follows the usual setting for this feature." />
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
            {overrides.map((o) => (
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
                    disabled={removeMut.isPending || retired}
                    onClick={() => setRemoveTarget({ tenantId: o.tenantId, state: o.state })}
                  >
                    Remove
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </TableShell>
      )}
      {(overridesQuery.data?.total ?? 0) > 25 ? (
        <div className="mt-2 flex items-center justify-between gap-2 text-sm">
          <span className="text-muted">Page {page} of {Math.ceil((overridesQuery.data?.total ?? 0) / 25)}</span>
          <div className="flex gap-2">
            <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>Previous</Button>
            <Button size="sm" variant="outline" disabled={page * 25 >= (overridesQuery.data?.total ?? 0)} onClick={() => setPage((p) => p + 1)}>Next</Button>
          </div>
        </div>
      ) : null}

      {localSuccess ? (
        <div className="mt-3">
          <Feedback success={localSuccess} />
        </div>
      ) : null}
      <form onSubmit={submit} noValidate className="mt-4 border-t border-line pt-3">
        <h3 className="mb-2 flex items-center gap-2 text-section text-ink">
          <ToggleLeft className="h-4 w-4" aria-hidden /> Set one business
        </h3>
        {retired ? (
          <p className="mb-2 text-sm text-muted">
            This feature has been removed, so business settings cannot be changed.
          </p>
        ) : null}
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
              disabled={retired}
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
            disabled={retired}
            value={state}
            onChange={(e) => setState(Number(e.target.value) as OverrideStateValue)}
          >
            <option value={OVERRIDE_STATE.Allow} disabled={flag.lifecycle < 2 || flag.lifecycle === 4 || flag.lifecycle === 6}>
              Turn on for this business (from Preview)
            </option>
            <option value={OVERRIDE_STATE.Block}>Turn off for this business</option>
          </Select>
        </Field>
        <Field
          label={
            state === OVERRIDE_STATE.Allow
              ? "Reason (required — turning this business on)"
              : "Reason"
          }
          htmlFor="flag-override-reason"
          optional={state !== OVERRIDE_STATE.Allow}
          helper="Kept in the flag history."
        >
          <Textarea
            id="flag-override-reason"
            disabled={retired}
            value={reason}
            maxLength={500}
            onChange={(e) => setReason(e.target.value)}
          />
        </Field>
        <Button type="submit" size="sm" disabled={setMut.isPending || retired || allowReasonMissing}>
          {setMut.isPending ? "Saving…" : "Save business setting"}
        </Button>
      </form>

      <ConfirmDialog
        open={removeTarget !== null}
        title="Remove this business setting?"
        body="The business goes back to following the usual setting for this feature."
        confirmLabel="Remove setting"
        destructive
        busy={removeMut.isPending}
        confirmDisabled={removeReasonMissing}
        onClose={() => setRemoveTarget(null)}
        onConfirm={() => {
          if (removeTarget && !removeReasonMissing) removeMut.mutate(removeTarget.tenantId);
        }}
      >
        <Field
          label={
            removeTarget?.state === OVERRIDE_STATE.Block
              ? "Reason (required — this business may get the feature back)"
              : "Reason"
          }
          htmlFor="flag-remove-reason"
          optional={removeTarget?.state !== OVERRIDE_STATE.Block}
          helper="Kept in the flag history."
        >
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
        <Field label="Only this feature" htmlFor="flag-history-filter">
          <Select
            id="flag-history-filter"
            className="w-auto"
            value={keyFilter}
            onChange={(e) => {
              setKeyFilter(e.target.value);
              setPage(1);
            }}
          >
            <option value="">All features</option>
            {flags.map((f) => (
              <option key={f.key} value={f.key}>{f.name}</option>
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
          kind="waiting" title={page > 1 ? "No more history" : "No history yet"}
          body="Every flag change is recorded here and cannot be edited."
        />
      ) : (
        <TableShell minWidthClassName="min-w-[640px]">
          <thead>
            <tr className="border-b border-line">
              <th className={thCls}>When</th>
              <th className={thCls}>Feature</th>
              <th className={thCls}>What happened</th>
              <th className={thCls}>Business</th>
              <th className={thCls}>Reason</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id} className="border-b border-line/60 last:border-0">
                <td className={tdCls}>{formatDateTime(row.occurredAtUtc)}</td>
                <td className={tdCls}>
                  {flags.find((f) => f.key === row.featureKey)?.name ?? row.featureKey}
                </td>
                <td className={tdCls}>
                  {auditOperationLabel(row.operation)}
                  {row.actorId ? (
                    <span className="block text-xs text-muted">by {shortId(row.actorId)}</span>
                  ) : null}
                  {row.beforeJson || row.afterJson ? (
                    <details className="mt-1">
                      <summary className="cursor-pointer text-xs font-semibold text-brand">
                        Technical details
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
