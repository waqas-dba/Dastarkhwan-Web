import {
  Children,
  Fragment,
  forwardRef,
  isValidElement,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactElement,
  type ReactNode,
} from "react";
import {
  BookOpen,
  CalendarDays,
  Check,
  ChevronDown,
  CircleDollarSign,
  ClipboardList,
  Clock,
  Globe,
  Layers,
  ListFilter,
  MapPin,
  ReceiptText,
  Search,
  Store,
  Tag,
  Truck,
  Users,
  Wallet,
  X,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * ONE consistent dropdown (owner approved 2027-01-01, prototype
 * prototype-dropdown-consistent.html + the open-list/search redesign
 * in prototype-foods-branch-arranged.html). Every dropdown in tenant,
 * platform and storefront shares this anatomy:
 *
 *   Trigger: meaning icon · FULL value (grows/wraps, never cut off) ·
 *   chevron. 40px desktop, 44px tablet/phone.
 *   Open list: search ALWAYS on top (live filter, clear ×, plain
 *   "No match", ↑ ↓ Enter Esc, 16px input so phones never zoom),
 *   rows icon + full name (+ small second line) + selected check on a
 *   green tint, hover warm tint, 40/44px rows, list scrolls inside
 *   itself only.
 *
 * Native <select> cannot render this list, so this is a custom
 * combobox: trigger role=combobox + aria-haspopup=listbox +
 * aria-expanded, search input owns focus while open with
 * aria-activedescendant naming the highlighted role=option row,
 * Escape/outside-click close and focus returns to the trigger.
 * The accessible name stays the field name (aria-label prop or the
 * visible <label for> text); the selected value is the description.
 * One meaning, one icon everywhere (inferDropdownIcon).
 *
 * The panel is position:fixed, measured from the trigger, so tables,
 * dialogs and cards can never clip it; it flips above the trigger
 * when there is not enough room below and clamps inside the viewport.
 */

export interface DropdownOption {
  value: string;
  label?: string;
  /** Small second line, e.g. branch city/area or menu live state. */
  sub?: string;
  disabled?: boolean;
  icon?: LucideIcon;
  /** Divider line above this row (e.g. after "All branches"). */
  dividerBefore?: boolean;
}

/** One meaning, one icon: infer from the field name so every one of
 *  the ~93 shared-Select call sites inherits the right icon without
 *  each site re-deciding. Explicit `icon` prop always wins. */
export function inferDropdownIcon(hint: string): LucideIcon {
  const h = hint.toLowerCase();
  if (/\bbranch|city|location|area|zone|address\b/.test(h)) return MapPin;
  if (/\bmenu|food|group|category|section\b/.test(h)) return BookOpen;
  if (/\bshop|store|business|tenant\b/.test(h)) return Store;
  if (/\bplan|subscription|package\b/.test(h)) return Layers;
  if (/\bcycle|billing|invoice|bill\b/.test(h)) return ReceiptText;
  if (/\brole|team|employee|staff|member|waiter|cashier|manager|user|account\b/.test(h)) return Users;
  if (/\border|status|queue|step\b/.test(h)) return ClipboardList;
  if (/\bpayment|method|pay|cash|wallet|price|currency|discount|amount\b/.test(h)) return Wallet;
  if (/\bchannel|delivery|pickup|dine\b/.test(h)) return Truck;
  if (/\bdate|day|month|year|period|preset\b/.test(h)) return CalendarDays;
  if (/\btime|hour|timezone|clock\b/.test(h)) return Clock;
  if (/\blanguage|country|region|province\b/.test(h)) return Globe;
  if (/\btag|deal|offer|type|kind\b/.test(h)) return Tag;
  if (/\bcommission|rate|percent\b/.test(h)) return CircleDollarSign;
  return ListFilter;
}

/** Icon for one option row: "All branches" is the globe (shared,
 *  every branch) with a divider under it; everything else carries
 *  the field's meaning icon. */
function optionIcon(option: DropdownOption, fallback: LucideIcon): LucideIcon {
  if (option.icon) return option.icon;
  if (/^all branches$/i.test((option.label ?? option.value).trim())) return Globe;
  return fallback;
}

function optionSub(option: DropdownOption): string | undefined {
  if (option.sub) return option.sub;
  if (/^all branches$/i.test((option.label ?? option.value).trim())) return "Shared menu, every branch";
  return undefined;
}

/** Flatten <option> children (arrays, fragments, conditionals, maps)
 *  into DropdownOptions so the shared Select keeps its children API.
 *  `data-sub` on an option becomes the small second line. */
export function parseOptionChildren(children: ReactNode): DropdownOption[] {
  const out: DropdownOption[] = [];
  const textOf = (node: ReactNode): string => {
    if (node == null || typeof node === "boolean") return "";
    if (typeof node === "string" || typeof node === "number") return String(node);
    if (Array.isArray(node)) return node.map(textOf).join("");
    if (isValidElement(node)) return textOf((node.props as { children?: ReactNode }).children);
    return "";
  };
  const walk = (node: ReactNode) => {
    Children.forEach(node, (child) => {
      if (child == null || typeof child === "boolean") return;
      if (Array.isArray(child)) {
        walk(child);
        return;
      }
      if (!isValidElement(child)) return;
      const el = child as ReactElement<Record<string, unknown>>;
      if (el.type === Fragment) {
        walk(el.props.children as ReactNode);
        return;
      }
      if (el.type === "option") {
        const label = textOf(el.props.children as ReactNode).replace(/\s+/g, " ").trim();
        const rawValue = el.props.value;
        out.push({
          value: rawValue == null ? label : String(rawValue),
          label,
          sub: typeof el.props["data-sub"] === "string" ? (el.props["data-sub"] as string) : undefined,
          disabled: !!el.props.disabled,
        });
        return;
      }
      // A wrapper component around options: look inside its children.
      if (el.props.children) walk(el.props.children as ReactNode);
    });
  };
  walk(children);
  // Divider under a leading "All branches" row (prototype).
  if (out.length > 1 && /^all branches$/i.test((out[0]!.label ?? out[0]!.value).trim()) && !out[1]!.dividerBefore) {
    out[1] = { ...out[1]!, dividerBefore: true };
  }
  return out;
}

/* One open dropdown at a time app-wide (same registry pattern as the
 * help popover), so two panels never stack over each other. */
let openDropdownId: string | null = null;
const dropdownListeners = new Set<() => void>();
function setOpenDropdownId(id: string | null) {
  if (openDropdownId === id) return;
  openDropdownId = id;
  dropdownListeners.forEach((fn) => fn());
}
function subscribeDropdown(fn: () => void) {
  dropdownListeners.add(fn);
  return () => {
    dropdownListeners.delete(fn);
  };
}

export interface DropdownProps {
  id?: string;
  /** Field name for the accessible name + search label. Falls back
   *  to the visible <label for={id}> text, then to the value. */
  ariaLabel?: string;
  value: string;
  options: DropdownOption[];
  onChange: (value: string) => void;
  disabled?: boolean;
  /** Shown muted when no option matches the value. */
  placeholder?: string;
  icon?: LucideIcon;
  /** Width/layout classes for the root (w-auto, sm:w-48, max-w-72…). */
  className?: string;
  name?: string;
  required?: boolean;
  invalid?: boolean;
  describedBy?: string;
  emptyText?: string;
  autoComplete?: string;
  autoFocus?: boolean;
  title?: string;
  /** Value written to the trigger's `value` attribute. Defaults to
   *  the option value; SearchableSelect passes the selected label
   *  (its old input value was the label text). */
  triggerValue?: string;
  onBlur?: () => void;
  onFocus?: () => void;
  /** Long lists (hundreds of branches, Prices easy 2027-01-02):
   *  render at most this many matching rows and end the list with
   *  "Showing N of M {moreNoun} — type to narrow". Search still
   *  matches the full list; nothing is hidden silently. */
  maxShown?: number;
  moreNoun?: string;
}

export const Dropdown = forwardRef<HTMLButtonElement, DropdownProps>(function Dropdown(
  {
    id: idProp,
    ariaLabel,
    value,
    options: rawOptions,
    onChange,
    disabled = false,
    placeholder,
    icon,
    className,
    name,
    required,
    invalid,
    describedBy,
    emptyText = "No match",
    autoComplete,
    autoFocus,
    title,
    triggerValue,
    onBlur,
    onFocus,
    maxShown,
    moreNoun = "choices",
  },
  ref,
) {
  // Value-only options (SearchableSelect cities) label themselves.
  const options = useMemo(
    () => rawOptions.map((o) => (o.label ? o : { ...o, label: o.value })),
    [rawOptions],
  );
  const autoId = useId().replace(/[^a-zA-Z0-9]/g, "");
  const id = idProp ?? `dropdown-${autoId}`;
  const listId = `${id}-listbox`;
  const valueId = `${id}-value`;
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(-1);
  const [labelText, setLabelText] = useState<string | null>(null);
  const [panelStyle, setPanelStyle] = useState<React.CSSProperties>({});

  const open = useSyncExternalStore(
    subscribeDropdown,
    () => openDropdownId === id,
    () => false,
  );

  const selected = options.find((o) => o.value === value) ?? null;
  const fieldName = ariaLabel ?? labelText ?? undefined;
  const Icon = icon ?? inferDropdownIcon(`${fieldName ?? ""} ${id} ${placeholder ?? ""}`);
  const TriggerIcon = selected ? optionIcon(selected, Icon) : Icon;

  // Accessible name = the visible label's words (label-above variant),
  // without the "(optional)"/"(needed)" suffix Field appends.
  useLayoutEffect(() => {
    if (ariaLabel) return;
    const label = document.querySelector<HTMLLabelElement>(`label[for="${CSS.escape(id)}"]`);
    const text = label?.textContent?.replace(/\s+/g, " ").trim().replace(/\s*\((optional|needed)\)$/i, "");
    if (text) setLabelText(text);
  }, [ariaLabel, id]);

  const matched = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter(
      (o) =>
        (o.label ?? o.value).toLowerCase().includes(q) ||
        (optionSub(o) ?? "").toLowerCase().includes(q),
    );
  }, [options, query]);
  // Capped rendering for very long lists; `matched` stays the full
  // truth for the "Showing N of M" footer.
  const filtered = useMemo(
    () => (maxShown != null && matched.length > maxShown ? matched.slice(0, maxShown) : matched),
    [matched, maxShown],
  );

  const place = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const width = Math.min(Math.max(rect.width, 220), vw - 16);
    const left = Math.max(8, Math.min(rect.left, vw - width - 8));
    const estHeight = Math.min(320, 52 + Math.max(filtered.length, 1) * 44 + 12);
    const below = vh - rect.bottom - 6;
    const above = rect.top - 6;
    if (below >= Math.min(estHeight, 180) || below >= above) {
      setPanelStyle({ left, top: rect.bottom + 6, width, maxHeight: Math.max(160, below - 8) });
    } else {
      setPanelStyle({
        left,
        bottom: vh - rect.top + 6,
        width,
        maxHeight: Math.max(160, above - 8),
      });
    }
  }, [filtered.length]);

  const close = useCallback(
    (restoreFocus: boolean) => {
      setOpenDropdownId(null);
      setQuery("");
      setActive(-1);
      if (restoreFocus) triggerRef.current?.focus();
    },
    [],
  );

  const openPanel = useCallback(
    (seedQuery = "") => {
      if (disabled) return;
      setQuery(seedQuery);
      const selIndex = options.findIndex((o) => o.value === value && !o.disabled);
      const firstEnabled = options.findIndex((o) => !o.disabled);
      const wanted = seedQuery ? 0 : selIndex >= 0 ? selIndex : firstEnabled;
      // A capped list cannot highlight a row it does not render.
      setActive(maxShown != null && wanted >= maxShown ? firstEnabled : wanted);
      setOpenDropdownId(id);
    },
    [disabled, id, options, value, maxShown],
  );

  // Place + focus search when opening; keep placed on scroll/resize.
  useEffect(() => {
    if (!open) return;
    place();
    searchRef.current?.focus({ preventScroll: true });
    const raf = requestAnimationFrame(() => place());
    const onReposition = () => place();
    window.addEventListener("resize", onReposition);
    window.addEventListener("scroll", onReposition, true);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", onReposition);
      window.removeEventListener("scroll", onReposition, true);
    };
  }, [open, place]);

  // Outside pointer dismiss (never steals the tapped target's focus).
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (rootRef.current?.contains(e.target as Node)) return;
      close(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open, close]);

  // Compatibility: a native `change` event dispatched on the
  // trigger (form tooling / tests that drove the old <select>)
  // still picks that value. Real users never fire it — the button
  // has no native change — so this cannot double-fire.
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const optionsRef = useRef(options);
  optionsRef.current = options;
  useEffect(() => {
    const el = triggerRef.current;
    if (!el) return;
    const handler = () => {
      const next = (el as unknown as { value?: string }).value;
      if (typeof next === "string" && optionsRef.current.some((o) => o.value === next))
        onChangeRef.current(next);
    };
    el.addEventListener("change", handler);
    return () => el.removeEventListener("change", handler);
  }, []);

  // Unmounting while open must not strand the registry.
  useEffect(
    () => () => {
      if (openDropdownId === id) setOpenDropdownId(null);
    },
    [id],
  );

  // Keep the highlighted row visible while arrowing.
  useEffect(() => {
    if (!open || active < 0) return;
    const rows = listRef.current?.querySelectorAll<HTMLElement>('[role="option"]');
    rows?.[active]?.scrollIntoView?.({ block: "nearest" });
  }, [open, active, filtered]);

  const pick = (option: DropdownOption) => {
    if (option.disabled) return;
    onChange(option.value);
    close(true);
  };

  const stepEnabled = (from: number, dir: 1 | -1): number => {
    if (filtered.length === 0) return -1;
    for (let n = 1; n <= filtered.length; n++) {
      const i = (((from + dir * n) % filtered.length) + filtered.length) % filtered.length;
      if (!filtered[i]?.disabled) return i;
    }
    return -1;
  };

  const onTriggerKeyDown = (e: React.KeyboardEvent) => {
    if (disabled) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp" || e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      if (open) close(true);
      else openPanel();
    } else if (e.key === "Escape" && open) {
      e.preventDefault();
      close(true);
    } else if (e.key.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey) {
      // Typeahead: typing on the closed trigger opens with the
      // search already seeded (the old searchable-input journey).
      e.preventDefault();
      openPanel(e.key);
    }
  };

  const onSearchKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const next = stepEnabled(active, e.key === "ArrowDown" ? 1 : -1);
      if (next >= 0) setActive(next);
    } else if (e.key === "Enter") {
      e.preventDefault();
      const option = filtered[active] ?? filtered.find((o) => !o.disabled);
      if (option) pick(option);
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close(true);
    } else if (e.key === "Tab") {
      close(false);
    } else if (e.key === "Home" || e.key === "End") {
      e.preventDefault();
      const idx =
        e.key === "Home"
          ? filtered.findIndex((o) => !o.disabled)
          : stepEnabled(0, -1);
      if (idx >= 0) setActive(idx);
    }
  };

  const described = [valueId, describedBy].filter(Boolean).join(" ");

  return (
    <div ref={rootRef} className={cn("relative min-w-0", className)} data-dropdown>
      {name ? <input type="hidden" name={name} value={value} /> : null}
      <button
        ref={(el) => {
          triggerRef.current = el;
          if (typeof ref === "function") ref(el);
          else if (ref) (ref as React.MutableRefObject<HTMLButtonElement | null>).current = el;
        }}
        type="button"
        id={id}
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        aria-label={fieldName}
        aria-describedby={described}
        aria-required={required || undefined}
        aria-invalid={invalid || undefined}
        disabled={disabled}
        // Caller-requested only (form first field), never default.
        // eslint-disable-next-line jsx-a11y/no-autofocus
        autoFocus={autoFocus}
        title={title}
        value={triggerValue ?? value}
        onClick={() => (open ? close(true) : openPanel())}
        onKeyDown={onTriggerKeyDown}
        onBlur={onBlur}
        onFocus={onFocus}
        className={cn(
          "flex min-h-[44px] w-full items-center gap-2 rounded-control border bg-surface px-2.5 py-2 text-start text-ink",
          "transition-colors hover:border-brand/60 disabled:cursor-not-allowed disabled:bg-warm disabled:opacity-70",
          "lg:min-h-[40px]",
          open ? "border-brand shadow-[0_0_0_3px_rgb(var(--color-brand)/.2)]" : "border-strong/50",
          invalid && "border-danger",
        )}
      >
        <TriggerIcon className="h-[18px] w-[18px] shrink-0 text-brand" aria-hidden />
        <span
          id={valueId}
          className={cn(
            "min-w-0 flex-1 text-[14.5px] font-semibold leading-snug [overflow-wrap:anywhere]",
            !selected && "font-medium text-muted",
          )}
        >
          {selected ? selected.label : (placeholder ?? "Choose")}
        </span>
        <ChevronDown
          className={cn("h-4 w-4 shrink-0 text-muted transition-transform", open && "rotate-180")}
          aria-hidden
        />
      </button>
      <p role="status" className="sr-only">
        {open && !disabled
          ? matched.length === 0
            ? "No choices match your search"
            : matched.length > filtered.length
              ? `Showing ${filtered.length} of ${matched.length} ${moreNoun} — type to narrow`
              : `${matched.length} ${matched.length === 1 ? "choice" : "choices"}`
          : ""}
      </p>
      {open && !disabled ? (
        <div
          style={panelStyle}
          className="fixed z-popover flex flex-col rounded-card border border-line bg-surface p-1.5 shadow-pop"
          data-dropdown-panel
        >
          <div className="mb-1.5 flex min-h-[44px] items-center gap-1.5 rounded-control border border-line bg-warm/60 ps-2.5 pe-1 text-muted focus-within:outline focus-within:outline-2 focus-within:outline-brand lg:min-h-[40px]">
            <Search className="h-[17px] w-[17px] shrink-0" aria-hidden />
            <input
              ref={searchRef}
              type="text"
              role="combobox"
              aria-expanded
              aria-controls={listId}
              aria-autocomplete="list"
              aria-activedescendant={
                active >= 0 && filtered[active] && !filtered[active].disabled
                  ? `${id}-option-${active}`
                  : undefined
              }
              aria-label={fieldName ? `Search ${fieldName}` : "Search choices"}
              placeholder="Search..."
              autoComplete={autoComplete ?? "off"}
              enterKeyHint="search"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setActive(e.target.value ? 0 : -1);
              }}
              onKeyDown={onSearchKeyDown}
              className="min-h-[42px] min-w-0 flex-1 bg-transparent text-base text-ink outline-none placeholder:text-muted lg:min-h-[38px]"
            />
            {query ? (
              <button
                type="button"
                tabIndex={-1}
                aria-label="Clear search"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  setQuery("");
                  setActive(-1);
                  searchRef.current?.focus();
                }}
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-control text-muted hover:bg-brand-soft hover:text-ink"
              >
                <X className="h-4 w-4" aria-hidden />
              </button>
            ) : null}
          </div>
          <div
            ref={listRef}
            id={listId}
            role="listbox"
            aria-label={fieldName ?? placeholder ?? "Choices"}
            className="min-h-0 overflow-y-auto overscroll-contain"
          >
            {filtered.length === 0 ? (
              <p className="px-2.5 py-3.5 text-center text-body font-medium text-muted">{emptyText}</p>
            ) : (
              filtered.map((option, i) => {
                const isSelected = option.value === value;
                const RowIcon = optionIcon(option, Icon);
                const sub = optionSub(option);
                return (
                  <Fragment key={`${option.value}-${i}`}>
                    {option.dividerBefore ? (
                      <div role="separator" aria-hidden className="mx-1 my-1.5 h-px bg-line" />
                    ) : null}
                    {/* APG combobox: focus stays in the search input and
                        the active row is named by aria-activedescendant,
                        so rows are not focusable; click is pointer path. */}
                    {/* eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/interactive-supports-focus */}
                    <div
                      id={`${id}-option-${i}`}
                      role="option"
                      aria-selected={isSelected}
                      aria-disabled={option.disabled || undefined}
                      onMouseEnter={() => {
                        if (!option.disabled) setActive(i);
                      }}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => pick(option)}
                      className={cn(
                        "flex min-h-[44px] w-full cursor-pointer items-center gap-2.5 rounded-control px-2.5 py-1.5 text-start lg:min-h-[40px]",
                        isSelected && "bg-brand-soft font-bold text-brand-deep",
                        i === active && !isSelected && "bg-warm",
                        i === active && isSelected && "bg-brand-soft",
                        option.disabled && "cursor-not-allowed opacity-50",
                      )}
                    >
                      <RowIcon className="h-[18px] w-[18px] shrink-0 text-brand" aria-hidden />
                      <span className="min-w-0 flex-1">
                        <span className="block text-[15px] leading-snug [overflow-wrap:anywhere]">
                          {option.label}
                        </span>
                        {sub ? (
                          <span className="block text-[12.5px] font-medium leading-snug text-muted [overflow-wrap:anywhere]">
                            {sub}
                          </span>
                        ) : null}
                      </span>
                      <span className="flex w-[18px] shrink-0 justify-center" aria-hidden>
                        {isSelected ? <Check className="h-4 w-4 text-brand" /> : null}
                      </span>
                    </div>
                  </Fragment>
                );
              })
            )}
          </div>
          {matched.length > filtered.length ? (
            <p className="border-t border-line px-2.5 pb-1 pt-2 text-[12px] font-semibold text-muted" data-dropdown-more>
              Showing {filtered.length} of {matched.length} {moreNoun} — type to narrow
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
});
Dropdown.displayName = "Dropdown";
