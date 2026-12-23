import { apiRequest } from "@/lib/api/client";
import { env } from "@/lib/env";
import { hostKind } from "@/lib/hostKind";
import { effectivePlatformHosts, type RuntimeConfig } from "@/lib/runtimeConfig";
import { safeTenantReturnTo } from "@/lib/auth/session";
import { ApiProblem } from "@/lib/api/problem";
import { adoptSession } from "./api";
import type { SessionUser } from "@/lib/auth/session";

/**
 * Google sign-in (owner-approved design 2026-12-21): server-side
 * authorization-code + PKCE redirect on the central platform origin
 * only. The browser never sees a Google token or the client secret:
 * it navigates to the backend start endpoint, Google sends the person
 * back to the backend callback, and the backend either sets the usual
 * `dk_refresh` HttpOnly cookie and redirects to /google/return, or
 * redirects to the mobile-completion / guidance states below.
 *
 * Backend contract (reconciled with the BE lane 2026-12-21 — exact
 * shapes from CoreKit.Identity.Contracts/GoogleSignInModels.cs):
 * - GET  /identity/auth/google/start?intent=login|register&rememberMe=true|false&returnTo=/app
 *        (full-page navigation; link intent resumes via the startUrl
 *        the link endpoint returns — cookie+session bound, no state
 *        in any URL)
 * - GET  /identity/auth/google/callback (Google only; never called here)
 * - GET  /identity/auth/google/pending (completion cookie)
 *        -> { email, displayName, emailConfirmedByGoogle }
 * - POST /identity/auth/google/complete { mobile, displayName? }
 *        -> { outcome: "signed-in" | "check-email",
 *             emailConfirmationRequired, rememberMe,
 *             accessToken?, accessTokenExpiresAt?, user?, returnTo? }
 *           (dk_refresh cookie set when signed in)
 * - POST /identity/auth/google/link { password, returnTo? } (authenticated)
 *        -> { startUrl } — navigate there; the server set an HttpOnly
 *        correlation cookie on the response (no authorization URL,
 *        no bearer state ever reaches the browser)
 * - DELETE /identity/auth/google/link { password } (authenticated)
 *        -> { connected: false, sessionsRevoked: true }
 * - GET  /identity/auth/google/status (authenticated)
 *        -> { enabled, linked, connected, email, linkedAtUtc, hasPassword }
 * Callback redirects: signed-in -> /google/return?returnTo=…,
 * new Google user -> /google/complete, existing email ->
 * /login?google=link-needed, linked (sessions revoked) ->
 * /login?google=linked, link conflict/failure ->
 * /app/settings?google=link-failed, link cancelled ->
 * /app/settings?google=link-cancelled, cancelled/failed ->
 * /login|/register?google=cancelled|failed.
 * Error codes (exact): auth.google_not_available,
 * auth.google_already_linked, auth.google_last_credential,
 * auth.google_completion_conflict, auth.password_not_set,
 * auth.google_not_linked, auth.google_pending_expired,
 * auth.wrong_current_password, auth.csrf_check_failed.
 * No identity data ever rides these URLs.
 */

export type GoogleIntent = "login" | "register" | "link";

/** The button exists only where Google can actually work: a platform
 *  host (Google origins are exact-match; shop custom domains can never
 *  be registered) AND server config enabled with a public client ID.
 *  Every other combination renders nothing — never a disabled fake. */
export function isGoogleSignInVisible(input: {
  hostname: string;
  platformHosts: string[];
  enabled: boolean;
  clientId: string;
}): boolean {
  if (!input.enabled || !input.clientId.trim()) return false;
  return hostKind(input.hostname, input.platformHosts) === "platform";
}

export function isGoogleVisibleForConfig(
  hostname: string,
  config: RuntimeConfig,
): boolean {
  return isGoogleSignInVisible({
    hostname,
    platformHosts: effectivePlatformHosts(config),
    enabled: config.googleEnabled,
    clientId: config.googleClientId,
  });
}

/** Platform-host check alone (no Google config leg): the settings
 *  row asks the server for link status on platform hosts even when
 *  Google sign-in is turned off, so a linked account can always
 *  Disconnect (the backend allows unlink while the flag is off). */
export function isPlatformHostForConfig(
  hostname: string,
  config: RuntimeConfig,
): boolean {
  return hostKind(hostname, effectivePlatformHosts(config)) === "platform";
}

/** Start URL for the full-page redirect. returnTo is forced through
 *  the existing safe allowlist here as well as server-side, so this
 *  can never become an open redirect. */
export function buildGoogleStartUrl(input: {
  intent: GoogleIntent;
  rememberMe: boolean;
  returnTo?: string | null;
}): string {
  const params = new URLSearchParams({
    intent: input.intent,
    rememberMe: input.rememberMe ? "true" : "false",
    returnTo: safeTenantReturnTo(input.returnTo),
  });
  return `${env.apiBaseUrl}/identity/auth/google/start?${params.toString()}`;
}

export type GoogleOutcome =
  | "cancelled"
  | "failed"
  | "link-needed"
  | "check-email"
  | "disconnected"
  | "linked"
  | "link-failed"
  | "link-cancelled";

/** Plain words for every way the Google round trip can come back.
 *  Unknown values say nothing (null) rather than inventing a state. */
export function googleOutcomeMessage(
  value: string | null | undefined,
): { tone: "info" | "warning" | "success"; text: string } | null {
  switch (value) {
    case "cancelled":
      return {
        tone: "info",
        text: "Google sign-in was cancelled. You can try again, or use your email and password.",
      };
    case "failed":
      return {
        tone: "warning",
        text: "Google sign-in did not work just now. Please try again, or use your email and password.",
      };
    case "link-needed":
      return {
        tone: "info",
        text: "An account with this email already exists. Sign in with your password below, then connect Google in Settings.",
      };
    case "check-email":
      return {
        tone: "info",
        text: "Please check your email. If your account needs confirming, a link is on its way — tap it to confirm your email, then sign in.",
      };
    case "disconnected":
      return {
        tone: "success",
        text: "Google is disconnected. Sign in with your email and password.",
      };
    case "linked":
      return { tone: "success", text: "Google is connected. You can now sign in with Google." };
    case "link-cancelled":
      return {
        tone: "info",
        text: "Connecting Google was cancelled. Nothing has changed.",
      };
    case "link-failed":
      return {
        tone: "warning",
        text: "Google could not be connected just now. Nothing has changed — please try again.",
      };
    default:
      return null;
  }
}

export interface GooglePending {
  email: string;
  /** Null when Google gave no name — the completion page must ask. */
  displayName: string | null;
  /** Option-A trust verdict: true only for a Google-verified
   *  @gmail.com or Workspace (hd) address. */
  emailConfirmedByGoogle: boolean;
}

/** GET /identity/auth/google/pending — who the completion page is
 *  finishing sign-up for (HttpOnly completion cookie). Expired or
 *  missing pending answers 400 auth.google_pending_expired. */
export async function fetchGooglePending(): Promise<GooglePending> {
  return apiRequest<GooglePending>("/identity/auth/google/pending", {
    auth: "none",
    noRefreshRetry: true,
  });
}

/** Exact POST /complete wire shape (GoogleCompleteResponse). */
interface GoogleCompleteWire {
  outcome: "signed-in" | "check-email";
  emailConfirmationRequired: boolean;
  rememberMe: boolean;
  accessToken?: string | null;
  accessTokenExpiresAt?: string | null;
  user?: SessionUser | null;
  returnTo?: string | null;
}

export type GoogleCompleteResult =
  | {
      outcome: "check-email";
      emailConfirmationRequired: true;
      rememberMe: boolean;
      returnTo: string | null;
    }
  | {
      outcome: "signed-in";
      emailConfirmationRequired: boolean;
      rememberMe: boolean;
      accessToken: string;
      accessTokenExpiresAt?: string;
      user: SessionUser;
      returnTo: string | null;
    };

export function isCheckEmailResult(
  result: GoogleCompleteResult,
): result is Extract<GoogleCompleteResult, { outcome: "check-email" }> {
  return result.outcome === "check-email";
}

/** POST /identity/auth/google/complete — finish a new Google account
 *  with the mandatory mobile number (and a display name when Google
 *  gave none). The pending Google identity is held server-side
 *  (HttpOnly cookie). A signed-in answer is adopted through the one
 *  existing adoptSession path, exactly like password login; a
 *  check-email answer issued no session at all. */
export async function completeGoogleSignUp(
  mobile: string,
  displayName?: string,
): Promise<GoogleCompleteResult> {
  const res = await apiRequest<GoogleCompleteWire>(
    "/identity/auth/google/complete",
    {
      auth: "none",
      noRefreshRetry: true,
      body: displayName?.trim() ? { mobile, displayName: displayName.trim() } : { mobile },
    },
  );
  if (res.outcome === "check-email") {
    return {
      outcome: "check-email",
      emailConfirmationRequired: true,
      rememberMe: res.rememberMe,
      returnTo: res.returnTo ?? null,
    };
  }
  if (res.outcome !== "signed-in" || !res.accessToken || !res.user) {
    // Never pretend sign-in completed on a shape the backend contract
    // does not produce.
    // Client-only code (catalogue: lib/api/problem.ts) — never a
    // backend errorCode.
    throw new ApiProblem(
      502,
      "auth.google_bad_response",
      "Sign-in did not complete. Please try again.",
    );
  }
  adoptSession(
    {
      accessToken: res.accessToken,
      accessTokenExpiresAt: res.accessTokenExpiresAt ?? undefined,
      user: res.user,
    },
    res.rememberMe,
    true,
  );
  return {
    outcome: "signed-in",
    emailConfirmationRequired: res.emailConfirmationRequired,
    rememberMe: res.rememberMe,
    accessToken: res.accessToken,
    accessTokenExpiresAt: res.accessTokenExpiresAt ?? undefined,
    user: res.user,
    returnTo: res.returnTo ?? null,
  };
}

export interface GoogleStatus {
  /** Server truth: config AND the born-dark flag. */
  enabled: boolean;
  linked: boolean;
  /** Client-contract alias of linked (same value, server-sent). */
  connected: boolean;
  /** The Google account email snapshot, when linked. */
  email: string | null;
  linkedAtUtc: string | null;
  /** False for a Google-only account that never set a password. */
  hasPassword: boolean;
}

/** GET /identity/auth/google/status — settings row truth. */
export async function fetchGoogleStatus(): Promise<GoogleStatus> {
  return apiRequest<GoogleStatus>("/identity/auth/google/status", {
    noRefreshRetry: true,
  });
}

export interface GoogleLinkStart {
  /** Same-origin start path (intent=link only — no state, no
   *  authorization URL); navigate here after the password proof.
   *  The HttpOnly correlation cookie set by POST /link plus the
   *  signed-in session authorize the resume server-side. */
  startUrl: string;
}

/** Only a same-origin Google start path may be navigated to — a
 *  backend (or injected) absolute URL is never followed from here. */
export function safeGoogleStartPath(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value, window.location.origin);
    if (url.origin !== window.location.origin) return null;
    if (url.pathname !== "/identity/auth/google/start") return null;
    // Exact shape only: intent=link and nothing else — a start
    // path carrying state (or anything extra) is refused.
    const params = [...url.searchParams.entries()];
    const [only] = params;
    if (params.length !== 1 || !only || only[0] !== "intent" || only[1] !== "link")
      return null;
    return `${url.pathname}?intent=link`;
  } catch {
    return null;
  }
}

/** POST /identity/auth/google/link — prove the existing password
 *  first (never auto-link on email match), then continue to Google. */
export async function beginGoogleLink(password: string): Promise<GoogleLinkStart> {
  return apiRequest<GoogleLinkStart>("/identity/auth/google/link", {
    noRefreshRetry: true,
    body: { password },
  });
}

export interface GoogleDisconnectResult {
  connected: false;
  /** The server always revokes every session on unlink, this
   *  device included, and clears the refresh cookie. */
  sessionsRevoked: true;
}

/** DELETE /identity/auth/google/link — password re-entry again; the
 *  server refuses when Google is the account's only credential. */
export async function disconnectGoogle(
  password: string,
): Promise<GoogleDisconnectResult> {
  return apiRequest<GoogleDisconnectResult>("/identity/auth/google/link", {
    method: "DELETE",
    noRefreshRetry: true,
    body: { password },
  });
}
