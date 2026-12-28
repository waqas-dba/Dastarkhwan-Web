import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { AssignedPlanNotice } from "./AssignedPlan";

/** D3 (real-stack 2026-12-28, shot 49): the setup-pending notice
 *  repeated "please contact support" when the backend message
 *  already ended with it. The sentence appears exactly once. */
describe("AssignedPlanNotice setup-pending (D3)", () => {
  const renderNotice = (message?: string | null) =>
    render(
      <MemoryRouter>
        <AssignedPlanNotice facts={{ assignmentState: "setup_pending", message }} />
      </MemoryRouter>,
    );

  it("backend message already naming support is not repeated", () => {
    renderNotice(
      "Your plan is being set up. If this does not clear soon, please contact support.",
    );
    const note = screen.getByRole("note");
    expect(note.textContent?.match(/contact support/gi)).toHaveLength(1);
    expect(note.textContent).not.toMatch(/does not clear soon.*does not clear/i);
  });

  it("backend message without support still gets the sentence once", () => {
    renderNotice("Your plan is being set up.");
    const note = screen.getByRole("note");
    expect(note.textContent?.match(/contact support/gi)).toHaveLength(1);
    expect(note.textContent).toMatch(/If this does not clear, please contact support\./);
  });

  it("no backend message: plain truth plus the sentence once", () => {
    renderNotice(null);
    const note = screen.getByRole("note");
    expect(note.textContent).toMatch(/Nothing you saved is lost/);
    expect(note.textContent?.match(/contact support/gi)).toHaveLength(1);
  });
});
