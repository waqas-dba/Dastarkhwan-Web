/**
 * Subscription plan contract — mirrors the backend exactly
 * (CoreKit.Subscription.Contracts + CreatePlanRequestValidator /
 * UpdateDraftPlanRequestValidator / FeatureInputValidator +
 * SubscriptionPlanOperations business rules).
 *
 * Backend truth:
 * - CreatePlanRequest: code (required, ≤80, unique, stored upper-case),
 *   name (required, ≤160), description (optional), category (required, ≤40),
 *   visibility Public|Private, displayOrder (clamped ≥0), recommended,
 *   monthlyPrice + annualPrice (both required, ≥0, at most 2 decimals),
 *   currency (3-letter code), trialDays 0–365, gracePeriodDays 0–90,
 *   entitlements (list, may be empty; each feature must exist and be active,
 *   no duplicates, max 100; Boolean features take only a boolean value,
 *   Numeric features take a non-negative number or Unlimited when the
 *   feature allows it). Creating makes plan + version 1, both Draft.
 * - UpdateDraftPlanRequest: same fields minus code (code never changes);
 *   replaces the draft wholesale, entitlements included. Needs a draft.
 * - CreateNextDraft: no body; copies the newest version into a new draft.
 *   Refused while a draft already exists.
 * - Publish: { effectiveAtUtc } required, not in the past; draft must not
 *   reference an inactive feature. Published versions are immutable —
 *   changes go through a new draft version.
 * - SetPlanStatus: only Inactive or Archived (Draft/Published are refused;
 *   use draft editing + publish). Archive is refused while current
 *   subscriptions use the plan.
 * - Feature: { feature: { key (required, ≤100, unique, stored lower-case),
 *   name (required, ≤160), description?, type Boolean|Numeric, unit?,
 *   publiclyDisplayed (default true), unlimitedAllowed (Numeric only) } }.
 * Enums travel as numbers (no string-enum converter on the API).
 */

export type PlanVisibility = "Public" | "Private";
export type PlanStatus = "Draft" | "Published" | "Inactive" | "Archived";
export type FeatureType = "Boolean" | "Numeric";

export interface EntitlementInput {
  featureKey: string;
  booleanValue?: boolean | null;
  numericValue?: number | null;
  unlimited: boolean;
  /** Output-only marker (D-146C): "Plan" | "Override" on projections. */
  source?: string | null;
  /** Feature display name stamped by the backend (Lane D). */
  featureName?: string | null;
}

export interface PlanVersionDto {
  id: string;
  versionNumber: number;
  name: string;
  status: number | string;
  monthlyPrice: number;
  annualPrice: number;
  currency: string;
  trialDays: number;
  gracePeriodDays: number;
  effectiveAtUtc?: string | null;
  entitlements: EntitlementInput[];
  [key: string]: unknown;
}

export interface PlanDto {
  id: string;
  code: string;
  name: string;
  description?: string | null;
  category: string;
  visibility: number | string;
  status: number | string;
  displayOrder: number;
  recommended: boolean;
  publishedVersionId?: string | null;
  publishedVersionNumber?: number | null;
  monthlyPrice?: number | null;
  annualPrice?: number | null;
  currency?: string | null;
  trialDays?: number | null;
  gracePeriodDays?: number | null;
  entitlements: EntitlementInput[];
  draftVersion?: PlanVersionDto | null;
  /** When the published version goes live (Lane D); future = not buyable yet. */
  publishedVersionEffectiveAtUtc?: string | null;
  [key: string]: unknown;
}

export interface FeaturePlanUsage {
  planId: string;
  code: string;
  name: string;
}

export interface FeatureDto {
  key: string;
  name: string;
  description?: string | null;
  type: number | string;
  unit?: string | null;
  publiclyDisplayed: boolean;
  unlimitedAllowed: boolean;
  active: boolean;
  /** When true, every published plan must include this feature.
   *  Mandatory in the plan designer — pre-checked, cannot be left out. */
  mandatory?: boolean;
  /** Plans (any version) that include this feature; planUsage names at
   *  most the first 10. Deletable only when both usage counts are 0. */
  planUsageCount?: number;
  planUsage?: FeaturePlanUsage[];
  overrideUsageCount?: number;
  /** True when the system actually reads this key (known-entitlement-keys). */
  isKnownKey?: boolean;
  [key: string]: unknown;
}

/** GET /platform/subscriptions/known-entitlement-keys row.
 *  type: 0 = Boolean (on/off), 1 = Numeric (limit). */
export interface KnownEntitlementKeyDto {
  key: string;
  type: number | string;
  purpose: string;
  group: string;
}

/** Plain-words usage line, e.g. "Used by 2 plans: Starter, Growth".
 *  Returns null when the backend sent no usage fields at all. */
export function featureUsageText(f: FeatureDto): string | null {
  if (f.planUsageCount === undefined && f.overrideUsageCount === undefined) return null;
  const plans = f.planUsageCount ?? 0;
  const overrides = f.overrideUsageCount ?? 0;
  const parts: string[] = [];
  if (plans === 0) parts.push("Not used by any plan");
  else {
    const names = (f.planUsage ?? []).map((u) => u.name || u.code).filter(Boolean);
    const more = plans - names.length;
    parts.push(
      `Used by ${plans} plan${plans === 1 ? "" : "s"}${names.length ? `: ${names.join(", ")}` : ""}${more > 0 ? ` and ${more} more` : ""}`,
    );
  }
  if (overrides > 0)
    parts.push(`${overrides} shop override${overrides === 1 ? "" : "s"}`);
  return parts.join(" · ");
}

/** A feature can be deleted only when no plan and no shop override uses it.
 *  Unknown usage (fields absent) is not proof of unused — the caller must
 *  let the backend decide, so this returns true only on known-zero counts
 *  and `featureInUse` is the blocking check. */
export function featureInUse(f: FeatureDto): boolean {
  return (f.planUsageCount ?? 0) > 0 || (f.overrideUsageCount ?? 0) > 0;
}

const VISIBILITY_NAMES: PlanVisibility[] = ["Public", "Private"];
const STATUS_NAMES: PlanStatus[] = ["Draft", "Published", "Inactive", "Archived"];
const TYPE_NAMES: FeatureType[] = ["Boolean", "Numeric"];

function enumName<T extends string>(value: unknown, names: T[], fallback: T): T {
  if (typeof value === "number") return names[value] ?? fallback;
  if (typeof value === "string" && (names as string[]).includes(value)) return value as T;
  return fallback;
}

export const planVisibilityName = (v: unknown): PlanVisibility => enumName(v, VISIBILITY_NAMES, "Public");
export const planStatusName = (v: unknown): PlanStatus => enumName(v, STATUS_NAMES, "Draft");
export const featureTypeName = (v: unknown): FeatureType => enumName(v, TYPE_NAMES, "Boolean");

export const visibilityValue = (v: PlanVisibility): number => VISIBILITY_NAMES.indexOf(v);
export const featureTypeValue = (v: FeatureType): number => TYPE_NAMES.indexOf(v);

/** One feature's setting inside the plan form. */
export interface EntitlementChoice {
  /** Boolean feature switched on. */
  included: boolean;
  /** Numeric limit as typed; empty = not included in this plan. */
  limit: string;
  unlimited: boolean;
}

export interface PlanForm {
  name: string;
  code: string;
  description: string;
  category: string;
  visibility: PlanVisibility;
  displayOrder: string;
  recommended: boolean;
  monthlyPrice: string;
  annualPrice: string;
  currency: string;
  trialDays: string;
  gracePeriodDays: string;
  choices: Record<string, EntitlementChoice>;
}

export const emptyPlanForm = (): PlanForm => ({
  name: "",
  code: "",
  description: "",
  category: "",
  visibility: "Public",
  displayOrder: "0",
  recommended: false,
  monthlyPrice: "",
  annualPrice: "",
  currency: "PKR",
  trialDays: "14",
  gracePeriodDays: "7",
  choices: {},
});

export function suggestCode(name: string): string {
  return name
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 80);
}

export type PlanFormErrors = Partial<Record<Exclude<keyof PlanForm, "choices">, string>> & {
  choices?: Record<string, string>;
};

function moneyError(value: string, label: string): string | undefined {
  const v = value.trim();
  if (!v) return `${label} is needed. Put 0 for a free plan.`;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) return `${label} must be 0 or more.`;
  if (Math.round(n * 100) !== n * 100 && !/^\d+(\.\d{1,2})?$/.test(v))
    return `${label} can have at most two decimal places.`;
  return undefined;
}

function daysError(value: string, label: string, max: number): string | undefined {
  const v = value.trim();
  if (!v) return `${label} is needed. Put 0 for none.`;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0 || n > max) return `${label} must be a whole number from 0 to ${max}.`;
  return undefined;
}

/** Step 1 (basics) validation — mirrors the backend shape rules. */
export function validatePlanBasics(form: PlanForm, codeRequired: boolean): PlanFormErrors {
  const errors: PlanFormErrors = {};
  if (!form.name.trim()) errors.name = "Plan name is needed.";
  else if (form.name.trim().length > 160) errors.name = "Plan name is too long (160 characters at most).";
  if (codeRequired) {
    if (!form.code.trim()) errors.code = "Plan code is needed. It is the plan's permanent short name.";
    else if (form.code.trim().length > 80) errors.code = "Plan code is too long (80 characters at most).";
  }
  if (!form.category.trim()) errors.category = "Category is needed, for example Restaurant.";
  else if (form.category.trim().length > 40) errors.category = "Category is too long (40 characters at most).";
  const order = form.displayOrder.trim();
  if (order && (!Number.isInteger(Number(order)) || Number(order) < 0))
    errors.displayOrder = "Show order must be 0 or more. Smaller numbers show first.";
  return errors;
}

/** Step 2 (price & trial) validation. */
export function validatePlanPricing(form: PlanForm): PlanFormErrors {
  const errors: PlanFormErrors = {};
  errors.monthlyPrice = moneyError(form.monthlyPrice, "Monthly price");
  errors.annualPrice = moneyError(form.annualPrice, "Yearly price");
  if (!/^[A-Za-z]{3}$/.test(form.currency.trim()))
    errors.currency = "Currency must be a three-letter code, for example PKR.";
  errors.trialDays = daysError(form.trialDays, "Free trial days", 365);
  errors.gracePeriodDays = daysError(form.gracePeriodDays, "Grace days", 90);
  for (const k of Object.keys(errors) as (keyof PlanFormErrors)[])
    if (!errors[k]) delete errors[k];
  return errors;
}

/** Step 3 (features & limits) validation against the catalogue.
 *  Mandatory features must be included in the plan — a Boolean mandatory
 *  feature must be switched on, a Numeric mandatory feature must carry a
 *  limit (or unlimited when the feature allows it). */
export function validatePlanChoices(form: PlanForm, features: FeatureDto[]): PlanFormErrors {
  const choiceErrors: Record<string, string> = {};
  for (const f of features) {
    if (!f.active) continue;
    const choice = form.choices[f.key];
    const isMandatory = f.mandatory === true;

    if (isMandatory && !choice) {
      choiceErrors[f.key] = "Required feature — must be included in this plan.";
      continue;
    }
    if (!choice) continue;

    if (featureTypeName(f.type) !== "Numeric") {
      // Boolean: mandatory means included must be true.
      if (isMandatory && !choice.included) {
        choiceErrors[f.key] = "Required feature — switch it on to include it in this plan.";
      }
      continue;
    }

    // Numeric: mandatory means a limit or unlimited must be set.
    if (choice.unlimited) {
      if (!f.unlimitedAllowed) choiceErrors[f.key] = "This limit cannot be unlimited.";
      continue;
    }
    const v = choice.limit.trim();
    if (!v) {
      if (isMandatory) {
        choiceErrors[f.key] = "Required feature — enter a limit, or mark it unlimited.";
      }
      continue;
    }
    const n = Number(v);
    if (!Number.isFinite(n) || n < 0) choiceErrors[f.key] = "Limit must be 0 or more, or left empty.";
    else if (isMandatory && n === 0)
      // A required limit of 0 means shops get none of it — meaningless as
      // "required". The designer blocks it here and the backend refuses it
      // too (409 mandatory_feature_missing: 0 does not count).
      choiceErrors[f.key] =
        "Required feature — a limit of 0 gives shops none of this, so it does not count as included. Enter 1 or more, or mark it unlimited.";
  }
  return Object.keys(choiceErrors).length ? { choices: choiceErrors } : {};
}

/** All active features flagged mandatory — every plan must include them. */
export function mandatoryFeatures(features: FeatureDto[]): FeatureDto[] {
  return features.filter((f) => f.active && f.mandatory === true);
}

/** Mandatory features that are switched off in the catalogue. They cannot
 *  be included in a plan until reactivated, so the designer must say so
 *  instead of silently dropping the requirement. */
export function deactivatedMandatoryFeatures(features: FeatureDto[]): FeatureDto[] {
  return features.filter((f) => !f.active && f.mandatory === true);
}

/** Is this choice a real inclusion of the feature? For a mandatory
 *  numeric feature a limit of 0 does not count (see validatePlanChoices). */
export function choiceIncludes(
  feature: FeatureDto,
  choice: EntitlementChoice | undefined,
): boolean {
  if (!choice) return false;
  if (featureTypeName(feature.type) !== "Numeric") return choice.included === true;
  if (choice.unlimited) return true;
  const v = choice.limit.trim();
  if (!v) return false;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) return false;
  return !(feature.mandatory === true && n === 0);
}

/** Feature keys that are mandatory and still missing from the plan's choices. */
export function missingMandatoryKeys(form: PlanForm, features: FeatureDto[]): string[] {
  return mandatoryFeatures(features)
    .filter((f) => !choiceIncludes(f, form.choices[f.key]))
    .map((f) => f.key);
}

export function hasErrors(errors: PlanFormErrors): boolean {
  return Object.keys(errors).length > 0;
}

/** Form choices → backend entitlement list (only what the plan includes). */
export function choicesToEntitlements(form: PlanForm, features: FeatureDto[]): EntitlementInput[] {
  const out: EntitlementInput[] = [];
  for (const f of features) {
    if (!f.active) continue;
    const choice = form.choices[f.key];
    if (!choice) continue;
    if (featureTypeName(f.type) === "Boolean") {
      if (choice.included) out.push({ featureKey: f.key, booleanValue: true, unlimited: false });
    } else if (choice.unlimited && f.unlimitedAllowed) {
      out.push({ featureKey: f.key, unlimited: true });
    } else if (choice.limit.trim()) {
      out.push({ featureKey: f.key, numericValue: Number(choice.limit), unlimited: false });
    }
  }
  return out;
}

/** Backend entitlements → form choices (for editing a draft). */
export function entitlementsToChoices(entitlements: EntitlementInput[]): Record<string, EntitlementChoice> {
  const choices: Record<string, EntitlementChoice> = {};
  for (const e of entitlements ?? []) {
    choices[e.featureKey] = {
      included: e.booleanValue === true,
      limit: e.numericValue != null ? String(e.numericValue) : "",
      unlimited: e.unlimited === true,
    };
  }
  return choices;
}

function sharedBody(form: PlanForm, features: FeatureDto[]) {
  return {
    name: form.name.trim(),
    description: form.description.trim() || null,
    category: form.category.trim(),
    visibility: visibilityValue(form.visibility),
    displayOrder: Math.max(0, Number(form.displayOrder) || 0),
    recommended: form.recommended,
    monthlyPrice: Number(form.monthlyPrice),
    annualPrice: Number(form.annualPrice),
    currency: form.currency.trim().toUpperCase(),
    trialDays: Number(form.trialDays),
    gracePeriodDays: Number(form.gracePeriodDays),
    entitlements: choicesToEntitlements(form, features),
  };
}

export function createPlanBody(form: PlanForm, features: FeatureDto[]) {
  return { code: form.code.trim().toUpperCase(), ...sharedBody(form, features) };
}

export function updateDraftBody(form: PlanForm, features: FeatureDto[]) {
  return sharedBody(form, features);
}

/** Prefill the form from a plan + its draft version (edit-draft flow). */
export function formFromPlan(plan: PlanDto): PlanForm {
  const draft = plan.draftVersion ?? null;
  return {
    name: plan.name ?? "",
    code: plan.code ?? "",
    description: plan.description ?? "",
    category: plan.category ?? "",
    visibility: planVisibilityName(plan.visibility),
    displayOrder: String(plan.displayOrder ?? 0),
    recommended: plan.recommended === true,
    monthlyPrice: draft ? String(draft.monthlyPrice) : plan.monthlyPrice != null ? String(plan.monthlyPrice) : "",
    annualPrice: draft ? String(draft.annualPrice) : plan.annualPrice != null ? String(plan.annualPrice) : "",
    currency: draft?.currency ?? plan.currency ?? "PKR",
    trialDays: draft ? String(draft.trialDays) : plan.trialDays != null ? String(plan.trialDays) : "14",
    gracePeriodDays:
      draft ? String(draft.gracePeriodDays) : plan.gracePeriodDays != null ? String(plan.gracePeriodDays) : "7",
    choices: entitlementsToChoices(draft?.entitlements ?? plan.entitlements ?? []),
  };
}

export interface FeatureForm {
  key: string;
  name: string;
  description: string;
  type: FeatureType;
  unit: string;
  publiclyDisplayed: boolean;
  unlimitedAllowed: boolean;
  mandatory: boolean;
}

/** Backend feature-key rule (FeatureInputValidator): dot/underscore segments. */
export const FEATURE_KEY_PATTERN = /^[a-z0-9]+([._-][a-z0-9]+)*$/;

export function validateFeatureForm(
  form: FeatureForm,
  opts: { keyRequired?: boolean; existingKeys?: Iterable<string> } = {},
): Partial<Record<keyof FeatureForm, string>> {
  const errors: Partial<Record<keyof FeatureForm, string>> = {};
  if (opts.keyRequired !== false) {
    if (!form.key.trim()) errors.key = "Pick a feature from the list above, or type a custom key.";
    else if (form.key.trim().length > 100) errors.key = "Feature key is too long (100 characters at most).";
    else if (!FEATURE_KEY_PATTERN.test(form.key.trim().toLowerCase()))
      errors.key = "Use small letters, numbers, dots or underscores, for example ordering.delivery. No spaces.";
    else if (
      opts.existingKeys &&
      [...opts.existingKeys].some((k) => k.toLowerCase() === form.key.trim().toLowerCase())
    )
      errors.key = "A feature with this key already exists. Pick it from the list instead of creating it again.";
  }
  if (!form.name.trim()) errors.name = "Name is needed. This is what people read.";
  else if (form.name.trim().length > 160) errors.name = "Name is too long (160 characters at most).";
  if (form.unit.trim().length > 40) errors.unit = "Unit is too long (40 characters at most).";
  if (form.description.trim().length > 1000)
    errors.description = "Description is too long (1000 characters at most).";
  return errors;
}

export function createFeatureBody(form: FeatureForm, acknowledgeUnknownKey = false) {
  return {
    // A key the system does not read is refused unless the person creating
    // it explicitly acknowledged that nothing reads it yet.
    acknowledgeUnknownKey,
    feature: {
      key: form.key.trim().toLowerCase(),
      name: form.name.trim(),
      description: form.description.trim() || null,
      type: featureTypeValue(form.type),
      unit: form.type === "Numeric" ? form.unit.trim() || null : null,
      publiclyDisplayed: form.publiclyDisplayed,
      unlimitedAllowed: form.type === "Numeric" && form.unlimitedAllowed,
      mandatory: form.mandatory,
    },
  };
}

/**
 * PUT /features/{key} body: key and kind are immutable. `type` is an
 * optional assertion of the kind the system expects for this key — for a
 * known key the caller passes the catalogue kind, so a legacy row created
 * with the wrong kind is refused (409 feature_kind_mismatch) with the
 * remove-from-plans / delete / recreate guidance instead of silently
 * saving. Defaults to the form's (stored) kind.
 */
export function updateFeatureBody(form: FeatureForm, expectedType: FeatureType = form.type) {
  return {
    type: featureTypeValue(expectedType),
    name: form.name.trim(),
    description: form.description.trim() || null,
    unit: form.type === "Numeric" ? form.unit.trim() || null : null,
    publiclyDisplayed: form.publiclyDisplayed,
    unlimitedAllowed: form.type === "Numeric" && form.unlimitedAllowed,
    mandatory: form.mandatory,
  };
}
