import { Fragment, useCallback, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { Select } from "./input";
import type { LucideIcon } from "lucide-react";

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
  /** Plain-text label for the mobile section selector when the
   *  visible label is a badge/icon composite. */
  textLabel?: string;
  disabled?: boolean;
  /** Visible group heading drawn before the first tab of each group
   *  (Shop workspace: Identity / Selling / Branches / Business). One
   *  tablist still — the heading is not a tab and takes no focus. */
  group?: string;
  /** App-tabs (owner 2026-12-30): icon over word on phone. */
  icon?: LucideIcon;
  /** Short phone word when the full label will not fit one row
   *  (Extra choices → Extras). Full label stays the accessible name. */
  shortLabel?: string;
  /** Real count badge; red only when action is needed. Never fake. */
  count?: number;
  countTone?: "action" | "neutral";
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
  responsive = false,
}: {
  idPrefix: string;
  label: string;
  items: readonly TabItem<T>[];
  value: T;
  onChange: (value: T) => void;
  className?: string;
  /** Extra (non-conflicting) classes per tab, e.g. flex-1 on phone. */
  tabClassName?: (active: boolean) => string;
  /** soft = brand-soft selected; filled = solid brand selected;
   *  underline = workspace level (owner deep review): text-only tabs
   *  with a brand underline, no boxes/icons — main navigation keeps
   *  icon+text, page headings carry no nav buttons. */
  variant?: "soft" | "filled" | "underline" | "app";
  /** Mobile never hides tabs in a sideways scroll (deep review):
   *  2–3 short labels become a visible segmented row; 3 long or 4–5
   *  labels become a visible section selector. Desktop keeps tabs. */
  responsive?: boolean;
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

  const textOf = (item: TabItem<T>) =>
    item.textLabel ?? (typeof item.label === "string" ? item.label : item.ariaLabel ?? item.value);
  const app = variant === "app" && items.length >= 1 && items.length <= 5;
  const segmented =
    !app &&
    responsive &&
    items.length >= 2 &&
    items.length <= 3 &&
    items.every((i) => textOf(i).length <= 14) &&
    items.reduce((n, i) => n + textOf(i).length, 0) <= 32;
  const selector = !app && responsive && items.length >= 2 && !segmented;

  return (
    <div className="relative">
    {selector ? (
      <div className="mb-1 md:hidden">
        <label htmlFor={`${idPrefix}-section-select`} className="mb-1 block text-sm font-semibold text-ink">
          {label}
        </label>
        <Select
          id={`${idPrefix}-section-select`}
          className="min-h-touch w-full"
          value={items.some((i) => i.value === value) ? value : ""}
          onChange={(e) => { if (e.target.value) onChange(e.target.value as T); }}
        >
          {/* Absent-tab deep link: no selection is honest; the
              browser would otherwise show the first tab as current. */}
          {!items.some((i) => i.value === value) ? (
            <option value="" disabled>
              Choose a section
            </option>
          ) : null}
          {items.map((item) => (
            <option key={item.value} value={item.value} disabled={item.disabled}>
              {item.ariaLabel ?? textOf(item)}
            </option>
          ))}
        </Select>
      </div>
    ) : null}
    {cue.left ? (
      <span aria-hidden data-tab-cue="left" className={cn("pointer-events-none absolute inset-y-0 start-0 z-10 w-8 bg-gradient-to-r from-warm to-transparent", (responsive || app) && "max-md:hidden")} />
    ) : null}
    {cue.right ? (
      <span aria-hidden data-tab-cue="right" className={cn("pointer-events-none absolute inset-y-0 end-0 z-10 flex w-20 items-center justify-end bg-gradient-to-l from-warm from-55% to-transparent pe-1 text-caption font-bold text-brand-deep", (responsive || app) && "max-md:hidden")}>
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
      className={cn(
        "flex gap-1.5 overflow-x-auto pb-1",
        (variant === "underline" || app) && "gap-1 border-b border-line pb-0",
        app && "max-md:grid max-md:gap-0 max-md:overflow-visible max-md:rounded-control max-md:border max-md:border-line max-md:bg-surface max-md:pb-0",
        app && items.length === 1 && "max-md:grid-cols-1",
        app && items.length === 2 && "max-md:grid-cols-2",
        app && items.length === 3 && "max-md:grid-cols-3",
        app && items.length === 4 && "max-md:grid-cols-4",
        app && items.length === 5 && "max-md:grid-cols-5",
        selector && "max-md:hidden",
        segmented && "max-md:grid max-md:overflow-visible max-md:border-b-0",
        segmented && items.length === 2 && "max-md:grid-cols-2",
        segmented && items.length === 3 && "max-md:grid-cols-3",
        className,
      )}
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
            aria-label={item.ariaLabel ?? (app && (item.shortLabel || (item.count ?? 0) > 0) ? `${textOf(item)}${(item.count ?? 0) > 0 ? `, ${item.count} needing attention` : ""}` : undefined)}
            disabled={item.disabled}
            tabIndex={item.value === anchor ? 0 : -1}
            onClick={() => onChange(item.value)}
            className={cn(
              "flex min-h-touch shrink-0 items-center whitespace-nowrap rounded-tab px-3 text-body font-semibold lg:min-h-control",
              app
                ? active
                  ? "relative -mb-px justify-center gap-1.5 rounded-none border-b-2 border-brand font-bold text-brand-deep max-md:mb-0 max-md:min-h-[58px] max-md:flex-col max-md:gap-0.5 max-md:border-b-0 max-md:border-t-[3px] max-md:border-t-accent max-md:bg-brand-soft max-md:px-1 max-md:text-xs"
                  : "relative -mb-px justify-center gap-1.5 rounded-none border-b-2 border-transparent font-medium text-muted hover:text-ink max-md:mb-0 max-md:min-h-[58px] max-md:flex-col max-md:gap-0.5 max-md:border-b-0 max-md:border-t-[3px] max-md:border-t-transparent max-md:px-1 max-md:text-xs"
                : variant === "underline"
                ? active
                  ? "-mb-px rounded-none border-b-2 border-brand font-semibold text-brand-deep"
                  : "-mb-px rounded-none border-b-2 border-transparent font-semibold text-muted hover:text-ink"
                : active
                  ? variant === "filled"
                    ? "border border-brand bg-brand text-on-brand"
                    : "border-2 border-brand bg-brand-soft text-brand-deep"
                  : "border border-line bg-surface text-ink",
              segmented &&
                "max-md:mb-0 max-md:min-w-0 max-md:justify-center max-md:whitespace-normal max-md:rounded-control max-md:border max-md:px-2 max-md:text-center",
              segmented && active && "max-md:border-brand max-md:bg-brand-soft max-md:text-brand-deep",
              segmented && !active && "max-md:border-line max-md:bg-surface max-md:text-ink",
              "disabled:cursor-not-allowed disabled:opacity-50",
              tabClassName?.(active),
            )}
          >
            {app && item.icon ? <item.icon className="h-5 w-5 shrink-0" aria-hidden /> : null}
            {app && item.shortLabel ? (
              <>
                <span className="max-md:hidden">{item.label}</span>
                <span className="md:hidden">{item.shortLabel}</span>
              </>
            ) : (
              item.label
            )}
            {app && item.count != null && item.count > 0 ? (
              <span
                aria-hidden
                className={cn(
                  "absolute end-1 top-1 min-w-5 rounded-full px-1 text-center text-[11px] font-bold leading-5",
                  item.countTone === "action" ? "bg-danger text-white" : "bg-brand-soft text-brand-deep",
                  "md:static md:ms-1",
                )}
              >
                {item.count}
              </span>
            ) : null}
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
