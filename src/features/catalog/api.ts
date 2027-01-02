import { apiDownload, apiRequest } from "@/lib/api/client";
import { toPage, type Page } from "@/lib/utils";
import { isArchivedMenu, menusToRepublish, publishFailureMessage } from "./menuLogic";
import { ImportSendError, MAX_IMPORT_ROWS, planImportChunks } from "./importLogic";
import { ApiProblem } from "@/lib/api/problem";

export type DiscountType = "Percentage" | "FixedAmount";

/** One food inside a deal (bundle). Reads carry the name for display;
 *  writes send only componentProductId + quantity. */
export interface DealComponentDto {
  componentProductId: string;
  componentName?: string | null;
  quantity: number;
}

export interface ProductDto {
  id: string;
  name: string;
  description?: string | null;
  imageUrl?: string | null;
  basePrice?: number | null;
  /** Product-wise discount (owner directive 2026-12-15). Absent on older
   *  backends = no discount. When enabled, type + value are set. */
  discountEnabled?: boolean;
  discountType?: DiscountType | null;
  discountValue?: number | null;
  /** Deal (bundle of other foods). Absent on older backends = not a deal.
   *  A deal's price is basePrice; it never has sizes or add-ons. */
  isDeal?: boolean;
  dealComponents?: DealComponentDto[] | null;
  currency: string;
  isActive: boolean;
  prepNotes?: string | null;
  concurrencyStamp: string;
  /** Active sizes/add-on groups summary from the product list read. */
  variantCount?: number;
  variantFromPrice?: number | null;
  modifierGroupCount?: number;
}
export interface VariantDto {
  id: string;
  productId: string;
  name: string;
  price: number;
  displayOrder: number;
  isActive: boolean;
  concurrencyStamp?: string | null;
}
export interface ModifierDto {
  id: string;
  groupId: string;
  name: string;
  priceDelta: number;
  displayOrder: number;
  isActive: boolean;
  concurrencyStamp?: string | null;
}
export interface AssignedProductDto {
  productId: string;
  productName: string;
}
export interface ModifierGroupDto {
  id: string;
  /** Origin food for a group first made on one food; null for a group
   *  made on the Add-on groups screen. Reusable groups are shared through
   *  assignments, so this is never "the only food that uses it". */
  productId: string | null;
  name: string;
  isRequired: boolean;
  minSelections: number;
  maxSelections: number;
  displayOrder: number;
  isActive: boolean;
  concurrencyStamp?: string | null;
  modifiers: ModifierDto[];
  /** Every food using this group. Absent/empty on older payloads. */
  assignedProducts?: AssignedProductDto[];
}
/** A different extra price for one add-on choice at one branch. */
export interface BranchVariantOverrideDto {
  id?: string;
  variantId: string;
  productId: string;
  branchId: string;
  price: number;
  concurrencyStamp?: string | null;
}
export interface BranchModifierOverrideDto {
  id?: string;
  modifierId: string;
  branchId: string;
  priceDelta: number;
  concurrencyStamp?: string | null;
}
export interface PublishCheckProblem {
  code?: string;
  message: string;
  productName?: string | null;
  productId?: string | null;
  menuItemId?: string | null;
  groupId?: string | null;
}
/** One entry of the publish change-summary (Phase 4 D5d, additive BE
 *  contract 2026-12-27): a food/group publishing would add, remove or
 *  change for customers. Price legs are the customer-facing display
 *  price (from-price when old/newPriceIsFrom); a null leg means no
 *  price resolves on that side — never read it as zero. */
export interface PublishChange {
  kind: "Added" | "Removed" | "Changed" | string;
  name: string;
  sectionName?: string | null;
  isSection?: boolean;
  isDeal?: boolean;
  oldPrice?: number | null;
  newPrice?: number | null;
  oldPriceIsFrom?: boolean;
  newPriceIsFrom?: boolean;
  currency?: string;
  details?: string[] | null;
}
export interface PublishCheckResult {
  problems: PublishCheckProblem[];
  warnings: (string | PublishCheckProblem)[];
  sectionCount: number;
  itemCount: number;
  dealCount: number;
  hasUnpublishedChanges: boolean;
  isPublished: boolean;
  /** Additive (D5d): bounded change list (first 100) + exact total.
   *  Absent/null on an older backend = summary unknown, never "no
   *  changes". */
  changes?: PublishChange[] | null;
  totalChangeCount?: number;
  /** When the draft first diverged from live. Null/absent = matches
   *  live OR age unknown (pre-stamp changes) — never invent an age. */
  draftChangedAtUtc?: string | null;
}
export interface ProductDetail {
  product: ProductDto;
  variants: VariantDto[];
  modifierGroups: ModifierGroupDto[];
}
export interface MenuDto {
  id: string;
  name: string;
  description?: string | null;
  displayOrder: number;
  isDefault: boolean;
  status: string | number;
  isPublished: boolean;
  publishedVersion: number;
  hasUnpublishedChanges: boolean;
  concurrencyStamp?: string;
  /** Publish warnings (D-146B, e.g. a food priced at 0) — only on the
   *  publish response; null/absent on ordinary reads. */
  warnings?: string[] | null;
  /** Additive backend warning when a published menu will not be the one
   *  customers mainly see (BE-01). Absent on older backends. */
  servingWarning?: string | null;
  /** Additive (D5d): when unpublished changes first appeared; null =
   *  none, or age unknown. Absent on older backends. */
  draftChangedAtUtc?: string | null;
}
export interface MenuSectionDto {
  id: string;
  menuId: string;
  name: string;
  displayOrder: number;
  isActive: boolean;
  /** Seasonal group window (single menu, owner 2027-01-01): a group
   *  like "Ramadan foods" shows to customers only between these
   *  dates (ISO yyyy-mm-dd, shop timezone; null/absent = always).
   *  Additive — absent on older backends = no window known. */
  showFrom?: string | null;
  showTo?: string | null;
  concurrencyStamp?: string;
}
export interface MenuItemDto {
  id: string;
  menuId: string;
  sectionId?: string | null;
  productId: string;
  productName: string;
  productIsActive: boolean;
  displayOrder: number;
  /** Menu-item price leg (null = use the usual price). */
  price?: number | null;
  /** Base leg (item ?? product) on the new contract; the display/from
   *  price on old payloads — see builderPriceLeg in menuLogic. */
  resolvedPrice?: number | null;
  /** From-price incl. cheapest required extras (label only). Absent on
   *  old payloads, where resolvedPrice already is that display price. */
  displayPrice?: number | null;
  hasVariants?: boolean;
  variantFromPrice?: number | null;
  currency?: string;
  description?: string | null;
  isAvailable: boolean;
  dineIn: boolean;
  takeaway: boolean;
  whatsAppOrdering: boolean;
  delivery: boolean;
  concurrencyStamp?: string;
  /** B7 frozen published legs when this item came from the staff
   *  published menu; the line dialog uses these instead of draft detail. */
  staffVariants?: StaffMenuVariant[];
  staffModifierGroups?: StaffMenuModifierGroup[];
}
/** B7 staff published-menu DTOs (GET /catalog/published-menu). Price is
 *  the base leg (branch ?? item ?? product, nullable for variant-only);
 *  displayPrice is the from-price incl. cheapest required extras (label
 *  only). Old payloads omit displayPrice and price IS the display price.
 *  Variants/modifier groups are the frozen published legs with Guids. */
export interface StaffMenuVariant { variantId: string; name: string; price: number }
export interface StaffMenuModifier { modifierId: string; name: string; priceDelta: number }
export interface StaffMenuModifierGroup {
  groupId: string; name: string;
  isRequired: boolean; minSelections: number; maxSelections: number;
  modifiers: StaffMenuModifier[];
}
export interface StaffMenuItem {
  menuItemId: string; productId: string; name: string;
  description?: string | null; imageUrl?: string | null;
  price?: number | null; displayPrice?: number | null; currency: string; isAvailable: boolean;
  dineIn: boolean; takeaway: boolean; whatsAppOrdering: boolean; delivery: boolean;
  variants: StaffMenuVariant[]; modifierGroups: StaffMenuModifierGroup[];
}
export interface StaffPublishedMenu {
  menuId: string; publishedVersion: number; publishedAtUtc?: string | null;
  branchId?: string | null;
  sections: { name: string | null; items: StaffMenuItem[] }[];
}

/** Flatten the staff published menu into the MenuItemDto shape staff
 *  order entry already consumes, carrying the frozen variants/groups so
 *  the line dialog never re-reads draft product detail. */
/** Cheapest required-extra addition (mirror of the backend display-price
 *  rule: per group, the minSelections cheapest deltas). Used only to
 *  recover the base leg from an old payload whose price is the display
 *  price, so composition never double-counts required extras. */
export function mandatoryModifierMinimum(
  groups: readonly { minSelections: number; modifiers: readonly { priceDelta: number }[] }[],
): number {
  let total = 0;
  for (const g of groups) {
    if (g.minSelections <= 0) continue;
    total += g.modifiers.map((m) => m.priceDelta).sort((a, b) => a - b).slice(0, g.minSelections)
      .reduce((sum, d) => sum + d, 0);
  }
  return Math.round(total * 100) / 100;
}

export function staffMenuItems(menu: StaffPublishedMenu): MenuItemDto[] {
  return menu.sections.flatMap((section) =>
    section.items.map((item, index) => {
      const isNewContract = item.displayPrice !== undefined;
      const displayPrice = isNewContract ? (item.displayPrice ?? null) : (item.price ?? null);
      // Base leg for composition; labels use displayPrice. Old payload:
      // price is the display price, so strip the required-extra minimum
      // (sized items compose from the chosen variant leg instead).
      const leg = isNewContract
        ? (item.price ?? null)
        : item.price == null || item.variants.length > 0
          ? null
          : Math.round((item.price - mandatoryModifierMinimum(item.modifierGroups)) * 100) / 100;
      return {
      id: item.menuItemId,
      menuId: menu.menuId,
      productId: item.productId,
      productName: item.name,
      productIsActive: true,
      displayOrder: index,
      price: leg,
      resolvedPrice: leg,
      displayPrice,
      hasVariants: item.variants.length > 0,
      variantFromPrice: item.variants.length > 0 ? Math.min(...item.variants.map((v) => v.price)) : null,
      currency: item.currency,
      description: item.description ?? null,
      isAvailable: item.isAvailable,
      dineIn: item.dineIn,
      takeaway: item.takeaway,
      whatsAppOrdering: item.whatsAppOrdering,
      delivery: item.delivery,
      staffVariants: item.variants,
      staffModifierGroups: item.modifierGroups,
      };
    }),
  );
}

export interface BranchOverrideDto {
  id: string;
  menuItemId: string;
  branchId: string;
  /** Null = no branch price; the usual menu price applies. */
  price?: number | null;
  isAvailable: boolean;
  /** Additive: send back on PUT/DELETE when present (QA-11). */
  concurrencyStamp?: string | null;
}
export interface MenuDetail {
  menu: MenuDto;
  sections: MenuSectionDto[];
  items: MenuItemDto[];
  branchIds: string[];
}
export interface ImportModifierGroupSpec {
  name: string;
  isRequired: boolean;
  minSelections: number;
  maxSelections: number;
  displayOrder: number;
  modifiers: { name: string; priceDelta: number; displayOrder: number }[];
}
export interface ImportRow {
  id: string;
  sheetName: string;
  rowNumber: number;
  sectionName?: string | null;
  productName: string;
  description?: string | null;
  price?: number | null;
  priceIsFormula: boolean;
  variantCandidates: { columnName: string; price?: number | null }[];
  resolution: string | number;
  matchedProductId?: string | null;
  acceptVariants: boolean;
  error?: string | null;
  imageUrl?: string | null;
  modifierGroups?: ImportModifierGroupSpec[] | null;
  prepNotes?: string | null;
  /** Non-blocking row warnings from staging (H-3); absent on old backends. */
  warnings?: string[] | null;
  entityKind?: string;
  entity?: ImportStageRow["entity"];
}
export interface BulkOperationResult {
  requested: number;
  changed: number;
  alreadyInState: number;
  changes: { itemId: string; oldPrice?: number | null; newPrice: number; otherMenusBumped?: number }[];
}
export interface ImportSessionDetail {
  session: { id: string; fileName: string; status: string | number; rowCount: number; appliedCount: number };
  rows: ImportRow[];
}
/** Confirm outcome (H-3): details[] carries the per-row skip/apply notes
 *  as plain strings; older backends omit it. */
export interface ImportConfirmResult {
  applied?: number;
  skipped?: number;
  details?: string[] | null;
  warnings?: string[] | null;
}

/* Typed write DTOs (FE-15): catalog writes are no longer Record<string, unknown>. */
export interface ProductWrite {
  name: string;
  description: string | null;
  imageUrl: string | null;
  basePrice: number | null;
  currency: string;
  prepNotes: string | null;
  /** Always sent (never omitted) so an edit can never silently wipe or
   *  keep a discount the owner did not choose. Disabled = type/value null. */
  discountEnabled: boolean;
  discountType: DiscountType | null;
  discountValue: number | null;
  /** Always sent so an edit can never silently turn a deal into a plain
   *  food (or the reverse). Non-deals send false + []. */
  isDeal: boolean;
  dealComponents: { componentProductId: string; quantity: number }[];
  /** Create only (F-01): the group this food is placed in, atomically
   *  with the create. The backend refuses a create without one
   *  ("Pick a group for this food, or make a new group."). Edits omit
   *  it — moving groups is a menu-item update, not a product update. */
  sectionId?: string | null;
  concurrencyStamp?: string | null;
}
/** Build a product write body preserving the stored currency:
 *  an edit must never overwrite it with a default. Deal fields default
 *  to the stored product's, so a caller that does not edit the deal
 *  can never wipe it by omission. */
export function productWriteBody(
  existing:
    | Pick<ProductDto, "currency" | "concurrencyStamp" | "isDeal" | "dealComponents">
    | null
    | undefined,
  fields: Omit<ProductWrite, "currency" | "concurrencyStamp" | "isDeal" | "dealComponents"> & {
    isDeal?: boolean;
    dealComponents?: { componentProductId: string; quantity: number }[];
  },
): ProductWrite {
  return {
    ...fields,
    isDeal: fields.isDeal ?? existing?.isDeal ?? false,
    dealComponents:
      fields.dealComponents ??
      (existing?.dealComponents ?? []).map((c) => ({
        componentProductId: c.componentProductId,
        quantity: c.quantity,
      })),
    currency: existing?.currency?.trim() ? existing.currency : "PKR",
    ...(existing ? { concurrencyStamp: existing.concurrencyStamp ?? null } : {}),
  };
}
export interface VariantWrite { name: string; price: number; displayOrder: number; concurrencyStamp?: string | null }
export interface ModifierGroupWrite { name: string; isRequired: boolean; minSelections: number; maxSelections: number; displayOrder: number; concurrencyStamp?: string | null }
/** Store-level group create may carry its first choices in one call. */
export interface ModifierGroupCreateWrite extends ModifierGroupWrite {
  choices?: { name: string; priceDelta: number; displayOrder: number }[];
}
export interface ModifierWrite { name: string; priceDelta: number; displayOrder: number; concurrencyStamp?: string | null }
export interface MenuWrite { name: string; description: string | null; displayOrder: number; concurrencyStamp?: string | null }
export interface SectionWrite { name: string; displayOrder: number; showFrom?: string | null; showTo?: string | null; concurrencyStamp?: string | null }
export interface MenuItemWrite {
  productId?: string;
  sectionId: string | null;
  price: number | null;
  description: string | null;
  displayOrder: number;
  isAvailable: boolean;
  dineIn: boolean;
  takeaway: boolean;
  whatsAppOrdering: boolean;
  delivery: boolean;
  concurrencyStamp?: string | null;
}
export interface BranchOverrideWrite { price: number | null; isAvailable: boolean; concurrencyStamp?: string | null }
/**
 * Smart branch tools (Prices easy, owner 2027-01-02): ONE atomic
 * batch for copy / bulk / reset / restore-undo — never a loop of
 * single-price calls from the frontend. Operation: 0 Copy (from
 * sourceBranchId), 1 Bulk (sectionId null = all foods; bulkKind
 * 0 Percent / 1 Rupees, bulkValue signed, server rounds to the
 * nearest Rs 10 and a result equal to the menu price removes the
 * difference), 2 Reset (menu price + sold here), 3 Restore (Undo:
 * `restore` is the exact `previous` snapshot an earlier batch
 * returned). Every confirmed intent carries ONE idempotencyKey,
 * reused on retry of that same intent (never fresh per attempt);
 * Undo is a new Restore intent with its own key. The server is authoritative —
 * the preview is computed from loaded data only.
 */
export interface BranchDifferencesSnapshot {
  // soldOutUntilUtc rides previous/current so Undo/Restore
  // round-trips a sold-out-today state exactly (BE 2027-01-02);
  // the snapshot object is sent back as-is, never rebuilt.
  items: {
    menuItemId: string;
    price: number | null;
    isAvailable: boolean;
    soldOutUntilUtc: string | null;
  }[];
  // Size / extra-choice differences always carry a real price —
  // the backend snapshot never sends null for these (review low).
  variants: { variantId: string; price: number }[];
  modifiers: { modifierId: string; priceDelta: number }[];
}
export interface BranchDifferencesBatchWrite {
  targetBranchId: string;
  operation: 0 | 1 | 2 | 3;
  sourceBranchId?: string;
  sectionId?: string | null;
  bulkKind?: 0 | 1;
  bulkValue?: number;
  restore?: BranchDifferencesSnapshot;
  idempotencyKey: string;
}
export interface BranchDifferencesBatchResult {
  changed: number;
  changedMenuItemIds: string[];
  previous: BranchDifferencesSnapshot;
  current: BranchDifferencesSnapshot;
}
export interface BulkAvailabilityWrite {
  menuId: string;
  menuItemIds: string[];
  target: number;
  isAvailable: boolean;
  branchId: string | null;
  /** Sold-out mode (2027-01-02): "today" returns by itself tomorrow
   *  morning (shop timezone, server-side); "until-turned-on" stays until turned
   *  back on. Omitted = until-turned-on (historical behaviour). */
  soldOutMode?: "today" | "until-turned-on";
}

/** Structured menu/price activity (BE lane 2027-01-02): branch-scoped
 *  projection, never parsed audit text. Fields beyond id/time are
 *  optional so older/partial rows render honestly, never faked. */
export interface MenuActivityItem {
  id: string;
  occurredAtUtc: string;
  actorName?: string | null;
  actorRole?: string | null;
  branchId?: string | null;
  branchName?: string | null;
  /** "prices" | "sold" | "menu" (backend category). */
  category?: string | null;
  title?: string | null;
  detail?: string | null;
  /** Display strings from the server ("Rs 800"), not numbers. */
  oldValue?: string | null;
  newValue?: string | null;
  isLive?: boolean | null;
  risk?: boolean | null;
  batchCount?: number | null;
  targetKind?: string | null;
  targetBranchId?: string | null;
  targetQuery?: string | null;
  isMine?: boolean | null;
  isSeen?: boolean | null;
  isDeleted?: boolean | null;
}
export interface MenuActivityToday {
  items: MenuActivityItem[];
  unseenCount?: number;
  newCount?: number;
  checkCount?: number;
}
export interface MenuActivityPage {
  items: MenuActivityItem[];
  nextCursor?: string | null;
}
export interface BulkPricesWrite { menuId: string; branchId: string | null; target: number; mode: number; value: number; menuItemIds: string[] }
export interface ImportRowWrite {
  sectionName: string | null;
  productName: string;
  description: string | null;
  price: number | null;
  resolution: number;
  acceptVariants: boolean;
  imageUrl: string | null;
  modifierGroups: ImportModifierGroupSpec[] | null;
  prepNotes: string | null;
  /** CTO-02: sent back so a review edit never wipes the row's kind/legs. */
  entityKind?: string;
  entity?: ImportStageRow["entity"];
}
export interface ImportStageRow {
  entityKind?: string;
  entity?: {
    components?: { productName: string; quantity: number }[];
    discountEnabled?: boolean;
    discountType?: string | null;
    discountValue?: number | null;
    /** CTO-02 universal importer legs (category/group/assignment/branch). */
    displayOrder?: number | null;
    isActive?: boolean | null;
    groupName?: string | null;
    branchCode?: string | null;
    branchName?: string | null;
    isAvailable?: boolean | null;
  } | null;
  sheetName: string;
  sectionName: string | null;
  productName: string | null;
  description: string | null;
  price: number | null;
  priceIsFormula: boolean;
  variantCandidates: { columnName: string; price: number | null }[];
  imageUrl: string | null;
  modifierGroups: ImportModifierGroupSpec[] | null;
  prepNotes: string | null;
}
export interface ReorderWrite {
  sectionIds: string[];
  itemsBySection: { sectionId: string | null; itemIds: string[] }[];
  concurrencyStamp?: string | null;
}

/** OB-08 composite first-food (onboarding Step 8): ensure group +
 *  create product + place it, one call. idempotencyKey is one per form
 *  attempt, kept across retries/reloads of that attempt — replaying it
 *  returns the same ids with replayed=true and creates nothing. */
export interface FirstFoodWrite {
  idempotencyKey: string;
  sectionName: string;
  productName: string;
  description?: string | null;
  price?: number | null;
  imageUrl?: string | null;
  dineIn: boolean;
  takeaway: boolean;
  whatsAppOrdering: boolean;
  delivery: boolean;
}
export interface FirstFoodResult {
  menuId: string;
  section: MenuSectionDto;
  product: ProductDto;
  item: MenuItemDto;
  replayed: boolean;
}

const base = "/catalog";

export const catalogApi = {
  listProducts: (
    search: string,
    page: number,
    opts?: { isActive?: boolean | null; sort?: string; isDeal?: boolean | null },
  ): Promise<Page<ProductDto>> => {
    const qs = new URLSearchParams({ page: String(page), pageSize: "50", search });
    if (opts?.isActive != null) qs.set("isActive", String(opts.isActive));
    if (opts?.isDeal != null) qs.set("isDeal", String(opts.isDeal));
    if (opts?.sort) qs.set("sort", opts.sort);
    return apiRequest(`${base}/products?${qs.toString()}`).then(toPage<ProductDto>);
  },
  createProduct: (body: ProductWrite) => apiRequest<ProductDto>(`${base}/products`, { method: "POST", body }),
  createFirstFood: (body: FirstFoodWrite) =>
    apiRequest<FirstFoodResult>(`${base}/first-food`, { method: "POST", body }),
  updateProduct: (id: string, body: ProductWrite) =>
    apiRequest<ProductDto>(`${base}/products/${id}`, { method: "PUT", body }),
  getProductDetail: (id: string) => apiRequest<ProductDetail>(`${base}/products/${id}/detail`),
  activateProduct: (id: string) => apiRequest(`${base}/products/${id}/activate`, { method: "POST", body: {} }),
  deactivateProduct: (id: string) => apiRequest(`${base}/products/${id}/deactivate`, { method: "POST", body: {} }),
  copyProduct: (id: string) => apiRequest<ProductDetail>(`${base}/products/${id}/copy`, { method: "POST", body: {} }),
  deleteProduct: (id: string) => apiRequest(`${base}/products/${id}`, { method: "DELETE" }),

  createVariant: (productId: string, body: VariantWrite) =>
    apiRequest<VariantDto>(`${base}/products/${productId}/variants`, { method: "POST", body }),
  updateVariant: (productId: string, variantId: string, body: VariantWrite) =>
    apiRequest<VariantDto>(`${base}/products/${productId}/variants/${variantId}`, { method: "PUT", body }),
  deleteVariant: (productId: string, variantId: string) =>
    apiRequest(`${base}/products/${productId}/variants/${variantId}`, { method: "DELETE" }),
  toggleVariant: (productId: string, variantId: string, active: boolean) =>
    apiRequest(`${base}/products/${productId}/variants/${variantId}/${active ? "activate" : "deactivate"}`, { method: "POST", body: {} }),
  createModifierGroup: (productId: string, body: ModifierGroupWrite) =>
    apiRequest<ModifierGroupDto>(`${base}/products/${productId}/modifier-groups`, { method: "POST", body }),
  updateModifierGroup: (productId: string, groupId: string, body: ModifierGroupWrite) =>
    apiRequest<ModifierGroupDto>(`${base}/products/${productId}/modifier-groups/${groupId}`, { method: "PUT", body }),
  deleteModifierGroup: (productId: string, groupId: string) =>
    apiRequest(`${base}/products/${productId}/modifier-groups/${groupId}`, { method: "DELETE" }),
  toggleModifierGroup: (productId: string, groupId: string, active: boolean) =>
    apiRequest(`${base}/products/${productId}/modifier-groups/${groupId}/${active ? "activate" : "deactivate"}`, { method: "POST", body: {} }),
  createModifier: (productId: string, groupId: string, body: ModifierWrite) =>
    apiRequest<ModifierDto>(`${base}/products/${productId}/modifier-groups/${groupId}/modifiers`, { method: "POST", body }),
  updateModifier: (productId: string, groupId: string, modifierId: string, body: ModifierWrite) =>
    apiRequest<ModifierDto>(`${base}/products/${productId}/modifier-groups/${groupId}/modifiers/${modifierId}`, { method: "PUT", body }),
  deleteModifier: (productId: string, groupId: string, modifierId: string) =>
    apiRequest(`${base}/products/${productId}/modifier-groups/${groupId}/modifiers/${modifierId}`, { method: "DELETE" }),
  toggleModifier: (productId: string, groupId: string, modifierId: string, active: boolean) =>
    apiRequest(`${base}/products/${productId}/modifier-groups/${groupId}/modifiers/${modifierId}/${active ? "activate" : "deactivate"}`, { method: "POST", body: {} }),

  /* Reusable add-on groups (2026-12-16 contract). A group belongs to the
   * shop and can be used by many foods. Removing a group from ONE food
   * (per-product DELETE above) only unassigns it there; the store-level
   * DELETE below deletes the group for every food. */
  listModifierGroups: () => apiRequest<ModifierGroupDto[]>(`${base}/modifier-groups`),
  createModifierGroupStore: (body: ModifierGroupCreateWrite) =>
    apiRequest<ModifierGroupDto>(`${base}/modifier-groups`, { method: "POST", body }),
  updateModifierGroupStore: (groupId: string, body: ModifierGroupWrite) =>
    apiRequest<ModifierGroupDto>(`${base}/modifier-groups/${groupId}`, { method: "PUT", body }),
  toggleModifierGroupStore: (groupId: string, active: boolean) =>
    apiRequest(`${base}/modifier-groups/${groupId}/${active ? "activate" : "deactivate"}`, { method: "POST", body: {} }),
  deleteModifierGroupStore: (groupId: string) =>
    apiRequest(`${base}/modifier-groups/${groupId}`, { method: "DELETE" }),
  copyModifierGroup: (groupId: string) =>
    apiRequest<ModifierGroupDto>(`${base}/modifier-groups/${groupId}/copy`, { method: "POST", body: {} }),
  createModifierStore: (groupId: string, body: ModifierWrite) =>
    apiRequest<ModifierDto>(`${base}/modifier-groups/${groupId}/modifiers`, { method: "POST", body }),
  updateModifierStore: (groupId: string, modifierId: string, body: ModifierWrite) =>
    apiRequest<ModifierDto>(`${base}/modifier-groups/${groupId}/modifiers/${modifierId}`, { method: "PUT", body }),
  deleteModifierStore: (groupId: string, modifierId: string) =>
    apiRequest(`${base}/modifier-groups/${groupId}/modifiers/${modifierId}`, { method: "DELETE" }),
  toggleModifierStore: (groupId: string, modifierId: string, active: boolean) =>
    apiRequest(`${base}/modifier-groups/${groupId}/modifiers/${modifierId}/${active ? "activate" : "deactivate"}`, { method: "POST", body: {} }),
  /** Set exactly which foods use a group (group → foods entry point). */
  setModifierGroupProducts: (groupId: string, productIds: string[]) =>
    apiRequest(`${base}/modifier-groups/${groupId}/products`, { method: "PUT", body: { productIds } }),
  /** Set exactly which groups a food uses, in this order (food → groups). */
  setProductModifierGroups: (productId: string, groupIds: string[]) =>
    apiRequest(`${base}/products/${productId}/modifier-groups`, { method: "PUT", body: { groupIds } }),

  /* Different extra price for an add-on choice at one branch. */
  listBranchModifierOverrides: (branchId: string) =>
    apiRequest<BranchModifierOverrideDto[]>(`${base}/branches/${branchId}/modifier-overrides`),
  setBranchModifierPrice: (branchId: string, modifierId: string, priceDelta: number) =>
    apiRequest(`${base}/branches/${branchId}/modifiers/${modifierId}/price`, { method: "PUT", body: { priceDelta } }),
  clearBranchModifierPrice: (branchId: string, modifierId: string) =>
    apiRequest(`${base}/branches/${branchId}/modifiers/${modifierId}/price`, { method: "DELETE" }),

  /* Different price for one size at one branch (Q-09). */
  listBranchVariantOverrides: (branchId: string) =>
    apiRequest<BranchVariantOverrideDto[]>(`${base}/branches/${branchId}/variant-overrides`),
  setBranchVariantPrice: (branchId: string, variantId: string, price: number) =>
    apiRequest(`${base}/branches/${branchId}/variants/${variantId}/price`, { method: "PUT", body: { price } }),
  clearBranchVariantPrice: (branchId: string, variantId: string) =>
    apiRequest(`${base}/branches/${branchId}/variants/${variantId}/price`, { method: "DELETE" }),

  getDefaultMenu: () => apiRequest<MenuDto>(`${base}/menus/default`),
  listMenus: (page = 1): Promise<Page<MenuDto>> =>
    apiRequest(`${base}/menus?page=${page}&pageSize=50`).then(toPage<MenuDto>),
  /** Every menu, following pages — menus past the first 50 must not vanish. */
  listAllMenus: async (): Promise<MenuDto[]> => {
    const all: MenuDto[] = [];
    for (let page = 1; page <= 100; page += 1) {
      const result = await catalogApi.listMenus(page);
      all.push(...result.items);
      if (all.length >= result.totalCount || result.items.length === 0) break;
    }
    return all;
  },
  /** Every product, following pages — photos/choices past 50 must not vanish. */
  listAllProducts: async (search = "", opts?: { isDeal?: boolean | null }): Promise<ProductDto[]> => {
    const all: ProductDto[] = [];
    for (let page = 1; page <= 200; page += 1) {
      const result = await catalogApi.listProducts(search, page, opts);
      all.push(...result.items);
      if (all.length >= result.totalCount || result.items.length === 0) break;
    }
    return all;
  },
  getMenu: (id: string) => apiRequest<MenuDetail>(`${base}/menus/${id}`),
  /** B7 staff published menu, branch-resolved (catalog.view / orders.create
   *  / orders.update). 404 catalog.menu_not_published when unpublished. */
  getPublishedMenu: (branchId?: string | null) =>
    apiRequest<StaffPublishedMenu>(`${base}/published-menu${branchId ? `?branchId=${branchId}` : ""}`),
  createMenu: (body: MenuWrite) => apiRequest<MenuDto>(`${base}/menus`, { method: "POST", body }),
  updateMenu: (id: string, body: MenuWrite) =>
    apiRequest<MenuDto>(`${base}/menus/${id}`, { method: "PUT", body }),
  copyMenu: (id: string) => apiRequest<MenuDetail>(`${base}/menus/${id}/copy`, { method: "POST", body: {} }),
  archiveMenu: (id: string, concurrencyStamp?: string | null) =>
    apiRequest(`${base}/menus/${id}/archive`, {
      method: "POST",
      body: concurrencyStamp ? { concurrencyStamp } : {},
    }),
  /** Explicit publish may carry the loaded menu stamp (M-1); the
   *  publish-after-edit path sends none — the edit just bumped the stamp. */
  publishMenu: (id: string, concurrencyStamp?: string | null) =>
    apiRequest<MenuDto>(`${base}/menus/${id}/publish`, {
      method: "POST",
      body: concurrencyStamp ? { concurrencyStamp } : {},
    }),
  /** Take a published menu offline without closing it (D-146B). */
  unpublishMenu: (id: string, concurrencyStamp?: string | null) =>
    apiRequest<MenuDto>(`${base}/menus/${id}/unpublish`, {
      method: "POST",
      body: concurrencyStamp ? { concurrencyStamp } : {},
    }),
  /** Menus placing one product (D-146B). */
  listMenusContainingProduct: (productId: string) =>
    apiRequest<MenuDto[]>(`${base}/products/${productId}/menus`),
  setMenuBranches: (id: string, branchIds: string[], concurrencyStamp?: string | null) =>
    apiRequest(`${base}/menus/${id}/branches`, {
      method: "PUT",
      body: { branchIds, ...(concurrencyStamp ? { concurrencyStamp } : {}) },
    }),
  createSection: (menuId: string, body: SectionWrite) =>
    apiRequest<MenuSectionDto>(`${base}/menus/${menuId}/sections`, { method: "POST", body }),
  updateSection: (menuId: string, sectionId: string, body: SectionWrite) =>
    apiRequest<MenuSectionDto>(`${base}/menus/${menuId}/sections/${sectionId}`, { method: "PUT", body }),
  toggleSection: (menuId: string, sectionId: string, active: boolean) =>
    apiRequest<MenuSectionDto>(`${base}/menus/${menuId}/sections/${sectionId}/${active ? "activate" : "deactivate"}`, { method: "POST", body: {} }),
  /** Delete a group heading only: its foods are kept, with no group. */
  deleteSection: (menuId: string, sectionId: string) =>
    apiRequest(`${base}/menus/${menuId}/sections/${sectionId}`, { method: "DELETE" }),
  copySection: (menuId: string, sectionId: string) =>
    apiRequest<MenuSectionDto>(`${base}/menus/${menuId}/sections/${sectionId}/copy`, { method: "POST", body: {} }),
  /** Check before putting live: problems/warnings + summary. No change. */
  publishCheck: (menuId: string) =>
    apiRequest<PublishCheckResult>(`${base}/menus/${menuId}/publish-check`),
  /** Every branch difference on one menu in one call (no per-food calls). */
  listMenuBranchOverrides: (menuId: string) =>
    apiRequest<BranchOverrideDto[]>(`${base}/menus/${menuId}/branch-overrides`),
  addItem: (menuId: string, body: MenuItemWrite & { productId: string }) =>
    apiRequest<MenuItemDto>(`${base}/menus/${menuId}/items`, { method: "POST", body }),
  updateItem: (menuId: string, itemId: string, body: MenuItemWrite) =>
    apiRequest<MenuItemDto>(`${base}/menus/${menuId}/items/${itemId}`, { method: "PUT", body }),
  removeItem: (menuId: string, itemId: string) =>
    apiRequest(`${base}/menus/${menuId}/items/${itemId}`, { method: "DELETE" }),
  listBranchOverrides: (menuId: string, itemId: string) =>
    apiRequest<BranchOverrideDto[]>(`${base}/menus/${menuId}/items/${itemId}/branch-overrides`),
  setBranchOverride: (menuId: string, itemId: string, branchId: string, body: BranchOverrideWrite) =>
    apiRequest(`${base}/menus/${menuId}/items/${itemId}/branch-overrides/${branchId}`, { method: "PUT", body }),
  /** M-1: the stamp rides the query string — a DELETE body is not read. */
  clearBranchOverride: (menuId: string, itemId: string, branchId: string, concurrencyStamp?: string | null) =>
    apiRequest(
      `${base}/menus/${menuId}/items/${itemId}/branch-overrides/${branchId}${
        concurrencyStamp ? `?concurrencyStamp=${encodeURIComponent(concurrencyStamp)}` : ""
      }`,
      { method: "DELETE" },
    ),
  /** One atomic reorder for groups and/or items in a group (QA-04).
   *  On failure nothing moves — callers keep the prior order on screen. */
  reorderMenu: (menuId: string, body: ReorderWrite) =>
    apiRequest<MenuDetail>(`${base}/menus/${menuId}/reorder`, { method: "PUT", body }),
  /** Menu CSV export through the api client: 401 refresh + error detail. */
  exportCsv: (menuId?: string | null): Promise<Blob> =>
    apiDownload(`${base}/export.csv${menuId ? `?menuId=${encodeURIComponent(menuId)}` : ""}`),
  bulkAvailability: (body: BulkAvailabilityWrite) =>
    apiRequest<BulkOperationResult>(`${base}/bulk/availability`, { method: "POST", body }),
  /** Changes today (max 3 grouped + unseen/check counts, server-scoped). */
  activityToday: () => apiRequest<MenuActivityToday>(`${base}/activity/today`),
  activityList: (params: { cursor?: string | null; q?: string; kind?: string }) => {
    const qs = new URLSearchParams();
    if (params.cursor) qs.set("cursor", params.cursor);
    if (params.q) qs.set("q", params.q);
    if (params.kind && params.kind !== "all") qs.set("kind", params.kind);
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return apiRequest<MenuActivityPage>(`${base}/activity${suffix}`);
  },
  activitySeen: () =>
    apiRequest(`${base}/activity/seen`, { method: "POST", body: {} }),
  bulkPrices: (body: BulkPricesWrite) =>
    apiRequest<BulkOperationResult>(`${base}/bulk/prices`, { method: "POST", body }),
  /** Smart branch tools batch (copy/bulk/reset/restore-undo). */
  branchDifferencesBatch: (menuId: string, body: BranchDifferencesBatchWrite) =>
    apiRequest<BranchDifferencesBatchResult>(`${base}/menus/${menuId}/branch-differences/batch`, {
      method: "POST",
      body,
    }),

  /**
   * Send the mapped list for checking, in bounded parts (CTO-01): the file
   * was read on this device (up to 10 MB / 10,000 rows), but each request
   * body must stay under the server's 1 MB ceiling, so a large list travels
   * as several parts — the first starts the staged list, the rest append.
   * Size truth is checked BEFORE the first part is sent (row cap, and any
   * single row too big for one part). If a later part fails, the half-sent
   * list is thrown away and the owner is told plainly — a partial list is
   * never presented as ready to check. The full review list is read back
   * once at the end.
   */
  stageRows: async (
    body: { sourceLabel: string | null; rows: ImportStageRow[] },
    onProgress?: (sentRows: number, totalRows: number, waiting?: boolean) => void,
    // Test seam: the per-minute write-limit wait between part retries.
    rateLimitWaitMs: number = 15_000,
  ): Promise<ImportSessionDetail> => {
    if (body.rows.length > MAX_IMPORT_ROWS) {
      throw new ImportSendError(
        `That list has ${body.rows.length.toLocaleString()} rows — please split it into smaller lists of at most ${MAX_IMPORT_ROWS.toLocaleString()} rows. Nothing has been sent yet.`,
      );
    }
    const chunks = planImportChunks(body.rows);
    if (chunks.length === 0) {
      throw new ImportSendError("That list has no rows to send. Please choose a file with foods in it.");
    }
    // Parts count against the server's per-minute write limit (20/min):
    // ordinary lists are a handful of parts, but a fat-row list can need
    // more. A 429 part is waited out and retried (bounded: ~75s per part,
    // past one full window) instead of discarding the whole send.
    let sent = 0;
    const sendPart = async <T,>(send: () => Promise<T>): Promise<T> => {
      for (let attempt = 0; ; attempt++) {
        try {
          return await send();
        } catch (e) {
          if (!(e instanceof ApiProblem) || e.status !== 429 || attempt >= 5) throw e;
          onProgress?.(sent, body.rows.length, true);
          await new Promise((resolve) => setTimeout(resolve, rateLimitWaitMs));
        }
      }
    };
    // CTO-03 idempotency: one send key per send attempt, one part key
    // per part, generated ONCE here so every retry of a part (429 wait,
    // lost response) replays the same key and the server answers the
    // already-staged list/part instead of duplicating it.
    const sendKey =
      typeof crypto !== "undefined" && "randomUUID" in crypto
        ? crypto.randomUUID()
        : `send-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    const first = await sendPart(() =>
      apiRequest<ImportSessionDetail>(`${base}/import/rows`, {
        method: "POST",
        body: { sourceLabel: body.sourceLabel, rows: chunks[0], partKey: `${sendKey}:0` },
      }),
    );
    sent = chunks[0]?.length ?? 0;
    onProgress?.(sent, body.rows.length);
    if (chunks.length === 1) return first;
    try {
      let partIndex = 0;
      for (const chunk of chunks.slice(1)) {
        partIndex += 1;
        const partKey = `${sendKey}:${partIndex}`;
        await sendPart(() =>
          apiRequest(`${base}/import/${first.session.id}/rows`, {
            method: "POST",
            body: { sourceLabel: body.sourceLabel, rows: chunk, partKey },
          }),
        );
        sent += chunk.length;
        onProgress?.(sent, body.rows.length);
      }
      return await apiRequest<ImportSessionDetail>(`${base}/import/${first.session.id}`);
    } catch (e) {
      // Best-effort throwaway of the half-sent list; if that also fails the
      // staged list simply expires server-side and is never shown as ready
      // (its id is not remembered anywhere on this device).
      try {
        await apiRequest(`${base}/import/${first.session.id}`, { method: "DELETE" });
      } catch { /* expiry is the backstop */ }
      const cause = e instanceof Error && e.message ? ` (${e.message})` : "";
      throw new ImportSendError(
        `Sending stopped part-way${cause}. The half-sent list was thrown away and nothing was added to your menu — please send the list again.`,
      );
    }
  },
  getImportSession: (id: string) => apiRequest<ImportSessionDetail>(`${base}/import/${id}`),
  updateImportRow: (sessionId: string, rowId: string, body: ImportRowWrite) =>
    apiRequest<ImportRow>(`${base}/import/${sessionId}/rows/${rowId}`, { method: "PUT", body }),
  confirmImport: (sessionId: string, targetMenuId: string | null, orderedRowIds?: string[]) =>
    apiRequest<ImportConfirmResult>(`${base}/import/${sessionId}/confirm`, {
      method: "POST",
      body: { targetMenuId, ...(orderedRowIds && orderedRowIds.length > 0 ? { orderedRowIds } : {}) },
    }),
  discardImport: (sessionId: string) => apiRequest(`${base}/import/${sessionId}`, { method: "DELETE" }),
};

/**
 * Edits reach customers only through a publish snapshot, so the simplified
 * builder publishes after every change instead of asking the owner to.
 *
 * A product-level edit (name, price, sizes, extras, stop/start selling)
 * bumps the draft of EVERY menu placing that product. Publishing only the
 * default menu left other live menus stale while the toast claimed
 * customers could see the change. This republishes every already-live
 * menu containing the edited product(s), stale flag or not — the flag
 * is not proof the snapshot carries the edit just saved, e.g. a new
 * photo (C-A09: never an unrelated menu's staged edits) — and reports
 * exactly which menus
 * went live, which failed (and why), and which are still not live at all
 * (never-published drafts are never published as a side effect).
 */
export interface PublishOutcome {
  published: string[];
  failed: { name: string; error: unknown; wasPublished: boolean }[];
  /** Names of menus that are not live for customers (drafts/archived). */
  notLive: string[];
  /** Publish warnings from the backend (D-146B), e.g. zero-priced foods. */
  warnings: string[];
}

/** C-A09: republish ONLY the named menus. An unscoped call publishes
 *  nothing — an edit must never push someone else's staged changes on
 *  an unrelated live menu live. */
export async function publishAffectedMenus(opts?: {
  excludeMenuId?: string;
  onlyMenuIds?: readonly string[];
}): Promise<PublishOutcome> {
  let menus: MenuDto[];
  try {
    menus = await catalogApi.listAllMenus();
  } catch (error) {
    return { published: [], failed: [{ name: "your menus", error, wasPublished: true }], notLive: [], warnings: [] };
  }
  if (opts?.onlyMenuIds) {
    const only = new Set(opts.onlyMenuIds);
    menus = menus.filter((m) => only.has(m.id));
  } else {
    menus = [];
  }
  const outcome: PublishOutcome = {
    published: [],
    failed: [],
    notLive: menus.filter((m) => !m.isPublished && !isArchivedMenu(m.status)).map((m) => m.name),
    warnings: [],
  };
  for (const menu of menusToRepublish(menus)) {
    if (menu.id === opts?.excludeMenuId) continue;
    try {
      const publishedMenu = await catalogApi.publishMenu(menu.id);
      outcome.published.push(menu.name);
      for (const warning of publishedMenu.warnings ?? [])
        if (!outcome.warnings.includes(warning)) outcome.warnings.push(warning);
      if (publishedMenu.servingWarning && !outcome.warnings.includes(publishedMenu.servingWarning))
        outcome.warnings.push(publishedMenu.servingWarning);
    } catch (error) {
      outcome.failed.push({ name: menu.name, error, wasPublished: menu.isPublished });
    }
  }
  return outcome;
}

/**
 * One honest sentence for a product-level save: live only where a publish
 * actually happened, naming menus that failed or are not live yet.
 */
export function publishOutcomeNote(outcome: PublishOutcome): string {
  const parts: string[] = [];
  if (outcome.published.length > 0) {
    // A publish only succeeds when the plan carries the online-menu
    // feature (D-146F gates the write itself), so a published menu here
    // really is what customers see — never claim otherwise.
    parts.push(
      outcome.published.length === 1
        ? "Customers see it now."
        : `Customers see it now on: ${outcome.published.join(", ")}.`,
    );
  }
  for (const f of outcome.failed) {
    parts.push(`“${f.name}”: ${publishFailureMessage(f.error, f.wasPublished)}`);
  }
  if (outcome.published.length === 0 && outcome.failed.length === 0) {
    parts.push(
      outcome.notLive.length > 0
        ? `It is not live for customers yet. If this food is on a menu that has not been put live (${outcome.notLive.join(", ")}), open that menu and tap “Put live now”.`
        : "It is not on a live menu yet, so customers do not see it.",
    );
  }
  for (const warning of outcome.warnings ?? []) parts.push(`Please check: ${warning}`);
  return parts.join(" ");
}

/**
 * Republish only the already-live menus that place one product (BE-02:
 * sold-out / stop-selling honesty). Uses GET /products/{id}/menus so the
 * note names exactly the menus customers order from; draft menus placing
 * the product are reported as not live, never published as a side effect.
 * Falls back to the all-menus sweep if that read fails.
 */
export async function publishAffectedMenusForProduct(productId: string): Promise<PublishOutcome> {
  let menus: MenuDto[];
  try {
    menus = await catalogApi.listMenusContainingProduct(productId);
  } catch {
    // C-A09: never fall back to an all-menus sweep.
    return { published: [], failed: [], notLive: [], warnings: [] };
  }
  const outcome: PublishOutcome = {
    published: [],
    failed: [],
    notLive: menus.filter((m) => !m.isPublished && !isArchivedMenu(m.status)).map((m) => m.name),
    warnings: [],
  };
  for (const menu of menusToRepublish(menus)) {
    try {
      const publishedMenu = await catalogApi.publishMenu(menu.id);
      outcome.published.push(menu.name);
      for (const warning of publishedMenu.warnings ?? [])
        if (!outcome.warnings.includes(warning)) outcome.warnings.push(warning);
      if (publishedMenu.servingWarning && !outcome.warnings.includes(publishedMenu.servingWarning))
        outcome.warnings.push(publishedMenu.servingWarning);
    } catch (error) {
      outcome.failed.push({ name: menu.name, error, wasPublished: menu.isPublished });
    }
  }
  return outcome;
}

/** Republish stale live menus containing any of these products only. */
export async function publishAffectedMenusForProducts(
  productIds: readonly string[],
  excludeMenuId?: string,
): Promise<PublishOutcome> {
  const ids = [...new Set(productIds.filter(Boolean))];
  if (ids.length === 0) return { published: [], failed: [], notLive: [], warnings: [] };
  const menuIds = new Set<string>();
  for (const id of ids) {
    try {
      for (const m of await catalogApi.listMenusContainingProduct(id)) menuIds.add(m.id);
    } catch { /* scoped read failed: publish nothing rather than sweep */ }
  }
  if (excludeMenuId) menuIds.delete(excludeMenuId);
  return publishAffectedMenus({ onlyMenuIds: [...menuIds] });
}

/** Concept A "Put live now" for one food: publish EVERY menu placing
 *  it, including menus never put live before. The caller must have
 *  disclosed that scope first (publishing a menu puts its other
 *  waiting changes live too) — this is never a silent side effect of
 *  an ordinary save. Live menus are republished too: customers see
 *  the snapshot, and no stale flag is not proof it carries the edit
 *  just saved. */
export async function publishAllMenusForProduct(productId: string): Promise<PublishOutcome> {
  let menus: MenuDto[];
  try {
    menus = await catalogApi.listMenusContainingProduct(productId);
  } catch (error) {
    return { published: [], failed: [{ name: "your menus", error, wasPublished: false }], notLive: [], warnings: [] };
  }
  const outcome: PublishOutcome = { published: [], failed: [], notLive: [], warnings: [] };
  for (const menu of menus.filter((m) => !isArchivedMenu(m.status))) {
    // Publish live menus too, even with no stale flag: the snapshot
    // is what customers see, and the flag is not proof it already
    // carries the edit just saved (updated-photo report 2026-12-30).
    try {
      const publishedMenu = await catalogApi.publishMenu(menu.id);
      outcome.published.push(menu.name);
      for (const warning of publishedMenu.warnings ?? [])
        if (!outcome.warnings.includes(warning)) outcome.warnings.push(warning);
      if (publishedMenu.servingWarning && !outcome.warnings.includes(publishedMenu.servingWarning))
        outcome.warnings.push(publishedMenu.servingWarning);
    } catch (error) {
      outcome.failed.push({ name: menu.name, error, wasPublished: menu.isPublished });
      if (!menu.isPublished) outcome.notLive.push(menu.name);
    }
  }
  return outcome;
}
