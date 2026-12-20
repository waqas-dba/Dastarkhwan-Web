import { describe, expect, it } from "vitest";
import { APP_RELEASE, FRONTEND_BUILD_SHA, releaseLine } from "./buildInfo";

describe("build identity (MVP-01)", () => {
  it("stamps a sha or honestly reports unknown", () => {
    expect(FRONTEND_BUILD_SHA).toMatch(/^([0-9a-f]{7,40}|unknown)$/);
  });

  it("release id is dotted-numeric or honestly unknown", () => {
    expect(APP_RELEASE).toMatch(/^(\d+(\.\d+){1,5}|unknown)$/);
  });

  it("names both sides of the pair, unknown when unstamped", () => {
    expect(releaseLine("e67931c", "32d6ecb")).toBe("Release: app e67931c · server 32d6ecb");
    expect(releaseLine("unknown", null)).toBe("Release: app unknown · server unknown");
    expect(releaseLine("", undefined)).toBe("Release: app unknown · server unknown");
  });
});
