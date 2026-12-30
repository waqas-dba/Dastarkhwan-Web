import type { DealComponentDraft, DiscountDraft } from "./menuLogic";

/**
 * D4g product-editor device draft: unsaved food basics kept on THIS
 * device for the same account + business (formDraft keying/TTL), so
 * leaving and returning loses nothing. Allowlist only — food name,
 * description, photo address, price, kitchen note, discount, deal
 * parts, group choice, the ids+names of already-saved extra choices
 * waiting to attach, and extra choices typed but not yet saved with
 * their own button (D3: an interrupted save — e.g. the free-choices
 * confirm — plus closing the browser must not lose them; they come
 * back typed, still unsaved, for the owner to check and save).
 * No customer, payment or credential data ever belongs in a food
 * form, and none is stored.
 */
export interface TypedExtraChoicesDraft {
  name: string;
  rule: { isRequired: boolean; minSelections: number; maxSelections: number };
  choices: { name: string; price: string }[];
}
export interface ProductEditorDraft {
  form: {
    name: string;
    description: string;
    imageUrl: string;
    basePrice: string;
    prepNotes: string;
  };
  discount: DiscountDraft;
  dealComponents: DealComponentDraft[];
  selling: boolean;
  newGroupId: string;
  newGroupName: string | null;
  pendingGroupIds: string[];
  /** Names parallel to pendingGroupIds, so a group that no longer
   *  exists on revisit can be named in plain words (D3). */
  pendingGroupNames: string[];
  typedExtraChoices: TypedExtraChoicesDraft | null;
  /** Sizes typed during Add (Concept A): created after the food. */
  pendingSizes: { name: string; price: string }[];
}

const str = (value: unknown, max = 2000): string =>
  typeof value === "string" ? value.slice(0, max) : "";

/** Allowlist sanitizer: anything not named here (including a
 *  sensitive field an older build may have written) is dropped. */
export function sanitizeProductEditorDraft(raw: unknown): ProductEditorDraft | null {
  if (!raw || typeof raw !== "object") return null;
  const source = raw as Record<string, unknown>;
  const formRaw =
    source.form && typeof source.form === "object"
      ? (source.form as Record<string, unknown>)
      : {};
  const form = {
    name: str(formRaw.name, 300),
    description: str(formRaw.description, 500),
    imageUrl: str(formRaw.imageUrl, 2000),
    basePrice: str(formRaw.basePrice, 40),
    prepNotes: str(formRaw.prepNotes, 500),
  };
  const discountRaw =
    source.discount && typeof source.discount === "object"
      ? (source.discount as Record<string, unknown>)
      : {};
  const discount: DiscountDraft = {
    enabled: discountRaw.enabled === true,
    type:
      discountRaw.type === "Percentage" || discountRaw.type === "FixedAmount"
        ? discountRaw.type
        : null,
    valueText: str(discountRaw.valueText, 40),
  };
  const dealComponents: DealComponentDraft[] = [];
  if (Array.isArray(source.dealComponents)) {
    for (const entry of source.dealComponents.slice(0, 50)) {
      if (!entry || typeof entry !== "object") continue;
      const c = entry as Record<string, unknown>;
      if (typeof c.componentProductId !== "string" || !c.componentProductId) continue;
      const quantity =
        typeof c.quantity === "number" && Number.isFinite(c.quantity)
          ? Math.min(1000, Math.max(1, Math.floor(c.quantity)))
          : 1;
      dealComponents.push({
        componentProductId: c.componentProductId,
        componentName: typeof c.componentName === "string" ? c.componentName.slice(0, 300) : null,
        quantity,
      });
    }
  }
  const pendingGroupIds = Array.isArray(source.pendingGroupIds)
    ? source.pendingGroupIds
        .filter((id): id is string => typeof id === "string" && id.length > 0)
        .slice(0, 50)
    : [];
  const pendingGroupNames = Array.isArray(source.pendingGroupNames)
    ? source.pendingGroupNames
        .slice(0, pendingGroupIds.length)
        .map((n) => (typeof n === "string" ? n.slice(0, 300) : ""))
    : [];
  const typedRaw =
    source.typedExtraChoices && typeof source.typedExtraChoices === "object"
      ? (source.typedExtraChoices as Record<string, unknown>)
      : null;
  let typedExtraChoices: TypedExtraChoicesDraft | null = null;
  if (typedRaw) {
    const ruleRaw =
      typedRaw.rule && typeof typedRaw.rule === "object"
        ? (typedRaw.rule as Record<string, unknown>)
        : {};
    const clampRule = (v: unknown, fallback: number) =>
      typeof v === "number" && Number.isFinite(v)
        ? Math.min(50, Math.max(0, Math.floor(v)))
        : fallback;
    const choices = Array.isArray(typedRaw.choices)
      ? typedRaw.choices
          .slice(0, 50)
          .filter((c): c is Record<string, unknown> => !!c && typeof c === "object")
          .map((c) => ({ name: str(c.name, 300), price: str(c.price, 40) }))
      : [];
    const typed: TypedExtraChoicesDraft = {
      name: str(typedRaw.name, 300),
      rule: {
        isRequired: ruleRaw.isRequired === true,
        minSelections: clampRule(ruleRaw.minSelections, 0),
        maxSelections: Math.max(1, clampRule(ruleRaw.maxSelections, 1)),
      },
      choices,
    };
    if (
      typed.name.trim() !== "" ||
      choices.some((c) => c.name.trim() !== "" || c.price.trim() !== "") ||
      typed.rule.isRequired ||
      typed.rule.minSelections !== 0 ||
      typed.rule.maxSelections !== 1
    )
      typedExtraChoices = typed;
  }
  const pendingSizes = Array.isArray(source.pendingSizes)
    ? source.pendingSizes
        .slice(0, 50)
        .filter((x): x is Record<string, unknown> => !!x && typeof x === "object")
        .map((x) => ({ name: str(x.name, 300), price: str(x.price, 40) }))
        .filter((x) => x.name.trim() !== "" || x.price.trim() !== "")
    : [];
  const draft: ProductEditorDraft = {
    form,
    discount,
    dealComponents,
    selling: source.selling !== false,
    newGroupId: str(source.newGroupId, 100),
    newGroupName:
      typeof source.newGroupName === "string" ? source.newGroupName.slice(0, 300) : null,
    pendingGroupIds,
    pendingGroupNames,
    typedExtraChoices,
    pendingSizes,
  };
  const hasContent =
    Object.values(form).some((v) => v.trim() !== "") ||
    discount.enabled ||
    dealComponents.length > 0 ||
    !draft.selling ||
    draft.newGroupId !== "" ||
    (draft.newGroupName ?? "").trim() !== "" ||
    pendingGroupIds.length > 0 ||
    typedExtraChoices !== null ||
    pendingSizes.length > 0;
  return hasContent ? draft : null;
}
