import { Check, ChevronLeft, ChevronRight, Search, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * Plan & bills six-tab prototype helpers (owner 2027-01-02):
 * search + filter chips with counts, numbered pagination with
 * per-page choice, and usage meters. Lists here are already fully
 * loaded for derivations (payable bill, pending payment), so
 * search/filter/page slice the loaded rows — totals always said.
 */

export interface FilterChip {
  value: string;
  label: string;
  count: number;
}

export function ListTools({
  search,
  onSearch,
  searchLabel,
  searchPlaceholder,
  chips,
  chip,
  onChip,
  onClear,
  extra,
}: {
  search: string;
  onSearch: (value: string) => void;
  searchLabel: string;
  searchPlaceholder: string;
  chips: FilterChip[];
  chip: string;
  onChip: (value: string) => void;
  onClear: () => void;
  extra?: React.ReactNode;
}) {
  const filtered = search.trim() !== "" || chip !== "all";
  return (
    <div className="mb-3 flex flex-wrap items-center gap-2">
      <label className="flex min-h-touch min-w-[220px] flex-1 items-center gap-2 rounded-control border border-line bg-surface px-3 lg:min-h-control">
        <Search className="h-[18px] w-[18px] shrink-0 text-muted" aria-hidden />
        <span className="sr-only">{searchLabel}</span>
        <input
          type="search"
          value={search}
          placeholder={searchPlaceholder}
          aria-label={searchLabel}
          onChange={(e) => onSearch(e.target.value)}
          className="min-h-[42px] min-w-0 flex-1 bg-transparent text-base text-ink outline-none placeholder:text-muted lg:min-h-[38px]"
        />
        {search ? (
          <button
            type="button"
            aria-label="Clear search"
            onClick={() => onSearch("")}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-control text-muted hover:bg-brand-soft hover:text-ink"
          >
            <X className="h-4 w-4" aria-hidden />
          </button>
        ) : null}
      </label>
      {extra}
      <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter">
        {chips.map((c) => {
          const active = chip === c.value;
          return (
            <button
              key={c.value}
              type="button"
              aria-pressed={active}
              onClick={() => onChip(c.value)}
              className={cn(
                "inline-flex min-h-touch items-center gap-1.5 rounded-control border px-3 text-sm font-semibold lg:min-h-control",
                active
                  ? "border-brand bg-brand text-on-brand"
                  : "border-line bg-surface text-ink hover:bg-brand-soft",
              )}
            >
              {active ? <Check className="h-4 w-4" aria-hidden /> : null}
              {c.label}
              <span
                aria-hidden
                className={cn(
                  "min-w-5 rounded-badge px-1 text-center text-[11px] font-bold leading-5",
                  active ? "bg-white/25 text-on-brand" : "bg-brand-soft text-brand-deep",
                )}
              >
                {c.count}
              </span>
              <span className="sr-only">({c.count})</span>
            </button>
          );
        })}
        {filtered ? (
          <Button size="sm" variant="ghost" onClick={onClear}>
            Clear filters
          </Button>
        ) : null}
      </div>
    </div>
  );
}

/** Numbered pager: Showing X–Y of Z, per-page select, Prev/Next and
 *  page numbers with ellipsis (prototype). */
export function NumberedPager({
  page,
  pageSize,
  total,
  noun,
  onPage,
  onPageSize,
  perPageOptions = [5, 10, 20],
}: {
  page: number;
  pageSize: number;
  total: number;
  noun: string;
  onPage: (page: number) => void;
  onPageSize: (size: number) => void;
  perPageOptions?: number[];
}) {
  if (total === 0) return null;
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const current = Math.min(Math.max(1, page), pages);
  const from = (current - 1) * pageSize + 1;
  const to = Math.min(total, current * pageSize);
  const numbers: (number | "…")[] = [];
  if (pages <= 7) {
    for (let i = 1; i <= pages; i++) numbers.push(i);
  } else {
    const keep = new Set([1, 2, current - 1, current, current + 1, pages - 1, pages]);
    let last = 0;
    for (const n of [...keep].filter((x) => x >= 1 && x <= pages).sort((a, b) => a - b)) {
      if (last && n - last > 1) numbers.push("…");
      numbers.push(n);
      last = n;
    }
  }
  return (
    <div
      className="mt-4 flex flex-wrap items-center justify-between gap-2"
      aria-label={`${noun} pages`}
    >
      <p className="text-body text-muted" role="status">
        Showing {from}–{to} of {total} {noun}
      </p>
      <span className="flex flex-wrap items-center gap-1.5">
        <label className="flex items-center gap-1.5 text-sm text-muted">
          Per page
          <select
            aria-label={`${noun} per page`}
            value={pageSize}
            onChange={(e) => onPageSize(Number(e.target.value))}
            className="min-h-touch rounded-control border border-line bg-surface px-2 text-sm font-semibold text-ink lg:min-h-control"
          >
            {perPageOptions.map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </label>
        <Button
          size="sm"
          variant="outline"
          disabled={current <= 1}
          aria-label="Previous page"
          onClick={() => onPage(current - 1)}
        >
          <ChevronLeft className="h-4 w-4" aria-hidden /> Prev
        </Button>
        {numbers.map((n, i) =>
          n === "…" ? (
            <span key={`gap-${i}`} aria-hidden className="px-1 text-muted">
              …
            </span>
          ) : (
            <button
              key={n}
              type="button"
              aria-label={`Page ${n}`}
              aria-current={n === current ? "page" : undefined}
              onClick={() => onPage(n)}
              className={cn(
                "min-h-touch min-w-[40px] rounded-control border px-2 text-sm font-semibold lg:min-h-control",
                n === current
                  ? "border-brand bg-brand text-on-brand"
                  : "border-line bg-surface text-ink hover:bg-brand-soft",
              )}
            >
              {n}
            </button>
          ),
        )}
        <Button
          size="sm"
          variant="outline"
          disabled={current >= pages}
          aria-label="Next page"
          onClick={() => onPage(current + 1)}
        >
          Next <ChevronRight className="h-4 w-4" aria-hidden />
        </Button>
      </span>
    </div>
  );
}

export function UsageMeter({
  label,
  text,
  state,
  used,
  limit,
}: {
  label: string;
  text: string;
  state: string;
  used: number | null;
  limit: number | null;
}) {
  const pct =
    used != null && limit != null && limit > 0
      ? Math.min(100, Math.round((used / limit) * 100))
      : null;
  return (
    <div>
      <p className="text-caption font-bold uppercase tracking-wide text-muted">{label}</p>
      <p className="mt-0.5 flex flex-wrap items-baseline justify-between gap-2">
        <span className="font-medium">{text}</span>
        <span className="text-sm font-semibold text-brand-deep">{state}</span>
      </p>
      {pct != null ? (
        <div
          role="progressbar"
          aria-label={label}
          aria-valuenow={used ?? undefined}
          aria-valuemin={0}
          aria-valuemax={limit ?? undefined}
          className="mt-1.5 h-2 overflow-hidden rounded-full bg-brand-soft"
        >
          <div className="h-full rounded-full bg-accent" style={{ width: `${pct}%` }} />
        </div>
      ) : null}
    </div>
  );
}

/** Slice helper: clamp page and return the visible rows. */
export function pageSlice<T>(rows: T[], page: number, pageSize: number): T[] {
  const pages = Math.max(1, Math.ceil(rows.length / pageSize));
  const current = Math.min(Math.max(1, page), pages);
  return rows.slice((current - 1) * pageSize, current * pageSize);
}
