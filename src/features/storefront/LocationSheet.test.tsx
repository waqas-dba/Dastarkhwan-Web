import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { LocationSheet } from "./LocationSheet";
import type { PublicBranch } from "./types";

/**
 * §19 automatic current location. Geolocation is mocked; the
 * customer stands in Mirpur (33.147, 73.751) beside "Mirpur Main".
 * Branch order is deliberately shuffled so sorting is proven, and
 * one Mirpur branch has no coordinates at all.
 */
const channels = {
  dineIn: false,
  takeaway: true,
  whatsAppOrdering: false,
  delivery: true,
};
const branches: PublicBranch[] = [
  { name: "Lahore Main", code: "l1", address: { city: "Lahore", locality: "Gulberg" }, latitude: 31.55, longitude: 74.343, channels },
  { name: "Mirpur Sector", code: "m2", address: { city: "Mirpur", locality: "Sector F" }, latitude: 33.16, longitude: 73.76, channels },
  { name: "Mirpur Old", code: "m3", address: { city: "Mirpur", locality: "Bhimber Road" }, latitude: null, longitude: null, channels },
  { name: "Mirpur Main", code: "m1", address: { city: "Mirpur", locality: "Cantt" }, latitude: 33.1475, longitude: 73.7515, channels },
];

function mockGeolocation(impl: (ok: (p: unknown) => void, err: (e: unknown) => void) => void) {
  const getCurrentPosition = vi.fn(impl);
  Object.defineProperty(navigator, "geolocation", {
    configurable: true,
    value: { getCurrentPosition },
  });
  return getCurrentPosition;
}
const nearMirpur = (ok: (p: unknown) => void) =>
  ok({ coords: { latitude: 33.147, longitude: 73.751 } });

function renderSheet(onConfirm = vi.fn(), current = null as never) {
  return render(
    <LocationSheet
      open
      shopName="Shop"
      branches={branches}
      current={current}
      onConfirm={onConfirm}
      onJustBrowse={vi.fn()}
      onClose={vi.fn()}
    />,
  );
}

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
});
afterEach(() => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  delete (navigator as any).geolocation;
  vi.restoreAllMocks();
});

describe("§19 automatic current location", () => {
  it("auto-locates on first open: nearest city filled, branches sorted with plain distances, branch NOT auto-selected", async () => {
    const getCurrentPosition = mockGeolocation(nearMirpur);
    const onConfirm = vi.fn();
    renderSheet(onConfirm);
    expect(getCurrentPosition).toHaveBeenCalledTimes(1);
    await screen.findByText(/Nearest city filled/);
    // City auto-populated from the nearest branch's real address.
    expect((screen.getByLabelText("City") as HTMLInputElement).value).toBe("Mirpur");
    // Confirm still required: no branch preselected, Open Store off.
    expect((screen.getByLabelText("Branch") as HTMLInputElement).value).toBe("");
    expect(screen.getByRole("button", { name: "Open Store" })).toBeDisabled();
    expect(onConfirm).not.toHaveBeenCalled();
    // Sorted nearest-first; coordinate-less branch last, no fake
    // distance; the far city is filtered out by the filled city.
    fireEvent.focus(screen.getByLabelText("Branch"));
    const options = screen.getAllByRole("option").map((o) => o.textContent ?? "");
    expect(options).toHaveLength(3);
    expect(options[0]).toContain("Mirpur Main — under 100 m");
    expect(options[0]).toContain("Nearest");
    expect(options[1]).toMatch(/Mirpur Sector — 1\.\d km/);
    expect(options[2]).toContain("Mirpur Old");
    expect(options[2]).not.toMatch(/km| m\b/);
    // Customer taps the branch, then confirms — only then it opens.
    fireEvent.click(screen.getByRole("option", { name: /Mirpur Main/ }));
    fireEvent.click(screen.getByRole("button", { name: "Open Store" }));
    expect(onConfirm).toHaveBeenCalledWith(
      expect.objectContaining({ branchCode: "m1", city: "Mirpur" }),
    );
    // Customer coordinates are never stored anywhere.
    const stored = [...Array(sessionStorage.length)].map((_, i) =>
      sessionStorage.getItem(sessionStorage.key(i) ?? ""),
    );
    expect(stored.join(" ")).not.toContain("33.147");
    expect(localStorage.length).toBe(0);
  });

  it("denied: plain message, manual flow unchanged, no auto re-prompt in the same session", async () => {
    const getCurrentPosition = mockGeolocation((_ok, err) =>
      err({ code: 1, message: "denied" }),
    );
    const onConfirm = vi.fn();
    const first = renderSheet(onConfirm);
    await screen.findByText("Location not available. Choose your city.");
    expect(getCurrentPosition).toHaveBeenCalledTimes(1);
    // Manual city + branch search still completes the flow.
    fireEvent.focus(screen.getByLabelText("City"));
    fireEvent.click(screen.getByRole("option", { name: /Lahore/ }));
    fireEvent.focus(screen.getByLabelText("Branch"));
    fireEvent.click(screen.getByRole("option", { name: /Lahore Main/ }));
    fireEvent.click(screen.getByRole("button", { name: "Open Store" }));
    expect(onConfirm).toHaveBeenCalledWith(
      expect.objectContaining({ branchCode: "l1", city: "Lahore" }),
    );
    // Reopening in the same session does not prompt again…
    first.unmount();
    renderSheet();
    expect(getCurrentPosition).toHaveBeenCalledTimes(1);
    // …but the customer's own tap on the button retries explicitly.
    fireEvent.click(screen.getByRole("button", { name: /Use my location/ }));
    expect(getCurrentPosition).toHaveBeenCalledTimes(2);
    await screen.findByText("Location not available. Choose your city.");
  });

  it("timeout via the button: locating state, then plain message, nothing blocked", async () => {
    sessionStorage.setItem("dk.location.autoAttempted", "1"); // skip auto
    let fail: ((e: unknown) => void) | null = null;
    mockGeolocation((_ok, err) => {
      fail = err;
    });
    renderSheet();
    fireEvent.click(screen.getByRole("button", { name: /Use my location/ }));
    const locating = screen.getByRole("button", { name: /Finding your location/ });
    expect(locating).toBeDisabled();
    expect(screen.getByText("Finding your nearest branch…")).toBeTruthy();
    await act(async () => fail?.({ code: 3, message: "timeout" }));
    await screen.findByText("Location not available. Choose your city.");
    expect(screen.getByLabelText("City")).not.toBeDisabled();
  });

  it("changing city after locating clears the branch; distances follow the new city", async () => {
    mockGeolocation(nearMirpur);
    renderSheet();
    await screen.findByText(/Nearest city filled/);
    fireEvent.focus(screen.getByLabelText("Branch"));
    fireEvent.click(screen.getByRole("option", { name: /Mirpur Main/ }));
    expect(screen.getByRole("button", { name: "Open Store" })).not.toBeDisabled();
    fireEvent.focus(screen.getByLabelText("City"));
    fireEvent.click(screen.getByRole("option", { name: /Lahore/ }));
    expect((screen.getByLabelText("Branch") as HTMLInputElement).value).toBe("");
    expect(screen.getByRole("button", { name: "Open Store" })).toBeDisabled();
    fireEvent.focus(screen.getByLabelText("Branch"));
    expect(screen.getByRole("option", { name: /Lahore Main — 1\d\d km/ })).toBeTruthy();
  });

  it("a manual city pick while locating is never overridden by the late result", async () => {
    let succeed: ((p: unknown) => void) | null = null;
    mockGeolocation((ok) => {
      succeed = ok;
    });
    renderSheet();
    fireEvent.focus(screen.getByLabelText("City"));
    fireEvent.click(screen.getByRole("option", { name: /Lahore/ }));
    await act(async () => succeed?.({ coords: { latitude: 33.147, longitude: 73.751 } }));
    await screen.findByText(/Sorted by distance/);
    expect((screen.getByLabelText("City") as HTMLInputElement).value).toBe("Lahore");
  });

  it("no branch coordinates: no locate button, no geolocation prompt, manual flow as §18", () => {
    const getCurrentPosition = mockGeolocation(nearMirpur);
    render(
      <LocationSheet
        open
        shopName="Shop"
        branches={branches.map((b) => ({ ...b, latitude: null, longitude: null }))}
        current={null}
        onConfirm={vi.fn()}
        onJustBrowse={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    expect(screen.queryByRole("button", { name: /Use my location/ })).toBeNull();
    expect(getCurrentPosition).not.toHaveBeenCalled();
  });

  it("a locate result from a previous open is dropped after close + reopen", async () => {
    let succeed: ((p: unknown) => void) | null = null;
    const getCurrentPosition = mockGeolocation((ok) => {
      succeed = ok;
    });
    const sheet = (open: boolean) => (
      <LocationSheet
        open={open}
        shopName="Shop"
        branches={branches}
        current={null}
        onConfirm={vi.fn()}
        onJustBrowse={vi.fn()}
        onClose={vi.fn()}
      />
    );
    const view = render(sheet(true));
    expect(getCurrentPosition).toHaveBeenCalledTimes(1);
    view.rerender(sheet(false));
    view.rerender(sheet(true));
    // The reopened popup is not stuck in the old locating state…
    expect(screen.getByRole("button", { name: /Use my location/ })).not.toBeDisabled();
    await act(async () => succeed?.({ coords: { latitude: 33.147, longitude: 73.751 } }));
    // …and the stale result does not fill the city behind the
    // customer's back; distances from the previous open stay cleared.
    expect((screen.getByLabelText("City") as HTMLInputElement).value).toBe("");
    expect(screen.queryByText(/Nearest city filled/)).toBeNull();
    expect(getCurrentPosition).toHaveBeenCalledTimes(1); // no re-prompt either
  });

  it("no auto prompt after a manual pick, even if branch coordinates arrive late", () => {
    const getCurrentPosition = mockGeolocation(nearMirpur);
    const sheet = (list: PublicBranch[]) => (
      <LocationSheet
        open
        shopName="Shop"
        branches={list}
        current={null}
        onConfirm={vi.fn()}
        onJustBrowse={vi.fn()}
        onClose={vi.fn()}
      />
    );
    // First render: branches without coordinates (profile payload) —
    // no auto attempt; the customer picks a city manually.
    const view = render(
      sheet(branches.map((b) => ({ ...b, latitude: null, longitude: null }))),
    );
    fireEvent.focus(screen.getByLabelText("City"));
    fireEvent.click(screen.getByRole("option", { name: /Lahore/ }));
    // Merged branch data with coordinates arrives: the permission
    // prompt must not interrupt the manual flow already under way.
    view.rerender(sheet(branches));
    expect(getCurrentPosition).not.toHaveBeenCalled();
    expect((screen.getByLabelText("City") as HTMLInputElement).value).toBe("Lahore");
  });

  it("nearest branch has no city: note asks for the city, branch stays gated on it", async () => {
    mockGeolocation(nearMirpur);
    const legacy: PublicBranch[] = [
      { name: "Old Main", code: "o1", address: { city: null, locality: "Cantt" }, latitude: 33.1475, longitude: 73.7515, channels },
      ...branches,
    ];
    render(
      <LocationSheet
        open
        shopName="Shop"
        branches={legacy}
        current={null}
        onConfirm={vi.fn()}
        onJustBrowse={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    await screen.findByText(/Choose your city/);
    expect((screen.getByLabelText("City") as HTMLInputElement).value).toBe("");
    expect(screen.getByLabelText("Branch")).toBeDisabled();
    // Picking the city keeps the legacy nearest branch reachable,
    // sorted first with its real distance.
    fireEvent.focus(screen.getByLabelText("City"));
    fireEvent.click(screen.getByRole("option", { name: /Mirpur/ }));
    fireEvent.focus(screen.getByLabelText("Branch"));
    const options = screen.getAllByRole("option").map((o) => o.textContent ?? "");
    expect(options[0]).toContain("Old Main — under 100 m");
    expect(options[0]).toContain("Nearest");
  });

  it("saved location: no auto prompt, saved city+branch preselected as before", () => {
    const getCurrentPosition = mockGeolocation(nearMirpur);
    renderSheet(vi.fn(), {
      method: "delivery",
      branchCode: "l1",
      city: "Lahore",
      area: "Gulberg",
    } as never);
    expect(getCurrentPosition).not.toHaveBeenCalled();
    expect((screen.getByLabelText("City") as HTMLInputElement).value).toBe("Lahore");
    expect(screen.getByRole("button", { name: "Open Store" })).not.toBeDisabled();
    // The explicit button is still available.
    expect(screen.getByRole("button", { name: /Use my location/ })).toBeTruthy();
  });
});
