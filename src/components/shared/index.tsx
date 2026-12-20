import type { ReactElement, ReactNode } from "react";
import { cloneElement, isValidElement, useEffect, useId, useState } from "react";
import { AlertTriangle, Check, CheckCircle2, Info, PencilLine, ShieldAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { ApiProblem } from "@/lib/api/problem";
import { useServerDown } from "@/lib/api/useServerDown";
import { cn } from "@/lib/utils";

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
      <label htmlFor={htmlFor} className="mb-1 block text-label text-ink">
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
    if (err.code === "catalog.deals_not_entitled")
      return "Your plan does not include deals, so new deals cannot be added or put live. Your existing deals keep working. Choose a plan that includes deals under Plan & bills.";
    if (err.code === "orders.reports_not_entitled")
      return "Advanced reports are not included in your plan. Your basic summary and downloading your orders keep working. Choose a plan that includes advanced reports under Plan & bills.";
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
  // One retry CTA per outage: while the global server-down banner
  // shows, its "Try again now" is the single retry (it refetches
  // the active errored queries, this one included), so the local
  // button is suppressed — the plain error message stays. When
  // the banner lifts, the local button returns.
  const serverDown = useServerDown();
  const showRetry = !!onRetry && !serverDown;
  return (
    <div className="rounded-card border border-line bg-surface p-4 text-center shadow-card" role="alert">
      <AlertTriangle className="mx-auto mb-2 h-6 w-6 text-warning" aria-hidden />
      <p className={showRetry ? "mb-3 text-sm text-ink" : "text-sm text-ink"}>{message}</p>
      {showRetry ? (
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
  confirmDisabled,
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
  /** Confirm stays disabled (without the busy label) until the
   *  caller's own requirement — e.g. a required reason — is met. */
  confirmDisabled?: boolean;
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
            disabled={!ok || busy || confirmDisabled}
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

/** P0 header/scope contract (business UI standardisation): ONE header
 *  per screen — title (text-title token), optional subtitle, ONE scope
 *  line directly under them, primary action at the end. Embedded tab
 *  content passes `embedded` so its heading is an h2, never a second
 *  h1 under the workspace h1. Scope words are the branch-scope model:
 *  "Working branch: …" (shell), "Show branch: …" (list filter),
 *  "Editing branch: …" (settings), or "Whole shop" / "Whole business"
 *  / "My account". Screens must not stack a second ScopeLabel/
 *  second scope line beside this one. */
export function PageHeader({
  title,
  subtitle,
  scope,
  action,
  embedded = false,
}: {
  title: string;
  subtitle?: string;
  /** The one scope line for this screen (see contract above). */
  scope?: ReactNode;
  action?: ReactNode;
  embedded?: boolean;
}) {
  const Heading = embedded ? "h2" : "h1";
  return (
    <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
      <div className="min-w-0">
        <Heading className="text-title text-ink">{title}</Heading>
        {subtitle ? <p className="mt-0.5 text-sm text-muted">{subtitle}</p> : null}
        {scope ? (
          <p className="mt-1.5 inline-flex flex-wrap items-center gap-2 rounded-control bg-brand-soft px-2.5 py-1 text-sm font-semibold text-brand-deep" role="note" data-scope-line>
            {scope}
          </p>
        ) : null}
      </div>
      {action}
    </div>
  );
}

/** P0 card contract: the one business card. Variants carry meaning,
 *  never a new hand-rolled shape: stat (a number tile, no shadow
 *  lift), warning, danger. `className` is for layout only (grid span,
 *  order, scroll margin, hidden spacing) — padding/border/radius come
 *  from here so every card matches. */
export function SectionCard({
  title,
  icon,
  children,
  ariaLabel,
  action,
  variant = "default",
  className,
  id,
  hidden,
  role,
}: {
  title?: string;
  icon?: ReactNode;
  children: ReactNode;
  ariaLabel?: string;
  action?: ReactNode;
  variant?: "default" | "stat" | "warning" | "danger" | "emphasis";
  className?: string;
  id?: string;
  hidden?: boolean;
  /** Landmark/live role the hand-rolled card carried (note/status). */
  role?: string;
}) {
  const variants = {
    default: "border-line bg-surface shadow-card",
    stat: "border-line bg-surface",
    warning: "border-warning/50 bg-warning/10",
    danger: "border-danger/40 bg-surface",
    // The one emphasised card (e.g. Finish this order): brand edge,
    // restored from the hand-rolled border-2 it replaced.
    emphasis: "border-2 border-brand/60 bg-surface shadow-card",
  } as const;
  return (
    <section
      id={id}
      hidden={hidden}
      role={role}
      className={cn(
        "rounded-card border p-3.5 sm:p-4",
        // Only a bottom-margin class replaces the default mb-3; a
        // top margin (mt-*) stacks with it, never cancels it. Grid /
        // space-y parents pass mb-0 so gaps never double.
        !/(^|\s)-?m[by]?-/.test(className ?? "") && "mb-3",
        variants[variant],
        className,
      )}
      aria-label={ariaLabel ?? title}
    >
      {title || action ? (
        <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
          {title ? (
            <h2 className="flex items-center gap-2 text-section text-ink">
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

/** Scope label: the same one-line scope language as PageHeader's
 *  `scope`, for the few screens whose header is owned elsewhere
 *  (platform sections). Business screens pass `scope` to PageHeader
 *  instead of stacking this beside it. */
export function ScopeLabel({ children }: { children: ReactNode }) {
  return (
    <p className="mb-3 inline-flex flex-wrap items-center gap-2 rounded-control bg-brand-soft px-2.5 py-1 text-sm font-semibold text-brand-deep" role="note" data-scope-line>
      {children}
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

/** P1 table standard (business UI standardisation): the platform
 *  TableShell/th/td geometry, now shared so business tables match.
 *  Platform keeps its own copy untouched (platform files are not
 *  edited in this lane); the two definitions are identical by design.
 *  Horizontal scroll on small screens, never a squeezed table. */
export const thCls = "px-2 py-2 sm:px-3 text-start text-xs font-semibold uppercase tracking-wide text-muted";
export const tdCls = "break-words px-2 py-2 align-top text-sm text-ink sm:px-3";

export function TableShell({
  children,
  caption,
  maxHeightClassName,
}: {
  children: ReactNode;
  /** Screen-reader caption naming the table. */
  caption?: string;
  /** Bounded scroll area (e.g. Reports daily rows, Import preview). */
  maxHeightClassName?: string;
}) {
  return (
    <div className={cn("overflow-x-auto rounded-card border border-line bg-surface", maxHeightClassName)}>
      <table className="w-full min-w-[400px] border-collapse sm:min-w-[560px]">
        {caption ? <caption className="sr-only">{caption}</caption> : null}
        {children}
      </table>
    </div>
  );
}

/** P1 pager standard: range + total always said ("Showing 31–60 of
 *  128 foods · page 2 of 5"), Previous/Next 44px below lg. Renders
 *  the range line even on one page so the total is never hidden;
 *  renders nothing only when there is nothing to show. */
export function Pager({
  page,
  pageSize,
  totalCount,
  shownCount,
  onPage,
  noun = "items",
  className,
}: {
  page: number;
  pageSize: number;
  totalCount: number;
  /** Rows actually on this page when the server page may be short. */
  shownCount?: number;
  onPage: (page: number) => void;
  noun?: string;
  className?: string;
}) {
  const pages = Math.max(1, Math.ceil(totalCount / pageSize));
  if (totalCount === 0) return null;
  const from = (page - 1) * pageSize + 1;
  const to =
    shownCount != null
      ? (page - 1) * pageSize + shownCount
      : Math.min(totalCount, page * pageSize);
  return (
    <div
      className={cn("mt-4 flex flex-wrap items-center justify-between gap-2", className)}
      aria-label={`${noun} pages`}
    >
      <p className="text-sm text-muted" role="status">
        Showing {from}–{to} of {totalCount} {noun}
        {pages > 1 ? ` · page ${page} of ${pages}` : ""}
      </p>
      {pages > 1 ? (
        <span className="flex gap-2">
          <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => onPage(page - 1)}>
            Previous
          </Button>
          <Button size="sm" variant="outline" disabled={page >= pages} onClick={() => onPage(page + 1)}>
            Next
          </Button>
        </span>
      ) : null}
    </div>
  );
}

/** P1 filter-bar standard: every filter carries a VISIBLE label
 *  (aria-label alone is invisible to low-literacy staff). FilterBar
 *  is the one bar shape; FilterField is label-above-control. */
export function FilterBar({
  label,
  children,
  className,
}: {
  label: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className={cn(
        "mb-3 flex flex-wrap items-end gap-2 rounded-card border border-line bg-surface p-3",
        className,
      )}
    >
      {children}
    </div>
  );
}

export function FilterField({
  label,
  htmlFor,
  children,
  className,
}: {
  label: string;
  htmlFor: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("min-w-0", className)}>
      <label htmlFor={htmlFor} className="mb-1 block text-label text-ink">
        {label}
      </label>
      {children}
    </div>
  );
}

/** P1 journey bar: the steps of a guided flow in plain words, current
 *  step named for screen readers (aria-current="step"), finished
 *  steps ticked. Steps are words, not links — navigation stays with
 *  the flow's own buttons. Wraps on a phone, never scrolls sideways. */
export function JourneyBar({
  label,
  steps,
  current,
  done = false,
}: {
  label: string;
  steps: readonly string[];
  /** 0-based index of the step the person is on. */
  current: number;
  /** Whole journey finished: every step ticked, none current. */
  done?: boolean;
}) {
  return (
    <nav aria-label={label} className="mb-3">
      <ol className="flex flex-wrap items-center gap-x-1.5 gap-y-1.5">
        {steps.map((step, i) => {
          const isDone = done || i < current;
          const isCurrent = !done && i === current;
          return (
            <li key={step} className="flex items-center gap-1.5">
              {i > 0 ? (
                <span aria-hidden className="text-muted">
                  →
                </span>
              ) : null}
              <span
                aria-current={isCurrent ? "step" : undefined}
                className={cn(
                  "inline-flex min-h-touch items-center gap-1.5 rounded-control border px-2.5 text-sm font-semibold lg:min-h-button",
                  isCurrent
                    ? "border-brand bg-brand text-on-brand"
                    : isDone
                      ? "border-line bg-brand-soft text-brand-deep"
                      : "border-line bg-surface text-muted",
                )}
              >
                {isDone ? <Check className="h-4 w-4 shrink-0" aria-hidden /> : null}
                {step}
                {isDone ? <span className="sr-only">(done)</span> : null}
                {isCurrent ? <span className="sr-only">(you are here)</span> : null}
              </span>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

/** P1 save language: one wording everywhere a form saves —
 *  "Unsaved changes" / "Saving…" / "Saved". Icon + words, announced
 *  politely; never colour alone. `what` names the thing when the
 *  screen has more than one save boundary. */
export function SaveStatus({
  state,
  what,
}: {
  state: "unsaved" | "saving" | "saved";
  what?: string;
}) {
  const text =
    state === "saving"
      ? "Saving…"
      : state === "saved"
        ? what
          ? `${what} saved.`
          : "Saved."
        : what
          ? `Unsaved ${what} changes — tap Save to keep them.`
          : "Unsaved changes — tap Save to keep them.";
  return (
    <p
      role="status"
      className={cn(
        "inline-flex items-center gap-1.5 text-sm font-semibold",
        state === "unsaved" ? "text-warning" : state === "saved" ? "text-success" : "text-muted",
      )}
    >
      {state === "saved" ? (
        <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden />
      ) : (
        <PencilLine className="h-4 w-4 shrink-0" aria-hidden />
      )}
      {text}
    </p>
  );
}
