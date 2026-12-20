import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { OrderPrintButtons } from "./PrintActions";
import { DEFAULT_PRINT_SETTINGS, type BranchPrintSettings } from "./api";

/** Consuming-surface proof (audit §6/§10): branch policy toggles hide
 *  the print actions on the order itself, permission hides both, a
 *  failed policy read degrades to defaults with a plain notice, and
 *  printing reads the Printing document without any mutation call. */

const state = vi.hoisted(() => ({
  permissions: ["orders.view"] as string[],
  settings: null as BranchPrintSettings | null,
  degraded: false,
  receiptCalls: [] as string[],
  printed: [] as string[],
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
        return { orderId: id, orderNumber: "DK-1", branchId: "b1" };
      }),
      getKitchenDocument: vi.fn(async (id: string) => {
        state.receiptCalls.push(id);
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
});

describe("OrderPrintButtons", () => {
  it("shows both actions and prints from the document with no mutation", async () => {
    render(<OrderPrintButtons orderId="o1" branchId="b1" />);
    fireEvent.click(screen.getByRole("button", { name: /Print receipt/ }));
    await waitFor(() => expect(state.printed).toEqual(["receipt"]));
    fireEvent.click(screen.getByRole("button", { name: /Print kitchen ticket/ }));
    await waitFor(() => expect(state.printed).toEqual(["receipt", "kitchen"]));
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
});
