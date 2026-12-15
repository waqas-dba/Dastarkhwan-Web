import { forwardRef, type ButtonHTMLAttributes } from "react";
import { cn } from "@/lib/utils";

/** shadcn/ui-style Button (vendored primitive, Dastarkhwan tokens).
 *  Saffron variant uses DARK text on saffron (6.05:1) — never white on saffron.
 *  Brand/danger variants use the on-* tokens (auto black/white by contrast)
 *  so they stay readable in dark mode and with a light custom app colour. */
type Variant = "primary" | "deep" | "accent" | "outline" | "ghost" | "destructive";
type Size = "default" | "lg" | "sm" | "icon";

const variants: Record<Variant, string> = {
  primary: "bg-brand text-on-brand hover:bg-brand-deep hover:text-on-brand-deep",
  deep: "bg-brand-deep text-on-brand-deep hover:bg-brand hover:text-on-brand",
  accent: "bg-accent text-accent-foreground hover:brightness-95 font-semibold",
  outline: "border border-strong bg-surface text-ink hover:bg-brand-soft",
  ghost: "text-ink hover:bg-brand-soft",
  destructive: "bg-danger text-on-danger hover:brightness-110",
};
const sizes: Record<Size, string> = {
  default: "min-h-touch px-4 text-[15px]",
  lg: "min-h-touchlg px-6 text-base",
  sm: "min-h-touch min-w-touch px-3 text-sm",
  icon: "min-h-touch min-w-touch p-0",
};

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant = "primary", size = "default", type = "button", ...props }, ref) => (
    <button
      ref={ref}
      type={type}
      className={cn(
        "inline-flex items-center justify-center gap-2 rounded-control font-semibold transition active:scale-[.985]",
        "disabled:pointer-events-none disabled:opacity-50",
        variants[variant],
        sizes[size],
        className,
      )}
      {...props}
    />
  ),
);
Button.displayName = "Button";
