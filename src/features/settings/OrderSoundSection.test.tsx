import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { OrderSoundSection } from "./OrderSoundSection";

/** B8/UX-019: the sound choice is discoverable in Settings without
 *  waiting for an order toast, persists per device, can be tested, and
 *  states the hidden-tab limit plainly. AudioContext is mocked — jsdom
 *  has none — counting oscillators as "the sound played". */

const audio = vi.hoisted(() => ({ oscillators: 0 }));

class MockAudioContext {
  state = "running";
  currentTime = 0;
  destination = {};
  resume() {
    return Promise.resolve();
  }
  createOscillator() {
    audio.oscillators += 1;
    return {
      frequency: { value: 0 },
      type: "sine",
      connect: () => ({ connect: () => {} }),
      start: () => {},
      stop: () => {},
    };
  }
  createGain() {
    return {
      gain: {
        setValueAtTime: () => {},
        exponentialRampToValueAtTime: () => {},
      },
      connect: () => ({}),
    };
  }
}

beforeEach(() => {
  localStorage.clear();
  audio.oscillators = 0;
  vi.stubGlobal("AudioContext", MockAudioContext);
});

describe("OrderSoundSection", () => {
  it("starts off, turning on persists per device and plays once; off persists too", () => {
    render(<OrderSoundSection />);
    const on = screen.getByRole("button", { name: /Sound on/ });
    const off = screen.getByRole("button", { name: /Sound off/ });
    expect(off).toHaveAttribute("aria-pressed", "true");
    expect(on).toHaveAttribute("aria-pressed", "false");

    fireEvent.click(on);
    expect(localStorage.getItem("dk.orderSound")).toBe("on");
    expect(on).toHaveAttribute("aria-pressed", "true");
    expect(audio.oscillators).toBeGreaterThan(0);

    fireEvent.click(off);
    expect(localStorage.getItem("dk.orderSound")).toBe("muted");
    expect(off).toHaveAttribute("aria-pressed", "true");
  });

  it("reads the saved choice on a later visit", () => {
    localStorage.setItem("dk.orderSound", "on");
    render(<OrderSoundSection />);
    expect(screen.getByRole("button", { name: /Sound on/ })).toHaveAttribute("aria-pressed", "true");
  });

  it("Test sound plays even while sound is off, without changing the choice", () => {
    render(<OrderSoundSection />);
    fireEvent.click(screen.getByRole("button", { name: /Test sound/ }));
    expect(audio.oscillators).toBeGreaterThan(0);
    expect(localStorage.getItem("dk.orderSound")).toBeNull();
    expect(screen.getByRole("button", { name: /Sound off/ })).toHaveAttribute("aria-pressed", "true");
  });

  it("states the background limit honestly — no hidden-tab promise", () => {
    render(<OrderSoundSection />);
    expect(screen.getByText(/only while Dastarkhwan is open and showing/)).toBeInTheDocument();
    expect(screen.getByText(/tab is hidden/)).toBeInTheDocument();
    expect(screen.getByText(/phone is locked, there is no sound/)).toBeInTheDocument();
    expect(screen.getByText(/this device only/)).toBeInTheDocument();
  });
});
