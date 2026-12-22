import { apiRequest } from "@/lib/api/client";

/**
 * Phone alerts (Web Push via FCM) client — Notifications module FE.
 *
 * Frozen contract (backend lane building against the same shapes):
 *   POST /notifications/devices            {identifier, kind, platformHint}
 *   POST /notifications/devices/deregister {identifier}
 *   POST /notifications/push/status        {identifier?} -> PushStatus
 *   PUT  /notifications/preferences        {category, enabled} -> preferences[]
 *   POST /notifications/devices/test       {identifier} -> {status, reason?}
 * Platform plane mirrors under /platform/notifications/...
 *
 * Owner rulings honoured here: the `notifications.push_alerts`
 * entitlement gates ALL business push at send time (registration is
 * always allowed), the `notifications.push_delivery` flag is born dark,
 * customer push is deferred, there is no notification centre and no
 * quiet hours. The device identifier (FCM registration token) is kept
 * in localStorage only as long as needed and is never put in a URL or
 * a log line. The Firebase web config values are public client config
 * (not secrets); they arrive from the status endpoint, never from the
 * repo, and reach the service worker through its registration query
 * string so a restarted worker can still initialise (see
 * public/firebase-messaging-sw.js).
 */

export type PushPlane = "tenant" | "platform";

/** D-02 bound for the sign-out deregister pre-step: long enough for a
 *  healthy round trip, short enough that a hung server cannot delay
 *  logout / password change / account deletion. */
export const PUSH_SIGN_OUT_DEREGISTER_TIMEOUT_MS = 3_000;
export type PushCategory = "orders" | "billing" | "security" | "platform_ops";

export interface FirebaseWebConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  messagingSenderId: string;
  appId: string;
  vapidKey: string;
}

export interface PushPreference {
  category: PushCategory;
  enabled: boolean;
  mandatory: boolean;
}

export interface PushStatus {
  /** Provider configured on the server (Firebase custody done). */
  configured: boolean;
  /** notifications.push_delivery flag for this business / platform. */
  flagEnabled: boolean;
  /** notifications.push_alerts in the plan (platform plane: no plan). */
  entitled: boolean;
  thisDeviceRegistered: boolean;
  deviceCount: number;
  preferences: PushPreference[];
  eligibleCategories: PushCategory[];
  firebase: FirebaseWebConfig | null;
}

export interface PushTestResult {
  status: "accepted" | "suppressed";
  reason?: string;
}

const CATEGORIES: PushCategory[] = ["orders", "billing", "security", "platform_ops"];

function asCategory(value: unknown): PushCategory | null {
  return typeof value === "string" && (CATEGORIES as string[]).includes(value)
    ? (value as PushCategory)
    : null;
}

/** Plain layman labels — the category key itself is never shown. */
export const PUSH_CATEGORY_LABELS: Record<PushCategory, { title: string; helper: string }> = {
  orders: {
    title: "Orders",
    helper: "New orders, cancellations and cash-collection problems.",
  },
  billing: {
    title: "Plan and bills",
    helper: "Payment due, plan ending and payment problems.",
  },
  security: {
    title: "Safety alerts",
    helper: "Sign-in and account safety warnings.",
  },
  platform_ops: {
    title: "Platform alerts",
    helper: "Businesses needing attention on the platform.",
  },
};

/** Honest plain words for a suppressed test alert. Unknown reasons stay
 *  generic — the raw server reason is a code, not layman copy. */
export function suppressedTestCopy(reason: string | undefined, plane: PushPlane): string {
  switch ((reason ?? "").toLowerCase()) {
    case "entitlement":
    case "not_entitled":
    case "plan":
      return "No test alert was sent: your plan does not include phone alerts. Alerts inside Dastarkhwan still work.";
    case "flag":
    case "flag_off":
    case "flag_disabled":
    case "disabled":
      return plane === "platform"
        ? "No test alert was sent: phone alerts are not switched on yet."
        : "No test alert was sent: phone alerts are not switched on for businesses yet.";
    case "not_configured":
    case "provider_off":
    case "unconfigured":
      return "No test alert was sent: phone alerts are not set up on the server yet.";
    case "preference":
    case "preference_off":
      return "No test alert was sent because alerts are turned off for this phone.";
    case "device":
    case "invalid_device":
    case "not_registered":
    case "device_not_registered":
      return "No test alert was sent: this phone is not set up for alerts any more. Turn alerts off and on again.";
    case "rate_limited":
      return "No test alert was sent: too many test alerts were sent just now. Wait a little and try again.";
    case "provider_unavailable":
      return "No test alert was sent: the alert service could not be reached just now. Try again in a little while.";
    case "provider_rejected":
      return "No test alert was sent: the alert service refused this phone. Turn alerts off and on again, then try once more.";
    default:
      return "No test alert was sent. Phone alerts are paused right now — alerts inside Dastarkhwan still work.";
  }
}

/**
 * Deep-link allowlist for push payloads. A push may only send the person
 * to a known in-app screen — never an arbitrary URL from a payload.
 * Returns a same-origin path or null.
 */
const ALLOWED_PUSH_PATHS: RegExp[] = [
  /^\/app$/,
  /^\/app\/orders$/,
  /^\/app\/orders\/[A-Za-z0-9_-]+$/,
  /^\/app\/kitchen$/,
  /^\/app\/subscription$/,
  /^\/app\/settings$/,
  /^\/platform$/,
  /^\/platform\/[a-z-]+$/,
];

export function allowedPushPath(raw: unknown): string | null {
  if (typeof raw !== "string" || !raw.startsWith("/") || raw.startsWith("//")) return null;
  const path = raw.split(/[?#]/)[0] ?? "";
  return ALLOWED_PUSH_PATHS.some((re) => re.test(path)) ? path : null;
}

// ---------------------------------------------------------------------------
// Local device binding (identifier + which plane/business last enabled it)
// ---------------------------------------------------------------------------

const IDENTIFIER_KEY = "dk.push.identifier";
const BINDING_KEY = "dk.push.binding";
const PENDING_REVOKE_KEY = "dk.push.pendingRevoke";

/** Fired whenever the local binding/pending-revoke state changes, so
 *  the shell foreground listener can start/stop without a reload
 *  (turning alerts on in Settings starts it in the same visit). */
export const PUSH_BINDING_EVENT = "dk:push-binding-changed";

function notifyPushBindingChanged() {
  try {
    window.dispatchEvent(new Event(PUSH_BINDING_EVENT));
  } catch {
    /* non-browser test env */
  }
}

export interface PushBinding {
  plane: PushPlane;
  userId: string;
  /** Tenant id for the tenant plane; null on the platform plane. Never
   *  shown by name — copy stays generic ("another business"). */
  tenantId: string | null;
}

export function storedIdentifier(): string | null {
  try {
    return localStorage.getItem(IDENTIFIER_KEY) || null;
  } catch {
    return null;
  }
}

export function storedBinding(): PushBinding | null {
  try {
    const raw = localStorage.getItem(BINDING_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PushBinding>;
    if (
      (parsed.plane === "tenant" || parsed.plane === "platform") &&
      typeof parsed.userId === "string"
    ) {
      return {
        plane: parsed.plane,
        userId: parsed.userId,
        tenantId: typeof parsed.tenantId === "string" ? parsed.tenantId : null,
      };
    }
    return null;
  } catch {
    return null;
  }
}

function storeBinding(identifier: string, binding: PushBinding) {
  try {
    localStorage.setItem(IDENTIFIER_KEY, identifier);
    localStorage.setItem(BINDING_KEY, JSON.stringify(binding));
  } catch {
    /* storage blocked — alerts still register server-side this visit */
  }
  notifyPushBindingChanged();
}

export function clearStoredPush() {
  try {
    localStorage.removeItem(IDENTIFIER_KEY);
    localStorage.removeItem(BINDING_KEY);
  } catch {
    /* nothing to clear */
  }
  notifyPushBindingChanged();
}

/**
 * Pending-revoke hint (shared-device safety): a deregistration the
 * server has NOT confirmed yet (offline logout, failed revoke, old
 * rotated token). The identifier/binding stay stored alongside it —
 * local state is cleared only on server success or an explicit
 * re-register of the same identifier — and the revoke is retried on
 * the next session/sign-in, whoever signs in, before any opt-in.
 */
export interface PendingPushRevoke {
  identifier: string;
  plane: PushPlane;
  userId: string;
  tenantId: string | null;
}

export function storedPendingRevoke(): PendingPushRevoke | null {
  try {
    const raw = localStorage.getItem(PENDING_REVOKE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PendingPushRevoke>;
    if (
      typeof parsed.identifier === "string" &&
      parsed.identifier &&
      (parsed.plane === "tenant" || parsed.plane === "platform")
    ) {
      return {
        identifier: parsed.identifier,
        plane: parsed.plane,
        userId: typeof parsed.userId === "string" ? parsed.userId : "",
        tenantId: typeof parsed.tenantId === "string" ? parsed.tenantId : null,
      };
    }
    return null;
  } catch {
    return null;
  }
}

function storePendingRevoke(pending: PendingPushRevoke) {
  try {
    localStorage.setItem(PENDING_REVOKE_KEY, JSON.stringify(pending));
  } catch {
    /* storage blocked — the binding itself still forces a revoke on
       the next different-user sign-in */
  }
  notifyPushBindingChanged();
}

function clearPendingRevoke(identifier?: string) {
  const pending = storedPendingRevoke();
  if (identifier && pending && pending.identifier !== identifier) return;
  try {
    localStorage.removeItem(PENDING_REVOKE_KEY);
  } catch {
    /* nothing to clear */
  }
  notifyPushBindingChanged();
}

/** Does the stored binding belong to this plane/person/business?
 *  Unknown context legs (undefined) do not disqualify; a known leg
 *  must match exactly — a tenant-B view must never present tenant A's
 *  identifier to the server. */
export function pushBindingMatches(
  binding: PushBinding | null,
  plane: PushPlane,
  context?: { userId?: string | null; tenantId?: string | null },
): boolean {
  if (!binding || binding.plane !== plane) return false;
  if (context?.userId !== undefined && context.userId !== null && context.userId !== "") {
    if (binding.userId !== context.userId) return false;
  }
  if (plane === "tenant" && context?.tenantId) {
    if (binding.tenantId !== context.tenantId) return false;
  }
  return true;
}

// ---------------------------------------------------------------------------
// Browser capability / permission state (read-only; permission is only
// ever requested from a tap in the settings card)
// ---------------------------------------------------------------------------

export type PushPermission = "granted" | "denied" | "default" | "unsupported";

export interface PushEnvironment {
  supported: boolean;
  permission: PushPermission;
  isIos: boolean;
  /** Installed to the Home Screen (standalone display). iOS only allows
   *  web push for installed Home Screen apps (16.4+). */
  installed: boolean;
}

export function detectPushEnvironment(
  nav: Navigator = navigator,
  win: Window = window,
): PushEnvironment {
  const ua = nav.userAgent ?? "";
  const isIos =
    /iPhone|iPad|iPod/i.test(ua) ||
    (nav.platform === "MacIntel" && (nav.maxTouchPoints ?? 0) > 1);
  const installed =
    (typeof win.matchMedia === "function" &&
      win.matchMedia("(display-mode: standalone)").matches) ||
    (nav as Navigator & { standalone?: boolean }).standalone === true;
  const supported =
    "Notification" in win && "serviceWorker" in nav && "PushManager" in win;
  const permission: PushPermission = supported
    ? ((win as Window & { Notification: typeof Notification }).Notification
        .permission as PushPermission)
    : "unsupported";
  return { supported, permission, isIos, installed };
}

export function platformHint(env: PushEnvironment, nav: Navigator = navigator): string {
  if (env.isIos) return "ios-web";
  if (/Android/i.test(nav.userAgent ?? "")) return "android-web";
  return "desktop-web";
}

// ---------------------------------------------------------------------------
// API (frozen contract)
// ---------------------------------------------------------------------------

function basePath(plane: PushPlane): string {
  return plane === "platform" ? "/platform/notifications" : "/notifications";
}

function normalizeStatus(raw: Partial<PushStatus> | null | undefined): PushStatus {
  const preferences: PushPreference[] = [];
  for (const p of raw?.preferences ?? []) {
    const category = asCategory(p?.category);
    if (category) {
      preferences.push({
        category,
        enabled: p.enabled === true,
        mandatory: p.mandatory === true,
      });
    }
  }
  const eligibleCategories = (raw?.eligibleCategories ?? [])
    .map(asCategory)
    .filter((c): c is PushCategory => c !== null);
  return {
    configured: raw?.configured === true,
    flagEnabled: raw?.flagEnabled === true,
    entitled: raw?.entitled === true,
    thisDeviceRegistered: raw?.thisDeviceRegistered === true,
    deviceCount: typeof raw?.deviceCount === "number" ? raw.deviceCount : 0,
    preferences,
    eligibleCategories,
    firebase: raw?.firebase ?? null,
  };
}

export async function fetchPushStatus(
  plane: PushPlane,
  context?: { userId?: string | null; tenantId?: string | null },
): Promise<PushStatus> {
  // The identifier rides along ONLY when the stored binding belongs to
  // this plane/person/business and no revoke is pending for it.
  // Viewing Settings as tenant B must not present tenant A's
  // identifier (status must have no cross-tenant side effect, and
  // must not claim A's phone as B's registered device).
  const identifier = storedIdentifier();
  const pending = storedPendingRevoke();
  const sendIdentifier =
    identifier &&
    pushBindingMatches(storedBinding(), plane, context) &&
    pending?.identifier !== identifier
      ? identifier
      : null;
  const raw = await apiRequest<Partial<PushStatus>>(`${basePath(plane)}/push/status`, {
    auth: plane,
    body: sendIdentifier ? { identifier: sendIdentifier } : {},
  });
  return normalizeStatus(raw);
}

export async function registerPushDevice(
  plane: PushPlane,
  identifier: string,
  hint: string,
): Promise<{ deviceId?: string; status?: string }> {
  return apiRequest(`${basePath(plane)}/devices`, {
    auth: plane,
    body: { identifier, kind: "fcm-web", platformHint: hint },
  });
}

export async function deregisterPushDevice(
  plane: PushPlane,
  identifier: string,
  opts: { timeoutMs?: number; noRefreshRetry?: boolean } = {},
): Promise<void> {
  await apiRequest(`${basePath(plane)}/devices/deregister`, {
    auth: plane,
    body: { identifier },
    timeoutMs: opts.timeoutMs,
    noRefreshRetry: opts.noRefreshRetry,
  });
}

export async function updatePushPreference(
  plane: PushPlane,
  category: PushCategory,
  enabled: boolean,
): Promise<PushPreference[]> {
  const raw = await apiRequest<PushPreference[]>(`${basePath(plane)}/preferences`, {
    auth: plane,
    method: "PUT",
    body: { category, enabled },
  });
  return normalizeStatus({ preferences: raw }).preferences;
}

export async function sendPushTest(
  plane: PushPlane,
  identifier: string,
): Promise<PushTestResult> {
  const raw = await apiRequest<Partial<PushTestResult>>(`${basePath(plane)}/devices/test`, {
    auth: plane,
    body: { identifier },
  });
  return {
    status: raw?.status === "accepted" ? "accepted" : "suppressed",
    reason: typeof raw?.reason === "string" ? raw.reason : undefined,
  };
}

// ---------------------------------------------------------------------------
// Firebase messaging (lazy: the SDK chunk loads only when a person turns
// alerts on, or a registered phone opens the workspace — never on the
// customer storefront first load)
// ---------------------------------------------------------------------------

export interface ForegroundPush {
  title: string;
  body: string;
  data: Record<string, string>;
}

type MessagingModule = typeof import("firebase/messaging");
let messagingPromise: Promise<{
  messaging: ReturnType<MessagingModule["getMessaging"]>;
  mod: MessagingModule;
} | null> | null = null;
let messagingConfigKey = "";

async function loadMessaging(config: FirebaseWebConfig) {
  const key = `${config.projectId}:${config.appId}`;
  if (messagingPromise && messagingConfigKey === key) return messagingPromise;
  messagingConfigKey = key;
  messagingPromise = (async () => {
    const [{ initializeApp, getApps }, mod] = await Promise.all([
      import("firebase/app"),
      import("firebase/messaging"),
    ]);
    if (!(await mod.isSupported().catch(() => false))) return null;
    const existing = getApps().find((a) => a.name === "dastarkhwan-push");
    const app =
      existing ??
      initializeApp(
        {
          apiKey: config.apiKey,
          authDomain: config.authDomain,
          projectId: config.projectId,
          messagingSenderId: config.messagingSenderId,
          appId: config.appId,
        },
        "dastarkhwan-push",
      );
    return { messaging: mod.getMessaging(app), mod };
  })();
  return messagingPromise;
}

/**
 * Register the messaging service worker. The public Firebase web config
 * rides in the registration query string (the documented pattern for a
 * static worker file with no secrets in the repo): the worker reads it
 * from its own script URL on every start, so background messages still
 * initialise after the browser kills and restarts the worker. The
 * device identifier never appears in any URL. Scope is the FCM push
 * scope so this worker never controls the app pages themselves.
 */
export async function registerPushServiceWorker(
  config: FirebaseWebConfig,
): Promise<ServiceWorkerRegistration> {
  const params = new URLSearchParams({
    apiKey: config.apiKey,
    authDomain: config.authDomain,
    projectId: config.projectId,
    messagingSenderId: config.messagingSenderId,
    appId: config.appId,
  });
  return navigator.serviceWorker.register(`/firebase-messaging-sw.js?${params.toString()}`, {
    scope: "/firebase-cloud-messaging-push-scope",
  });
}

/** Get (or refresh) this browser's FCM registration token. */
export async function getPushToken(config: FirebaseWebConfig): Promise<string | null> {
  const loaded = await loadMessaging(config);
  if (!loaded) return null;
  const registration = await registerPushServiceWorker(config);
  const token = await loaded.mod.getToken(loaded.messaging, {
    vapidKey: config.vapidKey,
    serviceWorkerRegistration: registration,
  });
  return token || null;
}

export async function deletePushToken(config: FirebaseWebConfig | null): Promise<void> {
  if (!config) return;
  try {
    const loaded = await loadMessaging(config);
    if (loaded) await loaded.mod.deleteToken(loaded.messaging);
  } catch {
    /* server deregistration is the guarantee; token delete is tidy-up */
  }
}

/** Foreground messages (tab open and showing). Returns an unsubscribe. */
export async function onForegroundPush(
  config: FirebaseWebConfig,
  handler: (push: ForegroundPush) => void,
): Promise<() => void> {
  const loaded = await loadMessaging(config);
  if (!loaded) return () => undefined;
  return loaded.mod.onMessage(loaded.messaging, (payload) => {
    handler({
      title: payload.notification?.title ?? payload.data?.title ?? "Dastarkhwan alert",
      body: payload.notification?.body ?? payload.data?.body ?? "",
      data: payload.data ?? {},
    });
  });
}

// ---------------------------------------------------------------------------
// Enable / disable / lifecycle hooks
// ---------------------------------------------------------------------------

export interface EnablePushResult {
  identifier: string;
}

/**
 * One deregistration attempt with pending-revoke bookkeeping. Local
 * identifier/binding are cleared ONLY after the server confirms (and
 * only when they still name this identifier — a rotated replacement
 * binding is untouched). On failure the pending-revoke hint is kept
 * for the next session/sign-in and false is returned.
 */
async function attemptDeregister(
  sessionPlane: PushPlane,
  identifier: string,
  owner: { plane: PushPlane; userId: string; tenantId: string | null },
  opts: { timeoutMs?: number; noRefreshRetry?: boolean } = {},
): Promise<boolean> {
  try {
    await deregisterPushDevice(sessionPlane, identifier, opts);
  } catch {
    storePendingRevoke({ identifier, ...owner });
    return false;
  }
  clearPendingRevoke(identifier);
  if (storedIdentifier() === identifier) clearStoredPush();
  return true;
}

/**
 * Turn alerts on for this phone. Call ONLY from a tap: this requests
 * notification permission. Registration is allowed even when the plan
 * or flag currently suppresses sending (owner ruling) — the settings
 * card states that honestly; the phone is then ready the moment the
 * plan/flag allows sending.
 *
 * Shared-device order: a pending revoke for this same identifier is
 * attempted BEFORE registering (revoke the prior binding before any
 * opt-in); a successful register of that identifier is the explicit
 * re-register that clears the hint. If FCM rotated the token, the old
 * identifier is deregistered after the new one registers.
 */
export async function enablePushOnThisDevice(
  plane: PushPlane,
  config: FirebaseWebConfig,
  binding: Omit<PushBinding, "plane">,
): Promise<EnablePushResult> {
  const permission = await Notification.requestPermission();
  if (permission !== "granted") {
    throw new Error("permission-not-granted");
  }
  const previousIdentifier = storedIdentifier();
  const previousBinding = storedBinding();
  const pending = storedPendingRevoke();
  const identifier = await getPushToken(config);
  if (!identifier) throw new Error("token-unavailable");
  if (pending) {
    await attemptDeregister(plane, pending.identifier, pending);
  }
  await registerPushDevice(plane, identifier, platformHint(detectPushEnvironment()));
  storeBinding(identifier, { plane, ...binding });
  // Explicit re-register of the pending identifier clears its hint
  // (the server binding now names this person/business).
  clearPendingRevoke(identifier);
  if (
    previousIdentifier &&
    previousIdentifier !== identifier &&
    previousIdentifier !== pending?.identifier
  ) {
    await attemptDeregister(plane, previousIdentifier, {
      plane: previousBinding?.plane ?? plane,
      userId: previousBinding?.userId ?? binding.userId,
      tenantId: previousBinding?.tenantId ?? binding.tenantId,
    });
  }
  return { identifier };
}

/** Turn alerts off for this phone (server first, then local tidy-up).
 *  If the server does not confirm, nothing local is cleared, a
 *  pending-revoke hint is kept for the next session, and the error
 *  propagates so the card can say so plainly. */
export async function disablePushOnThisDevice(
  plane: PushPlane,
  config: FirebaseWebConfig | null,
): Promise<void> {
  const identifier = storedIdentifier();
  const binding = storedBinding();
  if (identifier) {
    const confirmed = await attemptDeregister(plane, identifier, {
      plane: binding?.plane ?? plane,
      userId: binding?.userId ?? "",
      tenantId: binding?.tenantId ?? null,
    });
    if (!confirmed) throw new Error("deregister-unconfirmed");
  } else {
    clearStoredPush();
  }
  await deletePushToken(config);
}

/**
 * Shared-device safety: deregister this phone regardless of whether the
 * next person wants alerts. Called on logout, password change, account
 * deletion and tenant switch, while the outgoing session can still
 * authorise the call. Best-effort, short-bounded and never rejecting
 * (D-02) — sign-out is never held hostage — but local state is NOT
 * cleared before the server confirms: an offline logout keeps the
 * identifier/binding plus a pending-revoke hint, retried on the next
 * session/sign-in (see revokePushBindingForOtherUser). A binding owned
 * by the other plane is left untouched for its own plane's session.
 */
export async function deregisterPushForSignOut(plane: PushPlane): Promise<void> {
  // D-02: this runs BEFORE logout / password change / deletion, so it
  // must never hold them hostage: short timeout, no 401->refresh
  // cycle (that alone could add ~10s and end the session early),
  // and it never rejects — any failure keeps the pending-revoke
  // hint for the next sign-in instead.
  try {
    const identifier = storedIdentifier();
    const binding = storedBinding();
    if (!identifier) return;
    if (binding && binding.plane !== plane) return;
    await attemptDeregister(
      plane,
      identifier,
      {
        plane: binding?.plane ?? plane,
        userId: binding?.userId ?? "",
        tenantId: binding?.tenantId ?? null,
      },
      { timeoutMs: PUSH_SIGN_OUT_DEREGISTER_TIMEOUT_MS, noRefreshRetry: true },
    );
  } catch {
    /* best-effort only; pending-revoke hint covers failure */
  }
}

/**
 * Sign-in / new-session guard, run before any opt-in:
 * 1. A pending revoke (offline logout, failed earlier revoke, rotated
 *    old token) is retried now that a session exists again — whoever
 *    signed in, including the same person returning. It clears only
 *    on server success.
 * 2. Otherwise, if this phone was last set up by a different person
 *    or business (they never signed out here), that binding is
 *    revoked the same way. The new person opts in fresh from
 *    Settings — nothing carries over silently, and a failed revoke
 *    keeps the hint instead of forgetting the prior binding.
 */
export async function revokePushBindingForOtherUser(
  plane: PushPlane,
  userId: string,
  tenantId: string | null = null,
): Promise<void> {
  const pending = storedPendingRevoke();
  if (pending) {
    await attemptDeregister(plane, pending.identifier, pending);
    // If the pending identifier is still the stored one, it was the
    // whole binding — done either way (kept for retry on failure).
    // A different stored identifier (rotated replacement) still gets
    // the ownership check below only when the retry succeeded.
    if (storedIdentifier() === pending.identifier || storedPendingRevoke()) return;
  }
  const identifier = storedIdentifier();
  const binding = storedBinding();
  if (!identifier || !binding) return;
  if (pushBindingMatches(binding, plane, { userId, tenantId })) return;
  await attemptDeregister(plane, identifier, binding);
}

/**
 * Token refresh: a registered phone re-reads its token when the
 * workspace opens; if FCM rotated it, the new identifier is registered
 * (same binding) and the old identifier deregistered afterwards, so
 * the stale binding cannot keep receiving alerts. A failed old-token
 * deregistration leaves a pending-revoke hint. No permission prompt —
 * only runs when permission is already granted.
 */
export async function refreshPushTokenIfRegistered(
  plane: PushPlane,
  config: FirebaseWebConfig,
): Promise<void> {
  const binding = storedBinding();
  const previous = storedIdentifier();
  if (!binding || binding.plane !== plane || !previous) return;
  if (storedPendingRevoke()?.identifier === previous) return;
  if (typeof Notification === "undefined" || Notification.permission !== "granted") return;
  const identifier = await getPushToken(config).catch(() => null);
  if (!identifier || identifier === previous) return;
  await registerPushDevice(plane, identifier, platformHint(detectPushEnvironment()));
  storeBinding(identifier, binding);
  await attemptDeregister(plane, previous, binding);
}
