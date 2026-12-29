import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { HelpPopover } from "./help";
import { Field } from "./index";

const TEXT = "Commission is a percentage of each completed order.";

afterEach(() => {
  window.localStorage.clear();
  document.documentElement.lang = "en";
  document.documentElement.dir = "ltr";
});

describe("HelpPopover (Program B phase 1)", () => {
  it("opens on click, focuses the panel, Escape closes and restores focus", () => {
    render(<HelpPopover label="Commission" text={TEXT} />);
    const trigger = screen.getByRole("button", { name: "Help: Commission" });
    // Native button: Enter/Space activation comes from the platform.
    expect(trigger.tagName).toBe("BUTTON");
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(trigger);
    const panel = screen.getByRole("dialog", { name: /Explanation: Commission/ });
    expect(screen.getByText(TEXT)).toBeInTheDocument();
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    expect(document.activeElement).toBe(panel);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(document.activeElement).toBe(trigger);
  });

  it("outside pointer dismisses without stealing focus; toggle closes", () => {
    render(
      <div>
        <HelpPopover label="Commission" text={TEXT} />
        <button type="button">Elsewhere</button>
      </div>,
    );
    const trigger = screen.getByRole("button", { name: "Help: Commission" });
    fireEvent.click(trigger);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    fireEvent.pointerDown(screen.getByRole("button", { name: "Elsewhere" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    fireEvent.click(trigger);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    fireEvent.click(trigger);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("only one popover is open at a time", () => {
    render(
      <div>
        <HelpPopover label="Commission" text={TEXT} />
        <HelpPopover label="Grace period" text="Extra days." />
      </div>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Help: Commission" }));
    expect(screen.getByText(TEXT)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Help: Grace period" }));
    expect(screen.queryByText(TEXT)).not.toBeInTheDocument();
    expect(screen.getByText("Extra days.")).toBeInTheDocument();
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
  });

  it("English-only: no language switch inside the popover (owner ruling 2026-12-29)", () => {
    render(<HelpPopover label="Commission" text={TEXT} />);
    fireEvent.click(screen.getByRole("button", { name: "Help: Commission" }));
    expect(screen.getByText(TEXT)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "EN" })).not.toBeInTheDocument();
    expect(screen.queryByRole("group", { name: /language/i })).not.toBeInTheDocument();
    // The only control in the panel is Close.
    const panel = screen.getByRole("dialog");
    expect(panel.querySelectorAll("button")).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Close explanation" })).toBeInTheDocument();
  });

  it("Tab past the last control closes and returns focus to the icon (never strands in the portal)", () => {
    render(
      <div>
        <HelpPopover label="Commission" text={TEXT} />
        <button type="button">After</button>
      </div>,
    );
    const trigger = screen.getByRole("button", { name: "Help: Commission" });
    fireEvent.click(trigger);
    const panel = screen.getByRole("dialog");
    // Panel is height-bounded with internal scroll (measured
    // placement in help.tsx; jsdom has no layout to measure).
    expect(panel.className).toContain("overflow-y-auto");
    expect(panel.style.maxHeight).toContain("100dvh");
    // Tab from the last (only) control: close + focus back on the
    // icon, so the next Tab continues after it in page order.
    const closeBtn = screen.getByRole("button", { name: "Close explanation" });
    expect(closeBtn.className).toContain("min-w-touch");
    closeBtn.focus();
    fireEvent.keyDown(closeBtn, { key: "Tab" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(document.activeElement).toBe(trigger);
    // Shift+Tab before the first control does the same.
    fireEvent.click(trigger);
    const closeAgain = screen.getByRole("button", { name: "Close explanation" });
    closeAgain.focus();
    fireEvent.keyDown(closeAgain, { key: "Tab", shiftKey: true });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(document.activeElement).toBe(trigger);
  });

  it("Field renders the help icon beside the label, error stays visible", () => {
    render(
      <Field label="Commission rate" htmlFor="rate" help={TEXT} error="Enter a rate.">
        <input id="rate" />
      </Field>,
    );
    expect(screen.getByText("Enter a rate.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Help: Commission rate" }));
    expect(screen.getByText(TEXT)).toBeInTheDocument();
    // Opening help never focuses the field through the label.
    expect(document.activeElement).not.toBe(screen.getByLabelText("Commission rate"));
  });
});
