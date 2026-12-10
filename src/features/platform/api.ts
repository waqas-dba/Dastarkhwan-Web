/**
 * Platform portal API (staff only). Every call goes through apiRequest with
 * auth:'platform' so the in-memory PlatformBearer token is attached. Platform
 * routes answer ONLY on the configured platform host.
 *
 * DTOs are deliberately defensive: index-signature tolerance everywhere, list
 * responses normalized with toPage (array or {items,...} both accepted), and
 * enum-ish fields kept as `unknown` for the UI to normalize with enumName.
 */
import { apiRequest } from "@/lib/api/client";
import { toPage, type Page } from "@/lib/utils";
import {
  createFeatureBody,
  createPlanBody,
  updateDraftBody,
  type FeatureDto,
  type PlanDto,
  type PlanVersionDto,
} from "./planContract";

export type Dict = Record<string, unknown>;

export interface PlatformLoginResult {
  accessToken?: string;
  expiresAt?: string;
  enrollmentUri?: string;
  [key: string]: unknown;
}

export interface TenantDto {
  id: string;
  name?: string;
  status?: unknown;
  slug?: string;
  ownerEmail?: string;
  ownerName?: string;
  createdAtUtc?: string;
  [key: string]: unknown;
}

export type { FeatureDto, PlanDto, PlanVersionDto } from "./planContract";

export interface TenantSubscriptionDto {
  tenantId?: string;
  tenantName?: string;
  planName?: string;
  status?: unknown;
  currentPeriodEndsAtUtc?: string;
  [key: string]: unknown;
}

export interface InvoiceDto {
  id: string;
  amount?: number;
  currency?: string;
  status?: unknown;
  periodStartUtc?: string;
  periodEndUtc?: string;
  issuedAtUtc?: string;
  dueAtUtc?: string;
  [key: string]: unknown;
}

export interface PaymentDto {
  id: string;
  tenantId?: string;
  tenantName?: string;
  invoiceId?: string;
  amount?: number;
  currency?: string;
  method?: unknown;
  reference?: string;
  status?: unknown;
  submittedAtUtc?: string;
  [key: string]: unknown;
}

export interface DueDto {
  tenantId?: string;
  tenantName?: string;
  invoiceId?: string;
  amount?: number;
  amountDue?: number;
  currency?: string;
  dueAtUtc?: string;
  daysOverdue?: number;
  /** Backend-provided wa.me link to the owner's mobile (DuePaymentDto.
   *  OwnerWhatsAppUrl) — the admin presses send personally. */
  ownerWhatsAppUrl?: string | null;
  [key: string]: unknown;
}

export interface PaymentInstructionDto {
  id?: string;
  method?: unknown;
  methodName?: string;
  accountTitle?: string;
  accountNumber?: string;
  instructions?: string;
  isActive?: boolean;
  active?: boolean;
  [key: string]: unknown;
}

export interface RoleDto {
  id: string;
  name?: string;
  description?: string;
  permissions?: string[];
  permissionNames?: string[];
  [key: string]: unknown;
}

export interface PlatformUserDto {
  id: string;
  email?: string;
  displayName?: string;
  name?: string;
  isPlatformMember?: boolean;
  mfaEnabled?: boolean;
  [key: string]: unknown;
}

export interface AuditEntryDto {
  id?: string;
  action?: string;
  actor?: string;
  actorEmail?: string;
  tenantId?: string;
  detail?: string;
  createdAtUtc?: string;
  occurredAtUtc?: string;
  [key: string]: unknown;
}

function list<T>(raw: unknown): Page<T> {
  return toPage<T>(raw);
}

/** Some platform GETs return a single object OR a one-element list. */
function one<T>(raw: unknown): T | null {
  if (Array.isArray(raw)) return (raw[0] as T) ?? null;
  return (raw as T) ?? null;
}

// ---------------------------------------------------------------------------
// Auth
// ---------------------------------------------------------------------------

export function platformLogin(body: { email: string; password: string; code?: string }) {
  return apiRequest<PlatformLoginResult>("/platform/auth/login", { auth: "platform", body });
}

export function platformMfaSetup(body: { email: string; password: string }) {
  return apiRequest<PlatformLoginResult>("/platform/auth/mfa/setup", { auth: "platform", body });
}

export function platformMfaConfirm(body: { email: string; password: string; code: string }) {
  return apiRequest<PlatformLoginResult>("/platform/auth/mfa/confirm", { auth: "platform", body });
}

export function platformLogout() {
  return apiRequest<void>("/platform/auth/logout", { auth: "platform", body: {} });
}

// ---------------------------------------------------------------------------
// Tenants + support reads
// ---------------------------------------------------------------------------

export async function listTenants(): Promise<Page<TenantDto>> {
  return list<TenantDto>(await apiRequest<unknown>("/platform/tenants", { auth: "platform" }));
}

export function getTenant(id: string) {
  return apiRequest<Dict>(`/platform/tenants/${id}`, { auth: "platform" });
}

export async function getTenantStore(id: string): Promise<Dict | null> {
  return one<Dict>(await apiRequest<unknown>(`/platform/tenants/${id}/store`, { auth: "platform" }));
}

export async function getTenantOrders(id: string): Promise<Page<Dict>> {
  return list<Dict>(await apiRequest<unknown>(`/platform/tenants/${id}/orders`, { auth: "platform" }));
}

export function getTenantOrder(id: string, orderId: string) {
  return apiRequest<Dict>(`/platform/tenants/${id}/orders/${orderId}`, { auth: "platform" });
}

export type TenantLifecycleAction = "activate" | "suspend" | "archive" | "restore";

export function tenantLifecycle(id: string, action: TenantLifecycleAction) {
  return apiRequest<unknown>(`/platform/tenants/${id}/${action}`, { auth: "platform", body: {} });
}

// ---------------------------------------------------------------------------
// Subscription plans — bodies mirror the backend contract (planContract.ts)
// ---------------------------------------------------------------------------

export async function listPlans(): Promise<Page<PlanDto>> {
  return list<PlanDto>(
    await apiRequest<unknown>("/platform/subscriptions/plans?page=1&pageSize=100", { auth: "platform" }),
  );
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

/** POST with no body: copies the newest version into a new draft. */
export function createPlanDraft(planId: string) {
  return apiRequest<PlanDto>(`/platform/subscriptions/plans/${planId}/draft`, {
    auth: "platform",
    body: {},
  });
}

/** PUT replaces the plan's existing draft wholesale (entitlements included). */
export function updatePlanDraft(planId: string, body: ReturnType<typeof updateDraftBody>) {
  return apiRequest<PlanDto>(`/platform/subscriptions/plans/${planId}/draft`, {
    auth: "platform",
    method: "PUT",
    body,
  });
}

/** Publish requires an effective date (not in the past) — never an empty body. */
export function publishPlan(planId: string, effectiveAtUtc: string) {
  return apiRequest<PlanDto>(`/platform/subscriptions/plans/${planId}/publish`, {
    auth: "platform",
    body: { effectiveAtUtc },
  });
}

/** Backend accepts only Inactive / Archived here. */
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

export async function listFeatures(): Promise<Page<FeatureDto>> {
  return list<FeatureDto>(
    await apiRequest<unknown>("/platform/subscriptions/features?page=1&pageSize=100", { auth: "platform" }),
  );
}

export function createFeature(body: ReturnType<typeof createFeatureBody>) {
  return apiRequest<FeatureDto>("/platform/subscriptions/features", { auth: "platform", body });
}

/** `active` binds from the query string on the backend — not the body. */
export function setFeatureActive(key: string, active: boolean) {
  return apiRequest<FeatureDto>(
    `/platform/subscriptions/features/${encodeURIComponent(key)}/active?active=${active}`,
    { auth: "platform", method: "PUT", body: {} },
  );
}

// ---------------------------------------------------------------------------
// Tenant subscriptions
// ---------------------------------------------------------------------------

export async function listTenantSubscriptions(): Promise<Page<TenantSubscriptionDto>> {
  return list<TenantSubscriptionDto>(
    await apiRequest<unknown>("/platform/subscriptions/", { auth: "platform" }),
  );
}

export async function getTenantInvoices(tenantId: string): Promise<Page<InvoiceDto>> {
  return list<InvoiceDto>(
    await apiRequest<unknown>(`/platform/subscriptions/${tenantId}/invoices`, { auth: "platform" }),
  );
}

/**
 * Verified contract (AssignSubscriptionRequest): { tenantId, planVersionId,
 * billingCycle (0=Monthly, 1=Annual), agreedPrice?, reason?, overrides? }.
 * The form's planId/currency fields are dropped here; billingCycle defaults
 * to Monthly (0).
 */
export function assignPlan(tenantId: string, body: Dict) {
  const { planVersionId, agreedPrice } = body;
  return apiRequest<unknown>(`/platform/subscriptions/${tenantId}/assign`, {
    auth: "platform",
    body: { tenantId, planVersionId, billingCycle: 0, agreedPrice },
  });
}

/** Verified contract: PUT body { overrides: [EntitlementInput], reason }. */
export interface EntitlementOverride {
  featureKey: string;
  booleanValue?: boolean | null;
  numericValue?: number | null;
  unlimited?: boolean;
}

export function setOverrides(tenantId: string, entitlements: EntitlementOverride[]) {
  return apiRequest<unknown>(`/platform/subscriptions/${tenantId}/overrides`, {
    auth: "platform",
    method: "PUT",
    body: { overrides: entitlements, reason: null },
  });
}

export type SubscriptionAction = "suspend" | "reactivate" | "extend-trial" | "grace-extension";

export function subscriptionAction(tenantId: string, action: SubscriptionAction, body: Dict = {}) {
  return apiRequest<unknown>(`/platform/subscriptions/${tenantId}/${action}`, { auth: "platform", body });
}

// ---------------------------------------------------------------------------
// Payments: review queue, dues, cash recording, instructions
// ---------------------------------------------------------------------------

export async function listPendingPayments(): Promise<Page<PaymentDto>> {
  return list<PaymentDto>(
    await apiRequest<unknown>("/platform/subscriptions/payments/pending", { auth: "platform" }),
  );
}

export async function listDues(): Promise<Page<DueDto>> {
  return list<DueDto>(await apiRequest<unknown>("/platform/subscriptions/payments/due", { auth: "platform" }));
}

export function verifyPayment(paymentId: string, reason?: string) {
  return apiRequest<unknown>(`/platform/subscriptions/payments/${paymentId}/verify`, {
    auth: "platform",
    body: { reason: reason ?? "" },
  });
}

export function rejectPayment(paymentId: string, reason: string) {
  return apiRequest<unknown>(`/platform/subscriptions/payments/${paymentId}/reject`, {
    auth: "platform",
    body: { reason },
  });
}

export function recordCashPayment(
  tenantId: string,
  body: { invoiceId: string; amount: number; paidAtUtc: string; reference?: string; idempotencyKey: string },
) {
  return apiRequest<unknown>(`/platform/subscriptions/${tenantId}/payments/record-cash`, {
    auth: "platform",
    body,
  });
}

export async function getPaymentInstructions(): Promise<PaymentInstructionDto[]> {
  const page = list<PaymentInstructionDto>(
    await apiRequest<unknown>("/platform/subscriptions/payment-instructions", { auth: "platform" }),
  );
  return page.items;
}

/**
 * ASSUMPTION (instructions PUT shape): sends the full edited list as
 * { instructions: [...] } when the GET returned a list, mirroring the GET shape.
 */
export function updatePaymentInstructions(instructions: PaymentInstructionDto[]) {
  return apiRequest<unknown>("/platform/subscriptions/payment-instructions", {
    auth: "platform",
    method: "PUT",
    body: { instructions },
  });
}

export async function listSubscriptionAudit(): Promise<Page<AuditEntryDto>> {
  return list<AuditEntryDto>(await apiRequest<unknown>("/platform/subscriptions/audit", { auth: "platform" }));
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
    return String(d.name ?? d.permissionName ?? d.key ?? "");
  }).filter(Boolean);
}

export async function listRoles(): Promise<Page<RoleDto>> {
  return list<RoleDto>(await apiRequest<unknown>("/platform/access/roles", { auth: "platform" }));
}

export function createRole(body: { name: string; description?: string }) {
  return apiRequest<RoleDto>("/platform/access/roles", { auth: "platform", body });
}

export function updateRole(id: string, body: { name: string; description?: string }) {
  return apiRequest<unknown>(`/platform/access/roles/${id}`, { auth: "platform", method: "PUT", body });
}

export function deleteRole(id: string) {
  return apiRequest<unknown>(`/platform/access/roles/${id}`, { auth: "platform", method: "DELETE" });
}

/** Verified contract (SetAccessRolePermissionsRequest): { permissions: [...] }. */
export function setRolePermissions(id: string, permissionNames: string[]) {
  return apiRequest<unknown>(`/platform/access/roles/${id}/permissions`, {
    auth: "platform",
    method: "PUT",
    body: { permissions: permissionNames },
  });
}

export async function listAccessAudit(): Promise<Page<AuditEntryDto>> {
  return list<AuditEntryDto>(await apiRequest<unknown>("/platform/access/audit", { auth: "platform" }));
}

export async function getUserRoles(userId: string): Promise<string[]> {
  const raw = await apiRequest<unknown>(`/platform/access/users/${userId}/roles`, { auth: "platform" });
  const page = list<unknown>(raw);
  return page.items.map((r) => {
    if (typeof r === "string") return r;
    const d = (r ?? {}) as Dict;
    return String(d.roleId ?? d.id ?? d.name ?? "");
  }).filter(Boolean);
}

/** ASSUMPTION: user roles are replaced with { roleIds: [...] }. */
export function setUserRoles(userId: string, roleIds: string[]) {
  return apiRequest<unknown>(`/platform/access/users/${userId}/roles`, {
    auth: "platform",
    method: "PUT",
    body: { roleIds },
  });
}

/** ASSUMPTION (members body): membership is granted by user id: { userId }. */
export function addMember(userId: string) {
  return apiRequest<unknown>("/platform/access/members", { auth: "platform", body: { userId } });
}

export function getMember(userId: string) {
  return apiRequest<Dict>(`/platform/access/members/${userId}`, { auth: "platform" });
}

export function removeMember(userId: string) {
  return apiRequest<unknown>(`/platform/access/members/${userId}`, { auth: "platform", method: "DELETE" });
}

// ---------------------------------------------------------------------------
// Platform users
// ---------------------------------------------------------------------------

export async function listUsers(): Promise<Page<PlatformUserDto>> {
  return list<PlatformUserDto>(await apiRequest<unknown>("/platform/users", { auth: "platform" }));
}

export function getUser(id: string) {
  return apiRequest<PlatformUserDto>(`/platform/users/${id}`, { auth: "platform" });
}

export function resetUserMfa(id: string) {
  return apiRequest<unknown>(`/platform/users/${id}/mfa/reset`, { auth: "platform", body: {} });
}

export function userMfaEnrollmentToken(id: string) {
  return apiRequest<Dict>(`/platform/users/${id}/mfa/enrollment-token`, { auth: "platform", body: {} });
}

// ---------------------------------------------------------------------------
// Custom domains oversight (Phase 8, read-only)
// ---------------------------------------------------------------------------

export async function listPlatformDomains(): Promise<Page<Dict>> {
  return list<Dict>(await apiRequest<unknown>("/platform/domains", { auth: "platform" }));
}

// ---------------------------------------------------------------------------
// Operations + data erasure
// ---------------------------------------------------------------------------

export function getOperationsHealth() {
  return apiRequest<Dict>("/platform/operations/health", { auth: "platform" });
}

/** DANGER: irreversible erasure of a tenant's order data. Typed confirmation in UI.
 *  Verified contract (EraseTenantCustomerDataRequest): { tenantId, confirmIrreversible, reason }. */
export function eraseTenantOrders(body: { tenantId: string; reason?: string }) {
  return apiRequest<unknown>("/platform/orders/data-erasure", {
    auth: "platform",
    body: { ...body, confirmIrreversible: true },
  });
}
