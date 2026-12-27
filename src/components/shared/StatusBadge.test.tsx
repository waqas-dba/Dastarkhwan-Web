import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { FulfillmentBadge, OrderStatusBadge, PaymentStatusBadge } from "./StatusBadge";

/** Phase 4 B7: order status is icon + words, never colour alone. */
describe("status badges (icon + word)", () => {
  it("every order status shows plain words and an icon", () => {
    const words = [
      "New — needs your answer",
      "Accepted",
      "Being prepared",
      "Ready",
      "Completed",
      "Refused",
      "Cancelled",
    ];
    words.forEach((word, status) => {
      const { container, unmount } = render(<OrderStatusBadge status={status} />);
      expect(screen.getByText(word)).toBeInTheDocument();
      expect(container.querySelector("svg")).not.toBeNull();
      unmount();
    });
  });

  it("payment and fulfilment statuses also carry words + icon", () => {
    const { container } = render(
      <>
        <PaymentStatusBadge status={0} />
        <FulfillmentBadge status={4} />
      </>,
    );
    expect(screen.getByText("Not paid yet")).toBeInTheDocument();
    expect(screen.getByText("Delivered")).toBeInTheDocument();
    expect(container.querySelectorAll("svg").length).toBe(2);
  });
});
