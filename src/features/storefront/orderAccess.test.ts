import { describe, expect, it, beforeEach } from "vitest";
import {
  accessTokenFromHash,
  isAccessToken,
  orderStatusPath,
  stashOrderAccess,
  stashedAccessToken,
  stashedOrderPhone,
} from "./orderAccess";

/* S-01 (L4-01): the order link carries the secret token in its
 * fragment only — never path/query, where servers and proxies log. */
const TOKEN = "xY9-_aB3xY9-_aB3xY9-_aB3xY9-_aB3xY9-_aB3xY9";

describe("order access token (S-01)", () => {
  beforeEach(() => sessionStorage.clear());

  it("accepts exactly the 43-char base64url shape the backend issues", () => {
    expect(TOKEN).toHaveLength(43);
    expect(isAccessToken(TOKEN)).toBe(true);
    for (const bad of [null, undefined, "", "x", TOKEN + "=", " " + TOKEN,
      TOKEN.slice(1), TOKEN + "x", TOKEN.replace("-", "+"), TOKEN.replace("_", "/")]) {
      expect(isAccessToken(bad)).toBe(false);
    }
  });

  it("builds the confirmation link with the token in the fragment only", () => {
    const path = orderStatusPath("shop", "DK-main-1", TOKEN);
    expect(path).toBe(`/s/shop/order/DK-main-1#t=${TOKEN}`);
    expect(path.split("#")[0]).not.toContain(TOKEN);
    expect(path).not.toContain("?");
    // No token: plain path, which lands on recovery — never a
    // phone-only lookup.
    expect(orderStatusPath("shop", "DK-main-1", null)).toBe("/s/shop/order/DK-main-1");
    expect(orderStatusPath("shop", "DK-main-1", "not-a-token")).toBe(
      "/s/shop/order/DK-main-1",
    );
  });

  it("reads the token back from the fragment and rejects malformed hashes", () => {
    expect(accessTokenFromHash(`#t=${TOKEN}`)).toBe(TOKEN);
    for (const bad of ["", "#", "#t=", "#t=short", `#t=${TOKEN}=`, `#x=${TOKEN}`,
      `t=${TOKEN}`, `#t=${TOKEN.slice(0, 42)}`]) {
      expect(accessTokenFromHash(bad)).toBeNull();
    }
  });

  it("stashes phone + token for the same tab and reads them back", () => {
    stashOrderAccess("shop", "DK-main-1", "03217778888", TOKEN);
    expect(stashedOrderPhone("shop", "DK-main-1")).toBe("03217778888");
    expect(stashedAccessToken("shop", "DK-main-1")).toBe(TOKEN);
    // A different order has no stash — tokens never bleed across orders.
    expect(stashedAccessToken("shop", "DK-main-2")).toBeNull();
    expect(stashedOrderPhone("shop", "DK-main-2")).toBe("");
    // A malformed token is never stashed.
    stashOrderAccess("shop", "DK-main-3", "03217778888", "nope");
    expect(stashedAccessToken("shop", "DK-main-3")).toBeNull();
  });
});
