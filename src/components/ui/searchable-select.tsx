import { useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, Search } from "lucide-react";
import { cn } from "@/lib/utils";

/** §17 searchable picker: the ONE shared search-and-pick control for long
 *  lists (city, branch, team member). Short lists keep the native
 *  <Select>. The option list opens in normal flow under the field, so it
 *  can never be clipped by a dialog or popup and needs no portal/z-index
 *  juggling. Filter while typing, selected row highlighted, short
 *  no-match line, full keyboard support (arrows/Enter/Escape). */
export interface SearchableOption {
  value: string;
  label: string;
  /** Small second line, e.g. branch area / open state. */
  sub?: string;
  disabled?: boolean;
}

export function SearchableSelect({
  id,
  label,
  value,
  options,
  onChange,
  placeholder,
  disabled,
  loading,
  emptyText = "No match found.",
  listLabel,
}: {
  id: string;
  label?: string;
  value: string;
  options: SearchableOption[];
  onChange: (value: string) => void;
  placeholder: string;
  disabled?: boolean;
  loading?: boolean;
  emptyText?: string;
  listLabel?: string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [highlight, setHighlight] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const selected = options.find((o) => o.value === value) ?? null;
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter(
      (o) => o.label.toLowerCase().includes(q) || (o.sub ?? "").toLowerCase().includes(q),
    );
  }, [options, query]);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [open ]);

  const pick = (option: SearchableOption) => {
    if (option.disabled) return;
    onChange(option.value);
    setQuery("");
    setOpen(false);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!open) {
        setOpen(true);
        return;
      }
      setHighlight((h) => {
        const next = e.key === "ArrowDown" ? h + 1 : h - 1;
        return Math.max(0, Math.min(filtered.length - 1, next));
      });
    } else if (e.key === "Enter" && open) {
      e.preventDefault();
      const option = filtered[highlight];
      if (option) pick(option);
    } else if (e.key === "Escape" && open) {
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
      setQuery("");
    }
  };

  return (
    <div ref={rootRef} className="min-w-0">
      {label ? (
        <label htmlFor={id} className="mb-1 block text-[13px] font-semibold text-ink">
          {label}
        </label>
      ) : null}
      <div className="relative">
        <Search
          className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted"
          aria-hidden
        />
        <input
          ref={inputRef}
          id={id}
          role="combobox"
          aria-expanded={open}
          aria-controls={`${id}-listbox`}
          aria-autocomplete="list"
          autoComplete="off"
          disabled={disabled || loading}
          value={open ? query : (selected?.label ?? "")}
          placeholder={loading ? "Loading…" : placeholder}
          onFocus={() => {
            setQuery("");
            setHighlight(Math.max(0, options.findIndex((o) => o.value === value)));
            setOpen(true);
          }}
          onChange={(e) => {
            setQuery(e.target.value);
            setHighlight(0);
            setOpen(true);
          }}
          onKeyDown={onKeyDown}
          className={cn(
            "min-h-touch w-full rounded-control border border-strong bg-surface ps-9 pe-9 text-base text-ink placeholder:text-muted",
            "disabled:cursor-not-allowed disabled:opacity-50 sm:min-h-control sm:text-sm",
            selected && !open && "font-semibold",
          )}
        />
        <ChevronDown
          className="pointer-events-none absolute end-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted"
          aria-hidden
        />
      </div>
      {open && !disabled ? (
        <div
          id={`${id}-listbox`}
          role="listbox"
          aria-label={listLabel ?? label ?? placeholder}
          className="mt-1 max-h-52 overflow-y-auto overscroll-contain rounded-menu border border-line bg-surface p-1 shadow-pop"
        >
          {filtered.length === 0 ? (
            <p className="px-2.5 py-2 text-sm font-medium text-muted">{emptyText}</p>
          ) : (
            filtered.map((option, i) => {
              const isSelected = option.value === value;
              return (
                <button
                  key={option.value || "__empty"}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  disabled={option.disabled}
                  onMouseEnter={() => setHighlight(i)}
                  onClick={() => pick(option)}
                  className={cn(
                    "flex min-h-touch w-full items-center gap-2 rounded-option px-2.5 py-1.5 text-start sm:min-h-option",
                    isSelected && "bg-brand-soft font-bold text-brand-deep",
                    !isSelected && i === highlight && "bg-warm",
                    option.disabled && "cursor-not-allowed opacity-50",
                  )}
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm leading-tight text-ink">
                      {option.label}
                    </span>
                    {option.sub ? (
                      <span className="block truncate text-[13px] font-medium text-muted">
                        {option.sub}
                      </span>
                    ) : null}
                  </span>
                  {isSelected ? <Check className="h-4 w-4 shrink-0" aria-hidden /> : null}
                </button>
              );
            })
          )}
        </div>
      ) : null}
    </div>
  );
}
