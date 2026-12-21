import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { AcceptedTermsEvidence } from "./AcceptedTermsEvidence";

describe("AcceptedTermsEvidence", () => {
  it("shows version, placement-time acceptance and the exact accepted content", () => {
    render(
      <AcceptedTermsEvidence
        accepted={{
          version: 3,
          contentSha256: "abcdef0123456789".repeat(4),
          acceptedAtUtc: "2026-12-21T10:30:00Z",
          content: "Check your food when it arrives. Cash on delivery.",
        }}
      />,
    );
    expect(screen.getByText(/agreed to Ordering Terms version 3 when\s+this order was placed/)).toBeTruthy();
    expect(screen.getByText(/Reference abcdef012345/)).toBeTruthy();
    expect(screen.getByText("Check your food when it arrives. Cash on delivery.")).toBeTruthy();
  });

  it("renders nothing when no acceptance was recorded — no invented section", () => {
    const { container, rerender } = render(<AcceptedTermsEvidence accepted={null} />);
    expect(container.firstChild).toBeNull();
    rerender(<AcceptedTermsEvidence accepted={undefined} />);
    expect(container.firstChild).toBeNull();
    expect(screen.queryByText(/Accepted Ordering Terms/)).toBeNull();
  });
});
