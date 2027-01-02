import { cn } from "@/lib/utils";
import { pageNumbers } from "./model";

/** Prototype pager: Showing x–y of N · Prev · numbers · Next · Per page.
 *  44px targets below lg, compact on desktop, wraps (never scrolls). */
export function TeamPager({
  total, page, perPage, from, to, onPage, onPerPage, label,
}: {
  total: number; page: number; perPage: number; from: number; to: number;
  onPage: (page: number) => void; onPerPage: (per: number) => void; label: string;
}) {
  const pages = Math.max(1, Math.ceil(total / perPage));
  const btn = "inline-flex min-h-touch min-w-touch items-center justify-center rounded-control border border-strong bg-surface px-2.5 text-sm font-semibold text-ink disabled:opacity-40 lg:min-h-9 lg:min-w-9";
  return (
    <nav aria-label={label} className="mt-3 flex flex-wrap items-center gap-1.5 text-sm">
      <span className="me-auto text-muted max-sm:basis-full">Showing {from}–{to} of {total}</span>
      <button type="button" className={btn} disabled={page <= 1} onClick={() => onPage(page - 1)}>Prev</button>
      {pageNumbers(page, pages).map((p, i) =>
        p === "…" ? (
          <span key={`e${i}`} aria-hidden className="px-0.5 text-muted">…</span>
        ) : (
          <button key={p} type="button" aria-current={p === page ? "page" : undefined}
            className={cn(btn, p === page && "border-brand bg-brand text-on-brand")}
            onClick={() => onPage(p)}>{p}</button>
        ),
      )}
      <button type="button" className={btn} disabled={page >= pages} onClick={() => onPage(page + 1)}>Next</button>
      <label className="ms-1 flex items-center gap-1.5 text-muted max-sm:ms-auto">
        Per page
        <select aria-label={`${label} per page`} value={perPage}
          onChange={(e) => onPerPage(Number(e.target.value))}
          className="min-h-touch rounded-control border border-strong bg-surface px-1.5 text-ink lg:min-h-9">
          {[10, 20, 50].map((n) => <option key={n} value={n}>{n}</option>)}
        </select>
      </label>
    </nav>
  );
}

/** Prototype filter chip (All jobs 86 / Cashier 22), icon+word capable. */
export function FilterChip({
  active, onClick, children, count,
}: {
  active: boolean; onClick: () => void; children: React.ReactNode; count?: number;
}) {
  return (
    <button type="button" aria-pressed={active} onClick={onClick}
      className={cn(
        "inline-flex min-h-touch items-center gap-1.5 rounded-badge border px-3 text-sm font-semibold lg:min-h-9",
        active ? "border-brand bg-brand text-on-brand" : "border-strong bg-surface text-ink hover:bg-brand-soft",
      )}>
      {children}
      {count != null ? <span className="text-xs opacity-75">{count}</span> : null}
    </button>
  );
}
