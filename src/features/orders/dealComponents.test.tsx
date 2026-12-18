import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { DealComponentsLine } from "./DealComponents";

/** MVP-07: deal composition snapshot on staff surfaces. Contents mode
 *  (detail/receipt) reads per deal, matching the customer receipt;
 *  cook mode (kitchen) reads the total to make for the whole line. */

const dealLine = {
  quantity: 3,
  isDeal: true,
  dealComponents: [
    { componentName: "Family Burger", quantity: 2 },
    { componentName: "Family Drink", quantity: 2 },
  ],
};

describe("DealComponentsLine (MVP-07)", () => {
  it("contents: per-deal composition, marked (each) when more than one deal", () => {
    render(<DealComponentsLine item={dealLine} mode="contents" />);
    expect(
      screen.getByText("In this deal (each): Family Burger ×2 · Family Drink ×2"),
    ).toBeInTheDocument();
  });

  it("contents: single deal needs no (each)", () => {
    render(<DealComponentsLine item={{ ...dealLine, quantity: 1 }} mode="contents" />);
    expect(
      screen.getByText("In this deal: Family Burger ×2 · Family Drink ×2"),
    ).toBeInTheDocument();
  });

  it("cook: totals to make across the whole line", () => {
    render(<DealComponentsLine item={dealLine} mode="cook" />);
    expect(
      screen.getByText("In this deal — make: 6 × Family Burger · 6 × Family Drink"),
    ).toBeInTheDocument();
  });

  it("standard line renders nothing", () => {
    const { container } = render(
      <DealComponentsLine item={{ quantity: 1, isDeal: false, dealComponents: [] }} mode="cook" />,
    );
    expect(container).toBeEmptyDOMElement();
    const { container: c2 } = render(
      <DealComponentsLine item={{ quantity: 1 }} mode="contents" />,
    );
    expect(c2).toBeEmptyDOMElement();
  });

  it("components without the isDeal flag still show — food is never hidden", () => {
    render(
      <DealComponentsLine
        item={{ quantity: 1, dealComponents: dealLine.dealComponents }}
        mode="contents"
      />,
    );
    expect(screen.getByText(/Family Burger ×2/)).toBeInTheDocument();
  });
});
