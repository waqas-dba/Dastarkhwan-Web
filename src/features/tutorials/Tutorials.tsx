import {
  createContext,
  Suspense,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Link } from "react-router-dom";
import { CheckCircle2, HelpCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { PERM } from "@/lib/permissions";
import {
  SECTION_TUTORIALS,
  TUTORIALS,
  dedupeTutorials,
  gateMet,
  preferredAudience,
  tutorialByKey,
  tutorialVisible,
  type TutorialDef,
} from "./catalogue";
import {
  DEFAULT_STATE,
  nextDayIso,
  tutorialApi,
  welcomeDue,
  type TutorialApi,
  type TutorialPortal,
  type TutorialState,
} from "./api";
import { t, type TutorialLanguage } from "./strings";
import { SKETCHES } from "./sketches";

/** Bilingual tutorials (Phase B). Mounted ONLY in TenantShell,
 * PlatformShell and the onboarding wizard (welcome disabled there;
 * never storefront/auth/public, so no tutorial
 * code reaches the storefront bundle). Urdu is scoped to the tutorial
 * surface: lang=ur dir=rtl on the dialog content only, app chrome stays
 * English/LTR. Nastaliq: no font asset is bundled (no new dependency);
 * the stack below uses a locally installed Noto Nastaliq Urdu when the
 * device has it, else the system Arabic-script fallback — noted in the
 * round report. Line-height is raised for Nastaliq inside the scope. */
export const URDU_FONT_STACK =
  "'Noto Nastaliq Urdu','Urdu Typesetting','Noto Naskh Arabic',serif";

export interface TutorialContextValue {
  portal: TutorialPortal;
  language: TutorialLanguage;
  setLanguage: (lang: TutorialLanguage) => void;
  state: TutorialState;
  loaded: boolean;
  can: (p: string) => boolean;
  canTenant: (p: string) => boolean;
  openTutorial: (key: string, startStep?: number) => void;
  visibleTutorials: TutorialDef[];
  progressFor: (key: string) => { currentStep: number; completed: boolean } | undefined;
}

const Ctx = createContext<TutorialContextValue | null>(null);
export const useTutorials = () => useContext(Ctx);

/** Bidi-isolate numbers (Western digits) inside Urdu text so Rs. amounts,
 * step numbers and phone-like runs never reorder. */
export function BidiText({ text }: { text: string }) {
  const parts = text.split(/(\d[\d,.]*)/g);
  return (
    <>
      {parts.map((part, i) =>
        /^\d/.test(part) ? (
          <bdi key={i} dir="ltr">
            {part}
          </bdi>
        ) : (
          <span key={i}>{part}</span>
        ),
      )}
    </>
  );
}

export function LanguageToggle({
  language,
  onChange,
}: {
  language: TutorialLanguage;
  onChange: (lang: TutorialLanguage) => void;
}) {
  return (
    <div className="flex items-center gap-2" role="group" aria-label={t(language, "ui.language")}>
      <span className="text-sm text-muted">{t(language, "ui.language")}</span>
      <Button
        size="sm"
        variant={language === "en" ? "primary" : "outline"}
        aria-pressed={language === "en"}
        onClick={() => onChange("en")}
      >
        EN
      </Button>
      <Button
        size="sm"
        variant={language === "ur" ? "primary" : "outline"}
        aria-pressed={language === "ur"}
        lang="ur"
        onClick={() => onChange("ur")}
        style={{ fontFamily: URDU_FONT_STACK }}
      >
        اردو
      </Button>
    </div>
  );
}

function TutorialSurface({
  language,
  children,
}: {
  language: TutorialLanguage;
  children: ReactNode;
}) {
  const ur = language === "ur";
  return (
    <div
      lang={ur ? "ur" : "en"}
      dir={ur ? "rtl" : "ltr"}
      data-tutorial-surface
      style={ur ? { fontFamily: URDU_FONT_STACK, lineHeight: 2 } : undefined}
      className={ur ? "text-[17px]" : undefined}
    >
      {children}
    </div>
  );
}

export interface TutorialProviderProps {
  portal: TutorialPortal;
  /** Identity scope for the paint cache (user id + tenant/platform). */
  identityKey: string;
  can: (p: string) => boolean;
  canTenant: (p: string) => boolean;
  /** Welcome auto-open (shells only; the Guide page wrapper disables it). */
  welcomeEnabled?: boolean;
  /** Tenant plan currently blocks operations -> plan note in viewer. */
  planBlocked?: boolean;
  api?: TutorialApi;
  children: ReactNode;
}

export function TutorialProvider(props: TutorialProviderProps) {
  const parent = useContext(Ctx);
  // Nested mount (Guide page inside a shell) reuses the shell provider:
  // one fetch, one welcome, one viewer.
  if (parent) return <>{props.children}</>;
  return <TutorialProviderInner {...props} />;
}

function readCache(key: string): TutorialState | null {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as TutorialState;
    return parsed && Array.isArray(parsed.progress) ? { ...DEFAULT_STATE, ...parsed } : null;
  } catch {
    return null;
  }
}

function TutorialProviderInner({
  portal,
  identityKey,
  can,
  canTenant,
  welcomeEnabled = true,
  planBlocked = false,
  api = tutorialApi,
  children,
}: TutorialProviderProps) {
  const cacheKey = `dk-tutorial:${portal}:${identityKey}`;
  const [state, setState] = useState<TutorialState>(() => readCache(cacheKey) ?? DEFAULT_STATE);
  const [loaded, setLoaded] = useState(false);
  const [open, setOpen] = useState<{ key: string; step: number } | null>(null);
  const [welcomeOpen, setWelcomeOpen] = useState(false);
  const welcomeShownFor = useRef<string | null>(null);
  const stateRef = useRef(state);
  stateRef.current = state;

  const persistCache = useCallback(
    (next: TutorialState) => {
      try {
        window.localStorage.setItem(cacheKey, JSON.stringify(next));
      } catch {
        /* paint cache only */
      }
    },
    [cacheKey],
  );
  const apply = useCallback(
    (next: TutorialState) => {
      setState(next);
      persistCache(next);
    },
    [persistCache],
  );

  // Server state is truth; cache only paints first. A failed read keeps
  // the cache/default and never blocks the shell — and never marks the
  // state loaded: the welcome auto-open below trusts `loaded` to mean
  // the server actually answered. On a failed GET the default state
  // reads "unseen", so opening then would inert the page with a
  // welcome the person may already have dismissed (and whose dismiss
  // PUT would fail the same way, repeating it next session).
  useEffect(() => {
    let alive = true;
    setLoaded(false);
    const cached = readCache(cacheKey);
    if (cached) setState(cached);
    api
      .get(portal)
      .then((server) => {
        if (!alive) return;
        apply(server);
        setLoaded(true);
      })
      .catch(() => {
        // Stay unloaded: no welcome auto-open on unknown server state.
        // Contextual "Show me how" and the Guide still work from cache.
      });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [portal, cacheKey]);

  const visibleTutorials = useMemo(
    () =>
      dedupeTutorials(
        TUTORIALS.filter((def) => tutorialVisible(def, portal, { can, canTenant })),
        new Set(state.progress.filter((x) => x.completedAtUtc).map((x) => x.tutorialKey)),
        preferredAudience({ can, canTenant }),
      ),
    [portal, can, canTenant, state.progress],
  );

  const firstRelevant = useCallback((): TutorialDef | undefined => {
    if (portal === "platform") return visibleTutorials[0];
    const byKey = (k: string) => visibleTutorials.find((x) => x.key === k);
    if (canTenant(PERM.storeManage)) return byKey("owner.getting-started.v1") ?? visibleTutorials[0];
    if (can(PERM.tenantsMembersManage) || can(PERM.storeView))
      return byKey("manager.branch-home.v1") ?? byKey("employee.sign-in.v1") ?? visibleTutorials[0];
    return byKey("employee.sign-in.v1") ?? visibleTutorials[0];
  }, [portal, visibleTutorials, can, canTenant]);

  // Welcome: once per session when due (unseen, or remind time passed).
  // Existing accounts have no server row -> unseen -> welcome once.
  // Never auto-open over another open dialog (e.g. a form the person is
  // mid-way through): wait, unmarked, and retry until it closes.
  const [welcomeRetry, setWelcomeRetry] = useState(0);
  useEffect(() => {
    if (!welcomeEnabled || !loaded || welcomeOpen || open) return;
    if (document.querySelector('[role="dialog"][aria-modal="true"]')) {
      const timer = window.setTimeout(() => setWelcomeRetry((n) => n + 1), 500);
      return () => window.clearTimeout(timer);
    }
    if (welcomeShownFor.current === cacheKey) return;
    try {
      if (window.sessionStorage.getItem(`dk-tutorial-welcome:${cacheKey}`) === "1") return;
    } catch {
      /* session flag is best-effort */
    }
    if (!welcomeDue(stateRef.current)) return;
    welcomeShownFor.current = cacheKey;
    try {
      window.sessionStorage.setItem(`dk-tutorial-welcome:${cacheKey}`, "1");
    } catch {
      /* ignore */
    }
    setWelcomeOpen(true);
  }, [welcomeEnabled, loaded, welcomeOpen, open, cacheKey, state, welcomeRetry]);

  const putState = useCallback(
    (body: Parameters<TutorialApi["putState"]>[1], next: TutorialState) => {
      apply(next);
      void api.putState(portal, body).catch(() => undefined);
    },
    [api, portal, apply],
  );

  const setLanguage = useCallback(
    (language: TutorialLanguage) => {
      putState({ language }, { ...stateRef.current, language });
    },
    [putState],
  );

  const progressFor = useCallback(
    (key: string) => {
      const p = state.progress.find((x) => x.tutorialKey === key);
      return p ? { currentStep: p.currentStep, completed: !!p.completedAtUtc } : undefined;
    },
    [state],
  );

  const recordProgress = useCallback(
    (key: string, step: number, completed: boolean) => {
      const cur = stateRef.current;
      const existing = cur.progress.find((x) => x.tutorialKey === key);
      const entry = {
        tutorialKey: key,
        currentStep: step,
        completedAtUtc: completed
          ? (existing?.completedAtUtc ?? new Date().toISOString())
          : (existing?.completedAtUtc ?? null),
        lastViewedAtUtc: new Date().toISOString(),
      };
      apply({
        ...cur,
        progress: [...cur.progress.filter((x) => x.tutorialKey !== key), entry],
      });
      // Reopening/stepping a completed lesson must not un-complete it
      // on the server while the local tick stays: re-send completed.
      const keepCompleted = completed || !!existing?.completedAtUtc;
      void api
        .putProgress(portal, key, { currentStep: step, ...(keepCompleted ? { completed: true } : {}) })
        .catch(() => undefined);
    },
    [api, portal, apply],
  );

  const openTutorial = useCallback(
    (key: string, startStep?: number) => {
      const def = tutorialByKey(key);
      if (!def) return;
      const saved = stateRef.current.progress.find((x) => x.tutorialKey === key);
      const resume =
        startStep ?? (saved && !saved.completedAtUtc ? Math.min(saved.currentStep, def.stepKeys.length - 1) : 0);
      setWelcomeOpen(false);
      setOpen({ key, step: Math.max(0, Math.min(resume, def.stepKeys.length - 1)) });
    },
    [],
  );

  const remind = useCallback(() => {
    const at = nextDayIso();
    setWelcomeOpen(false);
    putState(
      { welcomeState: "remind", welcomeRemindAfterUtc: at },
      { ...stateRef.current, welcomeState: "remind", welcomeRemindAfterUtc: at },
    );
  }, [putState]);

  const dismiss = useCallback(() => {
    setWelcomeOpen(false);
    putState(
      { welcomeState: "dismissed" },
      { ...stateRef.current, welcomeState: "dismissed", welcomeRemindAfterUtc: null },
    );
  }, [putState]);

  const startLearning = useCallback(() => {
    // Starting counts as seen: the welcome never auto-opens again; the
    // Guide still lists every lesson.
    dismiss();
    const first = firstRelevant();
    if (first) openTutorial(first.key, 0);
  }, [dismiss, firstRelevant, openTutorial]);

  const value: TutorialContextValue = {
    portal,
    language: state.language,
    setLanguage,
    state,
    loaded,
    can,
    canTenant,
    openTutorial,
    visibleTutorials,
    progressFor,
  };

  const openDef = open ? tutorialByKey(open.key) : undefined;
  const lang = state.language;
  const isOwnerLike = portal === "platform" || canTenant(PERM.storeManage);

  return (
    <Ctx.Provider value={value}>
      {children}
      {welcomeOpen ? (
        <Dialog
          open
          size="lg"
          title={t(lang, "welcome.title")}
          onClose={remind}
          footer={
            <div className="flex flex-wrap items-center gap-2" lang={lang} dir={lang === "ur" ? "rtl" : "ltr"}>
              <Button onClick={startLearning}>{t(lang, "welcome.start")}</Button>
              <Button variant="outline" onClick={remind}>
                {t(lang, "welcome.remind")}
              </Button>
              <Button variant="ghost" onClick={dismiss}>
                {t(lang, "welcome.dontShow")}
              </Button>
            </div>
          }
        >
          <TutorialSurface language={lang}>
            <div className="mb-3 flex justify-end">
              <LanguageToggle language={lang} onChange={setLanguage} />
            </div>
            <p className="text-base text-ink">
              <BidiText text={t(lang, isOwnerLike ? "welcome.body.owner" : "welcome.body.staff")} />
            </p>
            <p className="mt-2 text-sm text-muted">{t(lang, "welcome.helpLater")}</p>
          </TutorialSurface>
        </Dialog>
      ) : null}
      {open && openDef ? (
        <TutorialViewer
          def={openDef}
          step={open.step}
          language={lang}
          onLanguage={setLanguage}
          planBlocked={planBlocked && openDef.planNote}
          canSeePlan={portal === "tenant" && canTenant(PERM.subscriptionView)}
          onClose={() => setOpen(null)}
          onStep={(step, completed) => {
            recordProgress(openDef.key, step, completed);
            if (completed) setOpen(null);
            else setOpen({ key: openDef.key, step });
          }}
        />
      ) : null}
    </Ctx.Provider>
  );
}

export function TutorialViewer({
  def,
  step,
  language,
  onLanguage,
  planBlocked,
  canSeePlan,
  onClose,
  onStep,
}: {
  def: TutorialDef;
  step: number;
  language: TutorialLanguage;
  onLanguage: (lang: TutorialLanguage) => void;
  planBlocked: boolean;
  canSeePlan: boolean;
  onClose: () => void;
  onStep: (step: number, completed: boolean) => void;
}) {
  const total = def.stepKeys.length;
  const last = step >= total - 1;
  const Sketch = SKETCHES[def.sketchId];
  const title = t(language, def.titleKey);
  return (
    <Dialog
      open
      size="lg"
      title={title}
      onClose={onClose}
      footer={
        <div className="flex flex-wrap items-center gap-2" lang={language} dir={language === "ur" ? "rtl" : "ltr"}>
          <Button variant="outline" disabled={step === 0} onClick={() => onStep(step - 1, false)}>
            {t(language, "ui.back")}
          </Button>
          {last ? (
            <Button onClick={() => onStep(step, true)}>
              <CheckCircle2 className="h-5 w-5" aria-hidden /> {t(language, "ui.finish")}
            </Button>
          ) : (
            <Button onClick={() => onStep(step + 1, false)}>{t(language, "ui.next")}</Button>
          )}
          <span className="ms-auto text-sm text-muted" dir="ltr">
            <bdi>
              {t(language, "ui.stepOf")
                .replace("{n}", String(step + 1))
                .replace("{total}", String(total))}
            </bdi>
          </span>
        </div>
      }
    >
      <TutorialSurface language={language}>
        <div className="mb-2 flex justify-end">
          <LanguageToggle language={language} onChange={onLanguage} />
        </div>
        <div
          className="mb-3 h-2 overflow-hidden rounded-full bg-brand-soft"
          role="progressbar"
          aria-valuenow={step + 1}
          aria-valuemin={1}
          aria-valuemax={total}
          aria-label={title}
        >
          <div className="h-full bg-brand" style={{ width: `${((step + 1) / total) * 100}%` }} />
        </div>
        <Suspense fallback={<div className="aspect-[16/9] w-full rounded-card bg-brand-soft/50" aria-hidden />}>
          <Sketch lang={language} title={title} />
        </Suspense>
        <p className="mt-3 text-lg font-medium text-ink" data-tutorial-step>
          <BidiText text={t(language, def.stepKeys[step]!)} />
        </p>
        {planBlocked ? (
          <p className="mt-3 rounded-control bg-warning/10 px-3 py-2 text-sm font-medium text-warning" role="note">
            {t(language, "ui.planNote")}{" "}
            {canSeePlan ? (
              <Link to="/app/subscription" className="font-semibold underline" onClick={onClose}>
                {t(language, "ui.planLink")}
              </Link>
            ) : null}
          </p>
        ) : null}
      </TutorialSurface>
    </Dialog>
  );
}

/** Contextual "Show me how" entry (doc 03). Renders nothing without a
 * provider (standalone page tests) or when the section's tutorial is not
 * permission-true for this person. */
export function ShowMeHow({ section }: { section: string }) {
  const ctx = useTutorials();
  if (!ctx) return null;
  const mapped = SECTION_TUTORIALS[section];
  if (!mapped) return null;
  // First candidate this person may actually open (entry gate = page
  // gate via narrower-audience fallbacks); onboarding's entryGate
  // covers steps before access permissions exist.
  const candidates = [mapped, ...(mapped.fallbacks ?? [])];
  const chosen =
    candidates.find((c) => {
      const d = tutorialByKey(c.tutorialKey);
      return !!d && tutorialVisible(d, ctx.portal, ctx);
    }) ?? (mapped.entryGate && gateMet(mapped.entryGate, ctx.portal, ctx) ? mapped : undefined);
  if (!chosen) return null;
  const def = tutorialByKey(chosen.tutorialKey);
  if (!def) return null;
  return (
    <div className="mb-2.5 flex justify-end">
      <Button
        size="sm"
        variant="outline"
        data-tutorial-section={section}
        data-tutorial-key={def.key}
        onClick={() => ctx.openTutorial(def.key, chosen.startStep)}
      >
        <HelpCircle className="h-5 w-5" aria-hidden />
        {t(ctx.language, "ui.showMeHow")}
      </Button>
    </div>
  );
}
