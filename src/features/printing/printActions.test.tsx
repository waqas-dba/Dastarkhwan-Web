import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { KitchenPrintButton, OrderPrintButtons } from "./PrintActions";
import { DEFAULT_PRINT_SETTINGS, type BranchPrintSettings } from "./api";
import type { PrintingFlagState } from "./printingFlag";

/** Consuming-surface proof (audit §6/§10): branch policy toggles hide
 *  the print actions on the order itself, permission hides both, a
 *  failed policy read degrades to defaults with a plain notice, and
 *  printing reads the Printing document without any mutation call.
 *  The printing.enabled flag is ANDed on top: off/unchecked disables
 *  with the plain reason, loading hides (order) / disables (kitchen),
 *  on leaves behaviour unchanged. */

const state = vi.hoisted(() => ({
  permissions: ["orders.view"] as string[],
  settings: null as BranchPrintSettings | null,
  degraded: false,
  receiptCalls: [] as string[],
  printed: [] as string[],
  flagState: "on" as PrintingFlagState,
  documentError: null as Error | null,
}));

vi.mock("@/lib/auth/useSession", () => ({
  usePermissions: () => ({
    canInBranch: (permission: string) => state.permissions.includes(permission),
  }),
}));

vi.mock("./api", async (importOriginal) => {
  const original = await importOriginal<typeof import("./api")>();
  return {
    ...original,
    printingApi: {
      ...original.printingApi,
      getReceiptDocument: vi.fn(async (id: string) => {
        state.receiptCalls.push(id);
        if (state.documentError) throw state.documentError;
        return { orderId: id, orderNumber: "DK-1", branchId: "b1" };
      }),
      getKitchenDocument: vi.fn(async (id: string) => {
        state.receiptCalls.push(id);
        if (state.documentError) throw state.documentError;
        return { orderId: id, orderNumber: "DK-1", branchId: "b1" };
      }),
    },
    useBranchPrintPolicy: (branchId: string) => ({
      settings: state.settings ?? { branchId, ...original.DEFAULT_PRINT_SETTINGS },
      isLoading: false,
      degraded: state.degraded,
      error: state.degraded ? new Error("down") : null,
      refetch: () => undefined,
    }),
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

vi.mock("./receiptHtml", () => ({
  printReceiptDocument: vi.fn(async () => {
    state.printed.push("receipt");
  }),
}));

vi.mock("./kitchenTicketHtml", () => ({
  printKitchenTicketDocument: vi.fn(async () => {
    state.printed.push("kitchen");
  }),
}));

beforeEach(() => {
  localStorage.clear();
  state.permissions = ["orders.view"];
  state.settings = { branchId: "b1", ...DEFAULT_PRINT_SETTINGS };
  state.degraded = false;
  state.receiptCalls = [];
  state.printed = [];
  state.flagState = "on";
  state.documentError = null;
});

describe("OrderPrintButtons", () => {
  it("shows both actions and prints from the document with no mutation", async () => {
    render(<OrderPrintButtons orderId="o1" branchId="b1" />);
    fireEvent.click(screen.getByRole("button", { name: /Print receipt/ }));
    await waitFor(() => expect(state.printed).toEqual(["receipt"]));
    // Success claims only the print window, never paper printed.
    expect(await screen.findByText(/Receipt sent to the print window/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Print kitchen ticket/ }));
    await waitFor(() => expect(state.printed).toEqual(["receipt", "kitchen"]));
    expect(await screen.findByText(/Kitchen ticket sent to the print window/)).toBeInTheDocument();
    // Only the document reads happened — printing creates/changes nothing.
    expect(state.receiptCalls).toEqual(["o1", "o1"]);
  });

  it("branch policy off hides that document's action at the surface", () => {
    state.settings = {
      branchId: "b1",
      ...DEFAULT_PRINT_SETTINGS,
      receiptPrintingEnabled: false,
    };
    render(<OrderPrintButtons orderId="o1" branchId="b1" />);
    expect(screen.queryByRole("button", { name: /Print receipt/ })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Print kitchen ticket/ })).toBeInTheDocument();
  });

  it("both documents off hides both actions", () => {
    state.settings = {
      branchId: "b1",
      receiptPrintingEnabled: false,
      kitchenPrintingEnabled: false,
      showLogoOnReceipt: true,
      receiptFooterText: null,
    };
    render(<OrderPrintButtons orderId="o1" branchId="b1" />);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("no orders.view in the order's branch hides both actions", () => {
    state.permissions = ["kitchen.view"];
    render(<OrderPrintButtons orderId="o1" branchId="b1" />);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("policy read failure degrades to defaults with a plain notice", () => {
    state.settings = null;
    state.degraded = true;
    render(<OrderPrintButtons orderId="o1" branchId="b1" />);
    expect(screen.getByRole("button", { name: /Print receipt/ })).toBeInTheDocument();
    expect(
      screen.getByText(/Printer settings for this branch could not be loaded/),
    ).toBeInTheDocument();
  });

  it("flag off: buttons disabled with the plain reason, no document read", () => {
    state.flagState = "off";
    render(<OrderPrintButtons orderId="o1" branchId="b1" />);
    expect(screen.getByRole("button", { name: /Print receipt/ })).toBeDisabled();
    expect(screen.getByRole("button", { name: /Print kitchen ticket/ })).toBeDisabled();
    expect(
      screen.getByText("Printing is turned off for this business."),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Print receipt/ }));
    expect(state.receiptCalls).toEqual([]);
    expect(state.printed).toEqual([]);
  });

  it("flag off wins over degraded policy defaults (no 'shown as on' promise)", () => {
    state.flagState = "off";
    state.settings = null;
    state.degraded = true;
    render(<OrderPrintButtons orderId="o1" branchId="b1" />);
    expect(screen.getByRole("button", { name: /Print receipt/ })).toBeDisabled();
    expect(
      screen.queryByText(/Printer settings for this branch could not be loaded/),
    ).not.toBeInTheDocument();
  });

  it("flag read failure: disabled, worded as unchecked — not turned off", () => {
    state.flagState = "error";
    render(<OrderPrintButtons orderId="o1" branchId="b1" />);
    expect(screen.getByRole("button", { name: /Print receipt/ })).toBeDisabled();
    expect(screen.getByText(/Printing could not be checked just now/)).toBeInTheDocument();
    expect(
      screen.queryByText("Printing is turned off for this business."),
    ).not.toBeInTheDocument();
  });

  it("flag still loading: actions hidden, no enabled flash or dead click", () => {
    state.flagState = "loading";
    render(<OrderPrintButtons orderId="o1" branchId="b1" />);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("flag off + branch policy off: hidden as before, no extra noise", () => {
    state.flagState = "off";
    state.settings = {
      branchId: "b1",
      receiptPrintingEnabled: false,
      kitchenPrintingEnabled: false,
      showLogoOnReceipt: true,
      receiptFooterText: null,
    };
    render(<OrderPrintButtons orderId="o1" branchId="b1" />);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(
      screen.queryByText("Printing is turned off for this business."),
    ).not.toBeInTheDocument();
  });

  it("server refusal after a kill races the screen: plain message shown", async () => {
    const { ApiProblem } = await import("@/lib/api/problem");
    // Whatever code the backend refusal carries, its plain detail is
    // what the person sees (no FE-invented code mapping).
    state.documentError = new ApiProblem(
      403,
      "http.403",
      "Printing is turned off for this business.",
    );
    render(<OrderPrintButtons orderId="o1" branchId="b1" />);
    fireEvent.click(screen.getByRole("button", { name: /Print receipt/ }));
    expect(
      await screen.findByText("Printing is turned off for this business."),
    ).toBeInTheDocument();
    expect(state.printed).toEqual([]);
  });
});

describe("KitchenPrintButton printing flag", () => {
  const order = { id: "o1", orderNumber: "DK-1" } as never;

  it("flag on: prints the kitchen document", async () => {
    const onError = vi.fn();
    render(<KitchenPrintButton order={order} onError={onError} />);
    fireEvent.click(screen.getByRole("button", { name: /Print kitchen ticket/ }));
    await waitFor(() => expect(state.printed).toEqual(["kitchen"]));
    expect(onError).not.toHaveBeenCalled();
  });

  it("flag off: disabled with the plain reason on the card", () => {
    state.flagState = "off";
    render(<KitchenPrintButton order={order} onError={vi.fn()} />);
    expect(screen.getByRole("button", { name: /Print kitchen ticket/ })).toBeDisabled();
    expect(
      screen.getByText("Printing is turned off for this business."),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Print kitchen ticket/ }));
    expect(state.receiptCalls).toEqual([]);
  });

  it("flag loading/error: disabled, error worded as unchecked", () => {
    state.flagState = "loading";
    const first = render(<KitchenPrintButton order={order} onError={vi.fn()} />);
    expect(screen.getByRole("button", { name: /Print kitchen ticket/ })).toBeDisabled();
    first.unmount();

    state.flagState = "error";
    render(<KitchenPrintButton order={order} onError={vi.fn()} />);
    expect(screen.getByRole("button", { name: /Print kitchen ticket/ })).toBeDisabled();
    expect(screen.getByText(/Printing could not be checked just now/)).toBeInTheDocument();
  });
});
