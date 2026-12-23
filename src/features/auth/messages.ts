import { ApiProblem } from "@/lib/api/problem";
import { problemMessage } from "@/components/shared";

/**
 * The ONE auth error mapper (auth UX redesign 2026-12-22). Before this,
 * ~7 handlers hardcoded divergent copies of the rate-limit / captcha /
 * network / session strings and matched codes by substring, so a new
 * backend code containing "captcha" or "validation" silently inherited
 * the wrong copy. Matching here is by exact code or exact final segment
 * (`auth.email_not_confirmed`, never `…email_not_confirmed_x`).
 *
 * Deliberate divergence preserved via `surface`: platform credential
 * failure stays fully generic (never which part failed, never account
 * state); tenant sign-in names only the unconfirmed-email state.
 * Locked / inactive are deliberately NOT named on either surface: the
 * backend folds lockout into `auth.invalid_credentials` and never
 * emits `auth.account_inactive` at login (final-auth review M3), and
 * no dormant branch is kept here — a future backend code must not
 * become a user-visible account-state oracle by accident. Naming
 * those states would be a recorded product decision with a contract
 * test, not pre-written copy. Handlers keep only navigation
 * side-effects, keyed off `action`.
 */
export type AuthSurface = "tenant" | "platform";

export type AuthProblemAction =
  | "captcha"
  | "verify-email"
  | "must-change"
  | "enrollment-required"
  | "validation"
  | "rate-limited"
  | "network"
  | "session-expired"
  | "generic";

export interface AuthProblemMessage {
  message: string;
  action: AuthProblemAction;
}

/** Exact code, or exact final dotted segment — never a substring. */
function hasCode(err: ApiProblem, name: string): boolean {
  return err.code === name || err.code.endsWith(`.${name}`);
}

export const RATE_LIMIT_MESSAGE =
  "Too many tries. Please wait a few minutes and try again.";
export const SESSION_ENDED_MESSAGE = "Your session ended. Please sign in again.";

export function authProblemMessage(
  err: unknown,
  surface: AuthSurface,
  opts: {
    /** What the person was trying to do, for the generic fallback. */
    fallback?: string;
    /** Whether the captcha widget can actually load on this screen. */
    captchaEnabled?: boolean;
  } = {},
): AuthProblemMessage {
  const generic =
    opts.fallback ??
    (surface === "platform"
      ? "Sign-in failed. Check your email, password and code, then try again."
      : "Email/mobile or password is not correct. Please check and try again.");
  if (!(err instanceof ApiProblem)) return { message: generic, action: "generic" };

  if (err.code.startsWith("network."))
    return { message: err.detail, action: "network" };
  if (err.isRateLimited)
    return { message: RATE_LIMIT_MESSAGE, action: "rate-limited" };

  // Catalogue codes: auth.captcha_required (solve one first) and
  // auth.captcha_failed (the solved one was refused) — both must
  // reveal/keep the widget, or the next attempt fails once more.
  if (hasCode(err, "captcha_required") || hasCode(err, "captcha_failed")) {
    return {
      message: opts.captchaEnabled
        ? surface === "platform"
          ? "Please complete the security check below, then try again."
          : "Please complete the security check below, then sign in again."
        : surface === "platform"
          ? "Sign-in needs an extra security check that could not load here. Please reload this page, or contact the platform owner."
          : "Sign-in needs an extra security check that could not load here. Please reload this page, or contact support for help signing in.",
      action: "captcha",
    };
  }
  if (err.code === "auth.must_change_password")
    return {
      message:
        "First, choose your own password. Sign in with the one-time password you were given.",
      action: "must-change",
    };
  if (err.code === "auth.mfa_enrollment_required")
    return {
      message:
        "Your password is correct. This server requires an authenticator app for platform sign-in.",
      action: "enrollment-required",
    };
  if (err.code === "auth.session_expired")
    return {
      message:
        surface === "platform"
          ? "Your session ended. Please sign in again, then start authenticator setup again."
          : SESSION_ENDED_MESSAGE,
      action: "session-expired",
    };

  // Tenant-only named states. Platform never reveals these, and
  // locked/inactive fall through to the generic credential message
  // on both surfaces (see header, M3).
  if (surface === "tenant") {
    if (hasCode(err, "email_not_confirmed"))
      return {
        message:
          "Please confirm your email first. Use the confirmation link in your email, or send a new one below.",
        action: "verify-email",
      };
    if (err.code === "auth.google_pending_expired")
      return {
        message: "For your safety, the Google sign-up step ended. Start again — it only takes a moment.",
        action: "generic",
      };
    if (err.code === "auth.google_completion_conflict")
      return {
        // Enumeration-safe: never reveal which detail is taken.
        message:
          "We could not finish creating your account with those details. Please check them and try again — or sign in if you already have an account.",
        action: "generic",
      };
    if (hasCode(err, "wrong_current_password"))
      return {
        message:
          "The password you were given is not correct. Please check it and try again.",
        action: "generic",
      };
  }

  // A validation refusal names what to fix (OB-09 field errors via the
  // shared mapper) — it is NOT a dead link or a credential failure.
  // The backend's catalogue code is validation.failed; *.validation is
  // kept for any emitter using that shape. (hasCode alone would miss
  // validation.failed: its final segment is "failed".)
  if (err.code === "validation.failed" || hasCode(err, "validation"))
    return { message: problemMessage(err), action: "validation" };

  return { message: generic, action: "generic" };
}
