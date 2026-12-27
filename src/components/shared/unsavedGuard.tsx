import { useEffect } from "react";
import { useBlocker } from "react-router-dom";
import { ConfirmDialog } from "./index";
import { isModalBackPop } from "@/components/ui/dialog";

/**
 * Unsaved-changes protection (FE-07): browser close/refresh warning plus a
 * router blocker with a plain-words dialog when the data router is in use.
 * Returns the dialog element to render.
 */
export function useUnsavedGuard(dirty: boolean, enabled = true) {
  useEffect(() => {
    if (!enabled || !dirty) return;
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [dirty, enabled]);

  let blocker: ReturnType<typeof useBlocker> | null = null;
  // A disabled guard must not register a router blocker at all: the
  // router supports one blocker at a time, and a disabled child guard
  // (embedded tab page) registering first would displace the workspace
  // guard that actually owns leaving. `enabled` is stable per mount
  // (embedded never flips), so the conditional hook is safe.
  if (enabled) {
    try {
      // eslint-disable-next-line react-hooks/rules-of-hooks -- stable enabled; throws only outside a data router (tests)
      blocker = useBlocker(
        // A POP that belongs to a closeOnBack modal (Back closing
        // the top dialog, or its entry being removed after a
        // programmatic close) is not leaving the page — never
        // prompt for it, or a dirty page behind a dialog would ask
        // "Leave without saving?" when the dialog merely closed.
        // Every other navigation blocks exactly as before.
        ({ historyAction }) => dirty && !(historyAction === "POP" && isModalBackPop()),
      );
    } catch {
      blocker = null;
    }
  }
  const dialog =
    blocker && blocker.state === "blocked" ? (
      <ConfirmDialog
        open
        title="Leave without saving?"
        body="You have changes that are not saved yet. If you leave now, they will be lost."
        confirmLabel="Yes, leave"
        destructive
        onClose={() => blocker.reset?.()}
        onConfirm={() => blocker.proceed?.()}
      />
    ) : null;
  return dialog;
}

