import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { CheckCircle2, MailCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/shared";
import {
  AUTH_LINK_CLASS,
  AUTH_PRIMARY_CLASS,
  ErrorSummary,
  InlineAlert,
  PasswordInput,
  ReadOnlyIdentity,
  RememberMeField,
  StateHeading,
  useResendCooldown,
} from "./components";
import { authProblemMessage } from "./messages";

// Re-exported for existing importers (platform login, settings, users);
// the primitives themselves now live in ./components.
export { ErrorSummary, InlineAlert, PasswordInput, RememberMeField };
import { ApiProblem } from "@/lib/api/problem";
import {
  activateEmployee,
  changePassword,
  forgotPassword,
  login,
  logout,
  register as registerApi,
  resendVerification,
  resetPassword,
  verifyEmail,
} from "./api";
import {
  emailSchema,
  loginSchema,
  PASSWORD_HELPER,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  PASSWORD_TOO_LONG,
  PASSWORD_TOO_SHORT,
  isValidPakistaniMobile,
  registerSchema,
  resetSchema,
  type LoginInput,
  type RegisterInput,
} from "./schemas";
import { CaptchaWidget, captchaNotice, useCaptcha } from "./captcha";
import { GoogleSignInButton } from "./googleButton";
import {
  completeGoogleSignUp,
  fetchGooglePending,
  googleOutcomeMessage,
  isCheckEmailResult,
  type GooglePending,
} from "./googleApi";
import { useTenantSession } from "@/lib/auth/useSession";
import {
  getTenantSession,
  hasPendingLogout,
  hasSessionHint,
  safeTenantReturnTo,
} from "@/lib/auth/session";
import { probeTenantSession } from "@/lib/api/client";
import { resetServerDownCircuit } from "@/lib/api/circuit";

/** Plain-words result of a Google round trip (?google=cancelled etc.).
 *  Unknown values render nothing; no internal detail ever rides the URL. */
function GoogleOutcomeBanner({ value }: { value: string | null }) {
  const message = googleOutcomeMessage(value);
  if (!message) return null;
  return (
    <div className="mb-4">
      <InlineAlert tone={message.tone}>{message.text}</InlineAlert>
    </div>
  );
}

/** "Send the confirmation email again" — the anonymous resend endpoint
 *  takes an EMAIL address and answers silently either way.
 *
 *  Field-state rule (D1): when the system already knows the address
 *  (just registered, login identifier was the email, Google pending
 *  email) it is shown READ-ONLY with a resend button only. An editable
 *  box there pretends the address can be corrected, but email is
 *  immutable and there is no change-email flow — a "corrected" address
 *  would get a silent "Sent" and the account could never be confirmed.
 *  Only when the address is genuinely unknown (dead verify link, login
 *  via mobile) is it asked for, labelled "Email you signed up with".
 *
 *  After a send the person can send again once the short on-screen
 *  cooldown ends (it only stops repeat taps here; it says nothing
 *  about any server limit), and a wrong-address exit is always shown
 *  where the address is known. */
export function ResendVerification({
  knownEmail,
  onWrongAddress,
}: {
  knownEmail?: string;
  onWrongAddress?: () => void;
}) {
  const [email, setEmail] = useState("");
  const [state, setState] = useState<"idle" | "sending" | "sent" | "bad-email" | "failed">("idle");
  const cooldown = useResendCooldown(30);
  const target = knownEmail ?? email;
  const send = async () => {
    if (state === "sending" || cooldown.remaining > 0) return;
    const parsed = emailSchema.safeParse({ email: target });
    if (!parsed.success) {
      setState("bad-email");
      return;
    }
    setState("sending");
    try {
      await resendVerification(parsed.data.email);
      setState("sent");
      cooldown.start();
    } catch {
      setState("failed");
    }
  };
  const waiting = cooldown.remaining > 0;
  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void send();
      }}
    >
      {knownEmail ? (
        <ReadOnlyIdentity
          label="Confirmation email goes to"
          value={knownEmail}
          status={{ state: "pending", label: "Email not confirmed yet" }}
          className="mb-2"
        />
      ) : (
        <Field
          label="Email you signed up with"
          htmlFor="resendEmail"
          error={state === "bad-email" ? "That email does not look right" : undefined}
        >
          <Input
            id="resendEmail"
            type="email"
            inputMode="email"
            autoComplete="email"
            placeholder="you@example.com"
            value={email}
            disabled={state === "sending"}
            onChange={(e) => {
              setEmail(e.target.value);
              if (state === "bad-email" || state === "failed") setState("idle");
            }}
          />
        </Field>
      )}
      {state === "sent" ? (
        <p role="status" className="mb-2 text-sm font-medium text-success">
          If this email still needs confirming, a new link is on its way. Check your inbox
          and spam folder — it can take a minute to arrive.
        </p>
      ) : null}
      <Button
        type="submit"
        variant="outline"
        size="lg"
        className={AUTH_PRIMARY_CLASS}
        disabled={state === "sending" || waiting}
      >
        {state === "sending"
          ? "Please wait…"
          : waiting
            ? `Send again in ${cooldown.remaining} seconds`
            : "Send the email again"}
      </Button>
      {state === "failed" ? (
        <p role="alert" className="mt-2 text-sm font-medium text-danger">
          We could not send it just now. Please wait a moment and try again.
        </p>
      ) : null}
      {knownEmail && onWrongAddress ? (
        <p className="mt-1 text-sm text-muted">
          Wrong email? It cannot be changed here.{" "}
          <button type="button" className={AUTH_LINK_CLASS} onClick={onWrongAddress}>
            Start again with the right email
          </button>
        </p>
      ) : null}
    </form>
  );
}

export function RegisterPage() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [serverError, setServerError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  // Snapshot of the address actually submitted: the check-email screen
  // and its resend target must name THAT address, never whatever the
  // live form value became while the request was in flight.
  const [submittedEmail, setSubmittedEmail] = useState("");
  const [restartNotice, setRestartNotice] = useState(false);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const {
    register,
    handleSubmit,
    setValue,
    clearErrors,
    formState: { errors, isSubmitting, submitCount },
  } = useForm<RegisterInput>({ resolver: zodResolver(registerSchema), mode: "onBlur" });

  useEffect(() => {
    if (restartNotice) headingRef.current?.focus();
  }, [restartNotice]);

  const onSubmit = async (values: RegisterInput) => {
    setServerError(null);
    setRestartNotice(false);
    setSubmittedEmail(values.email);
    try {
      await registerApi(values);
      setDone(true);
    } catch (e) {
      // True cause, plain words, via the one auth mapper: a validation
      // refusal says what to fix, a rate limit says wait, a network
      // failure says so — never a raw server string for anything else.
      setServerError(
        authProblemMessage(e, "tenant", {
          fallback: "We could not create your account just now. Please try again in a moment.",
        }).message,
      );
    }
  };

  if (done) {
    return (
      <div className="text-center">
        <MailCheck className="mx-auto mb-3 h-12 w-12 text-brand" aria-hidden />
        <StateHeading>Please check your email</StateHeading>
        <p className="mb-6 text-muted">
          If your account needs confirming, an email with a link is on its way. Tap the link
          to confirm your email, then sign in.
        </p>
        <Button size="lg" className={`mb-6 ${AUTH_PRIMARY_CLASS}`} onClick={() => navigate("/login")}>
          {"Sign in"}
        </Button>
        <div className="text-start">
          <p className="mb-2 text-sm text-muted">No email arrived? Check your spam folder, or send it again:</p>
          <ResendVerification
            knownEmail={submittedEmail}
            onWrongAddress={() => {
              // Registering again must actually be able to succeed:
              // the first account already holds the mobile number
              // (a unique login), so do not blindly prefill it — or
              // the wrong email, or the password. Name stays.
              setDone(false);
              setServerError(null);
              setValue("email", "");
              setValue("mobile", "");
              setValue("password", "");
              clearErrors();
              setRestartNotice(true);
            }}
          />
        </div>
      </div>
    );
  }

  return (
    <div>
      <h1 ref={headingRef} tabIndex={-1} className="mb-1 text-xl font-semibold outline-none">Create your account</h1>
      <p className="mb-4 text-sm text-muted">
        <strong className="text-ink">Owners:</strong> create your account, then follow the quick setup to open your shop.{" "}
        Work at a restaurant? Your manager will create your account and send you a link to set
        your password — you do not need to sign up here.
      </p>
      {serverError ? (
        <div className="mb-4">
          <InlineAlert tone="danger">{serverError}</InlineAlert>
        </div>
      ) : restartNotice ? (
        <div className="mb-4">
          <InlineAlert tone="info">
            Start again with the right email. We cleared the email, mobile number and
            password for you. The mobile number you used before may already be registered
            to the first account, so you may need a different mobile number this time.
          </InlineAlert>
        </div>
      ) : (
        <GoogleOutcomeBanner value={params.get("google")} />
      )}
      <GoogleSignInButton intent="register" rememberMe returnTo="/app" />
      <form onSubmit={handleSubmit(onSubmit)} noValidate>
        <ErrorSummary errors={errors} submitCount={submitCount} />
        <Field label="Your full name" htmlFor="displayName" error={errors.displayName?.message}>
          <Input id="displayName" autoComplete="name" placeholder="e.g. Ahmed Khan" disabled={isSubmitting} {...register("displayName")} />
        </Field>
        <Field label="Email address" htmlFor="email" error={errors.email?.message}>
          <Input id="email" type="email" inputMode="email" autoComplete="email" autoCapitalize="none" autoCorrect="off" spellCheck={false} placeholder="you@example.com" disabled={isSubmitting} {...register("email")} />
        </Field>
        <Field
          label="Mobile number"
          htmlFor="mobile"
          helper="You can sign in with this number later. We do not send a code to this number."
          error={errors.mobile?.message}
        >
          <Input id="mobile" type="tel" inputMode="tel" autoComplete="tel" placeholder="0300 1234567" disabled={isSubmitting} {...register("mobile")} />
        </Field>
        {/* No confirm-password here, deliberately: Show reveals what was
            typed, and a forgotten password is recoverable by email.
            Reset/activate keep confirm — there a typo locks the person
            out with no session to recover from. */}
        <Field label="Password" htmlFor="password" helper={`${PASSWORD_HELPER} Tap Show to check it.`} error={errors.password?.message}>
          <PasswordInput label="Password" id="password" autoComplete="new-password" disabled={isSubmitting} {...register("password")} />
        </Field>
        {/* Agreement BEFORE the action it governs, not after it. */}
        <p className="mb-3 text-center text-sm text-muted">
          {"By creating an account you agree to the"}{" "}
          <Link className={AUTH_LINK_CLASS} to="/terms">
            {"Terms"}
          </Link>{" "}
          {"and"}{" "}
          <Link className={AUTH_LINK_CLASS} to="/privacy">
            {"Privacy Policy"}
          </Link>
          {"."}
        </p>
        <Button type="submit" size="lg" className={AUTH_PRIMARY_CLASS} disabled={isSubmitting}>
          {isSubmitting ? "Please wait…" : "Create my account"}
        </Button>
      </form>
      <p className="mt-4 text-center text-sm text-muted">
        {"Already have an account?"}{" "}
        <Link className={AUTH_LINK_CLASS} to="/login">
          {"Sign in"}
        </Link>
      </p>
    </div>
  );
}

export function LoginPage() {
  const navigate = useNavigate();
  const { isSignedIn, user } = useTenantSession();
  const [params] = useSearchParams();
  const [serverError, setServerError] = useState<string | null>(null);
  const [needsVerification, setNeedsVerification] = useState<string | null>(null);
  const captcha = useCaptcha();
  // Existing-email Google guidance: after the password sign-in, land
  // in Settings where Connect Google lives (unless a real returnTo
  // was already asked for).
  const effectiveReturnTo =
    params.get("returnTo") ??
    (params.get("google") === "link-needed" ? "/app/settings" : null);
  const {
    register,
    handleSubmit,
    getValues: getLoginValues,
    formState: { errors, isSubmitting, submitCount },
  } = useForm<LoginInput>({
    resolver: zodResolver(loginSchema),
    mode: "onBlur",
    // Remember-me starts ticked: staying signed in is the norm, signing
    // out on browser close is the deliberate untick.
    defaultValues: { identifier: "", password: "", rememberMe: true },
  });

  // Silent restore on login mount is hint-gated (P2-1): a signed-in
  // hint (set at credential sign-in, localStorage when remembered /
  // sessionStorage when not, cleared on logout/expiry) means a cookie
  // may exist, so probe once and navigate away without a credential
  // ask. No hint = anonymous visitor = ZERO auth calls (no refresh,
  // no 401 console noise). The one exception is a pending-logout
  // marker, retried instead of refreshing so an unconfirmed sign-out
  // cannot resurrect. A stale hint's refused probe clears the hint
  // inside the client, so the next visit is silent.
  useEffect(() => {
    if (!isSignedIn && (hasSessionHint() || hasPendingLogout("tenant")))
      void probeTenantSession();
    // Mount-only probe; the client dedupes/once-gates it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Already signed in (persistent cookie refreshed on load): never ask
  // for credentials again — go straight to the destination.
  useEffect(() => {
    if (!isSignedIn) return;
    if (user?.mustChangePassword) {
      navigate("/change-password", { replace: true });
      return;
    }
    navigate(safeTenantReturnTo(effectiveReturnTo), { replace: true });
  }, [isSignedIn, user?.mustChangePassword, navigate, effectiveReturnTo]);

  const onSubmit = async (values: LoginInput) => {
    setServerError(null);
    setNeedsVerification(null);
    try {
      const res = await login(values.identifier, values.password, captcha.token ?? undefined, values.rememberMe);
      // One-time password: straight to choosing a new one (the guard
      // would send us there anyway; do not bounce through /app).
      navigate(
        res.user?.mustChangePassword
          ? "/change-password"
          : safeTenantReturnTo(effectiveReturnTo),
        { replace: true },
      );
    } catch (e) {
      // A spent captcha token must never be replayed: reset after ANY
      // failed attempt that consumed one, not only captcha refusals —
      // otherwise the retry is guaranteed to fail once more.
      if (captcha.token) captcha.reset();
      const mapped = authProblemMessage(e, "tenant", {
        captchaEnabled: captcha.status === "ready",
      });
      if (mapped.action === "verify-email") {
        setNeedsVerification(values.identifier);
      } else {
        // B4: reveal the provider widget (onSuspicious mode) and let the
        // person solve it, then sign in again with the token attached.
        if (mapped.action === "captcha") captcha.require();
        // Anti-enumeration: ONE generic message for credential failures.
        setServerError(mapped.message);
      }
    }
  };

  return (
    <div>
      <h1 className="mb-1 text-xl font-semibold">Welcome back</h1>
      <p className="mb-6 text-muted">Sign in to manage your restaurant.</p>
      {/* One primary banner at a time, in priority order: a live
          failure (below) outranks URL notes, and URL notes never stack
          and push the form below the fold on a phone. */}
      {serverError ? (
        <div className="mb-4">
          <InlineAlert tone="danger">{serverError}</InlineAlert>
        </div>
      ) : !needsVerification ? (
        params.get("logoutFailed") ? (
          <div className="mb-4">
            <InlineAlert tone="warning">
              You are signed out on this device, but we could not confirm the sign-out with the
              server. We will keep retrying it. On a shared device, please close the browser too.
            </InlineAlert>
          </div>
        ) : params.get("mustChange") ? (
          <div className="mb-4">
            <InlineAlert tone="info">
              Sign in with the one-time password you were given. You will then choose your own
              password.
            </InlineAlert>
          </div>
        ) : params.get("changed") ? (
          <div className="mb-4">
            <InlineAlert tone="success">
              Password changed. Please sign in again with your new password.
            </InlineAlert>
          </div>
        ) : params.get("deleted") ? (
          <div className="mb-4">
            <InlineAlert tone="info">
              Your account has been closed and you have been signed out. If this was a mistake, please contact support.
            </InlineAlert>
          </div>
        ) : params.get("expired") ? (
          <div className="mb-4">
            <InlineAlert tone="warning">Your session ended. Please sign in again.</InlineAlert>
          </div>
        ) : (
          <GoogleOutcomeBanner value={params.get("google")} />
        )
      ) : null}
      <GoogleSignInButton
        intent="login"
        rememberMe={() => getLoginValues("rememberMe")}
        returnTo={effectiveReturnTo}
      />
      {needsVerification ? (
        <div className="mb-4 rounded-control bg-warning/10 px-3 py-3 text-sm">
          <p role="alert" className="mb-2 font-medium text-warning">Please confirm your email first. Use the confirmation link in your email, or send a new one below.</p>
          {/* The resend endpoint takes an email address only. When the
              person signed in with their mobile number, ask for the email
              here instead of silently posting the phone number. */}
          <ResendVerification knownEmail={needsVerification.includes("@") ? needsVerification : undefined} />
        </div>
      ) : null}
      <form onSubmit={handleSubmit(onSubmit)} noValidate>
        <ErrorSummary errors={errors} submitCount={submitCount} />
        <Field label="Email or mobile number" htmlFor="identifier" helper="Either one works." error={errors.identifier?.message}>
          <Input id="identifier" autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck={false} placeholder="you@example.com or 0300 1234567" disabled={isSubmitting} {...register("identifier")} />
        </Field>
        <Field label="Password" htmlFor="password" error={errors.password?.message}>
          <PasswordInput label="Password" id="password" disabled={isSubmitting} {...register("password")} />
        </Field>
        <RememberMeField id="rememberMe" disabled={isSubmitting} {...register("rememberMe")} />
        {/* Forgot-password sits with the password field, where people look
            for it when they cannot remember it (Auth Forms Review F7). */}
        <p className="mb-2 text-end text-sm">
          <Link className={AUTH_LINK_CLASS} to="/forgot-password">
            {"Forgot your password?"}
          </Link>
        </p>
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
        <Button type="submit" size="lg" className={AUTH_PRIMARY_CLASS} disabled={isSubmitting || captcha.blocked}>
          {isSubmitting ? "Please wait…" : captcha.blocked ? "Complete the security check first" : "Sign in"}
        </Button>
      </form>
      <p className="mt-4 text-center text-sm text-muted">
        {"New here?"}{" "}
        <Link className={AUTH_LINK_CLASS} to="/register">
          {"Create your account"}
        </Link>
      </p>
    </div>
  );
}

/** Mobile completion for a new Google account: Google gives name and
 *  email, never a Pakistani mobile, and email + mobile are both
 *  mandatory — so one short step collects the mobile before the
 *  account exists. The pending Google identity is held server-side;
 *  GET /pending says whose account this is (and whether Google gave
 *  a name — when it did not, the name is asked here too, because the
 *  backend requires it). Errors are enumeration-safe: they never say
 *  whether the email or the mobile is the problem. */
export function GoogleCompletePage() {
  const navigate = useNavigate();
  const [mobile, setMobile] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [nameError, setNameError] = useState<string | null>(null);
  const [serverError, setServerError] = useState<string | null>(null);
  const [expired, setExpired] = useState(false);
  const [checkEmail, setCheckEmail] = useState(false);
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<GooglePending | null>(null);
  const [pendingState, setPendingState] = useState<"loading" | "ready" | "failed">(
    "loading",
  );
  const [pendingAttempt, setPendingAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    setPendingState("loading");
    fetchGooglePending()
      .then((res) => {
        if (!live) return;
        setPending(res);
        setPendingState("ready");
      })
      .catch((e: unknown) => {
        if (!live) return;
        if (e instanceof ApiProblem && e.code === "auth.google_pending_expired") {
          setExpired(true);
        } else {
          setPendingState("failed");
        }
      });
    return () => {
      live = false;
    };
  }, [pendingAttempt]);

  const needsName = pendingState === "ready" && !pending?.displayName?.trim();

  const submit = async () => {
    if (busy) return;
    setServerError(null);
    if (needsName && !displayName.trim()) {
      setNameError("Please write your name");
      document.getElementById("googleDisplayName")?.focus();
      return;
    }
    setNameError(null);
    if (!mobile.trim()) {
      setFieldError("Please write your mobile number");
      document.getElementById("googleMobile")?.focus();
      return;
    }
    if (!isValidPakistaniMobile(mobile)) {
      setFieldError("Use a Pakistani mobile number, like 0300 1234567");
      document.getElementById("googleMobile")?.focus();
      return;
    }
    setFieldError(null);
    setBusy(true);
    try {
      const res = await completeGoogleSignUp(
        mobile.trim(),
        needsName ? displayName.trim() : undefined,
      );
      if (isCheckEmailResult(res)) {
        setCheckEmail(true);
        setBusy(false);
        return;
      }
      navigate(res.user.mustChangePassword ? "/change-password" : "/onboarding", {
        replace: true,
      });
    } catch (e) {
      setBusy(false);
      if (e instanceof ApiProblem && e.code === "auth.google_pending_expired") {
        setExpired(true);
      } else {
        // Enumeration-safe via the mapper: never reveal which detail
        // (email or mobile) is the problem.
        setServerError(
          authProblemMessage(e, "tenant", {
            fallback: "We could not finish creating your account just now. Please try again in a moment.",
          }).message,
        );
      }
    }
  };

  if (checkEmail) {
    return (
      <div className="text-center">
        <MailCheck className="mx-auto mb-3 h-12 w-12 text-brand" aria-hidden />
        <StateHeading>Please check your email</StateHeading>
        <p className="mb-6 text-muted">
          If your account needs confirming, an email with a link is on its way. Tap the link
          to confirm your email, then sign in with Google or your password.
        </p>
        <Button size="lg" className={`mb-6 ${AUTH_PRIMARY_CLASS}`} onClick={() => navigate("/login")}>
          {"Sign in"}
        </Button>
        <div className="text-start">
          <p className="mb-2 text-sm text-muted">No email arrived? Check your spam folder, or send it again:</p>
          <ResendVerification knownEmail={pending?.email || undefined} />
        </div>
      </div>
    );
  }

  if (expired) {
    return (
      <div>
        <StateHeading className="mb-1 text-xl font-semibold">This took too long</StateHeading>
        <p className="mb-6 text-muted">
          For your safety, the Google sign-up step ended. Start again — it only takes a moment.
        </p>
        <Button size="lg" className={AUTH_PRIMARY_CLASS} onClick={() => navigate("/register")}>
          {"Start again"}
        </Button>
      </div>
    );
  }

  if (pendingState === "loading") {
    return (
      <div className="text-center" role="status">
        <h1 className="mb-2 text-xl font-semibold">One more step</h1>
        <p className="text-muted">One moment.</p>
      </div>
    );
  }

  if (pendingState === "failed" || !pending) {
    return (
      <div>
        <StateHeading className="mb-1 text-xl font-semibold">One more step</StateHeading>
        <p className="mb-6 text-muted">
          We could not load your Google sign-up just now. Please try again in a moment.
        </p>
        <Button
          size="lg"
          className={`mb-3 ${AUTH_PRIMARY_CLASS}`}
          onClick={() => setPendingAttempt((a) => a + 1)}
        >
          {"Try again"}
        </Button>
        <Button
          size="lg"
          variant="outline"
          className={AUTH_PRIMARY_CLASS}
          onClick={() => navigate("/register")}
        >
          {"Start again"}
        </Button>
      </div>
    );
  }

  return (
    <div>
      <h1 className="mb-1 text-xl font-semibold">One more step</h1>
      <ReadOnlyIdentity
        label={pending.emailConfirmedByGoogle ? "Google confirmed this email" : "Your Google email"}
        value={pending.email}
        status={
          pending.emailConfirmedByGoogle
            ? { state: "verified", label: "Email confirmed by Google" }
            : { state: "pending", label: "We will email you a link to confirm this address" }
        }
        className="mb-3"
      />
      <p className="mb-4 text-sm text-muted">
        Add your mobile number to finish creating your account. You can sign in with this
        number later, once you set a password.
      </p>
      {serverError ? (
        <div className="mb-4">
          <InlineAlert tone="danger">{serverError}</InlineAlert>
        </div>
      ) : null}
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        {needsName ? (
          <Field label="Your full name" htmlFor="googleDisplayName" error={nameError ?? undefined}>
            <Input
              id="googleDisplayName"
              autoComplete="name"
              placeholder="e.g. Ahmed Khan"
              value={displayName}
              disabled={busy}
              onChange={(e) => {
                setDisplayName(e.target.value);
                setNameError(null);
              }}
            />
          </Field>
        ) : null}
        <Field
          label="Mobile number"
          htmlFor="googleMobile"
          helper="A Pakistani mobile number, like 0300 1234567."
          error={fieldError ?? undefined}
        >
          <Input
            id="googleMobile"
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            placeholder="0300 1234567"
            value={mobile}
            disabled={busy}
            onChange={(e) => {
              setMobile(e.target.value);
              setFieldError(null);
            }}
          />
        </Field>
        {/* Agreement BEFORE the action it governs, not after it. */}
        <p className="mb-3 text-center text-sm text-muted">
          {"By creating an account you agree to the"}{" "}
          <Link className={AUTH_LINK_CLASS} to="/terms">
            {"Terms"}
          </Link>{" "}
          {"and"}{" "}
          <Link className={AUTH_LINK_CLASS} to="/privacy">
            {"Privacy Policy"}
          </Link>
          {"."}
        </p>
        <Button type="submit" size="lg" className={AUTH_PRIMARY_CLASS} disabled={busy}>
          {busy ? "Please wait…" : "Finish creating my account"}
        </Button>
      </form>
      <p className="mt-2 text-center text-sm">
        <Link
          className={`${AUTH_LINK_CLASS} ${busy ? "pointer-events-none opacity-60" : ""}`}
          aria-disabled={busy || undefined}
          onClick={busy ? (e) => e.preventDefault() : undefined}
          to="/register"
        >
          {"Use a different Google account"}
        </Link>
      </p>
    </div>
  );
}

/** Landing after a successful Google callback: the backend set the
 *  usual HttpOnly refresh cookie, so adopt the session through the
 *  existing refresh probe (access token stays in memory only) and go
 *  to the safe returnTo. No token ever rides this URL. */
export function GoogleReturnPage() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [state, setState] = useState<"working" | "failed" | "retry">("working");
  const [attempt, setAttempt] = useState(0);
  const outcome = googleOutcomeMessage(params.get("google"));

  useEffect(() => {
    let live = true;
    setState("working");
    void probeTenantSession({ backoff: false }).then((result) => {
      if (!live) return;
      if (result === "ok") {
        navigate(
          getTenantSession()?.user.mustChangePassword
            ? "/change-password"
            : safeTenantReturnTo(params.get("returnTo")),
          { replace: true },
        );
      } else {
        setState(result === "transient" ? "retry" : "failed");
      }
    });
    return () => {
      live = false;
    };
    // params is read once per attempt; a new search string is a new landing.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attempt]);

  if (state === "working") {
    return (
      <div className="text-center" role="status">
        <h1 className="mb-2 text-xl font-semibold">Signing you in…</h1>
        <p className="text-muted">One moment.</p>
      </div>
    );
  }
  return (
    <div>
      <h1 className="mb-1 text-xl font-semibold">Google sign-in did not finish</h1>
      <p className="mb-6 text-muted">
        {outcome?.text ??
          "We could not sign you in with Google just now. Please try again, or use your email and password."}
      </p>
      {state === "retry" ? (
        <Button
          size="lg"
          className={`mb-3 ${AUTH_PRIMARY_CLASS}`}
          onClick={() => setAttempt((a) => a + 1)}
        >
          {"Try again"}
        </Button>
      ) : null}
      <GoogleSignInButton intent="login" rememberMe returnTo={params.get("returnTo")} />
      <Button
        size="lg"
        variant="outline"
        className={AUTH_PRIMARY_CLASS}
        onClick={() => navigate("/login")}
      >
        {"Sign in with email and password"}
      </Button>
    </div>
  );
}

export function VerifyEmailPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  // Capture the token once, then scrub it from the address bar so it does
  // not linger in history or get shared by copying the link.
  const [token] = useState(() => params.get("token") ?? "");
  useEffect(() => {
    if (window.location.search) window.history.replaceState(null, "", window.location.pathname);
  }, []);
  // Failure states are split by what the person should DO next:
  //  - "retry": the request never reached an answer (network / server
  //    unreachable / rate limit) — the same link may still work, so
  //    retry it instead of asking for a new one;
  //  - "bad": the server refused the link itself (expired, already
  //    used, or the email is already confirmed — the backend codes do
  //    not distinguish these, so the copy does not pretend to) — send a
  //    new link or sign in. No link-expiry duration is stated: the FE
  //    contract does not carry one.
  const [state, setState] = useState<"working" | "ok" | "bad" | "retry">("working");
  const [attempt, setAttempt] = useState(0);
  // The token is single-use, and React StrictMode (dev) invokes effects
  // twice: without this guard the second call fails with "already used"
  // and overwrote the success state, so the page told the user "This link
  // did not work" for a link that had just worked (the email WAS verified —
  // sign-in succeeded afterwards). Submit each token exactly once per
  // deliberate attempt.
  const submittedAttempt = useRef(-1);
  useEffect(() => {
    if (!token) {
      setState("bad");
      return;
    }
    if (submittedAttempt.current === attempt) return;
    submittedAttempt.current = attempt;
    setState("working");
    verifyEmail(token)
      .then(() => setState("ok"))
      .catch((e: unknown) => {
        const transient =
          e instanceof ApiProblem &&
          (e.code.startsWith("network.") || e.isRateLimited || e.status >= 500);
        setState((prev) => (prev === "ok" ? prev : transient ? "retry" : "bad"));
      });
  }, [token, attempt]);
  return (
    <div className="text-center">
      {state === "working" ? (
        <>
          <h1 className="mb-2 text-xl font-semibold">Confirming your email…</h1>
          <p className="text-muted" role="status">One moment.</p>
        </>
      ) : null}
      {state === "ok" ? (
        <>
          <MailCheck className="mx-auto mb-3 h-12 w-12 text-success" aria-hidden />
          <StateHeading>Email confirmed</StateHeading>
          <p className="mb-6 text-muted">Now sign in and set up your restaurant. It takes a few minutes.</p>
          <Button size="lg" className={AUTH_PRIMARY_CLASS} onClick={() => navigate("/login")}>
            {"Sign in"}
          </Button>
        </>
      ) : null}
      {state === "retry" ? (
        <>
          <StateHeading>We could not check this link</StateHeading>
          <p className="mb-6 text-muted">
            The server did not answer, so this link may still work. Please try the same link
            again — you do not need a new one yet.
          </p>
          <Button
            size="lg"
            className={`mb-3 ${AUTH_PRIMARY_CLASS}`}
            onClick={() => setAttempt((a) => a + 1)}
          >
            {"Try this link again"}
          </Button>
          <Button size="lg" variant="outline" className={AUTH_PRIMARY_CLASS} onClick={() => navigate("/login")}>
            {"Sign in"}
          </Button>
        </>
      ) : null}
      {state === "bad" ? (
        <>
          <StateHeading>This link did not work</StateHeading>
          <p className="mb-6 text-muted">
            The link may have expired, or your email may already be confirmed — if you confirmed it before, just sign
            in. Otherwise, send yourself a new link:
          </p>
          <div className="mb-4 text-start">
            <ResendVerification />
          </div>
          <Button size="lg" className={AUTH_PRIMARY_CLASS} onClick={() => navigate("/login")}>
            {"Sign in"}
          </Button>
        </>
      ) : null}
    </div>
  );
}

export function ForgotPasswordPage() {
  const [params] = useSearchParams();
  // Staff sign-in sends ?return=platform so the reset finishes back at the
  // staff login, never the public one. Allow-listed value only.
  const forPlatform = params.get("return") === "platform";
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [resending, setResending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const cooldown = useResendCooldown(30);
  const {
    register,
    handleSubmit,
    setValue,
    formState: { errors, isSubmitting, submitCount },
  } = useForm<{ email: string }>({ resolver: zodResolver(emailSchema), mode: "onBlur" });
  const onSubmit = async (v: { email: string }) => {
    setSendError(null);
    try {
      // The server answers the same silent success whether or not the
      // account exists — never reveal which. But a rate-limit or network
      // failure means nothing was sent, so say that instead of "check
      // your email".
      await forgotPassword(v.email, forPlatform ? "platform" : undefined);
      setSentTo(v.email);
      cooldown.start();
    } catch (e) {
      setSendError(
        authProblemMessage(e, forPlatform ? "platform" : "tenant", {
          fallback: "We could not send the email just now. Please try again in a moment.",
        }).message,
      );
    }
  };
  const resend = async () => {
    if (!sentTo || resending || cooldown.remaining > 0) return;
    setResending(true);
    setSendError(null);
    try {
      await forgotPassword(sentTo, forPlatform ? "platform" : undefined);
      cooldown.start();
    } catch (e) {
      setSendError(
        authProblemMessage(e, forPlatform ? "platform" : "tenant", {
          fallback: "We could not send the email just now. Please try again in a moment.",
        }).message,
      );
    } finally {
      setResending(false);
    }
  };
  if (sentTo) {
    return (
      <div className="text-center">
        <MailCheck className="mx-auto mb-3 h-12 w-12 text-brand" aria-hidden />
        <StateHeading>Check your email</StateHeading>
        {/* Echoing the address the person typed leaks nothing (the
            server answer stays silent either way) and lets them spot
            a typo instead of waiting forever. */}
        <p className="mb-3 text-muted">
          If an account exists for <bdi className="font-semibold text-ink">{sentTo}</bdi>, we
          sent a link to set a new password. It works for 24 hours — check your spam folder too.
        </p>
        {sendError ? (
          <div className="mb-3 text-start">
            <InlineAlert tone="danger">{sendError}</InlineAlert>
          </div>
        ) : null}
        <Button
          size="lg"
          variant="outline"
          className={AUTH_PRIMARY_CLASS}
          disabled={resending || cooldown.remaining > 0}
          onClick={() => void resend()}
        >
          {resending
            ? "Please wait…"
            : cooldown.remaining > 0
              ? `Send again in ${cooldown.remaining} seconds`
              : "Send the link again"}
        </Button>
        <p className="mt-2 text-sm">
          <button
            type="button"
            className={AUTH_LINK_CLASS}
            onClick={() => {
              setValue("email", sentTo);
              setSentTo(null);
              setSendError(null);
            }}
          >
            Wrong email? Use a different email
          </button>
        </p>
        <p className="mt-1 text-sm">
          <Link className={AUTH_LINK_CLASS} to={forPlatform ? "/platform/login" : "/login"}>
            {forPlatform ? "Back to staff sign in" : "Back to sign in"}
          </Link>
        </p>
      </div>
    );
  }
  return (
    <div>
      <h1 className="mb-1 text-xl font-semibold">Forgot your password?</h1>
      <p className="mb-6 text-muted">
        {forPlatform
          ? "Staff accounts only. Write your staff email. If a staff account exists for it, we will send a link to set a new password. The link works for 24 hours."
          : "Write your email. If an account exists for it, we will send a link to set a new password. The link works for 24 hours."}
      </p>
      {sendError ? (
        <div className="mb-4">
          <InlineAlert tone="danger">{sendError}</InlineAlert>
        </div>
      ) : null}
      <form onSubmit={handleSubmit(onSubmit)} noValidate>
        <ErrorSummary errors={errors} submitCount={submitCount} />
        <Field label="Email address" htmlFor="email" error={errors.email?.message}>
          <Input id="email" type="email" inputMode="email" autoComplete="email" autoCapitalize="none" autoCorrect="off" spellCheck={false} placeholder="you@example.com" disabled={isSubmitting} {...register("email")} />
        </Field>
        <Button type="submit" size="lg" className={AUTH_PRIMARY_CLASS} disabled={isSubmitting}>
          {isSubmitting ? "Please wait…" : "Send the link"}
        </Button>
      </form>
      <p className="mt-4 text-center text-sm">
        <Link className={AUTH_LINK_CLASS} to={forPlatform ? "/platform/login" : "/login"}>
          {forPlatform ? "Back to staff sign in" : "Back to sign in"}
        </Link>
      </p>
    </div>
  );
}

export function ResetPasswordPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  // Capture the token (and where to return to) once, then scrub the URL so
  // the single-use token does not linger in history.
  const [token] = useState(() => params.get("token") ?? "");
  const [forPlatform] = useState(() => params.get("return") === "platform");
  useEffect(() => {
    if (window.location.search) window.history.replaceState(null, "", window.location.pathname);
  }, []);
  const [serverError, setServerError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting, submitCount },
  } = useForm<{ newPassword: string; confirm: string }>({ resolver: zodResolver(resetSchema), mode: "onBlur" });
  const onSubmit = async (v: { newPassword: string }) => {
    setServerError(null);
    try {
      await resetPassword(token, v.newPassword);
      navigate(forPlatform ? "/platform/login?changed=1" : "/login?changed=1", { replace: true });
    } catch (e) {
      // A password the server refuses (too short, same as before, …) is NOT
      // a dead link — telling the user to request a new link loops forever.
      // The mapper keeps validation / rate-limit / network distinct.
      setServerError(
        authProblemMessage(e, forPlatform ? "platform" : "tenant", {
          fallback: "This link did not work. It may have expired — please request a new one.",
        }).message,
      );
    }
  };
  if (!token) {
    return (
      <div className="text-center">
        <h1 className="mb-2 text-xl font-semibold">This link is not complete</h1>
        <p className="mb-6 text-muted">Please open the link from your email again, or request a new one.</p>
        <Button
          size="lg"
          className={AUTH_PRIMARY_CLASS}
          onClick={() => navigate(forPlatform ? "/forgot-password?return=platform" : "/forgot-password")}
        >
          {"Request a new link"}
        </Button>
      </div>
    );
  }
  return (
    <div>
      <h1 className="mb-6 text-xl font-semibold">Set a new password</h1>
      {serverError ? (
        <div className="mb-4">
          <InlineAlert tone="danger">{serverError}</InlineAlert>
        </div>
      ) : null}
      <form onSubmit={handleSubmit(onSubmit)} noValidate>
        <ErrorSummary errors={errors} submitCount={submitCount} />
        <Field label="New password" htmlFor="newPassword" helper={PASSWORD_HELPER} error={errors.newPassword?.message}>
          <PasswordInput label="New password" id="newPassword" autoComplete="new-password" disabled={isSubmitting} {...register("newPassword")} />
        </Field>
        <Field label="Write it again" htmlFor="confirm" error={errors.confirm?.message}>
          <PasswordInput label="Write it again" id="confirm" autoComplete="new-password" disabled={isSubmitting} {...register("confirm")} />
        </Field>
        <Button type="submit" size="lg" className={AUTH_PRIMARY_CLASS} disabled={isSubmitting}>
          {isSubmitting ? "Please wait…" : "Save new password"}
        </Button>
      </form>
      <p className="mt-4 text-center text-sm">
        <Link
          className={AUTH_LINK_CLASS}
          to={forPlatform ? "/forgot-password?return=platform" : "/forgot-password"}
        >
          {"Request a new link"}
        </Link>
      </p>
    </div>
  );
}

/** Forced change of a one-time admin-set password
 *  (UserDto.mustChangePassword). Until this is done the server admits
 *  only change-password/me, so this screen is the whole app: change
 *  the password, or sign out. Changing it signs out everywhere. */
export function ChangePasswordPage() {
  const navigate = useNavigate();
  const { isSignedIn, user } = useTenantSession();
  const [currentPw, setCurrentPw] = useState("");
  const [newPw, setNewPw] = useState("");
  const [confirmPw, setConfirmPw] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitCount, setSubmitCount] = useState(0);
  const [serverError, setServerError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // D-04: after a reload the access token is memory-only, so
  // isSignedIn is false on first render while the boot cookie probe
  // is still in flight. Wait for that probe (single-flight with the
  // boot probe) before deciding: only a definitive rejection goes
  // to /login; a transient failure shows plain server-down + retry
  // instead of stranding a must-change user on a credential form.
  const [probeOutcome, setProbeOutcome] = useState<
    "pending" | "rejected" | "transient"
  >("pending");
  const [probeAttempt, setProbeAttempt] = useState(0);
  // Only a page that STARTED signed out (reload) probes. A session
  // ending mid-page (submit's own sign-out, another tab) must not
  // start a probe — it could retry the pending logout concurrently
  // with the actor's logout; the actor navigates itself, and an
  // external end falls through to the tick-delayed redirect below
  // (same pattern as RequireTenant).
  const [startedSignedIn] = useState(isSignedIn);
  const [endedRedirectReady, setEndedRedirectReady] = useState(false);
  useEffect(() => {
    if (!startedSignedIn || isSignedIn) {
      setEndedRedirectReady(false);
      return;
    }
    const timer = setTimeout(() => setEndedRedirectReady(true), 0);
    return () => clearTimeout(timer);
  }, [startedSignedIn, isSignedIn]);

  useEffect(() => {
    if (isSignedIn || startedSignedIn) return;
    let cancelled = false;
    setProbeOutcome("pending");
    void probeTenantSession().then((outcome) => {
      if (cancelled || outcome === "ok") return;
      setProbeOutcome(outcome);
    });
    return () => {
      cancelled = true;
    };
  }, [isSignedIn, startedSignedIn, probeAttempt]);

  useEffect(() => {
    if (!isSignedIn && (probeOutcome === "rejected" || endedRedirectReady))
      navigate("/login", { replace: true });
    else if (isSignedIn && user && !user.mustChangePassword)
      navigate("/app", { replace: true });
  }, [isSignedIn, probeOutcome, endedRedirectReady, user, navigate]);

  const submit = async () => {
    if (busy) return;
    setSubmitCount((c) => c + 1);
    const errs: Record<string, string> = {};
    if (!currentPw) errs["cp-current"] = "Please write the password you were given.";
    if (newPw.length < PASSWORD_MIN_LENGTH) errs["cp-new"] = PASSWORD_TOO_SHORT;
    else if (newPw.length > PASSWORD_MAX_LENGTH) errs["cp-new"] = PASSWORD_TOO_LONG;
    else if (newPw === currentPw) errs["cp-new"] = "Your new password must be different from the one you were given.";
    else if (user?.email && newPw.toLowerCase() === user.email.toLowerCase())
      errs["cp-new"] = "Your password cannot be your email address.";
    if (confirmPw !== newPw) errs["cp-confirm"] = "The two passwords do not match.";
    setErrors(errs);
    if (Object.keys(errs).length > 0) return;
    setServerError(null);
    setBusy(true);
    try {
      await changePassword(currentPw, newPw);
      const confirmed = await logout();
      navigate(confirmed ? "/login?changed=1" : "/login?changed=1&logoutFailed=1", { replace: true });
    } catch (e) {
      setServerError(
        authProblemMessage(e, "tenant", {
          fallback: "That did not work. Check the password you were given and try again.",
        }).message,
      );
      setBusy(false);
    }
  };

  if (!isSignedIn && probeOutcome === "transient") {
    return (
      <div>
        <h1 className="mb-1 text-xl font-semibold">Choose your own password</h1>
        <p className="mb-4 text-muted" role="alert">
          We cannot reach the server right now, so we cannot check your
          sign-in. Please try again in a moment.
        </p>
        <Button
          type="button"
          size="lg"
          className={AUTH_PRIMARY_CLASS}
          onClick={() => {
            resetServerDownCircuit();
            setProbeAttempt((n) => n + 1);
          }}
        >
          Try again
        </Button>
      </div>
    );
  }
  if (!isSignedIn || (user && !user.mustChangePassword)) {
    return (
      <p className="text-muted" role="status">
        Checking your sign-in…
      </p>
    );
  }

  return (
    <div>
      <h1 className="mb-1 text-xl font-semibold">Choose your own password</h1>
      <p className="mb-3 text-muted">
        You were given a one-time password. For your safety, choose your own password now —
        nothing else opens until you do. After changing it you will sign in again with the new one.
      </p>
      {user?.email ? (
        <ReadOnlyIdentity label="Changing password for" value={user.email} className="mb-4" />
      ) : null}
      {serverError ? (
        <div className="mb-4">
          <InlineAlert tone="danger">{serverError}</InlineAlert>
        </div>
      ) : null}
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <ErrorSummary errors={errors} submitCount={submitCount} />
        <Field label="Password you were given" htmlFor="cp-current" error={errors["cp-current"]}>
          <PasswordInput label="Password you were given" id="cp-current" value={currentPw} disabled={busy} onChange={(e) => {
            setCurrentPw(e.target.value);
            // Errors clear as the person types, like every other
            // auth screen — never a stale error over a fixed field.
            setErrors((prev) => {
              if (!prev["cp-current"]) return prev;
              const next = { ...prev };
              delete next["cp-current"];
              return next;
            });
          }} />
        </Field>
        <Field label="Your new password" htmlFor="cp-new" helper={PASSWORD_HELPER} error={errors["cp-new"]}>
          <PasswordInput label="Your new password" id="cp-new" autoComplete="new-password" value={newPw} disabled={busy} onChange={(e) => {
            setNewPw(e.target.value);
            // Errors clear as the person types, like every other
            // auth screen — never a stale error over a fixed field.
            setErrors((prev) => {
              if (!prev["cp-new"]) return prev;
              const next = { ...prev };
              delete next["cp-new"];
              return next;
            });
          }} />
        </Field>
        <Field label="Write the new password again" htmlFor="cp-confirm" error={errors["cp-confirm"]}>
          <PasswordInput label="Write the new password again" id="cp-confirm" autoComplete="new-password" value={confirmPw} disabled={busy} onChange={(e) => {
            setConfirmPw(e.target.value);
            // Errors clear as the person types, like every other
            // auth screen — never a stale error over a fixed field.
            setErrors((prev) => {
              if (!prev["cp-confirm"]) return prev;
              const next = { ...prev };
              delete next["cp-confirm"];
              return next;
            });
          }} />
        </Field>
        <Button type="submit" size="lg" className={AUTH_PRIMARY_CLASS} disabled={busy}>
          {busy ? "Please wait…" : "Change my password"}
        </Button>
      </form>
      <Button
        type="button"
        variant="outline"
        size="lg"
        className={`mt-3 ${AUTH_PRIMARY_CLASS}`}
        disabled={busy}
        onClick={() =>
          void logout().then((confirmed) =>
            navigate(confirmed ? "/login" : "/login?logoutFailed=1", { replace: true }),
          )
        }
      >
        Sign out instead
      </Button>
    </div>
  );
}


/** Public activation page (D-154): the employee opens the one-time link
 *  the owner/manager shared (copy or WhatsApp), sets their own password,
 *  then signs in. The token is scrubbed from the URL like reset-password. */
export function ActivateEmployeePage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const [token] = useState(() => params.get("token") ?? "");
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (window.location.search) window.history.replaceState(null, "", window.location.pathname);
  }, []);
  const [serverError, setServerError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting, submitCount },
  } = useForm<{ newPassword: string; confirm: string }>({
    resolver: zodResolver(resetSchema),
    mode: "onBlur",
  });
  const onSubmit = async (v: { newPassword: string }) => {
    setServerError(null);
    try {
      await activateEmployee(token, v.newPassword);
      setDone(true);
    } catch (e) {
      setServerError(
        authProblemMessage(e, "tenant", {
          fallback:
            "This link did not work. It may have expired or already been used — please ask your manager for a new set-password link.",
        }).message,
      );
    }
  };
  if (!token) {
    return (
      <div className="text-center">
        <h1 className="mb-2 text-xl font-semibold">This link is not complete</h1>
        <p className="mb-6 text-muted">
          Please open the full set-password link your manager sent you, or ask them for a new one.
        </p>
        <Button size="lg" className={AUTH_PRIMARY_CLASS} onClick={() => navigate("/login")}>
          {"Sign in"}
        </Button>
      </div>
    );
  }
  if (done) {
    return (
      <div className="text-center">
        <CheckCircle2 className="mx-auto mb-3 h-12 w-12 text-success" aria-hidden />
        <StateHeading>Your account is ready</StateHeading>
        <p className="mb-6 text-muted">
          Your password is set. Sign in with the email or mobile number your manager used for
          your account, and your new password. If you are not sure which one they used, ask
          your manager.
        </p>
        <Button size="lg" className={AUTH_PRIMARY_CLASS} onClick={() => navigate("/login", { replace: true })}>
          {"Sign in"}
        </Button>
      </div>
    );
  }
  return (
    <div>
      <h1 className="mb-1 text-xl font-semibold">Welcome to the team</h1>
      <p className="mb-6 text-muted">
        Choose your own password to activate your employee account. Only you should know it —
        never share it with anyone.
      </p>
      {serverError ? (
        <div className="mb-4">
          <InlineAlert tone="danger">{serverError}</InlineAlert>
        </div>
      ) : null}
      <form onSubmit={handleSubmit(onSubmit)} noValidate>
        <ErrorSummary errors={errors} submitCount={submitCount} />
        <Field
          label="New password"
          htmlFor="newPassword"
          helper={PASSWORD_HELPER}
          error={errors.newPassword?.message}
        >
          <PasswordInput
            label="New password"
            id="newPassword"
            autoComplete="new-password"
            disabled={isSubmitting}
            {...register("newPassword")}
          />
        </Field>
        <Field label="Write it again" htmlFor="confirm" error={errors.confirm?.message}>
          <PasswordInput
            label="Write it again"
            id="confirm"
            autoComplete="new-password"
            disabled={isSubmitting}
            {...register("confirm")}
          />
        </Field>
        <Button type="submit" size="lg" className={AUTH_PRIMARY_CLASS} disabled={isSubmitting}>
          {isSubmitting ? "Please wait…" : "Set password and activate"}
        </Button>
      </form>
    </div>
  );
}
