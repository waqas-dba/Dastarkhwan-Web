import { useMemo, useState } from "react";
import { CheckCircle2, PlayCircle } from "lucide-react";
import { PageHeader } from "@/components/shared";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { TutorialAudience } from "./catalogue";
import { t, type StringKey } from "./strings";
import { BidiText, LanguageToggle, URDU_FONT_STACK, useTutorials } from "./Tutorials";

/** Help & Guides: permission-true lesson index grouped by audience, with
 * progress ticks and resume. Same catalogue/viewer as the contextual
 * in-section entries; this page is the replay index, never a forced tour. */
const AUDIENCE_ORDER: TutorialAudience[] = ["owner", "manager", "employee", "platform"];

export function TutorialGuide() {
  const ctx = useTutorials();
  const [query, setQuery] = useState("");
  const groups = useMemo(() => {
    if (!ctx) return [];
    const q = query.trim().toLowerCase();
    return AUDIENCE_ORDER.map((audience) => ({
      audience,
      items: ctx.visibleTutorials.filter((def) => {
        if (def.audience !== audience) return false;
        if (!q) return true;
        return (
          t("en", def.titleKey).toLowerCase().includes(q) || t("ur", def.titleKey).includes(query.trim())
        );
      }),
    })).filter((g) => g.items.length > 0);
  }, [ctx, query]);

  if (!ctx) return null;
  const lang = ctx.language;
  const ur = lang === "ur";
  return (
    <div>
      <PageHeader
        title={t(lang, "ui.guideTitle")}
        subtitle={t(lang, "ui.guideIntro")}
        action={<LanguageToggle language={lang} onChange={ctx.setLanguage} />}
      />
      <div
        lang={ur ? "ur" : "en"}
        dir={ur ? "rtl" : "ltr"}
        data-tutorial-surface
        style={ur ? { fontFamily: URDU_FONT_STACK, lineHeight: 2 } : undefined}
      >
        <Input
          aria-label={t(lang, "ui.search")}
          placeholder={t(lang, "ui.search")}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          className="mb-3"
        />
        {groups.length === 0 ? (
          <p className="rounded-card border border-line bg-surface p-4 text-base text-muted">
            {t(lang, "ui.noLessons")}
          </p>
        ) : (
          groups.map((group) => (
            <section key={group.audience} className="mb-4" aria-label={t(lang, `ui.audience.${group.audience}` as StringKey)}>
              <h2 className="mb-2 text-base font-semibold text-ink">
                {t(lang, `ui.audience.${group.audience}` as StringKey)}
              </h2>
              <ul className="divide-y divide-line rounded-card border border-line bg-surface">
                {group.items.map((def) => {
                  const progress = ctx.progressFor(def.key);
                  const done = !!progress?.completed;
                  const resumable = !!progress && !done && progress.currentStep > 0;
                  return (
                    <li key={def.key} className="flex items-center gap-3 px-3 py-2">
                      {done ? (
                        <CheckCircle2 className="h-6 w-6 shrink-0 text-success" aria-label={t(lang, "ui.done")} />
                      ) : (
                        <PlayCircle className="h-6 w-6 shrink-0 text-brand" aria-hidden />
                      )}
                      <span className="min-w-0 flex-1 text-base font-medium text-ink">
                        <BidiText text={t(lang, def.titleKey)} />
                        {done ? <span className="ms-2 text-sm text-muted">{t(lang, "ui.done")}</span> : null}
                      </span>
                      <Button size="sm" variant="outline" onClick={() => ctx.openTutorial(def.key)}>
                        {resumable ? t(lang, "ui.resume") : t(lang, "ui.open")}
                      </Button>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))
        )}
      </div>
    </div>
  );
}
