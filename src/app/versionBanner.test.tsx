import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { VersionRefreshBanner, releaseChanged } from "./versionBanner";

const state = vi.hoisted(() => ({ api: vi.fn() }));
vi.mock("@/lib/api/client", () => ({
  apiRequest: (...args: unknown[]) => state.api(...args),
}));

let now = 1_000_000;

beforeEach(() => {
  state.api.mockReset();
  now = 1_000_000;
  vi.spyOn(Date, "now").mockImplementation(() => now);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("releaseChanged (VER-04)", () => {
  it("only real, different stamps count as a new release", () => {
    expect(releaseChanged("abc1234", "def5678")).toBe(true);
    expect(releaseChanged("abc1234", "abc1234")).toBe(false);
    expect(releaseChanged("unknown", "def5678")).toBe(false);
    expect(releaseChanged("abc1234", "unknown")).toBe(false);
    expect(releaseChanged(null, "def5678")).toBe(false);
    expect(releaseChanged("abc1234", null)).toBe(false);
  });
});

describe("VersionRefreshBanner", () => {
  it("banners on focus when the release changed; Later dismisses that release", async () => {
    state.api.mockResolvedValue({ service: "dastarkhwan-web", version: "1.0.0", commit: "abc1234" });
    render(<VersionRefreshBanner />);
    await waitFor(() => expect(state.api).toHaveBeenCalledTimes(1));
    expect(screen.queryByText(/new version/i)).toBeNull();

    // Same release on focus: still no banner (throttle passed).
    now += 61_000;
    fireEvent.focus(window);
    await waitFor(() => expect(state.api).toHaveBeenCalledTimes(2));
    expect(screen.queryByText(/new version/i)).toBeNull();

    // New release deployed; next focus banners, non-blocking.
    state.api.mockResolvedValue({ service: "dastarkhwan-web", version: "1.0.0", commit: "def5678" });
    now += 61_000;
    fireEvent.focus(window);
    expect(await screen.findByText(/new version of Dastarkhwan is available/i)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Refresh now" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Later" }));
    expect(screen.queryByText(/new version/i)).toBeNull();
  });

  it("focus checks are throttled and failures stay silent", async () => {
    state.api.mockRejectedValue(new Error("down"));
    render(<VersionRefreshBanner />);
    await waitFor(() => expect(state.api).toHaveBeenCalledTimes(1));
    fireEvent.focus(window);
    fireEvent.focus(window);
    // Inside the throttle window: no extra requests, no banner, no error UI.
    expect(state.api).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/new version/i)).toBeNull();
  });

  it("an unstamped answer does not lock the baseline: first stamp baselines, next change banners", async () => {
    state.api.mockResolvedValue({ commit: "unknown" });
    render(<VersionRefreshBanner />);
    await waitFor(() => expect(state.api).toHaveBeenCalledTimes(1));
    // First stamped answer re-baselines silently (no banner yet)…
    state.api.mockResolvedValue({ commit: "def5678" });
    now += 61_000;
    fireEvent.focus(window);
    await waitFor(() => expect(state.api).toHaveBeenCalledTimes(2));
    expect(screen.queryByText(/new version/i)).toBeNull();
    // …and a later different stamp banners as usual.
    state.api.mockResolvedValue({ commit: "abc1234" });
    now += 61_000;
    fireEvent.focus(window);
    expect(await screen.findByText(/new version of Dastarkhwan is available/i)).toBeTruthy();
  });
});
