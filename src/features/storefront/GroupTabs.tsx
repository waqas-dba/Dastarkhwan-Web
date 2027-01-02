import { useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronLeft, ChevronRight, Ellipsis, Search, X } from "lucide-react";
import { Sheet } from "@/components/ui/sheet";
import { cn } from "@/lib/utils";

export interface MenuGroupTab {
  idx: number;
  name: string;
  count?: number;
}

/** How many chips fit: measured from the bar width and real chip
 *  widths (name length), never a fixed count — long names show
 *  fewer, short names more. The compact More icon is reserved only
 *  when groups overflow. Overlay arrows take NO layout space. */
export function fitGroupWindow(
  groups: readonly MenuGroupTab[],
  start: number,
  barWidth: number,
): { visible: MenuGroupTab[]; end: number; overflow: boolean } {
  if (groups.length === 0) return { visible: [], end: 0, overflow: false };
  const moreWidth = 46;
  const chipWidth = (g: MenuGroupTab) => Math.min(190, Math.max(64, g.name.length * 8.2 + 30));
  const total = groups.reduce((s, g) => s + chipWidth(g) + 6, 0);
  const overflow = total > barWidth;
  const avail = Math.max(120, barWidth - (overflow ? moreWidth : 0));
  const visible: MenuGroupTab[] = [];
  let used = 0;
  let i = Math.min(Math.max(0, start), groups.length - 1);
  for (; i < groups.length; i++) {
    const w = chipWidth(groups[i]!) + (visible.length ? 6 : 0);
    if (visible.length > 0 && used + w > avail) break;
    visible.push(groups[i]!);
    used += w;
  }
  return { visible, end: i, overflow };
}

/** Many-groups navigation (v7, owner 2027-01-01): sticky bar with
 *  maximum chips; 28px overlay arrows at the edges ONLY when groups
 *  exist that way (no layout space, no jump); swipe shifts the
 *  window; compact icon-only More (hidden-count badge) opens a
 *  searchable groups sheet. Tabs NEVER scroll sideways. The active
 *  group is always promoted into the window. Desktop keeps every
 *  group that fits the row (wrap only if truly needed) — the caller
 *  renders the rail separately where wanted. */
export function GroupTabs({
  groups,
  activeIdx,
  onSelect,
  ariaLabel = "Menu groups",
  className,
  tabClassName,
}: {
  groups: readonly MenuGroupTab[];
  activeIdx: number;
  onSelect: (idx: number) => void;
  ariaLabel?: string;
  className?: string;
  tabClassName?: string;
}) {
  const barRef = useRef<HTMLDivElement | null>(null);
  const [barWidth, setBarWidth] = useState(0);
  const [start, setStart] = useState(0);
  const [moreOpen, setMoreOpen] = useState(false);
  const [query, setQuery] = useState("");
  const touchX = useRef<number | null>(null);
  const suppressClickUntil = useRef(0);
  const touchY = useRef<number | null>(null);

  useEffect(() => {
    const el = barRef.current;
    if (!el) return;
    const measure = () => setBarWidth(el.clientWidth);
    measure();
    if (typeof ResizeObserver !== "undefined") {
      const ro = new ResizeObserver(measure);
      ro.observe(el);
      return () => ro.disconnect();
    }
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, []);

  const width = barWidth || (typeof window !== "undefined" ? window.innerWidth - 32 : 1024);
  const desktop = false; // carousel window at every width: many groups never wrap into rows
  const { visible, end, overflow } = useMemo(
    () => (desktop ? { visible: [...groups], end: groups.length, overflow: false } : fitGroupWindow(groups, start, width)),
    [desktop, groups, start, width],
  );
  const hiddenCount = overflow ? Math.max(0, groups.length - end) : 0;
  const hasPrev = !desktop && start > 0;
  const hasNext = !desktop && overflow && end < groups.length;

  // Sticky active: when the active group falls outside the window
  // (scrollspy / More pick), shift the window to include it.
  useEffect(() => {
    if (desktop || !overflow) return;
    const pos = groups.findIndex((g) => g.idx === activeIdx);
    if (pos < 0) return;
    if (pos < start || pos >= end) {
      setStart(Math.max(0, Math.min(pos, groups.length - 1)));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeIdx, desktop, overflow]);

  const shift = (dir: 1 | -1) => {
    if (dir === 1 && hasNext) {
      // One chip overlap for context.
      setStart(Math.max(start + 1, end - 1));
    } else if (dir === -1 && hasPrev) {
      const step = Math.max(1, visible.length - 1);
      setStart(Math.max(0, start - step));
    }
  };

  const tab = (g: MenuGroupTab) => {
    const active = g.idx === activeIdx;
    return (
      <button
        key={g.idx}
        type="button"
        onClick={() => onSelect(g.idx)}
        aria-current={active ? "true" : undefined}
        title={g.name}
        className={cn(
          "sf-category-tab flex min-h-touch min-w-0 shrink items-center justify-center whitespace-nowrap px-2.5 text-sm capitalize transition-colors duration-150",
          active ? "font-extrabold text-brand-deep" : "font-semibold text-muted",
          tabClassName,
        )}
      >
        <span className="min-w-0 truncate">{g.name}</span>
      </button>
    );
  };

  const sheetGroups = query.trim()
    ? groups.filter((g) => g.name.toLowerCase().includes(query.trim().toLowerCase()))
    : groups;

  return (
    <>
      <div
        ref={barRef}
        className={cn("relative flex items-center", className)}
        onClickCapture={(e) => {
          if (Date.now() < suppressClickUntil.current) {
            e.preventDefault();
            e.stopPropagation();
          }
        }}
        onTouchStart={(e) => {
          touchX.current = e.touches[0]?.clientX ?? null;
          touchY.current = e.touches[0]?.clientY ?? null;
        }}
        onTouchEnd={(e) => {
          if (touchX.current == null || touchY.current == null) return;
          const dx = (e.changedTouches[0]?.clientX ?? touchX.current) - touchX.current;
          const dy = (e.changedTouches[0]?.clientY ?? touchY.current) - touchY.current;
          touchX.current = null;
          touchY.current = null;
          if (Math.abs(dx) >= 42 && Math.abs(dx) > Math.abs(dy)) {
            suppressClickUntil.current = Date.now() + 350;
            shift(dx < 0 ? 1 : -1);
          }
        }}
      >
        <nav
          aria-label={ariaLabel}
          className={cn(
            "flex min-w-0 flex-1 items-center gap-1.5",
            desktop ? "flex-wrap" : "flex-nowrap overflow-hidden",
          )}
        >
          {visible.map(tab)}
        </nav>
        {overflow ? (
          <button
            type="button"
            aria-haspopup="dialog"
            aria-expanded={moreOpen}
            aria-label={`More — all ${groups.length} menu groups`}
            onClick={() => setMoreOpen(true)}
            className="relative ms-1 flex min-h-touch w-11 shrink-0 items-center justify-center self-center rounded-control border border-line bg-surface text-brand-deep transition active:scale-95"
          >
            <Ellipsis className="h-5 w-5" aria-hidden />
            {hiddenCount > 0 ? (
              <span aria-hidden className="absolute -end-1 -top-1 grid h-[18px] min-w-[18px] place-items-center rounded-full bg-brand px-1 text-[11px] font-semibold leading-none text-white">
                {hiddenCount}
              </span>
            ) : null}
          </button>
        ) : null}
        {hasPrev ? (
          <button
            type="button"
            aria-label="Previous groups"
            onClick={() => shift(-1)}
            className="absolute -start-1 top-1/2 z-10 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full bg-surface/90 text-brand-deep shadow-sm ring-1 ring-line transition active:scale-95"
          >
            <ChevronLeft className="h-4 w-4" aria-hidden />
          </button>
        ) : null}
        {hasNext ? (
          <button
            type="button"
            aria-label="Next groups"
            onClick={() => shift(1)}
            className="absolute end-12 top-1/2 z-10 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full bg-surface/90 text-brand-deep shadow-sm ring-1 ring-line transition active:scale-95"
          >
            <ChevronRight className="h-4 w-4" aria-hidden />
          </button>
        ) : null}
      </div>
      {overflow ? (
        <Sheet
          open={moreOpen}
          onClose={() => {
            setMoreOpen(false);
            setQuery("");
          }}
          title="All menu groups"
          initialFocusContainer
          portalTarget={typeof document !== "undefined" ? document.body : null}
        >
          <div className="relative mb-3">
            <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              type="search"
              autoComplete="off"
              enterKeyHint="search"
              placeholder="Find a group…"
              aria-label="Find a group"
              className="min-h-[48px] w-full rounded-control border border-line bg-surface ps-10 pe-11 text-base text-ink"
            />
            {query ? (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => setQuery("")}
                className="absolute end-1 top-1/2 flex min-h-touch min-w-touch -translate-y-1/2 items-center justify-center rounded-control text-muted"
              >
                <X className="h-4 w-4" aria-hidden />
              </button>
            ) : null}
          </div>
          {sheetGroups.length === 0 ? (
            <p className="py-3 text-center text-sm text-muted">No group found. Try another word.</p>
          ) : (
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {sheetGroups.map((g) => {
                const active = g.idx === activeIdx;
                return (
                  <button
                    key={g.idx}
                    type="button"
                    aria-current={active ? "true" : undefined}
                    onClick={() => {
                      setMoreOpen(false);
                      setQuery("");
                      onSelect(g.idx);
                    }}
                    className={cn(
                      "flex min-h-[52px] items-center justify-between gap-2 rounded-control border p-2.5 text-start text-sm font-bold capitalize transition active:scale-[0.98]",
                      active
                        ? "border-brand bg-brand-soft text-brand-deep"
                        : "border-line bg-surface text-ink hover:bg-brand-soft/50",
                    )}
                  >
                    <span className="min-w-0">
                      <span className="block truncate">{g.name}</span>
                      {g.count != null ? (
                        <span className="block text-xs font-semibold normal-case text-muted">
                          {g.count} {g.count === 1 ? "item" : "items"}
                        </span>
                      ) : null}
                    </span>
                    {active ? <Check className="h-4 w-4 shrink-0" aria-hidden /> : null}
                  </button>
                );
              })}
            </div>
          )}
        </Sheet>
      ) : null}
    </>
  );
}
