import { describe, expect, it } from "vitest";
import { translate } from "./messages";
import { commonMessages } from "./common";
import { platformMessages, PLATFORM_HELP } from "./platform";
import { workflowMessages } from "./workflows";

/** English-only interface (owner ruling 2026-12-29): dictionaries
 *  hold English strings only, interpolation fills {name} slots,
 *  and no language-selector keys survive. */
describe("English-only messages", () => {
  it("looks up English text and interpolates params", () => {
    expect(translate(commonMessages, "shell.signOut")).toBe("Sign out");
    expect(translate(commonMessages, "shell.noScreenMatches", { query: "tax" })).toBe(
      "No screen matches “tax”.",
    );
    expect(translate(platformMessages, "section.commission")).toBe("Commission");
    expect(translate(workflowMessages, "settings.title")).toBe("Settings");
  });

  it("never renders a raw key for a missing entry", () => {
    const ns = { "a.b": "Words" } as const;
    expect(translate(ns, "a.b")).toBe("Words");
    expect(translate(ns, "missing.key" as "a.b")).toBe("");
  });

  it("has no language-selector or language-setting keys", () => {
    for (const ns of [commonMessages, platformMessages, workflowMessages]) {
      for (const key of Object.keys(ns)) {
        expect(key).not.toMatch(/language/i);
      }
    }
  });

  it("help explanations are plain English strings", () => {
    for (const text of Object.values(PLATFORM_HELP)) {
      expect(typeof text).toBe("string");
      expect(text.length).toBeGreaterThan(0);
    }
    expect(PLATFORM_HELP.commission).toContain("percentage of each completed order");
  });
});
