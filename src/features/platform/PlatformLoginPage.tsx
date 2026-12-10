import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/shared";
import { setPlatformToken } from "@/lib/auth/session";
import { platformLogin, platformMfaConfirm, platformMfaSetup, type PlatformLoginResult } from "./api";
import { Feedback } from "./shared";
import { qrSvgPath } from "@/features/tables/qr";

type View = "login" | "enroll" | "confirm";

/**
 * Platform staff sign-in — staff only, never linked from public pages.
 * MFA is OPTIONAL (D-145): email + password sign in; the authenticator
 * code is needed only for accounts that set one up. Setup stays available
 * below for staff who want it. Failures show one plain message — never
 * which part failed.
 */
export default function PlatformLoginPage() {
  const navigate = useNavigate();
  const [view, setView] = useState<View>("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [enrollmentUri, setEnrollmentUri] = useState("");
  const [busy, setBusy] = useState(false);
  const [keyCopied, setKeyCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const genericError = "Sign-in failed. Check your email, password and code, then try again.";

  function finish(result: PlatformLoginResult | null | undefined): boolean {
    if (result?.accessToken) {
      setPlatformToken(result.accessToken);
      navigate("/platform", { replace: true });
      return true;
    }
    if (result?.enrollmentUri) {
      setEnrollmentUri(result.enrollmentUri);
      setView("confirm");
      return true;
    }
    return false;
  }

  async function onLogin(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const result = await platformLogin({ email, password, code: code.trim() || undefined });
      if (!finish(result)) setError(genericError);
    } catch {
      setError(genericError);
    } finally {
      setBusy(false);
    }
  }

  async function onStartSetup(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const result = await platformMfaSetup({ email, password });
      if (result?.enrollmentUri) {
        setEnrollmentUri(result.enrollmentUri);
        setView("confirm");
      } else if (!finish(result)) {
        setError(genericError);
      }
    } catch {
      setError(genericError);
    } finally {
      setBusy(false);
    }
  }

  async function onConfirm(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const result = await platformMfaConfirm({ email, password, code: code.trim() });
      if (!finish(result)) {
        // Confirm may succeed without returning a token — sign in with the code.
        const login = await platformLogin({ email, password, code: code.trim() });
        if (!finish(login)) setError(genericError);
      }
    } catch {
      setError(genericError);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-brand-deep px-4 py-10">
      <div className="w-full max-w-md rounded-2xl bg-surface p-6 shadow-xl">
        <div className="mb-5 flex items-center gap-3">
          <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-brand text-white">
            <ShieldCheck className="h-6 w-6" aria-hidden />
          </span>
          <div>
            <h1 className="text-xl font-semibold text-ink">Dastarkhwan Platform</h1>
            <p className="text-sm text-muted">Staff only. This area manages every business on Dastarkhwan.</p>
          </div>
        </div>

        <div className="mb-4">
          <Feedback error={error} />
        </div>

        {view === "confirm" ? (
          <form onSubmit={onConfirm}>
            <div className="mb-4 rounded-lg bg-brand-soft p-3">
              <p className="mb-2 text-sm font-medium text-ink">Set up your authenticator app</p>
              <ol className="mb-3 list-decimal space-y-1 pl-5 text-sm text-muted">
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
              <p className="mb-1 text-sm text-muted">Setup key (if you cannot scan):</p>
              <p className="break-all rounded-md bg-surface px-2 py-1.5 font-mono text-sm font-semibold tracking-wider text-ink">
                {setupKey(enrollmentUri)}
              </p>
              <Button
                type="button"
                variant="outline"
                className="mt-2 w-full"
                onClick={() => {
                  const secret = /[?&]secret=([^&]+)/.exec(enrollmentUri)?.[1] ?? enrollmentUri;
                  void navigator.clipboard?.writeText(secret).then(
                    () => setKeyCopied(true),
                    () => setKeyCopied(false),
                  );
                }}
              >
                {keyCopied ? "Setup key copied" : "Copy setup key"}
              </Button>
            </div>
            <Field label="Code from the app" htmlFor="pl-code" helper="The 6-digit code your authenticator app is showing now.">
              <Input
                id="pl-code"
                inputMode="numeric"
                autoComplete="one-time-code"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                required
              />
            </Field>
            <Button type="submit" className="w-full" disabled={busy}>
              {busy ? "Please wait…" : "Confirm and sign in"}
            </Button>
            <Button type="button" variant="ghost" className="mt-2 w-full" onClick={() => setView("login")}>
              Back to sign in
            </Button>
          </form>
        ) : (
          <form onSubmit={view === "enroll" ? onStartSetup : onLogin}>
            <Field label="Email" htmlFor="pl-email">
              <Input
                id="pl-email"
                type="email"
                autoComplete="username"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />
            </Field>
            <Field label="Password" htmlFor="pl-password">
              <Input
                id="pl-password"
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />
            </Field>
            {view === "login" ? (
              <Field label="Authenticator code" htmlFor="pl-code" optional helper="Only if you set up an authenticator app. Leave empty if you have not.">
                <Input
                  id="pl-code"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                />
              </Field>
            ) : null}
            {view === "enroll" ? (
              <p className="mb-3 text-sm text-muted">
                Enter your staff email and password. We will show a QR code and setup key for your
                authenticator app; after you confirm the code it shows, you are signed in.
              </p>
            ) : null}
            <Button type="submit" className="w-full" disabled={busy}>
              {busy ? "Please wait…" : view === "enroll" ? "Start authenticator setup" : "Sign in"}
            </Button>
            {view === "login" ? (
              <>
                <div className="mt-4 rounded-lg bg-brand-soft p-3 text-center">
                  <p className="mb-2 text-sm text-ink">
                    <span className="font-semibold">Want extra security?</span> An authenticator app is
                    optional — email and password alone sign you in. Set one up any time:
                  </p>
                  <Button type="button" variant="outline" className="w-full" onClick={() => setView("enroll")}>
                    Set up my authenticator
                  </Button>
                </div>
                <p className="mt-3 text-center text-sm">
                  <Link
                    to="/forgot-password?return=platform"
                    className="font-medium text-primary underline-offset-4 hover:underline"
                  >
                    Forgot your password?
                  </Link>
                </p>
              </>
            ) : (
              <Button type="button" variant="ghost" className="mt-2 w-full" onClick={() => setView("login")}>
                Back to sign in
              </Button>
            )}
          </form>
        )}
      </div>
    </div>
  );
}

/** Extracts the TOTP secret from the otpauth URI and groups it in fours so
 *  it can be typed into an authenticator app by hand. Falls back to the
 *  full URI if the shape is unexpected. */
function setupKey(enrollmentUri: string): string {
  const secret = /[?&]secret=([^&]+)/.exec(enrollmentUri)?.[1];
  if (!secret) return enrollmentUri;
  return secret.replace(/(.{4})/g, "$1 ").trim();
}

/** Scannable QR of the otpauth URI, rendered with the vendored table-QR
 *  encoder (no extra dependency). Falls back to nothing if encoding fails —
 *  the setup key below the QR still works by hand. */
function QrImage({ value }: { value: string }) {
  try {
    const qr = qrSvgPath(value);
    return (
      <svg
        viewBox={qr.viewBox}
        role="img"
        aria-label="QR code for authenticator setup"
        className="h-44 w-44 rounded-md bg-white p-2"
      >
        <rect width="100%" height="100%" fill="#fff" />
        <path d={qr.path} fill="#000" />
      </svg>
    );
  } catch {
    return null;
  }
}
