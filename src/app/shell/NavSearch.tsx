import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Search, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { searchNav, type NavItem } from "../nav";
import { useModalBehaviour } from "@/components/ui/dialog";
import { useLanguage } from "@/lib/i18n/language";
import { useT } from "@/lib/i18n/messages";
import { commonMessages, groupLabel, navLabel, navSearchSynonyms } from "@/lib/i18n/common";
import { Bidi, interpolateNodes } from "@/lib/i18n/bidi";

/**
 * Searchable navigation (Ctrl/Cmd+K): permission-true — only screens the
 * person may open are listed, plain synonyms included (tax → Orders &
 * payments, riders → Delivery). Keyboard-complete: type to filter,
 * ↑/↓ to move, Enter to go, Escape to close. Navigation goes through
 * the router, so unsaved-changes blockers still intercept.
 */
export function NavSearch({
  open,
  onClose,
  items,
  attemptItems,
}: {
  open: boolean;
  onClose: () => void;
  /** Ordinary (entitlement-true) list shown before typing. */
  items: NavItem[];
  /** J-06 attempt-by-name list: typed search also finds not-included
   *  features; their pages explain and route to Plan & bills. */
  attemptItems?: NavItem[];
}) {
  const { lang } = useLanguage();
  const t = useT(commonMessages);
  const navigate = useNavigate();
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const panelRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const localise = (list: NavItem[]) =>
    list.map((i) => ({
      ...i,
      label: navLabel(lang, i.label),
      group: i.group ? groupLabel(lang, i.group) : i.group,
      // Match the label/group in English AND Urdu, either interface.
      synonyms: [...(i.synonyms ?? []), ...navSearchSynonyms(i.label, i.group)],
    }));
  const results = searchNav(localise(query.trim() ? (attemptItems ?? items) : items), query);

  useModalBehaviour(open, onClose, panelRef);

  useEffect(() => {
    if (open) {
      setQuery("");
      setActive(0);
      // Focus after the modal behaviour's own focus handling.
      const t = window.setTimeout(() => inputRef.current?.focus(), 0);
      return () => window.clearTimeout(t);
    }
  }, [open ]);

  useEffect(() => {
    setActive((a) => Math.min(a, Math.max(0, results.length - 1)));
  }, [results.length]);

  if (!open) return null;

  const go = (item: NavItem | undefined) => {
    if (!item) return;
    onClose();
    navigate(item.to);
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-start justify-center px-3 pt-[10vh]">
      <button
        type="button"
        aria-label={t("shell.closeSearch")}
        tabIndex={-1}
        onClick={onClose}
        className="absolute inset-0 cursor-default bg-ink/40"
      />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={t("shell.findScreen")}
        tabIndex={-1}
        className="relative w-full max-w-md rounded-card border border-line bg-surface shadow-pop outline-none"
      >
        <div className="flex items-center gap-2 border-b border-line px-3">
          <Search className="h-5 w-5 shrink-0 text-muted" aria-hidden />
          <input
            ref={inputRef}
            type="search"
            inputMode="search"
            autoComplete="off"
            aria-label={t("shell.findScreen")}
            role="combobox"
            aria-expanded={results.length > 0}
            aria-controls="nav-search-results"
            aria-activedescendant={results[active] ? `nav-search-${results[active].to}` : undefined}
            placeholder={t("shell.findScreenHintLong")}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActive(0);
            }}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setActive((a) => Math.min(a + 1, results.length - 1));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setActive((a) => Math.max(a - 1, 0));
              } else if (e.key === "Enter") {
                e.preventDefault();
                go(results[active]);
              } else if (e.key === "Escape") {
                e.preventDefault();
                onClose();
              }
            }}
            className="min-h-touch w-full min-w-0 bg-transparent text-base text-ink outline-none placeholder:text-muted"
          />
          <button
            type="button"
            aria-label={t("shell.closeSearch")}
            onClick={onClose}
            className="flex min-h-touch min-w-touch shrink-0 items-center justify-center rounded-control text-muted hover:bg-brand-soft"
          >
            <X className="h-5 w-5" aria-hidden />
          </button>
        </div>
        {results.length === 0 ? (
          <p className="px-4 py-4 text-sm text-muted" role="status">
            {interpolateNodes(t("shell.noScreenMatchesHint"), { query: <Bidi>{query}</Bidi> })}
          </p>
        ) : (
          <ul id="nav-search-results" role="listbox" aria-label={t("shell.screens")} className="max-h-[50vh] overflow-y-auto p-1.5">
            {results.map((item, idx) => (
              <li key={item.to} role="option" id={`nav-search-${item.to}`} aria-selected={idx === active}>
                <button
                  type="button"
                  tabIndex={-1}
                  onMouseEnter={() => setActive(idx)}
                  onClick={() => go(item)}
                  className={cn(
                    "flex min-h-touch w-full items-center gap-2.5 rounded-control px-3 text-start text-sm",
                    idx === active ? "bg-brand-soft font-semibold text-brand-deep" : "text-ink",
                  )}
                >
                  <item.icon className="h-5 w-5 shrink-0" aria-hidden />
                  <span className="min-w-0 flex-1 truncate">{item.label}</span>
                  {item.group ? <span className="shrink-0 text-xs text-muted">{item.group}</span> : null}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
