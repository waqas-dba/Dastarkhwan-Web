import { useEffect, useRef, type ReactNode } from "react";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";

/** Accessible modal dialog: focus moves in on open, Escape closes, Tab is
 *  trapped inside, focus returns to the opener on close. On mobile it
 *  presents as a bottom sheet.
 *
 *  The focus effect runs ONLY when `open` flips. Callers pass inline
 *  `onClose={() => setOpen(false)}` arrows, which are new functions on
 *  every render — depending on `onClose` here re-ran the effect on every
 *  keystroke in a form field and stole focus to the close button
 *  (owner bug 2026-12-10). `onClose` is read through a ref instead. */
export function Dialog({
  open,
  onClose,
  title,
  children,
  wide,
  initialFocusClose,
  rounded,
  compact,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  wide?: boolean;
  /** Floating card lightly rounded on all four sides, even on a phone
   *  (owner ruling 2026-12-15 for the location popup) instead of the
   *  flush bottom sheet. */
  rounded?: boolean;
  /** Compact popup: minimal corner roundness, tighter padding,
   *  centered card at every size (owner ruling 2026-12-15). */
  compact?: boolean;
  /** Focus the close button on open instead of the first field/action —
   *  for auto-opening sheets where focusing a choice invites an
   *  accidental Enter (storefront order-type popup). */
  initialFocusClose?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    const previouslyFocused = document.activeElement as HTMLElement | null;
    const node = ref.current;
    // Initial focus (PS-08): an explicit [data-dialog-initial] action
    // wins over every field — the item sheet must land on Add, not on
    // its notes textarea. Otherwise the first input/select wins
    // (typing starts immediately); a textarea is never auto-focused.
    // Fall back to the first button rather than the close icon, and
    // to the dialog itself when there is nothing focusable. A marked
    // action that is disabled (closed shop) lands on Close instead of
    // a stray remove/stepper button.
    const marked = node?.querySelector<HTMLElement>("[data-dialog-initial]");
    const closeBtn = node?.querySelector<HTMLElement>("[data-dialog-close]");
    const initial = initialFocusClose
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
      if (e.key === "Escape") {
        onCloseRef.current();
        return;
      }
      if (e.key !== "Tab" || !node) return;
      const focusable = Array.from(
        node.querySelectorAll<HTMLElement>(
          "button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex='-1'])",
        ),
      );
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (!first || !last) return;
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      previouslyFocused?.focus?.();
    };
  }, [open, initialFocusClose]);

  if (!open) return null;
  return (
    // z-[60]: above the phone bottom bar (z-50) — a bottom sheet whose
    // footer buttons sit under that bar is untappable on mobile.
    <div className={cn("fixed inset-0 z-[60] flex justify-center", rounded || compact ? "items-center p-3" : "items-end sm:items-center")} role="presentation">
      <button aria-label="Close" className="absolute inset-0 bg-black/60" onClick={onClose} />
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        className={cn(
          compact
            ? "relative max-h-[92dvh] w-full overflow-y-auto rounded-none bg-surface p-3 shadow-pop sm:p-4"
            : rounded
            ? "relative max-h-[92dvh] w-full overflow-y-auto rounded-[24px] bg-surface p-4 shadow-pop sm:p-5"
            : "relative max-h-[92dvh] w-full overflow-y-auto rounded-t-sheet bg-surface p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-pop sm:rounded-sheet sm:p-6",
          wide ? "sm:max-w-2xl" : "sm:max-w-md",
        )}
      >
        <div className="mb-2 flex items-center justify-between gap-3">
          <h2 className={cn("font-extrabold tracking-tight text-ink", compact ? "break-words font-serif text-base sm:text-lg" : "text-xl")}>{title}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            data-dialog-close
            className="-me-2 flex min-h-touchlg min-w-touchlg shrink-0 items-center justify-center rounded-control hover:bg-brand-soft"
          >
            <X className="h-5 w-5" aria-hidden />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}
