import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BranchSizePriceRows } from "./BranchSizePrices";

const state = vi.hoisted(() => ({
  listBranchVariantOverrides: vi.fn(),
  setBranchVariantPrice: vi.fn(),
  clearBranchVariantPrice: vi.fn(),
}));
vi.mock("./api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./api")>();
  return {
    ...actual,
    catalogApi: {
      ...actual.catalogApi,
      listBranchVariantOverrides: state.listBranchVariantOverrides,
      setBranchVariantPrice: state.setBranchVariantPrice,
      clearBranchVariantPrice: state.clearBranchVariantPrice,
    },
  };
});

const sizes = [
  { id: "v1", productId: "p1", name: "Small", price: 500, displayOrder: 0, isActive: true },
  { id: "v2", productId: "p1", name: "Large", price: 900, displayOrder: 1, isActive: true },
];

function renderRows(act = vi.fn(async (fn: () => Promise<unknown>) => fn())) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <BranchSizePriceRows
        productName="Pizza"
        sizes={sizes}
        branches={[{ id: "b1", name: "Main" }]}
        currency="PKR"
        canManage
        act={act}
      />
    </QueryClientProvider>,
  );
  return act;
}

beforeEach(() => {
  vi.clearAllMocks();
  state.listBranchVariantOverrides.mockResolvedValue([
    { id: "o1", variantId: "v2", productId: "p1", branchId: "b1", price: 1100 },
  ]);
  state.setBranchVariantPrice.mockResolvedValue({});
  state.clearBranchVariantPrice.mockResolvedValue({});
});

describe("BranchSizePriceRows (Q-09)", () => {
  it("shows the branch size price and the one price; unset size reads one price everywhere", async () => {
    renderRows();
    expect(await screen.findByText(/at Main: Rs/)).toBeTruthy();
    expect(screen.getByText(/One size price everywhere/)).toBeTruthy();
    expect(screen.getByText("Different at this branch")).toBeTruthy();
  });

  it("saves a different size price for this branch", async () => {
    renderRows();
    const input = await screen.findByLabelText("Price for Pizza Small at Main");
    fireEvent.change(input, { target: { value: "600" } });
    fireEvent.click(screen.getByRole("button", { name: "Save Small here" }));
    await waitFor(() =>
      expect(state.setBranchVariantPrice).toHaveBeenCalledWith("b1", "v1", 600),
    );
  });

  it("Use one price clears the branch size price", async () => {
    renderRows();
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Use the one size price for Pizza Large at Main",
      }),
    );
    await waitFor(() =>
      expect(state.clearBranchVariantPrice).toHaveBeenCalledWith("b1", "v2"),
    );
  });
});
