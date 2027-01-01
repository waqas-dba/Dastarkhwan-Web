import { useCallback, useRef, useState, type ReactNode } from "react";
import { useQuery, type QueryClient } from "@tanstack/react-query";
import { ChevronDown, Download, Eye, type LucideIcon } from "lucide-react";
import { Button, buttonClasses } from "@/components/ui/button";
import { Switch } from "@/components/ui/misc";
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
export function SeeAsCustomerLink({
  className,
  shortOnPhone = false,
  size = "compact",
}: {
  className?: string;
  /** Phone tools row: visible "Customer", full accessible name
   *  (owner 2026-12-31 compact menu bar). */
  shortOnPhone?: boolean;
  size?: "compact" | "tool";
}) {
  const store = useQuery({ queryKey: ["store"], queryFn: storeApi.getStore, retry: false });
  const slug = store.data?.slug?.trim();
  if (!slug) return null;
  return (
    <a
      href={`/s/${encodeURIComponent(slug)}`}
      target="_blank"
      rel="noreferrer"
      aria-label={shortOnPhone ? "See as customer" : undefined}
      className={buttonClasses({ variant: "ghost", size, className })}
    >
      <Eye className="h-4 w-4 shrink-0" aria-hidden />
      {shortOnPhone ? (
        <>
          <span className="max-sm:hidden" aria-hidden>See as customer</span>
          <span className="sm:hidden" aria-hidden>Customer</span>
        </>
      ) : (
        "See as customer"
      )}
    </a>
  );
}

/** Menu/Branch editing-context picker (owner 2027-01-01: ALWAYS
 *  shown, even with one menu / one branch, so the owner always
 *  sees which menu + branch he is editing; premium compact form:
 *  green icon + value + chevron in one clean control, no clunky
 *  external label). Native select underneath — keyboard-true,
 *  form behaviour unchanged; meaning via aria-label. Same height
 *  as neighbouring tools: 44px below lg, 40px desktop
 *  (dk-slim-control). Single-option state stays enabled and
 *  readable with its chevron — intentional, never greyed-broken. */
export function ContextPicker({
  icon: Icon,
  ariaLabel,
  value,
  onChange,
  disabled = false,
  className,
  children,
}: {
  icon: LucideIcon;
  ariaLabel: string;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={`relative min-w-0 flex-1 ${className ?? ""}`}>
      <Icon
        className="pointer-events-none absolute start-2.5 top-1/2 z-10 h-[18px] w-[18px] -translate-y-1/2 text-brand"
        aria-hidden
      />
      <select
        aria-label={ariaLabel}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
        className="dk-context-picker app-input dk-slim-control min-h-touch w-full min-w-0 truncate text-sm text-ink lg:min-h-10"
      >
        {children}
      </select>
      <ChevronDown
        className="pointer-events-none absolute end-2 top-1/2 h-4 w-4 -translate-y-1/2 text-muted"
        aria-hidden
      />
    </div>
  );
}

/**
 * Available / Sold-out switch: preset of the one shared Switch
 * (DS-09, 48x28 track), words beside it (never colour alone).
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
    <Switch
      checked={checked}
      onChange={() => onToggle()}
      label={null}
      layout="track-word"
      wordAfter={word}
      wordClassName={checked ? "text-brand-deep" : "text-warning"}
      busy={busy}
      disabled={disabled}
      ariaLabel={
        busy
          ? `${subject}: saving.`
          : disabled
            ? `${subject}: ${word.toLowerCase()}. This cannot be changed here.`
            : `${subject}: ${word.toLowerCase()}. Tap to change.`
      }
      className="rounded-card px-1.5"
    />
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
      className="mt-4 border-warning/60"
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
 * Download a menu as CSV — one download path for builder/import.
 * Owner 2027-01-01: with a single branch there is no "copy the menu"
 * job, so callers pass `backup` and the same file is presented
 * plainly as a foods-list backup download, never as a menu copy.
 */
export function ExportMenuButton({
  menuId,
  label,
  backup = false,
  disabled = false,
  onDone,
  onError,
}: {
  menuId?: string | null;
  label?: string;
  backup?: boolean;
  disabled?: boolean;
  onDone?: (message: string) => void;
  onError?: (message: string) => void;
}) {
  const shownLabel = label ?? (backup ? "Download foods list (backup)" : "Save a copy of this menu");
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
              backup
                ? "Foods list downloaded (backup). Deals and discounts are not in this file — bringing it back in makes plain foods at full price."
                : "Menu copy saved. Deals and discounts are not in this file — bringing it back in makes plain foods at full price.",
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
      <Download className="h-4 w-4 shrink-0" aria-hidden /> {busy ? (backup ? "Downloading…" : "Saving copy…") : shownLabel}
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
