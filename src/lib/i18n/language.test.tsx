import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { LanguageProvider, parseLanguage, useLanguage } from "./language";
import { translate, type MessageNamespace } from "./messages";
import { commonMessages, navLabel, groupLabel, platformNavLabel } from "./common";
import { LanguageSelector } from "./LanguageSelector";
import { Ltr, Bidi } from "./bidi";

afterEach(() => {
  window.localStorage.clear();
  document.documentElement.lang = "en";
  document.documentElement.dir = "ltr";
});

function Probe() {
  const { lang, dir } = useLanguage();
  return (
    <p>
      {lang}/{dir}
    </p>
  );
}

describe("interface language (EN/Urdu, owner 2026-12-28)", () => {
  it("defaults to English LTR and only honours a stored Urdu choice", () => {
    expect(parseLanguage(null)).toBe("en");
    expect(parseLanguage("ur")).toBe("ur");
    expect(parseLanguage("fr")).toBe("en");
    render(
      <LanguageProvider>
        <Probe />
      </LanguageProvider>,
    );
    expect(screen.getByText("en/ltr")).toBeInTheDocument();
    expect(document.documentElement.lang).toBe("en");
    expect(document.documentElement.dir).toBe("ltr");
  });

  it("selector switches lang/dir in place and persists per device", () => {
    render(
      <LanguageProvider>
        <LanguageSelector />
        <Probe />
      </LanguageProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "اردو" }));
    expect(screen.getByText("ur/rtl")).toBeInTheDocument();
    expect(document.documentElement.lang).toBe("ur-PK");
    expect(document.documentElement.dir).toBe("rtl");
    expect(window.localStorage.getItem("dk.language")).toBe("ur");
    expect(screen.getByRole("button", { name: "اردو" })).toHaveAttribute("aria-pressed", "true");
    // English stays findable from the Urdu side.
    fireEvent.click(screen.getByRole("button", { name: "English" }));
    expect(screen.getByText("en/ltr")).toBeInTheDocument();
    expect(window.localStorage.getItem("dk.language")).toBe("en");
  });

  it("restores the stored Urdu choice on mount", () => {
    window.localStorage.setItem("dk.language", "ur");
    render(
      <LanguageProvider>
        <Probe />
      </LanguageProvider>,
    );
    expect(screen.getByText("ur/rtl")).toBeInTheDocument();
  });

  it("falls back to English, never a raw key, and interpolates", () => {
    const ns: MessageNamespace<"a" | "b"> = {
      en: { a: "Hello {name}", b: "Only English" },
      ur: { a: "سلام {name}" },
    };
    expect(translate("ur", ns, "a", { name: "Waqas" })).toBe("سلام Waqas");
    expect(translate("ur", ns, "b")).toBe("Only English");
    expect(translate("en", ns, "a", { name: "Waqas" })).toBe("Hello Waqas");
  });

  it("common namespace is fully translated and nav labels map both ways", () => {
    for (const key of Object.keys(commonMessages.en) as (keyof typeof commonMessages.en)[]) {
      expect(commonMessages.ur[key], key).toBeTruthy();
    }
    expect(navLabel("ur", "Plan & bills")).toBe("پلان و بل");
    expect(navLabel("en", "Plan & bills")).toBe("Plan & bills");
    expect(navLabel("ur", "Some future screen")).toBe("Some future screen");
    expect(groupLabel("ur", "Daily work")).toBe("روزمرہ کام");
    expect(platformNavLabel("ur", "Tenants")).toBe("کاروبار");
  });

  it("bidi helpers isolate values in their own direction", () => {
    render(
      <p>
        <Ltr>Rs 1,250</Ltr> <Bidi>کراچی بریانی</Bidi>
      </p>,
    );
    expect(screen.getByText("Rs 1,250")).toHaveAttribute("dir", "ltr");
    expect(screen.getByText("کراچی بریانی")).toHaveAttribute("dir", "auto");
  });
});
