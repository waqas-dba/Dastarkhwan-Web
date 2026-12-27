import type { DealComponentDraft, DiscountDraft } from "./menuLogic";

/**
 * D4g product-editor device draft: unsaved food basics kept on THIS
 * device for the same account + business (formDraft keying/TTL), so
 * leaving and returning loses nothing. Allowlist only — food name,
 * description, photo address, price, kitchen note, discount, deal
 * parts, group choice and the ids of already-saved extra choices
 * waiting to attach. No customer, payment or credential data ever
 * belongs in a food form, and none is stored. Typed-but-unsaved
 * extra choices are NOT kept (they have their own Save button; the
 * editor blocks Save food while they are typed).
 */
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
  const draft: ProductEditorDraft = {
    form,
    discount,
    dealComponents,
    selling: source.selling !== false,
    newGroupId: str(source.newGroupId, 100),
    newGroupName:
      typeof source.newGroupName === "string" ? source.newGroupName.slice(0, 300) : null,
    pendingGroupIds,
  };
  const hasContent =
    Object.values(form).some((v) => v.trim() !== "") ||
    discount.enabled ||
    dealComponents.length > 0 ||
    !draft.selling ||
    draft.newGroupId !== "" ||
    (draft.newGroupName ?? "").trim() !== "" ||
    pendingGroupIds.length > 0;
  return hasContent ? draft : null;
}
