import { describe, expect, it } from "vitest";
import { makeClient } from "./providers";

/** Owner stuck-skeleton report 2026-12-18: React Query's default
 *  networkMode "online" pauses queries/mutations while the browser
 *  reports offline, leaving isLoading/isPending true indefinitely —
 *  a skeleton (or a stuck submit button) with no error and no retry.
 *  The app client must always attempt the request so it settles as
 *  success or as a plain network error. */
describe("query client offline policy", () => {
  it("queries and mutations never pause offline", () => {
    const defaults = makeClient().getDefaultOptions();
    expect(defaults.queries?.networkMode).toBe("always");
    expect(defaults.mutations?.networkMode).toBe("always");
    expect(defaults.mutations?.retry).toBe(0);
  });
});
