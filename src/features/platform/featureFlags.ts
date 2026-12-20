import { apiRequest } from "@/lib/api/client";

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
  createdAtUtc: string;
  updatedAtUtc?: string | null;
  overrides: FeatureFlagTenantOverrideDto[];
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

export interface FeatureFlagForm {
  key: string;
  name: string;
  description: string;
  owningModule: string;
  lifecycle: number;
  defaultEnabled: boolean;
  environments: string[];
  killSwitch: boolean;
  entitlementKeyDependency: string;
  introducedInRelease: string;
  reason: string;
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
  { value: LIFECYCLE.Proposed, label: "Planned", help: "Idea only. Off for every business — unless you turn one on individually below; that Allow setting works even at this stage.", tone: "neutral" },
  { value: LIFECYCLE.InDevelopment, label: "Being built", help: "Work in progress. Off for every business — unless you turn one on individually below; that Allow setting works even at this stage.", tone: "info" },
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

/**
 * Owning-module allowlist, mirrored from the backend validator.
 * Identity/Access/Tenant are deliberately absent: flags must never
 * gate sign-in, permissions or tenant lifecycle.
 */
export const OWNING_MODULES = [
  "Catalog", "Orders", "Delivery", "Payments", "Printing",
  "Store", "Subscription", "FeatureFlags", "Platform",
] as const;

/** Environment choices offered first; any other value already saved on
 *  a flag is kept as its own choice so editing never drops it. "*"
 *  means every environment. An empty list would mean no environment
 *  at all (backend fails closed), so at least one is required. */
export const COMMON_ENVIRONMENTS = ["Production", "Staging", "Development", "*"] as const;

export function environmentLabel(env: string): string {
  return env === "*" ? "Every environment" : env;
}

export function environmentOptions(existing: string[]): string[] {
  const out: string[] = [...COMMON_ENVIRONMENTS];
  for (const env of existing) {
    if (!out.some((e) => e.toLowerCase() === env.toLowerCase())) out.push(env);
  }
  return out;
}

/** Backend key rule: dotted lowercase, at least two parts, ≤100 chars. */
export const FLAG_KEY_PATTERN = /^[a-z][a-z0-9_]{0,39}(\.[a-z][a-z0-9_]{0,39})+$/;

export function flagKeyError(key: string): string | null {
  const trimmed = key.trim();
  if (!trimmed) return "Write a key, for example reports.advanced.";
  if (trimmed.length > 100 || !FLAG_KEY_PATTERN.test(trimmed))
    return "The key must be dotted lowercase, for example reports.advanced.";
  return null;
}

/**
 * Validate-first mirror of the backend create/update validators, so a
 * bad form is refused here in plain words instead of after a round
 * trip. `creating` adds the key + owning-module rules (both are fixed
 * once the flag exists). The emergency stop needs a reason — the
 * history row is the incident record.
 */
export function validateFeatureFlagForm(
  form: FeatureFlagForm,
  creating: boolean,
): Partial<Record<keyof FeatureFlagForm, string>> {
  const errors: Partial<Record<keyof FeatureFlagForm, string>> = {};
  if (creating) {
    const keyError = flagKeyError(form.key);
    if (keyError) errors.key = keyError;
    if (!(OWNING_MODULES as readonly string[]).includes(form.owningModule))
      errors.owningModule = "Choose which part of the system this flag controls.";
  }
  if (!form.name.trim()) errors.name = "Write a plain name for this flag.";
  else if (form.name.trim().length > 160) errors.name = "The name is too long (max 160 characters).";
  if (form.description.trim().length > 1000)
    errors.description = "The description is too long (max 1000 characters).";
  if (!LIFECYCLE_OPTIONS.some((o) => o.value === form.lifecycle))
    errors.lifecycle = "Choose a stage.";
  if (form.environments.length === 0)
    errors.environments = "Choose at least one environment (or Every environment).";
  if (form.entitlementKeyDependency.trim().length > 100)
    errors.entitlementKeyDependency = "That plan feature key is too long.";
  if (form.introducedInRelease.trim().length > 40)
    errors.introducedInRelease = "The release name is too long (max 40 characters).";
  if (form.reason.trim().length > 500)
    errors.reason = "The reason is too long (max 500 characters).";
  else if (form.killSwitch && !form.reason.trim())
    errors.reason = "Give a reason when engaging the emergency stop.";
  return errors;
}

export function emptyFlagForm(): FeatureFlagForm {
  return {
    key: "",
    name: "",
    description: "",
    owningModule: "Platform",
    // Deploy dark: a new flag starts Planned and off (backend guidance).
    lifecycle: LIFECYCLE.Proposed,
    defaultEnabled: false,
    environments: ["Production"],
    killSwitch: false,
    entitlementKeyDependency: "",
    introducedInRelease: "",
    reason: "",
  };
}

export function flagFormFromDto(flag: FeatureFlagDto): FeatureFlagForm {
  return {
    key: flag.key,
    name: flag.name,
    description: flag.description ?? "",
    owningModule: flag.owningModule,
    lifecycle: flag.lifecycle,
    defaultEnabled: flag.defaultEnabled,
    environments: [...flag.environments],
    killSwitch: flag.killSwitch,
    entitlementKeyDependency: flag.entitlementKeyDependency ?? "",
    introducedInRelease: flag.introducedInRelease ?? "",
    reason: "",
  };
}

const clean = (v: string) => (v.trim() ? v.trim() : null);

/** CreateFeatureFlagRequest body (no kill switch — a new flag cannot
 *  be born stopped; engage the stop after creating if needed). */
export function createFlagBody(form: FeatureFlagForm) {
  return {
    key: form.key.trim().toLowerCase(),
    name: form.name.trim(),
    description: clean(form.description),
    owningModule: form.owningModule,
    lifecycle: form.lifecycle,
    defaultEnabled: form.defaultEnabled,
    environments: form.environments,
    entitlementKeyDependency: clean(form.entitlementKeyDependency),
    introducedInRelease: clean(form.introducedInRelease),
    reason: clean(form.reason),
  };
}

/** UpdateFeatureFlagRequest body — full replace of the mutable facts;
 *  key and owning module are identity and are never sent. */
export function updateFlagBody(form: FeatureFlagForm) {
  return {
    name: form.name.trim(),
    description: clean(form.description),
    lifecycle: form.lifecycle,
    defaultEnabled: form.defaultEnabled,
    environments: form.environments,
    killSwitch: form.killSwitch,
    entitlementKeyDependency: clean(form.entitlementKeyDependency),
    introducedInRelease: clean(form.introducedInRelease),
    reason: clean(form.reason),
  };
}

/** Plain words for audit operations; unknown operations show as-is so
 *  a newer backend never renders blank. */
const AUDIT_OPERATION_LABELS: Record<string, string> = {
  "feature_flag.created": "Flag created",
  "feature_flag.updated": "Flag changed",
  "feature_flag.kill_switch_engaged": "Emergency stop engaged",
  "feature_flag.tenant_override_set": "Business set individually",
  "feature_flag.tenant_override_removed": "Individual business setting removed",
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

export function createFeatureFlag(form: FeatureFlagForm) {
  return apiRequest<FeatureFlagDto>("/platform/feature-flags", {
    auth: "platform",
    body: createFlagBody(form),
  });
}

export function updateFeatureFlag(key: string, form: FeatureFlagForm) {
  return apiRequest<FeatureFlagDto>(`/platform/feature-flags/${encodeURIComponent(key)}`, {
    auth: "platform",
    method: "PUT",
    body: updateFlagBody(form),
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
