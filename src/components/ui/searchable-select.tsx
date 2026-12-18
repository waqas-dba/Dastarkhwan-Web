import { useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, Search } from "lucide-react";
import { cn } from "@/lib/utils";

/** §17 searchable picker: the ONE shared search-and-pick control for long
 *  lists (city, branch, team member). Short lists keep the native
 *  <Select>. The option list opens in normal flow under the field, so it
 *  can never be clipped by a dialog or popup and needs no portal/z-index
 *  juggling. Filter while typing, selected row highlighted, short
 *  no-match line, full keyboard support (arrows/Enter/Escape).
 *  ARIA (UX-023, APG combobox + listbox popup): focus stays in the
 *  input; the highlighted option is exposed via aria-activedescendant
 *  and options are non-focusable role=option rows (never buttons, so
 *  they cannot enter the Tab order or be announced as buttons).
 *  Density: 44px targets <=1023px, compact at lg+ (UX-021). */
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
  autoComplete = "off",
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
  /** Q-13e (L9-17): city pickers pass address-level2 so autofill helps. */
  autoComplete?: string;
}) {
  const [open, setOpen] = useState(false);
  // Q-13a (L9-08): null = not typing yet — the selected label stays
  // visible on focus until the first keystroke replaces it.
  const [query, setQuery] = useState<string | null>(null);
  const [highlight, setHighlight] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const selected = options.find((o) => o.value === value) ?? null;
  const filtered = useMemo(() => {
    const q = (query ?? "").trim().toLowerCase();
    if (!q) return options;
    return options.filter(
      (o) => o.label.toLowerCase().includes(q) || (o.sub ?? "").toLowerCase().includes(q),
    );
  }, [options, query]);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) {
        setOpen(false);
        // Q-13 review fix: abandon the typed filter like Escape/Tab
        // do — the field must show the selected label again, not a
        // stale half-typed query the customer never picked.
        setQuery(null);
      }
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [open ]);

  const optionId = (index: number) => `${id}-option-${index}`;
  /** First enabled index stepping from `from` in `dir`, wrapping; -1 if none. */
  const stepEnabled = (from: number, dir: 1 | -1): number => {
    if (filtered.length === 0) return -1;
    for (let n = 1; n <= filtered.length; n++) {
      const i = (((from + dir * n) % filtered.length) + filtered.length) % filtered.length;
      if (!filtered[i]?.disabled) return i;
    }
    return -1;
  };
  const firstEnabled = () => filtered.findIndex((o) => !o.disabled);

  // Keep the highlighted row visible while arrowing through a long list.
  useEffect(() => {
    if (!open || highlight < 0) return;
    const rows = listRef.current?.querySelectorAll<HTMLElement>('[role="option"]');
    rows?.[highlight]?.scrollIntoView?.({ block: "nearest" });
  }, [open, highlight]);

  // Typing can shrink the list under the highlight or land it on a
  // disabled row: re-anchor to the first enabled option.
  useEffect(() => {
    if (!open) return;
    if (highlight >= filtered.length || filtered[highlight]?.disabled) {
      setHighlight(filtered.findIndex((o) => !o.disabled));
    }
  }, [open, filtered, highlight]);

  const pick = (option: SearchableOption) => {
    if (option.disabled) return;
    onChange(option.value);
    setQuery(null);
    setOpen(false);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!open) {
        setOpen(true);
        setHighlight(firstEnabled());
        return;
      }
      const next = stepEnabled(highlight, e.key === "ArrowDown" ? 1 : -1);
      if (next >= 0) setHighlight(next);
    } else if (e.key === "Enter" && open) {
      e.preventDefault();
      const option = filtered[highlight];
      if (option) pick(option);
    } else if (e.key === "Escape" && open) {
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
      setQuery(null);
    } else if (e.key === "Tab" && open) {
      // Focus is leaving the combobox: close, never strand an open
      // listbox behind the next field.
      setOpen(false);
      setQuery(null);
    } else if ((e.key === "Home" || e.key === "End") && open) {
      e.preventDefault();
      const idx = e.key === "Home" ? firstEnabled() : stepEnabled(0, -1);
      if (idx >= 0) setHighlight(idx);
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
          aria-activedescendant={
            open && highlight >= 0 && filtered[highlight] && !filtered[highlight].disabled
              ? optionId(highlight)
              : undefined
          }
          autoComplete={autoComplete}
          enterKeyHint="search"
          disabled={disabled || loading}
          value={query ?? (selected?.label ?? "")}
          placeholder={loading ? "Loading…" : placeholder}
          onFocus={(e) => {
            // Keep the selected text visible (and selected, so typing
            // replaces it) instead of blanking the field on focus.
            e.currentTarget.select();
            const selectedIndex = options.findIndex((o) => o.value === value && !o.disabled);
            setHighlight(
              selectedIndex >= 0 ? selectedIndex : options.findIndex((o) => !o.disabled),
            );
            setOpen(true);
          }}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
            // Highlight is recomputed against the new filter below via
            // the effect on `filtered`; start from the top meanwhile.
            setHighlight(0);
          }}
          onKeyDown={onKeyDown}
          className={cn(
            "min-h-touch w-full rounded-control border border-strong bg-surface ps-9 pe-9 text-base text-ink placeholder:text-muted",
            "disabled:cursor-not-allowed disabled:opacity-50 lg:min-h-control lg:text-sm",
            selected && !open && "font-semibold",
          )}
        />
        <ChevronDown
          className="pointer-events-none absolute end-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted"
          aria-hidden
        />
      </div>
      {/* Q-13a: polite result count — SR users hear how many match. */}
      <p role="status" className="sr-only">
        {open && !disabled
          ? filtered.length === 0
            ? emptyText
            : `${filtered.length} ${filtered.length === 1 ? "choice" : "choices"}`
          : ""}
      </p>
      {open && !disabled ? (
        <div
          ref={listRef}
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
                // APG combobox: focus stays in the input and the active
                // option is named by aria-activedescendant, so option
                // rows are deliberately not focusable / keyboard targets;
                // the click handler is the pointer path only.
                // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/interactive-supports-focus
                <div
                  key={option.value || "__empty"}
                  id={optionId(i)}
                  role="option"
                  aria-selected={isSelected}
                  aria-disabled={option.disabled || undefined}
                  onMouseEnter={() => {
                    if (!option.disabled) setHighlight(i);
                  }}
                  // mousedown preventDefault keeps focus in the input
                  // (APG combobox); the click that follows picks.
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => pick(option)}
                  className={cn(
                    "flex min-h-touch w-full cursor-pointer items-center gap-2 rounded-option px-2.5 py-1.5 text-start lg:min-h-option",
                    isSelected && "bg-brand-soft font-bold text-brand-deep",
                    i === highlight && "bg-warm",
                    isSelected && i === highlight && "bg-brand-soft",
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
                </div>
              );
            })
          )}
        </div>
      ) : null}
    </div>
  );
}
