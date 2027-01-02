import { useEffect, useId, useRef, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";

/** §16 global dialog standard (2026-12-16): ONE dialog for the whole app.
 *  Compact header (title + close), scrolling content, optional sticky
 *  footer actions. Size variants: `sm` confirmation, `md` form (default),
 *  `lg` complex config. Viewport-capped with mobile margins, no horizontal
 *  overflow, body scroll-lock with restore, focus trap, Escape, focus
 *  restore, aria title. `compact` keeps the storefront add-to-cart square
 *  popup look (owner ruling 2026-12-15); `rounded`/`wide` are legacy
 *  aliases mapped onto the standard so old call sites keep working.
 *
 *  The focus effect runs ONLY when `open` flips. Callers pass inline
 *  `onClose={() => setOpen(false)}` arrows, which are new functions on
 *  every render — depending on `onClose` here re-ran the effect on every
 *  keystroke in a form field and stole focus to the close button
 *  (owner bug 2026-12-10). `onClose` is read through a ref instead. */

/** Nested dialogs share one body scroll-lock; the last one out restores. */
let lockCount = 0;
let savedOverflow = "";
let savedPaddingRight = "";
function lockBodyScroll() {
  if (lockCount === 0) {
    savedOverflow = document.body.style.overflow;
    savedPaddingRight = document.body.style.paddingRight;
    // With scrollbar-gutter: stable on html the gutter stays reserved
    // while locked, so clientWidth does not change and no padding
    // compensation is needed (adding it would shift content left).
    // Measure the real delta so classic-scrollbar browsers without
    // gutter support still get exact compensation.
    const widthBefore = document.documentElement.clientWidth;
    document.body.style.overflow = "hidden";
    const delta = document.documentElement.clientWidth - widthBefore;
    if (delta > 0) document.body.style.paddingRight = `${delta}px`;
  }
  lockCount += 1;
}
function unlockBodyScroll() {
  lockCount = Math.max(0, lockCount - 1);
  if (lockCount === 0) {
    document.body.style.overflow = savedOverflow;
    document.body.style.paddingRight = savedPaddingRight;
  }
}


/** Shared modal behaviour for the two full-screen/sheet surfaces that
 *  cannot use <Dialog> itself (tenant More sheet, shop mobile menu):
 *  body scroll-lock + restore, focus in, Tab trap, Escape, focus back. */
/* Modal stack (review fix 2026-12-16): with nested dialogs only the
 * TOP one answers Escape/Tab — otherwise one Escape closed every
 * open dialog at once and both traps fought over focus. */
const modalStack: { token: object; node: HTMLElement | null; seq: number }[] = [];
let modalSeq = 0;

/* Back-button-closes-top-dialog (research 06 §7, Phase 1): OPT-IN
 * per surface (`closeOnBack`), never on by default for Dialog —
 * existing call sites keep today's history behaviour until the
 * integration round enables it surface by surface and proves it in
 * a real browser. Sheet/Drawer (new shells, no legacy callers)
 * default it on.
 *
 * How it works: opening pushes ONE history entry for the same URL
 * (router state spread through, idx incremented so React Router's
 * POP delta stays monotonic). Phone/browser Back pops that entry;
 * only the TOP modal answers, via its onClose — the page and any
 * parent dialog stay. The entry is immediately re-armed (pushed
 * again) before onClose runs, and removed by the modal's cleanup
 * when it actually closes/unmounts, via a suppressed
 * history.back() so Back afterwards leaves the page as usual
 * instead of landing on a dead same-URL entry. Re-arming is what
 * makes the dirty-form pattern work: Back -> onClose stacks a
 * "Leave without saving?" confirm (its own entry on top) -> Back
 * closes the confirm (= Stay) -> the form's entry is on top again
 * and the next Back asks again, never silently leaving.
 *
 * Contracts / limits, honestly:
 * - Non-dismissible modals never take a back entry: Back keeps its
 *   page meaning (the mandatory location gate must not trap Back).
 * - If onClose neither closes nor stacks a confirm, Back appears
 *   to do nothing (the modal is refusing to close) — same as a
 *   non-dismissible surface. Wire onClose to a real close/confirm.
 * - Navigating away by link while open, or stacked modals
 *   closing together, leaves an entry below the new top; it is
 *   marked dead and Back skips it automatically when reached.
 *   No route breakage, no dead same-URL landing.
 * - Forward after a Back-close returns to the same URL with the
 *   modal still closed (open state is the caller's, not history's).
 * - The unsaved-changes router blocker must not treat the modal
 *   pop as leaving the page: it consults isModalBackPop() below. */
type BackEntry = { id: number; seq: number; close: () => void; isTop: () => boolean };
const backStack: BackEntry[] = [];
/** Entries whose modal closed while another entry/route sat above
 *  them (stacked modals closing together, navigate-away). Their
 *  history entry could not be removed at cleanup; when Back later
 *  lands on it, it is skipped automatically instead of stranding
 *  the user on a dead same-URL entry. */
const deadBackIds = new Map<number, number>(); // marker id -> seq of the entry that died
let backSeq = 0;
let suppressedPops = 0;
let backListenerOn = false;
/** Removal of the current entry, deferred one microtask (D2,
 *  real-stack 2026-12-27). history.back() is an async traversal:
 *  issuing it in effect cleanup and then pushState-ing a new modal
 *  entry in the same commit (StrictMode remount of a sheet mounted
 *  already-open — Add employee — or a close→open handoff) stranded
 *  the new entry as a FORWARD entry above the dead one, so the
 *  user's Back landed below both and left the page under the open
 *  sheet. Deferring lets a same-commit (re)open cancel the removal
 *  and reuse the entry instead (pushBackEntry). */
let pendingRemoval: BackEntry | null = null;

function onPopState() {
  const marker = (window.history.state as { __dkModal?: number } | null)?.__dkModal;
  if (marker !== undefined && deadBackIds.has(marker)) {
    // A live modal opened after this dead entry was pushed sits
    // above it: this Back left that modal's entry, so it must close
    // the modal, not skip past it (stacked close + same-commit
    // reopen reusing the top entry leaves a dead entry below).
    // A suppressed removal landing here is not a user Back.
    if (suppressedPops === 0) {
      for (let i = backStack.length - 1; i >= 0; i--) {
        const entry = backStack[i];
        if (!entry || entry.seq < (deadBackIds.get(marker) ?? 0) || !entry.isTop()) continue;
        // Keep the dead marker: closing this modal removes its
        // re-armed entry with a suppressed back that lands here
        // again, and that landing must skip the dead entry —
        // deleting the marker now would strand the user on it and
        // eat their next Back press.
        pushBackState(entry.id);
        entry.close();
        return;
      }
    }
    deadBackIds.delete(marker);
    // This pop may itself be a suppressed removal landing here;
    // consume that suppression, then suppress the skip pop.
    if (suppressedPops > 0) suppressedPops -= 1;
    suppressedPops += 1;
    window.history.back();
    return;
  }
  if (suppressedPops > 0) {
    suppressedPops -= 1;
    return;
  }
  // Close the topmost modal, which is not always the last entry
  // pushed: nested dialogs mounting in the same tick run child
  // effects first, so the parent's entry sits above the child's.
  // Back still closes child-then-parent across two presses; the
  // surviving entry is spent by the second press, or marked dead
  // and skipped if the parent then closes by X.
  for (let i = backStack.length - 1; i >= 0; i--) {
    const entry = backStack[i];
    if (!entry || !entry.isTop()) continue;
    // Re-arm before closing: if onClose stacks a confirm instead
    // of closing, this entry must still be there under the
    // confirm's; if it does close, cleanup removes the entry.
    pushBackState(entry.id);
    entry.close();
    return;
  }
}

function pushBackState(id: number) {
  const state = (window.history.state ?? {}) as Record<string, unknown>;
  window.history.pushState(
    { ...state, idx: typeof state.idx === "number" ? state.idx + 1 : state.idx, __dkModal: id },
    "",
    window.location.href,
  );
}

/** True while a POP navigation belongs to a closeOnBack modal
 *  (the Back press that closes it, or the suppressed entry-removal
 *  after a programmatic close) rather than to leaving the page.
 *  The unsaved guard uses this so a dirty page behind a dialog
 *  does not prompt "Leave without saving?" for a dialog close.
 *  Listener order matters: the router registered its popstate
 *  listener at creation, before any modal, so when its blocker
 *  asks, the entry/suppression is still visible here. */
export function isModalBackPop(): boolean {
  return backStack.length > 0 || suppressedPops > 0 || pendingRemoval !== null;
}

function pushBackEntry(close: () => void, isTop: () => boolean): BackEntry {
  if (!backListenerOn) {
    window.addEventListener("popstate", onPopState);
    backListenerOn = true;
  }
  // Same-commit reopen/remount while we still sit on the closing
  // modal's entry: cancel its deferred removal and reuse that one
  // entry. Pushing a second entry here is the D2 bug — the queued
  // removal traversal then lands below the new entry and Back
  // leaves the page instead of closing the sheet.
  const state = (window.history.state ?? {}) as Record<string, unknown>;
  if (pendingRemoval && state.__dkModal === pendingRemoval.id) {
    const entry: BackEntry = { id: pendingRemoval.id, seq: ++backSeq, close, isTop };
    pendingRemoval = null;
    backStack.push(entry);
    return entry;
  }
  const seq = ++backSeq;
  const entry: BackEntry = { id: seq, seq, close, isTop };
  pushBackState(entry.id);
  backStack.push(entry);
  return entry;
}

function removeBackEntry(entry: BackEntry) {
  const at = backStack.indexOf(entry);
  if (at >= 0) backStack.splice(at, 1);
  const state = (window.history.state ?? {}) as Record<string, unknown>;
  if (state.__dkModal !== entry.id) {
    // Another entry/route sits above this one (stacked close,
    // navigate-away): cannot remove it now without disturbing
    // what is above. Mark dead; Back skips it when reached.
    deadBackIds.set(entry.id, entry.seq);
    return;
  }
  // We sit on this entry: consume it with a suppressed back, but
  // one microtask later, so a same-commit (re)open can reuse it
  // (see pendingRemoval). Only one entry can be current, so only
  // one removal can be pending; flush any stale one first.
  if (pendingRemoval && pendingRemoval !== entry) {
    deadBackIds.set(pendingRemoval.id, pendingRemoval.seq);
  }
  pendingRemoval = entry;
  queueMicrotask(() => {
    if (pendingRemoval !== entry) return; // reused by a reopen
    pendingRemoval = null;
    const now = (window.history.state ?? {}) as Record<string, unknown>;
    if (now.__dkModal !== entry.id) {
      deadBackIds.set(entry.id, entry.seq);
      return;
    }
    suppressedPops += 1;
    window.history.back();
  });
}

export function useModalBehaviour(
  open: boolean,
  onClose: () => void,
  ref: RefObject<HTMLElement | null>,
  initialFocusClose = false,
  dismissible = true,
  /** Focus the sheet/container itself on open instead of its first
   *  field — for sheets whose first field is a search box (phone More
   *  sheet): auto-focusing it raises the phone keyboard over the sheet
   *  before the person has chosen anything (shell review F-1). The
   *  field still focuses on tap, and Tab from the container enters it. */
  focusContainer = false,
  /** Opt-in: phone/browser Back closes this modal (top only)
   *  instead of leaving the page. See the back-stack contract
   *  above. Ignored when dismissible is false. Default off so
   *  every existing caller keeps today's history behaviour. */
  closeOnBack = false,
) {
  // Q-12h (L9-12): background isolation — see inert walk below.
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    if (!open) return;
    const token = {};
    // Child effects run before parent effects, so push order alone
    // would crown the OUTER dialog. The top modal is the one no
    // other open modal sits inside; unrelated siblings resolve to
    // the most recently opened.
    const entry = { token, node: ref.current, seq: modalSeq++ };
    modalStack.push(entry);
    const isTop = () =>
      !modalStack.some(
        (other) =>
          other !== entry &&
          ((entry.node !== null &&
            other.node !== null &&
            entry.node.contains(other.node)) ||
            (!(other.node?.contains(entry.node) ?? false) &&
              other.seq > entry.seq)),
      );
    lockBodyScroll();
    const previouslyFocused = document.activeElement as HTMLElement | null;
    const node = ref.current;
    // Q-12h (L9-12): aria-modal alone does not stop screen-reader
    // browse mode reading/activating the page behind. Inert every
    // sibling subtree on the path from the dialog to <body>, and
    // restore exactly what was there on close (nested dialogs stack:
    // the inner walk only touches the outer dialog's other children).
    const inerted: { el: HTMLElement; inert: boolean; ariaHidden: string | null }[] = [];
    {
      let child: HTMLElement | null = node;
      while (child && child !== document.body) {
        const parent: HTMLElement | null = child.parentElement;
        if (!parent) break;
        for (const sibling of Array.from(parent.children)) {
          if (sibling === child || !(sibling instanceof HTMLElement)) continue;
          // A subtree designed to stay live above the modal (the
          // phone bottom bar over the More sheet, whose toggle must
          // stay tappable to close it) opts out explicitly.
          if (sibling.hasAttribute("data-keep-active")) continue;
          inerted.push({
            el: sibling,
            inert: sibling.hasAttribute("inert"),
            ariaHidden: sibling.getAttribute("aria-hidden"),
          });
          sibling.setAttribute("inert", "");
          sibling.setAttribute("aria-hidden", "true");
        }
        child = parent;
      }
    }
    const marked = node?.querySelector<HTMLElement>("[data-dialog-initial]");
    const closeBtn = node?.querySelector<HTMLElement>("[data-dialog-close]");
    // Non-dismissible (mandatory gate): focus the dialog itself so a
    // screen reader announces the title and no field auto-opens its
    // dropdown; Tab then moves to the first control inside.
    const initial = !dismissible || focusContainer
      ? node
      : initialFocusClose
        ? closeBtn
        : marked
        ? (marked as HTMLButtonElement).disabled
          ? closeBtn
          : marked
        : (node?.querySelector<HTMLElement>(
            "input:not([disabled]), select:not([disabled])",
          ) ??
          node?.querySelector<HTMLElement>("button:not([disabled]):not([aria-label='Close'])") ??
          node);
    initial?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (!isTop()) return;
      if (e.key === "Escape") {
        // Non-dismissible dialog (mandatory location gate): Escape
        // must not close it. Tab trap below still applies.
        if (dismissible) onCloseRef.current();
        return;
      }
      if (e.key !== "Tab" || !node) return;
      const focusable = Array.from(
        node.querySelectorAll<HTMLElement>(
          "button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex='-1'])",
        ),
        // offsetParent is null for children of a fixed sheet (the phone
        // More menu), which silently emptied this list and let Tab
        // escape; computed display/visibility is the honest check.
      ).filter((el) => {
        if (el === document.activeElement) return true;
        const style = window.getComputedStyle(el);
        return style.display !== "none" && style.visibility !== "hidden";
      });
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (!first || !last) return;
      // Focus may sit on the container itself (focusContainer /
      // non-dismissible): Tab enters at the first control and
      // Shift+Tab at the last, never escaping behind the sheet.
      const outsideList = !focusable.includes(document.activeElement as HTMLElement);
      if (e.shiftKey && (document.activeElement === first || outsideList)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (document.activeElement === last || outsideList)) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    const backEntry =
      closeOnBack && dismissible ? pushBackEntry(() => onCloseRef.current(), isTop) : null;
    return () => {
      document.removeEventListener("keydown", onKey);
      if (backEntry) removeBackEntry(backEntry);
      const at = modalStack.indexOf(entry);
      if (at >= 0) modalStack.splice(at, 1);
      unlockBodyScroll();
      for (const { el, inert, ariaHidden } of inerted) {
        if (!inert) el.removeAttribute("inert");
        if (ariaHidden === null) el.removeAttribute("aria-hidden");
        else el.setAttribute("aria-hidden", ariaHidden);
      }
      // Q-12e (L9-09): the opener may have unmounted while the dialog
      // was open (cart line removed, drawer handed off) — focus must
      // land somewhere real, never silently on <body>.
      if (previouslyFocused?.isConnected) {
        previouslyFocused.focus?.();
      } else {
        const fallback =
          document.querySelector<HTMLElement>("[data-focus-fallback]") ??
          document.querySelector<HTMLElement>("main h1, main");
        if (fallback) {
          if (!fallback.hasAttribute("tabindex")) fallback.setAttribute("tabindex", "-1");
          fallback.focus?.();
        }
      }
    };
  }, [open, initialFocusClose, ref, dismissible, focusContainer, closeOnBack]);
}

export type DialogSize = "sm" | "md" | "lg" | "xl";

export function Dialog({
  open,
  onClose,
  title,
  children,
  footer,
  size,
  wide,
  initialFocusClose,
  rounded,
  compact,
  mobileSheet = false,
  dismissible = true,
  initialFocusContainer = false,
  portalTarget,
  closeOnBack = false,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  /** Sticky footer actions (stay visible while content scrolls). */
  footer?: ReactNode;
  size?: DialogSize;
  /**
   * @deprecated Use size="lg". Kept working for existing call
   * sites (team/platform/storefront dialogs); the integration
   * round migrates them, then this alias is removed.
   */
  wide?: boolean;
  /**
   * @deprecated No-op: centred card is the standard for every
   * dialog. Kept accepted so no call site breaks; remove on sight.
   */
  rounded?: boolean;
  /** Compact popup: square corners, tighter padding, serif title
   *  (storefront add-to-cart, owner ruling 2026-12-15). */
  compact?: boolean;
  /** Bottom sheet on phones; centred compact dialog from sm upward. */
  mobileSheet?: boolean;
  /** Focus the close button on open instead of the first field/action —
   *  for auto-opening sheets where focusing a choice invites an
   *  accidental Enter (storefront order-type popup). */
  initialFocusClose?: boolean;
  /** false = mandatory dialog: no close X, backdrop click and Escape
   *  do nothing (store location gate, owner 2026-12-16). The only way
   *  out is the dialog's own confirm action. */
  dismissible?: boolean;
  /** Q-12e (L9-09): focus the dialog itself on open (title announced,
   *  Tab enters the first control) instead of jumping to a footer
   *  action — cart drawer, plain item sheet. */
  initialFocusContainer?: boolean;
  /** Render outside clipping/stacking ancestors while retaining app theme vars. */
  portalTarget?: HTMLElement | null;
  /** Opt-in: phone/browser Back closes this dialog (top only)
   *  instead of leaving the page. Default off — existing call
   *  sites are unchanged until enabled per surface and proven in
   *  a real browser. See the back-stack contract above. */
  closeOnBack?: boolean;
}) {
  void rounded;
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useModalBehaviour(open, onClose, ref, initialFocusClose && dismissible, dismissible, initialFocusContainer, closeOnBack);

  if (!open) return null;
  const effectiveSize: DialogSize = size ?? (wide ? "lg" : "md");
  const content = (
    // z-dialog (60): above the phone bottom nav (z-nav 50) — a dialog
    // whose footer buttons sit under that bar is untappable on mobile.
    // Stacking tokens: bar < sticky < nav < dialog < popover < toast.
    <div className={cn("fixed inset-0 z-dialog flex items-center justify-center p-3 sm:p-4", mobileSheet && "items-end p-0 sm:items-center sm:p-4")} role="presentation">
      {dismissible ? (
        <button
          type="button"
          aria-hidden="true"
          tabIndex={-1}
          className="absolute inset-0 bg-black/60"
          onClick={onClose}
        />
      ) : (
        <div aria-hidden className="absolute inset-0 bg-black/60" />
      )}
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        data-dialog-size={effectiveSize}
        tabIndex={-1}
        className={cn(
          "relative flex max-h-[92dvh] w-full min-w-0 flex-col overflow-hidden bg-surface shadow-pop",
          mobileSheet && "max-h-[97dvh] rounded-t-dialog sm:max-h-[94dvh] sm:rounded-dialog",
          !mobileSheet && (compact ? "rounded-none" : "rounded-dialog"),
          effectiveSize === "sm" && "sm:max-w-[400px]",
          effectiveSize === "md" && "sm:max-w-[520px]",
          effectiveSize === "lg" && "sm:max-w-[700px]",
          effectiveSize === "xl" && "sm:max-w-[920px]",
        )}
      >
        <div
          className={cn(
            "flex shrink-0 items-center justify-between gap-3",
            compact ? "px-3 pt-3 sm:px-4" : "px-4 pt-3",
          )}
        >
          <h2
            id={titleId}
            className={cn(
              "min-w-0 break-words font-extrabold tracking-tight text-ink",
              compact ? "font-serif text-base sm:text-lg" : "text-base",
            )}
          >
            {title}
          </h2>
          {dismissible ? (
            <button
              type="button"
              onClick={onClose}
              aria-label={"Close"}
              data-dialog-close
              className="-me-2 flex min-h-touch min-w-touch shrink-0 items-center justify-center rounded-control hover:bg-brand-soft lg:min-h-button lg:min-w-9"
            >
              <X className="h-5 w-5" aria-hidden />
            </button>
          ) : null}
        </div>
        <div
          className={cn(
            "min-h-0 min-w-0 overflow-y-auto overscroll-contain",
            compact ? "px-3 pb-3 pt-1.5 sm:px-4 sm:pb-4" : "px-4 pb-4 pt-2",
            footer && "pb-3",
          )}
        >
          {children}
        </div>
        {footer ? (
          <div
            className={cn(
              "shrink-0 border-t border-line bg-surface",
              compact ? "px-3 py-2.5 sm:px-4" : "px-4 py-3",
              "pb-[max(0.75rem,env(safe-area-inset-bottom))]",
            )}
          >
            {footer}
          </div>
        ) : null}
      </div>
    </div>
  );
  return portalTarget ? createPortal(content, portalTarget) : content;
}
