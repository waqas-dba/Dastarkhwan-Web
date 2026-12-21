import { apiRequest } from "@/lib/api/client";
import { ApiProblem } from "@/lib/api/problem";
import { knownFeatureKey } from "./featureKeys";

/**
 * Feature flags (VER-02, owner approval 2026-12-20) — platform contract.
 *
 * A flag is a RELEASE gate, separate from the other two gates: a shop
 * can use a feature only when the flag is on (released) AND its plan
 * includes it (entitlement, Plan features) AND the person holds the
 * permission (job). A flag never gives a plan feature, and a plan never
 * beats the emergency stop.
 *
 * Management is platform-only under platform.feature_flags.manage;
 * every call here uses auth:"platform". Enums arrive as numbers (no
 * global string-enum converter — same rule as the rest of platform).
 * DTOs mirror CoreKit.FeatureFlags.Contracts field-for-field.
 *
 * The settings dialog asks one plain question — "Who gets it?" — and
 * maps the answer onto lifecycle + defaultEnabled + killSwitch (see
 * applyAudience). Registry identity (key, name, description, owning
 * module, entitlement dependency, introduced-in release) is owned by
 * the application definition: it is never in the form and never sent.
 * Every update is ONE PUT carrying the concurrencyStamp the flag was
 * read with (the backend allows forward stage jumps in a single
 * update); a stale stamp answers 409 feature_flags.concurrency_conflict.
 * Reason rules mirror the backend transition rules and need the
 * before-state the flag was read in (see reasonRequired).
 */

/** FeatureFlagLifecycle (backend enum order). */
export const LIFECYCLE = {
  Proposed: 0,
  InDevelopment: 1,
  Preview: 2,
  Released: 3,
  Disabled: 4,
  Deprecated: 5,
  Retired: 6,
} as const;
export type LifecycleValue = (typeof LIFECYCLE)[keyof typeof LIFECYCLE];

/** TenantOverrideState (backend enum order). */
export const OVERRIDE_STATE = { Allow: 0, Block: 1 } as const;
export type OverrideStateValue = (typeof OVERRIDE_STATE)[keyof typeof OVERRIDE_STATE];

export interface FeatureFlagTenantOverrideDto {
  tenantId: string;
  state: number;
  reason?: string | null;
  changedBy?: string | null;
  changedAtUtc: string;
}

export interface FeatureFlagDto {
  key: string;
  name: string;
  description?: string | null;
  owningModule: string;
  lifecycle: number;
  defaultEnabled: boolean;
  environments: string[];
  killSwitch: boolean;
  entitlementKeyDependency?: string | null;
  introducedInRelease?: string | null;
  configRevision: number;
  /** Optimistic-concurrency stamp; required back on every update. */
  concurrencyStamp?: string | null;
  createdAtUtc: string;
  updatedAtUtc?: string | null;
  overrides: FeatureFlagTenantOverrideDto[];
  supportedEnvironments?: string[];
  /**
   * Stored allowlist after wildcard expansion and intersection with the
   * registry's supported environments — the environments evaluation can
   * actually turn on in. When present, the form seeds from this, not
   * the raw stored list (a legacy "*" or unsupported name must not be
   * re-sent as-is).
   */
  effectiveEnvironments?: string[] | null;
  isRegistered?: boolean;
  overrideCount?: number;
  allowOverrideCount?: number;
  blockOverrideCount?: number;
}

export interface FeatureFlagTenantOverridePageDto {
  page: number;
  pageSize: number;
  total: number;
  items: FeatureFlagTenantOverrideDto[];
}

export interface FeatureFlagAuditDto {
  id: string;
  featureKey: string;
  operation: string;
  tenantId?: string | null;
  actorId?: string | null;
  reason?: string | null;
  beforeJson?: string | null;
  afterJson?: string | null;
  occurredAtUtc: string;
}

/** GET /platform/modules row (VER-03 inventory, platform.support.read). */
export interface PlatformModuleDto {
  module: string;
  schema: string;
  dbContext: string;
  contracts: string;
}

/** The one plain choice in the settings dialog. */
export type FlagAudience = "nobody" | "preview" | "everyone";

/** The operational settings evaluation reads, before or after a change. */
export interface FlagState {
  lifecycle: number;
  defaultEnabled: boolean;
  environments: string[];
  killSwitch: boolean;
}

/**
 * Operational settings only — no registry identity fields. `audience`
 * is what the administrator picked; lifecycle/defaultEnabled/
 * killSwitch/environments are the resulting backend settings it maps
 * to. `before` is the state the flag was read in: audience mapping
 * (a stage never moves back) and the reason rules (transition rules)
 * both compare against it. `before.hasAllowOverride` says whether any
 * business is turned on individually — releasing a stop back to such
 * businesses is a turn-on even when the default stays off.
 */
export interface FeatureFlagForm extends FlagState {
  audience: FlagAudience;
  before: FlagState & { hasAllowOverride: boolean };
  reason: string;
  concurrencyStamp: string | null;
}

/**
 * Plain stage words. The helper says exactly what shops get, following
 * the backend evaluation order: emergency stop / Turned off / Retired
 * beat everything; then the environment list; then a business set
 * individually (off beats on is impossible — one setting per business);
 * then the stage default (Preview = internal/test businesses only).
 */
export const LIFECYCLE_OPTIONS: {
  value: LifecycleValue;
  label: string;
  help: string;
  tone: "neutral" | "success" | "warning" | "danger" | "info" | "brand";
}[] = [
  { value: LIFECYCLE.Proposed, label: "Planned", help: "Idea only. Off for every business until you choose Preview or Everyone.", tone: "neutral" },
  { value: LIFECYCLE.InDevelopment, label: "Being built", help: "Work in progress and off for every business until you choose Preview or Everyone.", tone: "info" },
  { value: LIFECYCLE.Preview, label: "Preview", help: "On only for internal/test businesses, plus any business you turn on individually below.", tone: "brand" },
  { value: LIFECYCLE.Released, label: "Released", help: "Live. The default on/off below decides for every business not set individually.", tone: "success" },
  { value: LIFECYCLE.Disabled, label: "Turned off", help: "Off for every business, whatever the other settings say.", tone: "danger" },
  { value: LIFECYCLE.Deprecated, label: "Being removed", help: "Still works like Released while it is being taken out. The default below decides.", tone: "warning" },
  { value: LIFECYCLE.Retired, label: "Retired", help: "Removed. Off for every business.", tone: "neutral" },
];

export function lifecycleOption(value: number) {
  return LIFECYCLE_OPTIONS.find((o) => o.value === value) ?? LIFECYCLE_OPTIONS[0]!;
}

export function lifecycleLabel(value: number): string {
  return lifecycleOption(value).label;
}

/** The "Who gets it?" choices, in plain words. */
export const AUDIENCE_OPTIONS: {
  value: FlagAudience;
  label: string;
  help: string;
  tone: "neutral" | "success" | "danger" | "brand";
}[] = [
  {
    value: "nobody",
    label: "Nobody",
    help: "Off for every business, including businesses turned on individually.",
    tone: "danger",
  },
  {
    value: "preview",
    label: "Preview businesses only",
    help: "Internal/test businesses, plus any business you turn on individually.",
    tone: "brand",
  },
  {
    value: "everyone",
    label: "Everyone",
    help: "Every business, except any business you turned off individually.",
    tone: "success",
  },
];

export function audienceOption(value: FlagAudience) {
  return AUDIENCE_OPTIONS.find((o) => o.value === value) ?? AUDIENCE_OPTIONS[0]!;
}

interface AudienceState {
  lifecycle: number;
  defaultEnabled: boolean;
  killSwitch: boolean;
}

/**
 * Released/Being-removed with the default off: NOT preview — internal/
 * test businesses do not get it either. Only businesses turned on
 * individually get it, and the label must say exactly that.
 */
export function isIndividualOnly(state: AudienceState): boolean {
  return (
    !state.killSwitch &&
    !state.defaultEnabled &&
    (state.lifecycle === LIFECYCLE.Released || state.lifecycle === LIFECYCLE.Deprecated)
  );
}

export const INDIVIDUAL_ONLY_LABEL = "Only businesses you turned on individually";
export const INDIVIDUAL_ONLY_HELP =
  "Not on for everyone, and not on for internal/test businesses either — only a business you turn on individually gets it.";

/**
 * Which plain choice a saved flag is in. Released/Being-removed with
 * the default off sits in the middle choice of the plain model, but
 * it is labelled individual-only (see isIndividualOnly), never
 * "Preview businesses only".
 */
export function audienceOf(state: AudienceState): FlagAudience {
  if (state.killSwitch) return "nobody";
  switch (state.lifecycle) {
    case LIFECYCLE.Preview:
      return "preview";
    case LIFECYCLE.Released:
    case LIFECYCLE.Deprecated:
      return state.defaultEnabled ? "everyone" : "preview";
    default:
      // Planned, Being built, Turned off, Retired: off for everyone.
      return "nobody";
  }
}

/**
 * Map a "Who gets it?" choice onto lifecycle + defaultEnabled +
 * killSwitch, against the stage the flag was read in (`before`). The
 * backend allows a forward stage jump in a single update
 * (Planned → Preview or Released directly), but a stage never moves
 * back, so:
 * - Nobody engages the emergency stop and keeps the stage and default,
 *   exactly like the Emergency stop button — releasing it later
 *   restores the previous audience.
 * - Preview from Released/Being-removed cannot move the stage back,
 *   so it keeps the stage and turns the default off: only businesses
 *   turned on individually get it (labelled as such, not Preview).
 * - Everyone from Being-removed keeps that stage (it still works like
 *   Released) and turns the default on.
 */
export function applyAudience(form: FeatureFlagForm, audience: FlagAudience): FeatureFlagForm {
  switch (audience) {
    case "nobody":
      return { ...form, audience, killSwitch: true };
    case "preview":
      return {
        ...form,
        audience,
        killSwitch: false,
        defaultEnabled: false,
        lifecycle:
          form.before.lifecycle === LIFECYCLE.Released ||
          form.before.lifecycle === LIFECYCLE.Deprecated
            ? form.before.lifecycle
            : LIFECYCLE.Preview,
      };
    case "everyone":
      return {
        ...form,
        audience,
        killSwitch: false,
        defaultEnabled: true,
        lifecycle:
          form.before.lifecycle === LIFECYCLE.Deprecated ? LIFECYCLE.Deprecated : LIFECYCLE.Released,
      };
  }
}

/** True when the resulting settings turn the feature on for everyone. */
export function isEveryoneOn(state: AudienceState): boolean {
  return (
    !state.killSwitch &&
    state.defaultEnabled &&
    (state.lifecycle === LIFECYCLE.Released || state.lifecycle === LIFECYCLE.Deprecated)
  );
}

/**
 * Mirror of the backend evaluator (FeatureFlagEvaluator precedence):
 * emergency stop / Turned off / Retired beat everything; then the
 * environment list ("*" matches any); then a business turned on
 * individually (only from Preview onward); then the stage default
 * (Preview = internal/test businesses only, Released/Being-removed =
 * the default, Planned/Being built = off).
 */
export function evaluateFlag(
  state: FlagState,
  environment: string,
  audience: { allowOverride?: boolean; internal?: boolean } = {},
): boolean {
  if (
    state.killSwitch ||
    state.lifecycle === LIFECYCLE.Disabled ||
    state.lifecycle === LIFECYCLE.Retired
  )
    return false;
  if (
    !state.environments.some(
      (env) => env === "*" || env.toLowerCase() === environment.toLowerCase(),
    )
  )
    return false;
  if (audience.allowOverride)
    return (
      state.lifecycle === LIFECYCLE.Preview ||
      state.lifecycle === LIFECYCLE.Released ||
      state.lifecycle === LIFECYCLE.Deprecated
    );
  switch (state.lifecycle) {
    case LIFECYCLE.Released:
    case LIFECYCLE.Deprecated:
      return state.defaultEnabled;
    case LIFECYCLE.Preview:
      return audience.internal === true;
    default:
      return false;
  }
}

/**
 * Mirror of the backend TurnsOnForAnyone: true when the after-state
 * evaluates ON for some (environment, audience) pair the before-state
 * evaluates OFF for. Audiences are ordinary businesses, internal/test
 * businesses, and businesses turned on individually — the last only
 * when such a business actually exists. This one predicate covers
 * moving to Preview, turning it on for everyone, adding an
 * environment to an on flag, and releasing the emergency stop back
 * to any on-audience. Narrowing and no-op changes turn nobody new on.
 */
export function turnsOnForAnyone(
  before: FlagState & { hasAllowOverride: boolean },
  after: FlagState,
): boolean {
  const environments = [...before.environments, ...after.environments].filter(
    (env, i, all) => all.findIndex((e) => e.toLowerCase() === env.toLowerCase()) === i,
  );
  const audiences: { allowOverride?: boolean; internal?: boolean }[] = [
    {},
    { internal: true },
    ...(before.hasAllowOverride ? [{ allowOverride: true }] : []),
  ];
  return environments.some((env) =>
    audiences.some(
      (audience) => !evaluateFlag(before, env, audience) && evaluateFlag(after, env, audience),
    ),
  );
}

/** Engaging the emergency stop is the off→on transition only; edits
 *  while it stays engaged need no reason (backend transition rule). */
export function engagesStop(form: Pick<FeatureFlagForm, "before" | "killSwitch">): boolean {
  return form.killSwitch && !form.before.killSwitch;
}

/** Same environment set, order- and case-insensitively: the form was
 *  seeded from the effective allowlist, so an unchanged set means the
 *  administrator made no environment edit in this save. */
function sameEnvironments(a: string[], b: string[]): boolean {
  const norm = (envs: string[]) => [...new Set(envs.map((e) => e.toLowerCase()))].sort();
  const [x, y] = [norm(a), norm(b)];
  return x.length === y.length && x.every((env, i) => env === y[i]);
}

/**
 * A reason is required exactly when the backend requires one: engaging
 * the emergency stop, or any change that turns the feature on for
 * anyone who could not get it before (→ Preview, everyone-on, an
 * environment added to an on flag, releasing the stop to any
 * on-audience). Narrowing, no-op and stay-stopped edits need none.
 */
export function reasonRequired(form: FeatureFlagForm): boolean {
  return engagesStop(form) || turnsOnForAnyone(form.before, form);
}

/** Environment choices offered first; any other value already saved on
 *  a flag is kept as its own choice so editing never drops it. "*"
 *  means every environment. An empty list would mean no environment
 *  at all (backend fails closed), so at least one is required. */
export const COMMON_ENVIRONMENTS = ["Production", "Staging", "Development", "*"] as const;

export function environmentLabel(env: string): string {
  return env === "*" ? "Every environment" : env;
}

export function environmentOptions(existing: string[], supported: string[] = [...COMMON_ENVIRONMENTS]): string[] {
  const out: string[] = [...supported];
  for (const env of existing) {
    if (!out.some((e) => e.toLowerCase() === env.toLowerCase())) out.push(env);
  }
  return out;
}

/**
 * Plain words for the plan feature a flag also needs, using the known
 * entitlement catalogue's plain name. An unknown dependency (newer
 * backend) still shows its key rather than hiding the requirement.
 */
export function planFeatureNeededLabel(dependency: string): string {
  return `Plan feature needed: ${knownFeatureKey(dependency)?.name ?? dependency}`;
}

/**
 * Live plain summary of who gets the feature after saving, from the
 * form's resulting settings. Shown in the dialog and updated on every
 * change, so the choice never promises more than the settings do.
 */
export function afterSavingSummary(
  form: Pick<FeatureFlagForm, "lifecycle" | "defaultEnabled" | "killSwitch" | "environments">,
  opts: { entitlementKeyDependency?: string | null; blockOverrideCount?: number } = {},
): string {
  let summary: string;
  if (form.killSwitch) {
    // The stop is the reason nobody gets it, even when the effective
    // environment list is empty: engaging via Nobody preserves the
    // stored allowlist, so releasing restores the previous settings.
    summary = "After saving: nobody gets this feature — the emergency stop is on.";
    if (isEveryoneOn({ ...form, killSwitch: false }))
      summary += " Releasing the stop later turns it back on for everyone.";
  } else if (form.environments.length === 0) {
    return "After saving: nobody gets this feature — no environment is chosen.";
  } else if (form.lifecycle === LIFECYCLE.Retired) {
    summary = "After saving: nobody gets this feature — it has been removed.";
  } else if (form.lifecycle === LIFECYCLE.Disabled) {
    summary = "After saving: nobody gets this feature — it is turned off.";
  } else if (form.lifecycle === LIFECYCLE.Proposed) {
    summary = "After saving: nobody gets this feature yet — it is still planned.";
  } else if (form.lifecycle === LIFECYCLE.InDevelopment) {
    summary = "After saving: nobody gets this feature yet — it is still being built.";
  } else if (form.lifecycle === LIFECYCLE.Preview) {
    summary =
      "After saving: only preview businesses (internal/test) get this feature, plus any business you turn on individually.";
  } else if (form.defaultEnabled) {
    summary = "After saving: every business gets this feature";
    if (opts.entitlementKeyDependency) {
      const plain = knownFeatureKey(opts.entitlementKeyDependency)?.name ?? opts.entitlementKeyDependency;
      summary += ` whose plan includes ${plain}`;
    }
    const blocks = opts.blockOverrideCount ?? 0;
    if (blocks > 0)
      summary += `, except ${blocks} ${blocks === 1 ? "business" : "businesses"} you turned off individually`;
    if (form.lifecycle === LIFECYCLE.Deprecated) summary += ", while it is being removed";
    summary += ".";
  } else {
    summary = "After saving: only businesses you turn on individually get this feature.";
  }
  const envs = form.environments.map((e) => e.toLowerCase());
  if (envs.length > 0 && !envs.includes("*") && !envs.includes("production"))
    summary += ` It will not be on in Production — only in ${form.environments.map(environmentLabel).join(", ")}.`;
  return summary;
}

/**
 * Validate the operational settings a platform administrator may
 * change. Registry metadata is read-only and not part of the form.
 */
export function validateFeatureFlagForm(
  form: FeatureFlagForm,
): Partial<Record<keyof FeatureFlagForm, string>> {
  const errors: Partial<Record<keyof FeatureFlagForm, string>> = {};
  // A Nobody save (engaging the stop, or already stopped) with the
  // seeded (effective) list untouched omits environments on the
  // wire, preserving the stored allowlist — an empty effective list
  // must not block that save. Clearing the list by hand is an
  // intentional edit and still needs at least one environment chosen.
  if (
    form.environments.length === 0 &&
    !(form.killSwitch && sameEnvironments(form.environments, form.before.environments))
  )
    errors.environments = "Choose at least one environment (or Every environment).";
  if (form.reason.trim().length > 500)
    errors.reason = "The reason is too long (max 500 characters).";
  else if (!form.reason.trim() && engagesStop(form))
    errors.reason = "Give a reason when engaging the emergency stop.";
  else if (!form.reason.trim() && turnsOnForAnyone(form.before, form))
    errors.reason =
      isEveryoneOn(form) && !isEveryoneOn(form.before)
        ? "Give a reason when turning this on for everyone."
        : "Give a reason when turning this feature on.";
  return errors;
}

export function flagFormFromDto(flag: FeatureFlagDto): FeatureFlagForm {
  // Seed from the effective allowlist when the backend sends it: the
  // stored list may hold a legacy "*" or a name the registry no longer
  // supports, and re-sending it would widen or be refused.
  const environments = [...(flag.effectiveEnvironments ?? flag.environments)];
  const before: FeatureFlagForm["before"] = {
    lifecycle: flag.lifecycle,
    defaultEnabled: flag.defaultEnabled,
    environments: [...environments],
    killSwitch: flag.killSwitch,
    hasAllowOverride:
      (flag.allowOverrideCount ??
        flag.overrides.filter((o) => o.state === OVERRIDE_STATE.Allow).length) > 0,
  };
  return {
    audience: audienceOf(flag),
    before,
    lifecycle: flag.lifecycle,
    defaultEnabled: flag.defaultEnabled,
    environments,
    killSwitch: flag.killSwitch,
    reason: "",
    concurrencyStamp: flag.concurrencyStamp ?? null,
  };
}

const clean = (v: string) => (v.trim() ? v.trim() : null);

/**
 * UpdateFeatureFlagRequest body — operational settings plus the
 * concurrency stamp the flag was read with. Registry identity fields
 * (key, name, description, module, plan feature, release) are never
 * sent; the application definition owns them.
 *
 * `omitEnvironments` is the emergency-stop path (P1-4): the kill
 * engage/release must not round-trip the effective environment list.
 * If a registry change shrank the supported environments, sending the
 * effective subset would silently rewrite the stored allowlist (so
 * releasing the stop would not restore the previous settings), and an
 * empty effective list would get the emergency engage refused
 * outright. Omitted/null environments mean "preserve the stored
 * allowlist" on the backend, so the field is left out entirely.
 *
 * The same applies to a routine settings save via Nobody (engaging
 * the stop, or already stopped): when the seeded (effective) list is
 * untouched, the field is omitted automatically, so that save can
 * neither narrow the stored allowlist nor be refused for an empty
 * effective list. An intentional environment edit in the same save
 * (the list differs from the seed), and routine Preview/Everyone
 * saves, keep sending the administrator's chosen list.
 */
export function updateFlagBody(
  form: FeatureFlagForm,
  opts: { omitEnvironments?: boolean } = {},
) {
  const omitEnvironments =
    opts.omitEnvironments ||
    (form.killSwitch && sameEnvironments(form.environments, form.before.environments));
  return {
    lifecycle: form.lifecycle,
    defaultEnabled: form.defaultEnabled,
    ...(omitEnvironments ? {} : { environments: form.environments }),
    killSwitch: form.killSwitch,
    reason: clean(form.reason),
    concurrencyStamp: form.concurrencyStamp,
  };
}

/**
 * Plain words for the concurrency 409: someone else changed the flag
 * first. Only feature_flags.concurrency_conflict is that — any other
 * 409 (e.g. a retired flag refusing a change) keeps the server's own
 * plain message instead of being dressed up as a reload prompt.
 */
export const FLAG_CONFLICT_MESSAGE =
  "This feature was changed by someone else while you were working. Close this, open it again to see the latest settings, then try again.";

export function isFlagConflict(error: unknown): boolean {
  return (
    error instanceof ApiProblem &&
    error.status === 409 &&
    error.code === "feature_flags.concurrency_conflict"
  );
}

/** Plain words for audit operations; unknown operations show as-is so
 *  a newer backend never renders blank. */
const AUDIT_OPERATION_LABELS: Record<string, string> = {
  "feature_flag.registered": "Feature added from the application",
  "feature_flag.definition_synchronized": "Feature details updated by the application",
  "feature_flag.created": "Flag created",
  "feature_flag.updated": "Flag changed",
  "feature_flag.kill_switch_engaged": "Emergency stop engaged",
  "feature_flag.tenant_override_set": "Business set individually",
  "feature_flag.tenant_override_removed": "Individual business setting removed",
  "feature_flag.tenant_override_purged": "Business setting removed during account deletion",
};

export function auditOperationLabel(operation: string): string {
  return AUDIT_OPERATION_LABELS[operation] ?? operation;
}

// ---------------------------------------------------------------------------
// API (platform auth; permission platform.feature_flags.manage, except
// the module inventory which reads under platform.support.read)
// ---------------------------------------------------------------------------

export function listFeatureFlags() {
  return apiRequest<FeatureFlagDto[]>("/platform/feature-flags", { auth: "platform" });
}

export function listTenantOverrides(key: string, page: number, pageSize = 25, tenantId?: string) {
  const params = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
  if (tenantId) params.set("tenantId", tenantId);
  return apiRequest<FeatureFlagTenantOverridePageDto>(
    `/platform/feature-flags/${encodeURIComponent(key)}/tenants?${params.toString()}`,
    { auth: "platform" },
  );
}

/**
 * Save operational settings in ONE PUT. The backend allows forward
 * stage jumps in a single update (Planned → Preview or Released
 * directly), so there is no stage-walking: the chosen settings, the
 * reason and the concurrency stamp the flag was read with go together,
 * and a refusal comes back in the server's plain words.
 */
export function updateFeatureFlag(
  key: string,
  form: FeatureFlagForm,
  opts: { omitEnvironments?: boolean } = {},
) {
  return apiRequest<FeatureFlagDto>(`/platform/feature-flags/${encodeURIComponent(key)}`, {
    auth: "platform",
    method: "PUT",
    body: updateFlagBody(form, opts),
  });
}

export function setTenantOverride(
  key: string,
  tenantId: string,
  state: OverrideStateValue,
  reason: string,
) {
  return apiRequest<FeatureFlagDto>(
    `/platform/feature-flags/${encodeURIComponent(key)}/tenants/${tenantId}`,
    { auth: "platform", method: "PUT", body: { state, reason: clean(reason) } },
  );
}

export function removeTenantOverride(key: string, tenantId: string, reason: string) {
  const qs = clean(reason) ? `?reason=${encodeURIComponent(reason.trim())}` : "";
  return apiRequest<FeatureFlagDto>(
    `/platform/feature-flags/${encodeURIComponent(key)}/tenants/${tenantId}${qs}`,
    { auth: "platform", method: "DELETE" },
  );
}

/** One page of history, newest first. The endpoint sends no total, so
 *  the UI pages honestly: Next is offered only while a full page came
 *  back. Page size is clamped server-side to 1–200. */
export function listFeatureFlagAudit(key: string | undefined, page: number, pageSize = 50) {
  const params = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
  if (key) params.set("key", key);
  return apiRequest<FeatureFlagAuditDto[]>(`/platform/feature-flags/audit?${params.toString()}`, {
    auth: "platform",
  });
}

export function listPlatformModules() {
  return apiRequest<PlatformModuleDto[]>("/platform/modules", { auth: "platform" });
}
