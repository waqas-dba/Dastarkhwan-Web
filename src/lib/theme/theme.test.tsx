import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { COLOR_KEY, LEGACY_DEFAULT_COLOR, MODE_KEY, ThemeProvider, VARS_KEY, parseColor, parseMode, resolveMode, useTheme } from "./theme";
import { DEFAULT_APP_COLOR } from "./color";

function Probe() {
  const { mode, resolved, color, setMode } = useTheme();
  return <div><p>{mode}/{resolved}</p><p>{color}</p><button onClick={() => setMode("dark")}>go dark</button><button onClick={() => setMode("light")}>go light</button></div>;
}

beforeEach(() => {
  localStorage.clear();
  document.documentElement.className = "";
  document.documentElement.removeAttribute("style");
});

describe("manual appearance modes", () => {
  it("only parses Light and Dark, defaulting unknown values to Light", () => {
    expect(parseMode(null)).toBe("light");
    expect(parseMode("junk")).toBe("light");
    expect(parseMode("system")).toBe("light");
    expect(parseMode("dark")).toBe("dark");
    expect(resolveMode("dark")).toBe("dark");
    expect(resolveMode("light")).toBe("light");
  });

  it("defaults to Light and explicitly applies a stored Dark selection", () => {
    window.matchMedia = () => { throw new Error("system appearance must not be read"); };
    const { unmount } = render(<ThemeProvider><Probe /></ThemeProvider>);
    expect(screen.getByText("light/light")).toBeInTheDocument();
    expect(document.documentElement.classList.contains("dark")).toBe(false);
    unmount();

    localStorage.setItem(MODE_KEY, "dark");
    render(<ThemeProvider><Probe /></ThemeProvider>);
    expect(screen.getByText("dark/dark")).toBeInTheDocument();
    expect(document.documentElement.classList.contains("dark")).toBe(true);
  });

  it("migrates the old shipped default colour to Dastarkhwan green, keeping real choices", () => {
    expect(parseColor(LEGACY_DEFAULT_COLOR)).toBe(DEFAULT_APP_COLOR);
    expect(parseColor("#c33922")).toBe(DEFAULT_APP_COLOR);
    expect(parseColor("#0F766E")).toBe("#0F766E");
    expect(parseColor(null)).toBe(DEFAULT_APP_COLOR);
    expect(parseColor("junk")).toBe(DEFAULT_APP_COLOR);

    localStorage.setItem(COLOR_KEY, LEGACY_DEFAULT_COLOR);
    render(<ThemeProvider><Probe /></ThemeProvider>);
    expect(screen.getByText(DEFAULT_APP_COLOR)).toBeInTheDocument();
    // Migrated value persisted, and the cached CSS vars refreshed off tomato.
    expect(localStorage.getItem(COLOR_KEY)).toBe(DEFAULT_APP_COLOR);
    expect(localStorage.getItem(VARS_KEY)).not.toContain("C33922");
    expect(localStorage.getItem(VARS_KEY)).not.toContain("195 57 34");
  });

  it("persists a manual switch and updates the document palette", () => {
    render(<ThemeProvider><Probe /></ThemeProvider>);
    fireEvent.click(screen.getByText("go dark"));
    expect(localStorage.getItem(MODE_KEY)).toBe("dark");
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    fireEvent.click(screen.getByText("go light"));
    expect(localStorage.getItem(MODE_KEY)).toBe("light");
    expect(document.documentElement.classList.contains("dark")).toBe(false);
  });
});
