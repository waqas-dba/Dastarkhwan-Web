import { Fragment, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { Select } from "./input";
import { Sheet } from "./sheet";
import { Ellipsis, type LucideIcon } from "lucide-react";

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
   *  (Extra choices → Extras). Accessible name carries both words
   *  (label-in-name). */
  shortLabel?: string;
  /** Real count badge; red only when action is needed. Never fake. */
  count?: number;
  countTone?: "action" | "neutral";
  /** What the count means, in words ("new orders", "bills to pay").
   *  Shown in the tooltip + accessible name, never colour alone. */
  countLabel?: string;
  /** Real state only: ok = live/all good, setup = needs setup or a
   *  check, action = needs action now. Dot + words, never invented. */
  status?: "ok" | "setup" | "action";
  statusLabel?: string;
  /** Unsaved work on this tab: amber dot + words in the name. */
  dirty?: boolean;
  /** One plain fact under the name in the More sheet card
   *  ("Open, hours, team"). A description, never invented state. */
  fact?: string;
}

/** Label-in-name (WCAG 2.5.3, axe label-content-name-mismatch):
 *  the phone shows a short word (Plans) while desktop shows the full
 *  label (Subscription audit) — the accessible name must contain
 *  BOTH visible words or voice-control users cannot say what they
 *  see. Lead with the short word when it is not already part of
 *  the name (axe requires the visible text at the start of the
 *  accessible name); the full label follows for desktop/screen
 *  readers. Shared by every hand-rolled app-tab bar too. */
export function labelInName(name: string, shortLabel?: string): string {
  if (!shortLabel) return name;
  return name.toLowerCase().includes(shortLabel.toLowerCase())
    ? name
    : `${shortLabel} — ${name}`;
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
  actions,
  overflowSheetTitle,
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
  /** Quiet tools pinned right of the SAME tab row (owner 2026-12-31
   *  compact pattern: tabs left, picker/tools right; phone wraps the
   *  tools to one row under the app tabs). */
  actions?: ReactNode;
  /** Sheet title for many app tabs (owner 2026-12-31): tabs NEVER
   *  scroll sideways on any device. Five or fewer fit one row;
   *  more become phone first 4 + labelled More, tablet first 6 +
   *  More, desktop folder tabs all fit. More opens a sheet with
   *  every section as a card; the current section is always
   *  promoted into the row. Defaults to the tablist label. */
  overflowSheetTitle?: string;
}) {
  const listRef = useRef<HTMLDivElement>(null);
  // Overflow-sheet slots by device class: phone (<640) 4 tabs,
  // tablet (640–1023) 6, desktop folder tabs show all.
  const slotsFor = () =>
    typeof window === "undefined"
      ? Number.POSITIVE_INFINITY
      : window.innerWidth < 640
        ? 4
        : window.innerWidth < 1024
          ? 6
          : Number.POSITIVE_INFINITY;
  const [slots, setSlots] = useState<number>(slotsFor);
  const [moreOpen, setMoreOpen] = useState(false);
  useEffect(() => {
    if (variant !== "app") return;
    const onResize = () => setSlots(slotsFor());
    onResize();
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [variant]);
  const sheetTitle = overflowSheetTitle ?? label;
  const overflow =
    variant === "app" && items.length > 5 && items.length > slots;
  const visibleItems = (() => {
    if (!overflow) return items;
    const head = items.slice(0, slots);
    if (head.some((i) => i.value === value)) return head;
    const activeItem = items.find((i) => i.value === value);
    // Current section always in the row, replacing the last slot.
    return activeItem ? [...items.slice(0, slots - 1), activeItem] : head;
  })();

  const focusTab = (index: number) => {
    const el = listRef.current?.querySelectorAll<HTMLElement>('[role="tab"]')[index];
    el?.focus();
  };
  const focusTabByValue = (tabValue: string) => {
    requestAnimationFrame(() => {
      listRef.current
        ?.querySelector<HTMLElement>(`[data-tab-value="${tabValue}"]`)
        ?.focus();
    });
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const keys = ["ArrowRight", "ArrowLeft", "Home", "End"];
    if (!keys.includes(e.key)) return;
    const enabled = visibleItems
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
  // Useful desktop tabs (owner 2026-12-30): Alt+1…9 jumps to a tab
  // from anywhere on the page. App variant only, so two tab bars on
  // one screen never fight over the same keys.
  const appVariant = variant === "app";
  useEffect(() => {
    if (!appVariant) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (!e.altKey || e.ctrlKey || e.metaKey) return;
      const n = Number(e.key);
      if (!Number.isInteger(n) || n < 1 || n > 9) return;
      const item = items[n - 1];
      if (!item || item.disabled) return;
      e.preventDefault();
      onChange(item.value);
      focusTabByValue(item.value);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [appVariant, items, onChange]);

  const anchor =
    items.find((i) => i.value === value && !i.disabled)?.value ??
    items.find((i) => !i.disabled)?.value;

  const textOf = (item: TabItem<T>) =>
    item.textLabel ?? (typeof item.label === "string" ? item.label : item.ariaLabel ?? item.value);
  const app = variant === "app" && items.length >= 1;
  // Tabs NEVER scroll sideways on any device (owner 2026-12-31):
  // app tabs fit one row (<=5 grid; more = 4/6 + More sheet on
  // phone/tablet, all folder tabs fit on desktop with compact
  // padding/icon + short word, tabs shrink and labels truncate);
  // other variants wrap to the next row instead of scrolling.
  // No scrollbar, no edge cue, nothing hidden off-screen.
  const compactDesktop = app && items.length > 5;
  const renderCount = visibleItems.length;
  const segmented =
    !app &&
    responsive &&
    items.length >= 2 &&
    items.length <= 3 &&
    items.every((i) => textOf(i).length <= 14) &&
    items.reduce((n, i) => n + textOf(i).length, 0) <= 32;
  const selector = !app && responsive && items.length >= 2 && !segmented;

  return (
    <div className={cn("relative", app && "sticky top-14 z-20 -mx-1 bg-warm px-1 pb-1 pt-1 md:top-14")}>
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
    <div className={cn(app && (actions || overflow) ? "flex flex-wrap items-end gap-x-3 gap-y-1" : undefined, overflow && "max-lg:flex-nowrap max-lg:gap-x-0 max-lg:overflow-hidden max-lg:rounded-control max-lg:border max-lg:border-line max-lg:bg-surface")}>
    {/* Keyboard handler lives on the tablist; focus itself is on the
        tabs (roving tabindex) — the APG pattern, so the tablist is
        deliberately not focusable. */}
    {/* eslint-disable-next-line jsx-a11y/interactive-supports-focus */}
    <div
      ref={listRef}
      role="tablist"
      aria-label={label}
      onKeyDown={onKeyDown}
      className={cn(
        "flex flex-wrap gap-1.5 overflow-visible pb-1",
        (variant === "underline" || app) && "gap-1 border-b border-line pb-0",
        // Device rule (owner 2026-12-30): phone + tablet (<1024) =
        // app tabs top, icon over word, one row; desktop (>=1024) =
        // folder tabs — active tab joined to the panel below with a
        // saffron top edge, counts inside, actions right.
        app && "max-lg:grid max-lg:gap-0 max-lg:overflow-visible max-lg:rounded-control max-lg:border max-lg:border-line max-lg:bg-surface max-lg:pb-0",
        app && "lg:items-end lg:gap-1 lg:overflow-visible lg:border-b lg:border-line lg:pb-0",
        // Overlap fix (owner 2026-12-31, same family as HomeSubNav):
        // with tools beside them, <=5 folder tabs never shrink
        // below label width — the tools wrap to the next row.
        // Many-tab bars (Shop 11) keep shrink-to-fit: no tools
        // sit beside them and every tab must fit one row.
        app && actions && !compactDesktop && "max-lg:basis-full lg:flex-none lg:shrink-0",
        app && actions && compactDesktop && "min-w-0 flex-1 max-lg:basis-full",
        overflow && "max-lg:min-w-0 max-lg:flex-1 max-lg:rounded-none max-lg:border-0",
        app && renderCount === 1 && "max-lg:grid-cols-1",
        app && renderCount === 2 && "max-lg:grid-cols-2",
        app && renderCount === 3 && "max-lg:grid-cols-3",
        app && renderCount === 4 && "max-lg:grid-cols-4",
        app && renderCount === 5 && "max-lg:grid-cols-5",
        app && renderCount === 6 && "max-lg:grid-cols-6",
        app && renderCount === 7 && "max-lg:grid-cols-7",
        selector && "max-md:hidden",
        segmented && "max-md:grid max-md:border-b-0",
        segmented && items.length === 2 && "max-md:grid-cols-2",
        segmented && items.length === 3 && "max-md:grid-cols-3",
        className,
      )}
    >
      {visibleItems.map((item, index) => {
        const active = item.value === value;
        const showGroup = item.group && item.group !== visibleItems[index - 1]?.group;
        const fullIndex = items.findIndex((i) => i.value === item.value);
        const baseName =
          item.ariaLabel ??
          (app && ((item.count ?? 0) > 0 || item.dirty || item.status)
            ? `${textOf(item)}${(item.count ?? 0) > 0 ? `, ${item.count} ${item.countLabel ?? "needing attention"}` : ""}${item.dirty ? ", unsaved changes" : ""}${item.statusLabel ? `, ${item.statusLabel}` : ""}`
            : undefined);
        // Short phone word must be inside the name even when the
        // caller supplied ariaLabel (label-in-name, see labelInName).
        const accessibleName =
          app && item.shortLabel
            ? labelInName(baseName ?? textOf(item), item.shortLabel)
            : baseName;
        return (
          <Fragment key={item.value}>
          {showGroup ? (
            <span aria-hidden className="flex min-w-0 shrink items-center truncate ps-2 text-caption font-bold uppercase tracking-wide text-muted first:ps-0">
              {item.group}
            </span>
          ) : null}
          <button
            type="button"
            role="tab"
            data-tab-value={item.value}
            id={tabId(idPrefix, item.value)}
            aria-selected={active}
            aria-controls={tabPanelId(idPrefix, item.value)}
            aria-label={accessibleName}
            title={app ? [item.count && item.count > 0 ? `${item.count} ${item.countLabel ?? "needing attention"}` : null, item.dirty ? "Unsaved changes" : null, item.statusLabel ?? null, `Alt+${fullIndex + 1}`].filter(Boolean).join(" · ") : undefined}
            disabled={item.disabled}
            tabIndex={item.value === anchor ? 0 : -1}
            onClick={() => onChange(item.value)}
            className={cn(
              "flex min-h-touch min-w-0 max-w-full shrink items-center whitespace-nowrap rounded-tab px-3 text-body font-semibold lg:min-h-control",
              app
                ? active
                  ? "relative justify-center gap-1.5 font-bold text-brand-deep max-lg:min-h-[52px] max-lg:flex-col max-lg:gap-0.5 max-lg:rounded-none max-lg:border-t-[3px] max-lg:border-t-accent max-lg:bg-brand-soft max-lg:px-1 max-lg:text-xs lg:-mb-px lg:min-h-[42px] lg:rounded-b-none lg:rounded-t-control lg:border lg:border-b-0 lg:border-line lg:border-t-[3px] lg:border-t-accent lg:bg-surface lg:px-4"
                  : "relative justify-center gap-1.5 font-medium text-muted hover:text-ink max-lg:min-h-[52px] max-lg:flex-col max-lg:gap-0.5 max-lg:rounded-none max-lg:border-t-[3px] max-lg:border-t-transparent max-lg:px-1 max-lg:text-xs lg:-mb-px lg:min-h-[42px] lg:rounded-b-none lg:rounded-t-control lg:border lg:border-b-0 lg:border-transparent lg:bg-brand-soft/50 lg:px-4 lg:hover:bg-brand-soft"
                : variant === "underline"
                ? active
                  ? "-mb-px rounded-none border-b-2 border-brand font-semibold text-brand-deep"
                  : "-mb-px rounded-none border-b-2 border-transparent font-semibold text-muted hover:text-ink"
                : active
                  ? variant === "filled"
                    ? "border border-brand bg-brand text-on-brand"
                    : "border-2 border-brand bg-brand-soft text-brand-deep"
                  : "border border-line bg-surface text-ink",
              // 11 folder tabs share the desktop row beside the sidebar.
              compactDesktop && "lg:min-w-0 lg:flex-1 lg:px-2 lg:text-sm",
              app && !compactDesktop && "lg:shrink-0",
              segmented &&
                "max-md:mb-0 max-md:min-w-0 max-md:justify-center max-md:whitespace-normal max-md:rounded-control max-md:border max-md:px-2 max-md:text-center",
              segmented && active && "max-md:border-brand max-md:bg-brand-soft max-md:text-brand-deep",
              segmented && !active && "max-md:border-line max-md:bg-surface max-md:text-ink",
              "disabled:cursor-not-allowed disabled:opacity-50",
              tabClassName?.(active),
            )}
          >
            {app && item.icon ? <item.icon className={cn("h-5 w-5 shrink-0", compactDesktop && "lg:h-4 lg:w-4")} aria-hidden /> : null}
            {app && item.shortLabel ? (
              compactDesktop ? (
                // Many sections: short word on folder tabs too, so
                // every tab fits one desktop row (full name in the
                // accessible name + More sheet card).
                <span aria-hidden className="min-w-0 truncate">{item.shortLabel}</span>
              ) : (
                <>
                  <span className={cn("min-w-0 truncate max-lg:hidden", !compactDesktop && "lg:overflow-visible lg:text-clip")} aria-hidden>{item.label}</span>
                  <span className="min-w-0 truncate lg:hidden" aria-hidden>{item.shortLabel}</span>
                </>
              )
            ) : app ? (
              <span className={cn("min-w-0 truncate", app && !compactDesktop && "lg:overflow-visible lg:text-clip")}>{item.label}</span>
            ) : (
              item.label
            )}
            {app && item.dirty ? (
              <span
                aria-hidden
                data-tab-status="dirty"
                className={cn(
                  "absolute start-1 top-1 h-2 w-2 rounded-badge bg-accent lg:static lg:ms-1",
                )}
              />
            ) : null}
            {app && item.count != null && item.count > 0 ? (
              <span
                aria-hidden
                className={cn(
                  "absolute end-1 top-1 min-w-5 rounded-badge px-1 text-center text-[11px] font-bold leading-5",
                  item.countTone === "action" ? "bg-danger text-white" : "bg-brand-soft text-brand-deep",
                  "lg:static lg:ms-1",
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
    {overflow ? (
      <button
        type="button"
        aria-haspopup="dialog"
        aria-expanded={moreOpen}
        aria-label={`More — ${sheetTitle}`}
        onClick={() => setMoreOpen(true)}
        style={{ flexBasis: `${100 / (renderCount + 1)}%` }}
        className="flex min-h-[52px] shrink-0 flex-col items-center justify-center gap-0.5 border-t-[3px] border-t-transparent px-1 text-xs font-medium text-muted hover:text-ink lg:hidden"
      >
        <Ellipsis className="h-5 w-5 shrink-0" aria-hidden />
        <span aria-hidden>More</span>
      </button>
    ) : null}
    {app && actions ? (
      <div className="flex min-w-0 max-w-full flex-wrap items-center gap-1 pb-1 lg:ms-auto">{actions}</div>
    ) : null}
    </div>
    {app && items.length > 5 ? (
      <Sheet
        open={moreOpen}
        onClose={() => setMoreOpen(false)}
        title={sheetTitle}
        initialFocusContainer
        portalTarget={typeof document !== "undefined" ? document.body : null}
      >
        <p className="-mt-1 mb-2 text-sm text-muted">Frequent first. Tap a section to open it.</p>
        <div className="grid grid-cols-2 gap-2">
          {items.map((item) => {
            const current = item.value === value;
            return (
              <button
                key={item.value}
                type="button"
                disabled={item.disabled}
                aria-current={current ? "true" : undefined}
                onClick={() => {
                  setMoreOpen(false);
                  onChange(item.value);
                }}
                className={cn(
                  "min-h-touch rounded-control border p-2 text-start disabled:cursor-not-allowed disabled:opacity-50",
                  current
                    ? "border-brand bg-brand-soft shadow-[inset_0_3px_0_rgb(var(--color-accent))]"
                    : "border-line bg-surface hover:bg-brand-soft/50",
                )}
              >
                {item.icon ? <item.icon className="h-5 w-5 text-brand" aria-hidden /> : null}
                <span className="mt-0.5 block text-sm font-bold leading-tight text-ink">
                  {textOf(item)}
                  {item.dirty ? <span className="ms-1.5 text-xs font-semibold">• unsaved</span> : null}
                </span>
                {item.fact ? (
                  <span className="block text-xs font-normal leading-tight text-muted">{item.fact}</span>
                ) : null}
              </button>
            );
          })}
        </div>
      </Sheet>
    ) : null}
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
