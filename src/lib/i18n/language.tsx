import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";

/** Interface language (owner approval 2026-12-28): English / Urdu
 *  (ur-PK) for INTERFACE text only. D-151 stands — no Urdu
 *  business/catalog data fields and no ur-PK store locale; a shop's
 *  own name, menu and prices render exactly as entered, in either
 *  interface language.
 *
 *  Deliberately a small custom context, not an i18n library: two
 *  languages, stable message keys per namespace (see messages.ts),
 *  English fallback, no runtime dependency, and dictionaries live in
 *  the lazy chunks that render them so the customer first load
 *  carries only this provider. There is no account-preference API
 *  for language, so the choice persists per device in localStorage
 *  (same discipline as the theme preference) and switching never
 *  navigates, refetches, or drops form state — it only re-renders.
 *  English is the default; nothing is inferred from the OS/browser. */
export type AppLanguage = "en" | "ur";

export const LANGUAGE_KEY = "dk.language";

export function parseLanguage(raw: string | null): AppLanguage {
  return raw === "ur" ? "ur" : "en";
}

function readStored(): string | null {
  try {
    return window.localStorage.getItem(LANGUAGE_KEY);
  } catch {
    return null;
  }
}

function writeStored(value: AppLanguage): void {
  try {
    window.localStorage.setItem(LANGUAGE_KEY, value);
  } catch {
    /* storage blocked: the choice still holds for this visit */
  }
}

/** Reflect the language on <html> so CSS (:lang(ur), [dir="rtl"]),
 *  assistive tech and the browser's own bidi handling all agree.
 *  public/theme-init.js applies the same values before first paint. */
export function applyLanguage(lang: AppLanguage): void {
  const root = document.documentElement;
  root.lang = lang === "ur" ? "ur-PK" : "en";
  root.dir = lang === "ur" ? "rtl" : "ltr";
}

let urduFontRequested = false;

/** Locally bundled Noto Nastaliq Urdu (Fontsource, Arabic subset
 *  only), lazy-loaded the first time Urdu is selected so English
 *  visits never download it and no third-party font service is
 *  involved. Until it lands — and if it ever fails — the system
 *  Urdu stack in index.css carries the text (font-display: swap). */
/** Also called by the help popover when an Urdu explanation is
 *  read inside the English interface, so Nastaliq is available
 *  there too without downloading it for English-only visits. */
export function ensureUrduFontLoaded(): void {
  if (urduFontRequested) return;
  urduFontRequested = true;
  void Promise.all([
    import("@fontsource/noto-nastaliq-urdu/arabic-400.css"),
    import("@fontsource/noto-nastaliq-urdu/arabic-700.css"),
  ]).catch(() => {
    /* system Urdu fonts remain the fallback; never block the UI */
  });
}

interface LanguageContextValue {
  lang: AppLanguage;
  dir: "ltr" | "rtl";
  setLang: (lang: AppLanguage) => void;
}

const LanguageContext = createContext<LanguageContextValue | null>(null);

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<AppLanguage>(() => parseLanguage(readStored()));

  useEffect(() => {
    applyLanguage(lang);
    if (lang === "ur") ensureUrduFontLoaded();
  }, [lang]);

  const setLang = useCallback((next: AppLanguage) => {
    setLangState(next);
    writeStored(next);
  }, []);

  const value = useMemo<LanguageContextValue>(
    () => ({ lang, dir: lang === "ur" ? "rtl" : "ltr", setLang }),
    [lang, setLang],
  );
  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
}

const FALLBACK: LanguageContextValue = {
  lang: "en",
  dir: "ltr",
  setLang: () => undefined,
};

/** Outside a provider (isolated component tests) the interface is
 *  English — the same default a first visit gets. */
export function useLanguage(): LanguageContextValue {
  return useContext(LanguageContext) ?? FALLBACK;
}
