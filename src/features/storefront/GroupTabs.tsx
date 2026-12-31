import { useEffect, useState } from "react";
import { Ellipsis } from "lucide-react";
import { Sheet } from "@/components/ui/sheet";
import { cn } from "@/lib/utils";

/** Menu-group jump tabs (owner 2026-12-31): tabs NEVER scroll
 *  sideways on any device. Desktop shows every group fitting the
 *  row (shrink + truncate, wrap only if truly needed); tablet
 *  shows the first 5 + More, phone the first 3 + More, and More
 *  opens a sheet with every group. The current group is always
 *  promoted into the row so the customer never loses their place. */
export function GroupTabs({
  groups,
  activeIdx,
  onSelect,
  ariaLabel = "Menu groups",
  className,
  tabClassName,
}: {
  groups: readonly { idx: number; name: string }[];
  activeIdx: number;
  onSelect: (idx: number) => void;
  ariaLabel?: string;
  className?: string;
  tabClassName?: string;
}) {
  const slotsFor = () =>
    typeof window === "undefined"
      ? Number.POSITIVE_INFINITY
      : window.innerWidth < 640
        ? 3
        : window.innerWidth < 1024
          ? 5
          : Number.POSITIVE_INFINITY;
  const [slots, setSlots] = useState<number>(slotsFor);
  const [moreOpen, setMoreOpen] = useState(false);
  useEffect(() => {
    const onResize = () => setSlots(slotsFor());
    onResize();
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  const overflow = groups.length > slots;
  const visible = (() => {
    if (!overflow) return groups;
    const head = groups.slice(0, slots);
    if (head.some((g) => g.idx === activeIdx)) return head;
    const active = groups.find((g) => g.idx === activeIdx);
    return active ? [...groups.slice(0, slots - 1), active] : head;
  })();

  const tab = (g: { idx: number; name: string }) => {
    const active = g.idx === activeIdx;
    return (
      <button
        key={g.idx}
        type="button"
        onClick={() => onSelect(g.idx)}
        aria-current={active ? "true" : undefined}
        title={g.name}
        className={cn(
          "sf-category-tab flex min-h-touch min-w-0 flex-1 items-center justify-center whitespace-nowrap px-2 text-sm capitalize transition-colors lg:flex-none lg:shrink",
          active ? "font-extrabold text-brand-deep" : "font-semibold text-muted",
          tabClassName,
        )}
      >
        <span className="min-w-0 truncate">{g.name}</span>
      </button>
    );
  };

  return (
    <>
      <nav aria-label={ariaLabel} className={cn("flex flex-wrap items-center gap-0", className)}>
        {visible.map(tab)}
        {overflow ? (
          <button
            type="button"
            aria-haspopup="dialog"
            aria-expanded={moreOpen}
            aria-label="More — all menu groups"
            onClick={() => setMoreOpen(true)}
            className="flex min-h-touch min-w-0 flex-1 items-center justify-center gap-1 whitespace-nowrap px-2 text-sm font-bold text-brand-deep"
          >
            <Ellipsis className="h-5 w-5 shrink-0" aria-hidden />
            More
          </button>
        ) : null}
      </nav>
      {groups.length > 3 ? (
        <Sheet
          open={moreOpen}
          onClose={() => setMoreOpen(false)}
          title="All menu groups"
          initialFocusContainer
          portalTarget={typeof document !== "undefined" ? document.body : null}
        >
          <div className="grid grid-cols-2 gap-2">
            {groups.map((g) => (
              <button
                key={g.idx}
                type="button"
                aria-current={g.idx === activeIdx ? "true" : undefined}
                onClick={() => {
                  setMoreOpen(false);
                  onSelect(g.idx);
                }}
                className={cn(
                  "min-h-touch rounded-control border p-2 text-start text-sm font-bold capitalize",
                  g.idx === activeIdx
                    ? "border-brand bg-brand-soft text-brand-deep"
                    : "border-line bg-surface text-ink hover:bg-brand-soft/50",
                )}
              >
                {g.name}
              </button>
            ))}
          </div>
        </Sheet>
      ) : null}
    </>
  );
}
