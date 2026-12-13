/**
 * Platform portal API (staff only). Every call goes through apiRequest with
 * auth:'platform'. DTOs mirror the backend records field-for-field
 * (audit 06) — no guessed fallback fields: a field the backend does not
 * send is not declared here, so pages cannot render it as "—".
 * Enums arrive as numbers (no global string-enum converter); TenantDto.Status
 * is the exception and arrives as a string.
 */
import { apiRequest, logoutSession } from "@/lib/api/client";
import { setPlatformMustChangePassword, setPlatformToken } from "@/lib/auth/session";
import { toPage, type Page } from "@/lib/utils";
import {
  createFeatureBody,
  createPlanBody,
  updateDraftBody,
  updateFeatureBody,
  type EntitlementInput,
  type FeatureDto,
  type KnownEntitlementKeyDto,
  type PlanDto,
  type PlanVersionDto,
} from "./planContract";
import type { OperationsHealth } from "./contract";

export type Dict = Record<string, unknown>;
export type { FeatureDto, PlanDto, PlanVersionDto, EntitlementInput, KnownEntitlementKeyDto } from "./planContract";
export type { OperationsHealth } from "./contract";

export interface PlatformLoginResult {
  accessToken?: string;
  /** One-time password still set: no platform session until changed
   *  through the tenant change-password flow (REV-C-06). */
  mustChangePassword?: boolean;
  expiresAt?: string;
  accessTokenExpiresAt?: string;
  enrollmentUri?: string;
  [key: string]: unknown;
}

/** TenantDto — no slug, no owner (P-16). Status is a string on the wire. */
export interface TenantDto {
  id: string;
  name: string;
  status: string;
  statusReason?: string | null;
  createdAt: string;
  updatedAt?: string | null;
  statusChangedAt?: string;
}

/** SubscriptionSummaryDto — tenantName + pending plan-change fields are
 *  server-composed (D-146C); entitlements are EFFECTIVE. */
export interface TenantSubscriptionDto {
  id: string;
  tenantId: string;
  planId: string;
  planVersionId: string;
  planName: string;
  planVersion: number;
  status: number | string;
  billingCycle: number | string;
  agreedPrice: number;
  currency: string;
  startsAtUtc: string;
  currentPeriodEndsAtUtc?: string | null;
  trialEndsAtUtc?: string | null;
  graceEndsAtUtc?: string | null;
  graceExtensionDays: number;
  cancelAtUtc?: string | null;
  entitlements: EntitlementInput[];
  tenantName?: string | null;
  pendingPlanVersionId?: string | null;
  pendingPlanName?: string | null;
  pendingBillingCycle?: number | string | null;
  pendingChangeAtUtc?: string | null;
  pendingChangeRequestedAtUtc?: string | null;
  pendingPlanChangeStatus?: string | null;
}

export interface PlatformTenantStoreDto {
  storeId: string;
  slug: string;
  status: string;
  isPublic: boolean;
  branches: { branchId: string; code: string; name: string; status: string; isMain: boolean }[];
}

/** PlatformTenantDetailDto — nested {tenant, subscription, store} (P-6). */
export interface TenantDetailDto {
  tenant: TenantDto;
  subscription: TenantSubscriptionDto | null;
  store: PlatformTenantStoreDto | null;
}

export interface InvoiceDto {
  id: string;
  number: string;
  subscriptionId: string;
  issuedAtUtc: string;
  dueAtUtc: string;
  periodStartUtc: string;
  periodEndUtc: string;
  currency: string;
  subtotal: number;
  total: number;
  paid: number;
  outstanding: number;
  status: number | string;
  lines: { description: string; quantity: number; unitPrice: number; amount: number }[];
}

/** ManualPaymentDto — proofUrl/remarks exist for the review screen (P-8). */
export interface PaymentDto {
  id: string;
  invoiceId: string;
  amount: number;
  currency: string;
  method: string;
  reference: string;
  paidAtUtc: string;
  status: number | string;
  submittedAtUtc: string;
  remarks?: string | null;
  tenantId?: string | null;
  invoiceNumber?: string | null;
  planName?: string | null;
  rejectionReason?: string | null;
  proofUrl?: string | null;
  tenantName?: string | null;
}

/** DuePaymentDto — tenantName server-composed (D-146C). */
export interface DueDto {
  tenantId: string;
  invoiceId: string;
  invoiceNumber: string;
  purpose: string;
  issuedAtUtc: string;
  dueAtUtc: string;
  currency: string;
  total: number;
  paid: number;
  amountDue: number;
  isOverdue: boolean;
  daysOverdue: number;
  ownerWhatsAppUrl?: string | null;
  tenantName?: string | null;
}

export interface PaymentInstructionDto {
  id?: string;
  method: string;
  accountTitle: string;
  accountNumber: string;
  instructions?: string | null;
  active: boolean;
  updatedAtUtc?: string;
}

/** AccessRoleDto — concurrencyStamp must be sent back on writes (P-4). */
export interface RoleDto {
  id: string;
  name: string;
  description?: string | null;
  permissions: string[];
  memberCount?: number;
  createdAt?: string;
  updatedAt?: string | null;
  concurrencyStamp: string;
  /** B8: built-in protected role (platform Administrator / tenant Owner)
   *  — use this flag, never the role name. */
  isProtected?: boolean;
  scopeType?: string;
  scopeId?: string;
}

/** UserDto — mfaEnrolled/isPlatformMember sent since D-146A (P-11). */
export interface PlatformUserDto {
  id: string;
  email: string;
  mobile?: string | null;
  displayName?: string | null;
  isActive: boolean;
  emailConfirmed: boolean;
  mfaEnrolled?: boolean;
  isPlatformMember?: boolean;
  createdAt: string;
  updatedAt?: string | null;
}

export interface SubscriptionAuditDto {
  id: string;
  tenantId?: string | null;
  operation: string;
  entityType: string;
  entityId: string;
  actorId?: string | null;
  reason?: string | null;
  occurredAtUtc: string;
}

export interface AccessAuditDto {
  id: string;
  action: string;
  actorUserId?: string | null;
  actorType: string;
  actorSource?: string | null;
  details?: string | null;
  occurredAt: string;
}

/** PlatformStoreDomainDto (P-14). Status: 0 Pending, 1 Verified, 2 Active. */
export interface PlatformDomainDto {
  id: string;
  tenantId: string;
  storeId: string;
  storeSlug: string;
  host: string;
  status: number | string;
  isPrimary: boolean;
  createdAtUtc: string;
  verifiedAtUtc?: string | null;
}

export interface ErasureResultDto {
  tenantId: string;
  ordersAnonymised: number;
  tableSessionsAnonymised: number;
  erasedAtUtc: string;
}

export interface AccountDeletionRequestDto {
  id: string;
  userId: string;
  status: number | string;
  requestedAtUtc: string;
  executedAtUtc?: string | null;
  executedByUserId?: string | null;
}

function list<T>(raw: unknown): Page<T> {
  return toPage<T>(raw);
}

const PAGE_SIZE = 100; // backend clamps list pageSize to 100

/**
 * P-15: page through a list endpoint until totalCount is collected, so
 * totals/search never silently see only page 1 (or only the first 100).
 * No page cap: it stops when everything is collected, or when a page
 * comes back empty / makes no progress (a lying totalCount must not loop
 * forever). Callers that need the whole catalogue (plan wizard, override
 * editor) use this; list screens use the single-page variants + a pager.
 */
async function allPages<T>(fetchPage: (page: number) => Promise<Page<T>>): Promise<Page<T>> {
  const first = await fetchPage(1);
  const items = [...first.items];
  for (let p = 2; items.length < first.totalCount; p++) {
    const next = await fetchPage(p);
    if (next.items.length === 0) break;
    items.push(...next.items);
  }
  return { items, totalCount: first.totalCount, page: 1, pageSize: items.length };
}

function qs(params: Record<string, string | number | boolean | undefined | null>): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== "") q.set(k, String(v));
  }
  const s = q.toString();
  return s ? `?${s}` : "";
}

// ---------------------------------------------------------------------------
// Auth
// ---------------------------------------------------------------------------

/** All platform auth calls share one request shape (backend
 *  PlatformAuthRequest). `rememberMe` is required so no call site can
 *  forget it: true = persistent HttpOnly refresh cookie surviving a
 *  browser restart, false = session-only cookie dropped on browser
 *  close. It must ride the MFA confirm call too — confirm is what
 *  issues the signed-in token after enrollment. */
export function platformLogin(body: { email: string; password: string; code?: string; captchaToken?: string; rememberMe: boolean }) {
  return apiRequest<PlatformLoginResult>("/platform/auth/login", { auth: "platform", body });
}

export function platformMfaSetup(body: { email: string; password: string; captchaToken?: string; rememberMe: boolean }) {
  return apiRequest<PlatformLoginResult>("/platform/auth/mfa/setup", { auth: "platform", body });
}

export function platformMfaConfirm(body: { email: string; password: string; code: string; captchaToken?: string; rememberMe: boolean }) {
  return apiRequest<PlatformLoginResult>("/platform/auth/mfa/confirm", { auth: "platform", body });
}

/** Adopt a platform sign-in result (login / MFA confirm / setup):
 *  memory-only token + expiry for proactive refresh, and the
 *  non-sensitive hint stored to match the remember-me choice
 *  (persistent vs session-only) so a remembered login survives
 *  reload/restart through POST /platform/auth/refresh while a
 *  session-only one does not resurrect beyond its cookie.
 *  Returns false when the result carries no token (enrollment step). */
export function adoptPlatformSession(
  result: PlatformLoginResult | null | undefined,
  rememberMe: boolean,
): boolean {
  if (result?.mustChangePassword) {
    setPlatformMustChangePassword(true);
    return false;
  }
  if (!result?.accessToken) return false;
  setPlatformToken(result.accessToken, {
    accessTokenExpiresAt: result.accessTokenExpiresAt ?? result.expiresAt,
    rememberMe,
    // Login / MFA confirm / setup completion are credential sign-ins:
    // new identity epoch, pending-logout marker cleared (REV-B-01/03).
    credentialSignIn: true,
  });
  return true;
}

/** Platform logout: cookie-based, generation-invalidating, retried
 *  once on transient failure, local sign-out always. Returns whether
 *  the server confirmed — false must be surfaced and leaves the
 *  pending-logout marker so a reload retries instead of resurrecting. */
export function platformLogout(): Promise<boolean> {
  return logoutSession("platform");
}

// ---------------------------------------------------------------------------
// Tenants + support reads
// ---------------------------------------------------------------------------

export interface ListTenantsParams { search?: string; status?: string; page?: number; pageSize?: number }

export async function listTenants(params: ListTenantsParams = {}): Promise<Page<TenantDto>> {
  return list<TenantDto>(
    await apiRequest<unknown>(
      `/platform/tenants${qs({ search: params.search, status: params.status, page: params.page ?? 1, pageSize: params.pageSize ?? PAGE_SIZE })}`,
      { auth: "platform" },
    ),
  );
}

/** Every tenant (paged through) — for name joins on DTOs with only tenantId (P-7). */
export function listAllTenants(): Promise<Page<TenantDto>> {
  return allPages((page) => listTenants({ page, pageSize: PAGE_SIZE }));
}

/** P-18: CreateTenantRequest {name, activateImmediately, ownerUserId?}. */
export function createTenant(body: { name: string; activateImmediately: boolean; ownerUserId?: string }) {
  return apiRequest<TenantDto>("/platform/tenants", { auth: "platform", body });
}

export function getTenant(id: string) {
  return apiRequest<TenantDetailDto>(`/platform/tenants/${id}`, { auth: "platform" });
}

export async function getTenantOrders(id: string): Promise<Page<Dict>> {
  return list<Dict>(
    await apiRequest<unknown>(`/platform/tenants/${id}/orders?page=1&pageSize=20`, { auth: "platform" }),
  );
}

export function getTenantOrder(id: string, orderId: string) {
  return apiRequest<Dict>(`/platform/tenants/${id}/orders/${orderId}`, { auth: "platform" });
}

export type TenantLifecycleAction = "activate" | "suspend" | "archive" | "restore";

/** Suspend/archive accept {reason} (ChangeTenantStatusRequest); activate/restore take no body fields. */
export function tenantLifecycle(id: string, action: TenantLifecycleAction, reason?: string) {
  const body = action === "suspend" || action === "archive" ? { reason: reason?.trim() || null } : {};
  return apiRequest<unknown>(`/platform/tenants/${id}/${action}`, { auth: "platform", body });
}

/** P-18: only an Archived tenant can be deleted (backend enforces). */
export function deleteTenant(id: string) {
  return apiRequest<unknown>(`/platform/tenants/${id}`, { auth: "platform", method: "DELETE" });
}

// ---------------------------------------------------------------------------
// Subscription plans — bodies mirror the backend contract (planContract.ts)
// ---------------------------------------------------------------------------

export interface ListPlansParams { page?: number; pageSize?: number; search?: string }

/** One server page of plans; search matches code or name. */
export async function listPlansPage(params: ListPlansParams = {}): Promise<Page<PlanDto>> {
  return list<PlanDto>(
    await apiRequest<unknown>(
      `/platform/subscriptions/plans${qs({ page: params.page ?? 1, pageSize: params.pageSize ?? PAGE_SIZE, search: params.search?.trim() || undefined })}`,
      { auth: "platform" },
    ),
  );
}

/** Every plan matching the search, paged through — never capped at 100. */
export function listPlans(search?: string): Promise<Page<PlanDto>> {
  return allPages((page) => listPlansPage({ page, pageSize: PAGE_SIZE, search }));
}

export async function listPlanVersions(planId: string): Promise<PlanVersionDto[]> {
  const raw = await apiRequest<unknown>(`/platform/subscriptions/plans/${planId}/versions`, {
    auth: "platform",
  });
  return Array.isArray(raw) ? (raw as PlanVersionDto[]) : list<PlanVersionDto>(raw).items;
}

export function createPlan(body: ReturnType<typeof createPlanBody>) {
  return apiRequest<PlanDto>("/platform/subscriptions/plans", { auth: "platform", body });
}

export function createPlanDraft(planId: string) {
  return apiRequest<PlanDto>(`/platform/subscriptions/plans/${planId}/draft`, {
    auth: "platform",
    body: {},
  });
}

export function updatePlanDraft(planId: string, body: ReturnType<typeof updateDraftBody>) {
  return apiRequest<PlanDto>(`/platform/subscriptions/plans/${planId}/draft`, {
    auth: "platform",
    method: "PUT",
    body,
  });
}

export function publishPlan(planId: string, effectiveAtUtc: string) {
  return apiRequest<PlanDto>(`/platform/subscriptions/plans/${planId}/publish`, {
    auth: "platform",
    body: { effectiveAtUtc },
  });
}

export function setPlanStatus(planId: string, status: "Inactive" | "Archived") {
  return apiRequest<PlanDto>(`/platform/subscriptions/plans/${planId}/status/${status}`, {
    auth: "platform",
    method: "PUT",
    body: {},
  });
}

// ---------------------------------------------------------------------------
// Feature catalogue
// ---------------------------------------------------------------------------

export interface ListFeaturesParams { page?: number; pageSize?: number; search?: string }

/** One server page of features; search matches key, name or description. */
export async function listFeaturesPage(params: ListFeaturesParams = {}): Promise<Page<FeatureDto>> {
  return list<FeatureDto>(
    await apiRequest<unknown>(
      `/platform/subscriptions/features${qs({ page: params.page ?? 1, pageSize: params.pageSize ?? PAGE_SIZE, search: params.search?.trim() || undefined })}`,
      { auth: "platform" },
    ),
  );
}

/**
 * Every feature matching the search, paged through — the plan wizard and
 * override editor need the whole catalogue (a required feature on page 2
 * must not be missed), so this never silently caps at 100.
 */
export function listFeatures(search?: string): Promise<Page<FeatureDto>> {
  return allPages((page) => listFeaturesPage({ page, pageSize: PAGE_SIZE, search }));
}

/** The keys the system actually reads: [{key, type, purpose, group}]. */
export async function listKnownEntitlementKeys(): Promise<KnownEntitlementKeyDto[]> {
  const raw = await apiRequest<unknown>("/platform/subscriptions/known-entitlement-keys", {
    auth: "platform",
  });
  return Array.isArray(raw) ? (raw as KnownEntitlementKeyDto[]) : list<KnownEntitlementKeyDto>(raw).items;
}

/** One feature with its plan/override usage. 404 subscription.not_found. */
export function getFeature(key: string) {
  return apiRequest<FeatureDto>(`/platform/subscriptions/features/${encodeURIComponent(key)}`, {
    auth: "platform",
  });
}

/**
 * Delete a feature outright. Succeeds (200 true) only when no plan and no
 * shop override uses it; otherwise 409 subscription.feature_in_use whose
 * detail names the plans/overrides blocking it.
 */
export function deleteFeature(key: string) {
  return apiRequest<boolean>(`/platform/subscriptions/features/${encodeURIComponent(key)}`, {
    auth: "platform",
    method: "DELETE",
  });
}

export function createFeature(body: ReturnType<typeof createFeatureBody>) {
  return apiRequest<FeatureDto>("/platform/subscriptions/features", { auth: "platform", body });
}

export function updateFeature(key: string, body: ReturnType<typeof updateFeatureBody>) {
  return apiRequest<FeatureDto>(`/platform/subscriptions/features/${encodeURIComponent(key)}`, {
    auth: "platform",
    method: "PUT",
    body,
  });
}

export function setFeatureActive(key: string, active: boolean) {
  return apiRequest<FeatureDto>(
    `/platform/subscriptions/features/${encodeURIComponent(key)}/active?active=${active}`,
    { auth: "platform", method: "PUT", body: {} },
  );
}

// ---------------------------------------------------------------------------
// Tenant subscriptions
// ---------------------------------------------------------------------------

export function listTenantSubscriptions(): Promise<Page<TenantSubscriptionDto>> {
  return allPages(async (page) =>
    list<TenantSubscriptionDto>(
      await apiRequest<unknown>(`/platform/subscriptions/?page=${page}&pageSize=${PAGE_SIZE}`, { auth: "platform" }),
    ),
  );
}

export function getTenantInvoices(tenantId: string): Promise<Page<InvoiceDto>> {
  return allPages(async (page) =>
    list<InvoiceDto>(
      await apiRequest<unknown>(`/platform/subscriptions/${tenantId}/invoices?page=${page}&pageSize=${PAGE_SIZE}`, {
        auth: "platform",
      }),
    ),
  );
}

/**
 * AssignSubscriptionRequest: planVersionId is REQUIRED and must be the newest
 * published+effective version (P-5); billingCycle 0=Monthly, 1=Annual.
 * There is no currency field — currency comes from the version.
 */
export interface AssignPlanBody {
  planVersionId: string;
  billingCycle: 0 | 1;
  startsAtUtc?: string | null;
  trialDays?: number | null;
  agreedPrice?: number | null;
  reason?: string | null;
  overrides?: EntitlementInput[] | null;
}

export function assignPlan(tenantId: string, body: AssignPlanBody) {
  return apiRequest<unknown>(`/platform/subscriptions/${tenantId}/assign`, {
    auth: "platform",
    body: { tenantId, ...body },
  });
}

export type EntitlementOverride = EntitlementInput;

/** PUT {overrides, reason} — replace-all on the backend (P-9). */
export function setOverrides(tenantId: string, entitlements: EntitlementOverride[], reason?: string) {
  return apiRequest<unknown>(`/platform/subscriptions/${tenantId}/overrides`, {
    auth: "platform",
    method: "PUT",
    body: { overrides: entitlements, reason: reason?.trim() || null },
  });
}

export function suspendSubscription(tenantId: string, reason?: string) {
  return apiRequest<unknown>(`/platform/subscriptions/${tenantId}/suspend`, {
    auth: "platform",
    body: { reason: reason?.trim() || null },
  });
}

export function reactivateSubscription(tenantId: string, reason?: string) {
  return apiRequest<unknown>(`/platform/subscriptions/${tenantId}/reactivate`, {
    auth: "platform",
    body: { reason: reason?.trim() || null },
  });
}

/** P-1: additionalDays binds from the QUERY string; body is {reason}. 1–365, Trialing only. */
export function extendTrial(tenantId: string, additionalDays: number, reason?: string) {
  return apiRequest<unknown>(
    `/platform/subscriptions/${tenantId}/extend-trial?additionalDays=${additionalDays}`,
    { auth: "platform", body: { reason: reason?.trim() || null } },
  );
}

/** P-2: {additionalDays 1–90, reason required}. */
export function extendGrace(tenantId: string, additionalDays: number, reason: string) {
  return apiRequest<unknown>(`/platform/subscriptions/${tenantId}/grace-extension`, {
    auth: "platform",
    body: { additionalDays, reason: reason.trim() },
  });
}

// ---------------------------------------------------------------------------
// Payments: review queue, dues, cash recording, instructions
// ---------------------------------------------------------------------------

export function listPendingPayments(): Promise<Page<PaymentDto>> {
  return allPages(async (page) =>
    list<PaymentDto>(
      await apiRequest<unknown>(`/platform/subscriptions/payments/pending?page=${page}&pageSize=${PAGE_SIZE}`, {
        auth: "platform",
      }),
    ),
  );
}

export function listDues(): Promise<Page<DueDto>> {
  return allPages(async (page) =>
    list<DueDto>(
      await apiRequest<unknown>(`/platform/subscriptions/payments/due?page=${page}&pageSize=${PAGE_SIZE}`, {
        auth: "platform",
      }),
    ),
  );
}

export function verifyPayment(paymentId: string, reason?: string) {
  return apiRequest<unknown>(`/platform/subscriptions/payments/${paymentId}/verify`, {
    auth: "platform",
    body: { reason: reason?.trim() || null },
  });
}

export function rejectPayment(paymentId: string, reason: string) {
  return apiRequest<unknown>(`/platform/subscriptions/payments/${paymentId}/reject`, {
    auth: "platform",
    body: { reason: reason.trim() },
  });
}

/** P-10: RecordCashPaymentRequest is only {invoiceId, amount, note?}. */
export function recordCashPayment(
  tenantId: string,
  body: { invoiceId: string; amount: number; note?: string },
) {
  return apiRequest<unknown>(`/platform/subscriptions/${tenantId}/payments/record-cash`, {
    auth: "platform",
    body: { invoiceId: body.invoiceId, amount: body.amount, note: body.note?.trim() || null },
  });
}

export async function getPaymentInstructions(): Promise<PaymentInstructionDto[]> {
  const raw = await apiRequest<unknown>("/platform/subscriptions/payment-instructions", { auth: "platform" });
  return Array.isArray(raw) ? (raw as PaymentInstructionDto[]) : list<PaymentInstructionDto>(raw).items;
}

/** P-3: PUT is a SINGLE-method upsert (one row per method). No delete exists:
 *  hiding from tenants is an upsert with active=false. */
export function upsertPaymentInstruction(row: PaymentInstructionDto) {
  return apiRequest<unknown>("/platform/subscriptions/payment-instructions", {
    auth: "platform",
    method: "PUT",
    body: {
      method: row.method,
      accountTitle: row.accountTitle.trim(),
      accountNumber: row.accountNumber.trim(),
      instructions: row.instructions?.trim() || null,
      active: row.active,
    },
  });
}

/** DELETE one instruction outright (D-146C); hiding stays active=false. */
export function deletePaymentInstruction(id: string) {
  return apiRequest<unknown>(`/platform/subscriptions/payment-instructions/${id}`, {
    auth: "platform",
    method: "DELETE",
  });
}

/** Save = one PUT per row, sequentially so a failure names its method. */
export async function savePaymentInstructions(rows: PaymentInstructionDto[]): Promise<void> {
  for (const row of rows) {
    try {
      await upsertPaymentInstruction(row);
    } catch (err) {
      throw new Error(`${row.method}: ${err instanceof Error ? err.message : "could not save"}`);
    }
  }
}

export function listSubscriptionAudit(): Promise<Page<SubscriptionAuditDto>> {
  return allPages(async (page) =>
    list<SubscriptionAuditDto>(
      await apiRequest<unknown>(`/platform/subscriptions/audit?page=${page}&pageSize=${PAGE_SIZE}`, { auth: "platform" }),
    ),
  );
}

// ---------------------------------------------------------------------------
// Platform access: permissions, roles, members
// ---------------------------------------------------------------------------

export async function listPlatformPermissions(): Promise<string[]> {
  const raw = await apiRequest<unknown>("/platform/access/permissions", { auth: "platform" });
  const page = list<unknown>(raw);
  return page.items.map((p) => {
    if (typeof p === "string") return p;
    const d = (p ?? {}) as Dict;
    return String(d.name ?? "");
  }).filter(Boolean);
}

export async function listRoles(): Promise<Page<RoleDto>> {
  return list<RoleDto>(await apiRequest<unknown>("/platform/access/roles", { auth: "platform" }));
}

export function createRole(body: { name: string; description?: string }) {
  return apiRequest<RoleDto>("/platform/access/roles", { auth: "platform", body });
}

/** P-4: concurrencyStamp from the loaded role is required. */
export function updateRole(id: string, body: { name: string; description?: string; concurrencyStamp: string }) {
  return apiRequest<unknown>(`/platform/access/roles/${id}`, { auth: "platform", method: "PUT", body });
}

export function deleteRole(id: string) {
  return apiRequest<unknown>(`/platform/access/roles/${id}`, { auth: "platform", method: "DELETE" });
}

/** P-4: SetAccessRolePermissionsRequest {permissions, concurrencyStamp}. */
export function setRolePermissions(id: string, permissionNames: string[], concurrencyStamp: string) {
  return apiRequest<unknown>(`/platform/access/roles/${id}/permissions`, {
    auth: "platform",
    method: "PUT",
    body: { permissions: permissionNames, concurrencyStamp },
  });
}

export function listAccessAudit(): Promise<Page<AccessAuditDto>> {
  return allPages(async (page) =>
    list<AccessAuditDto>(
      await apiRequest<unknown>(`/platform/access/audit?page=${page}&pageSize=${PAGE_SIZE}`, { auth: "platform" }),
    ),
  );
}

export async function getUserRoles(userId: string): Promise<string[]> {
  const raw = await apiRequest<unknown>(`/platform/access/users/${userId}/roles`, { auth: "platform" });
  const page = list<unknown>(raw);
  return page.items.map((r) => {
    if (typeof r === "string") return r;
    const d = (r ?? {}) as Dict;
    return String(d.roleId ?? d.id ?? "");
  }).filter(Boolean);
}

export function setUserRoles(userId: string, roleIds: string[]) {
  return apiRequest<unknown>(`/platform/access/users/${userId}/roles`, {
    auth: "platform",
    method: "PUT",
    body: { roleIds },
  });
}

export interface PlatformMemberListItem {
  userId: string;
  displayName?: string | null;
  email?: string | null;
  mobile?: string | null;
  isActive: boolean;
  emailConfirmed: boolean;
  mfaEnrolled: boolean;
  mustChangePassword: boolean;
  joinedAt: string;
  revokedAt?: string | null;
  roles: { id: string; name: string }[];
}

/** Member list (GET /platform/access/members): paged/searchable, roles +
 *  account flags composed server-side. Needs access.assignments.read AND
 *  identity.users.read. */
export async function listPlatformMembers(
  params: { search?: string; page?: number; pageSize?: number } = {},
): Promise<Page<PlatformMemberListItem>> {
  return list<PlatformMemberListItem>(
    await apiRequest<unknown>(
      `/platform/access/members${qs({ search: params.search, page: params.page ?? 1, pageSize: params.pageSize ?? PAGE_SIZE })}`,
      { auth: "platform" },
    ),
  );
}

export interface CreatePlatformStaffResult {
  user: {
    userId: string;
    displayName?: string | null;
    email?: string | null;
    mobile?: string | null;
    isActive: boolean;
    emailConfirmed: boolean;
    mfaEnrolled: boolean;
    mustChangePassword: boolean;
    isPlatformMember: boolean;
  };
  roles: { id: string; name: string }[];
  createdAccount: boolean;
  nextSteps: {
    emailVerificationRequired: boolean;
    verificationEmailSent: boolean;
    mustChangePassword: boolean;
    mfaEnrolled: boolean;
    messages: string[];
  };
}

/** One orchestrated staff create (POST /platform/staff): account +
 *  membership + roles + verification mail. Needs identity.users.create
 *  AND platform.members.manage AND access.assignments.manage; at least
 *  one role, subset of the caller's own permissions. Re-sending the
 *  same email rolls a partial setup forward instead of failing. */
export function createPlatformStaff(body: {
  email: string;
  mobile: string;
  displayName?: string;
  password: string;
  roleIds: string[];
}) {
  return apiRequest<CreatePlatformStaffResult>("/platform/staff", {
    auth: "platform",
    body,
  });
}

export function addMember(userId: string) {
  return apiRequest<unknown>("/platform/access/members", { auth: "platform", body: { userId } });
}

/** P-20: a non-member answers 404 {userId, isMember:false} — that is an
 *  answer, not an error. Resolve it to isMember:false. */
export async function getMember(userId: string): Promise<{ userId: string; isMember: boolean }> {
  try {
    return await apiRequest<{ userId: string; isMember: boolean }>(`/platform/access/members/${userId}`, {
      auth: "platform",
    });
  } catch (err) {
    const status = (err as { status?: number })?.status;
    if (status === 404) return { userId, isMember: false };
    throw err;
  }
}

export function removeMember(userId: string) {
  return apiRequest<unknown>(`/platform/access/members/${userId}`, { auth: "platform", method: "DELETE" });
}

// ---------------------------------------------------------------------------
// Platform users
// ---------------------------------------------------------------------------

export interface ListUsersParams { search?: string; isActive?: boolean; page?: number; pageSize?: number }

export async function listUsers(params: ListUsersParams = {}): Promise<Page<PlatformUserDto>> {
  return list<PlatformUserDto>(
    await apiRequest<unknown>(
      `/platform/users${qs({ search: params.search, isActive: params.isActive, page: params.page ?? 1, pageSize: params.pageSize ?? PAGE_SIZE })}`,
      { auth: "platform" },
    ),
  );
}

export function getUser(id: string) {
  return apiRequest<PlatformUserDto>(`/platform/users/${id}`, { auth: "platform" });
}

/** CreateUserRequest {email, password, mobile, displayName?, isActive}. */
export function createUser(body: { email: string; password: string; mobile: string; displayName?: string }) {
  return apiRequest<PlatformUserDto>("/platform/users", { auth: "platform", body: { ...body, isActive: true } });
}

/** UpdateUserRequest: email is immutable (never send it); all fields optional.
 *  A password here is an admin reset — it ends all the user's sessions. */
export function updateUser(id: string, body: { mobile?: string; displayName?: string; isActive?: boolean; password?: string }) {
  return apiRequest<PlatformUserDto>(`/platform/users/${id}`, { auth: "platform", method: "PUT", body });
}

export function deleteUser(id: string) {
  return apiRequest<unknown>(`/platform/users/${id}`, { auth: "platform", method: "DELETE" });
}

/** P-18: pending self-service account-deletion requests + execution. */
export async function listDeletionRequests(): Promise<AccountDeletionRequestDto[]> {
  const raw = await apiRequest<unknown>("/platform/users/deletion-requests", { auth: "platform" });
  return Array.isArray(raw) ? (raw as AccountDeletionRequestDto[]) : list<AccountDeletionRequestDto>(raw).items;
}

export function executeDeletion(userId: string) {
  return apiRequest<unknown>(`/platform/users/${userId}/deletion/execute`, { auth: "platform", body: {} });
}

export function resetUserMfa(id: string) {
  return apiRequest<unknown>(`/platform/users/${id}/mfa/reset`, { auth: "platform", body: {} });
}

/** P-11: the endpoint returns a bare JSON string (the token itself). */
export function userMfaEnrollmentToken(id: string) {
  return apiRequest<string>(`/platform/users/${id}/mfa/enrollment-token`, { auth: "platform", body: {} });
}

// ---------------------------------------------------------------------------
// Custom domains oversight (read-only; B8 paged StorePage)
// ---------------------------------------------------------------------------

export async function listPlatformDomains(page = 1, pageSize = PAGE_SIZE): Promise<Page<PlatformDomainDto>> {
  return list<PlatformDomainDto>(
    await apiRequest<unknown>(`/platform/domains${qs({ page, pageSize })}`, { auth: "platform" }),
  );
}

/** Every domain (paged through) — search must cover all, not page 1. */
export function listAllPlatformDomains(): Promise<Page<PlatformDomainDto>> {
  return allPages((page) => listPlatformDomains(page, PAGE_SIZE));
}

// ---------------------------------------------------------------------------
// Operations + data erasure
// ---------------------------------------------------------------------------

export function getOperationsHealth() {
  return apiRequest<OperationsHealth>("/platform/operations/health", { auth: "platform" });
}

/** P-17: anonymises customer-identifying fields; orders/financials stay. */
export function eraseTenantOrders(body: { tenantId: string; reason?: string }) {
  return apiRequest<ErasureResultDto>("/platform/orders/data-erasure", {
    auth: "platform",
    body: { ...body, confirmIrreversible: true },
  });
}
