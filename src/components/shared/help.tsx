import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { Info, X } from "lucide-react";
import { cn } from "@/lib/utils";

/** Contextual help (Program B phase 1): ONE shared info-icon +
 *  non-modal popover for short concept explanations, replacing long
 *  always-visible descriptions where the words are guidance only.
 *  Never use it to hide validation, essential warnings, or
 *  financial consequences — those stay on screen.
 *
 *  Behaviour: click/tap/Enter/Space toggles (native button),
 *  Escape and outside pointer dismiss, focus moves into the
 *  popover on open and returns to the icon on Escape/close.
 *  Non-modal focus pattern: Tab moves through the popover's own
 *  controls; Tab past the last (or Shift+Tab before the first)
 *  closes and returns focus to the icon, so the next Tab continues
 *  in page order after the icon — focus is never stranded in the
 *  portal at the end of <body>, and the page is never trapped.
 *  Only one popover is open at a time app-wide, and the panel is
 *  portalled + viewport-clamped so cards/tables never clip it.
 *  Explanations are 1–2 short English sentences (English-only
 *  interface, owner ruling 2026-12-29 — no language switch).
 *  The icon is compact; the touch target is >=44px below lg. */

/* One-open registry: module-level, so popovers in different
 * subtrees (shell, dialog, table row) still exclude each other. */
let openHelpId: string | null = null;
const helpListeners = new Set<() => void>();
function setOpenHelpId(id: string | null) {
  if (openHelpId === id) return;
  openHelpId = id;
  helpListeners.forEach((fn) => fn());
}
function subscribeHelp(fn: () => void) {
  helpListeners.add(fn);
  return () => {
    helpListeners.delete(fn);
  };
}

export interface HelpPopoverProps {
  /** Concept name as shown on screen (for the icon's accessible name). */
  label: string;
  /** The explanation, 1–2 short English sentences. */
  text: string;
  className?: string;
  /** Show the visible word "Help" beside the icon (UX-SM-01: the
   *  five store-management concept popovers carry the word where
   *  space allows, so low-literacy owners need not guess the icon). */
  showWord?: boolean;
}

export function HelpPopover({ label, text, className, showWord }: HelpPopoverProps) {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, "");
  const panelId = `help-popover-${uid}`;
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number; width: number } | null>(null);
  const open = useSyncExternalStore(
    subscribeHelp,
    () => openHelpId === uid,
    () => false,
  );

  const place = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const width = Math.min(320, window.innerWidth - 16);
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8));
    // Below the icon unless that would run off the bottom, then
    // above; clamped either way. Height is the panel's MEASURED
    // height once mounted (a fixed estimate clipped taller
    // explanations); the estimate
    // only covers the first paint before measurement, and the
    // panel's max-height + internal scroll bounds both.
    const measured = panelRef.current?.offsetHeight ?? 0;
    const height = Math.min(measured || 180, window.innerHeight - 16);
    const below = rect.bottom + 6;
    const top =
      below + height <= window.innerHeight - 8
        ? below
        : rect.top - 6 - height >= 8
          ? rect.top - 6 - height
          : Math.max(8, Math.min(below, window.innerHeight - height - 8));
    setPos({ top, left, width });
  }, []);

  const close = useCallback(
    (restoreFocus: boolean) => {
      setOpenHelpId(null);
      if (restoreFocus) triggerRef.current?.focus();
    },
    [],
  );

  const toggle = () => {
    if (open) {
      close(true);
    } else {
      place();
      setOpenHelpId(uid);
    }
  };

  // Focus into the panel on open so keyboard/screen-reader users
  // land on the explanation instead of
  // tabbing through the rest of the page to the portal at body end.
  useEffect(() => {
    if (open) panelRef.current?.focus();
  }, [open]);

  // Re-place with the panel's real height after mount (before
  // paint, so no jump).
  useLayoutEffect(() => {
    if (open) place();
  }, [open, place]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        close(true);
        return;
      }
      if (e.key !== "Tab") return;
      // Non-modal focus pattern (see header): Tab through the
      // panel's controls; past either end, close and return focus
      // to the icon instead of stranding it in the body-end portal.
      const panel = panelRef.current;
      if (!panel || !panel.contains(document.activeElement)) return;
      const focusables = Array.from(
        panel.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      );
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (!first || !last) return;
      if (
        (e.shiftKey && (document.activeElement === panel || document.activeElement === first)) ||
        (!e.shiftKey && document.activeElement === last)
      ) {
        e.preventDefault();
        close(true);
      }
    };
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (panelRef.current?.contains(target)) return;
      if (triggerRef.current?.contains(target)) return;
      // Outside dismiss: do not steal focus from whatever was tapped.
      close(false);
    };
    const onReposition = () => place();
    document.addEventListener("keydown", onKey, true);
    document.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("resize", onReposition);
    window.addEventListener("scroll", onReposition, true);
    return () => {
      document.removeEventListener("keydown", onKey, true);
      document.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("resize", onReposition);
      window.removeEventListener("scroll", onReposition, true);
    };
  }, [open, close, place]);

  // Unmounting while open (route change, row removed) must not
  // leave the registry pointing at a dead popover.
  useEffect(
    () => () => {
      if (openHelpId === uid) setOpenHelpId(null);
    },
    [uid],
  );

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        aria-label={`Help: ${label}`}
        title={`Help: ${label}`}
        onClick={toggle}
        className={cn(
          "inline-flex min-h-touch min-w-touch shrink-0 items-center justify-center gap-1 rounded-control text-muted hover:bg-brand-soft hover:text-brand-deep lg:min-h-7 lg:min-w-7",
          showWord && "px-2 text-body font-semibold",
          open && "bg-brand-soft text-brand-deep",
          className,
        )}
      >
        <Info className="h-4 w-4" aria-hidden />
        {showWord ? <span aria-hidden>Help</span> : null}
      </button>
      {open && pos
        ? createPortal(
            <div
              ref={panelRef}
              id={panelId}
              role="dialog"
              aria-modal="false"
              aria-label={`Explanation: ${label}`}
              tabIndex={-1}
              style={{ top: pos.top, left: pos.left, width: pos.width, maxHeight: "calc(100dvh - 16px)" }}
              className="fixed z-popover overflow-y-auto overscroll-contain rounded-card border border-line bg-surface p-3 text-start shadow-pop outline-none"
            >
              <div className="mb-1.5 flex items-center gap-2">
                <button
                  type="button"
                  aria-label="Close explanation"
                  onClick={() => close(true)}
                  className="ms-auto inline-flex min-h-touch min-w-touch items-center justify-center rounded-control text-muted hover:bg-brand-soft hover:text-ink lg:min-h-8 lg:min-w-8"
                >
                  <X className="h-4 w-4" aria-hidden />
                </button>
              </div>
              <p className="text-body text-ink">{text}</p>
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
