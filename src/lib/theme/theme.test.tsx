import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { MODE_KEY, ThemeProvider, parseMode, resolveMode, useTheme } from "./theme";

function Probe() {
  const { mode, resolved, setMode } = useTheme();
  return <div><p>{mode}/{resolved}</p><button onClick={() => setMode("dark")}>go dark</button><button onClick={() => setMode("light")}>go light</button></div>;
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
