/**
 * Platform portal API (staff only). Every call goes through apiRequest with
 * auth:'platform'. DTOs mirror the backend records field-for-field
 * (audit 06) — no guessed fallback fields: a field the backend does not
 * send is not declared here, so pages cannot render it as "—".
 * Enums arrive as numbers (no global string-enum converter); TenantDto.Status
 * is the exception and arrives as a string.
 */
import { apiRequest, logoutSession, refreshPlatformSession } from "@/lib/api/client";
import { ApiProblem } from "@/lib/api/problem";
import {
  getPlatformSession,
  setPlatformMustChangePassword,
  setPlatformToken,
} from "@/lib/auth/session";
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
import type { LaunchReadinessDto } from "./launchReadiness";

export type Dict = Record<string, unknown>;
export type { FeatureDto, PlanDto, PlanVersionDto, EntitlementInput, KnownEntitlementKeyDto } from "./planContract";
export type { OperationsHealth } from "./contract";
export type { LaunchCheck, LaunchReadinessDto } from "./launchReadiness";

export interface PlatformLoginResult {
  accessToken?: string;
  /** One-time password still set: no platform session until changed
   *  through the tenant change-password flow (REV-C-06). */
  mustChangePassword?: boolean;
  expiresAt?: string;
  accessTokenExpiresAt?: string;
  enrollmentUri?: string;
  /** MFA enrollment-begin ONLY (setup / setup-with-token): the base32
   *  TOTP secret as an explicit manual-entry key, so the setup screen
   *  shows/copies it without parsing the secret back out of
   *  enrollmentUri. Null/absent on every other response (login,
   *  refresh, confirm). Same one-time disclosure as enrollmentUri:
   *  hold in memory for the setup screen only — never log or store. */
  manualEntryKey?: string | null;
  [key: string]: unknown;
}

/** TenantDto. Status is a string on the wire. B9 (UX-048): the platform
 *  list enriches storeSlug/owner/planName server-side; null/absent on
 *  other surfaces and when the tenant has none (or the caller's role
 *  cannot read the plan leg) — render an honest dash, never a guess. */
export interface TenantDto {
  id: string;
  name: string;
  status: string;
  statusReason?: string | null;
  createdAt: string;
  updatedAt?: string | null;
  statusChangedAt?: string;
  storeSlug?: string | null;
  ownerDisplayName?: string | null;
  ownerEmail?: string | null;
  planName?: string | null;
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
  /** J-08: plain-words entitlement-loss warnings, populated only on
   *  the scheduling/override response that caused the loss. */
  planChangeWarnings?: string[] | null;
  /** Plan-change 2027-01-01 exact SubscriptionSummaryDto facts
   *  (BE 38b808b). Present on the platform list projection too
   *  (impact is single-summary only, null on lists). */
  pendingPlanId?: string | null;
  pendingChangeDirection?: string | null;
  pendingChangePrice?: number | null;
  pendingChangeCurrentPrice?: number | null;
  pendingChangeNewPrice?: number | null;
  pendingChangeDaysLeft?: number | null;
  pendingChangeDaysInPeriod?: number | null;
  pendingChangeAmountDue?: number | null;
  pendingChangeAmountPaid?: number | null;
  pendingChangeAmountOutstanding?: number | null;
  /** Nothing outstanding (zero-due / fully verified unapplied):
   *  Accept plan change is the act that starts the new plan. */
  pendingChangeAwaitingAdminAcceptance?: boolean;
  pendingChangeImpact?: PlanChangeImpactDto[] | null;
  pendingChangeCalculation?: Record<string, unknown> | null;
  planChangeCalculation?: Record<string, unknown> | null;
  pendingChangeBalance?: number | null;
  [key: string]: unknown;
}

/** PlanChangeImpactDto — exact BE field names. */
export interface PlanChangeImpactDto {
  featureKey: string;
  label: string;
  currentUsage?: number | null;
  newLimit?: number | null;
  unlimited: boolean;
  overLimit: boolean;
}

/** J-09 explicit private agreement (Commercial Terms). Enums numeric:
 *  billingCycle 0=Monthly 1=Annual; renewalBehaviour 0=KeepAgreedPrice
 *  1=FollowCatalogue; status 0=Active 1=Ended 2=Superseded. */
export interface SubscriptionAgreementDto {
  id: string;
  tenantId: string;
  subscriptionId: string;
  planId: string;
  planVersionId: string;
  agreedPrice: number;
  currency: string;
  billingCycle: number | string;
  terms: string;
  validFromUtc: string;
  validUntilUtc?: string | null;
  renewalBehaviour: number | string;
  status: number | string;
  createdBy?: string | null;
  createdAtUtc: string;
  endedAtUtc?: string | null;
  endReason?: string | null;
}

export interface RecordAgreementBody {
  /** Null keeps the subscription's current price. */
  agreedPrice: number | null;
  terms: string;
  reason: string;
  validFromUtc?: string | null;
  validUntilUtc?: string | null;
  /** 0 = keep agreed price at renewal, 1 = follow catalogue price. */
  renewalBehaviour: 0 | 1;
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
  lines: {
    description: string; quantity: number; unitPrice: number; amount: number;
    /** BILL-07: Subscription | Commission; statement link on commission lines. */
    lineKind?: string;
    commissionStatementId?: string | null;
  }[];
  /** BILL-07: Initial | Renewal | PlanChange | Commission. Null/absent
   *  only on older payloads — render no purpose label then, never guess. */
  purpose?: string | null;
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
  /** MVP-05 pending-queue truth: subscription status, invoice
   *  total/still-owed, and the named next step when approval cannot
   *  settle yet (partial/overpayment, suspended subscription). */
  subscriptionStatus?: number | string | null;
  invoiceTotal?: number | null;
  invoiceOutstanding?: number | null;
  nextStep?: string | null;
  /** BILL-07: the invoice's purpose (Commission = commission bill). */
  purpose?: string | null;
  /** Pay Bill: who sent the money (null on legacy/cash rows). */
  senderName?: string | null;
  senderMobile?: string | null;
  submissionReference?: string | null;
  verifiedAtUtc?: string | null;
  verifiedByName?: string | null;
  verificationReason?: string | null;
  /** Plan-change queue truth (2027-01-01), defensive aliases:
   *  from-plan → to-plan, difference due / paid / balance. */
  currentPlanName?: string | null;
  fromPlanName?: string | null;
  pendingPlanName?: string | null;
  targetPlanName?: string | null;
  toPlanName?: string | null;
  planChangeDirection?: string | null;
  amountDue?: number | null;
  amountPaid?: number | null;
  paidAmount?: number | null;
  balance?: number | null;
  balanceDue?: number | null;
  planChangeCalculation?: Record<string, unknown> | null;
  [key: string]: unknown;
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
  /** B9: plain actor name composed server-side; null = short-id fallback. */
  actorName?: string | null;
  tenantName?: string | null;
  reason?: string | null;
  occurredAtUtc: string;
}

export interface AccessAuditDto {
  id: string;
  action: string;
  actorUserId?: string | null;
  /** B9: plain actor name when the host resolves it; null = short id. */
  actorName?: string | null;
  actorType: string;
  actorSource?: string | null;
  details?: string | null;
  occurredAt: string;
}

/** IdentityAuditEntryDto (B9 typed; was rendered defensively as Dict). */
export interface IdentityAuditDto {
  id: string;
  eventType: string;
  userId?: string | null;
  userDisplayName?: string | null;
  userEmail?: string | null;
  actorDisplayName?: string | null;
  detail?: string | null;
  occurredAtUtc: string;
}

/** PlatformStoreDomainDto (P-14). Status: 0 Pending, 1 Verified, 2 Active. */
export interface PlatformDomainDto {
  id: string;
  tenantId: string;
  tenantName?: string | null;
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

export async function platformMfaSetup(body: { email: string; password: string; captchaToken?: string; rememberMe: boolean }) {
  // Setup requires an already signed-in platform session for the same
  // user, but /platform/auth/mfa/* is a credential path: the client's
  // 401 → refresh → retry deliberately never runs there (replaying a
  // credential attempt would re-spend captcha/password proof). So an
  // access token that expired (10 min) while this page sat open would
  // strand setup behind a generic refusal despite a live refresh
  // cookie. Refresh FIRST — once, before the single setup attempt —
  // when the in-memory token is expired or its expiry is unknown.
  // A transient refresh failure does not block the attempt (the old
  // token may yet be accepted), but a definitive refusal clears the
  // session — then setup cannot succeed, so do not spend the
  // single-use captcha/password proof on a doomed attempt. No token
  // at all: nothing to refresh here (the
  // login page's mount probe already tried the cookie).
  const session = getPlatformSession();
  if (session?.accessToken) {
    const expiresAt = session.accessTokenExpiresAt
      ? new Date(session.accessTokenExpiresAt).getTime()
      : Number.NaN;
    if (!Number.isFinite(expiresAt) || expiresAt <= Date.now() + 30_000) {
      const refreshed = await refreshPlatformSession().catch(() => false);
      if (!refreshed && !getPlatformSession()?.accessToken) {
        // Client-only code (catalogue: lib/api/problem.ts) — the
        // backend never emits auth.session_expired; its real 401s are
        // auth.not_authenticated / auth.invalid_refresh_token. This
        // one is synthesised here after a definitive refresh refusal.
        throw new ApiProblem(401, "auth.session_expired", "Your platform session has ended. Sign in again, then start authenticator setup.");
      }
    }
  }
  return apiRequest<PlatformLoginResult>("/platform/auth/mfa/setup", { auth: "platform", body });
}

export function platformMfaConfirm(body: { email: string; password: string; code: string; captchaToken?: string; rememberMe: boolean }) {
  return apiRequest<PlatformLoginResult>("/platform/auth/mfa/confirm", { auth: "platform", body });
}

/** Redeem an admin-issued enrollment token (wrapped auth body). */
export function platformMfaSetupWithToken(body: {
  email: string; password: string; captchaToken?: string; rememberMe: boolean; enrollmentToken: string;
}) {
  return apiRequest<PlatformLoginResult>("/platform/auth/mfa/setup-with-token", {
    auth: "platform",
    body: {
      auth: { email: body.email, password: body.password, captchaToken: body.captchaToken, rememberMe: body.rememberMe },
      enrollmentToken: body.enrollmentToken,
    },
  });
}

export interface PlatformCaptchaConfig {
  enabled: boolean;
  mode: string;
  provider?: string | null;
  siteKey?: string | null;
  /** Client-only: config could not be read — NOT the same as the
   *  server answering enabled:false (final auth review 2026-12-23). */
  unavailable?: boolean;
}

function asCaptchaConfig(raw: unknown): PlatformCaptchaConfig | null {
  if (!raw || typeof raw !== "object") return null;
  const d = raw as Dict;
  if (typeof d.enabled !== "boolean") return null;
  return {
    enabled: d.enabled,
    mode: typeof d.mode === "string" ? d.mode : d.enabled ? "always" : "off",
    provider: typeof d.provider === "string" ? d.provider : null,
    siteKey: typeof d.siteKey === "string" ? d.siteKey : null,
  };
}

/**
 * Captcha config for platform sign-in, defensively across backend
 * generations: try the platform-plane endpoint first
 * (GET /platform/auth/captcha-config); if it is absent or answers an
 * unusable shape, fall back to the tenant-plane config
 * (GET /identity/auth/captcha-config), which is where the config lived
 * before. A platform answer that parses is authoritative — including
 * enabled:false — and never falls through. Both failing = no widget;
 * the server still enforces its gate and says so on submit.
 */
const CAPTCHA_UNAVAILABLE: PlatformCaptchaConfig = {
  enabled: false,
  mode: "off",
  provider: null,
  siteKey: null,
  unavailable: true,
};
/** Failure cooldown + shared in-flight (owner console 2026-12-19):
 *  backend down must not mean two refused captcha-config requests
 *  per login mount. A network failure (status 0) also skips the
 *  tenant-plane fallback — the same dead server cannot answer it;
 *  fallback is only for an HTTP answer (older backend, no endpoint). */
const PLATFORM_CAPTCHA_FAILURE_COOLDOWN_MS = 30_000;
let platformCaptchaFailedAt = 0;
let platformCaptchaInFlight: Promise<PlatformCaptchaConfig> | null = null;

/** Test seam: forget the failure cooldown / in-flight share. */
export function resetPlatformCaptchaConfigCache(): void {
  platformCaptchaFailedAt = 0;
  platformCaptchaInFlight = null;
}

export function getPlatformCaptchaConfig(): Promise<PlatformCaptchaConfig> {
  if (
    platformCaptchaFailedAt &&
    Date.now() - platformCaptchaFailedAt < PLATFORM_CAPTCHA_FAILURE_COOLDOWN_MS
  )
    return Promise.resolve(CAPTCHA_UNAVAILABLE);
  platformCaptchaInFlight ??= loadPlatformCaptchaConfig().finally(() => {
    platformCaptchaInFlight = null;
  });
  return platformCaptchaInFlight;
}

async function loadPlatformCaptchaConfig(): Promise<PlatformCaptchaConfig> {
  try {
    const platform = asCaptchaConfig(
      await apiRequest<unknown>("/platform/auth/captcha-config", { auth: "none" }),
    );
    if (platform) {
      platformCaptchaFailedAt = 0;
      return platform;
    }
  } catch (e) {
    if (e instanceof ApiProblem && e.status === 0) {
      platformCaptchaFailedAt = Date.now();
      return CAPTCHA_UNAVAILABLE;
    }
    // Older backend without the platform endpoint — fall through.
  }
  try {
    const tenant = asCaptchaConfig(
      await apiRequest<unknown>("/identity/auth/captcha-config", { auth: "none" }),
    );
    if (tenant) {
      platformCaptchaFailedAt = 0;
      return tenant;
    }
  } catch {
    // Config unreadable either way.
  }
  platformCaptchaFailedAt = Date.now();
  return CAPTCHA_UNAVAILABLE;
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

/** Signed-in platform member's own profile (display name is the only
 *  self-editable field; email/mobile are read-only). */
export function getPlatformMe() {
  return apiRequest<PlatformUserDto>("/platform/auth/me", { auth: "platform" });
}

export function updatePlatformProfile(displayName: string) {
  return apiRequest<PlatformUserDto>("/platform/auth/me/profile", {
    auth: "platform",
    method: "PUT",
    body: { displayName: displayName.trim() },
  });
}

/** Platform notifications read state (owner 2027-01-01): server
 *  truth per platform user, so read marks follow the person across
 *  devices. Keys are the notification keys the bell derives
 *  (notif:payment:{id} / notif:plan:{tenantId}). */
export interface PlatformNotificationReadState {
  readKeys: string[];
}

export async function getPlatformNotificationReadState(): Promise<PlatformNotificationReadState> {
  const raw = await apiRequest<Partial<PlatformNotificationReadState> | null>(
    "/platform/notifications/read-state",
    { auth: "platform" },
  );
  return {
    readKeys: Array.isArray(raw?.readKeys)
      ? raw.readKeys.filter((k): k is string => typeof k === "string")
      : [],
  };
}

export function markPlatformNotificationRead(key: string) {
  return apiRequest<unknown>("/platform/notifications/read", {
    auth: "platform",
    method: "POST",
    body: { key },
  });
}

export function markAllPlatformNotificationsRead(keys: string[]) {
  return apiRequest<unknown>("/platform/notifications/read-all", {
    auth: "platform",
    method: "POST",
    body: { keys },
  });
}

/** Platform logout: cookie-based, generation-invalidating, retried
 *  once on transient failure, local sign-out always. Returns whether
 *  the server confirmed — false must be surfaced and leaves the
 *  pending-logout marker so a reload retries instead of resurrecting. */
export async function platformLogout(): Promise<boolean> {
  // Shared-device safety: this phone stops getting platform alerts
  // regardless of who signs in next. Best-effort + time-boxed (D-02):
  // a failed/hung push chunk must never block platform sign-out.
  try {
    await (await import("@/lib/push/deregisterForSignOut")).deregisterPushBestEffort("platform");
  } catch {
    /* D-02: never block platform sign-out on push */
  }
  return logoutSession("platform");
}

// ---------------------------------------------------------------------------
// Tenants + support reads
// ---------------------------------------------------------------------------

export interface ListTenantsParams {
  search?: string; status?: string; page?: number; pageSize?: number;
  /** B9 server sort: "name" | "joined" | "status" (+ desc). */
  sort?: string; desc?: boolean;
}

export async function listTenants(params: ListTenantsParams = {}): Promise<Page<TenantDto>> {
  return list<TenantDto>(
    await apiRequest<unknown>(
      `/platform/tenants${qs({ search: params.search, status: params.status, page: params.page ?? 1, pageSize: params.pageSize ?? PAGE_SIZE, sort: params.sort, desc: params.desc ? true : undefined })}`,
      { auth: "platform" },
    ),
  );
}

/** P-18: CreateTenantRequest {name, activateImmediately, ownerUserId?}. */
export function createTenant(body: { name: string; activateImmediately: boolean; ownerUserId?: string }) {
  return apiRequest<TenantDto>("/platform/tenants", { auth: "platform", body });
}

export function getTenant(id: string) {
  return apiRequest<TenantDetailDto>(`/platform/tenants/${id}`, { auth: "platform" });
}

/** One server page of a tenant's orders (support read). The caller pages
 *  with the returned totalCount — never a silent first-20 cap. */
export async function getTenantOrders(id: string, page = 1, pageSize = 20): Promise<Page<Dict>> {
  return list<Dict>(
    await apiRequest<unknown>(`/platform/tenants/${id}/orders?page=${page}&pageSize=${pageSize}`, { auth: "platform" }),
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

/**
 * P-18: only an Archived tenant can be deleted (backend enforces). The
 * optional {reason} body mirrors suspend/archive's ChangeTenantStatusRequest
 * (trimmed, ≤500 backend-side) and is recorded in the audit detail.
 */
export function deleteTenant(id: string, reason?: string) {
  return apiRequest<unknown>(`/platform/tenants/${id}`, {
    auth: "platform",
    method: "DELETE",
    body: { reason: reason?.trim() || null },
  });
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

/** Publish requires a complete draft: every plan setting needs an
 *  explicit value (on, off, a number, or unlimited). There is no
 *  acknowledgement / partial-publish path — an incomplete draft is
 *  refused (subscription.plan_incomplete) naming what is missing. */
export function publishPlan(planId: string, effectiveAtUtc: string) {
  return apiRequest<PlanDto>(`/platform/subscriptions/plans/${planId}/publish`, {
    auth: "platform",
    body: { effectiveAtUtc },
  });
}

/** J-07 pinned-version counts: current subscriptions pinned to each
 *  published version. Publishing does not move pinned shops — they
 *  move at renewal or by override. status numeric (1=Published). */
export interface PlanPinnedVersionCountDto {
  planId: string;
  planVersionId: string;
  versionNumber: number;
  status: number | string;
  effectiveAtUtc?: string | null;
  isCurrentEffective: boolean;
  subscriptionCount: number;
}

export async function listPlanPinnedCounts(
  planId: string,
): Promise<PlanPinnedVersionCountDto[]> {
  const raw = await apiRequest<unknown>(
    `/platform/subscriptions/plans/${planId}/pinned-counts`,
    { auth: "platform" },
  );
  return Array.isArray(raw)
    ? (raw as PlanPinnedVersionCountDto[])
    : list<PlanPinnedVersionCountDto>(raw).items;
}

/** Default plan for new shops (owner 2026-12-28): the platform
 *  selects it; merchants never select a starting plan. Changing it
 *  affects new shops only — existing shops keep their plan. */
export interface DefaultPlanFeature { key: string; name: string; value: unknown }
export interface DefaultPlanCurrent {
  planId: string;
  planName: string;
  /** Null when the plan currently has no published, already-effective
   *  version — render plainly, never as version/price zero. */
  versionId: string | null;
  versionNumber: number | null;
  price: number | null;
  currency: string | null;
  billingCycle: string | number;
  isPrivate: boolean;
  eligible: boolean;
  eligibilityIssues: string[];
  changedByName?: string | null;
  changedAtUtc?: string | null;
  reason?: string | null;
  concurrencyToken?: string | null;
  commissionRatePercent?: number | null;
  /** Version-level config (owner 2026-12-28): whether the configured
   *  version is still the plan's current published version. Defensive
   *  optional shapes — absent means unknown, never warn on a guess. */
  isCurrentPublishedVersion?: boolean | null;
  currentPublishedVersionId?: string | null;
  currentPublishedVersionNumber?: number | null;
}
export interface EligibleDefaultPlan {
  planId: string;
  planName: string;
  versionId: string;
  versionNumber: number;
  price: number;
  currency: string;
  billingCycle: string | number;
  isPrivate: boolean;
  commissionRatePercent?: number | null;
  /** Each eligible entry is one published/active VERSION. */
  isCurrentPublishedVersion?: boolean | null;
  features: DefaultPlanFeature[];
}
export interface DefaultPlanState {
  current: DefaultPlanCurrent | null;
  eligiblePlans: EligibleDefaultPlan[];
  history: {
    oldPlanName?: string | null;
    newPlanName?: string | null;
    oldVersionNumber?: number | null;
    newVersionNumber?: number | null;
    changedByName?: string | null;
    reason?: string | null;
    changedAtUtc: string;
  }[];
  attention: {
    assignmentFailures: {
      tenantId: string;
      tenantName?: string | null;
      reason?: string | null;
      occurredAtUtc: string;
    }[];
    planLessTenantCount: number;
  };
}

export function getDefaultPlan() {
  return apiRequest<DefaultPlanState>("/platform/subscription/default-plan", { auth: "platform" });
}

export function setDefaultPlan(body: {
  planId: string;
  versionId: string;
  reason: string;
  concurrencyToken?: string | null;
}) {
  return apiRequest<DefaultPlanState>("/platform/subscription/default-plan", {
    auth: "platform",
    method: "PUT",
    body,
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

/**
 * MVP-01 / OB-13 launch-data checker: pass/fail list over the
 * seeded catalogue (features, sellable plans + entitlement values,
 * placeholder prices, payment instructions). Support contacts are
 * site-config and are merged in by launchReadiness.ts.
 */
export function getLaunchReadiness() {
  return apiRequest<LaunchReadinessDto>("/platform/subscriptions/launch-readiness", {
    auth: "platform",
  });
}

/**
 * MVP-01 acknowledgement path: confirm a plan's placeholder-seed prices
 * are the real prices (audited server-side against the effective
 * version). Returns the fresh readiness list.
 */
export function acknowledgePlanPrices(planCode: string) {
  return apiRequest<LaunchReadinessDto>(
    `/platform/subscriptions/launch-readiness/plans/${encodeURIComponent(planCode)}/acknowledge-prices`,
    { auth: "platform", method: "POST", body: {} },
  );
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

export function listTenantSubscriptions(sort?: "newest" | "endingSoon"): Promise<Page<TenantSubscriptionDto>> {
  const sortParam = sort === "endingSoon" ? "&sort=endingSoon" : "";
  return allPages(async (page) =>
    list<TenantSubscriptionDto>(
      await apiRequest<unknown>(`/platform/subscriptions/?page=${page}&pageSize=${PAGE_SIZE}${sortParam}`, { auth: "platform" }),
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

/** J-09 Commercial Terms (platform.subscriptions.manage): the
 *  tenant's active agreement, or null when none is recorded. */
export async function getTenantAgreement(
  tenantId: string,
): Promise<SubscriptionAgreementDto | null> {
  return (
    (await apiRequest<SubscriptionAgreementDto | null>(
      `/platform/subscriptions/${tenantId}/agreement`,
      { auth: "platform", allowNull: true },
    )) ?? null
  );
}

export async function listTenantAgreementHistory(
  tenantId: string,
): Promise<SubscriptionAgreementDto[]> {
  const raw = await apiRequest<unknown>(
    `/platform/subscriptions/${tenantId}/agreement/history`,
    { auth: "platform" },
  );
  return Array.isArray(raw)
    ? (raw as SubscriptionAgreementDto[])
    : list<SubscriptionAgreementDto>(raw).items;
}

/** Record (or replace) the agreement. Reason required server-side;
 *  replacing keeps the old row as history. A changed price applies
 *  from the next invoice. */
export function recordTenantAgreement(tenantId: string, body: RecordAgreementBody) {
  return apiRequest<SubscriptionAgreementDto>(
    `/platform/subscriptions/${tenantId}/agreement`,
    { auth: "platform", body },
  );
}

/** End the active agreement (reason required). Renewals follow the
 *  plan's normal catalogue price from then on. */
export function endTenantAgreement(tenantId: string, reason: string) {
  return apiRequest<SubscriptionAgreementDto>(
    `/platform/subscriptions/${tenantId}/agreement/end`,
    { auth: "platform", body: { reason } },
  );
}

export type EntitlementOverride = EntitlementInput;

/** PUT {overrides, reason} — replace-all on the backend (P-9). The
 *  response summary may carry planChangeWarnings (J-08). */
export function setOverrides(tenantId: string, entitlements: EntitlementOverride[], reason?: string, forceDowngrade = false) {
  return apiRequest<TenantSubscriptionDto>(`/platform/subscriptions/${tenantId}/overrides`, {
    auth: "platform",
    method: "PUT",
    body: { overrides: entitlements, reason: reason?.trim() || null, forceDowngrade },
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

/** B9 nav badges: waiting-work counts from one-row pages (totalCount),
 *  never the fetch-all lists — the shell must stay cheap on every page. */
export async function countPendingPayments(): Promise<number> {
  const page = list<PaymentDto>(
    await apiRequest<unknown>("/platform/subscriptions/payments/pending?page=1&pageSize=1", { auth: "platform" }),
  );
  return page.totalCount;
}

/** BILL-11 commission queue counts: the ONLY source for platform
 *  commission queue numbers (open exceptions incl. shadow, final
 *  bills waiting). Overview/attention are subscriptions-key-only and
 *  their commission fields read 0 for a subscriptions-only caller, so
 *  no badge/card may take commission counts from them. This endpoint
 *  reads open with EITHER money key; neither key must not call it.
 *  Lives here beside the other count legs so Overview/Shell do not
 *  pull the commission chunk. Query key everywhere:
 *  ["platform", "commission", "queue-counts"] — under the commission
 *  prefix, so existing commission invalidations refresh it. */
export interface CommissionQueueCounts {
  /** Live counts. */
  openExceptions: number;
  pendingFinalStatements: number;
  /** Health snapshot from the last reconciliation scan (about daily),
   *  not live. reconciliationScannedAtUtc null = no scan yet in this
   *  process = unknown, never proven zero. reconciliationIssues is a
   *  lower-bound count. Ages are hours, may be fractional. */
  openExceptionsOver24h: number;
  oldestOpenExceptionAgeHours: number | null;
  waitingRefunds: number;
  oldestWaitingRefundAgeHours: number | null;
  reconciliationIssues: number;
  sweepFailures: number;
  /** Count of shops (tenants) whose commission-bill making is late. */
  statementGenerationStale: number;
  oldestUnstatementedAccrualAgeHours: number | null;
  reconciliationScannedAtUtc: string | null;
  /** Partial-scan flags (additive, may be absent on an older BE):
   *  true = the scan could not cover everything, so counts are a
   *  lower bound and an all-zero scan is not "no problems found".
   *  missingOrdersDeferred = orders still being counted (not an
   *  error). Absent = unknown, rendered without completeness claims. */
  reconciliationScanTruncated?: boolean;
  missingOrdersUnknown?: boolean;
  missingOrdersDeferred?: number;
}
export function getCommissionQueueCounts() {
  return apiRequest<CommissionQueueCounts>(
    "/platform/subscriptions/commission/queue-counts",
    { auth: "platform" },
  );
}

export async function countDues(): Promise<number> {
  const page = list<DueDto>(
    await apiRequest<unknown>("/platform/subscriptions/payments/due?page=1&pageSize=1", { auth: "platform" }),
  );
  return page.totalCount;
}

export function verifyPayment(paymentId: string, reason?: string) {
  return apiRequest<PaymentDto>(`/platform/subscriptions/payments/${paymentId}/verify`, {
    auth: "platform",
    body: { reason: reason?.trim() || null },
  });
}

export function rejectPayment(paymentId: string, reason: string) {
  return apiRequest<PaymentDto>(`/platform/subscriptions/payments/${paymentId}/reject`, {
    auth: "platform",
    body: { reason: reason.trim() },
  });
}

/** POST /platform/subscriptions/{tenantId}/plan-change/accept
 *  (platform.subscriptions.manage) — accept a pending upgrade with
 *  nothing outstanding (zero-due difference, or fully verified but
 *  unapplied); the new plan starts and the summary returns.
 *  Acceptance never substitutes for payment: 409
 *  subscription.plan_change_payment_outstanding while money is
 *  owed, 409 subscription.no_pending_change when nothing pends.
 *  Reason is an optional audited operator note. */
export function acceptPlanChange(tenantId: string, reason?: string) {
  return apiRequest<TenantSubscriptionDto>(
    `/platform/subscriptions/${tenantId}/plan-change/accept`,
    { auth: "platform", body: { reason: reason?.trim() || null } },
  );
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

/** One server page of subscription audit; optional tenant + operation filters. */
export async function listSubscriptionAuditPage(
  page = 1, pageSize = 50, tenantId?: string, operation?: string,
): Promise<Page<SubscriptionAuditDto>> {
  return list<SubscriptionAuditDto>(
    await apiRequest<unknown>(
      `/platform/subscriptions/audit${qs({ page, pageSize, tenantId, operation })}`,
      { auth: "platform" },
    ),
  );
}

// ---------------------------------------------------------------------------
// Platform access: permissions, roles, members
// ---------------------------------------------------------------------------

export interface PlatformPermissionDto {
  name: string;
  description?: string | null;
  /** Backend catalogue truth: false = declared but enforced by no
   *  endpoint, so role editors must not offer it. Absent on an older
   *  backend — the four-key fallback list then applies. */
  isEnforced?: boolean;
}

/** Permission catalogue for the platform scope, keeping the catalogue's
 *  plain-language description when the backend sends one. */
export async function listPlatformPermissions(): Promise<PlatformPermissionDto[]> {
  const raw = await apiRequest<unknown>("/platform/access/permissions", { auth: "platform" });
  const page = list<unknown>(raw);
  return page.items
    .map((p): PlatformPermissionDto => {
      if (typeof p === "string") return { name: p };
      const d = (p ?? {}) as Dict;
      return {
        name: String(d.name ?? ""),
        description: typeof d.description === "string" ? d.description : null,
        isEnforced: typeof d.isEnforced === "boolean" ? d.isEnforced : undefined,
      };
    })
    .filter((p) => p.name);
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

/** One server page of access audit; optional exact-action filter (B9). */
export async function listAccessAuditPage(
  page = 1, pageSize = 50, action?: string,
): Promise<Page<AccessAuditDto>> {
  return list<AccessAuditDto>(
    await apiRequest<unknown>(
      `/platform/access/audit${qs({ page, pageSize, action })}`,
      { auth: "platform" },
    ),
  );
}

/** One server page of identity audit (login/lockout/password/MFA/admin
 *  actions; identity.users.read), optionally filtered to one account
 *  and/or one exact event type (B9 — the backend always supported both). */
export async function listIdentityAuditPage(
  page = 1, pageSize = 50, userId?: string, eventType?: string,
): Promise<Page<IdentityAuditDto>> {
  return list<IdentityAuditDto>(
    await apiRequest<unknown>(
      `/platform/users/audit${qs({ page, pageSize, userId, eventType })}`,
      { auth: "platform" },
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
    /** Queued, not sent/delivered (final-auth review M2 fix cycle).
     *  Never render this as proof an email "has been sent"; the
     *  staff next-steps copy stays conditional. */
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

export async function listPlatformDomains(
  page = 1,
  pageSize = PAGE_SIZE,
  tenantId?: string,
): Promise<Page<PlatformDomainDto>> {
  return list<PlatformDomainDto>(
    await apiRequest<unknown>(`/platform/domains${qs({ tenantId, page, pageSize })}`, { auth: "platform" }),
  );
}

/** Every domain (paged through) — search must cover all, not page 1. */
export function listAllPlatformDomains(tenantId?: string): Promise<Page<PlatformDomainDto>> {
  return allPages((page) => listPlatformDomains(page, PAGE_SIZE, tenantId));
}

// ---------------------------------------------------------------------------
// Operations + data erasure
// ---------------------------------------------------------------------------

export function getOperationsHealth() {
  return apiRequest<OperationsHealth>("/platform/operations/health", { auth: "platform" });
}

/** Subscriptions-key-only. Commission QUEUE count fields the
 *  backend may add here are deliberately NOT declared or read:
 *  queue-counts is the only commission queue count source (BILL-11
 *  false-zero rule). Overdue counts likewise come from the dues
 *  list already loaded, never from here. The purpose-split pending
 *  counts below are different: they split THIS endpoint's own
 *  pending-review total by the paid bill's purpose (plan vs
 *  commission, ageing leg included; legs sum to the totals), true
 *  values for every subscriptions-key caller. Optional: older
 *  payloads omit them and read as unknown, never as zero. */
export interface PlatformAttention {
  pendingPayments: number; ageingPendingPayments: number; overdueDues: number;
  trialOrGraceEndingSoon: number; activeRenewalsDueSoon: number; suspended: number;
  pendingPlanPayments?: number; pendingCommissionPayments?: number;
  ageingPendingPlanPayments?: number; ageingPendingCommissionPayments?: number;
}
export function getPlatformAttention() {
  return apiRequest<PlatformAttention>("/platform/subscriptions/attention", { auth: "platform" });
}

/** MVP-05 business stock + money aggregates (server-side counts,
 * currency-separated totals, no MRR). Suspended here counts
 * SUBSCRIPTIONS; the tenants list counts suspended BUSINESSES — the
 * overview labels both so the two numbers never read as one. */
export interface CurrencyTotal { currency: string; amount: number }
/** Subscriptions-key-only; commission counts are never read from
 *  here either (see PlatformAttention) — queue-counts only. */
export interface PlatformOverview {
  activeSubscriptions: number; payingSubscriptions: number; trialSubscriptions: number;
  pastDueSubscriptions: number; suspendedSubscriptions: number; pendingSubscriptions: number;
  periodDays: number; generatedAtUtc: string;
  invoicedByCurrency: CurrencyTotal[]; collectedByCurrency: CurrencyTotal[];
  outstandingByCurrency: CurrencyTotal[];
}
/** MVP-01: the running server build from the public /version stamp
 * (service/version/commit/build date only — no secrets). Lets the
 * overview name the app/server pair even for roles without the
 * operations-health permission, and when health itself fails. */
export interface ServerBuild { service: string; version: string; commit: string; builtAtUtc?: string | null }
export function getServerBuild() {
  return apiRequest<ServerBuild>("/version", { auth: "none" });
}
export function getPlatformOverview(days = 30) {
  return apiRequest<PlatformOverview>(`/platform/subscriptions/overview?days=${days}`, { auth: "platform" });
}

/** "PKR 12,000 + USD 50" — currencies side by side, never summed.
 * Empty reads as an honest zero in the platform's main currency. */
export function currencyTotalsLine(
  totals: CurrencyTotal[] | undefined,
  format: (amount: number, currency: string) => string,
): string {
  if (!totals || totals.length === 0) return format(0, "PKR");
  return totals.map((t) => format(t.amount, t.currency)).join(" + ");
}
export interface ErasureLogRow {
  id: string; tenantId: string; ordersAnonymised: number;
  tableSessionsAnonymised: number; reason?: string | null; erasedAtUtc: string;
}
export function listErasureLog() {
  return apiRequest<ErasureLogRow[]>("/platform/orders/data-erasure/log", { auth: "platform" });
}
export function eraseTenantOrders(body: { tenantId: string; reason?: string }) {
  return apiRequest<ErasureResultDto>("/platform/orders/data-erasure", {
    auth: "platform",
    body: { ...body, confirmIrreversible: true },
  });
}
