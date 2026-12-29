import { Check, Moon, Palette, Sun } from "lucide-react";
import { Button } from "@/components/ui/button";
import { APP_COLOR_PRESETS, DEFAULT_APP_COLOR } from "@/lib/theme/color";
import { useTheme, type ThemeMode } from "@/lib/theme/theme";
import { useT } from "@/lib/i18n/messages";
import { workflowMessages } from "@/lib/i18n/workflows";
import { LanguageSelector } from "@/lib/i18n/LanguageSelector";

const modes: { id: ThemeMode; labelKey: "settings.light" | "settings.dark"; Icon: typeof Sun }[] = [
  { id: "light", labelKey: "settings.light", Icon: Sun }, { id: "dark", labelKey: "settings.dark", Icon: Moon },
];

export function AppearanceSection() {
  const t = useT(workflowMessages);
  const { mode, color, setMode, setColor, resetColor } = useTheme();
  return (
    <section className="appearance-panel" aria-labelledby="appearance-title">
      <div className="min-w-0">
        <p className="section-kicker">{t("settings.yourDisplay")}</p>
        <h2 id="appearance-title">{t("settings.chooseLook")}</h2>
        <p className="text-muted">{t("settings.lookNote")}</p>
        <fieldset className="mt-4">
          <legend className="mb-2 text-sm font-bold">{t("settings.appearance")}</legend>
          <div className="appearance-options" role="group" aria-label={t("settings.appearanceMode")}>
            {modes.map(({ id, labelKey, Icon }) => <button key={id} type="button" aria-pressed={mode === id} onClick={() => setMode(id)}><Icon aria-hidden />{t(labelKey)}</button>)}
          </div>
        </fieldset>
        <fieldset className="mt-4">
          <legend className="mb-2 text-sm font-bold">{t("settings.language")}</legend>
          <LanguageSelector />
          <p className="mt-2 text-sm text-muted">{t("settings.languageNote")}</p>
        </fieldset>
      </div>
      <div className="appearance-colour">
        <p className="mb-2 flex items-center gap-2 text-sm font-bold"><Palette aria-hidden className="h-4 w-4 text-brand" />App accent</p>
        <div className="flex flex-wrap gap-2" role="group" aria-label="App accent colour">
          {APP_COLOR_PRESETS.map(({ name, hex }) => <button key={hex} type="button" aria-label={name} aria-pressed={color === hex} title={name} onClick={() => setColor(hex)} className="app-colour-swatch" style={{ backgroundColor: hex }}>{color === hex ? <Check aria-hidden /> : null}</button>)}
          <label className="custom-colour-control"><span>Custom</span><input aria-label="Pick your own app accent colour" type="color" value={color} onChange={(event) => setColor(event.target.value)} /></label>
        </div>
        {color !== DEFAULT_APP_COLOR ? <Button variant="outline" size="sm" className="mt-3" onClick={resetColor}>Reset app accent</Button> : null}
      </div>
    </section>
  );
}
