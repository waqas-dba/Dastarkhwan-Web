import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { NowLine, OpsDashboardHeader, OrderStepper, nowLineText, orderStage } from "./OpsDashboard";

describe("OpsDashboardHeader (Next strip + guide + KPIs)", () => {
  it("renders Next, numbered guide steps and KPI values with icons", () => {
    const { container } = render(
      <OpsDashboardHeader
        next="Answer 3 new orders — oldest first."
        guide={["Accept", "Cook", "Give food", "Cash → Done"]}
        kpis={[
          { label: "New — answer", value: 31, urgent: true, hint: "oldest 12 min" },
          { label: "Preparing", value: 7 },
          { label: "Ready — give out", value: 4 },
          { label: "Needs check", value: 1 },
        ]}
      />,
    );
    expect(screen.getByText("Next:")).toBeInTheDocument();
    expect(screen.getByText("Answer 3 new orders — oldest first.")).toBeInTheDocument();
    for (const step of ["Accept", "Cook", "Give food", "Cash → Done"]) {
      expect(screen.getByText(step)).toBeInTheDocument();
    }
    expect(screen.getByText("New — answer")).toBeInTheDocument();
    expect(screen.getByText("31")).toBeInTheDocument();
    expect(screen.getByText("oldest 12 min")).toBeInTheDocument();
    // Icon + words, never colour alone; no shadows anywhere.
    expect(container.querySelectorAll("svg").length).toBeGreaterThanOrEqual(5);
    expect(container.innerHTML).not.toMatch(/shadow-(?!none)/);
    // Guide is 2×2 on phone (grid-cols-2), one row from 640px — no scroll strip.
    const guide = screen.getByRole("list", { name: "How this job goes" });
    expect(guide.className).toContain("grid-cols-2");
    expect(guide.className).toContain("min-[640px]:grid-cols-4");
    expect(container.innerHTML).not.toContain("overflow-x");
  });

  it("urgent KPI is red, calm KPI is not", () => {
    render(
      <OpsDashboardHeader
        next="Start cooking."
        guide={["Start cooking", "Food is ready", "Give out", "Done"]}
        kpis={[
          { label: "Waiting", value: 22, urgent: true },
          { label: "Cooking now", value: 55 },
          { label: "Ready", value: 0 },
          { label: "Oldest wait", value: "6 min" },
        ]}
      />,
    );
    expect(screen.getByText("22").className).toContain("text-danger");
    expect(screen.getByText("55").className).not.toContain("text-danger");
    expect(screen.getByText("6 min")).toBeInTheDocument();
  });
});

describe("OrderStepper + Now line", () => {
  it("ticks done steps, marks here, keeps all five labels", () => {
    const { container } = render(<OrderStepper stage={2} />);
    for (const label of ["New", "Accept", "Cook", "Ready", "Done"]) {
      expect(screen.getByText(new RegExp(`^${label}`))).toBeInTheDocument();
    }
    expect(screen.getByRole("list", { name: /step 3 of 5, Cook/ })).toBeInTheDocument();
    expect(container.querySelector('[aria-current="step"]')?.textContent).toContain("Cook");
    expect(container.querySelectorAll("svg").length).toBe(2); // two ticks
    expect(container.innerHTML).toContain("bg-accent"); // saffron here-disc
    expect(container.innerHTML).not.toContain("text-white");
  });

  it("stage 0 has no ticks; stage 4 ticks everything before Done", () => {
    const { container, rerender } = render(<OrderStepper stage={0} />);
    expect(container.querySelectorAll("svg").length).toBe(0);
    rerender(<OrderStepper stage={4} />);
    expect(container.querySelectorAll("svg").length).toBe(4);
  });

  it("orderStage maps statuses and refuses refused/cancelled/unknown", () => {
    expect(orderStage(0)).toBe(0);
    expect(orderStage("Confirmed")).toBe(1);
    expect(orderStage(2)).toBe(2);
    expect(orderStage("Ready")).toBe(3);
    expect(orderStage(4)).toBe(4);
    expect(orderStage(5)).toBeNull();
    expect(orderStage("Cancelled")).toBeNull();
    expect(orderStage("bogus")).toBeNull();
  });

  it("nowLineText + NowLine say what is true now", () => {
    expect(nowLineText(0)).toMatch(/waiting for your answer/);
    expect(nowLineText(3)).toMatch(/Food is ready/);
    render(<NowLine stage={2} />);
    expect(screen.getByText("Now:")).toBeInTheDocument();
    expect(screen.getByText(/Kitchen is cooking/)).toBeInTheDocument();
  });
});
