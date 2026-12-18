import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { LocationGate } from "./LocationGate";
import type { PublicBranch, StoreProfile } from "./types";

/**
 * Mandatory location gate (owner 2026-12-16): no valid city+branch
 * selection → no page content in the DOM and a non-dismissible
 * popup; Continue is the only way in.
 */
const channels = {
  dineIn: true,
  takeaway: true,
  whatsAppOrdering: false,
  delivery: true,
};
const branches: PublicBranch[] = [
  { name: "Main", code: "main", isMain: true, address: { city: "Mirpur", locality: "Cantt" }, latitude: 33.1475, longitude: 73.7515, channels },
  { name: "Sector F", code: "sector-f", address: { city: "Mirpur", locality: "Sector F" }, latitude: 33.16, longitude: 73.76, channels },
  { name: "Gulberg", code: "gulberg", address: { city: "Lahore", locality: "Gulberg" }, latitude: 31.55, longitude: 74.343, channels },
];
const profile = {
  slug: "shop",
  name: "Shop",
  descriptionShort: "Family recipes",
  digitalMenuEnabled: true,
  branches,
  theme: null,
} as unknown as StoreProfile;

function renderGate(props: Partial<Parameters<typeof LocationGate>[0]> = {}) {
  return render(
    <MemoryRouter initialEntries={["/s/shop"]}>
      <LocationGate slug="shop" profile={profile} branches={branches} {...props}>
        {() => <p>MENU CONTENT</p>}
      </LocationGate>
    </MemoryRouter>,
  );
}
const save = (branchCode: string, method = "delivery") =>
  localStorage.setItem(
    "dk.location.shop",
    JSON.stringify({ method, branchCode, city: "Mirpur", area: "Cantt" }),
  );

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  // Location is tap-only (owner 2026-12-16): opening the gate
  // never prompts, so no geolocation mock is needed by default.
});
afterEach(() => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  delete (navigator as any).geolocation;
  vi.restoreAllMocks();
});

describe("mandatory location gate", () => {
  it("first visit, multi-branch: menu absent, no X/Cancel, Escape+backdrop do nothing, Continue disabled until city+branch", () => {
    renderGate();
    expect(screen.getByRole("heading", { name: "Choose your location" })).toBeTruthy();
    expect(screen.queryByText("MENU CONTENT")).toBeNull();
    expect(screen.queryByRole("button", { name: "Close" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
    expect(screen.queryByRole("button", { name: /See menu|Just browse|Skip/i })).toBeNull();
    const cont = screen.getByRole("button", { name: "Continue" });
    expect(cont).toBeDisabled();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.getByRole("dialog")).toBeTruthy();
    // Backdrop is a plain aria-hidden div, not a button: clicking it
    // (the dialog's parent overlay) cannot dismiss.
    const overlay = screen.getByRole("dialog").parentElement!;
    fireEvent.click(overlay.firstElementChild!);
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(screen.queryByText("MENU CONTENT")).toBeNull();
    // City alone is not enough; branch completes it.
    fireEvent.focus(screen.getByLabelText("City"));
    fireEvent.click(screen.getByRole("option", { name: /Mirpur/ }));
    expect(cont).toBeDisabled();
    fireEvent.focus(screen.getByLabelText("Branch"));
    fireEvent.click(screen.getByRole("option", { name: /Sector F/ }));
    expect(cont).not.toBeDisabled();
    fireEvent.click(cont);
    expect(screen.getByText("MENU CONTENT")).toBeTruthy();
    expect(JSON.parse(localStorage.getItem("dk.location.shop") ?? "{}")).toMatchObject({
      method: "delivery",
      branchCode: "sector-f",
      city: "Mirpur",
    });
  });

  it("single eligible branch preselects city+branch but Continue is still required", () => {
    renderGate({ branches: [branches[0]!] });
    expect((screen.getByLabelText("City") as HTMLInputElement).value).toBe("Mirpur");
    expect((screen.getByLabelText("Branch") as HTMLInputElement).value).toBe("Main");
    // No silent bypass: menu is not there until Continue is tapped.
    expect(screen.queryByText("MENU CONTENT")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(screen.getByText("MENU CONTENT")).toBeTruthy();
  });

  it("valid saved selection: straight in, no popup (refresh / deep link)", () => {
    save("sector-f", "pickup");
    renderGate();
    expect(screen.getByText("MENU CONTENT")).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("stale saved branch: popup again with plain note, storage cleared, menu absent", () => {
    save("gone");
    renderGate();
    expect(screen.getByText(/no longer available/)).toBeTruthy();
    expect(screen.queryByText("MENU CONTENT")).toBeNull();
    expect(localStorage.getItem("dk.location.shop")).toBeNull();
    fireEvent.focus(screen.getByLabelText("City"));
    fireEvent.click(screen.getByRole("option", { name: /Lahore/ }));
    fireEvent.focus(screen.getByLabelText("Branch"));
    fireEvent.click(screen.getByRole("option", { name: /Gulberg/ }));
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(screen.getByText("MENU CONTENT")).toBeTruthy();
  });

  it("link naming a different branch re-asks, preselects the linked branch, Continue required", () => {
    save("main");
    const onConfirmed = vi.fn();
    renderGate({ requiredBranchCode: "gulberg", onConfirmed });
    expect(screen.queryByText("MENU CONTENT")).toBeNull();
    expect(screen.getByText(/You chose Main before/)).toBeTruthy();
    expect((screen.getByLabelText("City") as HTMLInputElement).value).toBe("Lahore");
    expect((screen.getByLabelText("Branch") as HTMLInputElement).value).toBe("Gulberg");
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(onConfirmed).toHaveBeenCalledWith(
      expect.objectContaining({ branchCode: "gulberg", city: "Lahore" }),
    );
    expect(screen.getByText("MENU CONTENT")).toBeTruthy();
  });

  it("back navigation after storage cleared re-gates (popstate re-read)", () => {
    save("main");
    renderGate();
    expect(screen.getByText("MENU CONTENT")).toBeTruthy();
    localStorage.clear();
    fireEvent(window, new PopStateEvent("popstate"));
    expect(screen.queryByText("MENU CONTENT")).toBeNull();
    expect(screen.getByRole("heading", { name: "Choose your location" })).toBeTruthy();
  });

  it("location denied after tap: plain note, manual city+branch still completes the gate", async () => {
    const getCurrentPosition = vi.fn((_ok: unknown, err: (e: unknown) => void) =>
      err({ code: 1, message: "denied" }),
    );
    Object.defineProperty(navigator, "geolocation", {
      configurable: true,
      value: { getCurrentPosition },
    });
    renderGate();
    // Opening the gate never prompts on its own.
    expect(getCurrentPosition).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /Use My Current Location/ }));
    expect(getCurrentPosition).toHaveBeenCalledTimes(1);
    await screen.findByText("Location permission is off. Choose your city and branch.");
    expect(screen.queryByText("MENU CONTENT")).toBeNull();
    fireEvent.focus(screen.getByLabelText("City"));
    fireEvent.click(screen.getByRole("option", { name: /Mirpur/ }));
    fireEvent.focus(screen.getByLabelText("Branch"));
    fireEvent.click(screen.getByRole("option", { name: /Main/ }));
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(screen.getByText("MENU CONTENT")).toBeTruthy();
  });

  it("branches still loading: Continue waits with a loading state, menu absent", () => {
    renderGate({ branchesLoading: true });
    expect(screen.getByText(/Loading branches/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Loading…" })).toBeDisabled();
    expect(screen.queryByText("MENU CONTENT")).toBeNull();
  });

  it("branch list failed with no fallback: compact error + Try again, still gated", () => {
    const onRetryBranches = vi.fn();
    renderGate({ branches: [], branchesError: true, onRetryBranches });
    expect(screen.getByText(/could not load the branches/)).toBeTruthy();
    expect(screen.queryByText("MENU CONTENT")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(onRetryBranches).toHaveBeenCalledTimes(1);
  });

  it("exempt: digital menu off, or no branch can take an order — page renders, no trap", () => {
    const off = renderGate({
      profile: { ...profile, digitalMenuEnabled: false } as StoreProfile,
    });
    expect(screen.getByText("MENU CONTENT")).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
    off.unmount();
    renderGate({
      branches: branches.map((b) => ({
        ...b,
        channels: { ...channels, delivery: false, takeaway: false, dineIn: false },
      })),
    });
    expect(screen.getByText("MENU CONTENT")).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("FA-RW-12 dine-in-only branch passes the gate honestly", () => {
  const dineOnly: PublicBranch[] = [
    {
      name: "Table House",
      code: "table-house",
      isMain: true,
      address: { city: "Mirpur", locality: "Cantt" },
      channels: { dineIn: true, takeaway: false, whatsAppOrdering: false, delivery: false },
    },
  ];

  it("single dine-in-only branch: preselected, Dine-in chosen, Continue opens the menu", () => {
    renderGate({ branches: dineOnly });
    expect(screen.queryByText("MENU CONTENT")).toBeNull();
    expect(screen.getByRole("button", { name: "Dine-in" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText(/Ordering is at your table/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(screen.getByText("MENU CONTENT")).toBeTruthy();
    expect(JSON.parse(localStorage.getItem("dk.location.shop") ?? "{}")).toMatchObject({
      method: "dinein",
      branchCode: "table-house",
    });
  });

  it("saved dine-in selection goes straight in on return", () => {
    save("table-house", "dinein");
    renderGate({ branches: dineOnly });
    expect(screen.getByText("MENU CONTENT")).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("mixed shop: dine-in-only branch is listed and selectable beside delivery branches", () => {
    renderGate({ branches: [branches[0]!, ...dineOnly] });
    fireEvent.focus(screen.getByLabelText("City"));
    fireEvent.click(screen.getByRole("option", { name: /Mirpur/ }));
    fireEvent.focus(screen.getByLabelText("Branch"));
    fireEvent.click(screen.getByRole("option", { name: /Table House/ }));
    // Picking the dine-in-only branch switches the method for the customer.
    expect(screen.getByRole("button", { name: "Dine-in" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(screen.getByText("MENU CONTENT")).toBeTruthy();
    expect(JSON.parse(localStorage.getItem("dk.location.shop") ?? "{}")).toMatchObject({
      method: "dinein",
      branchCode: "table-house",
    });
  });
});

describe("E-12 contact reachable at the gate", () => {
  it("call + WhatsApp are offered inside the mandatory popup", () => {
    renderGate({
      profile: {
        ...profile,
        phone: "05827 123456",
        whatsAppNumber: "+923009876543",
      } as StoreProfile,
    });
    expect(screen.queryByText("MENU CONTENT")).toBeNull();
    const call = screen.getByRole("link", { name: /Call 05827 123456/ });
    expect(call.getAttribute("href")).toBe("tel:05827123456");
    expect(
      screen.getByRole("link", { name: /WhatsApp/ }).getAttribute("href"),
    ).toContain("923009876543");
  });
});
