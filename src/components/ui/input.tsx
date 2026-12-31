import { forwardRef, useId, type InputHTMLAttributes } from "react";
import { cn } from "@/lib/utils";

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

export const Select = forwardRef<HTMLSelectElement, React.SelectHTMLAttributes<HTMLSelectElement>>(
  ({ className, children, id, name, ...props }, ref) => {
    const autoId = useId();
    return (
    <select
      ref={ref}
      id={id ?? autoId}
      name={name ?? id ?? autoId}
      className={cn(
        "app-input min-h-touch w-full rounded-control border border-strong bg-surface px-3 pe-8 text-base text-ink disabled:cursor-not-allowed disabled:opacity-50 aria-[invalid=true]:border-danger lg:min-h-control lg:text-body",
        className,
      )}
      {...props}
    >
      {children}
    </select>
    );
  },
);
Select.displayName = "Select";
