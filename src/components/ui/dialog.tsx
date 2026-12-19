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
    const scrollbar = window.innerWidth - document.documentElement.clientWidth;
    document.body.style.overflow = "hidden";
    if (scrollbar > 0) document.body.style.paddingRight = `${scrollbar}px`;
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
    return () => {
      document.removeEventListener("keydown", onKey);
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
  }, [open, initialFocusClose, ref, dismissible, focusContainer]);
}

export type DialogSize = "sm" | "md" | "lg";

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
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  /** Sticky footer actions (stay visible while content scrolls). */
  footer?: ReactNode;
  size?: DialogSize;
  /** Legacy alias for size="lg". */
  wide?: boolean;
  /** Legacy alias: centred card (now the standard for every dialog). */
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
}) {
  void rounded;
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useModalBehaviour(open, onClose, ref, initialFocusClose && dismissible, dismissible, initialFocusContainer);

  if (!open) return null;
  const effectiveSize: DialogSize = size ?? (wide ? "lg" : "md");
  const content = (
    // z-[60]: above the phone bottom bar (z-50) — a dialog whose footer
    // buttons sit under that bar is untappable on mobile.
    <div className={cn("fixed inset-0 z-[60] flex items-center justify-center p-3 sm:p-4", mobileSheet && "items-end p-0 sm:items-center sm:p-4")} role="presentation">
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
          mobileSheet && "max-h-[95dvh] rounded-t-dialog sm:max-h-[92dvh] sm:rounded-dialog",
          !mobileSheet && (compact ? "rounded-none" : "rounded-dialog"),
          effectiveSize === "sm" && "sm:max-w-[400px]",
          effectiveSize === "md" && "sm:max-w-[520px]",
          effectiveSize === "lg" && "sm:max-w-[700px]",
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
              aria-label="Close"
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
