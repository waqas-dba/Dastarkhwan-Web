import { Check, Monitor, Moon, Palette, Sun } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { APP_COLOR_PRESETS, DEFAULT_APP_COLOR } from "@/lib/theme/color";
import { useTheme, type ThemeMode } from "@/lib/theme/theme";

const MODE_OPTIONS: { value: ThemeMode; label: string; help: string; icon: typeof Sun }[] = [
  { value: "system", label: "Auto", help: "Follows your phone", icon: Monitor },
  { value: "light", label: "Light", help: "Bright background", icon: Sun },
  { value: "dark", label: "Dark", help: "Dark background", icon: Moon },
];

/**
 * Settings → Appearance (owner directive 2026-12-10). Per-device only:
 * there is no backend user-preference API, so the choice is kept on this
 * phone/computer. The shop's public page colour is separate — that is the
 * published storefront theme under "Shop look", not this.
 */
export function AppearanceSection() {
  const { mode, resolved, color, tokens, setMode, setColor, resetColor } = useTheme();
  const isDefault = color === DEFAULT_APP_COLOR;

  return (
    <section className="mb-6 rounded-xl border border-line bg-surface p-5" aria-label="Appearance">
      <h2 className="mb-1 flex items-center gap-2 text-lg font-semibold">
        <Palette className="h-5 w-5 text-brand" aria-hidden /> Appearance
      </h2>
      <p className="mb-4 text-sm text-muted">
        How Dastarkhwan looks on this phone or computer. Your shop&apos;s public page keeps its own
        colours from Shop look.
      </p>

      <fieldset>
        <legend className="mb-2 text-base font-medium">Light or dark</legend>
        <div className="grid grid-cols-3 gap-2">
          {MODE_OPTIONS.map((option) => {
            const selected = mode === option.value;
            return (
              <button
                key={option.value}
                type="button"
                aria-pressed={selected}
                onClick={() => setMode(option.value)}
                className={cn(
                  "flex min-h-touchlg flex-col items-center justify-center gap-0.5 rounded-xl border-2 px-2 py-2 text-center",
                  selected
                    ? "border-brand bg-brand-soft font-semibold text-brand-deep"
                    : "border-line bg-surface text-ink hover:bg-brand-soft/60",
                )}
              >
                <option.icon className="h-5 w-5" aria-hidden />
                <span>{option.label}</span>
                <span className="text-xs font-normal text-muted">{option.help}</span>
              </button>
            );
          })}
        </div>
      </fieldset>

      <div className="mt-5">
        <p className="mb-2 text-base font-medium" id="app-colour-label">
          App colour
        </p>
        <div className="flex flex-wrap items-center gap-2" role="group" aria-labelledby="app-colour-label">
          {APP_COLOR_PRESETS.map((preset) => {
            const selected = color === preset.hex;
            return (
              <button
                key={preset.hex}
                type="button"
                aria-pressed={selected}
                aria-label={preset.name}
                title={preset.name}
                onClick={() => setColor(preset.hex)}
                className={cn(
                  "flex h-11 w-11 items-center justify-center rounded-full border-2",
                  selected ? "border-ink" : "border-line",
                )}
                style={{ backgroundColor: preset.hex }}
              >
                {selected ? <Check className="h-5 w-5 text-white" aria-hidden /> : null}
              </button>
            );
          })}
          <label className="flex min-h-touch cursor-pointer items-center gap-2 rounded-lg border border-strong bg-surface px-3 font-medium text-ink hover:bg-brand-soft">
            <input
              type="color"
              aria-label="Pick your own app colour"
              value={color}
              onChange={(e) => setColor(e.target.value)}
              className="min-h-touch w-10 cursor-pointer rounded border border-line bg-surface p-0"
            />
            My own colour
          </label>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-3">
          <span className="rounded-lg bg-brand px-4 py-2 font-semibold text-on-brand">
            Button example
          </span>
          <span className="font-semibold text-brand">Link example</span>
          {!isDefault ? (
            <Button variant="outline" onClick={resetColor}>
              Back to Dastarkhwan green
            </Button>
          ) : null}
        </div>

        {tokens.adjusted ? (
          <p className="mt-3 text-sm text-muted" role="status">
            We {resolved === "dark" ? "lightened" : "darkened"} your colour a little in{" "}
            {resolved} mode so words stay easy to read.
          </p>
        ) : null}
      </div>
    </section>
  );
}
