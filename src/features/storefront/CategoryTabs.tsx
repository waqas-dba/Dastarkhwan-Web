import { useEffect, useRef } from "react";
import { cn } from "@/lib/utils";

export interface CategoryTab {
  idx: number;
  name: string;
  count: number;
}

/** The single way to move around the menu: a row of category tabs that stays
 *  under the top bar. It follows the section being read and scrolls to a
 *  section when tapped. Hidden when the menu has only one category. */
export function CategoryTabs({
  tabs,
  active,
  onSelect,
}: {
  tabs: CategoryTab[];
  active: number;
  onSelect: (idx: number) => void;
}) {
  const railRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const rail = railRef.current;
    const tab = rail?.querySelector<HTMLElement>(`[data-tab="${active}"]`);
    if (rail && tab) rail.scrollTo?.({ left: Math.max(0, tab.offsetLeft - 16), behavior: "smooth" });
  }, [active]);

  if (tabs.length < 2) return null;

  return (
    <nav aria-label="Food groups" className="min-w-0 flex-1">
      <div ref={railRef} className="no-scrollbar flex gap-2 overflow-x-auto">
        {tabs.map(({ idx, name }) => (
          <button
            key={idx}
            type="button"
            data-tab={idx}
            onClick={() => onSelect(idx)}
            aria-current={active === idx ? "true" : undefined}
            className={cn(
              "min-h-touch shrink-0 rounded-full border-2 px-4 text-sm font-extrabold shadow-card transition active:scale-95",
              active === idx ? "border-brand bg-brand-soft text-brand" : "border-transparent bg-surface text-ink",
            )}
          >
            {name}
          </button>
        ))}
      </div>
    </nav>
  );
}
