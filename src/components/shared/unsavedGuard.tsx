import { useEffect } from "react";
import { useBlocker } from "react-router-dom";
import { ConfirmDialog } from "./index";

/**
 * Unsaved-changes protection (FE-07): browser close/refresh warning plus a
 * router blocker with a plain-words dialog when the data router is in use.
 * Returns the dialog element to render.
 */
export function useUnsavedGuard(dirty: boolean) {
  useEffect(() => {
    if (!dirty) return;
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [dirty]);

  let blocker: ReturnType<typeof useBlocker> | null = null;
  try {
    // eslint-disable-next-line react-hooks/rules-of-hooks -- unconditional call; throws only outside a data router (tests)
    blocker = useBlocker(dirty);
  } catch {
    blocker = null;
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

