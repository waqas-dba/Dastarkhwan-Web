import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { PrinterSettings } from "./PrinterSettings";
import type { BranchPrintSettings } from "./api";
import type { PrintingFlagState } from "./printingFlag";

/** Branch Printers tab: dirty/save, footer validation mirror (≤120),
 *  load-failure honesty, write gating, test prints. The
 *  printing.enabled flag gates the write only: settings stay readable
 *  and test print stays available while it is off/unchecked. */

const state = vi.hoisted(() => ({
  settings: null as BranchPrintSettings | null,
  loadError: false,
  updateCalls: [] as { branchId: string; body: unknown }[],
  testPrints: [] as string[],
  flagState: "on" as PrintingFlagState,
  updateError: null as Error | null,
}));

vi.mock("./api", async (importOriginal) => {
  const original = await importOriginal<typeof import("./api")>();
  return {
    ...original,
    printingApi: {
      getPrintSettings: vi.fn(async (branchId: string) => {
        if (state.loadError) throw new Error("down");
        return state.settings ?? { branchId, ...original.DEFAULT_PRINT_SETTINGS };
      }),
      updatePrintSettings: vi.fn(async (branchId: string, body: unknown) => {
        state.updateCalls.push({ branchId, body });
        if (state.updateError) throw state.updateError;
        state.settings = { branchId, ...(body as object) } as BranchPrintSettings;
        return state.settings;
      }),
    },
  };
});

vi.mock("./printingFlag", async (importOriginal) => {
  const original = await importOriginal<typeof import("./printingFlag")>();
  return {
    ...original,
    usePrintingFlag: () => ({
      state: state.flagState,
      enabled: state.flagState === "on",
      refetch: () => undefined,
    }),
  };
});

vi.mock("./testPrint", () => ({
  printTestReceipt: vi.fn(async () => {
    state.testPrints.push("receipt");
  }),
  printTestKitchenTicket: vi.fn(async () => {
    state.testPrints.push("kitchen");
  }),
}));

function renderSettings(canEdit = true, frozen = false) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const result = render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
      <PrinterSettings
        branchId="b1"
        branchName="Main Branch"
        storeName="Khan Foods"
        canEdit={canEdit}
        frozen={frozen}
      />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { ...result, client };
}

beforeEach(() => {
  localStorage.clear();
  state.settings = {
    branchId: "b1",
    receiptPrintingEnabled: true,
    kitchenPrintingEnabled: true,
    showLogoOnReceipt: true,
    receiptFooterText: null,
  };
  state.loadError = false;
  state.updateCalls = [];
  state.testPrints = [];
  state.flagState = "on";
  state.updateError = null;
});

describe("PrinterSettings", () => {
  it("loads policy, tracks dirty, saves the exact body once", async () => {
    renderSettings();
    const kitchenSwitch = await screen.findByRole("switch", {
      name: /Print kitchen tickets/,
    });
    expect(kitchenSwitch).toHaveAttribute("aria-checked", "true");
    const save = screen.getByRole("button", { name: /Save printer settings/ });
    expect(save).toBeDisabled();

    fireEvent.click(kitchenSwitch);
    expect(save).not.toBeDisabled();
    fireEvent.change(screen.getByLabelText(/Words at the bottom/), {
      target: { value: "  Shukriya!  " },
    });
    fireEvent.click(save);

    await waitFor(() => expect(state.updateCalls).toHaveLength(1));
    expect(state.updateCalls[0]).toEqual({
      branchId: "b1",
      body: {
        receiptPrintingEnabled: true,
        kitchenPrintingEnabled: false,
        showLogoOnReceipt: true,
        receiptFooterText: "Shukriya!",
      },
    });
    expect((await screen.findAllByText(/Printer settings saved/)).length).toBeGreaterThan(0);
    expect(save).toBeDisabled();
  });

  it("mirrors the backend footer limit: >120 letters cannot save", async () => {
    renderSettings();
    const footer = await screen.findByLabelText(/Words at the bottom/);
    fireEvent.change(footer, { target: { value: "x".repeat(121) } });
    expect(await screen.findByText(/too long \(120 letters at most\)/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Save printer settings/ })).toBeDisabled();
    fireEvent.change(footer, { target: { value: "x".repeat(120) } });
    expect(screen.getByRole("button", { name: /Save printer settings/ })).not.toBeDisabled();
  });

  it("load failure is a plain error with retry, never fake defaults", async () => {
    state.loadError = true;
    renderSettings();
    expect(
      await screen.findByText(/Printer settings for this branch could not be loaded/),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Try again/ })).toBeInTheDocument();
    expect(screen.queryByRole("switch")).not.toBeInTheDocument();
  });

  it("write UI is disabled without manage permission; test prints still work", async () => {
    renderSettings(false);
    const receiptSwitch = await screen.findByRole("switch", {
      name: /Print customer receipts/,
    });
    expect(receiptSwitch).toBeDisabled();
    expect(screen.getByLabelText(/Words at the bottom/)).toBeDisabled();
    expect(
      screen.queryByRole("button", { name: /Save printer settings/ }),
    ).not.toBeInTheDocument();
    expect(screen.getByText(/Only the owner or this branch/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Test receipt/ }));
    fireEvent.click(screen.getByRole("button", { name: /Test kitchen ticket/ }));
    await waitFor(() => expect(state.testPrints).toEqual(["receipt", "kitchen"]));
    expect(await screen.findByText(/paper coming out is the real check/)).toBeInTheDocument();
  });

  it("a closed branch is read-only with the reason named", async () => {
    renderSettings(true, true);
    expect(
      await screen.findByText(/This branch is closed — printer settings/),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("switch", { name: /Print customer receipts/ }),
    ).toBeDisabled();
  });
  it("a refetch does not clobber a dirty draft; a clean draft follows it (F-7)", async () => {
    const { client } = renderSettings();
    const footer = await screen.findByLabelText(/Words at the bottom/);
    fireEvent.change(footer, { target: { value: "My unsaved words" } });

    // Another manager saves different settings; a refetch lands.
    state.settings = {
      branchId: "b1",
      receiptPrintingEnabled: true,
      kitchenPrintingEnabled: false,
      showLogoOnReceipt: true,
      receiptFooterText: "Other manager words",
    };
    await act(async () => {
      await client.invalidateQueries();
    });

    // The dirty draft survives untouched.
    expect(screen.getByLabelText(/Words at the bottom/)).toHaveValue(
      "My unsaved words",
    );
    expect(
      screen.getByRole("switch", { name: /Print kitchen tickets/ }),
    ).toHaveAttribute("aria-checked", "true");
    expect(
      screen.getByRole("button", { name: /Save printer settings/ }),
    ).not.toBeDisabled();
  });

  it("a clean draft re-seeds when saved settings change (F-7)", async () => {
    const { client } = renderSettings();
    expect(
      await screen.findByRole("switch", { name: /Print kitchen tickets/ }),
    ).toHaveAttribute("aria-checked", "true");

    state.settings = {
      branchId: "b1",
      receiptPrintingEnabled: true,
      kitchenPrintingEnabled: false,
      showLogoOnReceipt: false,
      receiptFooterText: "New footer",
    };
    await act(async () => {
      await client.invalidateQueries();
    });

    await waitFor(() =>
      expect(
        screen.getByRole("switch", { name: /Print kitchen tickets/ }),
      ).toHaveAttribute("aria-checked", "false"),
    );
    expect(screen.getByLabelText(/Words at the bottom/)).toHaveValue("New footer");
  });

  it("flag off: settings readable, write disabled with reason, test print works", async () => {
    state.flagState = "off";
    renderSettings();
    // Settings READ is not gated: saved values show as saved.
    const receiptSwitch = await screen.findByRole("switch", {
      name: /Print customer receipts/,
    });
    expect(receiptSwitch).toHaveAttribute("aria-checked", "true");
    expect(receiptSwitch).toBeDisabled();
    expect(screen.getByRole("switch", { name: /Print kitchen tickets/ })).toBeDisabled();
    expect(screen.getByLabelText(/Words at the bottom/)).toBeDisabled();
    // Save stays visible but disabled — no dead click, no write call.
    const save = screen.getByRole("button", { name: /Save printer settings/ });
    expect(save).toBeDisabled();
    fireEvent.click(save);
    expect(state.updateCalls).toEqual([]);
    expect(
      screen.getByText(/Printing is turned off for this business\. These settings can be read but not changed/),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Test print works even while printing is off/),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Test receipt/ }));
    fireEvent.click(screen.getByRole("button", { name: /Test kitchen ticket/ }));
    await waitFor(() => expect(state.testPrints).toEqual(["receipt", "kitchen"]));
  });

  it("flag loading/error: write disabled, error worded as unchecked", async () => {
    state.flagState = "loading";
    const first = renderSettings();
    expect(
      await screen.findByRole("switch", { name: /Print customer receipts/ }),
    ).toBeDisabled();
    expect(screen.getByText(/Checking whether printing is on/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Save printer settings/ })).toBeDisabled();
    first.unmount();

    state.flagState = "error";
    renderSettings();
    expect(
      await screen.findByRole("switch", { name: /Print customer receipts/ }),
    ).toBeDisabled();
    expect(screen.getByText(/Printing could not be checked just now/)).toBeInTheDocument();
    expect(
      screen.queryByText(/Printing is turned off for this business/),
    ).not.toBeInTheDocument();
    // Test print still available while unchecked.
    fireEvent.click(screen.getByRole("button", { name: /Test receipt/ }));
    await waitFor(() => expect(state.testPrints).toEqual(["receipt"]));
  });

  it("flag off + no manage permission: both reasons named, test print works", async () => {
    state.flagState = "off";
    renderSettings(false);
    expect(
      await screen.findByText(/Only the owner or this branch/),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Printing is turned off for this business/),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Save printer settings/ }),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Test receipt/ }));
    await waitFor(() => expect(state.testPrints).toEqual(["receipt"]));
  });

  it("save refused by a kill racing the screen: server's plain words, not permission", async () => {
    const { ApiProblem } = await import("@/lib/api/problem");
    state.updateError = new ApiProblem(
      403,
      "http.403",
      "Printing is turned off for this business.",
    );
    renderSettings();
    const kitchenSwitch = await screen.findByRole("switch", {
      name: /Print kitchen tickets/,
    });
    fireEvent.click(kitchenSwitch);
    fireEvent.click(screen.getByRole("button", { name: /Save printer settings/ }));
    expect(
      await screen.findByText("Printing is turned off for this business."),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(/Your job does not include changing printer settings/),
    ).not.toBeInTheDocument();
  });
});
