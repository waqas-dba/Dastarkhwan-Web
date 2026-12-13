import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { DEFAULT_APP_COLOR, brandCssVars, deriveBrandTokens, isValidHex, type BrandTokens, type ResolvedMode } from "./color";

/** Light and Dark are explicit, per-device choices. OS and time preferences
 * never change the selected appearance. */
export type ThemeMode = "light" | "dark";
export const MODE_KEY = "dk.theme.mode";
export const COLOR_KEY = "dk.theme.color";
export const VARS_KEY = "dk.theme.vars.v1";

export function parseMode(raw: string | null): ThemeMode { return raw === "dark" ? "dark" : "light"; }

/** The old shipped default/reset colour. Devices that never picked a
 *  colour (or tapped reset) have it saved, so without this one-time
 *  migration they would keep the tomato palette forever instead of the
 *  locked Dastarkhwan green. Only the exact old default maps — any
 *  other saved colour is the user's own choice and is kept. */
export const LEGACY_DEFAULT_COLOR = "#C33922";
export function parseColor(raw: string | null): string {
  if (!raw || !isValidHex(raw)) return DEFAULT_APP_COLOR;
  const saved = raw.toUpperCase();
  return saved === LEGACY_DEFAULT_COLOR ? DEFAULT_APP_COLOR : saved;
}
export function resolveMode(mode: ThemeMode): ResolvedMode { return mode; }

function readStored(key: string): string | null {
  try { return window.localStorage.getItem(key); } catch { return null; }
}
function writeStored(key: string, value: string): void {
  try { window.localStorage.setItem(key, value); } catch { /* active preference remains for this visit */ }
}

function cacheVars(color: string): void {
  writeStored(VARS_KEY, JSON.stringify({
    light: brandCssVars(deriveBrandTokens(color, "light")),
    dark: brandCssVars(deriveBrandTokens(color, "dark")),
  }));
}

export function applyTheme(mode: ThemeMode, tokens: BrandTokens): void {
  const root = document.documentElement;
  root.classList.toggle("dark", mode === "dark");
  root.style.colorScheme = mode;
  for (const [name, value] of Object.entries(brandCssVars(tokens))) root.style.setProperty(name, value);
}

interface ThemeContextValue {
  mode: ThemeMode;
  resolved: ResolvedMode;
  color: string;
  tokens: BrandTokens;
  setMode: (mode: ThemeMode) => void;
  setColor: (hex: string) => void;
  resetColor: () => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [mode, setModeState] = useState<ThemeMode>(() => parseMode(readStored(MODE_KEY)));
  const [color, setColorState] = useState(() => {
    const saved = readStored(COLOR_KEY);
    const parsed = parseColor(saved);
    // Persist the migrated value so the old default is gone for good;
    // the cacheVars effect below refreshes the cached CSS vars to match.
    if (saved && saved.toUpperCase() === LEGACY_DEFAULT_COLOR) writeStored(COLOR_KEY, parsed);
    return parsed;
  });
  const tokens = useMemo(() => deriveBrandTokens(color, mode), [color, mode]);

  useEffect(() => applyTheme(mode, tokens), [mode, tokens]);
  useEffect(() => cacheVars(color), [color]);

  const setMode = useCallback((next: ThemeMode) => {
    setModeState(next);
    writeStored(MODE_KEY, next);
  }, []);
  const setColor = useCallback((hex: string) => {
    if (!isValidHex(hex)) return;
    const next = hex.toUpperCase();
    setColorState(next);
    writeStored(COLOR_KEY, next);
    cacheVars(next);
  }, []);
  const resetColor = useCallback(() => {
    setColorState(DEFAULT_APP_COLOR);
    writeStored(COLOR_KEY, DEFAULT_APP_COLOR);
    cacheVars(DEFAULT_APP_COLOR);
  }, []);
  const value = useMemo(() => ({ mode, resolved: mode, color, tokens, setMode, setColor, resetColor }), [mode, color, tokens, setMode, setColor, resetColor]);
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

const FALLBACK: ThemeContextValue = {
  mode: "light", resolved: "light", color: DEFAULT_APP_COLOR,
  tokens: deriveBrandTokens(DEFAULT_APP_COLOR, "light"),
  setMode: () => undefined, setColor: () => undefined, resetColor: () => undefined,
};

export function useTheme(): ThemeContextValue { return useContext(ThemeContext) ?? FALLBACK; }
