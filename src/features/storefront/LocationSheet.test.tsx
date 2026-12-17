import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { LocationSheet } from "./LocationSheet";
import type { PublicBranch } from "./types";

/**
 * Location permission is OPTIONAL (owner 2026-12-16): opening the
 * popup never asks the browser for location — only the customer's
 * tap on "Use My Current Location" does. City+branch are the
 * mandatory selection and manual picking is immediately available
 * in every permission state. Geolocation is mocked; the customer
 * stands in Mirpur (33.147, 73.751) beside "Mirpur Main". Branch
 * order is deliberately shuffled so sorting is proven, and one
 * Mirpur branch has no coordinates at all.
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
const locateButton = () =>
  screen.getByRole("button", { name: /Use My Current Location/ });
const tapLocate = () => fireEvent.click(locateButton());

function renderSheet(onConfirm = vi.fn(), current = null as never, mandatory = false) {
  return render(
    <LocationSheet
      open
      mandatory={mandatory}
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

describe("optional location permission (tap only, never on open)", () => {
  it("no automatic prompt on open — manual city+branch immediately available, Continue on manual pick", () => {
    const getCurrentPosition = mockGeolocation(nearMirpur);
    const onConfirm = vi.fn();
    renderSheet(onConfirm, null as never, true);
    expect(getCurrentPosition).not.toHaveBeenCalled();
    // Manual flow works straight away in the mandatory gate.
    fireEvent.focus(screen.getByLabelText("City"));
    fireEvent.click(screen.getByRole("option", { name: /Lahore/ }));
    fireEvent.focus(screen.getByLabelText("Branch"));
    fireEvent.click(screen.getByRole("option", { name: /Lahore Main/ }));
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(onConfirm).toHaveBeenCalledWith(
      expect.objectContaining({ branchCode: "l1", city: "Lahore" }),
    );
    expect(getCurrentPosition).not.toHaveBeenCalled();
    expect(sessionStorage.length).toBe(0); // no session flag logic
  });

  it("granted on tap: nearest city filled, branches sorted with plain distances, branch NOT auto-selected", async () => {
    const getCurrentPosition = mockGeolocation(nearMirpur);
    const onConfirm = vi.fn();
    renderSheet(onConfirm);
    expect(getCurrentPosition).not.toHaveBeenCalled();
    tapLocate();
    expect(getCurrentPosition).toHaveBeenCalledTimes(1);
    await screen.findByText(/Nearest city filled/);
    expect((screen.getByLabelText("City") as HTMLInputElement).value).toBe("Mirpur");
    // Explicit branch selection still required.
    expect((screen.getByLabelText("Branch") as HTMLInputElement).value).toBe("");
    expect(screen.getByRole("button", { name: "Open Store" })).toBeDisabled();
    expect(onConfirm).not.toHaveBeenCalled();
    fireEvent.focus(screen.getByLabelText("Branch"));
    const options = screen.getAllByRole("option").map((o) => o.textContent ?? "");
    expect(options).toHaveLength(3);
    expect(options[0]).toContain("Mirpur Main — under 100 m");
    expect(options[0]).toContain("Nearest");
    expect(options[1]).toMatch(/Mirpur Sector — 1\.\d km/);
    expect(options[2]).toContain("Mirpur Old");
    expect(options[2]).not.toMatch(/km| m\b/);
    fireEvent.click(screen.getByRole("option", { name: /Mirpur Main/ }));
    fireEvent.click(screen.getByRole("button", { name: "Open Store" }));
    expect(onConfirm).toHaveBeenCalledWith(
      expect.objectContaining({ branchCode: "m1", city: "Mirpur" }),
    );
    // Coordinates are never stored or exposed anywhere.
    expect(sessionStorage.length).toBe(0);
    expect(localStorage.length).toBe(0);
  });

  it("denied: small non-blocking message, manual flow completes, never re-prompts automatically", async () => {
    const getCurrentPosition = mockGeolocation((_ok, err) =>
      err({ code: 1, message: "denied" }),
    );
    const onConfirm = vi.fn();
    const first = renderSheet(onConfirm);
    expect(getCurrentPosition).not.toHaveBeenCalled();
    tapLocate();
    await screen.findByText("Location permission is off. Choose your city and branch.");
    expect(getCurrentPosition).toHaveBeenCalledTimes(1);
    fireEvent.focus(screen.getByLabelText("City"));
    fireEvent.click(screen.getByRole("option", { name: /Lahore/ }));
    fireEvent.focus(screen.getByLabelText("Branch"));
    fireEvent.click(screen.getByRole("option", { name: /Lahore Main/ }));
    fireEvent.click(screen.getByRole("button", { name: "Open Store" }));
    expect(onConfirm).toHaveBeenCalledWith(
      expect.objectContaining({ branchCode: "l1", city: "Lahore" }),
    );
    // Reopening never prompts on its own…
    first.unmount();
    renderSheet();
    expect(getCurrentPosition).toHaveBeenCalledTimes(1);
    // …only the customer's own tap asks again.
    tapLocate();
    expect(getCurrentPosition).toHaveBeenCalledTimes(2);
    await screen.findByText("Location permission is off. Choose your city and branch.");
  });

  it("device location unavailable: plain message, manual selection and Continue still work", async () => {
    mockGeolocation((_ok, err) => err({ code: 2, message: "unavailable" }));
    const onConfirm = vi.fn();
    renderSheet(onConfirm, null as never, true);
    tapLocate();
    await screen.findByText(
      "Location is not available on this device. Choose your city and branch.",
    );
    fireEvent.focus(screen.getByLabelText("City"));
    fireEvent.click(screen.getByRole("option", { name: /Mirpur/ }));
    fireEvent.focus(screen.getByLabelText("Branch"));
    fireEvent.click(screen.getByRole("option", { name: /Mirpur Main/ }));
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(onConfirm).toHaveBeenCalledWith(
      expect.objectContaining({ branchCode: "m1", city: "Mirpur" }),
    );
  });

  it("timeout on tap: locating state ends, plain message, nothing blocked or stuck loading", async () => {
    let fail: ((e: unknown) => void) | null = null;
    mockGeolocation((_ok, err) => {
      fail = err;
    });
    renderSheet();
    tapLocate();
    const locating = screen.getByRole("button", { name: /Finding your location/ });
    expect(locating).toBeDisabled();
    expect(screen.getByText("Finding your nearest branch…")).toBeTruthy();
    // Manual fields stay usable while locating.
    expect(screen.getByLabelText("City")).not.toBeDisabled();
    await act(async () => fail?.({ code: 3, message: "timeout" }));
    await screen.findByText(
      "Finding your location took too long. Choose your city and branch.",
    );
    expect(locateButton()).not.toBeDisabled();
    expect(screen.getByLabelText("City")).not.toBeDisabled();
  });

  it("unsupported browser: location action hidden, manual flow is the whole flow", () => {
    // No navigator.geolocation at all (afterEach deletes it).
    const onConfirm = vi.fn();
    renderSheet(onConfirm, null as never, true);
    expect(screen.queryByRole("button", { name: /Use My Current Location/ })).toBeNull();
    fireEvent.focus(screen.getByLabelText("City"));
    fireEvent.click(screen.getByRole("option", { name: /Lahore/ }));
    fireEvent.focus(screen.getByLabelText("Branch"));
    fireEvent.click(screen.getByRole("option", { name: /Lahore Main/ }));
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(onConfirm).toHaveBeenCalledWith(
      expect.objectContaining({ branchCode: "l1", city: "Lahore" }),
    );
  });

  it("changing city after locating clears the branch; distances follow the new city", async () => {
    mockGeolocation(nearMirpur);
    renderSheet();
    tapLocate();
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
    tapLocate();
    fireEvent.focus(screen.getByLabelText("City"));
    fireEvent.click(screen.getByRole("option", { name: /Lahore/ }));
    await act(async () => succeed?.({ coords: { latitude: 33.147, longitude: 73.751 } }));
    await screen.findByText(/Sorted by distance/);
    expect((screen.getByLabelText("City") as HTMLInputElement).value).toBe("Lahore");
  });

  it("no branch coordinates: no locate button, manual flow as §18", () => {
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
    expect(screen.queryByRole("button", { name: /Use My Current Location/ })).toBeNull();
    expect(getCurrentPosition).not.toHaveBeenCalled();
  });

  it("a locate result from a previous open is dropped after close + reopen, with no new prompt", async () => {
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
    expect(getCurrentPosition).not.toHaveBeenCalled();
    tapLocate();
    expect(getCurrentPosition).toHaveBeenCalledTimes(1);
    view.rerender(sheet(false));
    view.rerender(sheet(true));
    expect(locateButton()).not.toBeDisabled();
    await act(async () => succeed?.({ coords: { latitude: 33.147, longitude: 73.751 } }));
    expect((screen.getByLabelText("City") as HTMLInputElement).value).toBe("");
    expect(screen.queryByText(/Nearest city filled/)).toBeNull();
    expect(getCurrentPosition).toHaveBeenCalledTimes(1);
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
    tapLocate();
    await screen.findByText(/Choose your city/);
    expect((screen.getByLabelText("City") as HTMLInputElement).value).toBe("");
    expect(screen.getByLabelText("Branch")).toBeDisabled();
    fireEvent.focus(screen.getByLabelText("City"));
    fireEvent.click(screen.getByRole("option", { name: /Mirpur/ }));
    fireEvent.focus(screen.getByLabelText("Branch"));
    const options = screen.getAllByRole("option").map((o) => o.textContent ?? "");
    expect(options[0]).toContain("Old Main — under 100 m");
    expect(options[0]).toContain("Nearest");
  });

  it("saved location: no prompt, saved city+branch preselected, tap action still available", () => {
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
    expect(locateButton()).toBeTruthy();
  });
});

describe("E-06 branch-switch cart protection", () => {
  const current = {
    method: "delivery",
    branchCode: "l1",
    city: "Lahore",
    area: "Gulberg",
  } as never;
  function renderGuarded(onConfirm = vi.fn(), onStartFresh = vi.fn(), itemCount = 3) {
    render(
      <LocationSheet
        open
        shopName="Shop"
        branches={branches}
        current={current}
        cartGuard={{ branchCode: "l1", branchName: "Lahore Main", itemCount, onStartFresh }}
        onConfirm={onConfirm}
        onJustBrowse={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    return { onConfirm, onStartFresh };
  }
  function pickMirpurMain() {
    fireEvent.focus(screen.getByLabelText("City"));
    fireEvent.click(screen.getByRole("option", { name: /Mirpur/ }));
    fireEvent.focus(screen.getByLabelText("Branch"));
    fireEvent.click(screen.getByRole("option", { name: /Mirpur Main/ }));
  }

  it("same branch: no warning, one tap", () => {
    renderGuarded();
    expect(screen.queryByText(/stay saved for/)).toBeNull();
    expect(screen.getByRole("button", { name: "Open Store" })).not.toBeDisabled();
  });

  it("different branch with items warns plainly; Keep & switch preserves the old order", () => {
    const { onConfirm, onStartFresh } = renderGuarded();
    pickMirpurMain();
    expect(screen.getByText(/3 items in your order for Lahore Main/)).toBeInTheDocument();
    expect(screen.getByText(/will not\s+remove or change them/)).toBeInTheDocument();
    expect(screen.getByText(/never removed for you/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Keep my order & switch" }));
    expect(onConfirm).toHaveBeenCalledWith(expect.objectContaining({ branchCode: "m1" }));
    expect(onStartFresh).not.toHaveBeenCalled();
  });

  it("start fresh clears only on an explicit second tap", () => {
    const { onConfirm, onStartFresh } = renderGuarded();
    pickMirpurMain();
    fireEvent.click(
      screen.getByRole("button", { name: /Clear my Lahore Main order and start fresh/ }),
    );
    expect(onStartFresh).not.toHaveBeenCalled();
    expect(onConfirm).not.toHaveBeenCalled();
    fireEvent.click(
      screen.getByRole("button", { name: /Tap again to clear my Lahore Main order/ }),
    );
    expect(onStartFresh).toHaveBeenCalledTimes(1);
    expect(onConfirm).toHaveBeenCalledWith(expect.objectContaining({ branchCode: "m1" }));
  });

  it("empty cart switch stays one tap with no warning", () => {
    renderGuarded(vi.fn(), vi.fn(), 0);
    pickMirpurMain();
    expect(screen.queryByText(/stay saved for/)).toBeNull();
    expect(screen.getByRole("button", { name: "Open Store" })).not.toBeDisabled();
  });
});
