import type { ReactNode } from "react";
import { AlertCircle, CheckCircle2, Circle, HelpCircle } from "lucide-react";
import { cn } from "@/lib/utils";

/** Guidance primitives (Phase 1, research 10 §3.4/§3.5): shared
 *  Checklist + ChecklistSummary and the StickyActionBar shell.
 *  Kept in their own module — NOT re-exported from shared/index —
 *  so only screens that use them pay their bundle cost; the
 *  customer first load never carries owner guidance code.
 *  Import from "@/components/shared/guidance". */

/** One checklist fact. Items are REAL backend/readiness facts
 *  only — never invented progress (no-fake-UI). A blocked item
 *  always names where to fix it, via `consequence` words and/or
 *  an `action` link/button to the exact place. */
export type ChecklistItem = {
  id: string;
  /** Plain label, owner's noun ("Add a group", "Your plan"). */
  label: string;
  /** done = fact true; blocked = needed and not done yet (the fix
   *  is the action); optional = may skip, never blocks opening;
   *  unknown = the fact could not be read (Lane D bugfix: without
   *  it, unreadable readiness had to masquerade as blocked or
   *  optional, and the summary could claim "all done" on no data). */
  state: "done" | "blocked" | "optional" | "unknown";
  /** What happens / why it matters, one short line. */
  consequence?: string;
  /** Fix action (link/button) to the exact place. Rendered for
   *  blocked/optional items; done items show no action. */
  action?: ReactNode;
  /** Scope words when the fact is per-branch/per-shop
   *  ("Main Branch", "Whole shop"). */
  scope?: string;
};

const stateWords = { done: "Done", blocked: "Needed", optional: "Optional", unknown: "Could not check" } as const;

function nextBlocked(items: readonly ChecklistItem[]): ChecklistItem | undefined {
  return items.find((i) => i.state === "blocked");
}

/** "3 of 5 done — next: Add a group". Counts needed steps only
 *  (done + blocked); optional steps never inflate the denominator
 *  or block the "all done" line. Derived from the same items the
 *  Checklist renders, so summary and list cannot disagree — one
 *  readiness truth (research 00 D2b). */
export function ChecklistSummary({
  items,
  className,
}: {
  items: readonly ChecklistItem[];
  className?: string;
}) {
  const needed = items.filter((i) => i.state !== "optional");
  const done = needed.filter((i) => i.state === "done").length;
  const next = nextBlocked(items);
  const hasUnknown = items.some((i) => i.state === "unknown");
  const text =
    needed.length === 0
      ? items.length === 0
        ? "Nothing to do here yet."
        : "Nothing needed — the steps below are optional."
      : next
        ? `${done} of ${needed.length} done — next: ${next.label}`
        : hasUnknown
          ? `${done} of ${needed.length} done — could not check some steps. Tap Retry.`
          : `All ${needed.length} needed ${needed.length === 1 ? "step" : "steps"} done.`;
  return (
    <p role="status" className={cn("text-body font-semibold text-ink", className)}>
      {text}
    </p>
  );
}

/** Shared checklist promoting the four one-off dialects (onboarding
 *  finish, Before-you-open, branch/store readiness, publish check).
 *  Exactly one next action is emphasised: the first blocked item
 *  is marked data-next and its row is highlighted; later blocked
 *  items keep their fix actions but quieter. State is icon + word
 *  + colour, never colour alone. The checklist retires after the
 *  shop opens (owner D2c) — that is the caller's decision to stop
 *  rendering it; this component never hides real blocked facts. */
export function Checklist({
  label,
  items,
  className,
}: {
  /** Accessible name, plain words ("Before you open"). */
  label: string;
  items: readonly ChecklistItem[];
  className?: string;
}) {
  const next = nextBlocked(items);
  return (
    <ul aria-label={label} className={cn("divide-y divide-line", className)}>
      {items.map((item) => {
        const isNext = item.id === next?.id;
        const Icon = item.state === "done" ? CheckCircle2 : item.state === "blocked" ? AlertCircle : item.state === "unknown" ? HelpCircle : Circle;
        return (
          <li
            key={item.id}
            data-checklist-state={item.state}
            data-next={isNext || undefined}
            className={cn(
              "flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5",
              isNext && "-mx-2 rounded-control bg-brand-soft px-2",
            )}
          >
            <Icon
              aria-hidden
              className={cn(
                "h-5 w-5 shrink-0",
                item.state === "done" ? "text-success" : item.state === "blocked" ? "text-warning" : "text-muted",
              )}
            />
            <span className="min-w-0 flex-1">
              <span className={cn("block text-body font-semibold", item.state === "done" ? "text-muted" : "text-ink")}>
                {item.label}
                {item.scope ? <span className="ms-1 font-normal text-muted">· {item.scope}</span> : null}
              </span>
              {item.consequence ? (
                <span className="block text-label font-normal text-muted">{item.consequence}</span>
              ) : null}
            </span>
            <span
              className={cn(
                "text-caption",
                item.state === "done" ? "text-success" : item.state === "blocked" ? "text-warning" : "text-muted",
              )}
            >
              {stateWords[item.state]}
              {isNext ? <span className="sr-only"> (do this next)</span> : null}
            </span>
            {item.state !== "done" && item.action ? (
              <span className="flex shrink-0 items-center">{item.action}</span>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

/** Content padding that clears a StickyActionBar, for the scroll
 *  container the bar sticks within (matches the menu-builder
 *  compensation already in use: pb-52 phone / md:pb-36). Apply to
 *  the page content wrapper whenever the bar can show, so the last
 *  field is never covered (research 11 A4/B2). */
export const stickyActionBarContentClass = "pb-52 md:pb-36";

/** StickyActionBar shell (research 10 §2.2/§3.5, 11 A4): ONE
 *  offset/safe-area/stacking rule for owner task bars (Save, Put
 *  live now, Collect cash) instead of hand-tuned bottom-20/pb-52
 *  per screen. OWNER ACTIONS ONLY — never a storefront cart bar
 *  (owner ruling, locked storefront). One primary action, named
 *  in words, plus optional SaveStatus; the caller owns the
 *  buttons and the save boundary words.
 *
 *  Geometry: flush full-width surface (no floating card), sticks
 *  above the phone bottom nav including its raised centre button
 *  (5.5rem + safe-area clears it), md+ flush bottom-0. z-bar (20) keeps it
 *  under topbar/nav/dialog/toast in the token order. Pair with
 *  stickyActionBarContentClass on the content wrapper. */
export function StickyActionBar({
  label,
  status,
  aboveBottomNav = true,
  sticky = true,
  inset = "page",
  className,
  children,
}: {
  /** Accessible name for the bar ("Save food"). */
  label: string;
  /** SaveStatus or plain status words, shown before the actions. */
  status?: ReactNode;
  /** True (default) when the phone bottom nav is on screen; false
   *  on shells without it (platform, dialogs' own footers). */
  aboveBottomNav?: boolean;
  /** False = static action bar in normal flow at the end of the
   *  form (owner correction 2026-12-30: food editor — no sticky/
   *  fixed bar; reachable by scrolling, never overlaps fields).
   *  Pair with inset="form" for form-container width. */
  sticky?: boolean;
  /** Which padding the surface spans: "page" (default) cancels
   *  main's px-3/4/6; "card" cancels a SectionCard's p-card/sm:p-page
   *  for bars that live inside a card; "form" (owner final action
   *  bar, 2026-12-30) cancels nothing — the bar is exactly the form
   *  container's width/alignment, bordered + rounded, never the
   *  full viewport/main-padding edge. */
  inset?: "page" | "card" | "form";
  className?: string;
  children: ReactNode;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      data-sticky-action-bar
      data-action-bar={sticky ? "sticky" : "static"}
      className={cn(
        // Sticky: flush surface, top border + upward shadow.
        // Static (sticky=false): normal-flow card at the form end.
        sticky
          ? "sticky z-bar flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-line bg-surface py-2.5 shadow-[0_-10px_28px_-16px_rgb(0_0_0/0.35)]"
          : "static mt-4 flex flex-wrap items-center gap-x-3 gap-y-2 border border-line bg-surface py-3 shadow-card",
        inset === "card"
          ? "-mx-[0.875rem] px-[0.875rem] sm:-mx-4 sm:px-4"
          : inset === "form"
            ? "rounded-card px-3 sm:px-4"
            : "-mx-3 px-3 sm:-mx-4 sm:px-4 lg:-mx-6 lg:px-6",
        sticky
          ? aboveBottomNav
            ? "bottom-[calc(5.5rem+env(safe-area-inset-bottom,0px))] md:bottom-0 md:pb-[max(0.625rem,env(safe-area-inset-bottom))]"
            : "bottom-0 pb-[max(0.625rem,env(safe-area-inset-bottom))]"
          : undefined,
        className,
      )}
    >
      {status}
      <span
        className={
          inset === "form"
            ? "flex w-full items-stretch gap-2"
            : "flex w-full items-stretch gap-2 sm:ms-auto sm:w-auto"
        }
      >
        {children}
      </span>
    </div>
  );
}
