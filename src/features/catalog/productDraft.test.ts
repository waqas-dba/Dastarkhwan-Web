import { describe, expect, it } from "vitest";
import { sanitizeProductEditorDraft } from "./productDraft";

describe("product editor device draft sanitizer (D4g)", () => {
  it("keeps only allowlisted food basics, drops sensitive extras", () => {
    const draft = sanitizeProductEditorDraft({
      form: {
        name: "Karahi",
        description: "Spicy",
        imageUrl: "https://example.com/k.jpg",
        basePrice: "1650",
        prepNotes: "Well done",
        customerPhone: "0300 1234567",
      },
      discount: { enabled: true, type: "Percentage", valueText: "10" },
      dealComponents: [
        { componentProductId: "p1", componentName: "Naan", quantity: 2 },
        { componentProductId: "", quantity: 1 },
        "junk",
      ],
      selling: false,
      newGroupId: "s1",
      newGroupName: null,
      pendingGroupIds: ["g1", 42, ""],
      paymentReference: "TID-123",
      password: "secret",
    });
    expect(draft).toEqual({
      form: {
        name: "Karahi",
        description: "Spicy",
        imageUrl: "https://example.com/k.jpg",
        basePrice: "1650",
        prepNotes: "Well done",
      },
      discount: { enabled: true, type: "Percentage", valueText: "10" },
      dealComponents: [{ componentProductId: "p1", componentName: "Naan", quantity: 2 }],
      selling: false,
      newGroupId: "s1",
      newGroupName: null,
      pendingGroupIds: ["g1"],
      pendingGroupNames: [],
      typedExtraChoices: null,
      pendingSizes: [],
    });
    expect(JSON.stringify(draft)).not.toContain("0300");
    expect(JSON.stringify(draft)).not.toContain("TID-123");
  });

  it("D3: typed extra choices and pending names survive sanitizing, clamped", () => {
    const draft = sanitizeProductEditorDraft({
      form: { name: "Burger", description: "", imageUrl: "", basePrice: "450", prepNotes: "" },
      pendingGroupIds: ["g1"],
      pendingGroupNames: ["Drink choice", "extra ignored"],
      typedExtraChoices: {
        name: "Sauce choice",
        rule: { isRequired: true, minSelections: 1, maxSelections: 1 },
        choices: [
          { name: "Garlic", price: "50", customerPhone: "0300" },
          { name: "Chilli", price: "" },
          "junk",
        ],
      },
    });
    expect(draft?.pendingGroupNames).toEqual(["Drink choice"]);
    expect(draft?.typedExtraChoices).toEqual({
      name: "Sauce choice",
      rule: { isRequired: true, minSelections: 1, maxSelections: 1 },
      choices: [
        { name: "Garlic", price: "50" },
        { name: "Chilli", price: "" },
      ],
    });
    expect(JSON.stringify(draft)).not.toContain("0300");
  });

  it("blank or corrupt drafts read as no draft", () => {
    expect(sanitizeProductEditorDraft(null)).toBeNull();
    expect(sanitizeProductEditorDraft("junk")).toBeNull();
    expect(
      sanitizeProductEditorDraft({
        form: { name: "", description: "", imageUrl: "", basePrice: "", prepNotes: "" },
        discount: { enabled: false, type: null, valueText: "" },
        dealComponents: [],
        selling: true,
        newGroupId: "",
        newGroupName: null,
        pendingGroupIds: [],
      }),
    ).toBeNull();
  });
});
