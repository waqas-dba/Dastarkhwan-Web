import { Languages } from "lucide-react";
import { cn } from "@/lib/utils";
import { useLanguage, type AppLanguage } from "./language";
import { useT } from "./messages";
import { commonMessages } from "./common";

/** English / اردو selector for the shared shells. Two explicit
 *  choices (never a toggle whose current state must be guessed),
 *  each named in its own language so it stays findable from either
 *  side. Compact segmented control, no pill (D-162); >=44px targets
 *  below lg via min-h-touch, compact on desktop like ThemeToggle.
 *  Switching re-renders in place: route, form state and scroll are
 *  untouched, and no API call is made. */
export function LanguageSelector({
  className,
  onDarkBar = false,
  compact = false,
}: {
  className?: string;
  onDarkBar?: boolean;
  /** Tight bars (storefront header): no icon, smaller padding. */
  compact?: boolean;
}) {
  const { lang, setLang } = useLanguage();
  const t = useT(commonMessages);
  const options: { value: AppLanguage; label: string; langAttr: string }[] = [
    { value: "en", label: t("language.english"), langAttr: "en" },
    { value: "ur", label: t("language.urdu"), langAttr: "ur-PK" },
  ];
  return (
    <div
      role="group"
      aria-label={t("language.label")}
      className={cn(
        "inline-flex items-center gap-0.5 rounded-control border p-0.5",
        onDarkBar ? "border-white/20 bg-white/5" : "border-line bg-surface",
        className,
      )}
    >
      {compact ? null : (
        <Languages
          className={cn("ms-1.5 h-4 w-4 shrink-0", onDarkBar ? "text-white/70" : "text-muted")}
          aria-hidden
        />
      )}
      {options.map((option) => {
        const active = lang === option.value;
        return (
          <button
            key={option.value}
            type="button"
            lang={option.langAttr}
            aria-pressed={active}
            onClick={() => setLang(option.value)}
            className={cn(
              cn("inline-flex min-h-touch min-w-touch items-center justify-center rounded-tab font-semibold lg:min-h-8 lg:min-w-0", compact ? "px-2 text-xs" : "px-2.5 text-sm"),
              active
                ? "bg-brand text-on-brand"
                : onDarkBar
                  ? "text-white/85 hover:bg-white/10"
                  : "text-muted hover:bg-brand-soft",
            )}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
