import type { ReactNode } from "react";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Shared page templates (Complete Management shell): density-tokenised
 * layout primitives so list/detail/settings screens align without
 * rewriting each screen. Compact radii/heights come from the global
 * density tokens; phone touch targets stay ≥44px (min-h-touch).
 */

/**
 * Master–detail selection navigation (shell review F-3): selecting a
 * row PUSHES history (Back closes the pane) but must not reset scroll
 * — the list place is the whole point of the pane. Closing REPLACES
 * the selection entry, so Back after Close returns to the plain list
 * instead of reopening the pane just closed. Both preserve scroll.
 */
export function masterDetailSelection(
  params: URLSearchParams,
  key: string,
  id: string | null,
): { next: URLSearchParams; options: { replace: boolean; preventScrollReset: true } } {
  const next = new URLSearchParams(params);
  if (id) next.set(key, id);
  else next.delete(key);
  return { next, options: { replace: id === null, preventScrollReset: true } };
}

/** Master–detail: list + detail pane side by side on wide screens;
 *  the pane stacks above the list (drawer-like card) when narrow, so a
 *  shared ?order=/?customer= link still shows the selection on phone.
 *  Selection lives in the URL; the canonical detail route is unchanged. */
export function MasterDetail({
  list,
  pane,
}: {
  list: ReactNode;
  pane: ReactNode | null;
}) {
  if (!pane) return <>{list}</>;
  return (
    <div className="grid items-start gap-3 xl:grid-cols-[minmax(0,1fr)_380px]">
      <div className="order-2 min-w-0 xl:order-1">{list}</div>
      <aside className="order-1 min-w-0 xl:sticky xl:top-16 xl:order-2" aria-label="Details">
        {pane}
      </aside>
    </div>
  );
}

/** Detail pane card with a plain close control (clears URL selection;
 *  browser Back also closes it because selection pushes history). */
export function DetailPane({
  title,
  onClose,
  children,
  className,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cn("rounded-card border border-line bg-surface p-3", className)}>
      <div className="mb-2 flex items-center justify-between gap-2">
        <h2 className="min-w-0 truncate text-base font-bold">{title}</h2>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close details"
          className="flex min-h-touch min-w-touch shrink-0 items-center justify-center rounded-control text-muted hover:bg-brand-soft"
        >
          <X className="h-5 w-5" aria-hidden />
        </button>
      </div>
      {children}
    </section>
  );
}

/** Settings section card: one density-consistent section shape. */
export function SettingsSection({
  label,
  children,
  className,
}: {
  label: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section aria-label={label} className={cn("mb-3 rounded-card border border-line bg-surface p-3 sm:p-4", className)}>
      {children}
    </section>
  );
}
