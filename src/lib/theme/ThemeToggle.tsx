import { Moon, Sun } from "lucide-react";
import { cn } from "@/lib/utils";
import { useTheme } from "./theme";

/** One clear action; each press switches between the two manual appearances. */
export function ThemeToggle({ className, onDarkBar = false, disabled = false }: { className?: string; onDarkBar?: boolean; disabled?: boolean }) {
  const { mode, setMode } = useTheme();
  const next = mode === "light" ? "dark" : "light";
  const Icon = mode === "light" ? Moon : Sun;
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={() => setMode(next)}
      aria-label={`Switch to ${next} mode`}
      title={`Switch to ${next} mode`}
      className={cn("theme-toggle inline-flex min-h-touch items-center gap-2 rounded-control px-3 text-sm font-semibold disabled:opacity-50 lg:min-h-9", onDarkBar && "theme-toggle-dark", className)}
    >
      <Icon className="h-[18px] w-[18px]" aria-hidden />
      <span>{mode === "light" ? "Dark" : "Light"}</span>
    </button>
  );
}
