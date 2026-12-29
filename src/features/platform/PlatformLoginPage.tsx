import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ThemeToggle } from "@/lib/theme/ThemeToggle";
import { Field } from "@/components/shared";
import {
  getPlatformMustChangePassword,
  getPlatformToken,
  hasPendingLogout,
  hasPlatformSessionHint,
  safePlatformReturnTo,
  setPlatformMustChangePassword,
  subscribeSession,
} from "@/lib/auth/session";
import { probePlatformSession } from "@/lib/api/client";
import { ApiProblem } from "@/lib/api/problem";
import {
  AUTH_LINK_CLASS,
  AUTH_PRIMARY_CLASS,
  AUTH_SECONDARY_CLASS,
  AuthenticatorCodeInput,
  ErrorSummary,
  InlineAlert,
  PasswordInput,
  ReadOnlyIdentity,
  RememberMeField,
} from "@/features/auth/components";
import { authProblemMessage } from "@/features/auth/messages";
import {
  CaptchaWidget,
  captchaNotice,
  type CaptchaConfig,
  type CaptchaStatus,
} from "@/features/auth/captcha";
import {
  adoptPlatformSession,
  getPlatformCaptchaConfig,
  platformLogin,
  platformMfaConfirm,
  platformMfaSetup,
  platformMfaSetupWithToken,
  type PlatformLoginResult,
} from "./api";
import { qrSvgPath } from "@/features/tables/qr";

type View = "login" | "enroll" | "token" | "confirm";

/**
 * Platform captcha state. Config comes from getPlatformCaptchaConfig,
 * which tries the platform-plane endpoint first and falls back to the
 * tenant-plane config, so either backend generation works. Widget
 * behaviour mirrors the tenant sign-in: "always" shows up front,
 * "onSuspicious" after the server asks, spent tokens are never replayed.
 */
function usePlatformCaptcha() {
  const [config, setConfig] = useState<CaptchaConfig | null>(null);
  const [requiredByServer, setRequiredByServer] = useState(false);
  const [token, setToken] = useState<string | null>(null);
  const [resetKey, setResetKey] = useState(0);
  const [widgetFailed, setWidgetFailed] = useState(false);
  useEffect(() => {
    let live = true;
    void getPlatformCaptchaConfig().then((c) => {
      if (live) setConfig(c);
    });
    return () => {
      live = false;
    };
  }, []);
  // Same five honest states as the tenant hook (captcha.tsx):
  // disabled ≠ config-unavailable ≠ provider-unavailable ≠
  // load-failed; only a showing unsolved widget blocks submit.
  const usable =
    !!config?.enabled &&
    !!config.provider &&
    ["turnstile", "hcaptcha", "recaptcha"].includes(config.provider.toLowerCase()) &&
    !!config.siteKey;
  const required = config?.mode === "always" || requiredByServer;
  const showWidget = usable && required;
  const status: CaptchaStatus =
    config === null
      ? "loading"
      : config.unavailable
        ? "config-unavailable"
        : !config.enabled
          ? "disabled"
          : !usable
            ? "provider-unavailable"
            : widgetFailed && required
              ? "load-failed"
              : "ready";
  return {
    config,
    status,
    required,
    showWidget,
    widgetFailed,
    onWidgetFailed: () => {
      setToken(null);
      setWidgetFailed(true);
    },
    retryWidget: () => {
      setWidgetFailed(false);
      setResetKey((k) => k + 1);
    },
    token,
    require: () => setRequiredByServer(true),
    reset: () => {
      setToken(null);
      setWidgetFailed(false);
      setResetKey((k) => k + 1);
    },
    setToken,
    blocked: showWidget && !token && !widgetFailed,
    resetKey,
  };
}

/**
 * Platform staff sign-in — staff only, never linked from public pages.
 * Whether an authenticator is required depends on server configuration
 * (production sets RequireMfa), so the copy never promises password-only
 * sign-in: staff who have set one up enter their code, first-time staff
 * set one up, and a person handed an enrollment token by an admin redeems
 * it here. Failures show one plain message — never which part failed.
 */
export default function PlatformLoginPage() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  // G-02: return to the platform screen the guard sent us from (same-app
  // platform paths only — never an open redirect).
  const returnTo = safePlatformReturnTo(params.get("returnTo"));
  // Remembered platform login survives reload/restart: with the
  // signed-in hint present, probe the refresh cookie once on mount
  // (boot already did on this path; the client once-gates it) and go
  // straight in when it answers. No hint = anonymous visitor = ZERO
  // auth calls (P2-1: no refresh, no 401 console noise); the hint is
  // set at credential sign-in and cleared on logout/expiry, and a
  // stale hint's refused probe clears it inside the client. The one
  // exception is a pending-logout marker, retried instead of
  // refreshing so an unconfirmed sign-out cannot resurrect.
  const platformToken = useSyncExternalStore(subscribeSession, getPlatformToken);
  // One-time password (REV-C-01/C-06): the server will not issue a
  // platform session until it is changed through the tenant flow.
  // Route there first — sign in with the same email/password and the
  // tenant guard goes straight to "Choose your own password" — then
  // come back here. Never strand the person on this form or in a
  // shell of refused calls.
  const mustChangePassword = useSyncExternalStore(
    subscribeSession,
    getPlatformMustChangePassword,
  );
  useEffect(() => {
    if (mustChangePassword && !platformToken)
      navigate("/login?mustChange=1", { replace: true });
  }, [mustChangePassword, platformToken, navigate]);
  const probedRef = useRef(false);
  useEffect(() => {
    if (probedRef.current) return;
    probedRef.current = true;
    if (
      !getPlatformToken() &&
      (hasPlatformSessionHint() || hasPendingLogout("platform"))
    )
      void probePlatformSession();
  }, []);
  // ?setup=1 is the deliberate already-signed-in authenticator setup
  // entry (linked from the platform shell): stay on this page for it
  // instead of bouncing into the workspace.
  const setupIntent = params.get("setup") === "1";
  useEffect(() => {
    if (platformToken && !setupIntent) navigate(returnTo, { replace: true });
  }, [platformToken, navigate, returnTo, setupIntent]);
  const [view, setView] = useState<View>(params.get("setup") === "1" ? "enroll" : "login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  // "Remember me on this device", ticked by default (owner directive
  // 2026-12-13). Chosen on the password step and carried through every
  // follow-up call (MFA setup/confirm), because confirm is what issues
  // the signed-in token after enrollment.
  const [rememberMe, setRememberMe] = useState(true);
  const [code, setCode] = useState("");
  const [enrollmentToken, setEnrollmentToken] = useState("");
  const [enrollmentUri, setEnrollmentUri] = useState("");
  /** Manual-entry key from the enrollment-begin response
   *  (manualEntryKey). Memory-only for this screen: never logged,
   *  never stored; cleared when leaving the confirm view. */
  const [manualEntryKey, setManualEntryKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [keyCopied, setKeyCopied] = useState(false);
  const [keyRevealed, setKeyRevealed] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const [enrolled, setEnrolled] = useState(false);
  const [submitCount, setSubmitCount] = useState(0);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const pendingSession = useRef<PlatformLoginResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string | undefined>>({});
  /** Set when enrollmentUri came from platformLogin (MFA optional during sign-in),
   *  not from enroll/token flows where setup is required. */
  const [mfaOptionalFromLogin, setMfaOptionalFromLogin] = useState(false);
  const captcha = usePlatformCaptcha();
  /** Deliberate view switches start clean: an error from the previous
   *  view must not greet the person on the next one. (The
   *  enrollment-required path sets view + guidance directly.) */
  const goToView = (next: View, opts: { keepSecret?: boolean } = {}) => {
    // Single state-clearing transition for every view change: the
    // one-time secret, typed code/token and errors never leak into
    // the next step. Password is kept only while moving forward into
    // setup/confirm (those calls resend it); returning to sign-in
    // from confirm clears it too.
    if (!opts.keepSecret) {
      setEnrollmentUri("");
      setManualEntryKey("");
    }
    setKeyCopied(false);
    setKeyRevealed(false);
    setCopyFailed(false);
    setCode("");
    setEnrollmentToken("");
    setMfaOptionalFromLogin(false);
    setError(null);
    setFieldErrors({});
    setSubmitCount(0);
    if (next === "login" && view === "confirm") setPassword("");
    setView(next);
  };
  // Step heading receives focus on every view change so keyboard and
  // screen-reader users are told which step they are on.
  const firstRender = useRef(true);
  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    headingRef.current?.focus();
  }, [view, enrolled]);
  // "Copied" is a momentary confirmation, not a permanent state.
  useEffect(() => {
    if (!keyCopied) return;
    const t = setTimeout(() => setKeyCopied(false), 3000);
    return () => clearTimeout(t);
  }, [keyCopied]);
  const captchaToken = captcha.token ?? undefined;

  const genericError = "Sign-in failed. Check your email, password and code, then try again.";

  /** Validate first, at the field, before any request is sent. */
  function validate(opts: { codeRequired?: boolean; tokenRequired?: boolean } = {}): boolean {
    const errs: Record<string, string | undefined> = {};
    if (!email.trim()) errs.email = "Please write your staff email.";
    else if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim()))
      errs.email = "That email does not look right.";
    if (!password) errs.password = "Please write your password.";
    // Only validate the code where its field is on screen (login /
    // confirm): a stale mistyped code from the login view must not
    // silently block the token/enroll views, where no code field
    // exists to show the error on.
    const trimmedCode = code.trim();
    if (opts.codeRequired && !trimmedCode) errs.code = "Please write the 6-digit code from the app.";
    else if ((view === "login" || view === "confirm") && trimmedCode && !/^\d{6}$/.test(trimmedCode))
      errs.code = "The code is 6 digits, like 123456.";
    if (opts.tokenRequired && !enrollmentToken.trim())
      errs.token = "Please paste the enrollment token you were given.";
    setFieldErrors(errs);
    if (Object.keys(errs).length > 0) {
      setSubmitCount((c) => c + 1);
      const firstId = errs.email
        ? "pl-email"
        : errs.password
          ? "pl-password"
          : errs.code
            ? "pl-code"
            : "pl-token";
      // Focus after the error renders.
      requestAnimationFrame(() => document.getElementById(firstId)?.focus());
      return false;
    }
    return true;
  }

  function failureMessage(e: unknown, fallback = genericError): string {
    // A spent captcha token must never be replayed: reset after ANY
    // failed attempt that consumed one, not only captcha refusals.
    if (captcha.token) captcha.reset();
    const mapped = authProblemMessage(e, "platform", {
      fallback,
      captchaEnabled: captcha.status === "ready",
    });
    if (mapped.action === "captcha") captcha.require();
    return mapped.message;
  }

  function finish(result: PlatformLoginResult | null | undefined): boolean {
    if (adoptPlatformSession(result, rememberMe)) {
      navigate(returnTo, { replace: true });
      return true;
    }
    if (getPlatformMustChangePassword()) {
      navigate("/login?mustChange=1", { replace: true });
      return true;
    }
    return false;
  }

  /** auth.must_change_password from login/confirm/setup: flag it and
   *  route to the tenant change-password flow first. */
  function handleMustChange(err: unknown): boolean {
    if (err instanceof ApiProblem && err.code.includes("auth.must_change_password")) {
      setPlatformMustChangePassword(true);
      navigate("/login?mustChange=1", { replace: true });
      return true;
    }
    return false;
  }

  async function onLogin(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (!validate()) return;
    setBusy(true);
    setError(null);
    try {
      const result = await platformLogin({ email: email.trim(), password, code: code.trim() || undefined, captchaToken, rememberMe });
      if (result?.mustChangePassword) {
        adoptPlatformSession(result, rememberMe); // flags must-change, adopts nothing
        navigate("/login?mustChange=1", { replace: true });
      } else if (result?.accessToken) {
        adoptPlatformSession(result, rememberMe);
        navigate(returnTo, { replace: true });
      } else if (result?.enrollmentUri) {
        // MFA setup is pending but optional during sign-in — let the user
        // choose to set it up now or skip and continue without MFA.
        setEnrollmentUri(result.enrollmentUri);
        setManualEntryKey(result.manualEntryKey?.trim() ?? "");
        setKeyCopied(false);
        setKeyRevealed(false);
        setCopyFailed(false);
        setCode("");
        setEnrollmentToken("");
        setError(null);
        setFieldErrors({});
        setView("confirm");
        setMfaOptionalFromLogin(true);
      } else {
        setError(genericError);
      }
    } catch (err) {
      if (handleMustChange(err)) {
        // routed to tenant change-password first
      } else if (err instanceof ApiProblem && err.code === "auth.mfa_enrollment_required") {
        // Password + platform membership already proven, and this server
        // requires an authenticator. A password alone can no longer
        // START setup (that would let a stolen password attach an
        // attacker's authenticator): setup needs an enrollment token
        // from another admin, or an already signed-in platform session.
        goToView("token");
        setError(
          "Your password is correct. This server requires an authenticator app, and a password alone cannot start setting one up. Enter an enrollment token from another admin below. Still on a one-time password? Use \"Change password first\" below, then come back and sign in again.",
        );
      } else {
        setError(failureMessage(err));
      }
    } finally {
      setBusy(false);
    }
  }

  // 409 from either setup path means "already enrolled" and is safe to
  // name plainly: the backend returns it only after the password AND
  // (signed-in platform session | enrollment token) are proven, so it
  // reveals nothing to someone who has not already authenticated.
  const alreadyEnrolledError =
    "Your authenticator is already set up for this account, so setup cannot start again. Sign in with the 6-digit code from your authenticator app. If you lost that phone or app, ask another platform owner to reset your authenticator, then set it up again.";

  async function onStartSetup(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (!validate()) return;
    setBusy(true);
    setError(null);
    try {
      const result = await platformMfaSetup({ email: email.trim(), password, captchaToken, rememberMe });
      if (result?.enrollmentUri) {
        setEnrollmentUri(result.enrollmentUri);
        setManualEntryKey(result.manualEntryKey?.trim() ?? "");
        setKeyCopied(false);
        setKeyRevealed(false);
        setCopyFailed(false);
        setCode("");
        setEnrollmentToken("");
        setError(null);
        setFieldErrors({});
        setView("confirm");
      } else if (!finish(result)) {
        setError(genericError);
      }
    } catch (err) {
      if (handleMustChange(err)) return;
      if (err instanceof ApiProblem && err.isConflict) {
        setError(alreadyEnrolledError);
        return;
      }
      setError(
        failureMessage(
          err,
          "Setup could not start. A password alone is not enough to set up an authenticator — sign in first where this server allows it, or use an enrollment token from another admin.",
        ),
      );
    } finally {
      setBusy(false);
    }
  }

  /** Redeem an enrollment token an admin issued for this account.
   *  Success answers with the same enrollment URI as ordinary setup, so
   *  it flows into the same QR + confirm screen. */
  async function onStartSetupWithToken(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (!validate({ tokenRequired: true })) return;
    setBusy(true);
    setError(null);
    try {
      const result = await platformMfaSetupWithToken({
        email: email.trim(),
        password,
        captchaToken,
        rememberMe,
        enrollmentToken: enrollmentToken.trim(),
      });
      if (result?.enrollmentUri) {
        setEnrollmentUri(result.enrollmentUri);
        setManualEntryKey(result.manualEntryKey?.trim() ?? "");
        setKeyCopied(false);
        setKeyRevealed(false);
        setCopyFailed(false);
        setCode("");
        setEnrollmentToken("");
        setError(null);
        setFieldErrors({});
        setView("confirm");
      } else if (!finish(result)) {
        setError(genericError);
      }
    } catch (err) {
      if (handleMustChange(err)) return;
      if (err instanceof ApiProblem && err.isConflict) {
        setError(alreadyEnrolledError);
        return;
      }
      setError(
        failureMessage(
          err,
          "That did not work. Check your email, password and the enrollment token — the token may have expired. Ask the admin for a new one if needed.",
        ),
      );
    } finally {
      setBusy(false);
    }
  }

  async function onConfirm(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (!validate({ codeRequired: true })) return;
    setBusy(true);
    setError(null);
    try {
      // Confirm answers with a signed-in token directly. Never replay the
      // same one-time code into a second login call — replay protection
      // would refuse it.
      const result = await platformMfaConfirm({ email: email.trim(), password, code: code.trim(), captchaToken, rememberMe });
      if (result?.accessToken) {
        // Enrollment success is confirmed on screen before entering
        // the workspace — never a silent navigate. The session is
        // adopted only when the person continues, so the workspace
        // guard cannot bounce them mid-confirmation.
        setEnrolled(true);
        setEnrollmentUri("");
        setManualEntryKey("");
        setCode("");
        pendingSession.current = result;
      } else if (!finish(result)) setError(genericError);
    } catch (err) {
      if (!handleMustChange(err)) setError(failureMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="platform-login-shell flex min-h-screen items-center justify-center bg-brand-deep px-4 py-6">
      <div className="platform-login-card w-full max-w-md rounded-card bg-surface p-4 shadow-pop sm:p-5">
        <div className="mb-5 flex items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
          <span className="flex h-11 w-11 items-center justify-center rounded-card bg-brand text-on-brand">
            <ShieldCheck className="h-6 w-6" aria-hidden />
          </span>
          <div>
            <p className="text-xl font-semibold text-ink">Dastarkhwan Platform</p>
            <p className="text-sm text-muted">Staff only. This area manages every business on Dastarkhwan.</p>
          </div>
          </div>
          <ThemeToggle className="shrink-0 px-2 text-xs" disabled={busy} />
        </div>

        {/* One primary banner at a time; a live error outranks URL notes. */}
        {error ? (
          <div className="mb-4">
            <InlineAlert tone="danger">{error}</InlineAlert>
          </div>
        ) : params.get("logoutFailed") ? (
          <div className="mb-4">
            <InlineAlert tone="warning">
              You are signed out on this device, but we could not confirm the sign-out with the
              server. We will keep retrying it. On a shared device, please close the browser too.
            </InlineAlert>
          </div>
        ) : params.get("changed") ? (
          <div className="mb-4">
            <InlineAlert tone="success">
              Password changed. Please sign in again with your new password.
            </InlineAlert>
          </div>
        ) : params.get("expired") ? (
          <div className="mb-4">
            <InlineAlert tone="warning">Your session ended. Please sign in again.</InlineAlert>
          </div>
        ) : null}
        <h1 ref={headingRef} tabIndex={-1} className="mb-3 text-lg font-semibold text-ink outline-none">
          {enrolled
            ? "Authenticator set up"
            : view === "confirm"
              ? "Confirm your authenticator"
              : view === "enroll"
                ? "Set up your authenticator"
                : view === "token"
                  ? "Use your enrollment token"
                  : "Platform sign-in"}
        </h1>
        <ErrorSummary
          errors={{
            "pl-email": fieldErrors.email,
            "pl-password": fieldErrors.password,
            "pl-code": fieldErrors.code,
            "pl-token": fieldErrors.token,
          }}
          submitCount={submitCount}
        />

        {enrolled ? (
          <div>
            <div className="mb-4">
              <InlineAlert tone="success">
                Authenticator set up for <bdi>{email.trim()}</bdi>. You are signed in — from now
                on, sign in with your password and the 6-digit code from the app.
              </InlineAlert>
            </div>
            <Button
              type="button"
              size="lg"
              className={AUTH_PRIMARY_CLASS}
              onClick={() => {
                // Never a silent no-op: if the session cannot be
                // adopted here, say so and offer the way back.
                if (!pendingSession.current || !finish(pendingSession.current)) {
                  setError(
                    "Your authenticator is set up, but we could not finish signing you in here. Please sign in again with your password and the 6-digit code from the app.",
                  );
                }
              }}
            >
              Continue to the platform
            </Button>
            {error ? (
              <Button
                type="button"
                variant="outline"
                size="lg"
                className={`mt-3 ${AUTH_PRIMARY_CLASS}`}
                onClick={() => {
                  pendingSession.current = null;
                  setEnrolled(false);
                  setPassword("");
                  setCode("");
                  goToView("login");
                }}
              >
                Back to sign in
              </Button>
            ) : null}
          </div>
        ) : view === "confirm" ? (
          <form noValidate onSubmit={onConfirm}>
            <ReadOnlyIdentity
              label="Staff email"
              value={email.trim()}
              status={{ state: "pending", label: "Authenticator: not set up yet" }}
              className="mb-3"
            />
            <div className="mb-4 rounded-control bg-brand-soft p-3">
              <p className="mb-2 text-sm font-medium text-ink">Set up your authenticator app</p>
              <ol className="mb-3 list-decimal space-y-1 ps-5 text-sm text-muted">
                <li>Install an authenticator app on your phone (for example Google Authenticator or Microsoft Authenticator).</li>
                <li>In the app, tap <span className="font-medium text-ink">+</span> and scan this QR code — or choose "Enter a setup key" and type the key below.</li>
                <li>The app now shows a 6-digit code that changes every 30 seconds. Type that code below.</li>
              </ol>
              <p className="mb-3 text-sm text-muted">
                No code is sent to you by email or SMS — the app on your phone makes the codes.
              </p>
              <div className="mb-3 flex justify-center">
                <QrImage value={enrollmentUri} />
              </div>
              <p className="mb-1 text-sm text-muted" id="pl-setup-key-label">
                Setup key (if you cannot scan):
              </p>
              <p className="mb-2 text-sm font-medium text-warning">
                Keep this key secret. Do not share it with anyone.
              </p>
              {keyRevealed ? (
                <p
                  aria-labelledby="pl-setup-key-label"
                  className="break-all rounded-control bg-surface px-2 py-1.5 font-mono text-sm font-semibold tracking-wider text-ink"
                >
                  {setupKey(manualEntryKey, enrollmentUri)}
                </p>
              ) : (
                <p className="rounded-control bg-surface px-2 py-1.5 font-mono text-sm font-semibold tracking-wider text-muted" aria-hidden>
                  •••• •••• •••• ••••
                </p>
              )}
              <div className="mt-2 flex gap-2">
                <Button
                  type="button"
                  variant="outline"
                  aria-pressed={keyRevealed}
                  className={`${AUTH_SECONDARY_CLASS} flex-1`}
                  disabled={busy}
                  onClick={() => setKeyRevealed((r) => !r)}
                >
                  {keyRevealed ? "Hide setup key" : "Show setup key"}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  aria-live="polite"
                  className={`${AUTH_SECONDARY_CLASS} flex-1`}
                  disabled={busy}
                  onClick={() => {
                    const secret = rawSetupKey(manualEntryKey, enrollmentUri);
                    setCopyFailed(false);
                    // Clipboard may be unavailable (insecure context /
                    // older WebView) or refuse: never throw, never
                    // fail silently — reveal the key for manual copy.
                    if (!navigator.clipboard?.writeText) {
                      setKeyRevealed(true);
                      setCopyFailed(true);
                      return;
                    }
                    void navigator.clipboard.writeText(secret).then(
                      () => setKeyCopied(true),
                      () => {
                        setKeyCopied(false);
                        setKeyRevealed(true);
                        setCopyFailed(true);
                      },
                    );
                  }}
                >
                  {keyCopied ? "Setup key copied" : "Copy setup key"}
                </Button>
              </div>
              {copyFailed ? (
                <p role="alert" className="mt-2 text-sm font-medium text-danger">
                  Copying did not work here. The key is shown above — select it and copy it by
                  hand.
                </p>
              ) : null}
            </div>
            <AuthenticatorCodeInput
              id="pl-code"
              label="Code from the app"
              helper="The 6-digit code your authenticator app is showing now."
              error={fieldErrors.code}
              value={code}
              disabled={busy}
              onChange={(v) => {
                setCode(v);
                setFieldErrors((prev) => ({ ...prev, code: undefined }));
              }}
            />
            {captcha.showWidget ? (
              <CaptchaWidget
                key={captcha.resetKey}
                config={captcha.config}
                onToken={captcha.setToken}
                onLoadFailed={captcha.onWidgetFailed}
                onRetry={captcha.retryWidget}
              />
            ) : captchaNotice(captcha) ? (
              <p role="alert" className="mb-4 text-sm font-medium text-warning">
                {captchaNotice(captcha)}
              </p>
            ) : null}
            <Button type="submit" size="lg" className={AUTH_PRIMARY_CLASS} disabled={busy || captcha.blocked}>
              {busy ? "Please wait…" : captcha.blocked ? "Complete the security check first" : "Confirm and sign in"}
            </Button>
            {mfaOptionalFromLogin ? (
              <div className="mt-3 border-t border-line pt-3">
                <p className="mb-2 text-sm text-muted">
                  The server asked for authenticator setup before sign-in and did not issue a
                  sign-in token, so skipping cannot sign you in. Set up the authenticator
                  above, or go back and sign in again.
                </p>
                <Button
                  type="button"
                  variant="outline"
                  className={AUTH_SECONDARY_CLASS}
                  disabled={busy}
                  onClick={() => {
                    setMfaOptionalFromLogin(false);
                    goToView("login");
                  }}
                >
                  Back to sign in
                </Button>
              </div>
            ) : null}
            {!mfaOptionalFromLogin ? (
              <Button type="button" variant="ghost" className={`mt-2 ${AUTH_SECONDARY_CLASS}`} disabled={busy} onClick={() => goToView("login")}>
                Back to sign in
              </Button>
            ) : null}
          </form>
        ) : (
          <form
            noValidate
            onSubmit={view === "enroll" ? onStartSetup : view === "token" ? onStartSetupWithToken : onLogin}
          >
            <Field label="Email" htmlFor="pl-email" error={fieldErrors.email}>
              <Input
                id="pl-email"
                type="email"
                inputMode="email"
                autoComplete="username"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                value={email}
                disabled={busy}
                onChange={(e) => {
                  setEmail(e.target.value);
                  setFieldErrors((prev) => ({ ...prev, email: undefined }));
                }}
              />
            </Field>
            <Field label="Password" htmlFor="pl-password" error={fieldErrors.password}>
              <PasswordInput
                label="Password"
                id="pl-password"
                autoComplete="current-password"
                value={password}
                disabled={busy}
                onChange={(e) => {
                  setPassword(e.target.value);
                  setFieldErrors((prev) => ({ ...prev, password: undefined }));
                }}
              />
            </Field>
            {view === "login" ? (
              <AuthenticatorCodeInput
                id="pl-code"
                label="Authenticator code"
                optional
                helper="The 6-digit code from your authenticator app, if you set one up."
                error={fieldErrors.code}
                value={code}
                disabled={busy}
                onChange={(v) => {
                  setCode(v);
                  setFieldErrors((prev) => ({ ...prev, code: undefined }));
                }}
              />
            ) : null}
            {view === "token" ? (
              <>
                <Field
                  label="Enrollment token"
                  htmlFor="pl-token"
                  helper="The token an admin gave you for setting up your authenticator."
                  error={fieldErrors.token}
                >
                  <Input
                    id="pl-token"
                    autoComplete="off"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    value={enrollmentToken}
                    disabled={busy}
                    onChange={(e) => {
                      setEnrollmentToken(e.target.value);
                      setFieldErrors((prev) => ({ ...prev, token: undefined }));
                    }}
                  />
                </Field>
                <p className="mb-3 text-sm text-muted">
                  Enter your staff email, password and the token. We will show a QR code and setup key for your
                  authenticator app; after you confirm the code it shows, you are signed in.
                </p>
                <p className="mb-3 text-sm text-muted">
                  Still on a one-time password? Change it first, then come back and sign in here:
                </p>
                <Link
                  to="/login?mustChange=1"
                  aria-disabled={busy || undefined}
                  onClick={busy ? (e) => e.preventDefault() : undefined}
                  className={`mb-3 inline-flex min-h-touch lg:min-h-control items-center rounded-control border border-line px-4 font-semibold text-brand ${busy ? "pointer-events-none opacity-60" : ""}`}
                >
                  Change password first
                </Link>
              </>
            ) : null}
            {view === "enroll" ? (
              <p className="mb-3 text-sm text-muted">
                This only works while you are already signed in to the platform in this browser —
                for safety, a password alone cannot start authenticator setup. Enter your staff
                email and password and we will show a QR code and setup key; after you confirm the
                code it shows, you are signed in. If you are not signed in, go back and use an
                enrollment token from another admin instead.
              </p>
            ) : null}
            <RememberMeField
              id="pl-remember-me"
              checked={rememberMe}
              disabled={busy}
              onChange={(e) => setRememberMe(e.target.checked)}
            />
            {captcha.showWidget ? (
              <CaptchaWidget
                key={captcha.resetKey}
                config={captcha.config}
                onToken={captcha.setToken}
                onLoadFailed={captcha.onWidgetFailed}
                onRetry={captcha.retryWidget}
              />
            ) : captchaNotice(captcha) ? (
              <p role="alert" className="mb-4 text-sm font-medium text-warning">
                {captchaNotice(captcha)}
              </p>
            ) : null}
            <Button type="submit" size="lg" className={AUTH_PRIMARY_CLASS} disabled={busy || captcha.blocked}>
              {busy
                ? "Please wait…"
                : captcha.blocked
                  ? "Complete the security check first"
                  : view === "enroll" || view === "token"
                    ? "Start authenticator setup"
                    : "Sign in"}
            </Button>
            {view === "login" ? (
              <>
                <div className="mt-4 rounded-control bg-brand-soft p-3 text-center">
                  <p className="mb-2 text-sm text-ink">
                    <span className="font-semibold">First time here?</span> Sign in above with your email and
                    password. If this server requires an authenticator and you have not set one up,
                    sign-in will ask for an enrollment token from another admin — a password alone
                    cannot start setup:
                  </p>
                  {getPlatformToken() ? (
                    <Button type="button" variant="outline" className={AUTH_SECONDARY_CLASS} disabled={busy} onClick={() => goToView("enroll")}>
                      Set up my authenticator
                    </Button>
                  ) : null}
                  <Button type="button" variant="outline" className={`mt-2 ${AUTH_SECONDARY_CLASS}`} disabled={busy} onClick={() => goToView("token")}>
                    I have an enrollment token
                  </Button>
                  <Link
                    to="/login?mustChange=1"
                    aria-disabled={busy || undefined}
                    onClick={busy ? (e) => e.preventDefault() : undefined}
                    className={`mt-2 inline-flex min-h-touch lg:min-h-control w-full items-center justify-center rounded-control px-4 font-semibold text-brand underline-offset-4 hover:underline ${busy ? "pointer-events-none opacity-60" : ""}`}
                  >
                    Given a one-time password? Change password first
                  </Link>
                </div>
                <p className="mt-3 text-center text-sm">
                  <Link
                    to="/forgot-password?return=platform"
                    aria-disabled={busy || undefined}
                    onClick={busy ? (e) => e.preventDefault() : undefined}
                    className={`${AUTH_LINK_CLASS} underline-offset-4 hover:underline ${busy ? "pointer-events-none opacity-60" : ""}`}
                  >
                    Forgot your password?
                  </Link>
                </p>
              </>
            ) : (
              <Button type="button" variant="ghost" className={`mt-2 ${AUTH_SECONDARY_CLASS}`} disabled={busy} onClick={() => goToView("login")}>
                Back to sign in
              </Button>
            )}
          </form>
        )}
      </div>
    </main>
  );
}

/** The raw manual-entry key to copy: the backend's explicit
 *  manualEntryKey when present. URI parsing is ONLY a contract-compat
 *  fallback for an older backend that does not send the field yet
 *  (and for a login response carrying an enrollment URI without one);
 *  new backends always send manualEntryKey at enrollment-begin. */
function rawSetupKey(manualEntryKey: string, enrollmentUri: string): string {
  if (manualEntryKey) return manualEntryKey;
  return /[?&]secret=([^&]+)/.exec(enrollmentUri)?.[1] ?? enrollmentUri;
}

/** Groups the manual-entry key in fours so it can be typed into an
 *  authenticator app by hand. */
function setupKey(manualEntryKey: string, enrollmentUri: string): string {
  return rawSetupKey(manualEntryKey, enrollmentUri).replace(/(.{4})/g, "$1 ").trim();
}

/** Scannable QR of the otpauth URI, rendered with the vendored table-QR
 *  encoder (no extra dependency). If encoding fails, say so plainly —
 *  never a silent blank — and the setup key below still works by hand. */
function QrImage({ value }: { value: string }) {
  try {
    const qr = qrSvgPath(value);
    return (
      <svg
        viewBox={qr.viewBox}
        role="img"
        aria-label="QR code for authenticator setup"
        className="h-44 w-44 rounded-control bg-white p-2"
      >
        <rect width="100%" height="100%" fill="#fff" />
        <path d={qr.path} fill="#000" />
      </svg>
    );
  } catch {
    return (
      <p
        role="alert"
        className="rounded-control bg-danger/10 px-3 py-2 text-center text-sm font-medium text-danger"
      >
        The QR code could not be shown. Use the setup key below instead — in your
        authenticator app, choose "Enter a setup key" and type that key.
      </p>
    );
  }
}
