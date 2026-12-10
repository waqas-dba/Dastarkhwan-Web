import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  COLOR_KEY,
  MODE_KEY,
  ThemeProvider,
  VARS_KEY,
  parseMode,
  resolveMode,
  useTheme,
} from "./theme";

function mockSystemDark(dark: boolean) {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: dark,
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
}

function Probe() {
  const { mode, resolved, color, setMode, setColor, resetColor } = useTheme();
  return (
    <div>
      <p>
        {mode}/{resolved}/{color}
      </p>
      <button onClick={() => setMode("dark")}>go dark</button>
      <button onClick={() => setMode("light")}>go light</button>
      <button onClick={() => setColor("#175CD3")}>go blue</button>
      <button onClick={resetColor}>reset colour</button>
    </div>
  );
}

beforeEach(() => {
  localStorage.clear();
  document.documentElement.className = "";
  document.documentElement.removeAttribute("style");
  mockSystemDark(false);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("mode resolution", () => {
  it("parseMode defaults to system for missing/garbage values", () => {
    expect(parseMode(null)).toBe("system");
    expect(parseMode("junk")).toBe("system");
    expect(parseMode("dark")).toBe("dark");
    expect(parseMode("light")).toBe("light");
    expect(parseMode("system")).toBe("system");
  });

  it("resolveMode follows the OS only in system mode", () => {
    expect(resolveMode("system", true)).toBe("dark");
    expect(resolveMode("system", false)).toBe("light");
    expect(resolveMode("dark", false)).toBe("dark");
    expect(resolveMode("light", true)).toBe("light");
  });

  it("system mode with a dark OS renders dark and sets the class", () => {
    mockSystemDark(true);
    render(
      <ThemeProvider>
        <Probe />
      </ThemeProvider>,
    );
    expect(screen.getByText("system/dark/#145A46")).toBeInTheDocument();
    expect(document.documentElement.classList.contains("dark")).toBe(true);
  });
});

describe("persistence", () => {
  it("restores saved mode and colour, applying brand variables", () => {
    localStorage.setItem(MODE_KEY, "dark");
    localStorage.setItem(COLOR_KEY, "#175CD3");
    render(
      <ThemeProvider>
        <Probe />
      </ThemeProvider>,
    );
    expect(screen.getByText("dark/dark/#175CD3")).toBeInTheDocument();
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    // Blue lightened for dark mode (derived), as an "R G B" triplet.
    expect(document.documentElement.style.getPropertyValue("--color-brand")).toBe("75 134 235");
  });

  it("ignores a saved colour that is not a hex value", () => {
    localStorage.setItem(COLOR_KEY, "red; background: url(x)");
    render(
      <ThemeProvider>
        <Probe />
      </ThemeProvider>,
    );
    expect(screen.getByText("system/light/#145A46")).toBeInTheDocument();
  });

  it("saving mode/colour persists them and caches both modes' variables", () => {
    render(
      <ThemeProvider>
        <Probe />
      </ThemeProvider>,
    );
    fireEvent.click(screen.getByText("go dark"));
    expect(localStorage.getItem(MODE_KEY)).toBe("dark");
    expect(document.documentElement.classList.contains("dark")).toBe(true);

    fireEvent.click(screen.getByText("go blue"));
    expect(localStorage.getItem(COLOR_KEY)).toBe("#175CD3");
    const cached = JSON.parse(localStorage.getItem(VARS_KEY) ?? "null") as {
      light: Record<string, string>;
      dark: Record<string, string>;
    };
    expect(cached.light["--color-brand"]).toBe("23 92 211");
    expect(cached.dark["--color-brand"]).toBe("75 134 235");

    fireEvent.click(screen.getByText("reset colour"));
    expect(localStorage.getItem(COLOR_KEY)).toBe("#145A46");

    fireEvent.click(screen.getByText("go light"));
    expect(localStorage.getItem(MODE_KEY)).toBe("light");
    expect(document.documentElement.classList.contains("dark")).toBe(false);
  });
});
