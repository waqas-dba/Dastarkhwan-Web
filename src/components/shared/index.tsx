import type { ReactElement, ReactNode } from "react";
import { Children, cloneElement, isValidElement, useEffect, useId, useRef, useState } from "react";
import { AlertTriangle, Check, CheckCircle2, ChevronLeft, Clock, Filter, Info, Lock, PencilLine, ShieldAlert } from "lucide-react";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { ApiProblem } from "@/lib/api/problem";
import { useServerDown } from "@/lib/api/useServerDown";
import { cn } from "@/lib/utils";
import { HelpPopover } from "./help";
import { useHeaderSlots } from "./headerSlot";
import { createPortal } from "react-dom";

/** @internal Shared aria wiring for Field/InlineField: inject
 *  aria-describedby / aria-invalid / aria-required into the control
 *  itself (the ids alone announce nothing — Auth Forms Review
 *  2026-12-10 F3), merging with any describedby the control already
 *  carries instead of replacing it. When children is a layout
 *  wrapper (e.g. a `/s/` prefix div around an input), forward to
 *  the control with the matching `htmlFor` id. Array children
 *  ([control, error], [input, datalist], [select, new-name input])
 *  inject ONLY into the element whose id matches `htmlFor` —
 *  siblings keep their own props untouched. A single child with
 *  no id match anywhere keeps the legacy behaviour (inject into
 *  the sole control/wrapper), so existing call sites are unchanged. */
type FieldAriaProps = {
  id?: string;
  children?: ReactNode;
  "aria-describedby"?: string;
};

export function attachFieldAria(
  node: ReactNode,
  htmlFor: string,
  describedBy: string | undefined,
  error?: string,
  required?: boolean,
): ReactNode {
  const inject = (el: ReactElement<FieldAriaProps>) => {
    const merged =
      [...new Set([el.props["aria-describedby"], describedBy].filter(Boolean).join(" ").split(" ").filter(Boolean))].join(" ") ||
      undefined;
    return cloneElement(el, {
      "aria-describedby": merged,
      "aria-invalid": error ? true : undefined,
      "aria-required": required ? true : undefined,
    } as Record<string, unknown>);
  };
  const hasMatch = (child: ReactNode): boolean => {
    if (Array.isArray(child)) return child.some(hasMatch);
    if (!isValidElement(child)) return false;
    const el = child as ReactElement<FieldAriaProps>;
    return el.props.id === htmlFor || hasMatch(el.props.children);
  };
  // Strict walk: only the id-matching element is injected; its
  // ancestors are cloned with the rewritten children, every other
  // sibling is returned exactly as passed.
  const strict = (child: ReactNode): { node: ReactNode; matched: boolean } => {
    if (Array.isArray(child)) {
      let matched = false;
      const next = Children.map(child, (c) => {
        const r = strict(c);
        matched ||= r.matched;
        return r.node;
      });
      return { node: next, matched };
    }
    if (!isValidElement(child)) return { node: child, matched: false };
    const el = child as ReactElement<FieldAriaProps>;
    if (el.props.id === htmlFor) return { node: inject(el), matched: true };
    if (el.props.children != null) {
      const r = strict(el.props.children);
      if (r.matched) return { node: cloneElement(el, undefined, r.node), matched: true };
    }
    return { node: child, matched: false };
  };
  if (hasMatch(node)) return strict(node).node;
  if (Array.isArray(node)) return node;
  // Single child, no id match: legacy sole-control behaviour.
  if (!isValidElement(node)) return node;
  const el = node as ReactElement<FieldAriaProps>;
  if (typeof el.type === "function" || typeof el.type === "object") return inject(el);
  if (el.props.children) {
    const nextChildren = Array.isArray(el.props.children)
      ? el.props.children.map((c) => attachFieldAria(c, htmlFor, describedBy, error, required))
      : attachFieldAria(el.props.children, htmlFor, describedBy, error, required);
    return cloneElement(el, undefined, nextChildren);
  }
  return inject(el);
}

/** Form field wrapper: visible label + example + helper + error.
 *  Guidance standard (research 05 §2–4, 10 §3.1):
 *  - `example` = FORMAT, shown between label and field, before
 *    typing ("Example: 0300 1234567"). Pass the bare example; the
 *    "Example:" prefix is added here. Placeholder is never the
 *    only guidance.
 *  - `helper` = CONSEQUENCE/scope, under the field ("Customers
 *    see this on your menu."). One job each; do not repeat the
 *    example inside the helper.
 *  - Required/optional semantics, standardised: default (neither
 *    prop) = required with NO marker, as today — mark `optional`
 *    when most fields are required. `required` shows "(needed)"
 *    in words (never asterisk/colour alone) for forms where most
 *    fields are optional, and sets aria-required. If both are
 *    passed, `optional` wins (a field cannot be both).
 *  Example/helper/error carry ids (`{id}-example` / `-help` /
 *  `-error`) and are injected as aria-describedby in that order.
 *  All new props are optional: existing call sites compile and
 *  render unchanged. */
export function Field({
  label,
  htmlFor,
  example,
  helper,
  help,
  error,
  optional,
  required,
  children,
}: {
  label: ReactNode;
  htmlFor: string;
  /** Contextual explanation behind the shared info icon (Program B
   *  phase 1). Guidance only — validation, warnings and financial
   *  consequences stay visible in helper/error, never in here. */
  help?: string;
  /** Format example, bare ("0300 1234567", "450"). Rendered as
   *  "Example: …" above the field. */
  example?: string;
  /** Consequence/scope line under the field. */
  helper?: string;
  error?: string;
  optional?: boolean;
  /** Show "(needed)" + aria-required. Default required is unmarked. */
  required?: boolean;
  children: ReactNode;
}) {
  const describedBy =
    [
      example ? `${htmlFor}-example` : null,
      helper ? `${htmlFor}-help` : null,
      error ? `${htmlFor}-error` : null,
    ]
      .filter(Boolean)
      .join(" ") || undefined;
  const control = attachFieldAria(children, htmlFor, describedBy, error, required && !optional);
  return (
    <div className="mb-field">
      <div className="mb-1 flex items-center gap-1">
        <label htmlFor={htmlFor} className="text-label text-ink">
          {label}
          {optional ? (
            <span className="ms-1 font-normal text-muted">{"(optional)"}</span>
          ) : required ? (
            <span className="ms-1 font-normal text-muted">{"(needed)"}</span>
          ) : null}
        </label>
        {help ? <HelpPopover label={typeof label === "string" ? label : htmlFor} text={help} className="-my-2 lg:-my-1" /> : null}
      </div>
      {example ? (
        <p id={`${htmlFor}-example`} className="mb-1 text-label font-normal text-muted">
          {"Example:"} {example}
        </p>
      ) : null}
      {control}
      {helper ? (
        <p id={`${htmlFor}-help`} className="mt-1 text-label font-normal text-muted">
          {helper}
        </p>
      ) : null}
      {error ? (
        <p id={`${htmlFor}-error`} role="alert" className="mt-1 text-label font-medium text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/** InlineField: Field's companion for row editors (sizes, choices,
 *  group rows) where full Field height does not fit (research
 *  10 §3.1). The label is VISIBLE — a mini-label above the control,
 *  never aria-label-only (invisible labels are a direct low-literacy
 *  risk) — with the same example/helper/error aria wiring and the
 *  same required/optional words as Field. Compact: no bottom
 *  margin (the row owns spacing), label at caption size. The
 *  control itself keeps the >=44px phone touch floor from the
 *  primitives/index.css; InlineField never shrinks it. */
export function InlineField({
  label,
  htmlFor,
  example,
  helper,
  help,
  error,
  optional,
  required,
  className,
  children,
}: {
  label: string;
  htmlFor: string;
  /** Contextual explanation behind the shared info icon. */
  help?: string;
  example?: string;
  helper?: string;
  error?: string;
  optional?: boolean;
  required?: boolean;
  /** Layout only (flex basis/width in the row). */
  className?: string;
  children: ReactNode;
}) {
  const describedBy =
    [
      example ? `${htmlFor}-example` : null,
      helper ? `${htmlFor}-help` : null,
      error ? `${htmlFor}-error` : null,
    ]
      .filter(Boolean)
      .join(" ") || undefined;
  const control = attachFieldAria(children, htmlFor, describedBy, error, required && !optional);
  return (
    <div className={cn("min-w-0", className)}>
      <div className="mb-0.5 flex items-center gap-1">
        <label htmlFor={htmlFor} className="text-caption text-ink">
          {label}
          {optional ? (
            <span className="ms-1 font-normal text-muted">{"(optional)"}</span>
          ) : required ? (
            <span className="ms-1 font-normal text-muted">{"(needed)"}</span>
          ) : null}
        </label>
        {help ? <HelpPopover label={typeof label === "string" ? label : htmlFor} text={help} className="-my-2 lg:-my-1" /> : null}
      </div>
      {example ? (
        <p id={`${htmlFor}-example`} className="mb-0.5 text-caption font-normal text-muted">
          {"Example:"} {example}
        </p>
      ) : null}
      {control}
      {helper ? (
        <p id={`${htmlFor}-help`} className="mt-0.5 text-caption font-normal text-muted">
          {helper}
        </p>
      ) : null}
      {error ? (
        <p id={`${htmlFor}-error`} role="alert" className="mt-0.5 text-caption font-semibold text-danger">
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
    if (
      err.code === "subscription.pending_change_exists" ||
      err.code === "subscription.plan_change_pending" ||
      err.code === "subscription.change_already_pending"
    )
      return "One plan change at a time: a change is already waiting. Cancel the pending change in Plan & bills first, then ask for another.";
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
      return "Your plan does not include your own web address. See Plan & bills for a plan that includes it, then try again.";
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
      return "Your shop is using more than the smaller plan allows, so this cannot be added right now. Nothing you already have is deleted — reduce what you use first, or see Plan & bills for a plan that allows more.";
    if (err.code === "access.employee_limit_reached")
      return "Your employee limit for this branch has been reached. Deactivate an employee at this branch, or see Plan & bills for a plan with more employees.";
    if (err.code === "access.employees_not_entitled")
      return "Your plan does not include employees for this branch yet. See Plan & bills for a plan with employees, then try again.";
    if (err.code === "employee.account_exists_unconfirmed")
      return "An account with this email or mobile already exists but is not confirmed yet. Ask the person to confirm their email first, then try again.";
    if (err.code === "employee.contact_conflict")
      return "This email and mobile do not belong to the same account. Please check both and try again.";
    if (err.code === "catalog.deals_not_entitled")
      return "Your plan does not include deals, so new deals cannot be added or put live. Your existing deals keep working. See Plan & bills for a plan that includes deals.";
    if (err.code === "orders.reports_not_entitled")
      return "Advanced reports are not included in your plan. Your basic summary and downloading your orders keep working. See Plan & bills for a plan that includes advanced reports.";
    if (err.code === "catalog.menu_not_published")
      return "The menu is not published yet. Publish the menu first, then try again.";
    if (err.code === "store.domain_not_entitled")
      return "Your plan does not include your own web address. See Plan & bills for a plan that includes it. Your free address keeps working.";
    if (err.code === "store.forbidden")
      return "Only the shop owner can change the web address.";
    if (err.code === "orders.table_occupied")
      return "That table was just taken. Pick another free table.";
    if (err.code === "orders.delivery_paused")
      return "Delivery is paused at this branch right now. Pickup and dine-in still work — or try again later.";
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

/** DS-09: the ONE alert family. InlineAlert (auth), SuccessNote and
 *  StaleDataBanner are tone presets of this; shell banners use it
 *  directly. Icon + words, never colour alone; danger/warning are
 *  role=alert, info/success role=status. Tone tints are the DS-02
 *  *-soft tokens (bg-warning-soft etc., AA-checked in
 *  design-tokens.test.ts). */
export function Alert({
  tone = "info",
  children,
  action,
  className,
}: {
  tone?: "info" | "warning" | "danger" | "success";
  children: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  const styles = {
    info: "border-brand/25 bg-brand-soft/60 text-ink",
    warning: "border-warning/50 bg-warning-soft text-ink",
    danger: "border-danger/40 bg-danger-soft text-danger",
    success: "border-success/30 bg-success-soft text-success",
  }[tone];
  const Icon = tone === "success" ? CheckCircle2 : tone === "info" ? Info : AlertTriangle;
  const iconCls = tone === "warning" ? "text-warning" : tone === "info" ? "text-brand-deep" : "";
  return (
    <div
      role={tone === "danger" || tone === "warning" ? "alert" : "status"}
      className={cn(
        "flex items-start gap-2 rounded-card border px-3 py-2.5 text-body font-medium",
        styles,
        className,
      )}
    >
      <Icon className={cn("mt-0.5 h-4 w-4 shrink-0", iconCls)} aria-hidden />
      <div className="min-w-0 flex-1">
        <div>{children}</div>
        {action ? <div className="mt-2 flex flex-wrap gap-2">{action}</div> : null}
      </div>
    </div>
  );
}

/** MVP-21 (L8-20): shown when a polling board's refresh fails but older
 *  data is still on screen — staff must know it may be stale. Render
 *  only while the query is in error; recovery removes it. */
export function StaleDataBanner({ show }: { show: boolean }) {
  if (!show) return null;
  return (
    <Alert tone="warning" className="mb-3">
      This list could not be refreshed — it may be out of date. Check your connection; it will update by itself when the server answers again.
    </Alert>
  );
}

export function ErrorState({
  message,
  onRetry,
  inCard = false,
}: {
  message: string;
  onRetry?: () => void;
  /** DS-08e: inside a SectionCard/ListCard — no second border. */
  inCard?: boolean;
}) {
  // One retry CTA per outage: while the global server-down banner
  // shows, its "Try again now" is the single retry (it refetches
  // the active errored queries, this one included), so the local
  // button is suppressed — the plain error message stays. When
  // the banner lifts, the local button returns.
  const serverDown = useServerDown();
  const showRetry = !!onRetry && !serverDown;
  return (
    <div className={inCard ? "p-2 text-center" : "rounded-card border border-line bg-surface p-4 text-center shadow-card"} role="alert">
      <AlertTriangle className="mx-auto mb-2 h-6 w-6 text-warning" aria-hidden />
      <p className={showRetry ? "mb-3 text-body text-ink" : "text-body text-ink"}>{message}</p>
      {showRetry ? (
        <Button variant="outline" onClick={onRetry}>
          Try again
        </Button>
      ) : null}
    </div>
  );
}


/** Four kinds of empty (research 05 §8, 10 §3.2) — never reuse
 *  copy across them:
 *  - "first-run": never had any. What this place is + what good
 *    looks like + ONE create action (permission-aware: no action
 *    when the person may not create; prerequisite missing -> the
 *    action goes to the prerequisite, "Add a group first").
 *  - "filtered": search/filter matched nothing. Name the filter,
 *    offer Clear. Never implies anything was deleted.
 *  - "waiting": nothing to do yet. Say what will appear here.
 *    No create button pretending the user can fill it.
 *  - "blocked": plan gate explains + routes (three-gate rule:
 *    permission hides instead of teasing, born-dark flags are
 *    absent — neither belongs here; AccessDeniedState covers
 *    direct-link permission landings).
 *  Title-only is a review defect: `body` is required by type for
 *  first-run/blocked, and expected everywhere except a waiting
 *  state whose title already says what will appear. `kind` is
 *  optional for backward compatibility — omitted, it defaults to
 *  "first-run" when an action is present, else "waiting" — but
 *  new and migrated call sites pass it explicitly. */
export type EmptyStateKind = "first-run" | "filtered" | "waiting" | "blocked";

export type EmptyStateProps = {
  title: string;
  action?: ReactNode;
  /** DS-08e: inside a SectionCard/ListCard — no second border. */
  inCard?: boolean;
  /** Heading level for the title when the empty state is the
   *  page/section heading. Default "p" (unchanged rendering). */
  as?: "p" | "h2" | "h3";
} & (
  | { kind: "first-run" | "blocked"; body: string }
  | { kind?: "filtered" | "waiting"; body?: string }
);

export function EmptyState({ title, body, action, kind, as = "p", inCard = false }: EmptyStateProps) {
  const effectiveKind: EmptyStateKind = kind ?? (action ? "first-run" : "waiting");
  const Icon =
    effectiveKind === "filtered"
      ? Filter
      : effectiveKind === "waiting"
        ? Clock
        : effectiveKind === "blocked"
          ? Lock
          : Info;
  const Title = as;
  return (
    <div
      data-empty-kind={effectiveKind}
      className={inCard ? "p-2 text-center" : "rounded-card border border-dashed border-strong/50 bg-surface p-4 text-center"}
    >
      <Icon className="mx-auto mb-2 h-6 w-6 text-muted" aria-hidden />
      <Title className="text-body font-semibold text-ink">{title}</Title>
      {body ? <p className="mt-1 text-body text-muted">{body}</p> : null}
      {action ? <div className="mt-3">{action}</div> : null}
    </div>
  );
}

export function SuccessNote({ children }: { children: ReactNode }) {
  return <Alert tone="success">{children}</Alert>;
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
  summary,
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
  /** Old → new rows (UX-SM-01 SM-08): what will change, in words,
   *  before the person confirms — Tax & charges, shop link. */
  summary?: readonly { label: string; from: string; to: string }[];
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
      <p className="text-body leading-snug text-ink">{body}</p>
      {summary && summary.length > 0 ? (
        <ul className="mt-3 divide-y divide-line rounded-control border border-line px-3" aria-label="What will change">
          {summary.map((row) => (
            <li key={row.label} className="flex flex-wrap items-baseline gap-x-2 py-2 text-body">
              <span className="font-semibold text-ink">{row.label}:</span>
              <span className="text-muted line-through">{row.from}</span>
              <span aria-hidden>→</span>
              <span className="font-semibold text-ink">{row.to}</span>
            </li>
          ))}
        </ul>
      ) : null}
      {children}
      {typed ? (
        <div className="mt-3">
          <label htmlFor={inputId} className="mb-1 block text-label font-medium">
            Type <bdi className="font-bold">{typed}</bdi> to confirm
          </label>
          <input
            id={inputId}
            value={text}
            onChange={(e) => setText(e.target.value)}
            className="min-h-touch w-full rounded-control border border-strong px-3 text-base lg:min-h-control lg:text-body"
            autoComplete="off"
          />
        </div>
      ) : null}
    </Dialog>
  );
}

/** Exact simple compact header (owner 2026-12-31, from the approved
 *  "Your menu" prototype — every store + platform section):
 *    Row 1: [Back C] Title + status chip + (i) ... quiet + ONE primary
 *    Row 2: folder/app tabs ............ picker + quiet tools (TabTools)
 *  Nothing else. Explanatory subtitle/scope sentences move behind the
 *  (i) — never a stacked subtitle/scope/status-box eating vertical
 *  space. A short scope ("Show branch: Main", "Whole shop") stays as
 *  the chip; a long scope sentence joins the (i) text. Data facts
 *  (live state, phone, totals, counts) pass `chip`/`fact` and stay
 *  visible — money, live/not-live and irreversible consequences are
 *  never hidden behind the (i).
 *  In a shell the row portals into the shell header slot ABOVE the
 *  tabs; embedded tab content stays inline as an h2. Back is Shop/
 *  Store sections only (chevron-in-box C + words, to Shop home). */

/** Icon-only Back (owner 2027-01-01): no visible text wherever a
 *  Back control sits in a header/toolbar — the destination lives in
 *  the accessible label + tooltip, contextual behaviour (route,
 *  state, dirty-confirm onClick) is exactly the caller's. 44px
 *  target, aligned with the title row. In-body recovery links
 *  ("Back to the menu" in an empty state) keep their words for
 *  low-literacy customers — this is for navigation chrome only. */
export function BackIcon({
  label,
  to,
  state,
  onClick,
  className,
  tone = "light",
}: {
  /** Full destination, e.g. "Back to Branches". */
  label: string;
  to?: string;
  state?: unknown;
  onClick?: () => void;
  className?: string;
  tone?: "light" | "dark";
}) {
  const cls = cn(
    "inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-control transition active:scale-95 lg:h-10 lg:w-10",
    tone === "dark"
      ? "text-white hover:bg-white/10"
      : "border border-line bg-brand-soft text-brand-deep hover:bg-brand-soft/70",
    className,
  );
  const icon = <ChevronLeft className="h-5 w-5" aria-hidden />;
  if (onClick) {
    return (
      <button type="button" onClick={onClick} aria-label={label} title={label} className={cls}>
        {icon}
      </button>
    );
  }
  return (
    <Link to={to ?? "#"} state={state} aria-label={label} title={label} className={cls}>
      {icon}
    </Link>
  );
}

export function PageHeader({
  title,
  icon,
  subtitle,
  help,
  helpWord,
  scope,
  chip,
  fact,
  action,
  below,
  back,
  embedded = false,
  inline = false,
  compact = false,
}: {
  title: string;
  /** Suitable Lucide icon beside the title, aligned with Back/title
   *  (owner 2027-01-01 platform icons everywhere). Decorative. */
  icon?: ReactNode;
  /** Explanation only — shown behind the (i), not as a subtitle line.
   *  Pass data/consequence facts via `chip`/`fact` instead. */
  subtitle?: string;
  help?: string;
  helpWord?: boolean;
  /** Short scope = chip; long scope sentence = (i) text. */
  scope?: ReactNode;
  /** Visible status chip beside the title (● Live, 3 new, count…). */
  chip?: ReactNode;
  /** Visible data fact beside the chip (phone, totals, meta). */
  fact?: ReactNode;
  /** Quiet actions + ONE primary, right end of Row 1. */
  action?: ReactNode;
  /** Left-aligned row directly under the title (owner 2026-12-31:
   *  menu/branch dropdowns under "Your menu" — first choose where,
   *  then the tabs/tools row below). Contextual: pass only when a
   *  real choice exists (more than one menu/branch). */
  below?: ReactNode;
  back?: { to?: string; label: string; state?: unknown; onClick?: () => void };
  embedded?: boolean;
  /** Render in place (h1) instead of the shell slot — visited-but-
   *  hidden tab panels (Shop overview/branches) must hide with their
   *  panel, a portal would escape the hidden container. */
  inline?: boolean;
  /** Menu one-bar (owner 2026-12-31 compact prototype): title stays
   *  20px, the row's desktop min-height drops so title/chip/info
   *  bottom-align with the 42px folder tabs in one bar. Below lg
   *  the 44px touch row stays. */
  compact?: boolean;
}) {
  const slots = useHeaderSlots();
  const Heading = embedded ? "h2" : "h1";
  const scopeText = typeof scope === "string" ? scope : null;
  const scopeIsChip = scope != null && (scopeText === null || scopeText.length <= 34);
  const infoText = [subtitle, help, scopeText && !scopeIsChip ? scopeText : null]
    .filter(Boolean)
    .join(" ");
  const chipNode = chip ?? (scopeIsChip ? scope : null);
  const row = (
    <div className={cn("mb-1 flex flex-wrap items-center gap-x-2.5 gap-y-1", compact ? "min-h-touch lg:mb-0 lg:min-h-0" : "min-h-[48px]")} data-compact-header>
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
        {back ? (
          <BackIcon label={back.label} to={back.to} state={back.state} onClick={back.onClick} />
        ) : null}
        {icon ? (
          <span aria-hidden className="grid h-9 w-9 shrink-0 place-items-center rounded-control bg-brand-soft text-brand-deep [&>svg]:h-5 [&>svg]:w-5">
            {icon}
          </span>
        ) : null}
        <Heading className="text-title leading-tight text-ink">{title}</Heading>
        {chipNode ? (
          <span
            className="inline-flex flex-wrap items-center gap-1.5 rounded-control border border-line bg-brand-soft px-2 py-0.5 text-label font-semibold leading-5 text-brand-deep"
            data-header-chip
          >
            {chipNode}
          </span>
        ) : null}
        {infoText ? (
          <HelpPopover label={title} text={infoText} showWord={helpWord} className="-my-2 lg:-my-1" />
        ) : null}
        {fact ? <span className="min-w-0 text-[13px] leading-snug text-muted">{fact}</span> : null}
      </div>
      {/* Quiet action may sit on the title row on phone/tablet
          when it fits and wraps naturally when it does not
          (owner 2026-12-31) — never forced to its own row. */}
      {action ? (
        <div className="ms-auto flex flex-wrap items-center justify-end gap-1">{action}</div>
      ) : null}
    </div>
  );
  const block = below ? (
    <div>
      {row}
      <div className={cn("flex flex-wrap items-center gap-2", compact ? "mt-1.5 lg:mb-0" : "mb-1")} data-header-below>
        {below}
      </div>
    </div>
  ) : (
    row
  );
  if (!embedded && !inline && slots?.headerEl) return createPortal(block, slots.headerEl);
  return block;
}

/** P0 card contract: the one business card. Variants carry meaning,
 *  never a new hand-rolled shape: stat (a number tile, no shadow
 *  lift), warning, danger. `className` is for layout only (grid span,
 *  order, scroll margin, hidden spacing) — padding/border/radius come
 *  from here so every card matches. */
export function SectionCard({
  title,
  help,
  helpWord,
  icon,
  children,
  ariaLabel,
  ariaLabelledBy,
  action,
  variant = "default",
  className,
  id,
  hidden,
  role,
  ...rest
}: {
  title?: string;
  /** Contextual explanation behind the shared info icon beside the
   *  card title — replaces a long descriptive paragraph. */
  help?: string;
  /** Show the visible "Help" word beside the icon. */
  helpWord?: boolean;
  icon?: ReactNode;
  children: ReactNode;
  ariaLabel?: string;
  ariaLabelledBy?: string;
  action?: ReactNode;
  variant?: "default" | "stat" | "warning" | "danger" | "emphasis";
  className?: string;
  id?: string;
  hidden?: boolean;
  /** Landmark/live role the hand-rolled card carried (note/status). */
  role?: string;
} & Omit<React.HTMLAttributes<HTMLElement>, "title" | "className" | "id" | "hidden" | "role">) {
  const variants = {
    default: "border-line bg-surface shadow-card",
    stat: "border-line bg-surface",
    // DS-02 soft token (AA-checked light+dark in design-tokens.test.ts),
    // same tint as Alert warning — never an ad-hoc alpha.
    warning: "border-warning/50 bg-warning-soft",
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
        "rounded-card border p-3",
        // Only a bottom-margin class replaces the default mb-3; a
        // top margin (mt-*) stacks with it, never cancels it. Grid /
        // space-y parents pass mb-0 so gaps never double.
        !/(^|\s)-?m[by]?-/.test(className ?? "") && "mb-section",
        variants[variant],
        className,
      )}
      aria-label={ariaLabel ?? title}
      aria-labelledby={ariaLabelledBy}
      {...rest}
    >
      {title || action ? (
        <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
          {title ? (
            <h2 className="flex items-center gap-2 text-section text-ink">
              {icon}
              {title}
              {help ? <HelpPopover label={title} text={help} showWord={helpWord} className="-my-2 lg:-my-1" /> : null}
            </h2>
          ) : <span />}
          {action}
        </div>
      ) : null}
      {children}
    </section>
  );
}


/** DS-08a: list container card — padding 0, rows own their padding,
 *  divide-y between rows. For standalone bordered lists (picker
 *  results, zone rows, food rows); a list already inside a
 *  SectionCard stays a plain divide-y <ul> (no card-in-card). */
export function ListCard({
  as: Tag = "div",
  children,
  className,
  ariaLabel,
  id,
  divide = true,
  ...rest
}: {
  as?: "div" | "section" | "ul" | "li";
  children: ReactNode;
  /** Layout only (margin/width/grid); border/radius/bg live here. */
  className?: string;
  ariaLabel?: string;
  id?: string;
  divide?: boolean;
} & Omit<React.HTMLAttributes<HTMLElement>, "className" | "id">) {
  return (
    <Tag
      id={id}
      aria-label={ariaLabel}
      {...rest}
      className={cn(
        "overflow-hidden rounded-card border border-line bg-surface",
        divide && "divide-y divide-line",
        className,
      )}
    >
      {children}
    </Tag>
  );
}

/** Scope label: the same one-line scope language as PageHeader's
 *  `scope`, for the few screens whose header is owned elsewhere
 *  (platform sections). Business screens pass `scope` to PageHeader
 *  instead of stacking this beside it. */
export function ScopeLabel({ children }: { children: ReactNode }) {
  return (
    <p className="mb-3 inline-flex flex-wrap items-center gap-2 rounded-control bg-brand-soft px-2.5 py-1 text-body font-semibold text-brand-deep" role="note" data-scope-line>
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

/** DS-09: the ONE TableShell (tenant + platform; platform/shared
 *  re-exports this). Horizontal scroll below the card-twin switch
 *  width, never a squeezed table. */
export const thCls = "px-2 py-2 sm:px-3 text-start text-caption uppercase tracking-wide text-muted";
export const tdCls = "break-words px-2 py-2 align-top text-body text-ink sm:px-3";

export function TableShell({
  children,
  caption,
  maxHeightClassName,
  className,
  minWidthClassName = "min-w-[400px] sm:min-w-[560px]",
}: {
  children: ReactNode;
  /** Screen-reader caption naming the table. */
  caption?: string;
  /** Bounded scroll area (e.g. Reports daily rows, Import preview). */
  maxHeightClassName?: string;
  /** Wrapper layout (e.g. "hidden md:block" beside a card twin). */
  className?: string;
  /** Table min-width for wide platform tables. */
  minWidthClassName?: string;
}) {
  return (
    <div className={cn("dk-list-container overflow-x-auto rounded-card border border-line bg-surface", maxHeightClassName, className)}>
      <table className={cn("w-full border-collapse", minWidthClassName)}>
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
  // Clamp: a page past the end (rows decided/removed) shows the
  // last real page instead of an empty range.
  page = Math.min(Math.max(1, page), pages);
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
      <p className="text-body text-muted" role="status">
        {`Showing ${from}–${to} of ${totalCount} ${noun}${pages > 1 ? ` · page ${page} of ${pages}` : ""}`}
      </p>
      {pages > 1 ? (
        <span className="flex gap-2">
          <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => onPage(page - 1)}>
            {"Previous"}
          </Button>
          <Button size="sm" variant="outline" disabled={page >= pages} onClick={() => onPage(page + 1)}>
            {"Next"}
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
        "mb-2.5 flex flex-wrap items-end gap-2",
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
                  "inline-flex min-h-touch items-center gap-1.5 rounded-control border px-2.5 text-body font-semibold lg:min-h-button",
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

/** UX-SM-01 SM-08: ONE error summary for multi-field forms.
 *  Heading "There is a problem", focus moves here on a failed
 *  save/validation, each item is a button that scrolls to and
 *  focuses its field. Item wording must be identical to the
 *  inline field error (the caller passes the same strings).
 *  Entered values are never cleared by showing this. */
export function ErrorSummary({
  errors,
}: {
  errors: readonly { fieldId: string; message: string }[];
}) {
  const ref = useRef<HTMLDivElement>(null);
  const signature = errors.map((e) => `${e.fieldId}:${e.message}`).join("|");
  useEffect(() => {
    if (errors.length > 0) ref.current?.focus();
    // Focus on each NEW set of errors, not on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature]);
  if (errors.length === 0) return null;
  return (
    <div
      ref={ref}
      tabIndex={-1}
      role="alert"
      aria-label="There is a problem"
      className="mb-3 rounded-card border border-danger/40 bg-danger-soft p-3 outline-none"
    >
      <h2 className="text-body font-bold text-danger">There is a problem</h2>
      <ul className="mt-1 space-y-0.5">
        {errors.map((e) => (
          <li key={e.fieldId}>
            <button
              type="button"
              className="min-h-touch text-start text-body font-medium text-danger underline lg:min-h-control"
              onClick={() => {
                const el = document.getElementById(e.fieldId);
                el?.scrollIntoView?.({ block: "center" });
                el?.focus();
              }}
            >
              {e.message}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** P1 save language: one wording everywhere a form saves —
 *  "Unsaved changes" / "Saving…" / "Saved". Icon + words, announced
 *  politely; never colour alone. `what` names the thing when the
 *  screen has more than one save boundary. "pristine" = nothing
 *  edited and nothing saved yet this visit: neutral words only —
 *  it must never claim a save (or "customers see it now") that has
 *  not happened. Callers pass "saved" only after a real save. */
export function SaveStatus({
  state,
  what,
  model,
}: {
  state: "pristine" | "unsaved" | "saving" | "saved";
  what?: string;
  /** DS-12a save-model words, same place/words everywhere:
   *  "live-now" = saved is customer-visible immediately;
   *  "not-live-yet" = saved draft, publish is a separate step. */
  model?: "live-now" | "not-live-yet";
}) {
  const text =
    state === "pristine"
      ? what
        ? `${what} — no changes to save.`
        : "No changes to save."
      : state === "saving"
        ? "Saving…"
        : state === "saved"
          ? model === "live-now"
            ? `${what ?? "Saved"} saved — customers see it now.`
            : model === "not-live-yet"
              ? `${what ?? "Saved"} saved — not live yet.`
              : what
                ? `${what} saved.`
                : "Saved."
          : what
            ? `Unsaved ${what} changes — tap Save to keep them.`
            : "Unsaved changes — tap Save to keep them.";
  return (
    <p
      role="status"
      className={cn(
        "inline-flex items-center gap-1.5 text-body font-semibold",
        state === "unsaved" ? "text-warning" : state === "saved" ? "text-success" : "text-muted",
      )}
    >
      {state === "saved" ? (
        <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden />
      ) : state === "pristine" ? (
        <Info className="h-4 w-4 shrink-0" aria-hidden />
      ) : (
        <PencilLine className="h-4 w-4 shrink-0" aria-hidden />
      )}
      {text}
    </p>
  );
}

export { HelpPopover } from "./help";
export { HeaderSlotProvider, PageHeaderSlot, PreTabs, PreTabsSlot, TabTools, TabToolsSlot } from "./headerSlot";
