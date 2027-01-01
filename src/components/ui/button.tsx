import { forwardRef, type ButtonHTMLAttributes } from "react";
import { cn } from "@/lib/utils";

/** shadcn/ui-style Button (vendored primitive, Dastarkhwan tokens).
 *  Saffron variant uses DARK text on saffron (6.05:1) — never white on saffron.
 *  Brand/danger variants use the on-* tokens (auto black/white by contrast)
 *  so they stay readable in dark mode and with a light custom app colour. */
type Variant = "primary" | "deep" | "accent" | "outline" | "ghost" | "destructive" | "outlineDanger" | "softDanger";
type Size = "default" | "lg" | "sm" | "icon" | "compact" | "tool";

const variants: Record<Variant, string> = {
  primary: "bg-brand text-on-brand hover:bg-brand-deep hover:text-on-brand-deep",
  deep: "bg-brand-deep text-on-brand-deep hover:bg-brand hover:text-on-brand",
  accent: "bg-accent text-accent-foreground hover:brightness-95 font-semibold",
  outline: "border border-strong bg-surface text-ink hover:bg-brand-soft",
  ghost: "text-ink hover:bg-brand-soft",
  destructive: "bg-danger text-on-danger hover:brightness-110",
  // DS-12d: refuse/cancel beside a primary — outline, never a second filled block.
  outlineDanger: "border border-danger bg-surface text-danger hover:bg-danger/10",
  // Owner final flush bar Cancel (2026-12-30): soft-red tint so it
  // can never be mistaken for a green Save. #8f1d15 on #fdf0ee =
  // 8.0:1, border #b85c52 on white = 4.5:1 (AA, prototype-checked).
  softDanger:
    "border border-[#b85c52] bg-[#fdf0ee] text-[#8f1d15] hover:border-[#a94438] hover:bg-[#f9ded9] hover:text-[#7c1710] focus-visible:ring-[#b3261e]",
};
const sizes: Record<Size, string> = {
  // Density standard (owner 2026-12-16, breakpoint unified at lg
  // 2026-12-17 UX-021): 44px touch target at <=1023px (phones AND
  // touch tablets / landscape phones); compact only at lg+ —
  // default 36 / lg 38 / sm+compact 34 / icon 36.
  default: "min-h-touch gap-2 px-4 text-body lg:min-h-button lg:px-3.5",
  lg: "min-h-touch gap-2 px-6 text-base lg:min-h-control lg:px-5 lg:text-body",
  sm: "min-h-touch min-w-touch gap-2 px-3 text-body lg:min-h-option lg:min-w-9",
  icon: "min-h-touch min-w-touch gap-2 p-0 lg:min-h-button lg:min-w-9",
  // Compact action row (Menu Builder Add/Delete/group): tight padding and
  // 13px text so a row fits 360px, still a 44px touch target <=1023px;
  // 34px at lg+.
  compact: "min-h-touch gap-1 px-2.5 text-label font-normal lg:min-h-option lg:gap-1.5 lg:px-3 lg:text-body",
  // Tab-row tool (owner 2026-12-31 compact menu bar): 44px touch
  // below lg, 40px on desktop so tools sit level with the 42px
  // folder tabs in the one bar.
  tool: "min-h-touch gap-1 px-2.5 text-label lg:min-h-10 lg:gap-1.5 lg:px-2.5 lg:text-body",
};

export function buttonClasses({
  variant = "primary",
  size = "default",
  className,
}: {
  variant?: Variant;
  size?: Size;
  className?: string;
} = {}): string {
  return cn(
    "app-btn inline-flex items-center justify-center rounded-control font-semibold transition active:scale-[.985]",
    "disabled:pointer-events-none disabled:opacity-50",
    variants[variant],
    sizes[size],
    className,
  );
}

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant = "primary", size = "default", type = "button", ...props }, ref) => (
    <button
      ref={ref}
      type={type}
      className={buttonClasses({ variant, size, className })}
      {...props}
    />
  ),
);
Button.displayName = "Button";
