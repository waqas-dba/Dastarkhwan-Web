import type { ReactElement, ReactNode } from "react";
import { cloneElement, isValidElement, useState } from "react";
import { AlertTriangle, CheckCircle2, Info, WifiOff } from "lucide-react";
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
    [helper && !error ? `${htmlFor}-help` : null, error ? `${htmlFor}-error` : null]
      .filter(Boolean)
      .join(" ") || undefined;
  const control = isValidElement(children)
    ? cloneElement(children as ReactElement, {
        "aria-describedby": describedBy,
        "aria-invalid": error ? true : undefined,
      } as Record<string, unknown>)
    : children;
  return (
    <div className="mb-3">
      <label htmlFor={htmlFor} className="mb-1 block text-sm font-medium text-ink">
        {label}
        {optional ? <span className="ms-1 font-normal text-muted">(optional)</span> : null}
      </label>
      {control}
      {helper && !error ? (
        <p id={`${htmlFor}-help`} className="mt-1 text-sm text-muted">
          {helper}
        </p>
      ) : null}
      {error ? (
        <p id={`${htmlFor}-error`} role="alert" className="mt-1 text-sm font-medium text-danger">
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
    if (err.code === "catalog.menu_not_published")
      return "The menu is not published yet. Publish the menu first, then try again.";
    return err.detail || "Something went wrong. Please try again.";
  }
  return "Something went wrong. Please try again.";
}

export function ErrorState({
  message,
  onRetry,
}: {
  message: string;
  onRetry?: () => void;
}) {
  return (
    <div className="rounded-xl border border-line bg-surface p-5 text-center" role="alert">
      <AlertTriangle className="mx-auto mb-2 h-8 w-8 text-warning" aria-hidden />
      <p className="mb-3 text-base text-ink">{message}</p>
      {onRetry ? (
        <Button variant="outline" onClick={onRetry}>
          Try again
        </Button>
      ) : null}
    </div>
  );
}

export function OfflineNote() {
  return (
    <div className="flex items-center gap-2 rounded-lg bg-warning/10 px-3 py-2 text-sm text-warning" role="status">
      <WifiOff className="h-4 w-4" aria-hidden /> No internet right now. You can keep looking — actions will work when you are back online.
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
    <div className="rounded-xl border border-dashed border-strong/50 bg-surface p-6 text-center">
      <Info className="mx-auto mb-2 h-8 w-8 text-muted" aria-hidden />
      <p className="text-base font-semibold text-ink">{title}</p>
      {body ? <p className="mt-1 text-sm text-muted">{body}</p> : null}
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  );
}

export function SuccessNote({ children }: { children: ReactNode }) {
  return (
    <div className="flex items-start gap-2 rounded-lg bg-success/10 px-3 py-2 text-sm font-medium text-success" role="status">
      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
      <span>{children}</span>
    </div>
  );
}

/** Confirmation for consequential actions, in simple language. `typed` requires
 *  typing the given word (erasure-class actions). */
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
}) {
  const [text, setText] = useState("");
  const ok = !typed || text.trim() === typed;
  return (
    <Dialog open={open} onClose={onClose} title={title}>
      <p className="mb-4 text-base text-ink">{body}</p>
      {typed ? (
        <div className="mb-4">
          <label htmlFor="confirm-type" className="mb-1 block text-sm font-medium">
            Type <bdi className="font-bold">{typed}</bdi> to confirm
          </label>
          <input
            id="confirm-type"
            value={text}
            onChange={(e) => setText(e.target.value)}
            className="min-h-touch w-full rounded-lg border border-strong px-3"
            autoComplete="off"
          />
        </div>
      ) : null}
      <div className="flex gap-2">
        <Button variant="outline" className="flex-1" onClick={onClose}>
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
    <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
      <div>
        <h1 className="text-2xl font-semibold text-ink">{title}</h1>
        {subtitle ? <p className="mt-0.5 text-sm text-muted">{subtitle}</p> : null}
      </div>
      {action}
    </div>
  );
}

/** Store redesign P1: one card/section language (Direction A) instead of
 *  ~30 hand-rolled `rounded-xl border p-5` sections. */
export function SectionCard({
  title,
  icon,
  children,
  ariaLabel,
}: {
  title?: string;
  icon?: ReactNode;
  children: ReactNode;
  ariaLabel?: string;
}) {
  return (
    <section className="mb-6 rounded-xl border border-line bg-surface p-5 shadow-card" aria-label={ariaLabel ?? title}>
      {title ? (
        <h2 className="mb-4 flex items-center gap-2 text-lg font-semibold text-ink">
          {icon}
          {title}
        </h2>
      ) : null}
      {children}
    </section>
  );
}

/** Scope banner: every Store screen says whether it changes the whole
 *  shop or only one branch (Phase 0 §2.2/§8.1 — never duplicate a setting
 *  at the other level). */
export function ScopeBanner({ scope }: { scope: "shop" | string }) {
  return (
    <p className="mb-4 rounded-lg bg-brand-soft px-3 py-2 text-sm font-medium text-brand-deep" role="note">
      {scope === "shop" ? "This changes your whole shop." : `Only for ${scope}. Other branches keep their own settings.`}
    </p>
  );
}
