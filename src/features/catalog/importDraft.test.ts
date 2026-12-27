import { describe, expect, it } from "vitest";
import { sanitizeImportDraft } from "./importDraft";

describe("import device draft sanitizer (D4g)", () => {
  it("keeps session, order, row drafts and parsed rows; drops the rest", () => {
    const draft = sanitizeImportDraft({
      sessionId: "sess1",
      order: ["r2", "r1", 42],
      rowDrafts: {
        r1: { productName: "Karahi", price: "1650", customerPhone: "0300" },
        r2: { sectionName: "Mains" },
        junk: "nope",
      },
      result: null,
      preSend: {
        headers: ["Name", "Price"],
        sourceRows: [
          { sheetName: "Sheet1", cells: { Name: "Karahi", Price: "1650" }, formulaHeaders: [] },
        ],
        sheetNames: ["Sheet1"],
        chosenSheets: ["Sheet1"],
        fileName: "menu.xlsx",
        mapping: { productName: "Name", price: "Price" },
        targetMenuId: "",
        originalFile: "base64-bytes-that-must-not-stay",
      },
      password: "secret",
    });
    expect(draft?.sessionId).toBe("sess1");
    expect(draft?.order).toEqual(["r2", "r1"]);
    expect(draft?.rowDrafts).toEqual({
      r1: { productName: "Karahi", price: "1650" },
      r2: { sectionName: "Mains" },
    });
    expect(draft?.preSend?.sourceRows).toHaveLength(1);
    expect(JSON.stringify(draft)).not.toContain("originalFile");
    expect(JSON.stringify(draft)).not.toContain("0300");
    expect(JSON.stringify(draft)).not.toContain("secret");
  });

  it("empty or corrupt drafts read as no draft", () => {
    expect(sanitizeImportDraft(null)).toBeNull();
    expect(sanitizeImportDraft({ sessionId: null, order: [], rowDrafts: {} })).toBeNull();
    expect(
      sanitizeImportDraft({ preSend: { headers: [], sourceRows: [] } }),
    ).toBeNull();
  });
});
