import { useEffect, useState, type ReactNode } from "react";
import { Check } from "lucide-react";
import { cn } from "@/lib/utils";
import { useLanguage } from "@/lib/i18n/language";

/** DS-06 (doc 08 §2): ONE badge geometry app-wide — 4px radius,
 *  sentence-case words, icon+word, never a pill and never tappable.
 *  Default: min-h-5, 6px/2px padding, 12px/600. `size="status"` is
 *  the status-badge row of the same table: min-h-6, 8px/3px padding
 *  (order/fulfilment/payment/subscription status badges). */
export function Badge({
  tone = "neutral",
  size = "default",
  children,
  className,
}: {
  tone?: "neutral" | "success" | "warning" | "danger" | "info" | "brand" | "accent";
  size?: "default" | "status";
  children: ReactNode;
  className?: string;
}) {
  const tones: Record<string, string> = {
    neutral: "bg-line/60 text-ink",
    success: "bg-success-soft text-success",
    warning: "bg-warning-soft text-warning",
    danger: "bg-danger-soft text-danger",
    info: "bg-info-soft text-info",
    brand: "bg-brand-soft text-brand-deep",
    // Saffron quarantine (doc 04 §4): dark text on saffron only —
    // the "Recommended" plan badge is the named allowed use.
    accent: "bg-accent text-accent-foreground",
  };
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-badge text-caption font-semibold",
        size === "status" ? "min-h-6 px-2 py-[3px]" : "min-h-5 px-1.5 py-0.5",
        tones[tone],
        className,
      )}
    >
      {children}
    </span>
  );
}

/** DS-06 (doc 08 §1–§2, §3.7): the ONE selectable chip — tap to
 *  filter or choose. 36px visual inside a 44px hit area at every
 *  width (owner-confirmed geometry; the 44px hit area is the
 *  accessibility requirement, the visual stays compact). Selected =
 *  brand fill + check + `text-on-brand` + aria-pressed, never colour
 *  alone. A filter value shows as a selected chip OR an applied
 *  tag, never both (doc 08 §3.7). */
export function Chip({
  selected,
  onClick,
  disabled,
  children,
  className,
  ariaLabel,
  dashed,
}: {
  selected: boolean;
  onClick: () => void;
  disabled?: boolean;
  children: ReactNode;
  /** Layout only (e.g. flex-1 in a two-chip row). */
  className?: string;
  ariaLabel?: string;
  /** Dashed outline = this chip creates a new value ("+ New group"),
   *  distinct from selecting an existing one (doc 08 §3.7). */
  dashed?: boolean;
}) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      aria-label={ariaLabel}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "inline-flex min-h-touch items-center justify-center disabled:opacity-50",
        className,
      )}
    >
      <span
        className={cn(
          "inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-control border px-3 text-sm font-semibold transition active:scale-95",
          selected
            ? "border-brand bg-brand text-on-brand"
            : dashed
              ? "border-dashed border-strong bg-surface text-ink"
              : "border-strong bg-surface text-ink",
        )}
      >
        {selected ? <Check className="h-4 w-4 shrink-0" aria-hidden /> : null}
        {children}
      </span>
    </button>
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
  tone = "danger",
  display,
  ariaLabel,
  title,
}: {
  count: number;
  className?: string;
  /** What the count counts, for screen readers ("3 unread"). Owners
   *  with their own aria-label must still name the count there. */
  label?: string;
  /** DS-06 (doc 08 §3.8): danger = needs action now, brand =
   *  information count (e.g. cart items). One fill meaning per
   *  count — the same count never changes fill between screens. */
  tone?: "danger" | "brand";
  /** Visible text override for incomplete counts ("?", "3+") whose
   *  exact number is not known; geometry stays CountBadge. Such a
   *  badge may render at count 0 (unknown-only) when display is set. */
  display?: string;
  /** Full accessible name override (incomplete-count wording). */
  ariaLabel?: string;
  title?: string;
}) {
  if (count <= 0 && display == null) return null;
  // U-05 (MVP-08): cap the visible count at 99+ like the platform
  // shell; the screen-reader text keeps the exact count.
  const visible = display ?? (count > 99 ? "99+" : String(count));
  return (
    <span
      data-count-badge
      title={title}
      aria-label={ariaLabel}
      className={cn(
        "inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded-badge px-1.5 text-caption font-bold leading-none tabular-nums",
        tone === "brand" ? "bg-brand text-on-brand" : "bg-danger text-on-danger",
        className,
      )}
    >
      <span aria-hidden>{visible}</span>
      {ariaLabel ? null : (
        <span className="sr-only">
          {count} {label}
        </span>
      )}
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
      <p className="mt-1 text-body text-muted">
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
  const { lang } = useLanguage();
  return (
    <div className="space-y-3 p-3" role="status" aria-label={lang === "ur" ? "لوڈ ہو رہا ہے" : "Loading"}>
      <Skeleton className="h-7 w-1/2" />
      <Skeleton className="h-20 w-full" />
      <Skeleton className="h-20 w-full" />
      <Skeleton className="h-20 w-full" />
      <SlowLoadingNote />
    </div>
  );
}

/** DS-09: the ONE switch (48x28 track, thumb 24) for every surface.
 *  Default: label left, track right, full-width row. `wordAfter`
 *  renders the state word beside the track instead (Available /
 *  Sold out, On / Off) with the track first — AvailabilitySwitch
 *  and phone-alerts category rows are presets of this, not copies.
 *  State is always a visible word, never colour alone. */
export function Switch({
  checked,
  onChange,
  label,
  disabled,
  ariaLabel,
  busy = false,
  wordAfter,
  wordClassName,
  layout,
  className,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: ReactNode;
  disabled?: boolean;
  ariaLabel?: string;
  busy?: boolean;
  /** State word shown after the track. */
  wordAfter?: string;
  wordClassName?: string;
  /** label-track (default) | track-word | label-track-word */
  layout?: "label-track" | "track-word" | "label-track-word";
  className?: string;
}) {
  const track = (
    <span
      aria-hidden
      className={cn(
        "relative h-7 w-12 shrink-0 rounded-full transition-colors",
        checked ? "bg-brand" : "bg-strong/50",
      )}
    >
      {/* DS-05b declared island: switch thumb is always-light in
          both themes (on brand and on muted track alike). */}
      <span
        className={cn(
          "absolute top-0.5 h-6 w-6 rounded-full bg-white shadow transition-all",
          checked ? "end-0.5" : "start-0.5",
        )}
      />
    </span>
  );
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-busy={busy || undefined}
      aria-label={ariaLabel}
      disabled={disabled || busy}
      onClick={() => onChange(!checked)}
      className={cn(
        "flex min-h-touch items-center gap-3 py-1 text-start disabled:opacity-50 lg:min-h-control",
        layout === "track-word" ? "gap-2" : "w-full justify-between",
        className,
      )}
    >
      {layout === "track-word" ? (
        <>
          {track}
          <span className={cn("text-body font-semibold", wordClassName)}>
            {busy ? "Saving…" : wordAfter}
          </span>
          {label ? <span className="min-w-0 text-body text-ink">{label}</span> : null}
        </>
      ) : layout === "label-track-word" ? (
        <>
          <span className="min-w-0 flex-1 text-body text-ink">{label}</span>
          {track}
          <span className={cn("w-8 shrink-0 text-body font-semibold text-ink", wordClassName)}>
            {busy ? "Saving…" : wordAfter}
          </span>
        </>
      ) : (
        <>
          <span className="min-w-0 text-body text-ink">{label}</span>
          {track}
        </>
      )}
    </button>
  );
}
