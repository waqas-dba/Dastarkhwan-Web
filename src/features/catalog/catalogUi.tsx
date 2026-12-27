import { useCallback, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { useQuery, type QueryClient } from "@tanstack/react-query";
import { ChevronDown, Download, Eye } from "lucide-react";
import { Button, buttonClasses } from "@/components/ui/button";
import { ConfirmDialog, problemMessage } from "@/components/shared";
import { StickyActionBar } from "@/components/shared/guidance";
import { storeApi } from "@/features/store-admin/api";
import { catalogApi } from "./api";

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

export { useUnsavedGuard } from "@/components/shared/unsavedGuard";

/**
 * "See as customer" (FE-08): opens the real published storefront in a new
 * tab. Hidden when the store slug cannot be read — never invented.
 */
export function SeeAsCustomerLink({ className }: { className?: string }) {
  const store = useQuery({ queryKey: ["store"], queryFn: storeApi.getStore, retry: false });
  const slug = store.data?.slug?.trim();
  if (!slug) return null;
  return (
    <a href={`/s/${encodeURIComponent(slug)}`} target="_blank" rel="noreferrer" className={buttonClasses({ variant: "outline", size: "sm", className })}>
      <Eye className="h-4 w-4" aria-hidden /> See as customer
    </a>
  );
}

/**
 * Big Available / Sold-out switch (master redesign): 52×32 track, words
 * beside it (never colour alone), whole row is a ≥48px tap target.
 * `checked` = available/selling. Labels are overridable for branch rows
 * ("Sold here" / "Not sold here") and shared-off states.
 */
export function AvailabilitySwitch({
  checked,
  onToggle,
  subject,
  onLabel = "Available",
  offLabel = "Sold out",
  disabled = false,
  busy = false,
}: {
  checked: boolean;
  onToggle: () => void;
  /** Food (and branch) name for the accessible label. */
  subject: string;
  onLabel?: string;
  offLabel?: string;
  disabled?: boolean;
  busy?: boolean;
}) {
  const word = checked ? onLabel : offLabel;
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-busy={busy || undefined}
      aria-label={
        busy
          ? `${subject}: saving.`
          : disabled
            ? `${subject}: ${word.toLowerCase()}. This cannot be changed here.`
            : `${subject}: ${word.toLowerCase()}. Tap to change.`
      }
      disabled={disabled || busy}
      onClick={onToggle}
      className="flex min-h-touch items-center gap-2 rounded-card px-1.5 text-start disabled:opacity-50 lg:min-h-control"
    >
      <span
        aria-hidden
        className={`relative h-7 w-[46px] shrink-0 rounded-full transition-colors ${checked ? "bg-brand" : "bg-strong/50"}`}
      >
        <span
          className={`absolute top-[3px] h-[22px] w-[22px] rounded-full bg-white shadow transition-all ${checked ? "end-[3px]" : "start-[3px]"}`}
        />
      </span>
      <span className={`text-sm font-semibold ${checked ? "text-brand-deep" : "text-warning"}`}>
        {busy ? "Saving…" : word}
      </span>
    </button>
  );
}

/**
 * Sticky bottom publish bar. Rendered only for real unpublished state
 * (see publishBarState in menuLogic) — a live, clean menu gets no bar,
 * because its edits already republished. Sits above the mobile bottom
 * nav via bottom offset on small screens.
 */
export function PublishBar({
  headline,
  detail,
  actionLabel,
  busy,
  canManage,
  onPublish,
}: {
  headline: string;
  detail: string;
  actionLabel: string;
  busy: boolean;
  canManage: boolean;
  onPublish: () => void;
}) {
  return (
    <StickyActionBar
      label="Put your menu live"
      className="mt-4 border-warning/60 p-2.5"
      status={
        <>
          <span aria-hidden className="h-3 w-3 shrink-0 rounded-full bg-warning" />
          <span className="min-w-0 flex-1 basis-48">
            <span className="block text-sm font-bold">{headline}</span>
            <span className="block text-sm text-muted">{detail}</span>
          </span>
        </>
      }
    >
      {canManage ? (
        <Button size="lg" className="flex-1 sm:flex-none" disabled={busy} onClick={onPublish}>
          {busy ? "Putting live…" : actionLabel}
        </Button>
      ) : (
        <span className="text-sm text-muted">Ask the owner to put it live.</span>
      )}
    </StickyActionBar>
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

/**
 * Plain links to the other menu screens, shared by the builder and the
 * menu tools so every screen is findable from the owner's main journey
 * at phone width (not only from the side nav / More sheet).
 */
export function MenuScreenLinks({
  menuId,
  label = "Other menu screens",
}: {
  menuId?: string | null;
  /** Distinct aria-label when the links appear twice on one page. */
  label?: string;
}) {
  const links = [
    { to: menuId ? `/app/menu/preview?menuId=${menuId}` : "/app/menu/preview", label: "Preview" },
    { to: "/app/menu/addons", label: "Extra choices" },
    { to: "/app/menu/deals", label: "Deals" },
    { to: "/app/menu/branch-prices", label: "Branch prices" },
    { to: "/app/menu/import", label: "Import / Export" },
  ];
  return (
    <nav aria-label={label} className="flex flex-wrap gap-1.5 sm:gap-2">
      {links.map((link) => (
        <Link key={link.to} to={link.to} className={buttonClasses({ variant: "outline", size: "compact", className: "whitespace-nowrap" })}>
          {link.label}
        </Link>
      ))}
    </nav>
  );
}

/** Save a copy of a menu (CSV) — one download path for builder/import. */
export function ExportMenuButton({
  menuId,
  label = "Save a copy of this menu",
  disabled = false,
  onDone,
  onError,
}: {
  menuId?: string | null;
  label?: string;
  disabled?: boolean;
  onDone?: (message: string) => void;
  onError?: (message: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  return (
    <Button
      size="compact"
      variant="outline"
      className="whitespace-nowrap"
      disabled={busy || disabled}
      onClick={() => {
        if (busyRef.current || disabled) return;
        busyRef.current = true;
        setBusy(true);
        void (async () => {
          try {
            const blob = await catalogApi.exportCsv(menuId || null);
            const url = URL.createObjectURL(blob);
            const a = document.createElement("a");
            a.href = url;
            a.download = "menu.csv";
            a.click();
            // Defer revoke: revoking in the same tick can cancel the
            // download in some browsers.
            window.setTimeout(() => URL.revokeObjectURL(url), 1000);
            onDone?.(
              "Menu copy saved. Deals and discounts are not in this file — bringing it back in makes plain foods at full price.",
            );
          } catch (e) {
            onError?.(`Could not download the file. ${problemMessage(e)}`);
          } finally {
            busyRef.current = false;
            setBusy(false);
          }
        })();
      }}
    >
      <Download className="h-4 w-4 shrink-0" aria-hidden /> {busy ? "Saving copy…" : label}
    </Button>
  );
}

/** Progressive disclosure wrapper (Essential / Helpful / Advanced) using native
 *  <details> so keyboard and screen-reader behavior work out of the box. */
export function OptionalDisclosure({
  summary,
  hint,
  defaultOpen = false,
  className = "",
  children,
}: {
  summary: string;
  hint?: string;
  defaultOpen?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <details
      open={defaultOpen}
      className={`group rounded-card border border-line bg-surface px-3 py-2 ${className}`}
    >
      <summary className="flex min-h-touch cursor-pointer list-none items-center justify-between gap-2 text-sm font-semibold text-ink lg:min-h-9">
        <span className="min-w-0">
          {summary}
          {hint ? <span className="ms-1.5 font-normal text-muted">{hint}</span> : null}
        </span>
        <ChevronDown
          className="h-4 w-4 shrink-0 text-muted transition-transform group-open:rotate-180"
          aria-hidden
        />
      </summary>
      <div className="pt-2.5">{children}</div>
    </details>
  );
}
