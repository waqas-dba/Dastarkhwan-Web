import { apiRequest } from "@/lib/api/client";
import { networkFailureProblem } from "@/lib/api/problem";
import { env } from "@/lib/env";
import { getTenantSession } from "@/lib/auth/session";
import { toPage, type Page } from "@/lib/utils";

export interface StoreDto {
  id: string;
  name: string;
  slug: string;
  descriptionShort?: string | null;
  descriptionFull?: string | null;
  logoUrl?: string | null;
  coverUrl?: string | null;
  phone?: string | null;
  whatsAppNumber?: string | null;
  email?: string | null;
  websiteUrl?: string | null;
  defaultCurrency?: string;
  defaultLocale?: string;
  isPublic: boolean;
  status: string | number;
  businessType?: string | number | null;
  taxRatePercent: number;
  serviceChargeRatePercent: number;
  discountApprovalThresholdPercent?: number | null;
}

export interface BranchAddress {
  country?: string | null;
  province?: string | null;
  district?: string | null;
  city?: string | null;
  locality?: string | null;
  street?: string | null;
  building?: string | null;
  landmark?: string | null;
  postalCode?: string | null;
}

export interface BranchDto {
  id: string;
  name: string;
  code: string;
  isMain: boolean;
  phone?: string | null;
  whatsAppNumber?: string | null;
  email?: string | null;
  resolvedPhone?: string | null;
  resolvedWhatsAppNumber?: string | null;
  address: BranchAddress;
  latitude?: number | null;
  longitude?: number | null;
  timezone: string;
  dineInEnabled: boolean;
  takeawayEnabled: boolean;
  whatsAppOrderingEnabled: boolean;
  deliveryEnabled: boolean;
  status: string | number;
  deliveryFeeAmount: number;
  deliveryRadiusKm?: number | null;
  /** Phase 8: "radius" | "polygon" (may arrive as a name string). */
  deliveryAreaType?: string | null;
  /** Ring of [lat, lng] pairs, no closing duplicate, when areaType=polygon. */
  deliveryPolygon?: [number, number][] | null;
  cashAtCounterEnabled: boolean;
  cashOnDeliveryEnabled: boolean;
  manualTransferEnabled: boolean;
  tableSessionLifetimeHours: number;
}

export interface BranchList {
  items: BranchDto[];
  totalCount: number;
  branchCount: number;
  branchLimit: number | null;
  isUnlimited: boolean;
  isOverLimit: boolean;
}

export interface DayHours {
  day: number; // DayOfWeek: Sunday=0 … Saturday=6 (numeric from API)
  intervals: { opensAt: string; closesAt: string }[];
}
export interface BranchHours {
  timezone: string;
  weekly: DayHours[];
  specialDates: {
    date: string;
    isClosed: boolean;
    intervals: { opensAt: string; closesAt: string }[];
    reason?: string | null;
  }[];
}

export interface BranchSection {
  id: string;
  branchId: string;
  name: string;
  displayOrder: number;
  isActive: boolean;
}
export interface BranchTable {
  id: string;
  branchId: string;
  sectionId?: string | null;
  sectionName?: string | null;
  name: string;
  capacity?: number | null;
  isActive: boolean;
  failedQrAttempts?: number;
}

const base = "/store";

export const storeApi = {
  getStore: () => apiRequest<StoreDto>(base),
  createStore: (body: { name: string; slug?: string | null }) =>
    apiRequest<StoreDto>(base, { method: "POST", body }),
  updateProfile: (body: Record<string, unknown>) =>
    apiRequest<StoreDto>(`${base}/profile`, { method: "PUT", body }),
  updateBranding: (body: { logoUrl: string | null; coverUrl: string | null }) =>
    apiRequest<StoreDto>(`${base}/branding`, { method: "PUT", body }),
  changeSlug: (slug: string) => apiRequest<StoreDto>(`${base}/slug`, { method: "POST", body: { slug } }),
  setTax: (taxRatePercent: number) =>
    apiRequest<StoreDto>(`${base}/tax`, { method: "PUT", body: { taxRatePercent } }),
  setServiceCharge: (serviceChargeRatePercent: number) =>
    apiRequest<StoreDto>(`${base}/service-charge`, { method: "PUT", body: { serviceChargeRatePercent } }),
  setDiscountThreshold: (discountApprovalThresholdPercent: number | null) =>
    apiRequest<StoreDto>(`${base}/discount-threshold`, {
      method: "PUT",
      body: { discountApprovalThresholdPercent },
    }),
  lifecycle: (action: "activate" | "suspend" | "reactivate" | "close", reason?: string) =>
    apiRequest<StoreDto>(`${base}/${action}`, { method: "POST", body: { reason: reason ?? null } }),

  listBranches: async (): Promise<BranchList> => {
    const raw = (await apiRequest<Record<string, unknown>>(`${base}/branches?page=1&pageSize=100`)) ?? {};
    const page = toPage<BranchDto>(raw);
    return {
      items: page.items,
      totalCount: page.totalCount,
      branchCount: Number(raw.branchCount ?? raw.BranchCount ?? page.totalCount),
      branchLimit: (raw.branchLimit ?? raw.BranchLimit ?? null) as number | null,
      isUnlimited: Boolean(raw.isUnlimited ?? raw.IsUnlimited),
      isOverLimit: Boolean(raw.isOverLimit ?? raw.IsOverLimit),
    };
  },
  getBranch: (id: string) => apiRequest<BranchDto>(`${base}/branches/${id}`),
  createBranch: (body: Record<string, unknown>) =>
    apiRequest<BranchDto>(`${base}/branches`, { method: "POST", body }),
  updateBranch: (id: string, body: Record<string, unknown>) =>
    apiRequest<BranchDto>(`${base}/branches/${id}`, { method: "PUT", body }),
  updateAddress: (id: string, address: BranchAddress) =>
    apiRequest<BranchDto>(`${base}/branches/${id}/address`, { method: "PUT", body: { address } }),
  updateLocation: (id: string, latitude: number | null, longitude: number | null) =>
    apiRequest<BranchDto>(`${base}/branches/${id}/location`, { method: "PUT", body: { latitude, longitude } }),
  setMain: (id: string) => apiRequest<BranchDto>(`${base}/branches/${id}/set-main`, { method: "POST", body: {} }),
  branchLifecycle: (id: string, action: "activate" | "suspend" | "reactivate" | "close") =>
    apiRequest<BranchDto>(`${base}/branches/${id}/${action}`, { method: "POST", body: {} }),
  /** GET hours exists on the backend — errors must surface. Swallowing them
   *  opened the editor blank and one Save full-replaced (wiped) real hours. */
  getHours: (id: string) => apiRequest<BranchHours>(`${base}/branches/${id}/hours`),
  updateHours: (id: string, days: DayHours[]) =>
    apiRequest(`${base}/branches/${id}/hours`, { method: "PUT", body: { days } }),
  addSpecialDate: (id: string, body: Record<string, unknown>) =>
    apiRequest(`${base}/branches/${id}/special-hours`, { method: "PUT", body }),
  updateChannels: (id: string, body: Record<string, boolean>) =>
    apiRequest<BranchDto>(`${base}/branches/${id}/channels`, { method: "PUT", body }),
  updateDeliverySettings: (
    id: string,
    body: {
      deliveryFeeAmount: number;
      deliveryRadiusKm: number | null;
      deliveryAreaType?: "radius" | "polygon";
      deliveryPolygon?: [number, number][] | null;
    },
  ) => apiRequest<BranchDto>(`${base}/branches/${id}/delivery-settings`, { method: "PUT", body }),
  updatePaymentMethods: (id: string, body: Record<string, boolean>) =>
    apiRequest<BranchDto>(`${base}/branches/${id}/payment-methods`, { method: "PUT", body }),
  updateSessionSettings: (id: string, tableSessionLifetimeHours: number) =>
    apiRequest<BranchDto>(`${base}/branches/${id}/session-settings`, {
      method: "PUT",
      body: { tableSessionLifetimeHours },
    }),

  listSections: (branchId: string) =>
    apiRequest<BranchSection[]>(`${base}/branches/${branchId}/sections`),
  createSection: (branchId: string, body: { name: string; displayOrder: number }) =>
    apiRequest<BranchSection>(`${base}/branches/${branchId}/sections`, { method: "POST", body }),
  updateSection: (branchId: string, sectionId: string, body: { name: string; displayOrder: number }) =>
    apiRequest<BranchSection>(`${base}/branches/${branchId}/sections/${sectionId}`, { method: "PUT", body }),
  toggleSection: (branchId: string, sectionId: string, active: boolean) =>
    apiRequest(`${base}/branches/${branchId}/sections/${sectionId}/${active ? "activate" : "deactivate"}`, {
      method: "POST",
      body: {},
    }),
  listTables: (branchId: string) => apiRequest<BranchTable[]>(`${base}/branches/${branchId}/tables`),
  createTable: (branchId: string, body: { name: string; sectionId: string | null; capacity?: number | null }) =>
    apiRequest<BranchTable>(`${base}/branches/${branchId}/tables`, { method: "POST", body }),
  updateTable: (branchId: string, tableId: string, body: { name: string; sectionId: string | null; capacity?: number | null }) =>
    apiRequest<BranchTable>(`${base}/branches/${branchId}/tables/${tableId}`, { method: "PUT", body }),
  toggleTable: (branchId: string, tableId: string, active: boolean) =>
    apiRequest(`${base}/branches/${branchId}/tables/${tableId}/${active ? "activate" : "deactivate"}`, {
      method: "POST",
      body: {},
    }),
  getTableQr: (branchId: string, tableId: string) =>
    apiRequest<Record<string, unknown>>(`${base}/branches/${branchId}/tables/${tableId}/qr`),
  issueTableQr: (branchId: string, tableId: string) =>
    apiRequest<Record<string, unknown>>(`${base}/branches/${branchId}/tables/${tableId}/qr`, {
      method: "POST",
      body: {},
    }),
  revokeTableQr: (branchId: string, tableId: string) =>
    apiRequest(`${base}/branches/${branchId}/tables/${tableId}/qr/revoke`, {
      method: "POST",
      body: { reason: null },
    }),
  getStoreQr: () => apiRequest<Record<string, unknown>>(`${base}/qr`),
  issueStoreQr: () => apiRequest<Record<string, unknown>>(`${base}/qr`, { method: "POST", body: {} }),
  revokeStoreQr: () => apiRequest(`${base}/qr/revoke`, { method: "POST", body: { reason: null } }),
  getBranchQr: (branchId: string) => apiRequest<Record<string, unknown>>(`${base}/branches/${branchId}/qr`),
  issueBranchQr: (branchId: string) =>
    apiRequest<Record<string, unknown>>(`${base}/branches/${branchId}/qr`, { method: "POST", body: {} }),
  revokeBranchQr: (branchId: string) =>
    apiRequest(`${base}/branches/${branchId}/qr/revoke`, { method: "POST", body: { reason: null } }),
};

/** QR PNG download: POST issue-or-rotate that returns a PNG file. WARNING —
 *  downloading ROTATES the code: previously printed codes stop working. */
export async function downloadQrPng(kind: "store" | "branch", branchId?: string): Promise<void> {
  const path = kind === "store" ? `${base}/qr/image` : `${base}/branches/${branchId}/qr/image`;
  const token = getTenantSession()?.accessToken;
  let res: Response;
  try {
    res = await fetch(`${env.apiBaseUrl}${path}`, {
    method: "POST",
    headers: {
      "X-Requested-With": "DastarkhwanWeb",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    credentials: "include",
    });
  } catch {
    throw networkFailureProblem();
  }
  if (!res.ok) throw new Error("Could not download the QR picture.");
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = kind === "store" ? "dastarkhwan-store-qr.png" : "dastarkhwan-branch-qr.png";
  a.click();
  URL.revokeObjectURL(url);
}

export type { Page };

/** Store/catalog audit rows (StoreAuditDto / CatalogAuditDto — same shape). */
export interface AuditEntry {
  id: string;
  operation: string;
  entityType: string;
  entityId: string;
  actorId?: string | null;
  reason?: string | null;
  occurredAtUtc: string;
}

export const auditApi = {
  /** GET /store/audit (store.view) */
  storeAudit: (): Promise<Page<AuditEntry>> =>
    apiRequest(`${base}/audit?page=1&pageSize=50`).then(toPage<AuditEntry>),
  /** GET /catalog/audit (catalog.view) */
  catalogAudit: (): Promise<Page<AuditEntry>> =>
    apiRequest(`/catalog/audit?page=1&pageSize=50`).then(toPage<AuditEntry>),
};

/** Tenant (business) profile + settings. TenantDto { id, name, status, … };
 *  update is PUT /tenants/{id} { name } (tenants.update). Settings are
 *  key/value rows under /tenants/{id}/settings (tenants.settings.read/update). */
export interface TenantProfile {
  id: string;
  name: string;
  status?: string;
  createdAt?: string;
}
export interface TenantSetting {
  key: string;
  value: string;
  updatedAt?: string;
}

export const tenantApi = {
  getTenant: (tenantId: string) => apiRequest<TenantProfile>(`/tenants/${tenantId}`),
  updateTenant: (tenantId: string, name: string) =>
    apiRequest<TenantProfile>(`/tenants/${tenantId}`, { method: "PUT", body: { name } }),
  listSettings: async (tenantId: string): Promise<TenantSetting[]> => {
    const raw = await apiRequest<unknown>(`/tenants/${tenantId}/settings`);
    if (Array.isArray(raw)) return raw as TenantSetting[];
    return toPage<TenantSetting>((raw ?? {}) as Record<string, unknown>).items;
  },
  setSetting: (tenantId: string, key: string, value: string) =>
    apiRequest<TenantSetting>(`/tenants/${tenantId}/settings/${encodeURIComponent(key)}`, {
      method: "PUT",
      body: { value },
    }),
  deleteSetting: (tenantId: string, key: string) =>
    apiRequest(`/tenants/${tenantId}/settings/${encodeURIComponent(key)}`, { method: "DELETE" }),
};

/** Authenticated CSV download (GET /catalog/export.csv needs catalog.manage;
 *  GET /orders/export.csv needs orders.view). Same fetch-blob pattern as the
 *  QR PNG download — a plain link could not carry the bearer token. */
export async function downloadCsv(path: string, filename: string): Promise<void> {
  const token = getTenantSession()?.accessToken;
  let res: Response;
  try {
    res = await fetch(`${env.apiBaseUrl}${path}`, {
    headers: {
      "X-Requested-With": "DastarkhwanWeb",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    credentials: "include",
    });
  } catch {
    throw networkFailureProblem();
  }
  if (!res.ok) throw new Error("The download did not work. Please try again.");
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
