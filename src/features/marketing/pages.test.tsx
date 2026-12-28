import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { FaqPage } from "./pages";

/** Integration review P2: the FAQ must not promise a trial the terms
 *  deny. No automatic trial at signup; a trial only runs if the
 *  platform grants one, commission still counts during it on the
 *  normal statement cycle, and the assigned-plan/Pending truth holds.
 *  Both plan FAQs stay. */
describe("FaqPage plan/trial truth (P2)", () => {
  it("keeps both plan FAQs, with no misleading free-trial promise", () => {
    const { container } = render(
      <MemoryRouter>
        <FaqPage />
      </MemoryRouter>,
    );
    expect(screen.getByText("How does my plan start?")).toBeInTheDocument();
    expect(
      screen.getByText("What if Dastarkhwan gives my shop a trial?"),
    ).toBeInTheDocument();
    const text = container.textContent ?? "";
    expect(text).not.toMatch(/free trial/i);
    expect(text).toContain("signing up does not start a trial by itself");
    expect(text).toContain("payment pending");
    expect(text).toContain("being given the plan is not the same as paying for it");
    expect(text).toContain(
      "A trial only runs if Dastarkhwan gives one to your shop",
    );
    expect(text).toContain("no plan price during the trial");
    expect(text).toContain(
      "commission on completed orders is still counted during the trial and billed on the normal statement cycle",
    );
    expect(text).toContain("even if you do not continue");
  });
});
