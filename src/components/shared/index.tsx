import type { ReactElement, ReactNode } from "react";
import { cloneElement, isValidElement, useEffect, useId, useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, ChevronDown, Info, ShieldAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { ApiProblem } from "@/lib/api/problem";

/** Form field wrapper: visible label + helper + error. The helper/error
 *  paragraphs carry ids (`{id}-help` / `{id}-error`) and Field injects
 *  `aria-describedby` + `aria-invalid` into the control itself, so screen
 *  readers actually announce them (the ids alone did nothing — Auth Forms
 *  Review 2026-12-10 F3). One pattern for every form in the app (DRY). */
export function Field({
  label,
  htmlFor,
  helper,
  error,
  optional,
  children,
}: {
  label: string;
  htmlFor: string;
  helper?: string;
  error?: string;
  optional?: boolean;
  children: ReactNode;
}) {
  const describedBy =
    [helper ? `${htmlFor}-help` : null, error ? `${htmlFor}-error` : null]
      .filter(Boolean)
      .join(" ") || undefined;
  const attachAria = (node: ReactNode): ReactNode => {
    if (!isValidElement(node)) return node;
    const el = node as ReactElement<{ id?: string; children?: ReactNode }>;
    // When children is a layout wrapper (e.g. a `/s/` prefix div around an
    // input), forward aria-describedby / aria-invalid to the control with the
    // matching `htmlFor` id so screen readers actually announce helper/error.
    if (el.props.id === htmlFor || typeof el.type === "function" || typeof el.type === "object") {
      return cloneElement(el, {
        "aria-describedby": describedBy,
        "aria-invalid": error ? true : undefined,
      } as Record<string, unknown>);
    }
    if (el.props.children) {
      const nextChildren = Array.isArray(el.props.children)
        ? el.props.children.map((c) => attachAria(c))
        : attachAria(el.props.children);
      return cloneElement(el, undefined, nextChildren);
    }
    return cloneElement(el, {
      "aria-describedby": describedBy,
      "aria-invalid": error ? true : undefined,
    } as Record<string, unknown>);
  };
  const control = attachAria(children);
  return (
    <div className="mb-2">
      <label htmlFor={htmlFor} className="mb-1 block text-[13px] font-semibold text-ink">
        {label}
        {optional ? <span className="ms-1 font-normal text-muted">(optional)</span> : null}
      </label>
      {control}
      {helper ? (
        <p id={`${htmlFor}-help`} className="mt-1 text-[13px] text-muted">
          {helper}
        </p>
      ) : null}
      {error ? (
        <p id={`${htmlFor}-error`} role="alert" className="mt-1 text-[13px] font-medium text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/** Server errors are shown in plain language. Feature code maps known backend
 *  error codes first; this is the shared fallback. Raw exceptions never render. */
export function problemMessage(err: unknown): string {
  if (err instanceof ApiProblem) {
    if (err.code.startsWith("network.")) return err.detail;
    if (err.code === "subscription.cancellation_scheduled")
      return "This plan is set to cancel, so it cannot be renewed or changed. Please contact Dastarkhwan if you want to keep your shop running.";
    if (err.code === "subscription.no_pending_change")
      return "There is no plan change waiting, so there is nothing to withdraw. Your current plan stays as it is.";
    if (err.code === "subscription.no_scheduled_cancellation")
      return "This plan is not set to cancel, so there is nothing to undo.";
    if (err.code === "subscription.payment_pending")
      return "A payment for this bill is already being checked. Please wait for the result.";
    if (err.code === "subscription.plan_change_paid")
      return "This plan change has already been paid for, so it cannot be withdrawn here. Please contact Dastarkhwan.";
    if (err.code === "subscription.mandatory_feature_missing")
      return "A required feature is missing from this plan. Please add every required feature and try again.";
    if (err.code === "orders.cod_not_collected")
      return "The cash has not been collected yet, so this delivery cannot be finished. Collect the cash from the customer first, then mark it delivered.";
    if (err.code === "orders.cod_collection_required")
      return "This is a delivery order — collect the cash on delivery instead of recording a payment here.";
    if (err.code === "orders.payment_method_not_eligible")
      return "That way of paying cannot be used for this order. Delivery orders are cash on delivery only.";
    if (err.code === "payments.already_collected")
      return "The cash for this order has already been collected.";
    if (err.code === "payments.invalid_amount")
      return "That amount is not the exact cash still to collect. Refresh the page and collect the full amount shown.";
    if (err.code === "store.domain_not_entitled")
      return "Your plan does not include your own web address. Choose a plan that includes it under Plan & bills, then try again.";
    if (err.code === "store.domain_limit")
      return "You have reached the most web addresses one shop can have (5). Remove one first, then add this one.";
    if (err.code === "store.domain_expired")
      return "This address registration expired because the proof line was not found in time. Add the address again to get a new proof line.";
    if (err.code === "store.domain_reserved")
      return "That web address is kept for Dastarkhwan itself and cannot be used for a shop. Please use an address you own.";
    if (err.code === "store.domain_taken")
      return "That web address is already connected to a shop. If it is yours, remove it from the other shop first.";
    if (err.code === "store.domain_not_verified")
      return "We could not find the proof line yet. Check it where you bought the address, wait a few minutes, then press Check now again.";
    if (err.code === "subscription.payment_reviewed")
      return "This payment has already been checked, so it cannot be withdrawn now.";
    if (err.code === "subscription.downgrade_blocked")
      return "This plan change cannot be made because your shop is using more than the smaller plan allows. Reduce what you use first, or keep your current plan.";
    if (err.code === "access.employee_limit_reached")
      return "Your employee limit for this branch has been reached. Deactivate an employee at this branch, or choose a plan with more employees under Plan & bills.";
    if (err.code === "access.employees_not_entitled")
      return "Your plan does not include employees for this branch yet. Choose a plan with employees under Plan & bills, then try again.";
    if (err.code === "employee.account_exists_unconfirmed")
      return "An account with this email or mobile already exists but is not confirmed yet. Ask the person to confirm their email first, then try again.";
    if (err.code === "employee.contact_conflict")
      return "This email and mobile do not belong to the same account. Please check both and try again.";
    if (err.code === "catalog.menu_not_published")
      return "The menu is not published yet. Publish the menu first, then try again.";
    if (err.code === "concurrency_failure" || err.code.endsWith(".concurrency_failure"))
      return "That was already done. Please check the page again.";
    // OB-09: a validation answer names every bad field in one
    // round-trip — show them all, not just the first (detail).
    const messages = [...new Set(err.fieldErrors.map((e) => e.message))];
    if (messages.length > 1) return messages.join(" ");
    // MVP-21 (L8-17): server faults and technical-looking detail never
    // reach staff verbatim — plain words plus the code as the support
    // reference. Ordinary 4xx detail is already plain backend copy.
    const technical = /exception|stack trace|sql|npgsql|system\.|at [A-Z][\w.]+\(/i.test(err.detail);
    if (err.status >= 500 || technical)
      return `Something went wrong on our side. Please try again. If it keeps happening, tell support this reference: ${err.code}`;
    return err.detail || "Something went wrong. Please try again.";
  }
  return "Something went wrong. Please try again.";
}

/** MVP-21 (L8-20): shown when a polling board's refresh fails but older
 *  data is still on screen — staff must know it may be stale. Render
 *  only while the query is in error; recovery removes it. */
export function StaleDataBanner({ show }: { show: boolean }) {
  if (!show) return null;
  return (
    <p className="mb-3 rounded-control border border-warning/50 bg-warning-soft px-3 py-2 text-sm font-medium text-ink" role="alert">
      This list could not be refreshed — it may be out of date. Check your connection; it will update by itself when the server answers again.
    </p>
  );
}

export function ErrorState({
  message,
  onRetry,
}: {
  message: string;
  onRetry?: () => void;
}) {
  return (
    <div className="rounded-card border border-line bg-surface p-4 text-center shadow-card" role="alert">
      <AlertTriangle className="mx-auto mb-2 h-6 w-6 text-warning" aria-hidden />
      <p className="mb-3 text-sm text-ink">{message}</p>
      {onRetry ? (
        <Button variant="outline" onClick={onRetry}>
          Try again
        </Button>
      ) : null}
    </div>
  );
}


export function EmptyState({
  title,
  body,
  action,
}: {
  title: string;
  body?: string;
  action?: ReactNode;
}) {
  return (
    <div className="rounded-card border border-dashed border-strong/50 bg-surface p-4 text-center">
      <Info className="mx-auto mb-2 h-6 w-6 text-muted" aria-hidden />
      <p className="text-sm font-semibold text-ink">{title}</p>
      {body ? <p className="mt-1 text-sm text-muted">{body}</p> : null}
      {action ? <div className="mt-3">{action}</div> : null}
    </div>
  );
}

export function SuccessNote({ children }: { children: ReactNode }) {
  return (
    <div className="flex items-start gap-2 rounded-control bg-success/10 px-3 py-2 text-sm font-medium text-success" role="status">
      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
      <span>{children}</span>
    </div>
  );
}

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

/** One-line load failure with retry — replaces hand-rolled inline errors. */
export function InlineLoadError({
  message,
  onRetry,
  className = "",
}: {
  message: string;
  onRetry?: () => void;
  className?: string;
}) {
  return (
    <p
      role="alert"
      className={`flex flex-wrap items-center gap-x-2 gap-y-1 rounded-control border border-warning/45 bg-warning-soft px-3 py-2 text-sm text-ink ${className}`}
    >
      <AlertTriangle className="h-4 w-4 shrink-0 text-warning" aria-hidden />
      <span className="min-w-0 flex-1">{message}</span>
      {onRetry ? (
        <button
          type="button"
          onClick={onRetry}
          className="inline-flex min-h-touch items-center font-semibold text-brand underline lg:min-h-8"
        >
          Try again
        </button>
      ) : null}
    </p>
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

/** Progressive disclosure wrapper (Essential / Helpful / Advanced) using native
 *  <details> so keyboard and screen-reader behavior work out of the box. */
export function OptionalDisclosure({
  summary,
  hint,
  defaultOpen = false,
  className = "",
  children,
}: {
  summary: string;
  hint?: string;
  defaultOpen?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <details
      open={defaultOpen}
      className={`group rounded-card border border-line bg-surface px-3 py-2 ${className}`}
    >
      <summary className="flex min-h-touch cursor-pointer list-none items-center justify-between gap-2 text-sm font-semibold text-ink lg:min-h-9">
        <span className="min-w-0">
          {summary}
          {hint ? <span className="ms-1.5 font-normal text-muted">{hint}</span> : null}
        </span>
        <ChevronDown
          className="h-4 w-4 shrink-0 text-muted transition-transform group-open:rotate-180"
          aria-hidden
        />
      </summary>
      <div className="pt-2.5">{children}</div>
    </details>
  );
}

/** Confirmation for consequential actions, in simple language. `typed` requires
 *  typing the given word (erasure-class actions). `children` renders extra
 *  content (e.g. an optional reason field) between the body and the buttons. */
export function ConfirmDialog({
  open,
  title,
  body,
  confirmLabel,
  destructive,
  typed,
  onConfirm,
  onClose,
  busy,
  children,
}: {
  open: boolean;
  title: string;
  body: string;
  confirmLabel: string;
  destructive?: boolean;
  typed?: string;
  onConfirm: () => void;
  onClose: () => void;
  busy?: boolean;
  children?: ReactNode;
}) {
  const [text, setText] = useState("");
  const inputId = useId();
  useEffect(() => {
    if (open) setText("");
  }, [open]);
  const ok = !typed || text.trim() === typed;
  return (
    <Dialog
      open={open}
      onClose={busy ? () => {} : onClose}
      title={title}
      size="sm"
      footer={
        <div className="flex gap-2">
          <Button variant="outline" className="flex-1" disabled={busy} onClick={onClose}>
            Go back
          </Button>
          <Button
            variant={destructive ? "destructive" : "primary"}
            className="flex-1"
            disabled={!ok || busy}
            onClick={onConfirm}
          >
            {busy ? "Please wait…" : confirmLabel}
          </Button>
        </div>
      }
    >
      <p className="text-sm leading-snug text-ink">{body}</p>
      {children}
      {typed ? (
        <div className="mt-3">
          <label htmlFor={inputId} className="mb-1 block text-[13px] font-medium">
            Type <bdi className="font-bold">{typed}</bdi> to confirm
          </label>
          <input
            id={inputId}
            value={text}
            onChange={(e) => setText(e.target.value)}
            className="min-h-touch w-full rounded-control border border-strong px-3 text-base lg:min-h-control lg:text-sm"
            autoComplete="off"
          />
        </div>
      ) : null}
    </Dialog>
  );
}

export function PageHeader({
  title,
  subtitle,
  action,
}: {
  title: string;
  subtitle?: string;
  action?: ReactNode;
}) {
  return (
    <div className="mb-2.5 flex flex-wrap items-start justify-between gap-2">
      <div>
        <h1 className="text-lg font-semibold text-ink sm:text-xl">{title}</h1>
        {subtitle ? <p className="mt-0.5 text-sm text-muted">{subtitle}</p> : null}
      </div>
      {action}
    </div>
  );
}

/** Store redesign P1: one card/section language (Direction A) instead of
 *  ~30 hand-rolled `rounded-card border p-4` sections. */
export function SectionCard({
  title,
  icon,
  children,
  ariaLabel,
  action,
}: {
  title?: string;
  icon?: ReactNode;
  children: ReactNode;
  ariaLabel?: string;
  action?: ReactNode;
}) {
  return (
    <section className="mb-3 rounded-card border border-line bg-surface p-3.5 shadow-card sm:p-4" aria-label={ariaLabel ?? title}>
      {title || action ? (
        <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
          {title ? (
            <h2 className="flex items-center gap-2 text-base font-semibold text-ink">
              {icon}
              {title}
            </h2>
          ) : <span />}
          {action}
        </div>
      ) : null}
      {children}
    </section>
  );
}

/** Scope label (admin IA): every admin screen names whose settings it
 *  changes — platform (all businesses), whole shop, one branch, or my
 *  account — so identity levels are never guessed from the page title. */
export function ScopeLabel({ children }: { children: ReactNode }) {
  return (
    <p className="mb-3 inline-flex min-h-touch items-center rounded-control bg-brand-soft px-3 py-1 text-sm font-semibold text-brand-deep lg:min-h-[38px]" role="note">
      {children}
    </p>
  );
}

/** Scope banner: every Store screen says whether it changes the whole
 *  shop or only one branch (Phase 0 §2.2/§8.1 — never duplicate a setting
 *  at the other level). */
export function ScopeBanner({ scope }: { scope: "shop" | string }) {
  return (
    <p className="mb-3 rounded-control bg-brand-soft px-3 py-2 text-sm font-medium text-brand-deep" role="note">
      {scope === "shop" ? "This changes your whole shop." : `Only for ${scope}. Other branches keep their own settings.`}
    </p>
  );
}

/** Plain access-denied state for direct URLs and branch screens the person
 *  is not assigned to — never a broken screen or raw server error. */
export function AccessDeniedState({
  title = "You don't have access to this",
  body = "This part of the shop is not part of your job. If you need it, ask the owner to change your job on the Team page.",
  action,
}: {
  title?: string;
  body?: string;
  action?: ReactNode;
}) {
  return (
    <div className="mx-auto max-w-md px-4 py-10 text-center" role="alert">
      <ShieldAlert className="mx-auto mb-3 h-8 w-8 text-warning" aria-hidden />
      <h1 className="mb-2 text-xl font-semibold">{title}</h1>
      <p className="text-muted">{body}</p>
      {action ? <div className="mt-4 flex flex-wrap justify-center gap-2">{action}</div> : null}
    </div>
  );
}
