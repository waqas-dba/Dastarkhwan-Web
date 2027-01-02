import type { LucideIcon } from "lucide-react";
import { Dropdown, type DropdownOption } from "./dropdown";

/** Searchable picker (owner approved 2027-01-01): the ONE consistent
 *  dropdown (dropdown.tsx) with a label above — icon + full value +
 *  chevron trigger, open list with search always on top, selected
 *  check, full names wrap. Used for long lists (city, branch, team
 *  member) and the storefront city/branch gate: visual anatomy only
 *  changed there, the mandatory flow (city clears branch, Continue
 *  is the only way in) is the caller's and is untouched.
 *  The trigger carries the selected LABEL as its value (the old
 *  combobox input showed the label text), so value assertions and
 *  autofill on the search input keep working. */
export interface SearchableOption {
  value: string;
  label?: string;
  /** Small second line, e.g. branch area / open state. */
  sub?: string;
  disabled?: boolean;
  icon?: LucideIcon;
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
  emptyText = "No match",
  listLabel,
  autoComplete = "off",
  icon,
  maxShown,
  moreNoun,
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
  /** City pickers pass address-level2 so autofill helps (on search). */
  autoComplete?: string;
  icon?: LucideIcon;
  /** Cap rendered rows (hundreds of branches) + "Showing N of M"
   *  footer; search still matches the full list. */
  maxShown?: number;
  moreNoun?: string;
}) {
  const selected = options.find((o) => o.value === value) ?? null;
  const dropdownOptions: DropdownOption[] = options.map((o) => ({ ...o }));
  return (
    <div className="min-w-0">
      {label ? (
        <label htmlFor={id} className="mb-1 block text-label text-ink">
          {label}
        </label>
      ) : null}
      <Dropdown
        id={id}
        ariaLabel={label ?? listLabel}
        value={value}
        options={dropdownOptions}
        onChange={onChange}
        disabled={disabled || loading}
        placeholder={loading ? "Loading…" : placeholder}
        emptyText={emptyText}
        autoComplete={autoComplete}
        icon={icon}
        maxShown={maxShown}
        moreNoun={moreNoun}
        triggerValue={selected?.label ?? ""}
        className="w-full"
      />
    </div>
  );
}
