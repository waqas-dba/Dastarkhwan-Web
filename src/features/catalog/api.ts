import { apiRequest } from "@/lib/api/client";
import { toPage, type Page } from "@/lib/utils";

export interface ProductDto {
  id: string;
  name: string;
  nameUrdu?: string | null;
  description?: string | null;
  descriptionUrdu?: string | null;
  imageUrl?: string | null;
  basePrice?: number | null;
  currency: string;
  isActive: boolean;
  prepNotes?: string | null;
  concurrencyStamp: string;
}
export interface VariantDto {
  id: string;
  productId: string;
  name: string;
  nameUrdu?: string | null;
  price: number;
  displayOrder: number;
  isActive: boolean;
}
export interface ModifierDto {
  id: string;
  groupId: string;
  name: string;
  nameUrdu?: string | null;
  priceDelta: number;
  displayOrder: number;
  isActive: boolean;
}
export interface ModifierGroupDto {
  id: string;
  productId: string;
  name: string;
  nameUrdu?: string | null;
  isRequired: boolean;
  minSelections: number;
  maxSelections: number;
  displayOrder: number;
  isActive: boolean;
  modifiers: ModifierDto[];
}
export interface ProductDetail {
  product: ProductDto;
  variants: VariantDto[];
  modifierGroups: ModifierGroupDto[];
}
export interface MenuDto {
  id: string;
  name: string;
  nameUrdu?: string | null;
  description?: string | null;
  displayOrder: number;
  isDefault: boolean;
  status: string | number;
  isPublished: boolean;
  publishedVersion: number;
  hasUnpublishedChanges: boolean;
}
export interface MenuSectionDto {
  id: string;
  menuId: string;
  name: string;
  nameUrdu?: string | null;
  displayOrder: number;
  isActive: boolean;
}
export interface MenuItemDto {
  id: string;
  menuId: string;
  sectionId?: string | null;
  productId: string;
  productName: string;
  productNameUrdu?: string | null;
  productIsActive: boolean;
  displayOrder: number;
  price?: number | null;
  resolvedPrice?: number | null;
  description?: string | null;
  isAvailable: boolean;
  dineIn: boolean;
  takeaway: boolean;
  whatsAppOrdering: boolean;
  delivery: boolean;
}
export interface BranchOverrideDto {
  id: string;
  menuItemId: string;
  branchId: string;
  /** Null = no branch price; the usual menu price applies. */
  price?: number | null;
  isAvailable: boolean;
}
export interface MenuDetail {
  menu: MenuDto;
  sections: MenuSectionDto[];
  items: MenuItemDto[];
  branchIds: string[];
}
export interface ImportRow {
  id: string;
  sheetName: string;
  rowNumber: number;
  sectionName?: string | null;
  productName: string;
  nameUrdu?: string | null;
  description?: string | null;
  price?: number | null;
  priceIsFormula: boolean;
  variantCandidates: { columnName: string; price?: number | null }[];
  resolution: string | number;
  matchedProductId?: string | null;
  acceptVariants: boolean;
  error?: string | null;
  imageUrl?: string | null;
  prepNotes?: string | null;
}
export interface ImportSessionDetail {
  session: { id: string; fileName: string; status: string | number; rowCount: number; appliedCount: number };
  rows: ImportRow[];
}

const base = "/catalog";

export const catalogApi = {
  listProducts: (search: string, page: number): Promise<Page<ProductDto>> =>
    apiRequest(`${base}/products?page=${page}&pageSize=50&search=${encodeURIComponent(search)}`).then(toPage<ProductDto>),
  createProduct: (body: Record<string, unknown>) => apiRequest<ProductDto>(`${base}/products`, { method: "POST", body }),
  updateProduct: (id: string, body: Record<string, unknown>) =>
    apiRequest<ProductDto>(`${base}/products/${id}`, { method: "PUT", body }),
  getProductDetail: (id: string) => apiRequest<ProductDetail>(`${base}/products/${id}/detail`),
  activateProduct: (id: string) => apiRequest(`${base}/products/${id}/activate`, { method: "POST", body: {} }),
  deactivateProduct: (id: string) => apiRequest(`${base}/products/${id}/deactivate`, { method: "POST", body: {} }),
  copyProduct: (id: string) => apiRequest<ProductDetail>(`${base}/products/${id}/copy`, { method: "POST", body: {} }),
  deleteProduct: (id: string) => apiRequest(`${base}/products/${id}`, { method: "DELETE" }),

  createVariant: (productId: string, body: Record<string, unknown>) =>
    apiRequest<VariantDto>(`${base}/products/${productId}/variants`, { method: "POST", body }),
  updateVariant: (productId: string, variantId: string, body: Record<string, unknown>) =>
    apiRequest<VariantDto>(`${base}/products/${productId}/variants/${variantId}`, { method: "PUT", body }),
  toggleVariant: (productId: string, variantId: string, active: boolean) =>
    apiRequest(`${base}/products/${productId}/variants/${variantId}/${active ? "activate" : "deactivate"}`, { method: "POST", body: {} }),
  createModifierGroup: (productId: string, body: Record<string, unknown>) =>
    apiRequest<ModifierGroupDto>(`${base}/products/${productId}/modifier-groups`, { method: "POST", body }),
  updateModifierGroup: (productId: string, groupId: string, body: Record<string, unknown>) =>
    apiRequest<ModifierGroupDto>(`${base}/products/${productId}/modifier-groups/${groupId}`, { method: "PUT", body }),
  toggleModifierGroup: (productId: string, groupId: string, active: boolean) =>
    apiRequest(`${base}/products/${productId}/modifier-groups/${groupId}/${active ? "activate" : "deactivate"}`, { method: "POST", body: {} }),
  createModifier: (productId: string, groupId: string, body: Record<string, unknown>) =>
    apiRequest<ModifierDto>(`${base}/products/${productId}/modifier-groups/${groupId}/modifiers`, { method: "POST", body }),
  updateModifier: (productId: string, groupId: string, modifierId: string, body: Record<string, unknown>) =>
    apiRequest<ModifierDto>(`${base}/products/${productId}/modifier-groups/${groupId}/modifiers/${modifierId}`, { method: "PUT", body }),
  toggleModifier: (productId: string, groupId: string, modifierId: string, active: boolean) =>
    apiRequest(`${base}/products/${productId}/modifier-groups/${groupId}/modifiers/${modifierId}/${active ? "activate" : "deactivate"}`, { method: "POST", body: {} }),

  getDefaultMenu: () => apiRequest<MenuDto>(`${base}/menus/default`),
  listMenus: (): Promise<Page<MenuDto>> => apiRequest(`${base}/menus?page=1&pageSize=50`).then(toPage<MenuDto>),
  getMenu: (id: string) => apiRequest<MenuDetail>(`${base}/menus/${id}`),
  createMenu: (body: Record<string, unknown>) => apiRequest<MenuDto>(`${base}/menus`, { method: "POST", body }),
  updateMenu: (id: string, body: { name: string; nameUrdu: string | null; description: string | null; displayOrder: number }) =>
    apiRequest<MenuDto>(`${base}/menus/${id}`, { method: "PUT", body }),
  copyMenu: (id: string) => apiRequest<MenuDetail>(`${base}/menus/${id}/copy`, { method: "POST", body: {} }),
  archiveMenu: (id: string) => apiRequest(`${base}/menus/${id}/archive`, { method: "POST", body: {} }),
  publishMenu: (id: string) => apiRequest<MenuDto>(`${base}/menus/${id}/publish`, { method: "POST", body: {} }),
  setMenuBranches: (id: string, branchIds: string[]) =>
    apiRequest(`${base}/menus/${id}/branches`, { method: "PUT", body: { branchIds } }),
  createSection: (menuId: string, body: Record<string, unknown>) =>
    apiRequest<MenuSectionDto>(`${base}/menus/${menuId}/sections`, { method: "POST", body }),
  updateSection: (menuId: string, sectionId: string, body: Record<string, unknown>) =>
    apiRequest<MenuSectionDto>(`${base}/menus/${menuId}/sections/${sectionId}`, { method: "PUT", body }),
  toggleSection: (menuId: string, sectionId: string, active: boolean) =>
    apiRequest(`${base}/menus/${menuId}/sections/${sectionId}/${active ? "activate" : "deactivate"}`, { method: "POST", body: {} }),
  addItem: (menuId: string, body: Record<string, unknown>) =>
    apiRequest<MenuItemDto>(`${base}/menus/${menuId}/items`, { method: "POST", body }),
  updateItem: (menuId: string, itemId: string, body: Record<string, unknown>) =>
    apiRequest<MenuItemDto>(`${base}/menus/${menuId}/items/${itemId}`, { method: "PUT", body }),
  removeItem: (menuId: string, itemId: string) =>
    apiRequest(`${base}/menus/${menuId}/items/${itemId}`, { method: "DELETE" }),
  listBranchOverrides: (menuId: string, itemId: string) =>
    apiRequest<BranchOverrideDto[]>(`${base}/menus/${menuId}/items/${itemId}/branch-overrides`),
  setBranchOverride: (menuId: string, itemId: string, branchId: string, body: { price: number | null; isAvailable: boolean }) =>
    apiRequest(`${base}/menus/${menuId}/items/${itemId}/branch-overrides/${branchId}`, { method: "PUT", body }),
  clearBranchOverride: (menuId: string, itemId: string, branchId: string) =>
    apiRequest(`${base}/menus/${menuId}/items/${itemId}/branch-overrides/${branchId}`, { method: "DELETE" }),
  bulkAvailability: (body: Record<string, unknown>) => apiRequest(`${base}/bulk/availability`, { method: "POST", body }),
  bulkPrices: (body: Record<string, unknown>) => apiRequest(`${base}/bulk/prices`, { method: "POST", body }),

  stageRows: (body: { sourceLabel: string | null; rows: Record<string, unknown>[] }) =>
    apiRequest<ImportSessionDetail>(`${base}/import/rows`, { method: "POST", body }),
  stageCsvFile: async (file: File): Promise<ImportSessionDetail> => {
    const form = new FormData();
    form.append("file", file);
    return apiRequest<ImportSessionDetail>(`${base}/import`, { method: "POST", body: form });
  },
  getImportSession: (id: string) => apiRequest<ImportSessionDetail>(`${base}/import/${id}`),
  updateImportRow: (sessionId: string, rowId: string, body: Record<string, unknown>) =>
    apiRequest<ImportRow>(`${base}/import/${sessionId}/rows/${rowId}`, { method: "PUT", body }),
  confirmImport: (sessionId: string, targetMenuId: string | null) =>
    apiRequest(`${base}/import/${sessionId}/confirm`, { method: "POST", body: { targetMenuId } }),
  discardImport: (sessionId: string) => apiRequest(`${base}/import/${sessionId}`, { method: "DELETE" }),
};

/**
 * Edits reach customers only through a publish snapshot, so the simplified
 * builder publishes after every change instead of asking the owner to.
 * Best-effort variant for food-level edits made outside the builder:
 * returns false (never throws) when the publish could not happen.
 */
export async function publishDefaultMenuBestEffort(): Promise<boolean> {
  try {
    const menu = await catalogApi.getDefaultMenu();
    await catalogApi.publishMenu(menu.id);
    return true;
  } catch {
    return false;
  }
}
