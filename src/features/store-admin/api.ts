import { apiDownload, apiRequest } from "@/lib/api/client";
import { toPage, type Page } from "@/lib/utils";

export interface StoreDto {
  id: string;
  name: string;
  slug: string;
  descriptionShort?: string | null;
  descriptionFull?: string | null;
  logoUrl?: string | null;
  coverUrl?: string | null;
  showCover?: boolean | null;
  phone?: string | null;
  whatsAppNumber?: string | null;
  email?: string | null;
  websiteUrl?: string | null;
  facebookUrl?: string | null;
  instagramUrl?: string | null;
  tiktokUrl?: string | null;
  youtubeUrl?: string | null;
  announcementText?: string | null;
  announcementEnabled?: boolean | null;
  announcementEndsAtUtc?: string | null;
  defaultCurrency?: string;
  defaultLocale?: string;
  isPublic: boolean;
  status: string | number;
  businessType?: string | number | null;
  taxRatePercent: number;
  serviceChargeRatePercent: number;
  /** Shop place on the map (PUT /store/location). Null until set. */
  latitude?: number | null;
  longitude?: number | null;
  discountApprovalThresholdPercent?: number | null;
  concurrencyStamp?: string | null;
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
  /** Retained by the backend but echo branch-own only — no store
   *  fallback. UI reads phone/whatsAppNumber directly. */
  resolvedPhone?: string | null;
  resolvedWhatsAppNumber?: string | null;
  address: BranchAddress;
  latitude?: number | null;
  longitude?: number | null;
  timezone: string;
  dineInEnabled: boolean;
  takeawayEnabled: boolean;
  whatsAppOrderingEnabled: boolean;
  status: string | number;
  // Delivery on/off, fee and area are NOT on the branch any more — the
  // Delivery module owns them (features/delivery, GET
  // /delivery/branches/{id}/settings).
  cashAtCounterEnabled: boolean;
  cashOnDeliveryEnabled: boolean;
  manualTransferEnabled: boolean;
  tableSessionLifetimeHours: number;
  /** Manual pause (OB-14): pausedAtUtc set = orders paused on this
   *  open branch; pausedUntilUtc null = until resumed by hand, an
   *  instant = auto-resume then. Absent on older backends. */
  pausedAtUtc?: string | null;
  pausedUntilUtc?: string | null;
  /** Operator note for the pause; never shown to customers. */
  pauseReason?: string | null;
  /** Delivery-channel pause (2027-01-02): delivery paused only;
   *  pickup/dine-in keep working. Absent on older backends. */
  deliveryPaused?: boolean;
  isPaused?: boolean;
  // Branch printer policy is NOT on the branch — the Printing
  // module owns it (features/printing, GET
  // /printing/branches/{id}/settings).
  concurrencyStamp?: string | null;
}

/** B6 slim branch identity (GET /store/branches/summary): id/name/code/
 *  main/status only — readable with catalog.view, no store settings. */
/** The shop/building boundary: ONE per store, circle or drawn shape.
 *  Separate from delivery areas and from the branch pin. */
export interface StoreBoundary {
  storeId: string;
  shapeType: "circle" | "polygon";
  centerLatitude: number | null;
  centerLongitude: number | null;
  radiusKm: number | null;
  polygon: [number, number][] | null;
  isActive: boolean;
  concurrencyStamp: string;
}

export interface StoreBoundaryBody {
  shapeType: "circle" | "polygon";
  centerLatitude: number | null;
  centerLongitude: number | null;
  radiusKm: number | null;
  polygon: [number, number][] | null;
  isActive: boolean;
  expectedConcurrencyStamp?: string | null;
}

/** Per-branch dine-in location verification (GET/PUT
 *  /store/branches/{id}/dine-in-verification). Separate from the
 *  branch pin (where the branch is) and from delivery areas (where
 *  the branch delivers): this is the area a table guest's phone must
 *  be inside when the policy checks location at send. `qr_only` is
 *  the default and never asks guests for location. */
export type DineInVerificationAreaMode = "disabled" | "radius" | "polygon";
export type DineInVerificationPolicy = "qr_only" | "check" | "strict";
/** E-01: scan_and_order (default, guests order straight away) or
 *  waiter_activation (a waiter opens the table first). */
export type DineInActivationMode = "scan_and_order" | "waiter_activation";

export interface DineInVerificationDto {
  branchId: string;
  areaMode: DineInVerificationAreaMode;
  policy: DineInVerificationPolicy;
  activationMode?: DineInActivationMode;
  centerLatitude: number | null;
  centerLongitude: number | null;
  radiusMeters: number | null;
  polygon: { latitude: number; longitude: number }[] | null;
  maxAccuracyMeters: number;
}

export interface BranchSummaryDto {
  id: string;
  name: string;
  code: string;
  isMain: boolean;
  status: string | number;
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
  /** Q-11: backend owner-status verdict (server clock + plan leg).
   *  Absent on older backends — status then reads unknown, never
   *  recomputed in the browser. */
  status?: {
    withinHours: boolean;
    planPaused: boolean | null;
    nextOpeningUtc: string | null;
    nextClosingUtc: string | null;
    evaluatedAtUtc: string;
  } | null;
  weekly: DayHours[];
  specialDates: {
    date: string;
    isClosed: boolean;
    intervals: { opensAt: string; closesAt: string }[];
    reason?: string | null;
  }[];
}

const base = "/store";

/** POST /store/onboarding/ensure-store-with-main-branch (J-02): the
 *  resumable onboarding step — store AND main branch exactly once.
 *  An existing store/branch comes back as-is (first write wins, later
 *  names ignored), a store stranded without a branch gains its main
 *  branch, and a fresh tenant gets both in one transaction. Creating
 *  the branch still needs the plan's branch entitlement; without it
 *  nothing is created and the refusal is 403
 *  store.branches_not_entitled, so the step resumes after plan choice.
 *  A unique race answers store.concurrency_conflict — retrying returns
 *  the winner's rows. */
export interface StoreWithMainBranchDto {
  store: StoreDto;
  mainBranch: BranchDto;
  storeCreated: boolean;
  branchCreated: boolean;
}

export const storeApi = {
  getStore: () => apiRequest<StoreDto>(base),
  createStore: (body: { name: string; slug?: string | null }) =>
    apiRequest<StoreDto>(base, { method: "POST", body }),
  ensureStoreWithMainBranch: (body: {
    name: string;
    slug?: string | null;
    branchName?: string | null;
    branchCode?: string | null;
  }) =>
    apiRequest<StoreWithMainBranchDto>(`${base}/onboarding/ensure-store-with-main-branch`, {
      method: "POST",
      body,
    }),
  updateProfile: (body: Record<string, unknown>) =>
    apiRequest<StoreDto>(`${base}/profile`, { method: "PUT", body }),
  /** Branding replace; showCover null/omitted keeps the current choice. */
  updateBranding: (body: { logoUrl: string | null; coverUrl: string | null; showCover?: boolean | null }) =>
    apiRequest<StoreDto>(`${base}/branding`, { method: "PUT", body }),
  /** Shop place on the map: PUT /store/location { latitude, longitude }. */
  updateStoreLocation: (latitude: number, longitude: number) =>
    apiRequest<StoreDto>(`${base}/location`, {
      method: "PUT",
      body: { latitude, longitude },
    }),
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
    // Page through ALL branches (audit M12): the backend clamps pageSize
    // to 100, so a single fetch hid branch #101+ everywhere this is used.
    const items: BranchDto[] = [];
    let raw: Record<string, unknown> = {};
    let totalCount = 0;
    for (let pageNo = 1; ; pageNo++) {
      raw =
        (await apiRequest<Record<string, unknown>>(
          `${base}/branches?page=${pageNo}&pageSize=100`,
        )) ?? {};
      const page = toPage<BranchDto>(raw);
      totalCount = page.totalCount;
      items.push(...page.items);
      if (page.items.length === 0 || items.length >= totalCount) break;
    }
    return {
      items,
      totalCount,
      branchCount: Number(raw.branchCount ?? totalCount),
      branchLimit: (raw.branchLimit ?? null) as number | null,
      isUnlimited: Boolean(raw.isUnlimited),
      isOverLimit: Boolean(raw.isOverLimit),
    };
  },
  listBranchSummaries: () => apiRequest<BranchSummaryDto[]>(`${base}/branches/summary`),
  getBranch: (id: string) => apiRequest<BranchDto>(`${base}/branches/${id}`),
  createBranch: (body: Record<string, unknown>) =>
    apiRequest<BranchDto>(`${base}/branches`, { method: "POST", body }),
  updateBranch: (id: string, body: Record<string, unknown>) =>
    apiRequest<BranchDto>(`${base}/branches/${id}`, { method: "PUT", body }),
  updateAddress: (id: string, address: BranchAddress, expectedConcurrencyStamp?: string | null) =>
    apiRequest<BranchDto>(`${base}/branches/${id}/address`, {
      method: "PUT", body: { address, expectedConcurrencyStamp: expectedConcurrencyStamp ?? null },
    }),
  updateLocation: (id: string, latitude: number | null, longitude: number | null) =>
    apiRequest<BranchDto>(`${base}/branches/${id}/location`, { method: "PUT", body: { latitude, longitude } }),
  // "No boundary saved yet" is a successful null, never undefined: an
  // empty 200 body maps to undefined in apiRequest, and React Query v5
  // throws on undefined query data — that broke the editor on every
  // branch without a saved boundary (owner live bug, 2026-12-17).
  getBoundary: async (): Promise<StoreBoundary | null> =>
    (await apiRequest<StoreBoundary | null>(`${base}/boundary`, { allowNull: true })) ?? null,
  saveBoundary: (body: StoreBoundaryBody) =>
    apiRequest<StoreBoundary>(`${base}/boundary`, { method: "PUT", body }),
  deleteBoundary: () => apiRequest<boolean>(`${base}/boundary`, { method: "DELETE" }),
  setMain: (id: string) => apiRequest<BranchDto>(`${base}/branches/${id}/set-main`, { method: "POST", body: {} }),
  branchLifecycle: (id: string, action: "activate" | "suspend" | "reactivate" | "close") =>
    apiRequest<BranchDto>(`${base}/branches/${id}/${action}`, { method: "POST", body: {} }),
  /** Pause orders on an open branch (OB-14). pausedUntilUtc null =
   *  until resumed by hand; an ISO instant = auto-resume then. */
  pauseBranch: (id: string, pausedUntilUtc: string | null, reason?: string | null) =>
    apiRequest<BranchDto>(`${base}/branches/${id}/pause`, {
      method: "POST",
      body: { pausedUntilUtc, reason: reason?.trim() ? reason.trim() : null },
    }),
  resumeBranch: (id: string) =>
    apiRequest<BranchDto>(`${base}/branches/${id}/resume`, { method: "POST", body: {} }),
  /** Pause delivery only on a branch (pickup/dine-in unaffected). */
  pauseDelivery: (id: string) =>
    apiRequest<BranchDto>(`${base}/branches/${id}/delivery/pause`, { method: "POST", body: {} }),
  resumeDelivery: (id: string) =>
    apiRequest<BranchDto>(`${base}/branches/${id}/delivery/resume`, { method: "POST", body: {} }),
  /** GET hours exists on the backend — errors must surface. Swallowing them
   *  opened the editor blank and one Save full-replaced (wiped) real hours. */
  getHours: (id: string) => apiRequest<BranchHours>(`${base}/branches/${id}/hours`),
  updateHours: (id: string, days: DayHours[]) =>
    apiRequest(`${base}/branches/${id}/hours`, { method: "PUT", body: { days } }),
  addSpecialDate: (id: string, body: Record<string, unknown>) =>
    apiRequest(`${base}/branches/${id}/special-hours`, { method: "PUT", body }),
  addSpecialRange: (id: string, body: Record<string, unknown>) =>
    apiRequest(`${base}/branches/${id}/special-hours/range`, { method: "PUT", body }),
  /** Remove one special date (yyyy-MM-dd in the route, no body). Answers
   *  the same BranchHoursDto as the PUTs; idempotent when the date has
   *  no override. Normal weekly hours apply on that date again. */
  removeSpecialDate: (id: string, date: string) =>
    apiRequest<BranchHours>(`${base}/branches/${id}/special-hours/${date}`, {
      method: "DELETE",
    }),
  updateChannels: (id: string, body: Record<string, boolean>) =>
    apiRequest<BranchDto>(`${base}/branches/${id}/channels`, { method: "PUT", body }),
  updatePaymentMethods: (id: string, body: Record<string, boolean>) =>
    apiRequest<BranchDto>(`${base}/branches/${id}/payment-methods`, { method: "PUT", body }),
  updateSessionSettings: (id: string, tableSessionLifetimeHours: number) =>
    apiRequest<BranchDto>(`${base}/branches/${id}/session-settings`, {
      method: "PUT",
      body: { tableSessionLifetimeHours },
    }),
  getDineInVerification: (branchId: string) =>
    apiRequest<DineInVerificationDto>(`${base}/branches/${branchId}/dine-in-verification`),
  saveDineInVerification: (branchId: string, body: DineInVerificationDto) =>
    apiRequest<DineInVerificationDto>(`${base}/branches/${branchId}/dine-in-verification`, {
      method: "PUT",
      body,
    }),

  // Table/area CRUD lives in features/tables/api.ts only (audit M10/minor:
  // one definition, with capacity/notes/hasActiveQr/failedQrAttemptCount).
  getStoreQr: () => apiRequest<Record<string, unknown>>(`${base}/qr`),
  issueStoreQr: () => apiRequest<Record<string, unknown>>(`${base}/qr`, { method: "POST", body: {} }),
  revokeStoreQr: () => apiRequest(`${base}/qr/revoke`, { method: "POST", body: { reason: null } }),
  getBranchQr: (branchId: string) => apiRequest<Record<string, unknown>>(`${base}/branches/${branchId}/qr`),
  issueBranchQr: (branchId: string) =>
    apiRequest<Record<string, unknown>>(`${base}/branches/${branchId}/qr`, { method: "POST", body: {} }),
  revokeBranchQr: (branchId: string) =>
    apiRequest(`${base}/branches/${branchId}/qr/revoke`, { method: "POST", body: { reason: null } }),
};

/** Save a downloaded blob as a file (shared by QR/CSV downloads). */
function saveBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

/** QR PNG download: POST issue-or-rotate that returns a PNG file. WARNING —
 *  downloading ROTATES the code: previously printed codes stop working.
 *  Through apiDownload (AUTH-FE-06) so an expired access token refreshes
 *  and retries instead of failing the download, with the correct
 *  X-Requested-With: XMLHttpRequest header. Note the retry replays the
 *  POST only after a 401 (the first attempt was refused before any
 *  rotation could happen), so it cannot rotate twice. */
export async function downloadQrPng(
  kind: "store" | "branch" | "table",
  branchId?: string,
  table?: { id: string; name: string },
): Promise<void> {
  const path =
    kind === "store"
      ? `${base}/qr/image`
      : kind === "branch"
        ? `${base}/branches/${branchId}/qr/image`
        : `${base}/branches/${branchId}/tables/${table?.id}/qr/image`;
  const blob = await apiDownload(path, "tenant", { method: "POST" });
  saveBlob(
    blob,
    kind === "store"
      ? "dastarkhwan-store-qr.png"
      : kind === "branch"
        ? "dastarkhwan-branch-qr.png"
        : `dastarkhwan-table-qr-${(table?.name ?? "table").trim().toLowerCase().replace(/[^a-z0-9]+/g, "-")}.png`,
  );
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
  storeAudit: (page = 1): Promise<Page<AuditEntry>> =>
    apiRequest(`${base}/audit?page=${page}&pageSize=50`).then(toPage<AuditEntry>),
  /** GET /catalog/audit (catalog.view) */
  catalogAudit: (page = 1): Promise<Page<AuditEntry>> =>
    apiRequest(`/catalog/audit?page=${page}&pageSize=50`).then(toPage<AuditEntry>),
};


/** Unified business activity (owner-only): GET /store/business/activity.
 *  Cursor pages; totalCount + per-kind counts are server truth. */
export interface BusinessActivityItem {
  id: string;
  source?: string | null;
  occurredAtUtc: string;
  actorName?: string | null;
  actorRole?: string | null;
  branchId?: string | null;
  branchName?: string | null;
  category?: string | null;
  title?: string | null;
  detail?: string | null;
  oldValue?: string | null;
  newValue?: string | null;
  isLive?: boolean | null;
  risk?: boolean | null;
  batchCount?: number | null;
  targetKind?: string | null;
  targetBranchId?: string | null;
  targetQuery?: string | null;
  isMine?: boolean | null;
  isDeleted?: boolean | null;
  operation?: string | null;
}
export interface BusinessActivityPage {
  items: BusinessActivityItem[];
  nextCursor?: string | null;
  totalCount: number;
  counts: { all: number; menu: number; shop: number; price: number; deleted: number };
  range?: string;
  sinceUtc?: string | null;
  pageSize?: number;
}
export const businessActivityApi = {
  list: (params: {
    cursor?: string | null;
    q?: string;
    kind?: string;
    branchId?: string;
    range?: string;
    pageSize?: number;
  }): Promise<BusinessActivityPage> => {
    const qs = new URLSearchParams();
    if (params.cursor) qs.set("cursor", params.cursor);
    if (params.q) qs.set("q", params.q);
    if (params.kind && params.kind !== "all") qs.set("kind", params.kind);
    if (params.branchId) qs.set("branchId", params.branchId);
    if (params.range) qs.set("range", params.range);
    if (params.pageSize) qs.set("pageSize", String(params.pageSize));
    return apiRequest<BusinessActivityPage>(`${base}/business/activity?${qs.toString()}`);
  },
};

/** Tenant (business) profile. TenantDto { id, name, status, … };
 *  update is PUT /tenants/{id} { name } (tenants.update). The backend's
 *  free-form tenant key/value settings have zero consumers (01 §4.2), so
 *  no settings editor is offered — it would imply an effect none exists. */
export interface TenantProfile {
  id: string;
  name: string;
  status?: string;
  statusReason?: string | null;
  createdAt?: string;
}
export const tenantApi = {
  getTenant: (tenantId: string) => apiRequest<TenantProfile>(`/tenants/${tenantId}`),
  updateTenant: (tenantId: string, name: string) =>
    apiRequest<TenantProfile>(`/tenants/${tenantId}`, { method: "PUT", body: { name } }),
};

/** Authenticated CSV download (GET /catalog/export.csv needs catalog.manage;
 *  GET /orders/export.csv needs orders.view). Through apiDownload
 *  (AUTH-FE-06): refresh-retry, X-Branch-Id and the correct CSRF header —
 *  a plain link could not carry the bearer token at all. */
export async function downloadCsv(path: string, filename: string): Promise<void> {
  const blob = await apiDownload(path);
  saveBlob(blob, filename);
}
