import { useLayoutEffect, useRef, type ReactNode } from "react";
import { Check } from "lucide-react";

/**
 * Dashboard masonry (approved prototype-dashboard-masonry): cards pack
 * into columns by height — varied cards, no empty gaps. Priority never
 * moves: DOM order is the priority order, each card goes into the
 * shortest column(s); Do now spans 2 columns so order rows stay
 * readable. 3 columns ≥980px, 2 ≥620px, 1 below. Without layout
 * measurement (tests/SSR) cards simply stack in order.
 */
export function MasonryCards({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const m = ref.current;
    if (!m || typeof ResizeObserver === "undefined") return;
    let raf = 0;
    let lastWidth = 0;
    const pack = () => {
      const cards = Array.from(m.children) as HTMLElement[];
      const w = m.clientWidth;
      if (w === 0 || cards.length === 0) return;
      lastWidth = w;
      const cols = w >= 980 ? 3 : w >= 620 ? 2 : 1;
      const gap = 14;
      const colW = (w - gap * (cols - 1)) / cols;
      cards.forEach((c) => {
        const span = Math.min(Number(c.dataset.span ?? 1) || 1, cols);
        c.style.position = "absolute";
        c.style.top = "0";
        c.style.left = "0";
        c.style.width = `${colW * span + gap * (span - 1)}px`;
      });
      const heights = new Array<number>(cols).fill(0);
      cards.forEach((c) => {
        const span = Math.min(Number(c.dataset.span ?? 1) || 1, cols);
        const h = c.offsetHeight;
        let col = 0;
        let best = Infinity;
        for (let i = 0; i + span <= cols; i++) {
          const top = Math.max(...heights.slice(i, i + span));
          if (top < best) {
            best = top;
            col = i;
          }
        }
        c.style.transform = `translate(${col * (colW + gap)}px, ${best}px)`;
        for (let i = col; i < col + span; i++) heights[i] = best + h + gap;
      });
      m.style.height = `${Math.max(...heights) - gap}px`;
    };
    const schedule = () => {
      // Width change (viewport resize, sidebar collapse): repack
      // synchronously, before paint — a deferred rAF pack left cards
      // at the old width for a frame, overflowing the narrower
      // viewport (shop-prototypes 834px overflow, CI c00558b).
      if (m.clientWidth !== lastWidth) {
        cancelAnimationFrame(raf);
        pack();
        return;
      }
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(pack);
    };
    pack();
    const ro = new ResizeObserver(schedule);
    ro.observe(m);
    Array.from(m.children).forEach((c) => ro.observe(c));
    const mo = new MutationObserver(schedule);
    mo.observe(m, { childList: true, subtree: true, characterData: true });
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      mo.disconnect();
    };
  });

  return (
    <div ref={ref} className="relative grid gap-3.5" data-masonry>
      {children}
    </div>
  );
}

const STAGES = ["New", "Accept", "Cook", "Ready", "Done"] as const;
const NOW: Record<number, string> = {
  0: "Waiting for your answer.",
  1: "Accepted — kitchen can start.",
  2: "Kitchen is cooking.",
  3: "Ready — finish this order.",
  4: "Order is Done.",
};

/** Compact order tracking (prototype): New → Accept → Cook → Ready →
 *  Done, current stage marked, plus one plain "Now:" line. Status is
 *  the backend order status number (0 new … 4 completed). */
export function OrderStepper({ status }: { status: number }) {
  const cur = Math.min(Math.max(status, 0), 4);
  return (
    <div>
      <div
        className="mt-1.5 flex items-start"
        role="img"
        aria-label={`Order stage: ${STAGES[cur]} — you are here`}
      >
        {STAGES.map((s, i) => (
          <div
            key={s}
            className={`relative flex-1 text-center text-[9px] leading-tight ${
              i === cur ? "font-bold text-warning" : i < cur ? "text-brand" : "text-muted"
            }`}
          >
            {i > 0 ? (
              <span
                aria-hidden
                className={`absolute left-[-50%] top-[7px] h-0.5 w-full ${
                  i <= cur ? "bg-brand" : "bg-line"
                }`}
              />
            ) : null}
            <span
              aria-hidden
              className={`relative z-[1] mx-auto mb-0.5 grid place-items-center rounded-full border font-bold ${
                i < cur
                  ? "h-3.5 w-3.5 border-brand bg-brand text-white"
                  : i === cur
                    ? "h-4 w-4 border-warning bg-warning-soft text-warning"
                    : "h-3.5 w-3.5 border-line bg-bg text-muted"
              }`}
            >
              {i < cur ? <Check className="h-2.5 w-2.5" aria-hidden /> : i + 1}
            </span>
            {s}
            {i === cur ? " ●" : ""}
          </div>
        ))}
      </div>
      <p className="mt-1 truncate text-xs text-muted">
        <b className="text-brand">Now:</b> {NOW[cur]}
      </p>
    </div>
  );
}
