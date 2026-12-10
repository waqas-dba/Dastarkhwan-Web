import { forwardRef, useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslation } from "react-i18next";
import { Eye, EyeOff, MailCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field, SuccessNote } from "@/components/shared";
import { ApiProblem } from "@/lib/api/problem";
import {
  forgotPassword,
  login,
  register as registerApi,
  resendVerification,
  resetPassword,
  verifyEmail,
} from "./api";
import { emailSchema, loginSchema, registerSchema, resetSchema, type LoginInput, type RegisterInput } from "./schemas";

/** forwardRef is load-bearing: react-hook-form's register() hands the field
 *  a ref, and without forwarding it the form never sees the typed value —
 *  every password field submitted as empty ("Required") and login/register/
 *  reset were impossible in a real browser (found by the completion-program
 *  Playwright battery, 2026-12-10). */
export const PasswordInput = forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement> & { label: string }>(
  function PasswordInput(props, ref) {
  const { t } = useTranslation();
  const [show, setShow] = useState(false);
  const { label, id, ...rest } = props;
  return (
    <div className="relative">
      <Input ref={ref} id={id} type={show ? "text" : "password"} autoComplete="current-password" {...rest} />
      <button
        type="button"
        onClick={() => setShow((s) => !s)}
        aria-label={show ? t("auth.hidePassword") : t("auth.showPassword")}
        className="absolute end-1 top-0 flex min-h-touch min-w-touch items-center justify-center text-muted"
      >
        {show ? <EyeOff className="h-5 w-5" aria-hidden /> : <Eye className="h-5 w-5" aria-hidden />}
      </button>
      <span className="sr-only">{label}</span>
    </div>
  );
  },
);

function FormError({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <p role="alert" className="mb-4 rounded-lg bg-danger/10 px-3 py-2 text-sm font-medium text-danger">
      {message}
    </p>
  );
}

export function RegisterPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [serverError, setServerError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<RegisterInput>({ resolver: zodResolver(registerSchema) });

  const onSubmit = async (values: RegisterInput) => {
    setServerError(null);
    try {
      await registerApi(values);
      setDone(true);
    } catch (e) {
      setServerError(e instanceof ApiProblem ? e.detail : "Something went wrong. Please try again.");
    }
  };

  if (done) {
    return (
      <div className="text-center">
        <MailCheck className="mx-auto mb-3 h-12 w-12 text-brand" aria-hidden />
        <h1 className="mb-2 text-2xl font-semibold">{t("auth.checkEmail")}</h1>
        <p className="mb-6 text-muted">{t("auth.checkEmailBody")}</p>
        <Button className="w-full" onClick={() => navigate("/login")}>
          {t("auth.signIn")}
        </Button>
      </div>
    );
  }

  return (
    <div>
      <h1 className="mb-1 text-2xl font-semibold">Create your account</h1>
      <p className="mb-6 text-muted">For restaurant and café owners. Free to try.</p>
      <FormError message={serverError} />
      <form onSubmit={handleSubmit(onSubmit)} noValidate>
        <Field label={t("auth.fullName")} htmlFor="displayName" error={errors.displayName?.message}>
          <Input id="displayName" autoComplete="name" placeholder="e.g. Ahmed Khan" {...register("displayName")} />
        </Field>
        <Field label={t("auth.email")} htmlFor="email" error={errors.email?.message}>
          <Input id="email" type="email" inputMode="email" autoComplete="email" placeholder="you@example.com" {...register("email")} />
        </Field>
        <Field
          label={t("auth.mobile")}
          htmlFor="mobile"
          helper="You can sign in with this number later."
          error={errors.mobile?.message}
        >
          <Input id="mobile" type="tel" inputMode="tel" autoComplete="tel" placeholder="0300 1234567" {...register("mobile")} />
        </Field>
        <Field label={t("auth.password")} htmlFor="password" helper="At least 8 characters." error={errors.password?.message}>
          <PasswordInput label={t("auth.password")} id="password" autoComplete="new-password" {...register("password")} />
        </Field>
        <Button type="submit" size="lg" className="w-full" disabled={isSubmitting}>
          {isSubmitting ? "Please wait…" : t("auth.createAccount")}
        </Button>
      </form>
      <p className="mt-4 text-center text-sm text-muted">
        Already have an account?{" "}
        <Link className="font-semibold text-brand" to="/login">
          {t("auth.signIn")}
        </Link>
      </p>
    </div>
  );
}

export function LoginPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [serverError, setServerError] = useState<string | null>(null);
  const [needsVerification, setNeedsVerification] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    getValues,
    formState: { errors, isSubmitting },
  } = useForm<LoginInput>({ resolver: zodResolver(loginSchema) });

  const onSubmit = async (values: LoginInput) => {
    setServerError(null);
    setNeedsVerification(null);
    try {
      await login(values.identifier, values.password);
      const returnTo = params.get("returnTo");
      const expired = params.get("expired");
      void expired;
      navigate(returnTo && returnTo.startsWith("/app") ? returnTo : "/app", { replace: true });
    } catch (e) {
      if (e instanceof ApiProblem && e.code.includes("email_not_confirmed")) {
        setNeedsVerification(values.identifier);
      } else {
        // Anti-enumeration: ONE generic message for every credential failure.
        setServerError(t("auth.invalidCredentials"));
      }
    }
  };

  return (
    <div>
      <h1 className="mb-1 text-2xl font-semibold">Welcome back</h1>
      <p className="mb-6 text-muted">Sign in to manage your restaurant.</p>
      {params.get("expired") ? (
        <div className="mb-4">
          <SuccessNote>Your session ended. Please sign in again.</SuccessNote>
        </div>
      ) : null}
      <FormError message={serverError} />
      {needsVerification ? (
        <div className="mb-4 rounded-lg bg-warning/10 px-3 py-3 text-sm text-warning" role="alert">
          <p className="mb-2 font-medium">Please confirm your email first. Check your inbox for the link.</p>
          <Button
            variant="outline"
            size="sm"
            onClick={() => void resendVerification(needsVerification).catch(() => undefined)}
          >
            Send the email again
          </Button>
          <span className="sr-only">{getValues("identifier")}</span>
        </div>
      ) : null}
      <form onSubmit={handleSubmit(onSubmit)} noValidate>
        <Field label={t("auth.emailOrMobile")} htmlFor="identifier" error={errors.identifier?.message}>
          <Input id="identifier" autoComplete="username" placeholder="you@example.com or 0300 1234567" {...register("identifier")} />
        </Field>
        <Field label={t("auth.password")} htmlFor="password" error={errors.password?.message}>
          <PasswordInput label={t("auth.password")} id="password" {...register("password")} />
        </Field>
        <Button type="submit" size="lg" className="w-full" disabled={isSubmitting}>
          {isSubmitting ? "Please wait…" : t("auth.signIn")}
        </Button>
      </form>
      <div className="mt-4 flex items-center justify-between text-sm">
        <Link className="font-semibold text-brand" to="/forgot-password">
          {t("auth.forgotPassword")}
        </Link>
        <Link className="font-semibold text-brand" to="/register">
          {t("auth.getStarted")}
        </Link>
      </div>
    </div>
  );
}

export function VerifyEmailPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const token = params.get("token") ?? "";
  const [state, setState] = useState<"working" | "ok" | "bad">("working");
  useEffect(() => {
    if (!token) {
      setState("bad");
      return;
    }
    verifyEmail(token)
      .then(() => setState("ok"))
      .catch(() => setState("bad"));
  }, [token]);
  return (
    <div className="text-center">
      {state === "working" ? <p className="text-lg">Confirming your email…</p> : null}
      {state === "ok" ? (
        <>
          <MailCheck className="mx-auto mb-3 h-12 w-12 text-success" aria-hidden />
          <h1 className="mb-2 text-2xl font-semibold">Email confirmed</h1>
          <p className="mb-6 text-muted">Now sign in and set up your restaurant. It takes a few minutes.</p>
          <Button className="w-full" onClick={() => navigate("/login")}>
            Sign in
          </Button>
        </>
      ) : null}
      {state === "bad" ? (
        <>
          <h1 className="mb-2 text-2xl font-semibold">This link did not work</h1>
          <p className="mb-6 text-muted">The link may have expired. Sign in and we will send a new one.</p>
          <Button className="w-full" onClick={() => navigate("/login")}>
            Sign in
          </Button>
        </>
      ) : null}
    </div>
  );
}

export function ForgotPasswordPage() {
  const [sent, setSent] = useState(false);
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<{ email: string }>({ resolver: zodResolver(emailSchema) });
  const onSubmit = async (v: { email: string }) => {
    // Always the same answer — never reveal whether an account exists.
    await forgotPassword(v.email).catch(() => undefined);
    setSent(true);
  };
  if (sent) {
    return (
      <div className="text-center">
        <MailCheck className="mx-auto mb-3 h-12 w-12 text-brand" aria-hidden />
        <h1 className="mb-2 text-2xl font-semibold">Check your email</h1>
        <p className="text-muted">If an account exists for that email, we sent a link to set a new password.</p>
      </div>
    );
  }
  return (
    <div>
      <h1 className="mb-1 text-2xl font-semibold">Forgot your password?</h1>
      <p className="mb-6 text-muted">Write your email and we will send you a link to set a new password.</p>
      <form onSubmit={handleSubmit(onSubmit)} noValidate>
        <Field label="Email address" htmlFor="email" error={errors.email?.message}>
          <Input id="email" type="email" inputMode="email" autoComplete="email" {...register("email")} />
        </Field>
        <Button type="submit" size="lg" className="w-full" disabled={isSubmitting}>
          Send the link
        </Button>
      </form>
    </div>
  );
}

export function ResetPasswordPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const token = params.get("token") ?? "";
  const [serverError, setServerError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<{ newPassword: string; confirm: string }>({ resolver: zodResolver(resetSchema) });
  const onSubmit = async (v: { newPassword: string }) => {
    setServerError(null);
    try {
      await resetPassword(token, v.newPassword);
      navigate("/login", { replace: true });
    } catch {
      setServerError("This link did not work. It may have expired — please request a new one.");
    }
  };
  return (
    <div>
      <h1 className="mb-6 text-2xl font-semibold">Set a new password</h1>
      <FormError message={serverError} />
      <form onSubmit={handleSubmit(onSubmit)} noValidate>
        <Field label="New password" htmlFor="newPassword" error={errors.newPassword?.message}>
          <PasswordInput label="New password" id="newPassword" autoComplete="new-password" {...register("newPassword")} />
        </Field>
        <Field label="Write it again" htmlFor="confirm" error={errors.confirm?.message}>
          <PasswordInput label="Write it again" id="confirm" autoComplete="new-password" {...register("confirm")} />
        </Field>
        <Button type="submit" size="lg" className="w-full" disabled={isSubmitting}>
          Save new password
        </Button>
      </form>
      <p className="mt-4 text-center text-sm">
        <Link className="font-semibold text-brand" to="/forgot-password">
          Request a new link
        </Link>
      </p>
    </div>
  );
}
