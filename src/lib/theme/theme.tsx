import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import {
  DEFAULT_APP_COLOR,
  brandCssVars,
  deriveBrandTokens,
  isValidHex,
  type BrandTokens,
  type ResolvedMode,
} from "./color";

/**
 * App appearance preference (owner directive 2026-12-10): Light / Dark /
 * System (default System) + a custom "App colour". There is NO backend
 * user-preference API (the only server theme is the storefront's published
 * shop theme), so this is a per-device preference in localStorage.
 *
 * No-flash: index.html carries a small inline script that runs before first
 * paint — it resolves the mode, sets the `dark` class, and applies the
 * cached brand variables this provider last computed (both modes are cached
 * under VARS_KEY, so a system-mode user whose OS flipped overnight still
 * gets the right set). This provider then takes over and keeps everything
 * in sync, including live OS changes while in System mode.
 */

export type ThemeMode = "light" | "dark" | "system";

export const MODE_KEY = "dk.theme.mode";
export const COLOR_KEY = "dk.theme.color";
export const VARS_KEY = "dk.theme.vars.v1";

export function parseMode(raw: string | null): ThemeMode {
  return raw === "light" || raw === "dark" || raw === "system" ? raw : "system";
}

export function resolveMode(mode: ThemeMode, systemPrefersDark: boolean): ResolvedMode {
  if (mode === "system") return systemPrefersDark ? "dark" : "light";
  return mode;
}

function readStored(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null; // storage blocked (private mode etc.) — preference just won't persist
  }
}

function writeStored(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    /* non-fatal: the choice still applies for this session */
  }
}

function systemPrefersDark(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-color-scheme: dark)").matches
  );
}

/** Apply mode + brand variables to <html>. Exported for tests. */
export function applyTheme(resolved: ResolvedMode, tokens: BrandTokens): void {
  const root = document.documentElement;
  root.classList.toggle("dark", resolved === "dark");
  root.style.colorScheme = resolved;
  for (const [name, value] of Object.entries(brandCssVars(tokens))) {
    root.style.setProperty(name, value);
  }
}

/** Cache both modes' variable maps for index.html's pre-paint script. */
function cacheVars(color: string): void {
  const cache = {
    light: brandCssVars(deriveBrandTokens(color, "light")),
    dark: brandCssVars(deriveBrandTokens(color, "dark")),
  };
  writeStored(VARS_KEY, JSON.stringify(cache));
}

interface ThemeContextValue {
  mode: ThemeMode;
  resolved: ResolvedMode;
  /** The colour the user picked (before per-mode contrast derivation). */
  color: string;
  /** Derived tokens for the current mode (what is actually on screen). */
  tokens: BrandTokens;
  setMode: (mode: ThemeMode) => void;
  setColor: (hex: string) => void;
  resetColor: () => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [mode, setModeState] = useState<ThemeMode>(() => parseMode(readStored(MODE_KEY)));
  const [color, setColorState] = useState<string>(() => {
    const stored = readStored(COLOR_KEY);
    return stored && isValidHex(stored) ? stored.toUpperCase() : DEFAULT_APP_COLOR;
  });
  const [systemDark, setSystemDark] = useState<boolean>(systemPrefersDark);

  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const query = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, []);

  const resolved = resolveMode(mode, systemDark);
  const tokens = useMemo(() => deriveBrandTokens(color, resolved), [color, resolved]);

  useEffect(() => {
    applyTheme(resolved, tokens);
  }, [resolved, tokens]);

  const setMode = useCallback((next: ThemeMode) => {
    setModeState(next);
    writeStored(MODE_KEY, next);
  }, []);

  const setColor = useCallback((hex: string) => {
    if (!isValidHex(hex)) return;
    const normalized = hex.toUpperCase();
    setColorState(normalized);
    writeStored(COLOR_KEY, normalized);
    cacheVars(normalized);
  }, []);

  const resetColor = useCallback(() => {
    setColorState(DEFAULT_APP_COLOR);
    writeStored(COLOR_KEY, DEFAULT_APP_COLOR);
    cacheVars(DEFAULT_APP_COLOR);
  }, []);

  // Keep the pre-paint cache present even if the user never opens Settings
  // (e.g. first visit: index.html had nothing cached and CSS defaults —
  // which equal the derived defaults — covered the first paint).
  useEffect(() => {
    cacheVars(color);
    // Only on mount / colour change; cacheVars is stable module code.
  }, [color]);

  const value = useMemo<ThemeContextValue>(
    () => ({ mode, resolved, color, tokens, setMode, setColor, resetColor }),
    [mode, resolved, color, tokens, setMode, setColor, resetColor],
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

/** Fallback when a shell is rendered without the provider (isolated tests):
 *  appearance is a cosmetic per-device preference, so an inert toggle is
 *  better than crashing the screen. The real app always mounts the
 *  provider at the root (src/app/providers.tsx). */
const FALLBACK: ThemeContextValue = {
  mode: "system",
  resolved: "light",
  color: DEFAULT_APP_COLOR,
  tokens: deriveBrandTokens(DEFAULT_APP_COLOR, "light"),
  setMode: () => undefined,
  setColor: () => undefined,
  resetColor: () => undefined,
};

export function useTheme(): ThemeContextValue {
  return useContext(ThemeContext) ?? FALLBACK;
}
