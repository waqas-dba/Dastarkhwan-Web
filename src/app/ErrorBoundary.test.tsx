import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useNavigate } from "react-router-dom";
import { ErrorBoundary, RouteErrorBoundary } from "./ErrorBoundary";
import {
  setClientErrorReporter,
  type ClientErrorEvent,
} from "@/lib/errorReporting";

/** OPS-03: a render crash shows plain words + Try again / Reload
 *  inside the boundary (never a white screen), reports through the
 *  telemetry hook, and its copy never blames the server/connection.
 *  A failed lazy chunk keeps the "new version" copy with reload
 *  only. Navigating away clears a route boundary's failure. */

let shouldThrow = true;
function Bomb({ message = "kaboom in render" }: { message?: string }) {
  if (shouldThrow) throw new Error(message);
  return <div>Recovered page</div>;
}

let events: ClientErrorEvent[] = [];
let consoleSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  shouldThrow = true;
  events = [];
  setClientErrorReporter((event) => events.push(event));
  // React logs caught render errors; keep test output readable.
  consoleSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  consoleSpy.mockRestore();
  setClientErrorReporter(null);
});

describe("ErrorBoundary (OPS-03)", () => {
  it("render crash shows plain-words fallback with Try again + Reload, not server-down copy", () => {
    render(
      <ErrorBoundary>
        <Bomb />
      </ErrorBoundary>,
    );
    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(screen.getByText("This page hit a problem")).toBeInTheDocument();
    expect(screen.getByText(/not your internet connection/i)).toBeInTheDocument();
    expect(screen.queryByText(/cannot reach the server/i)).toBeNull();
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reload the page" })).toBeInTheDocument();
    // Reported once, as a render error, through the pluggable hook.
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ kind: "render", message: "kaboom in render" });
  });

  it("Try again re-renders the page once it can succeed", () => {
    render(
      <ErrorBoundary>
        <Bomb />
      </ErrorBoundary>,
    );
    shouldThrow = false;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(screen.getByText("Recovered page")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("failed lazy chunk gets new-version copy and reload only (retry cannot recover a cached rejection)", () => {
    render(
      <ErrorBoundary>
        <Bomb message="Failed to fetch dynamically imported module: /assets/Page-abc.js" />
      </ErrorBoundary>,
    );
    expect(screen.getByText(/new version of Dastarkhwan/i)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    expect(screen.getByRole("button", { name: "Reload the page" })).toBeInTheDocument();
  });

  it("failed CSS preload (Vite stale-deploy shape) gets new-version copy and reload only", () => {
    render(
      <ErrorBoundary>
        <Bomb message="Unable to preload CSS for /assets/index-a1b2c3d4.css" />
      </ErrorBoundary>,
    );
    expect(screen.getByText(/new version of Dastarkhwan/i)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    expect(screen.getByRole("button", { name: "Reload the page" })).toBeInTheDocument();
  });

  it("healthy children render untouched (no fallback UI on normal pages)", () => {
    shouldThrow = false;
    render(
      <ErrorBoundary>
        <Bomb />
      </ErrorBoundary>,
    );
    expect(screen.getByText("Recovered page")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(events).toHaveLength(0);
  });

  it("route boundary clears its failure on navigation to another page", () => {
    function GoElsewhere() {
      const navigate = useNavigate();
      return (
        <button type="button" onClick={() => navigate("/other")}>
          Go elsewhere
        </button>
      );
    }
    render(
      <MemoryRouter initialEntries={["/broken"]}>
        <GoElsewhere />
        <Routes>
          <Route
            path="/broken"
            element={
              <RouteErrorBoundary>
                <Bomb />
              </RouteErrorBoundary>
            }
          />
          <Route
            path="/other"
            element={
              <RouteErrorBoundary>
                <div>Other page</div>
              </RouteErrorBoundary>
            }
          />
        </Routes>
      </MemoryRouter>,
    );
    expect(screen.getByText("This page hit a problem")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Go elsewhere" }));
    expect(screen.getByText("Other page")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
