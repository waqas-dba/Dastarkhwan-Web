/**
 * Subscription plan contract — mirrors the backend exactly
 * (CoreKit.Subscription.Contracts + CreatePlanRequestValidator /
 * UpdateDraftPlanRequestValidator / FeatureInputValidator +
 * SubscriptionPlanOperations business rules).
 *
 * Backend truth:
 * - CreatePlanRequest: name (required, ≤160), description (optional).
 *   Plan code is system-generated server-side from the name (owner
 *   directive 2026-12-13; collisions suffix -2, -3, …) and is never an
 *   editable field — the FE sends no code at all (the contract field is
 *   nullable and ignored). Existing plans keep their codes; edit never
 *   sends/changes code.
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
 * - Publish: { effectiveAtUtc } required date, not in the past;
 *   draft must not reference an inactive feature. J-07: every
 *   registry key needs an explicit value (on/off, a number, or
 *   unlimited) or publishing refuses subscription.plan_incomplete
 *   naming the missing keys — there is no acknowledgement or
 *   partial/private publish path. Published versions are immutable
 *   — changes go through a new draft version.
 * - SetPlanStatus: only Inactive or Archived (Draft/Published are refused;
 *   use draft editing + publish). Archive is refused while current
 *   subscriptions use the plan.
 * - Feature: { feature: { key (required, ≤100, unique, stored lower-case),
 *   name (required, ≤160), description?, type Boolean|Numeric, unit?,
 *   publiclyDisplayed (default true), unlimitedAllowed (Numeric only) } }.
 * Plan category was removed end-to-end (owner directive 2026-12-13):
 * no UI field, no payload field, no display/grouping.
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
  /** BILL-03: this version's commission percent; null = plan sets no
   *  rate (standard rate applies), 0 = explicit free-commission plan.
   *  Absent on older payloads — absence must round-trip as absence. */
  commissionRatePercent?: number | null;
  [key: string]: unknown;
}

export interface PlanDto {
  id: string;
  code: string;
  name: string;
  description?: string | null;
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
  /** BILL-03: projected version's commission percent (same version as
   *  price); null/absent = plan sets no rate. */
  commissionRatePercent?: number | null;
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
  /** Plain display name owned by the backend registry (T6-04). */
  name?: string;
  unit?: string | null;
  unlimitedAllowed?: boolean;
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
  visibility: PlanVisibility;
  displayOrder: string;
  recommended: boolean;
  monthlyPrice: string;
  annualPrice: string;
  currency: string;
  trialDays: string;
  gracePeriodDays: string;
  /** Commission percent as typed: "" = plan sets no rate (standard rate
   *  applies), "0" = free on purpose. BILL-09. */
  commissionRatePercent: string;
  /** True when the draft DTO actually carried the field. When false
   *  (older payload), update-draft must OMIT the field so the stored
   *  rate is kept and the SoD gate is not tripped (absent ≠ null). */
  commissionRateKnown: boolean;
  choices: Record<string, EntitlementChoice>;
}

export const emptyPlanForm = (): PlanForm => ({
  name: "",
  code: "",
  description: "",
  visibility: "Public",
  displayOrder: "0",
  recommended: false,
  monthlyPrice: "",
  annualPrice: "",
  currency: "PKR",
  trialDays: "14",
  gracePeriodDays: "7",
  commissionRatePercent: "",
  commissionRateKnown: true,
  choices: {},
});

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

/** Step 1 (basics) validation — mirrors the backend shape rules. The plan
 *  code is generated by the server at save, so it is never required
 *  from, or editable by, the user. */
export function validatePlanBasics(form: PlanForm): PlanFormErrors {
  const errors: PlanFormErrors = {};
  if (!form.name.trim()) errors.name = "Plan name is needed.";
  else if (form.name.trim().length > 160) errors.name = "Plan name is too long (160 characters at most).";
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
  const commission = form.commissionRatePercent.trim();
  if (commission) {
    if (!/^\d+(\.\d+)?$/.test(commission))
      errors.commissionRatePercent = "Type the percent itself, for example 3 for 3%. Leave empty if this plan sets no rate.";
    else if ((commission.split(".")[1]?.length ?? 0) > 4)
      errors.commissionRatePercent = "At most 4 decimal places, for example 2.5.";
    else if (Number(commission) > 100)
      errors.commissionRatePercent = "Commission cannot be more than 100%.";
  }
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
    // Legacy custom key: the backend refuses it on any plan (T6-02), so
    // it is never a choice here. A mandatory custom key additionally
    // blocks publish until "Required" is switched off in Features —
    // say that instead of demanding an inclusion the server rejects.
    if (f.isKnownKey === false) {
      if (isMandatory)
        choiceErrors[f.key] =
          "This is a custom key the system does not read, so it cannot be put on a plan. Switch off “Required in every plan” for it in Features first.";
      continue;
    }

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
    else if (!Number.isInteger(n))
      // Every numeric key the system reads is a count (branches,
      // employees); the backend refuses fractional limits (T6-05).
      choiceErrors[f.key] = "Limit must be a whole number, for example 3 — not 2.5.";
    else if (isMandatory && n === 0)
      // A required limit of 0 means shops get none of it — meaningless as
      // "required". The designer blocks it here and the backend refuses it
      // too (409 mandatory_feature_missing: 0 does not count).
      choiceErrors[f.key] =
        "Required feature — a limit of 0 gives shops none of this, so it does not count as included. Enter 1 or more, or mark it unlimited.";
  }
  return Object.keys(choiceErrors).length ? { choices: choiceErrors } : {};
}

/** All active features flagged mandatory that a plan can actually
 *  include — every plan must include them. Legacy custom keys are
 *  excluded: the system does not read them and the backend refuses
 *  them on any plan (T6-02), so counting one here would demand an
 *  inclusion the same screen forbids (R2-FE-01). They are reported
 *  separately by mandatoryCustomFeatures with the real fix. */
export function mandatoryFeatures(features: FeatureDto[]): FeatureDto[] {
  return features.filter(
    (f) => f.active && f.mandatory === true && f.isKnownKey !== false,
  );
}

/** Legacy custom keys still flagged mandatory (active or not). No plan
 *  can satisfy them; the fix is switching "Required in every plan" off
 *  in Features (or deleting the feature), never including them. */
export function mandatoryCustomFeatures(features: FeatureDto[]): FeatureDto[] {
  return features.filter((f) => f.mandatory === true && f.isKnownKey === false);
}

/** Mandatory features that are switched off in the catalogue. They cannot
 *  be included in a plan until reactivated, so the designer must say so
 *  instead of silently dropping the requirement. */
export function deactivatedMandatoryFeatures(features: FeatureDto[]): FeatureDto[] {
  return features.filter(
    (f) => !f.active && f.mandatory === true && f.isKnownKey !== false,
  );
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

/** Form choices → backend entitlement list.
 *  J-07 publish completeness: every on/off feature the system reads is
 *  sent with an EXPLICIT value — switched off is sent as off, never
 *  omitted. An omitted key is "no value set", and publishing refuses
 *  it (subscription.plan_incomplete) because buyers would hit a
 *  fail-closed refusal that reads as breakage, not a plan boundary.
 *  A numeric limit left empty is still omitted (empty means "not set
 *  yet" in the designer; the publish step names it and the admin
 *  sets a number or unlimited before publishing can succeed). */
export function choicesToEntitlements(form: PlanForm, features: FeatureDto[]): EntitlementInput[] {
  const out: EntitlementInput[] = [];
  for (const f of features) {
    if (!f.active) continue;
    // Legacy custom keys cannot be put on a plan (backend T6-02 refuses
    // the whole save) — never send one, even if an old draft held it.
    if (f.isKnownKey === false) continue;
    const choice = form.choices[f.key];
    if (featureTypeName(f.type) === "Boolean") {
      out.push({ featureKey: f.key, booleanValue: choice?.included === true, unlimited: false });
    } else if (!choice) {
      continue;
    } else if (choice.unlimited && f.unlimitedAllowed) {
      out.push({ featureKey: f.key, unlimited: true });
    } else if (choice.limit.trim()) {
      out.push({ featureKey: f.key, numericValue: Number(choice.limit), unlimited: false });
    }
  }
  return out;
}

/** J-07: catalogue features with NO explicit value in this entitlement
 *  list — the set publishing will refuse as incomplete (the backend
 *  checks its full registry; this mirrors it from the catalogue the
 *  designer can see, so the publish step can name them before the
 *  server has to). Explicit off / 0 counts as set. */
export function missingEntitlementFeatures(
  entitlements: EntitlementInput[] | null | undefined,
  features: FeatureDto[],
): FeatureDto[] {
  const present = new Set((entitlements ?? []).map((e) => e.featureKey));
  return features.filter(
    (f) => f.active && f.isKnownKey !== false && !present.has(f.key),
  );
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
  // No code: the server generates it from the name at save (collisions
  // suffix automatically). form.code is display-only for existing plans.
  // Commission: empty = null (plan sets no rate); a typed value — 0
  // included — is sent as-is. Writing a non-null rate needs the
  // commission permission server-side (draft-base SoD, BILL-02 §3.4).
  const commission = form.commissionRatePercent.trim();
  return {
    ...sharedBody(form, features),
    commissionRatePercent: commission ? Number(commission) : null,
  };
}

export function updateDraftBody(form: PlanForm, features: FeatureDto[]) {
  // Absent-vs-null (BILL-03): when the draft payload never carried the
  // field, omit it entirely — the backend keeps the stored rate and a
  // subscriptions-only save cannot half-fail. When known, always send
  // the round-tripped value (null = cleared/inherit) so an unchanged
  // rate resubmits exactly and only a real change needs both keys.
  if (!form.commissionRateKnown) return sharedBody(form, features);
  const commission = form.commissionRatePercent.trim();
  return {
    ...sharedBody(form, features),
    commissionRatePercent: commission ? Number(commission) : null,
  };
}

/** Prefill the form from a plan + its draft version (edit-draft flow). */
export function formFromPlan(plan: PlanDto): PlanForm {
  const draft = plan.draftVersion ?? null;
  return {
    name: plan.name ?? "",
    code: plan.code ?? "",
    description: plan.description ?? "",
    visibility: planVisibilityName(plan.visibility),
    displayOrder: String(plan.displayOrder ?? 0),
    recommended: plan.recommended === true,
    monthlyPrice: draft ? String(draft.monthlyPrice) : plan.monthlyPrice != null ? String(plan.monthlyPrice) : "",
    annualPrice: draft ? String(draft.annualPrice) : plan.annualPrice != null ? String(plan.annualPrice) : "",
    currency: draft?.currency ?? plan.currency ?? "PKR",
    trialDays: draft ? String(draft.trialDays) : plan.trialDays != null ? String(plan.trialDays) : "14",
    gracePeriodDays:
      draft ? String(draft.gracePeriodDays) : plan.gracePeriodDays != null ? String(plan.gracePeriodDays) : "7",
    // The DRAFT value is the SoD comparison base — never the published
    // projection. No draft (or a payload without the field) = unknown:
    // the field stays empty and update-draft omits it (see above).
    commissionRatePercent:
      draft && draft.commissionRatePercent != null ? String(draft.commissionRatePercent) : "",
    commissionRateKnown: !!draft && "commissionRatePercent" in draft,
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
    if (!form.key.trim()) errors.key = "Pick a feature from the list above. Only keys the system reads can be created.";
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

export function createFeatureBody(form: FeatureForm) {
  return {
    // Custom/invented keys cannot be created from the UI (owner directive
    // 2026-12-13), so the unknown-key acknowledgement is never sent: an
    // unknown key is refused by the backend, exactly as it should be.
    acknowledgeUnknownKey: false,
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
