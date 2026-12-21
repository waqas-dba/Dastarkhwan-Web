import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ReceiptPage from "./ReceiptPage";
import type { PrintingFlagState } from "@/features/printing/printingFlag";

/**
 * Receipt page × printing.enabled flag: the bill always shows; only
 * the Print bill document action is gated (ANDed with orders.view and
 * the branch receipt policy). Off/unchecked = disabled with the plain
 * reason; loading = hidden (no enabled flash); on = unchanged.
 */

const state = vi.hoisted(() => ({
  permissions: ["orders.view", "store.view"] as string[],
  flagState: "on" as PrintingFlagState,
  receiptPolicyOn: true,
  documentCalls: [] as string[],
  printed: [] as string[],
  documentError: null as Error | null,
}));

vi.mock("@/lib/auth/useSession", () => ({
  usePermissions: () => ({
    can: (p: string) => state.permissions.includes(p),
    canInBranch: (p: string) => state.permissions.includes(p),
  }),
}));

vi.mock("@/lib/api/client", () => ({
  apiRequest: vi.fn(async (path: string) => {
    if (path === "/orders/o1/receipt") {
      return {
        branchId: "b1",
        branchName: "Main Branch",
        storeName: "Khan Foods",
        orderNumber: "DK-1",
        createdAtUtc: "2026-12-20T10:00:00Z",
        customerName: "Guest",
        customerPhone: "03001234567",
        orderType: 0,
        channel: 0,
        status: 4,
        paymentStatus: 2,
        tableName: null,
        sectionName: null,
        deliveryAddress: null,
        deliveryInstructions: null,
        notes: null,
        items: [
          {
            id: "i1",
            quantity: 1,
            productName: "Burger",
            variantName: null,
            unitPrice: 450,
            lineTotal: 450,
            modifiers: [],
            notes: null,
          },
        ],
        subtotal: 450,
        discountAmount: 0,
        discountType: 0,
        discountValue: 0,
        discountReason: null,
        taxRatePercent: 0,
        taxAmount: 0,
        serviceChargeRatePercent: 0,
        serviceChargeAmount: 0,
        deliveryCharge: 0,
        total: 450,
        amountPaid: 450,
        amountRefunded: 0,
        outstandingAmount: 0,
        paymentIntent: 0,
        payments: [],
      };
    }
    if (path === "/store") return { name: "Khan Foods" };
    if (path === "/printing/branches/b1/settings") {
      return {
        branchId: "b1",
        receiptPrintingEnabled: state.receiptPolicyOn,
        kitchenPrintingEnabled: true,
        showLogoOnReceipt: true,
        receiptFooterText: null,
      };
    }
    if (path === "/printing/orders/o1/receipt-document") {
      state.documentCalls.push(path);
      if (state.documentError) throw state.documentError;
      return { orderId: "o1", orderNumber: "DK-1", branchId: "b1" };
    }
    throw new Error(`unexpected ${path}`);
  }),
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

vi.mock("@/features/printing/receiptHtml", () => ({
  printReceiptDocument: vi.fn(async () => {
    state.printed.push("receipt");
  }),
}));

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={["/app/orders/o1/receipt"]}>
        <Routes>
          <Route path="/app/orders/:id/receipt" element={<ReceiptPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  localStorage.clear();
  state.permissions = ["orders.view", "store.view"];
  state.flagState = "on";
  state.receiptPolicyOn = true;
  state.documentCalls = [];
  state.printed = [];
  state.documentError = null;
});

describe("ReceiptPage printing flag", () => {
  it("flag on: Print bill prints from the document, bill unchanged", async () => {
    renderPage();
    const button = await screen.findByRole("button", { name: /Print bill/ });
    expect(button).not.toBeDisabled();
    fireEvent.click(button);
    await waitFor(() => expect(state.printed).toEqual(["receipt"]));
    expect(state.documentCalls).toEqual(["/printing/orders/o1/receipt-document"]);
  });

  it("flag off: bill still shows, Print bill disabled with the plain reason", async () => {
    state.flagState = "off";
    renderPage();
    expect(await screen.findByText(/Burger/)).toBeInTheDocument();
    const button = await screen.findByRole("button", { name: /Print bill/ });
    expect(button).toBeDisabled();
    expect(
      screen.getByText("Printing is turned off for this business."),
    ).toBeInTheDocument();
    fireEvent.click(button);
    expect(state.documentCalls).toEqual([]);
  });

  it("flag error: disabled, worded as unchecked — not turned off", async () => {
    state.flagState = "error";
    renderPage();
    const button = await screen.findByRole("button", { name: /Print bill/ });
    expect(button).toBeDisabled();
    expect(screen.getByText(/Printing could not be checked just now/)).toBeInTheDocument();
    expect(
      screen.queryByText("Printing is turned off for this business."),
    ).not.toBeInTheDocument();
  });

  it("flag loading: Print bill hidden until the verdict lands", async () => {
    state.flagState = "loading";
    renderPage();
    expect(await screen.findByText(/Burger/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Print bill/ })).not.toBeInTheDocument();
  });

  it("no orders.view: no Print bill even with the flag on (permission ANDed)", async () => {
    state.permissions = ["store.view"];
    renderPage();
    expect(await screen.findByText(/Burger/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Print bill/ })).not.toBeInTheDocument();
  });

  it("server refusal after a kill races the screen: plain message shown", async () => {
    const { ApiProblem } = await import("@/lib/api/problem");
    state.documentError = new ApiProblem(
      403,
      "http.403",
      "Printing is turned off for this business.",
    );
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: /Print bill/ }));
    expect(
      await screen.findByText("Printing is turned off for this business."),
    ).toBeInTheDocument();
    expect(state.printed).toEqual([]);
  });
});
