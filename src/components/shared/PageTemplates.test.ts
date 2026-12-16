import { describe, expect, it } from "vitest";
import { masterDetailSelection } from "./PageTemplates";

/** Shell review F-3: selection must not scroll the list to top, and
 *  Close + Back must not reopen the pane. */
describe("masterDetailSelection", () => {
  it("selecting pushes history and preserves scroll, keeping filters", () => {
    const { next, options } = masterDetailSelection(
      new URLSearchParams("status=0&search=chai"),
      "order",
      "abc",
    );
    expect(next.toString()).toBe("status=0&search=chai&order=abc");
    expect(options).toEqual({ replace: false, preventScrollReset: true });
  });

  it("closing replaces the selection entry and preserves scroll", () => {
    const { next, options } = masterDetailSelection(
      new URLSearchParams("status=0&order=abc"),
      "order",
      null,
    );
    expect(next.toString()).toBe("status=0");
    // replace: Back after Close lands on the plain list, pane stays shut.
    expect(options).toEqual({ replace: true, preventScrollReset: true });
  });

  it("does not mutate the params it was given", () => {
    const params = new URLSearchParams("customer=x");
    masterDetailSelection(params, "customer", null);
    expect(params.toString()).toBe("customer=x");
  });
});
