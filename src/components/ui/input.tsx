import { forwardRef, useId, useMemo, useRef, type InputHTMLAttributes } from "react";
import { cn } from "@/lib/utils";
import { Dropdown, parseOptionChildren } from "./dropdown";

/** Input borders use the strong token (≥3:1 on white) so the control is
 *  identifiable without relying on the label alone (WCAG 1.4.11, package §13). */
export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(
  ({ className, id, name, ...props }, ref) => {
    const autoId = useId();
    return (
    <input
      ref={ref}
      id={id ?? autoId}
      name={name ?? id ?? autoId}
      className={cn(
        "app-input min-h-touch w-full rounded-control border border-strong bg-surface px-3 text-base text-ink lg:min-h-control lg:text-body",
        "placeholder:text-muted disabled:cursor-not-allowed disabled:opacity-50 aria-[invalid=true]:border-danger",
        className,
      )}
      {...props}
    />
    );
  },
);
Input.displayName = "Input";

export const Textarea = forwardRef<
  HTMLTextAreaElement,
  React.TextareaHTMLAttributes<HTMLTextAreaElement>
>(({ className, id, name, ...props }, ref) => {
  const autoId = useId();
  return (
  <textarea
    ref={ref}
    id={id ?? autoId}
    name={name ?? id ?? autoId}
    className={cn(
      "app-input min-h-16 w-full rounded-control border border-strong bg-surface px-3 py-2 text-base text-ink placeholder:text-muted disabled:cursor-not-allowed disabled:opacity-50 aria-[invalid=true]:border-danger lg:text-body",
      className,
    )}
    {...props}
  />
  );
});
Textarea.displayName = "Textarea";

/**
 * Shared Select (owner approved 2027-01-01): the ONE consistent
 * dropdown — icon + full value + chevron trigger, open list with
 * search always on top (see dropdown.tsx). Native <select> cannot
 * render that list, so this keeps the exact call-site API
 * (<option> children, value, onChange event with target.value,
 * id/label association, disabled, required, aria-*) on top of the
 * custom combobox. All ~93 usages inherit the anatomy and the
 * meaning icon; no call site re-decides.
 */
export interface SelectProps
  extends Omit<React.SelectHTMLAttributes<HTMLSelectElement>, "onChange" | "value" | "defaultValue"> {
  value?: string | number;
  defaultValue?: string | number;
  onChange?: (e: React.ChangeEvent<HTMLSelectElement>) => void;
}

export const Select = forwardRef<HTMLButtonElement, SelectProps>(
  ({ className, children, id, name, value, defaultValue, onChange, disabled, required, autoFocus, title, onBlur, onFocus, ...props }, ref) => {
    const autoId = useId();
    const fieldId = id ?? autoId;
    const options = useMemo(() => parseOptionChildren(children), [children]);
    const current = value != null ? String(value) : defaultValue != null ? String(defaultValue) : (options[0]?.value ?? "");
    const triggerRef = useRef<HTMLButtonElement | null>(null);
    const onChangeRef = useRef(onChange);
    onChangeRef.current = onChange;

    const emitChange = (next: string) => {
      const target = { value: next, name: name ?? fieldId, id: fieldId } as unknown as HTMLSelectElement;
      onChangeRef.current?.({
        target,
        currentTarget: target,
      } as React.ChangeEvent<HTMLSelectElement>);
    };

    return (
      <Dropdown
        ref={(el) => {
          triggerRef.current = el;
          if (typeof ref === "function") ref(el);
          else if (ref) (ref as React.MutableRefObject<HTMLButtonElement | null>).current = el;
        }}
        id={fieldId}
        name={name ?? fieldId}
        ariaLabel={props["aria-label"]}
        value={current}
        options={options}
        onChange={emitChange}
        disabled={disabled}
        required={required}
        invalid={props["aria-invalid"] === true || props["aria-invalid"] === "true"}
        describedBy={props["aria-describedby"]}
        autoFocus={autoFocus}
        title={title}
        onBlur={onBlur as (() => void) | undefined}
        onFocus={onFocus as (() => void) | undefined}
        className={cn(/(^|\s)w-/.test(className ?? "") ? undefined : "w-full", className)}
      />
    );
  },
);
Select.displayName = "Select";
