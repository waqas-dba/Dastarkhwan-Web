import { forwardRef, useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { AlertTriangle, CheckCircle2, Eye, EyeOff, Info, MailCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field, SuccessNote, problemMessage } from "@/components/shared";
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
import { CaptchaWidget, useCaptcha } from "./captcha";
import { GoogleSignInButton } from "./googleButton";
import {
  completeGoogleSignUp,
  fetchGooglePending,
  googleOutcomeMessage,
  isCheckEmailResult,
  type GooglePending,
} from "./googleApi";
import { useTenantSession } from "@/lib/auth/useSession";
import { getTenantSession, safeTenantReturnTo } from "@/lib/auth/session";
import { probeTenantSession } from "@/lib/api/client";
import { resetServerDownCircuit } from "@/lib/api/circuit";

/** Shared auth link touch target (D-06): >=44px until lg (1024px),
 *  compact 38px only on desktop — sm: would shrink it at 640-1023px. */
const AUTH_LINK_CLASS =
  "inline-flex min-h-touch lg:min-h-[38px] items-center px-1 font-semibold text-brand";

/** Compact contextual alert with honest tone (never green SuccessNote for
 *  warnings or errors). One shared pattern across Business / Store screens. */
export function InlineAlert({
  tone = "info",
  children,
  action,
  className = "",
}: {
  tone?: "info" | "warning" | "danger" | "success";
  children: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  const styles = {
    info: "border border-brand/25 bg-brand-soft/60 text-ink",
    warning: "border border-warning/45 bg-warning-soft text-ink",
    danger: "border border-danger/40 bg-danger/10 text-danger",
    success: "border border-success/30 bg-success/10 text-success",
  }[tone];
  const Icon =
    tone === "success" ? CheckCircle2 : tone === "info" ? Info : AlertTriangle;
  const iconCls =
    tone === "warning" ? "text-warning" : tone === "info" ? "text-brand-deep" : "";
  return (
    <div
      role={tone === "danger" || tone === "warning" ? "alert" : "status"}
      className={`flex items-start gap-2 rounded-control px-3 py-2 text-sm font-medium ${styles} ${className}`}
    >
      <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${iconCls}`} aria-hidden />
      <div className="min-w-0 flex-1">
        <div>{children}</div>
        {action ? <div className="mt-2 flex flex-wrap gap-2">{action}</div> : null}
      </div>
    </div>
  );
}

/** Compact focusable summary of form validation errors; jumps to each field. */
export function ErrorSummary({
  errors,
  submitCount,
  title = "Please fix these problems:",
}: {
  errors: Record<string, string | { message?: string } | undefined>;
  submitCount: number;
  title?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const entries = Object.entries(errors)
    .map(([id, e]) => [id, typeof e === "string" ? e : e?.message] as const)
    .filter((pair): pair is readonly [string, string] => Boolean(pair[1]));
  const visible = submitCount > 0 && entries.length > 0;
  useEffect(() => {
    if (visible) ref.current?.focus();
  }, [visible, submitCount]);
  if (!visible) return null;
  return (
    <div
      ref={ref}
      tabIndex={-1}
      role="alert"
      className="mb-3 rounded-control border border-danger/40 bg-danger/10 px-3 py-2 outline-none"
    >
      <p className="mb-1 text-sm font-semibold text-danger">{title}</p>
      <ul className="list-inside list-disc text-sm text-danger">
        {entries.map(([id, message]) => (
          <li key={id}>
            <a
              href={`#${id}`}
              className="inline-flex min-h-touch items-center underline lg:min-h-8"
              onClick={(ev) => {
                ev.preventDefault();
                document.getElementById(id)?.focus();
              }}
            >
              {message}
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** forwardRef is load-bearing: react-hook-form's register() hands the field
 *  a ref, and without forwarding it the form never sees the typed value —
 *  every password field submitted as empty ("Required") and login/register/
 *  reset were impossible in a real browser (found by the completion-program
 *  Playwright battery, 2026-12-10). */
export const PasswordInput = forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement> & { label: string }>(
  function PasswordInput(props, ref) {
  const [show, setShow] = useState(false);
  const { label: _unusedLabel, id, className, ...rest } = props;
  void _unusedLabel;
  return (
    <div className="relative">
      {/* pe-12: typed characters must clear the absolutely-positioned
          show/hide toggle at the end of the field (Auth Forms Review F4). */}
      <Input ref={ref} id={id} type={show ? "text" : "password"} autoComplete="current-password" className={`pe-12 ${className ?? ""}`} {...rest} />
      <button
        type="button"
        onClick={() => setShow((s) => !s)}
        aria-label={show ? "Hide password" : "Show password"}
        aria-pressed={show}
        className="absolute end-0 top-0 flex min-h-touch lg:min-h-[38px] min-w-touch lg:min-w-10 items-center justify-center text-muted"
      >
        {show ? <EyeOff className="h-5 w-5" aria-hidden /> : <Eye className="h-5 w-5" aria-hidden />}
      </button>
    </div>
  );
  },
);

/** "Remember me on this device" (owner directive 2026-12-13) — shared by
 *  the tenant and platform sign-in forms. A native checkbox inside its
 *  <label>: the whole row (≥48px) toggles it, keyboard focus stays
 *  visible, and screen readers announce label + helper together.
 *  Default checked at both call sites (login-persistence ruling
 *  2026-12-12); unticking asks the server for a session-only refresh
 *  cookie instead of a persistent one. forwardRef so react-hook-form's
 *  register() can attach (same reason as PasswordInput above). */
export const RememberMeField = forwardRef<
  HTMLInputElement,
  React.InputHTMLAttributes<HTMLInputElement> & { id: string }
>(function RememberMeField(props, ref) {
  const { id, className, ...rest } = props;
  return (
    <label
      htmlFor={id}
      className="mb-2 flex min-h-touch lg:min-h-[38px] cursor-pointer items-start gap-3 rounded-control px-1 py-2"
    >
      <input
        ref={ref}
        id={id}
        type="checkbox"
        className={`mt-0.5 h-6 w-6 shrink-0 accent-brand focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand ${className ?? ""}`}
        {...rest}
      />
      <span>
        <span className="block font-medium text-ink">Remember me on this device</span>
        <span className="block text-sm text-muted">
          Stay signed in on this phone or computer. Untick to sign out when you close the browser.
        </span>
      </span>
    </label>
  );
});

function FormError({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <p role="alert" className="mb-4 flex items-start gap-2 rounded-control bg-danger/10 px-3 py-2.5 text-sm font-medium text-danger">
      <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden />
      <span>{message}</span>
    </p>
  );
}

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
 *  takes an EMAIL address and answers silently either way, so this form
 *  always asks for (or is handed) an email, never a mobile number, and
 *  always tells the user what happened. Used wherever a confirmation link
 *  may be missing: after registering, on a failed verify link, and on the
 *  login banner when the person signed in with their mobile. */
function ResendVerification({ initialEmail = "" }: { initialEmail?: string }) {
  const [email, setEmail] = useState(initialEmail);
  const [state, setState] = useState<"idle" | "sending" | "sent" | "bad-email" | "failed">("idle");
  const send = async () => {
    if (state === "sending") return;
    const parsed = emailSchema.safeParse({ email });
    if (!parsed.success) {
      setState("bad-email");
      return;
    }
    setState("sending");
    try {
      await resendVerification(parsed.data.email);
      setState("sent");
    } catch {
      setState("failed");
    }
  };
  if (state === "sent") {
    return (
      <p role="status" className="text-sm font-medium text-success">
        Sent — check your inbox for the new link. It can take a minute to arrive.
      </p>
    );
  }
  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void send();
      }}
    >
      <Field
        label="Email address"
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
          onChange={(e) => {
            setEmail(e.target.value);
            setState("idle");
          }}
        />
      </Field>
      <Button type="submit" variant="outline" size="lg" className="min-h-touchlg w-full" disabled={state === "sending"}>
        {state === "sending" ? "Please wait…" : "Send the email again"}
      </Button>
      {state === "failed" ? (
        <p role="alert" className="mt-2 text-sm font-medium text-danger">
          We could not send it just now. Please wait a moment and try again.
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
  const {
    register,
    handleSubmit,
    getValues,
    formState: { errors, isSubmitting, submitCount },
  } = useForm<RegisterInput>({ resolver: zodResolver(registerSchema), mode: "onBlur" });

  const onSubmit = async (values: RegisterInput) => {
    setServerError(null);
    try {
      await registerApi(values);
      setDone(true);
    } catch (e) {
      // True cause, plain words: a validation refusal says what to fix, a
      // rate limit says wait, a network failure says so — never a raw
      // server string for anything else.
      if (e instanceof ApiProblem && e.code.includes("validation")) setServerError(problemMessage(e));
      else if (e instanceof ApiProblem && e.isRateLimited)
        setServerError("Too many tries. Please wait a few minutes and try again.");
      else if (e instanceof ApiProblem && e.code.startsWith("network.")) setServerError(e.detail);
      else setServerError("We could not create your account just now. Please try again in a moment.");
    }
  };

  if (done) {
    return (
      <div className="text-center">
        <MailCheck className="mx-auto mb-3 h-12 w-12 text-brand" aria-hidden />
        <h1 className="mb-2 text-xl font-semibold">Please check your email</h1>
        <p className="mb-6 text-muted">We sent you an email with a link. Tap the link to confirm your email, then sign in.</p>
        <Button size="lg" className="mb-6 min-h-touchlg w-full" onClick={() => navigate("/login")}>
          {"Sign in"}
        </Button>
        <div className="text-start">
          <p className="mb-2 text-sm text-muted">No email arrived? Check your spam folder, or send it again:</p>
          <ResendVerification initialEmail={getValues("email") ?? ""} />
        </div>
      </div>
    );
  }

  return (
    <div>
      <h1 className="mb-1 text-xl font-semibold">Create your account</h1>
      <p className="mb-4 text-sm text-muted">
        <strong className="text-ink">Owners:</strong> create your account, then follow the quick setup to open your shop.{" "}
        <strong className="text-ink">Staff:</strong> sign up and confirm your email, then your manager adds you.
      </p>
      <GoogleOutcomeBanner value={params.get("google")} />
      <FormError message={serverError} />
      <GoogleSignInButton intent="register" rememberMe returnTo="/app" />
      <form onSubmit={handleSubmit(onSubmit)} noValidate>
        <ErrorSummary errors={errors} submitCount={submitCount} />
        <Field label="Your full name" htmlFor="displayName" error={errors.displayName?.message}>
          <Input id="displayName" maxLength={200} autoComplete="name" placeholder="e.g. Ahmed Khan" {...register("displayName")} />
        </Field>
        <Field label="Email address" htmlFor="email" error={errors.email?.message}>
          <Input id="email" maxLength={320} type="email" inputMode="email" autoComplete="email" autoCapitalize="none" autoCorrect="off" spellCheck={false} placeholder="you@example.com" {...register("email")} />
        </Field>
        <Field
          label="Mobile number"
          htmlFor="mobile"
          helper="You can sign in with this number later."
          error={errors.mobile?.message}
        >
          <Input id="mobile" maxLength={50} type="tel" inputMode="tel" autoComplete="tel" placeholder="0300 1234567" {...register("mobile")} />
        </Field>
        <Field label="Password" htmlFor="password" helper={PASSWORD_HELPER} error={errors.password?.message}>
          <PasswordInput label="Password" id="password" autoComplete="new-password" {...register("password")} maxLength={256} />
        </Field>
        <Button type="submit" size="lg" className="min-h-touchlg w-full" disabled={isSubmitting}>
          {isSubmitting ? "Please wait…" : "Create my account"}
        </Button>
      </form>
      <p className="mt-4 text-center text-sm text-muted">
        {"By creating an account you agree to the"}{" "}
        <Link className={AUTH_LINK_CLASS} to="/terms">
          {"Terms"}
        </Link>{" "}
        {"and"}{" "}
        <Link className={AUTH_LINK_CLASS} to="/privacy">
          {"Privacy Policy"}
        </Link>{" "}
        {"."}
      </p>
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

  // Hint absent but a cookie may still exist (AUTH-FE-03): probe once
  // on login mount — never on anonymous public pages. Suppressed
  // after a deliberate sign-out in this load, and a pending logout is
  // retried instead of refreshing, so this cannot resurrect a
  // session the person just ended. Success flips isSignedIn and the
  // effect below navigates away without a credential ask.
  useEffect(() => {
    if (!isSignedIn) void probeTenantSession();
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
      if (e instanceof ApiProblem && e.code.includes("email_not_confirmed")) {
        setNeedsVerification(values.identifier);
      } else if (e instanceof ApiProblem && e.code.includes("captcha")) {
        // B4: reveal the provider widget (onSuspicious mode) and let the
        // person solve it, then sign in again with the token attached.
        captcha.require();
        captcha.reset();
        setServerError(
          captcha.config?.enabled
            ? "Please complete the security check below, then sign in again."
            : "Sign-in needs an extra security check that could not load here. Please reload this page, or contact support for help signing in.",
        );
      } else if (e instanceof ApiProblem && e.code.includes("account_locked")) {
        setServerError(
          "This account is locked for a little while after too many wrong tries. Please wait, then try again — or use “Forgot your password?” below.",
        );
      } else if (e instanceof ApiProblem && e.code.includes("account_inactive")) {
        setServerError(
          "This account is not active. If you work at a restaurant, ask the owner to check your account; otherwise contact support.",
        );
      } else if (e instanceof ApiProblem && e.isRateLimited) {
        setServerError("Too many tries. Please wait a few minutes and try again.");
      } else if (e instanceof ApiProblem && e.code.startsWith("network.")) {
        setServerError(e.detail);
      } else {
        // Anti-enumeration: ONE generic message for every credential failure.
        setServerError("Email/mobile or password is not correct. Please check and try again.");
      }
    }
  };

  return (
    <div>
      <h1 className="mb-1 text-xl font-semibold">Welcome back</h1>
      <p className="mb-6 text-muted">Sign in to manage your restaurant.</p>
      {params.get("expired") ? (
        <div className="mb-4">
          <InlineAlert tone="warning">Your session ended. Please sign in again.</InlineAlert>
        </div>
      ) : null}
      {params.get("logoutFailed") ? (
        <div className="mb-4">
          <InlineAlert tone="warning">
            You are signed out on this device, but we could not confirm the sign-out with the
            server. We will keep retrying it. On a shared device, please close the browser too.
          </InlineAlert>
        </div>
      ) : null}
      {params.get("mustChange") ? (
        <div className="mb-4">
          <InlineAlert tone="info">
            First, choose your own password: sign in here with the same email and the one-time
            password you were given, and you will go straight to the change-password screen.
            After that, sign in again with your new password — including on the platform
            sign-in, if you are staff.
          </InlineAlert>
        </div>
      ) : null}
      {params.get("changed") ? (
        <div className="mb-4">
          <SuccessNote>Password changed. Please sign in again with your new password.</SuccessNote>
        </div>
      ) : null}
      {params.get("deleted") ? (
        <div className="mb-4">
          <InlineAlert tone="info">
            Your account has been closed and you have been signed out. If this was a mistake, please contact support.
          </InlineAlert>
        </div>
      ) : null}
      <GoogleOutcomeBanner value={params.get("google")} />
      <FormError message={serverError} />
      <GoogleSignInButton
        intent="login"
        rememberMe={() => getLoginValues("rememberMe")}
        returnTo={effectiveReturnTo}
      />
      {needsVerification ? (
        <div className="mb-4 rounded-control bg-warning/10 px-3 py-3 text-sm" role="alert">
          <p className="mb-2 font-medium text-warning">Please confirm your email first. Check your inbox for the link.</p>
          {/* The resend endpoint takes an email address only. When the
              person signed in with their mobile number, ask for the email
              here instead of silently posting the phone number. */}
          <ResendVerification initialEmail={needsVerification.includes("@") ? needsVerification : ""} />
        </div>
      ) : null}
      <form onSubmit={handleSubmit(onSubmit)} noValidate>
        <ErrorSummary errors={errors} submitCount={submitCount} />
        <Field label="Email or mobile number" htmlFor="identifier" error={errors.identifier?.message}>
          <Input id="identifier" maxLength={320} autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck={false} placeholder="you@example.com or 0300 1234567" {...register("identifier")} />
        </Field>
        <Field label="Password" htmlFor="password" error={errors.password?.message}>
          <PasswordInput label="Password" id="password" {...register("password")} maxLength={256} />
        </Field>
        <RememberMeField id="rememberMe" {...register("rememberMe")} />
        {/* Forgot-password sits with the password field, where people look
            for it when they cannot remember it (Auth Forms Review F7). */}
        <p className="mb-2 text-end text-sm">
          <Link className={AUTH_LINK_CLASS} to="/forgot-password">
            {"Forgot your password?"}
          </Link>
        </p>
        {captcha.showWidget ? (
          <CaptchaWidget key={captcha.resetKey} config={captcha.config} onToken={captcha.setToken} />
        ) : null}
        <Button type="submit" size="lg" className="min-h-touchlg w-full" disabled={isSubmitting || captcha.blocked}>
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
      return;
    }
    setNameError(null);
    if (!mobile.trim()) {
      setFieldError("Please write your mobile number");
      return;
    }
    if (!isValidPakistaniMobile(mobile)) {
      setFieldError("Use a Pakistani mobile number, like 0300 1234567");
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
      } else if (
        e instanceof ApiProblem &&
        e.code === "auth.google_completion_conflict"
      ) {
        // Enumeration-safe: never reveal which detail is taken.
        setServerError(
          "We could not finish creating your account with those details. Check the number and try again — or sign in if you already have an account.",
        );
      } else if (e instanceof ApiProblem && e.isRateLimited) {
        setServerError("Too many tries. Please wait a few minutes and try again.");
      } else if (e instanceof ApiProblem && e.code.startsWith("network.")) {
        setServerError(e.detail);
      } else {
        setServerError("We could not finish creating your account just now. Please try again in a moment.");
      }
    }
  };

  if (checkEmail) {
    return (
      <div className="text-center">
        <MailCheck className="mx-auto mb-3 h-12 w-12 text-brand" aria-hidden />
        <h1 className="mb-2 text-xl font-semibold">Please check your email</h1>
        <p className="mb-6 text-muted">
          We sent you an email with a link. Tap the link to confirm your email, then sign in
          with Google or your password.
        </p>
        <Button size="lg" className="mb-6 min-h-touchlg w-full" onClick={() => navigate("/login")}>
          {"Sign in"}
        </Button>
        <div className="text-start">
          <p className="mb-2 text-sm text-muted">No email arrived? Check your spam folder, or send it again:</p>
          <ResendVerification initialEmail={pending?.email ?? ""} />
        </div>
      </div>
    );
  }

  if (expired) {
    return (
      <div>
        <h1 className="mb-1 text-xl font-semibold">This took too long</h1>
        <p className="mb-6 text-muted">
          For your safety, the Google sign-up step ended. Start again — it only takes a moment.
        </p>
        <Button size="lg" className="min-h-touchlg w-full" onClick={() => navigate("/register")}>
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
        <h1 className="mb-1 text-xl font-semibold">One more step</h1>
        <p className="mb-6 text-muted">
          We could not load your Google sign-up just now. Please try again in a moment.
        </p>
        <Button
          size="lg"
          className="mb-3 min-h-touchlg w-full"
          onClick={() => setPendingAttempt((a) => a + 1)}
        >
          {"Try again"}
        </Button>
        <Button
          size="lg"
          variant="outline"
          className="min-h-touchlg w-full"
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
      <p className="mb-4 text-sm text-muted">
        {pending.emailConfirmedByGoogle ? (
          <>
            Google confirmed <bdi>{pending.email}</bdi>. Add your mobile number to finish
            creating your account.
          </>
        ) : (
          <>
            You are creating your account with <bdi>{pending.email}</bdi>. Add your mobile
            number to finish. We will also send you an email to confirm this address.
          </>
        )}{" "}
        You can sign in with this number later, once you set a password.
      </p>
      <FormError message={serverError} />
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
              maxLength={200}
              autoComplete="name"
              placeholder="e.g. Ahmed Khan"
              value={displayName}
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
            maxLength={50}
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            placeholder="0300 1234567"
            value={mobile}
            onChange={(e) => {
              setMobile(e.target.value);
              setFieldError(null);
            }}
          />
        </Field>
        <Button type="submit" size="lg" className="min-h-touchlg w-full" disabled={busy}>
          {busy ? "Please wait…" : "Finish creating my account"}
        </Button>
      </form>
      <p className="mt-4 text-center text-sm text-muted">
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
          className="mb-3 min-h-touchlg w-full"
          onClick={() => setAttempt((a) => a + 1)}
        >
          {"Try again"}
        </Button>
      ) : null}
      <Button
        size="lg"
        variant="outline"
        className="min-h-touchlg w-full"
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
  const [state, setState] = useState<"working" | "ok" | "bad">("working");
  // The token is single-use, and React StrictMode (dev) invokes effects
  // twice: without this guard the second call fails with "already used"
  // and overwrote the success state, so the page told the user "This link
  // did not work" for a link that had just worked (the email WAS verified —
  // sign-in succeeded afterwards). Submit each token exactly once.
  const submittedToken = useRef<string | null>(null);
  useEffect(() => {
    if (!token) {
      setState("bad");
      return;
    }
    if (submittedToken.current === token) return;
    submittedToken.current = token;
    verifyEmail(token)
      .then(() => setState("ok"))
      .catch(() => setState((s) => (s === "ok" ? s : "bad")));
  }, [token]);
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
          <h1 className="mb-2 text-xl font-semibold">Email confirmed</h1>
          <p className="mb-6 text-muted">Now sign in and set up your restaurant. It takes a few minutes.</p>
          <Button size="lg" className="min-h-touchlg w-full" onClick={() => navigate("/login")}>
            {"Sign in"}
          </Button>
        </>
      ) : null}
      {state === "bad" ? (
        <>
          <h1 className="mb-2 text-xl font-semibold">This link did not work</h1>
          <p className="mb-6 text-muted">
            The link may have expired, or your email may already be confirmed — if you confirmed it before, just sign
            in. Otherwise, send yourself a new link:
          </p>
          <div className="mb-4 text-start">
            <ResendVerification />
          </div>
          <Button size="lg" className="min-h-touchlg w-full" onClick={() => navigate("/login")}>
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
  const [sent, setSent] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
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
      setSent(true);
    } catch (e) {
      setSendError(
        e instanceof ApiProblem && e.isRateLimited
          ? "Too many tries. Please wait a few minutes and try again."
          : e instanceof ApiProblem && e.code.startsWith("network.")
            ? e.detail
            : "We could not send the email just now. Please try again in a moment.",
      );
    }
  };
  if (sent) {
    return (
      <div className="text-center">
        <MailCheck className="mx-auto mb-3 h-12 w-12 text-brand" aria-hidden />
        <h1 className="mb-2 text-xl font-semibold">Check your email</h1>
        <p className="text-muted">If an account exists for that email, we sent a link to set a new password. It works for 24 hours — check your spam folder too.</p>
        <p className="mt-4 text-sm">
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
          ? "Staff accounts only. Write your staff email and we will send you a link to set a new password. The link works for 24 hours."
          : "Write your email and we will send you a link to set a new password. The link works for 24 hours."}
      </p>
      <FormError message={sendError} />
      <form onSubmit={handleSubmit(onSubmit)} noValidate>
        <ErrorSummary errors={errors} submitCount={submitCount} />
        <Field label="Email address" htmlFor="email" error={errors.email?.message}>
          <Input id="email" maxLength={320} type="email" inputMode="email" autoComplete="email" autoCapitalize="none" autoCorrect="off" spellCheck={false} {...register("email")} />
        </Field>
        <Button type="submit" size="lg" className="min-h-touchlg w-full" disabled={isSubmitting}>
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
      navigate(forPlatform ? "/platform/login" : "/login?changed=1", { replace: true });
    } catch (e) {
      // A password the server refuses (too short, same as before, …) is NOT
      // a dead link — telling the user to request a new link loops forever.
      if (e instanceof ApiProblem && e.code.includes("validation")) {
        setServerError(problemMessage(e));
      } else if (e instanceof ApiProblem && e.isRateLimited) {
        setServerError("Too many tries. Please wait a few minutes and try again.");
      } else if (e instanceof ApiProblem && e.code.startsWith("network.")) {
        setServerError(e.detail);
      } else {
        setServerError("This link did not work. It may have expired — please request a new one.");
      }
    }
  };
  if (!token) {
    return (
      <div className="text-center">
        <h1 className="mb-2 text-xl font-semibold">This link is not complete</h1>
        <p className="mb-6 text-muted">Please open the link from your email again, or request a new one.</p>
        <Button
          size="lg"
          className="min-h-touchlg w-full"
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
      <FormError message={serverError} />
      <form onSubmit={handleSubmit(onSubmit)} noValidate>
        <ErrorSummary errors={errors} submitCount={submitCount} />
        <Field label="New password" htmlFor="newPassword" helper={PASSWORD_HELPER} error={errors.newPassword?.message}>
          <PasswordInput label="New password" id="newPassword" autoComplete="new-password" {...register("newPassword")} maxLength={256} />
        </Field>
        <Field label="Write it again" htmlFor="confirm" error={errors.confirm?.message}>
          <PasswordInput label="Write it again" id="confirm" autoComplete="new-password" {...register("confirm")} maxLength={256} />
        </Field>
        <Button type="submit" size="lg" className="min-h-touchlg w-full" disabled={isSubmitting}>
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
        e instanceof ApiProblem && e.code.startsWith("network.")
          ? e.detail
          : e instanceof ApiProblem && e.code.includes("wrong_current_password")
            ? "The password you were given is not correct. Please check it and try again."
            : e instanceof ApiProblem && e.code.includes("validation")
              ? problemMessage(e)
              : "That did not work. Check the password you were given and try again.",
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
          className="min-h-touchlg w-full"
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
      <p className="mb-6 text-muted">
        You were given a one-time password. For your safety, choose your own password now —
        nothing else opens until you do. After changing it you will sign in again with the new one.
      </p>
      <FormError message={serverError} />
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <ErrorSummary errors={errors} submitCount={submitCount} />
        <Field label="Password you were given" htmlFor="cp-current" error={errors["cp-current"]}>
          <PasswordInput label="Password you were given" id="cp-current" maxLength={PASSWORD_MAX_LENGTH} value={currentPw} onChange={(e) => setCurrentPw(e.target.value)} />
        </Field>
        <Field label="Your new password" htmlFor="cp-new" helper={PASSWORD_HELPER} error={errors["cp-new"]}>
          <PasswordInput label="Your new password" id="cp-new" autoComplete="new-password" maxLength={PASSWORD_MAX_LENGTH} value={newPw} onChange={(e) => setNewPw(e.target.value)} />
        </Field>
        <Field label="Write the new password again" htmlFor="cp-confirm" error={errors["cp-confirm"]}>
          <PasswordInput label="Write the new password again" id="cp-confirm" autoComplete="new-password" maxLength={PASSWORD_MAX_LENGTH} value={confirmPw} onChange={(e) => setConfirmPw(e.target.value)} />
        </Field>
        <Button type="submit" size="lg" className="min-h-touchlg w-full" disabled={busy}>
          {busy ? "Please wait…" : "Change my password"}
        </Button>
      </form>
      <Button
        type="button"
        variant="ghost"
        className="mt-3 w-full"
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
      if (e instanceof ApiProblem && e.code.includes("validation")) {
        setServerError(problemMessage(e));
      } else if (e instanceof ApiProblem && e.isRateLimited) {
        setServerError("Too many tries. Please wait a few minutes and try again.");
      } else if (e instanceof ApiProblem && e.code.startsWith("network.")) {
        setServerError(e.detail);
      } else {
        setServerError(
          "This link did not work. It may have expired or already been used — please ask your manager for a new activation link.",
        );
      }
    }
  };
  if (!token) {
    return (
      <div className="text-center">
        <h1 className="mb-2 text-xl font-semibold">This link is not complete</h1>
        <p className="mb-6 text-muted">
          Please open the full activation link your manager sent you, or ask them for a new one.
        </p>
        <Button size="lg" className="min-h-touchlg w-full" onClick={() => navigate("/login")}>
          {"Sign in"}
        </Button>
      </div>
    );
  }
  if (done) {
    return (
      <div className="text-center">
        <MailCheck className="mx-auto mb-3 h-12 w-12 text-success" aria-hidden />
        <h1 className="mb-2 text-xl font-semibold">Your account is ready</h1>
        <p className="mb-6 text-muted">
          Your password is set. Sign in with your email or mobile number and your new password.
        </p>
        <Button size="lg" className="min-h-touchlg w-full" onClick={() => navigate("/login", { replace: true })}>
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
      <FormError message={serverError} />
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
            {...register("newPassword")}
            maxLength={256}
          />
        </Field>
        <Field label="Write it again" htmlFor="confirm" error={errors.confirm?.message}>
          <PasswordInput
            label="Write it again"
            id="confirm"
            autoComplete="new-password"
            {...register("confirm")}
            maxLength={256}
          />
        </Field>
        <Button type="submit" size="lg" className="min-h-touchlg w-full" disabled={isSubmitting}>
          {isSubmitting ? "Please wait…" : "Set password and activate"}
        </Button>
      </form>
    </div>
  );
}
