import { useId, useRef, type ReactNode } from "react";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";
import { Dialog, useModalBehaviour, type DialogSize } from "./dialog";

/** Sheet / Drawer shells (Phase 1 guidance primitives, research
 *  04 §2 / 06 §10 / 10 §3.3): ONE modal behaviour, three shapes.
 *  These are named presets over the existing Dialog/useModalBehaviour
 *  — focus trap, inert background, scroll-lock, Escape, focus
 *  restore — never a second modal system.
 *
 *  Which shape (04 decision matrix):
 *  - Confirm / one question -> Dialog size="sm" (centred, phone too).
 *  - Short form (<=6 fields) -> Sheet: bottom sheet on phone,
 *    centred dialog from sm up. Form dialogs on phone are sheets.
 *  - Keep seeing the list/order/menu behind it, nav, cart ->
 *    Drawer: side panel, full-height; phone it takes most of the
 *    width, desktop a fixed column.
 *  - >12 fields / map / import / preview+publish -> a page, not
 *    any of these.
 *
 *  Back button: both shells default `closeOnBack` ON (new surfaces,
 *  no legacy callers; phone Back closing the top sheet/drawer is
 *  the expected behaviour, research 06 §7). Dialog itself stays
 *  opt-in so existing call sites keep today's history behaviour
 *  until enabled per surface. Pass closeOnBack={false} to opt out.
 *  The dirty-form contract applies: onClose must close, or stack a
 *  confirm that itself closes on Back (see dialog.tsx). */

export function Sheet({
  open,
  onClose,
  title,
  children,
  footer,
  size = "md",
  dismissible = true,
  initialFocusContainer = false,
  closeOnBack = true,
  portalTarget,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  /** Sticky footer actions (stay visible while content scrolls). */
  footer?: ReactNode;
  size?: DialogSize;
  /** false = mandatory sheet: no close X, backdrop/Escape/Back do
   *  nothing. The only way out is the sheet's own confirm action. */
  dismissible?: boolean;
  /** Focus the sheet itself on open (title announced, no phone
   *  keyboard raised) — for picker/search sheets. Form sheets
   *  leave this off and focus the first field. */
  initialFocusContainer?: boolean;
  closeOnBack?: boolean;
  /** Render outside clipping/stacking ancestors (sticky tab strip). */
  portalTarget?: HTMLElement | null;
}) {
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={title}
      size={size}
      footer={footer}
      mobileSheet
      dismissible={dismissible}
      initialFocusContainer={initialFocusContainer}
      closeOnBack={closeOnBack}
      portalTarget={portalTarget}
    >
      {children}
    </Dialog>
  );
}

export function Drawer({
  open,
  onClose,
  title,
  children,
  footer,
  side = "end",
  dismissible = true,
  initialFocusContainer = true,
  closeOnBack = true,
  className,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  /** Sticky footer actions pinned under the scrolling body. */
  footer?: ReactNode;
  /** Panel edge: "end" (cart/detail) or "start" (navigation). */
  side?: "start" | "end";
  dismissible?: boolean;
  /** Drawers default to container focus: nav/cart drawers must not
   *  raise the phone keyboard or pre-arm a destructive action.
   *  Form drawers pass false to focus the first field. */
  initialFocusContainer?: boolean;
  closeOnBack?: boolean;
  /** Layout only (width step); shape comes from the shell. */
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useModalBehaviour(open, onClose, ref, false, dismissible, initialFocusContainer, closeOnBack);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-dialog" role="presentation">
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
        data-drawer-side={side}
        tabIndex={-1}
        className={cn(
          "absolute inset-y-0 flex w-[min(92vw,400px)] flex-col bg-surface shadow-pop",
          side === "end" ? "end-0" : "start-0",
          className,
        )}
      >
        <div className="flex shrink-0 items-center justify-between gap-3 px-4 pt-[max(0.75rem,env(safe-area-inset-top))]">
          <h2 id={titleId} className="min-w-0 break-words text-base font-extrabold tracking-tight text-ink">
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
        <div className="min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-4 pt-2">
          {children}
        </div>
        {footer ? (
          <div className="shrink-0 border-t border-line bg-surface px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
            {footer}
          </div>
        ) : (
          <div aria-hidden className="shrink-0 pb-[env(safe-area-inset-bottom)]" />
        )}
      </div>
    </div>
  );
}
