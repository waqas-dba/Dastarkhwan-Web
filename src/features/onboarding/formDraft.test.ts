import { beforeEach, describe, expect, it } from "vitest";
import {
  clearFormDraft,
  formDraftKey,
  loadFormDraft,
  pickStringFields,
  saveFormDraft,
} from "./formDraft";
import { setTenantSession } from "@/lib/auth/session";

const sanitize = (raw: unknown) => pickStringFields(raw, ["name", "city"] as const);

describe("form draft guardrail (D4g)", () => {
  beforeEach(() => {
    localStorage.clear();
    setTenantSession(null);
  });

  it("no signed-in account means no draft key (shared-device guard)", () => {
    expect(formDraftKey("branch-add")).toBeNull();
  });

  it("key is per account + business; another account cannot read it", () => {
    const payload = btoa(JSON.stringify({ tenant_id: "t1" }));
    setTenantSession({ accessToken: `x.${payload}.y`, user: { id: "u1", email: "a@b.c", emailConfirmed: true } });
    const key = formDraftKey("branch-add");
    expect(key).toContain("u1");
    saveFormDraft(key, { name: "DHA Branch", city: "Lahore" });
    expect(loadFormDraft(key, 60_000, sanitize)?.data).toEqual({ name: "DHA Branch", city: "Lahore" });

    setTenantSession({ accessToken: `x.${payload}.y`, user: { id: "u2", email: "c@d.e", emailConfirmed: true } });
    const otherKey = formDraftKey("branch-add");
    expect(otherKey).not.toBe(key);
    expect(loadFormDraft(otherKey, 60_000, sanitize)).toBeNull();
  });

  it("expired drafts are removed and read as no draft", () => {
    const key = "dastarkhwan.form-draft.v1:test:u1:t1";
    saveFormDraft(key, { name: "Old", city: "Mirpur" }, 1_000);
    expect(loadFormDraft(key, 60_000, sanitize, 1_000 + 60_001)).toBeNull();
    expect(localStorage.getItem(key)).toBeNull();
  });

  it("sanitizer allowlist drops sensitive fields an older build wrote", () => {
    const key = "dastarkhwan.form-draft.v1:test:u1:t1";
    saveFormDraft(key, { name: "Branch", city: "Kotli", reference: "TID-123", phone: "0300" });
    const loaded = loadFormDraft(key, 60_000, sanitize);
    expect(loaded?.data).toEqual({ name: "Branch", city: "Kotli" });
    expect(JSON.stringify(loaded)).not.toContain("TID-123");
  });

  it("clear removes the draft", () => {
    const key = "dastarkhwan.form-draft.v1:test:u1:t1";
    saveFormDraft(key, { name: "Branch", city: "Bagh" });
    clearFormDraft(key);
    expect(loadFormDraft(key, 60_000, sanitize)).toBeNull();
  });
});
