import { Monitor, Moon, Sun } from "lucide-react";
import { cn } from "@/lib/utils";
import { useTheme, type ThemeMode } from "./theme";

const NEXT: Record<ThemeMode, ThemeMode> = {
  system: "light",
  light: "dark",
  dark: "system",
};

const LABEL: Record<ThemeMode, string> = {
  system: "Auto",
  light: "Light",
  dark: "Dark",
};

/**
 * Header appearance toggle: icon + plain word, 44px target. One tap cycles
 * Auto (follows the phone) → Light → Dark → Auto. The full choice with
 * explanations lives in Settings → Appearance; this is the quick switch.
 * `onDarkBar` is for the always-dark platform header / kitchen-style bars.
 */
export function ThemeToggle({
  className,
  onDarkBar = false,
}: {
  className?: string;
  onDarkBar?: boolean;
}) {
  const { mode, resolved, setMode } = useTheme();
  const Icon = mode === "system" ? Monitor : resolved === "dark" ? Moon : Sun;
  const next = NEXT[mode];
  return (
    <button
      type="button"
      onClick={() => setMode(next)}
      aria-label={`Appearance: ${mode === "system" ? "auto, follows your phone" : LABEL[mode]}. Tap to change to ${next === "system" ? "auto" : LABEL[next].toLowerCase()}.`}
      className={cn(
        "flex min-h-touch items-center gap-1.5 rounded-lg px-2.5 text-sm font-semibold",
        onDarkBar ? "text-white hover:bg-white/10" : "text-ink hover:bg-brand-soft",
        className,
      )}
    >
      <Icon className="h-5 w-5" aria-hidden />
      {LABEL[mode]}
    </button>
  );
}
