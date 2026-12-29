import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { HelpPopover } from "./help";
import { Field } from "./index";
import { LanguageProvider, useLanguage } from "@/lib/i18n/language";

const TEXT = {
  en: "Commission is a percentage of each completed order.",
  ur: "کمیشن ہر مکمل آرڈر کی رقم کا ایک فیصد ہے۔",
};

afterEach(() => {
  window.localStorage.clear();
  document.documentElement.lang = "en";
  document.documentElement.dir = "ltr";
});

function AppLangProbe() {
  const { lang } = useLanguage();
  return <p>app:{lang}</p>;
}

describe("HelpPopover (Program B phase 1)", () => {
  it("opens on click, focuses the panel, Escape closes and restores focus", () => {
    render(<HelpPopover label="Commission" text={TEXT} />);
    const trigger = screen.getByRole("button", { name: "Help: Commission" });
    // Native button: Enter/Space activation comes from the platform.
    expect(trigger.tagName).toBe("BUTTON");
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(trigger);
    const panel = screen.getByRole("dialog", { name: /Explanation: Commission/ });
    expect(screen.getByText(TEXT.en)).toBeInTheDocument();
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
        <HelpPopover label="Grace period" text={{ en: "Extra days.", ur: "اضافی دن۔" }} />
      </div>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Help: Commission" }));
    expect(screen.getByText(TEXT.en)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Help: Grace period" }));
    expect(screen.queryByText(TEXT.en)).not.toBeInTheDocument();
    expect(screen.getByText("Extra days.")).toBeInTheDocument();
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
  });

  it("EN/اردو switches the explanation only — stays open, app language untouched", () => {
    render(
      <LanguageProvider>
        <HelpPopover label="Commission" text={TEXT} />
        <AppLangProbe />
      </LanguageProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Help: Commission" }));
    expect(screen.getByText(TEXT.en)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "اردو" }));
    const urdu = screen.getByText(TEXT.ur);
    expect(urdu).toHaveAttribute("dir", "rtl");
    expect(urdu).toHaveAttribute("lang", "ur-PK");
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByText("app:en")).toBeInTheDocument();
    expect(document.documentElement.dir).toBe("ltr");
    fireEvent.click(screen.getByRole("button", { name: "EN" }));
    expect(screen.getByText(TEXT.en)).toBeInTheDocument();
  });

  it("defaults to the app language on each open", () => {
    window.localStorage.setItem("dk.language", "ur");
    render(
      <LanguageProvider>
        <HelpPopover label="Commission" text={TEXT} />
      </LanguageProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "مدد: Commission" }));
    expect(screen.getByText(TEXT.ur)).toBeInTheDocument();
    // Switch to EN, close, reopen: back to the app language (Urdu).
    fireEvent.click(screen.getByRole("button", { name: "EN" }));
    expect(screen.getByText(TEXT.en)).toBeInTheDocument();
    fireEvent.keyDown(document, { key: "Escape" });
    fireEvent.click(screen.getByRole("button", { name: "مدد: Commission" }));
    expect(screen.getByText(TEXT.ur)).toBeInTheDocument();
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
    const en = screen.getByRole("button", { name: "EN" });
    expect(en.className).toContain("min-w-touch");
    // Tab inside the panel is left to the browser (EN -> اردو -> close).
    en.focus();
    fireEvent.keyDown(en, { key: "Tab" });
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    // Tab from the last control: close + focus back on the icon, so
    // the next Tab continues after it in page order.
    const closeBtn = screen.getByRole("button", { name: "Close explanation" });
    closeBtn.focus();
    fireEvent.keyDown(closeBtn, { key: "Tab" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(document.activeElement).toBe(trigger);
    // Shift+Tab before the first control does the same.
    fireEvent.click(trigger);
    const enAgain = screen.getByRole("button", { name: "EN" });
    enAgain.focus();
    fireEvent.keyDown(enAgain, { key: "Tab", shiftKey: true });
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
    expect(screen.getByText(TEXT.en)).toBeInTheDocument();
    // Opening help never focuses the field through the label.
    expect(document.activeElement).not.toBe(screen.getByLabelText("Commission rate"));
  });
});
