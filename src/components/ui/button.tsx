import { forwardRef, type ButtonHTMLAttributes } from "react";
import { cn } from "@/lib/utils";

/** shadcn/ui-style Button (vendored primitive, Dastarkhwan tokens).
 *  Saffron variant uses DARK text on saffron (6.05:1) — never white on saffron.
 *  Brand/danger variants use the on-* tokens (auto black/white by contrast)
 *  so they stay readable in dark mode and with a light custom app colour. */
type Variant = "primary" | "deep" | "accent" | "outline" | "ghost" | "destructive";
type Size = "default" | "lg" | "sm" | "icon" | "compact";

const variants: Record<Variant, string> = {
  primary: "bg-brand text-on-brand hover:bg-brand-deep hover:text-on-brand-deep",
  deep: "bg-brand-deep text-on-brand-deep hover:bg-brand hover:text-on-brand",
  accent: "bg-accent text-accent-foreground hover:brightness-95 font-semibold",
  outline: "border border-strong bg-surface text-ink hover:bg-brand-soft",
  ghost: "text-ink hover:bg-brand-soft",
  destructive: "bg-danger text-on-danger hover:brightness-110",
};
const sizes: Record<Size, string> = {
  default: "min-h-touch gap-2 px-4 text-[15px]",
  lg: "min-h-touchlg gap-2 px-6 text-base",
  sm: "min-h-touch min-w-touch gap-2 px-3 text-sm",
  icon: "min-h-touch min-w-touch gap-2 p-0",
  // Phone-compact action (owner 2026-12-15: Menu Builder Add/Delete/
  // group buttons too big on small screens): 40px tall, tight padding,
  // 13px text so a row of actions fits 360px without wrapping; from sm
  // up it is the normal large button again.
  compact: "min-h-[40px] gap-1 px-2.5 text-[13px] sm:min-h-touchlg sm:gap-2 sm:px-5 sm:text-[15px]",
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
        "inline-flex items-center justify-center rounded-control font-semibold transition active:scale-[.985]",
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
