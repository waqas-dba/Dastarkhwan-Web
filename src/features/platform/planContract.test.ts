import { describe, expect, it } from "vitest";
import {
  choicesToEntitlements,
  createFeatureBody,
  createPlanBody,
  emptyPlanForm,
  entitlementsToChoices,
  suggestCode,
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
    category: "Restaurant",
    monthlyPrice: "2999",
    annualPrice: "29990",
    choices: {
      "ordering.delivery": { included: true, limit: "", unlimited: false },
      "store.max_branches": { included: false, limit: "3", unlimited: false },
    },
  };
}

describe("plan contract validation mirrors backend", () => {
  it("requires name, code and category on create", () => {
    const errors = validatePlanBasics(emptyPlanForm(), true);
    expect(errors.name).toBeTruthy();
    expect(errors.code).toBeTruthy();
    expect(errors.category).toBeTruthy();
  });

  it("code not required when editing a draft", () => {
    const form = { ...validForm(), code: "" };
    expect(validatePlanBasics(form, false).code).toBeUndefined();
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
    expect(validatePlanBasics(validForm(), true)).toEqual({});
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
    expect(body).toMatchObject({
      code: "GROWTH",
      name: "Growth",
      category: "Restaurant",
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

  it("update draft body has no code", () => {
    expect(updateDraftBody(validForm(), features)).not.toHaveProperty("code");
  });

  it("omits switched-off booleans, empty limits and inactive features", () => {
    const form = validForm();
    form.choices["ordering.delivery"] = { included: false, limit: "", unlimited: false };
    form.choices["store.max_branches"] = { included: false, limit: "", unlimited: false };
    form.choices["old.feature"] = { included: true, limit: "", unlimited: false };
    expect(choicesToEntitlements(form, features)).toEqual([]);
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

  it("suggests an upper-case code from the name", () => {
    expect(suggestCode("Growth Plus!")).toBe("GROWTH_PLUS");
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
  it("edit body carries no key/kind and forces boolean unlimited off", () => {
    expect(updateFeatureBody(form)).toEqual({
      name: "Rider delivery", description: "By rider", unit: null,
      publiclyDisplayed: false, unlimitedAllowed: false,
      mandatory: false,
    });
  });
});
