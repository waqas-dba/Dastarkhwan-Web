import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { Info, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { ensureUrduFontLoaded, useLanguage, type AppLanguage } from "@/lib/i18n/language";
import { pickText, type BilingualText } from "@/lib/i18n/messages";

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
 *  Only
 *  one popover is open at a time app-wide, and the panel is
 *  portalled + viewport-clamped so cards/tables never clip it.
 *  EN / اردو buttons inside switch the EXPLANATION language only —
 *  the popover stays open and the app language is untouched; each
 *  open starts in the current app language. Explanations are 1–2
 *  short sentences in both languages (natural professional Urdu).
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

const HELP_WORDS = {
  helpAbout: { en: "Help: {label}", ur: "مدد: {label}" },
  explanation: { en: "Explanation", ur: "وضاحت" },
  close: { en: "Close explanation", ur: "وضاحت بند کریں" },
  language: { en: "Explanation language", ur: "وضاحت کی زبان" },
} as const;

export interface HelpPopoverProps {
  /** Concept name as shown on screen (for the icon's accessible
   *  name). Pass a bilingual pair when the heading itself is
   *  translated; a plain string is used as-is. */
  label: string | BilingualText;
  /** The explanation, 1–2 short sentences per language. */
  text: BilingualText;
  className?: string;
}

export function HelpPopover({ label, text, className }: HelpPopoverProps) {
  const { lang: appLang } = useLanguage();
  const uid = useId().replace(/[^a-zA-Z0-9]/g, "");
  const panelId = `help-popover-${uid}`;
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const [explainLang, setExplainLang] = useState<AppLanguage>(appLang);
  const [pos, setPos] = useState<{ top: number; left: number; width: number } | null>(null);
  const open = useSyncExternalStore(
    subscribeHelp,
    () => openHelpId === uid,
    () => false,
  );

  const labelText = typeof label === "string" ? label : pickText(appLang, label);

  const place = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const width = Math.min(320, window.innerWidth - 16);
    const rtl = document.documentElement.dir === "rtl";
    const preferredLeft = rtl ? rect.right - width : rect.left;
    const left = Math.max(8, Math.min(preferredLeft, window.innerWidth - width - 8));
    // Below the icon unless that would run off the bottom, then
    // above; clamped either way. Height is the panel's MEASURED
    // height once mounted (Urdu Nastaliq explanations are taller
    // than English — a fixed estimate clipped them); the estimate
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
      // Each open starts in the app language; the in-popover
      // switch is a per-reading choice, never a preference.
      setExplainLang(appLang);
      place();
      setOpenHelpId(uid);
    }
  };

  // Focus into the panel on open so keyboard/screen-reader users
  // land on the explanation (and its language buttons) instead of
  // tabbing through the rest of the page to the portal at body end.
  useEffect(() => {
    if (open) panelRef.current?.focus();
  }, [open]);

  // Re-place with the panel's real height after mount and after
  // every explanation-language switch (before paint, so no jump),
  // and once the Nastaliq font lands if it changes the height.
  useLayoutEffect(() => {
    if (open) place();
  }, [open, explainLang, place]);

  useEffect(() => {
    if (!open || explainLang !== "ur") return;
    // Urdu explanation inside the English app still gets Nastaliq.
    ensureUrduFontLoaded();
    let live = true;
    void document.fonts?.ready.then(() => {
      if (live) place();
    });
    return () => {
      live = false;
    };
  }, [open, explainLang, place]);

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
        aria-label={pickText(appLang, HELP_WORDS.helpAbout).replace("{label}", labelText)}
        title={pickText(appLang, HELP_WORDS.helpAbout).replace("{label}", labelText)}
        onClick={toggle}
        className={cn(
          "inline-flex min-h-touch min-w-touch shrink-0 items-center justify-center rounded-control text-muted hover:bg-brand-soft hover:text-brand-deep lg:min-h-7 lg:min-w-7",
          open && "bg-brand-soft text-brand-deep",
          className,
        )}
      >
        <Info className="h-4 w-4" aria-hidden />
      </button>
      {open && pos
        ? createPortal(
            <div
              ref={panelRef}
              id={panelId}
              role="dialog"
              aria-modal="false"
              aria-label={`${pickText(explainLang, HELP_WORDS.explanation)}: ${labelText}`}
              tabIndex={-1}
              style={{ top: pos.top, left: pos.left, width: pos.width, maxHeight: "calc(100dvh - 16px)" }}
              className="fixed z-popover overflow-y-auto overscroll-contain rounded-card border border-line bg-surface p-3 text-start shadow-pop outline-none"
            >
              <div className="mb-1.5 flex items-center gap-2">
                <div
                  role="group"
                  aria-label={pickText(explainLang, HELP_WORDS.language)}
                  className="inline-flex items-center gap-0.5 rounded-control border border-line bg-warm p-0.5"
                >
                  {(
                    [
                      { value: "en", label: "EN", langAttr: "en" },
                      { value: "ur", label: "اردو", langAttr: "ur-PK" },
                    ] as const
                  ).map((option) => (
                    <button
                      key={option.value}
                      type="button"
                      lang={option.langAttr}
                      aria-pressed={explainLang === option.value}
                      onClick={() => setExplainLang(option.value)}
                      className={cn(
                        "inline-flex min-h-touch min-w-touch items-center justify-center rounded-tab px-2.5 text-sm font-semibold lg:min-h-8 lg:min-w-0",
                        explainLang === option.value
                          ? "bg-brand text-on-brand"
                          : "text-muted hover:bg-brand-soft",
                      )}
                    >
                      {option.label}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  aria-label={pickText(explainLang, HELP_WORDS.close)}
                  onClick={() => close(true)}
                  className="ms-auto inline-flex min-h-touch min-w-touch items-center justify-center rounded-control text-muted hover:bg-brand-soft hover:text-ink lg:min-h-8 lg:min-w-8"
                >
                  <X className="h-4 w-4" aria-hidden />
                </button>
              </div>
              <p
                lang={explainLang === "ur" ? "ur-PK" : "en"}
                dir={explainLang === "ur" ? "rtl" : "ltr"}
                className="text-body text-ink"
              >
                {pickText(explainLang, text)}
              </p>
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
