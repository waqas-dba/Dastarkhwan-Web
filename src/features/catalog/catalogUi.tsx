import { useCallback, useEffect, useRef, useState } from "react";
import { useBlocker } from "react-router-dom";
import { useQuery, type QueryClient } from "@tanstack/react-query";
import { Eye } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/shared";
import { storeApi } from "@/features/store-admin/api";

/**
 * Busy / duplicate-submit guard (FE-02). `guard(fn)` runs fn only when no
 * guarded action is already running; a double-tap is a no-op instead of a
 * second create. Returns fn's result, or undefined when it was refused.
 */
export function useBusyGuard() {
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const guard = useCallback(async <T,>(fn: () => Promise<T>): Promise<T | undefined> => {
    if (busyRef.current) return undefined;
    busyRef.current = true;
    setBusy(true);
    try {
      return await fn();
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }, []);
  return { busy, guard, busyRef };
}

/**
 * Zero-price confirmation as a real dialog (FE-12) instead of
 * window.confirm. Render with the pending message; null = closed.
 */
export function ZeroPriceConfirm({
  message,
  onConfirm,
  onClose,
}: {
  message: string | null;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <ConfirmDialog
      open={message !== null}
      title="This will be free for customers"
      body={message ?? ""}
      confirmLabel="Yes, make it free"
      onClose={onClose}
      onConfirm={onConfirm}
    />
  );
}

/** Pending zero-price action: ask first, run only on confirm. */
export function useZeroPriceConfirm() {
  const [pending, setPending] = useState<{ message: string; action: () => void } | null>(null);
  const confirmZero = useCallback((message: string, action: () => void) => {
    setPending({ message, action });
  }, []);
  const dialog = (
    <ZeroPriceConfirm
      message={pending?.message ?? null}
      onClose={() => setPending(null)}
      onConfirm={() => {
        const action = pending?.action;
        setPending(null);
        action?.();
      }}
    />
  );
  return { confirmZero, dialog };
}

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

/**
 * "See as customer" (FE-08): opens the real published storefront in a new
 * tab. Hidden when the store slug cannot be read — never invented.
 */
export function SeeAsCustomerLink({ className }: { className?: string }) {
  const store = useQuery({ queryKey: ["store"], queryFn: storeApi.getStore, retry: false });
  const slug = store.data?.slug?.trim();
  if (!slug) return null;
  return (
    <a href={`/s/${encodeURIComponent(slug)}`} target="_blank" rel="noreferrer" className={className}>
      <Button size="sm" variant="outline">
        <Eye className="h-4 w-4" aria-hidden /> See as customer
      </Button>
    </a>
  );
}

/** After an owner publish/edit, the public storefront menu cache must not
 *  keep serving the old menu to the owner's own preview (QA-13). */
export async function invalidateCatalogAndStorefront(queryClient: QueryClient): Promise<void> {
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: ["catalog"] }),
    queryClient.invalidateQueries({ queryKey: ["public", "menu"] }),
    queryClient.invalidateQueries({ queryKey: ["public", "profile"] }),
  ]);
}
