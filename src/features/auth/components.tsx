import {
  forwardRef,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Eye,
  EyeOff,
  Info,
} from "lucide-react";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/shared";

/**
 * Shared auth primitives (auth UX redesign 2026-12-22). One home for the
 * pieces tenant + platform auth genuinely share, instead of a page file
 * acting as the component library and three divergent danger alerts.
 * Compact standard throughout: 6px `rounded-control`, ≥44px targets
 * ≤1023px, 38px at lg.
 */

/** Shared auth link touch target: ≥44px until lg (1024px), compact 38px
 *  only on desktop — sm: would shrink it at 640-1023px. */
export const AUTH_LINK_CLASS =
  "inline-flex min-h-touch lg:min-h-[38px] items-center px-1 font-semibold text-brand";

/** Primary auth submit: 48px on phone/tablet, compact 38px at lg —
 *  matching the inputs beside it instead of staying 48px on desktop. */
export const AUTH_PRIMARY_CLASS = "min-h-touchlg lg:min-h-control w-full";

/** Secondary auth action (outline/ghost full-width): 44px → 38px. */
export const AUTH_SECONDARY_CLASS = "min-h-touch lg:min-h-[38px] w-full";

/** The one auth alert (replaces tenant FormError + platform Feedback's
 *  error leg + hand-rolled session banners). Honest tone, never a green
 *  success note for warnings or errors; icon + text, never colour alone. */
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
export const PasswordInput = forwardRef<
  HTMLInputElement,
  React.InputHTMLAttributes<HTMLInputElement> & { label: string }
>(function PasswordInput(props, ref) {
  const [show, setShow] = useState(false);
  const { label: _unusedLabel, id, className, ...rest } = props;
  void _unusedLabel;
  return (
    <div className="relative">
      {/* pe-20: typed characters must clear the absolutely-positioned
          show/hide toggle at the end of the field. Icon + tiny word:
          an eye alone is not readable for low-literacy users. */}
      <Input
        ref={ref}
        id={id}
        type={show ? "text" : "password"}
        autoComplete="current-password"
        className={`pe-20 ${className ?? ""}`}
        {...rest}
      />
      <button
        type="button"
        disabled={rest.disabled}
        onClick={() => setShow((s) => !s)}
        aria-label={show ? "Hide password" : "Show password"}
        aria-pressed={show}
        className="absolute end-0 top-0 flex min-h-touch lg:min-h-[38px] min-w-touch lg:min-w-10 items-center justify-center gap-1 px-2 text-xs font-semibold text-muted disabled:opacity-50"
      >
        {show ? (
          <EyeOff className="h-5 w-5" aria-hidden />
        ) : (
          <Eye className="h-5 w-5" aria-hidden />
        )}
        <span aria-hidden>{show ? "Hide" : "Show"}</span>
      </button>
    </div>
  );
});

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

/** Heading for a screen reached by a state transition (check-email,
 *  sent, confirmed, dead link…): focus moves to it on mount so
 *  keyboard/screen-reader users are told the state changed instead of
 *  being left on a button that no longer exists. Not for a page's
 *  first-render heading. */
export function StateHeading({
  children,
  className = "mb-2 text-xl font-semibold",
}: {
  children: ReactNode;
  className?: string;
}) {
  const ref = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    ref.current?.focus();
  }, []);
  return (
    <h1 ref={ref} tabIndex={-1} className={`${className} outline-none`}>
      {children}
    </h1>
  );
}

export type VerificationState = "verified" | "pending" | "not-set";

/** Plain-words verification status: icon + words, never colour alone.
 *  Only for states the person may know (their own pending email, their
 *  authenticator mid-setup) — never pre-auth account state. */
export function VerificationStatus({
  state,
  label,
}: {
  state: VerificationState;
  label: string;
}) {
  const Icon = state === "verified" ? CheckCircle2 : Clock;
  const cls =
    state === "verified" ? "text-success" : "text-warning";
  return (
    <span className={`inline-flex items-center gap-1 text-sm font-medium ${cls}`}>
      <Icon className="h-4 w-4 shrink-0" aria-hidden />
      {label}
    </span>
  );
}

/**
 * A value the system already knows (the email a link was sent to, the
 * staff email being enrolled) shown as READ-ONLY text — never an editable
 * textbox. Editing such a box cannot change the account (email is
 * immutable; there is no change-email flow), yet the silent-success
 * resend endpoint would still answer "Sent", stranding the person.
 * <bdi> keeps an LTR address intact inside any surrounding text.
 */
export function ReadOnlyIdentity({
  label,
  value,
  status,
  className = "",
}: {
  label: string;
  value: string;
  status?: { state: VerificationState; label: string };
  className?: string;
}) {
  return (
    <div className={`rounded-control bg-brand-soft/60 px-3 py-2 ${className}`}>
      <p className="text-[13px] text-muted">{label}</p>
      <p className="break-all font-semibold text-ink">
        <bdi>{value}</bdi>
      </p>
      {status ? (
        <p className="mt-0.5">
          <VerificationStatus state={status.state} label={status.label} />
        </p>
      ) : null}
    </div>
  );
}

/** The 6-digit authenticator code field, one implementation for the
 *  platform login + confirm steps: numeric keyboard, one-time-code
 *  autocomplete, non-digits stripped as typed. */
export function AuthenticatorCodeInput({
  id,
  label,
  helper,
  optional,
  error,
  value,
  disabled,
  onChange,
}: {
  id: string;
  label: string;
  helper?: string;
  optional?: boolean;
  error?: string;
  value: string;
  disabled?: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <Field label={label} htmlFor={id} helper={helper} optional={optional} error={error}>
      <Input
        id={id}
        inputMode="numeric"
        autoComplete="one-time-code"
        maxLength={6}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value.replace(/\D/g, "").slice(0, 6))}
      />
    </Field>
  );
}

/**
 * Client-side resend cooldown: after a send, the button waits N seconds
 * before it can be tapped again. This only stops repeat taps on this
 * screen — it is NOT a claim about any server cooldown, and the copy
 * must never present it as one. Returns seconds left (0 = ready) and a
 * starter to call after a successful send.
 */
export function useResendCooldown(seconds = 30): {
  remaining: number;
  start: () => void;
} {
  const [endsAt, setEndsAt] = useState(0);
  const [remaining, setRemaining] = useState(0);
  useEffect(() => {
    if (!endsAt) return;
    const tick = () => {
      const left = Math.max(0, Math.ceil((endsAt - Date.now()) / 1000));
      setRemaining(left);
      // Stop ticking at zero — no 250ms interval for the life of the
      // screen on a low-end phone.
      if (left <= 0) clearInterval(t);
    };
    const t = setInterval(tick, 250);
    tick();
    return () => clearInterval(t);
  }, [endsAt]);
  return {
    remaining,
    start: () => {
      setRemaining(seconds);
      setEndsAt(Date.now() + seconds * 1000);
    },
  };
}
