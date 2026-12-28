import { describe, expect, it } from "vitest";
import {
  choiceIncludes,
  choicesToEntitlements,
  deactivatedMandatoryFeatures,
  createFeatureBody,
  createPlanBody,
  emptyPlanForm,
  entitlementsToChoices,
  featureInUse,
  featureUsageText,
  mandatoryCustomFeatures,
  mandatoryFeatures,
  missingEntitlementFeatures,
  missingMandatoryKeys,
  updateFeatureBody,
  updateDraftBody,
  validateFeatureForm,
  validatePlanBasics,
  validatePlanChoices,
  validatePlanPricing,
  type FeatureDto,
  type PlanForm,
} from "./planContract";

const features: FeatureDto[] = [
  { key: "ordering.delivery", name: "Delivery", type: 0, publiclyDisplayed: true, unlimitedAllowed: false, active: true },
  { key: "store.max_branches", name: "Branches", type: 1, unit: "branches", publiclyDisplayed: true, unlimitedAllowed: true, active: true },
  { key: "old.feature", name: "Old", type: 0, publiclyDisplayed: false, unlimitedAllowed: false, active: false },
];

function validForm(): PlanForm {
  return {
    ...emptyPlanForm(),
    name: "Growth",
    code: "GROWTH",
    monthlyPrice: "2999",
    annualPrice: "29990",
    choices: {
      "ordering.delivery": { included: true, limit: "", unlimited: false },
      "store.max_branches": { included: false, limit: "3", unlimited: false },
    },
  };
}

describe("plan contract validation mirrors backend", () => {
  it("requires name only — code is system-generated, never typed (2026-12-13); no category", () => {
    const errors = validatePlanBasics(emptyPlanForm());
    expect(errors.name).toBeTruthy();
    expect(errors.code).toBeUndefined();
    expect(emptyPlanForm()).not.toHaveProperty("category");
    expect(validatePlanBasics(validForm())).toEqual({});
    expect(validatePlanBasics({ ...validForm(), code: "" })).toEqual({});
  });

  it("rejects negative prices, >2 decimals, bad currency, out-of-range days", () => {
    const form = {
      ...validForm(),
      monthlyPrice: "-5",
      annualPrice: "10.999",
      currency: "PK",
      trialDays: "366",
      gracePeriodDays: "91",
    };
    const errors = validatePlanPricing(form);
    expect(errors.monthlyPrice).toBeTruthy();
    expect(errors.annualPrice).toBeTruthy();
    expect(errors.currency).toBeTruthy();
    expect(errors.trialDays).toBeTruthy();
    expect(errors.gracePeriodDays).toBeTruthy();
  });

  it("accepts a valid form", () => {
    expect(validatePlanBasics(validForm())).toEqual({});
    expect(validatePlanPricing(validForm())).toEqual({});
    expect(validatePlanChoices(validForm(), features)).toEqual({});
  });

  it("rejects negative numeric limits", () => {
    const form = validForm();
    form.choices["store.max_branches"] = { included: false, limit: "-1", unlimited: false };
    expect(validatePlanChoices(form, features).choices?.["store.max_branches"]).toBeTruthy();
  });
});

describe("plan payloads match backend shape", () => {
  it("create body carries every required field with numeric enums", () => {
    const body = createPlanBody(validForm(), features);
    expect(body).not.toHaveProperty("code");
    expect(body).toMatchObject({
      name: "Growth",
      visibility: 0,
      monthlyPrice: 2999,
      annualPrice: 29990,
      currency: "PKR",
      trialDays: 14,
      gracePeriodDays: 7,
    });
    expect(body.entitlements).toEqual([
      { featureKey: "ordering.delivery", booleanValue: true, unlimited: false },
      { featureKey: "store.max_branches", numericValue: 3, unlimited: false },
    ]);
  });

  it("payloads carry no category at all (removed end-to-end 2026-12-13)", () => {
    expect(createPlanBody(validForm(), features)).not.toHaveProperty("category");
    expect(updateDraftBody(validForm(), features)).not.toHaveProperty("category");
  });

  it("update draft body has no code", () => {
    expect(updateDraftBody(validForm(), features)).not.toHaveProperty("code");
  });

  it("J-07: switched-off booleans are sent as explicit offs; empty limits and inactive features omitted", () => {
    const form = validForm();
    form.choices["ordering.delivery"] = { included: false, limit: "", unlimited: false };
    form.choices["store.max_branches"] = { included: false, limit: "", unlimited: false };
    form.choices["old.feature"] = { included: true, limit: "", unlimited: false };
    // Explicit off is a complete value for publish completeness; an
    // omitted key would refuse as subscription.plan_incomplete.
    expect(choicesToEntitlements(form, features)).toEqual([
      { featureKey: "ordering.delivery", booleanValue: false, unlimited: false },
    ]);
    // Even a boolean never touched in the designer is sent off.
    const untouched = validForm();
    delete untouched.choices["ordering.delivery"];
    expect(choicesToEntitlements(untouched, features)).toContainEqual({
      featureKey: "ordering.delivery",
      booleanValue: false,
      unlimited: false,
    });
  });

  it("J-07: missingEntitlementFeatures names catalogue settings with no explicit value", () => {
    expect(
      missingEntitlementFeatures(
        [{ featureKey: "ordering.delivery", booleanValue: false, unlimited: false }],
        features,
      ).map((f) => f.key),
    ).toEqual(["store.max_branches"]);
    // Explicit 0 counts as set; inactive features never count.
    expect(
      missingEntitlementFeatures(
        [
          { featureKey: "ordering.delivery", booleanValue: false, unlimited: false },
          { featureKey: "store.max_branches", numericValue: 0, unlimited: false },
        ],
        features,
      ),
    ).toEqual([]);
  });

  it("unlimited numeric entitlement carries no numeric value", () => {
    const form = validForm();
    form.choices["store.max_branches"] = { included: false, limit: "3", unlimited: true };
    expect(choicesToEntitlements(form, features)).toContainEqual({
      featureKey: "store.max_branches",
      unlimited: true,
    });
  });

  it("entitlements round-trip into choices", () => {
    const choices = entitlementsToChoices([
      { featureKey: "ordering.delivery", booleanValue: true, unlimited: false },
      { featureKey: "store.max_branches", numericValue: 5, unlimited: false },
    ]);
    expect(choices["ordering.delivery"]?.included).toBe(true);
    expect(choices["store.max_branches"]?.limit).toBe("5");
  });

  it("create body sends no code — the server generates it from the name", () => {
    const form = { ...validForm(), name: "Growth Plus!", code: "TYPED_BY_HAND" };
    expect(createPlanBody(form, features)).not.toHaveProperty("code");
    expect(createPlanBody({ ...validForm(), name: "!!!" }, features)).not.toHaveProperty("code");
  });

  it("a fractional numeric limit is refused (counts are whole numbers)", () => {
    const form = validForm();
    form.choices["store.max_branches"] = { included: false, limit: "2.5", unlimited: false };
    expect(validatePlanChoices(form, features).choices?.["store.max_branches"]).toMatch(
      /whole number/,
    );
  });

  it("an existing custom-key entitlement is never sent — the backend refuses it on a plan", () => {
    const custom: FeatureDto = {
      key: "loyalty.points", name: "Points", type: 0, publiclyDisplayed: true,
      unlimitedAllowed: false, active: true, isKnownKey: false,
    };
    const form = validForm();
    form.choices["loyalty.points"] = { included: true, limit: "", unlimited: false };
    expect(choicesToEntitlements(form, [...features, custom])).not.toContainEqual(
      expect.objectContaining({ featureKey: "loyalty.points" }),
    );
    // A mandatory custom key blocks with the fix named, not a demand to
    // include what the server rejects.
    const mandatoryCustom = { ...custom, mandatory: true };
    expect(
      validatePlanChoices(form, [...features, mandatoryCustom]).choices?.["loyalty.points"],
    ).toMatch(/Switch off/);
    // R2-FE-01: it never joins the "include these" set or the required
    // count (unattainable), active or deactivated; it is reported on
    // its own with the switch-off-Required fix.
    const withCustom = [...features, mandatoryCustom];
    expect(mandatoryFeatures(withCustom).map((f) => f.key)).not.toContain("loyalty.points");
    expect(missingMandatoryKeys(emptyPlanForm(), withCustom)).not.toContain("loyalty.points");
    expect(mandatoryCustomFeatures(withCustom).map((f) => f.key)).toEqual(["loyalty.points"]);
    const deactivatedCustom = { ...mandatoryCustom, active: false };
    expect(deactivatedMandatoryFeatures([deactivatedCustom])).toEqual([]);
    expect(mandatoryCustomFeatures([deactivatedCustom]).map((f) => f.key)).toEqual(["loyalty.points"]);
  });
});

describe("feature contract", () => {
  it("requires key and name", () => {
    const errors = validateFeatureForm({
      key: "",
      name: "",
      description: "",
      type: "Boolean",
      unit: "",
      publiclyDisplayed: true,
      unlimitedAllowed: false,
      mandatory: false,
    });
    expect(errors.key).toBeTruthy();
    expect(errors.name).toBeTruthy();
  });

  it("wraps the feature and lower-cases the key", () => {
    const body = createFeatureBody({
      key: "Ordering.Delivery",
      name: "Delivery",
      description: "",
      type: "Boolean",
      unit: "ignored",
      publiclyDisplayed: true,
      unlimitedAllowed: true,
      mandatory: false,
    });
    expect(body).toEqual({
      acknowledgeUnknownKey: false,
      feature: {
        key: "ordering.delivery",
        name: "Delivery",
        description: null,
        type: 0,
        unit: null,
        publiclyDisplayed: true,
        unlimitedAllowed: false,
        mandatory: false,
      },
    });
  });
});

describe("feature edit contract (Lane D)", () => {
  const form = {
    key: "ordering.delivery", name: "Rider delivery", description: "By rider",
    type: "Boolean" as const, unit: "ignored", publiclyDisplayed: false, unlimitedAllowed: true,
    mandatory: false,
  };
  it("rejects keys with spaces/symbols and oversized unit/description", () => {
    expect(validateFeatureForm({ ...form, key: "bad key!" }).key).toBeTruthy();
    expect(validateFeatureForm({ ...form, type: "Numeric", unit: "x".repeat(41) }).unit).toBeTruthy();
    expect(validateFeatureForm({ ...form, description: "x".repeat(1001) }).description).toBeTruthy();
    expect(validateFeatureForm(form)).toEqual({});
  });
  it("edit body asserts the expected kind and forces boolean unlimited off", () => {
    expect(updateFeatureBody(form)).toEqual({
      type: 0,
      name: "Rider delivery", description: "By rider", unit: null,
      publiclyDisplayed: false, unlimitedAllowed: false,
      mandatory: false,
    });
    // Legacy wrong-kind row: asserting the catalogue kind is what makes the
    // backend refuse with feature_kind_mismatch instead of saving silently.
    expect(updateFeatureBody(form, "Numeric").type).toBe(1);
  });

  it("unknown-key acknowledgement is never sent — custom keys cannot be created (2026-12-13)", () => {
    const custom = { ...form, key: "loyalty.points" };
    expect(createFeatureBody(custom).acknowledgeUnknownKey).toBe(false);
    expect(validateFeatureForm({ ...form, key: "" }).key).toMatch(/Pick a feature from the list/);
  });

  it("usage text names plans (with overflow) and overrides; in-use blocks delete", () => {
    const base: FeatureDto = {
      key: "ordering.delivery", name: "Delivery", type: 0,
      publiclyDisplayed: true, unlimitedAllowed: false, active: true,
    };
    expect(featureUsageText(base)).toBeNull();
    expect(featureInUse(base)).toBe(false);
    const used: FeatureDto = {
      ...base,
      planUsageCount: 12,
      planUsage: [
        { planId: "1", code: "STARTER", name: "Starter" },
        { planId: "2", code: "GROWTH", name: "Growth" },
      ],
      overrideUsageCount: 3,
      isKnownKey: true,
    };
    expect(featureUsageText(used)).toBe("Used by 12 plans: Starter, Growth and 10 more · 3 shop overrides");
    expect(featureInUse(used)).toBe(true);
    const unused: FeatureDto = { ...base, planUsageCount: 0, planUsage: [], overrideUsageCount: 0 };
    expect(featureUsageText(unused)).toBe("Not used by any plan");
    expect(featureInUse(unused)).toBe(false);
  });
});

describe("mandatory (required) features gate the plan designer", () => {
  const mandatory: FeatureDto[] = [
    { key: "ordering.delivery", name: "Delivery", type: 0, publiclyDisplayed: true, unlimitedAllowed: false, active: true, mandatory: true },
    { key: "store.max_branches", name: "Branches", type: 1, unit: "branches", publiclyDisplayed: true, unlimitedAllowed: true, active: true, mandatory: true },
    { key: "ordering.whatsapp", name: "WhatsApp", type: 0, publiclyDisplayed: true, unlimitedAllowed: false, active: true, mandatory: false },
    { key: "store.digital_menu", name: "Menu", type: 0, publiclyDisplayed: true, unlimitedAllowed: false, active: false, mandatory: true },
  ];

  it("only active mandatory features are required; deactivated ones are reported separately", () => {
    expect(mandatoryFeatures(mandatory).map((f) => f.key)).toEqual([
      "ordering.delivery",
      "store.max_branches",
    ]);
    expect(deactivatedMandatoryFeatures(mandatory).map((f) => f.key)).toEqual(["store.digital_menu"]);
  });

  it("missing mandatory boolean and numeric both block", () => {
    const form = { ...emptyPlanForm(), choices: {} };
    expect(missingMandatoryKeys(form, mandatory)).toEqual([
      "ordering.delivery",
      "store.max_branches",
    ]);
    expect(validatePlanChoices(form, mandatory).choices?.["ordering.delivery"]).toBeTruthy();
    expect(validatePlanChoices(form, mandatory).choices?.["store.max_branches"]).toBeTruthy();
  });

  it("switched-off mandatory boolean does not count as included", () => {
    const form = {
      ...emptyPlanForm(),
      choices: {
        "ordering.delivery": { included: false, limit: "", unlimited: false },
        "store.max_branches": { included: false, limit: "3", unlimited: false },
      },
    };
    expect(missingMandatoryKeys(form, mandatory)).toEqual(["ordering.delivery"]);
  });

  it("mandatory numeric limit of 0 is blocked as meaningless, 1 and unlimited pass", () => {
    const base = {
      ...emptyPlanForm(),
      choices: {
        "ordering.delivery": { included: true, limit: "", unlimited: false },
        "store.max_branches": { included: false, limit: "0", unlimited: false },
      },
    };
    expect(missingMandatoryKeys(base, mandatory)).toEqual(["store.max_branches"]);
    expect(validatePlanChoices(base, mandatory).choices?.["store.max_branches"]).toMatch(/0 gives shops none/);
    expect(choiceIncludes(mandatory[1]!, base.choices["store.max_branches"])).toBe(false);

    const one = { ...base, choices: { ...base.choices, "store.max_branches": { included: false, limit: "1", unlimited: false } } };
    expect(missingMandatoryKeys(one, mandatory)).toEqual([]);
    expect(validatePlanChoices(one, mandatory)).toEqual({});

    const unlimited = { ...base, choices: { ...base.choices, "store.max_branches": { included: false, limit: "", unlimited: true } } };
    expect(missingMandatoryKeys(unlimited, mandatory)).toEqual([]);
  });

  it("non-mandatory numeric 0 is still a plain limit, not an error", () => {
    const optional = mandatory.map((f) => ({ ...f, mandatory: false }));
    const form = {
      ...emptyPlanForm(),
      choices: { "store.max_branches": { included: false, limit: "0", unlimited: false } },
    };
    expect(validatePlanChoices(form, optional)).toEqual({});
    expect(missingMandatoryKeys(form, optional)).toEqual([]);
  });

  it("duplicate feature key is caught before submit", () => {
    const errors = validateFeatureForm(
      {
        key: "Ordering.Delivery", name: "Delivery again", description: "",
        type: "Boolean", unit: "", publiclyDisplayed: true,
        unlimitedAllowed: false, mandatory: false,
      },
      { existingKeys: ["ordering.delivery"] },
    );
    expect(errors.key).toMatch(/already exists/);
  });
});
