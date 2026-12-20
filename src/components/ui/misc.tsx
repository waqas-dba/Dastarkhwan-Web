import { useEffect, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";

export function Label({
  htmlFor,
  children,
  optional,
}: {
  htmlFor?: string;
  children: ReactNode;
  optional?: boolean;
}) {
  return (
    <label htmlFor={htmlFor} className="mb-1 block text-[13px] font-medium text-ink">
      {children}
      {optional ? <span className="ms-1 font-normal text-muted">(optional)</span> : null}
    </label>
  );
}

export function Badge({
  tone = "neutral",
  children,
  className,
}: {
  tone?: "neutral" | "success" | "warning" | "danger" | "info" | "brand";
  children: ReactNode;
  className?: string;
}) {
  const tones: Record<string, string> = {
    neutral: "bg-line/60 text-ink",
    success: "bg-success/10 text-success",
    warning: "bg-warning/10 text-warning",
    danger: "bg-danger/10 text-danger",
    info: "bg-info/10 text-info",
    brand: "bg-brand-soft text-brand-deep",
  };
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-badge px-1.5 py-px text-xs font-semibold",
        tones[tone],
        className,
      )}
    >
      {children}
    </span>
  );
}

/** P0: the ONE count-badge geometry (nav, topbar, phone bar, group
 *  rows) — same height, radius and type everywhere; position comes
 *  from the caller's layout class. Renders nothing for zero. The
 *  count is announced ("3 unread"), never colour/number alone. */
export function CountBadge({
  count,
  className,
  label = "unread",
}: {
  count: number;
  className?: string;
  /** What the count counts, for screen readers ("3 unread"). Owners
   *  with their own aria-label must still name the count there. */
  label?: string;
}) {
  if (count <= 0) return null;
  // U-05 (MVP-08): cap the visible count at 99+ like the platform
  // shell; the screen-reader text keeps the exact count.
  const visible = count > 99 ? "99+" : String(count);
  return (
    <span
      data-count-badge
      className={cn(
        "inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded-badge bg-danger px-1.5 text-xs font-bold leading-none text-on-danger",
        className,
      )}
    >
      <span aria-hidden>{visible}</span>
      <span className="sr-only">
        {count} {label}
      </span>
    </span>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden className={cn("animate-pulse rounded-control bg-line/70", className)} />;
}

/** How long a placeholder may sit silent before it must explain itself.
 *  Owner report 2026-12-18: stuck skeleton, actual UI never appears.
 *  Every request is bounded (client timeouts + finite query retries),
 *  but a lazy chunk, a disabled query waiting on scope, or a paused
 *  connection must still never leave a silent placeholder forever:
 *  after this long the loading state names the problem in plain words
 *  and offers a reload, while the real success/empty/error state
 *  still replaces it the moment it lands. */
export const SLOW_LOADING_MS = 12_000;

export function SlowLoadingNote() {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setSlow(true), SLOW_LOADING_MS);
    return () => window.clearTimeout(timer);
  }, []);
  if (!slow) return null;
  return (
    <div className="px-3 py-2 text-center" role="alert">
      <p className="text-base font-medium text-ink">
        This is taking longer than usual — the server is not answering yet.
      </p>
      <p className="mt-1 text-sm text-muted">
        Please check your connection. You can keep waiting, or reload the page.
      </p>
      <button
        type="button"
        className="mt-3 min-h-touch rounded-control bg-brand px-4 font-semibold text-on-brand"
        onClick={() => window.location.reload()}
      >
        Reload the page
      </button>
    </div>
  );
}

export function SkeletonPage() {
  return (
    <div className="space-y-3 p-3" role="status" aria-label="Loading">
      <Skeleton className="h-7 w-1/2" />
      <Skeleton className="h-20 w-full" />
      <Skeleton className="h-20 w-full" />
      <Skeleton className="h-20 w-full" />
      <SlowLoadingNote />
    </div>
  );
}

export function Switch({
  checked,
  onChange,
  label,
  disabled,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className="flex min-h-touch w-full items-center justify-between gap-3 py-1 text-start disabled:opacity-50 lg:min-h-control"
    >
      <span className="text-sm text-ink">{label}</span>
      <span
        className={cn(
          "relative h-7 w-12 shrink-0 rounded-full transition-colors",
          checked ? "bg-brand" : "bg-strong/50",
        )}
      >
        <span
          className={cn(
            "absolute top-0.5 h-6 w-6 rounded-full bg-white shadow transition-all",
            checked ? "end-0.5" : "start-0.5",
          )}
        />
      </span>
    </button>
  );
}
