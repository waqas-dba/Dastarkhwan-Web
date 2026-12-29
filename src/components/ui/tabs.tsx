import { Fragment, useCallback, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { cn } from "@/lib/utils";

/** Shared ARIA tabs (UX-023, WAI-ARIA APG tabs pattern): one tablist,
 *  roving tabindex (only the selected tab is in the Tab order),
 *  ArrowLeft/ArrowRight move + activate (automatic activation — every
 *  panel here is already-loaded local state, so there is no fetch cost
 *  to selecting on arrow), Home/End jump to first/last. Each tab owns
 *  `aria-controls` → its TabPanel, which points back with
 *  `aria-labelledby`. Density: 44px touch target below lg, compact
 *  38px at lg+ (UX-021 unified breakpoint). */
export interface TabItem<T extends string = string> {
  value: T;
  label: ReactNode;
  /** Accessible name when the visible label is a badge/icon composite. */
  ariaLabel?: string;
  disabled?: boolean;
  /** Visible group heading drawn before the first tab of each group
   *  (Shop workspace: Identity / Selling / Branches / Business). One
   *  tablist still — the heading is not a tab and takes no focus. */
  group?: string;
}

export const tabId = (idPrefix: string, value: string) => `${idPrefix}-tab-${value}`;
export const tabPanelId = (idPrefix: string, value: string) => `${idPrefix}-panel-${value}`;

export function Tabs<T extends string>({
  idPrefix,
  label,
  items,
  value,
  onChange,
  className,
  tabClassName,
  variant = "soft",
}: {
  idPrefix: string;
  label: string;
  items: readonly TabItem<T>[];
  value: T;
  onChange: (value: T) => void;
  className?: string;
  /** Extra (non-conflicting) classes per tab, e.g. flex-1 on phone. */
  tabClassName?: (active: boolean) => string;
  /** soft = brand-soft selected (Orders); filled = solid brand
   *  selected (Delivery, Audit) — the two shipped looks, kept. */
  variant?: "soft" | "filled";
}) {
  const listRef = useRef<HTMLDivElement>(null);
  // UX-SM-01 SM-09C: edge fade + "more tabs" cue when the strip
  // overflows sideways (9-tab branch strip at 320px) — without it
  // the off-screen tabs look like they do not exist.
  const [cue, setCue] = useState<{ left: boolean; right: boolean }>({ left: false, right: false });
  const measureCue = useCallback(() => {
    const list = listRef.current;
    if (!list) return;
    const left = list.scrollLeft > 4;
    const right = list.scrollLeft + list.clientWidth < list.scrollWidth - 4;
    setCue((c) => (c.left === left && c.right === right ? c : { left, right }));
  }, []);
  useEffect(() => {
    measureCue();
    const list = listRef.current;
    if (!list) return;
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measureCue) : null;
    ro?.observe(list);
    window.addEventListener("resize", measureCue);
    return () => {
      ro?.disconnect();
      window.removeEventListener("resize", measureCue);
    };
  }, [measureCue, items.length]);

  // P0 selected-tab visibility: on a phone the tab strip scrolls
  // sideways and the selected tab (deep link, Back, tab switch) could
  // sit off-screen. Adjust ONLY the strip's own scrollLeft —
  // scrollIntoView would also scroll the page (and every ancestor)
  // vertically to chase a tab below the fold.
  useEffect(() => {
    const list = listRef.current;
    const selected = list?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
    if (!list || !selected) return;
    const listRect = list.getBoundingClientRect();
    const tabRect = selected.getBoundingClientRect();
    if (tabRect.left < listRect.left) list.scrollLeft += tabRect.left - listRect.left - 8;
    else if (tabRect.right > listRect.right) list.scrollLeft += tabRect.right - listRect.right + 8;
    measureCue();
  }, [value, measureCue]);

  const focusTab = (index: number) => {
    const el = listRef.current?.querySelectorAll<HTMLElement>('[role="tab"]')[index];
    el?.focus();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const keys = ["ArrowRight", "ArrowLeft", "Home", "End"];
    if (!keys.includes(e.key)) return;
    const enabled = items
      .map((item, i) => ({ item, i }))
      .filter(({ item }) => !item.disabled);
    if (enabled.length === 0) return;
    const current = enabled.findIndex(({ item }) => item.value === value);
    let nextPos: number;
    if (e.key === "Home") nextPos = 0;
    else if (e.key === "End") nextPos = enabled.length - 1;
    else {
      const step = e.key === "ArrowRight" ? 1 : -1;
      nextPos = (current + step + enabled.length) % enabled.length;
    }
    e.preventDefault();
    const next = enabled[nextPos];
    if (!next) return;
    onChange(next.item.value);
    focusTab(next.i);
  };

  // Roving tabindex anchor: the selected tab, or the first enabled tab
  // when the selected one is disabled/absent (never strand keyboard
  // users with no tab in the Tab order).
  const anchor =
    items.find((i) => i.value === value && !i.disabled)?.value ??
    items.find((i) => !i.disabled)?.value;

  return (
    <div className="relative">
    {cue.left ? (
      <span aria-hidden data-tab-cue="left" className="pointer-events-none absolute inset-y-0 start-0 z-10 w-8 bg-gradient-to-r from-warm to-transparent" />
    ) : null}
    {cue.right ? (
      <span aria-hidden data-tab-cue="right" className="pointer-events-none absolute inset-y-0 end-0 z-10 flex w-20 items-center justify-end bg-gradient-to-l from-warm from-55% to-transparent pe-1 text-caption font-bold text-brand-deep">
        More ›
      </span>
    ) : null}
    {/* Keyboard handler lives on the tablist; focus itself is on the
        tabs (roving tabindex) — the APG pattern, so the tablist is
        deliberately not focusable. */}
    {/* eslint-disable-next-line jsx-a11y/interactive-supports-focus */}
    <div
      ref={listRef}
      role="tablist"
      aria-label={label}
      onKeyDown={onKeyDown}
      onScroll={measureCue}
      className={cn("flex gap-1.5 overflow-x-auto pb-1", className)}
    >
      {items.map((item, index) => {
        const active = item.value === value;
        const showGroup = item.group && item.group !== items[index - 1]?.group;
        return (
          <Fragment key={item.value}>
          {showGroup ? (
            <span aria-hidden className="flex shrink-0 items-center ps-2 text-caption font-bold uppercase tracking-wide text-muted first:ps-0">
              {item.group}
            </span>
          ) : null}
          <button
            type="button"
            role="tab"
            id={tabId(idPrefix, item.value)}
            aria-selected={active}
            aria-controls={tabPanelId(idPrefix, item.value)}
            aria-label={item.ariaLabel}
            disabled={item.disabled}
            tabIndex={item.value === anchor ? 0 : -1}
            onClick={() => onChange(item.value)}
            className={cn(
              "flex min-h-touch shrink-0 items-center whitespace-nowrap rounded-tab px-3 text-body font-semibold lg:min-h-control",
              active
                ? variant === "filled"
                  ? "border border-brand bg-brand text-on-brand"
                  : "border-2 border-brand bg-brand-soft text-brand-deep"
                : "border border-line bg-surface text-ink",
              "disabled:cursor-not-allowed disabled:opacity-50",
              tabClassName?.(active),
            )}
          >
            {item.label}
          </button>
          </Fragment>
        );
      })}
    </div>
    </div>
  );
}

/** The panel a Tabs tab controls. Render the active tab's content
 *  inside one TabPanel whose `value` is the active tab value; the id /
 *  aria-labelledby pair then always matches the selected tab. */
export function TabPanel({
  idPrefix,
  value,
  className,
  children,
}: {
  idPrefix: string;
  value: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div
      role="tabpanel"
      id={tabPanelId(idPrefix, value)}
      aria-labelledby={tabId(idPrefix, value)}
      tabIndex={0}
      className={className}
    >
      {children}
    </div>
  );
}
