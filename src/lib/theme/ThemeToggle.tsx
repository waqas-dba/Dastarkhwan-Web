import { Moon, Sun } from "lucide-react";
import { cn } from "@/lib/utils";
import { useTheme } from "./theme";
import { useLanguage } from "@/lib/i18n/language";

/** One clear action; each press switches between the two manual appearances. */
export function ThemeToggle({ className, onDarkBar = false, disabled = false }: { className?: string; onDarkBar?: boolean; disabled?: boolean }) {
  const { lang } = useLanguage();
  const { mode, setMode } = useTheme();
  const next = mode === "light" ? "dark" : "light";
  const Icon = mode === "light" ? Moon : Sun;
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={() => setMode(next)}
      aria-label={lang === "ur" ? (next === "dark" ? "تاریک انداز پر جائیں" : "روشن انداز پر جائیں") : `Switch to ${next} mode`}
      title={lang === "ur" ? (next === "dark" ? "تاریک انداز پر جائیں" : "روشن انداز پر جائیں") : `Switch to ${next} mode`}
      className={cn("theme-toggle inline-flex min-h-touch items-center gap-2 rounded-control px-3 text-sm font-semibold disabled:opacity-50 lg:min-h-9", onDarkBar && "theme-toggle-dark", className)}
    >
      <Icon className="h-[18px] w-[18px]" aria-hidden />
      <span>{mode === "light" ? (lang === "ur" ? "تاریک" : "Dark") : lang === "ur" ? "روشن" : "Light"}</span>
    </button>
  );
}
