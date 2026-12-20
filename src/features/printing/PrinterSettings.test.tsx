import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PrinterSettings } from "./PrinterSettings";
import type { BranchPrintSettings } from "./api";

/** Branch Printers tab: dirty/save, footer validation mirror (≤120),
 *  load-failure honesty, write gating, test prints. */

const state = vi.hoisted(() => ({
  settings: null as BranchPrintSettings | null,
  loadError: false,
  updateCalls: [] as { branchId: string; body: unknown }[],
  testPrints: [] as string[],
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
        state.settings = { branchId, ...(body as object) } as BranchPrintSettings;
        return state.settings;
      }),
    },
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
      <PrinterSettings
        branchId="b1"
        branchName="Main Branch"
        storeName="Khan Foods"
        canEdit={canEdit}
        frozen={frozen}
      />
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
    expect(await screen.findByText(/Printer settings saved/)).toBeInTheDocument();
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

});
