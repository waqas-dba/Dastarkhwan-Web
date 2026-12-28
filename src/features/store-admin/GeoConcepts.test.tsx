import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { GeoConcepts } from "./GeoConcepts";

function renderGeo(deliveryNotInPlan = true, dineInNotInPlan = true) {
  return render(
    <MemoryRouter>
      <GeoConcepts
        branchId="b1"
        current="pin"
        canOpenPin
        canOpenBoundary
        canOpenDelivery
        canOpenDineIn
        deliveryNotInPlan={deliveryNotInPlan}
        dineInNotInPlan={dineInNotInPlan}
      />
    </MemoryRouter>,
  );
}

describe("GeoConcepts contextual cross-links", () => {
  it("known not-in-plan places are absent; the pin stays", () => {
    renderGeo();
    expect(screen.queryByText("Delivery areas")).not.toBeInTheDocument();
    expect(screen.queryByText("Building area (whole shop)")).not.toBeInTheDocument();
    expect(screen.queryByText(/Dine-in check/)).not.toBeInTheDocument();
    // Only the current pin would remain, so the whole strip is absent.
    expect(screen.queryByText("Branch pin")).not.toBeInTheDocument();
  });

  it("included places show; unknown verdict keeps every card", () => {
    const { unmount } = renderGeo(false, true);
    expect(screen.getByText("Delivery areas")).toBeInTheDocument();
    expect(screen.queryByText(/Dine-in check/)).not.toBeInTheDocument();
    unmount();
    renderGeo(false, false);
    expect(screen.getByText(/Four different map places/)).toBeInTheDocument();
    expect(screen.getByText("Delivery areas")).toBeInTheDocument();
    expect(screen.getByText(/Dine-in check/)).toBeInTheDocument();
  });
});
