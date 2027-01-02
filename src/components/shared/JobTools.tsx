import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { Ellipsis, Search, SlidersHorizontal, X } from "lucide-react";

/**
 * Separate-homes Filters + Options (approved prototype 2027-01-02):
 * every Run-today job (Orders / Kitchen / Delivery / Tables) has the
 * same bar — search, Filters (only useful filters for this job,
 * applied chips with remove + Clear all), Options (useful actions
 * kept out of the cards until needed). Counts/results update
 * together in the page; this component owns only the chrome.
 */
export interface JobOption {
  label: string;
  note: string;
  to?: string;
  onClick?: () => void;
}

export function JobTools({
  job,
  search,
  onSearch,
  searchLabel,
  activeFilters,
  onClearFilters,
  filterFields,
  options,
  children,
}: {
  job: string;
  search: string;
  onSearch: (v: string) => void;
  searchLabel: string;
  /** Applied filter chips: label + remove. */
  activeFilters: { label: string; onRemove: () => void }[];
  onClearFilters: () => void;
  filterFields: ReactNode;
  options: JobOption[];
  children?: ReactNode;
}) {
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [optionsOpen, setOptionsOpen] = useState(false);
  const n = activeFilters.length;
  return (
    <div className="mb-4">
      <div className="flex flex-wrap gap-2">
        <label className="relative min-w-0 flex-1 basis-56">
          <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden />
          <input
            value={search}
            onChange={(e) => onSearch(e.target.value)}
            placeholder={searchLabel}
            aria-label={searchLabel}
            className="min-h-touch w-full rounded-control border border-line bg-surface ps-9 pe-9 text-sm text-ink"
          />
          {search ? (
            <button
              type="button"
              aria-label="Clear search"
              onClick={() => onSearch("")}
              className="absolute end-1 top-1/2 grid h-9 w-9 -translate-y-1/2 place-items-center rounded-control text-muted"
            >
              <X className="h-4 w-4" aria-hidden />
            </button>
          ) : null}
        </label>
        <button
          type="button"
          aria-expanded={filtersOpen}
          onClick={() => { setFiltersOpen((v) => !v); setOptionsOpen(false); }}
          className="inline-flex min-h-touch items-center gap-2 rounded-control border border-line bg-surface px-3 text-sm font-semibold"
        >
          <SlidersHorizontal className="h-4 w-4 text-brand" aria-hidden /> Filters
          {n > 0 ? (
            <span className="rounded-full bg-brand px-1.5 text-[11px] font-bold text-white">{n}</span>
          ) : null}
        </button>
        <button
          type="button"
          aria-expanded={optionsOpen}
          onClick={() => { setOptionsOpen((v) => !v); setFiltersOpen(false); }}
          className="inline-flex min-h-touch items-center gap-2 rounded-control border border-line bg-surface px-3 text-sm font-semibold"
        >
          <Ellipsis className="h-4 w-4 text-brand" aria-hidden /> Options
        </button>
      </div>
      {filtersOpen ? (
        <section aria-label={`Filters — ${job}`} className="mt-2 rounded-card border border-line bg-surface p-3">
          <h2 className="text-sm font-bold">Filters — {job}</h2>
          <p className="mt-0.5 text-xs text-muted">Only useful filters for this job. Counts and results update together.</p>
          <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{filterFields}</div>
          <div className="mt-3 flex items-center justify-end gap-3">
            <button type="button" onClick={onClearFilters} className="min-h-touch text-sm font-semibold text-brand underline">
              Clear filters
            </button>
            <button
              type="button"
              onClick={() => setFiltersOpen(false)}
              className="min-h-touch rounded-control bg-brand px-4 text-sm font-bold text-white"
            >
              Show results
            </button>
          </div>
        </section>
      ) : null}
      {optionsOpen ? (
        <section aria-label={`Options — ${job}`} className="mt-2 rounded-card border border-line bg-surface p-3">
          <h2 className="text-sm font-bold">Options — {job}</h2>
          <p className="mt-0.5 text-xs text-muted">Useful actions for this job, kept out of the cards until needed.</p>
          <div className="mt-3 grid gap-2 sm:grid-cols-2">
            {options.map((o) =>
              o.to ? (
                <Link key={o.label} to={o.to} className="rounded-control border border-line p-3 hover:bg-brand-soft/50">
                  <b className="block text-sm">{o.label}</b>
                  <span className="text-xs text-muted">{o.note}</span>
                </Link>
              ) : (
                <button key={o.label} type="button" onClick={o.onClick} className="rounded-control border border-line p-3 text-start hover:bg-brand-soft/50">
                  <b className="block text-sm">{o.label}</b>
                  <span className="text-xs text-muted">{o.note}</span>
                </button>
              ),
            )}
          </div>
        </section>
      ) : null}
      {n > 0 ? (
        <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs">
          <span className="font-semibold text-muted">Showing only:</span>
          {activeFilters.map((f) => (
            <span key={f.label} className="inline-flex items-center gap-1 rounded-full bg-brand-soft px-2 py-1 font-semibold text-brand-deep">
              {f.label}
              <button type="button" aria-label={`Remove ${f.label}`} onClick={f.onRemove} className="grid h-5 w-5 place-items-center">
                <X className="h-3 w-3" aria-hidden />
              </button>
            </span>
          ))}
          <button type="button" onClick={onClearFilters} className="min-h-touch font-semibold text-brand underline">
            Clear all
          </button>
        </div>
      ) : null}
      {children}
    </div>
  );
}

export function JobFilterSelect({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: [string, string][];
}) {
  return (
    <label className="block text-xs font-semibold text-muted">
      {label}
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="mt-1 min-h-touch w-full rounded-control border border-line bg-surface px-2 text-sm font-normal text-ink"
      >
        {options.map(([v, l]) => (
          <option key={v} value={v}>{l}</option>
        ))}
      </select>
    </label>
  );
}

export function JobFilterToggle({
  label,
  on,
  onToggle,
}: {
  label: string;
  on: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onToggle}
      className={`min-h-touch self-end rounded-control border px-3 text-sm font-semibold ${
        on ? "border-brand bg-brand-soft text-brand-deep" : "border-line bg-surface"
      }`}
    >
      {label}
    </button>
  );
}
