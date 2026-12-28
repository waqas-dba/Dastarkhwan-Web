import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { PrintingSection } from "./PrintingSection";
import type { PrintingFlagState } from "@/features/printing/printingFlag";

/**
 * Device printing section × printing.enabled flag: paper width (this
 * device) and local test print are never gated; while printing is off
 * for the business the section says so plainly and labels test print
 * as still working, instead of promising printing orders will refuse.
 */

const state = vi.hoisted(() => ({
  flagState: "on" as PrintingFlagState,
  testPrints: [] as string[],
}));

vi.mock("@/features/printing/printingFlag", async (importOriginal) => {
  const original =
    await importOriginal<typeof import("@/features/printing/printingFlag")>();
  return {
    ...original,
    usePrintingFlag: () => ({
      state: state.flagState,
      enabled: state.flagState === "on",
      refetch: () => undefined,
    }),
  };
});

vi.mock("@/features/printing/testPrint", () => ({
  printTestReceipt: vi.fn(async () => {
    state.testPrints.push("receipt");
  }),
  printTestKitchenTicket: vi.fn(async () => {
    state.testPrints.push("kitchen");
  }),
}));

beforeEach(() => {
  localStorage.clear();
  state.flagState = "on";
  state.testPrints = [];
});

describe("PrintingSection printing flag", () => {
  it("flag on: no off note, width + test print work", async () => {
    render(<MemoryRouter><PrintingSection /></MemoryRouter>);
    expect(
      screen.queryByText(/Printing is turned off for this business/),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getAllByRole("button", { name: "58mm paper" })[0]!);
    fireEvent.click(screen.getByRole("button", { name: /Test receipt/ }));
    await waitFor(() => expect(state.testPrints).toEqual(["receipt"]));
  });

  it("flag off: absent ordinary; attempt explains with no controls", async () => {
    state.flagState = "off";
    const { unmount } = render(<MemoryRouter><PrintingSection /></MemoryRouter>);
    expect(screen.queryByText("Printing on this device")).not.toBeInTheDocument();
    unmount();
    render(<MemoryRouter><PrintingSection attempt /></MemoryRouter>);
    expect(
      screen.getByText(/Printing is not switched on for this business yet/),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "58mm paper" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Test receipt/ })).not.toBeInTheDocument();
  });

  it("flag error: unchecked wording, test print still works", async () => {
    state.flagState = "error";
    render(<MemoryRouter><PrintingSection /></MemoryRouter>);
    expect(screen.getByText(/Printing could not be checked just now/)).toBeInTheDocument();
    expect(
      screen.queryByText(/Printing is turned off for this business/),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Test receipt/ }));
    await waitFor(() => expect(state.testPrints).toEqual(["receipt"]));
  });
});
