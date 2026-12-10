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
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  wide?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    const previouslyFocused = document.activeElement as HTMLElement | null;
    const node = ref.current;
    // First form field wins (typing starts immediately); fall back to the
    // first button (e.g. a confirm dialog) rather than the close icon.
    const initial =
      node?.querySelector<HTMLElement>("input, select, textarea") ??
      node?.querySelector<HTMLElement>("[data-dialog-initial]") ??
      node?.querySelector<HTMLElement>("button:not([aria-label='Close'])");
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
  }, [open]);

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center" role="presentation">
      <button aria-label="Close" className="absolute inset-0 bg-black/60" onClick={onClose} />
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={cn(
          "relative max-h-[92dvh] w-full overflow-y-auto rounded-t-[24px] bg-surface p-5 shadow-pop sm:rounded-[24px] sm:p-6",
          wide ? "sm:max-w-2xl" : "sm:max-w-md",
        )}
      >
        <div className="mb-2 flex items-center justify-between gap-3">
          <h2 className="text-xl font-extrabold tracking-tight text-ink">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="-me-2 flex min-h-touch min-w-touch shrink-0 items-center justify-center rounded-lg hover:bg-brand-soft"
          >
            <X className="h-5 w-5" aria-hidden />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}
