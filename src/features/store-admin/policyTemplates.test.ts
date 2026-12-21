import { describe, expect, it } from "vitest";
import { policyStarterTemplate } from "./policyTemplates";

describe("policy starter templates", () => {
  it("privacy outline has 13 clauses, summary first, bracketed prompts", () => {
    const text = policyStarterTemplate("PrivacyPolicy");
    for (let n = 1; n <= 13; n += 1) {
      expect(text).toMatch(new RegExp(`(^|\\n)${n}\\. `));
    }
    expect(text.indexOf("1. The short version")).toBeLessThan(text.indexOf("2. Who we are"));
    expect(text).toContain("[your shop name]");
    expect(text).toContain("We do not sell your personal information");
  });

  it("terms outline has 16 clauses, summary first, conditional sections", () => {
    const text = policyStarterTemplate("OrderingTerms");
    for (let n = 1; n <= 16; n += 1) {
      expect(text).toMatch(new RegExp(`(^|\\n)${n}\\. `));
    }
    expect(text.indexOf("1. The short version")).toBeLessThan(
      text.indexOf("2. Who you buy from"),
    );
    expect(text).toContain("[Delete this whole section if your shop does not offer delivery.]");
    expect(text).toContain("[Delete this whole section if your shop does not offer pickup.]");
    expect(text).toContain("[Delete this whole section if your shop does not offer table QR ordering.]");
    expect(text).toContain("[Delete this whole section if your shop does not take cash on delivery.]");
  });

  it("factual assertions carry delete-if-not-true prompts", () => {
    const privacy = policyStarterTemplate("PrivacyPolicy");
    // Do-not-sell (summary + sharing), CNIC and protected
    // connections must not publish as unbracketed facts a shop
    // never checked.
    expect(privacy).toContain(
      "[Delete this sentence if it is not true for your shop: We do not sell your personal information.]",
    );
    expect(privacy).toContain(
      "[Delete this sentence if it is not true for your shop: We do not ask for your CNIC.]",
    );
    expect(privacy).toContain("protected connections.]");
    expect(privacy).toContain(
      "[Check this sentence with your lawyer and delete or change it if it is not true for your shop.]",
    );
    const terms = policyStarterTemplate("OrderingTerms");
    expect(terms).toContain(
      "[Check this list and delete or change any ingredient your kitchen does not handle.] Our kitchen handles common ingredients like milk, egg, wheat, nuts and spices,",
    );
    // Refund/replace commitments (summary, cancellations, wrong food).
    expect(terms).toContain(
      "we will put it right. [Delete or change this promise if your shop does not do this.]",
    );
    expect(terms).toContain(
      "we refund anything you already paid for food you did not receive. [Delete or change this sentence if it is not true for your shop.]",
    );
    expect(terms).toContain(
      "We will replace the item or refund its price;",
    );
    expect(terms).toContain(
      "delivery charge for that order. [Delete or change this promise if your shop does not do this.]",
    );
  });

  it("no statute citations, no province duties, no compliance claim, plain-text safe", () => {
    for (const kind of ["PrivacyPolicy", "OrderingTerms"] as const) {
      const text = policyStarterTemplate(kind);
      expect(text).not.toMatch(
        /Punjab|Sindh|Consumer Protection Act|Personal Data Protection|PECA|Contract Act|complies with|compliant/i,
      );
      // Plain-text rule the server enforces on save.
      expect(text).not.toContain("<");
      expect(text.length).toBeLessThan(40_000);
      // Every placeholder is bracketed, so the publish guard blocks
      // until the shop replaces or deletes it.
      expect(text).not.toContain("{{");
    }
  });
});
