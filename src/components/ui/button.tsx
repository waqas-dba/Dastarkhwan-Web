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
  // §16/§17 density standard (2026-12-16): 44px touch target on phone,
  // compact 40px on desktop. One size scale for the whole app.
  default: "min-h-touch gap-2 px-4 text-[15px] sm:min-h-10 sm:px-3.5",
  lg: "min-h-touch gap-2 px-6 text-base sm:min-h-touch sm:px-5 sm:text-[15px]",
  sm: "min-h-touch min-w-touch gap-2 px-3 text-sm sm:min-h-9 sm:min-w-9",
  icon: "min-h-touch min-w-touch gap-2 p-0 sm:min-h-10 sm:min-w-10",
  // Compact action row (Menu Builder Add/Delete/group): tight padding and
  // 13px text so a row fits 360px, still a 44px touch target on phone;
  // 40px on desktop like the default size.
  compact: "min-h-touch gap-1 px-2.5 text-[13px] sm:min-h-10 sm:gap-1.5 sm:px-3 sm:text-sm",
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
