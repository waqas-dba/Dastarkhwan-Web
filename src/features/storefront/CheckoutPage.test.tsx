import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import CheckoutPage from "./CheckoutPage";

const calls = vi.hoisted(() => ({ placed: [] as unknown[] }));
vi.mock("@/lib/api/client", () => ({
  apiRequest: vi.fn(async (path: string, opts?: { body?: unknown }) => {
    if (path === "/s/shop") {
      return {
        slug: "shop", name: "Shop", businessType: 0, descriptionShort: null, descriptionFull: null,
        logoUrl: null, coverUrl: null, phone: "+923001234567", whatsAppNumber: "+923001234567",
        websiteUrl: null, digitalMenuEnabled: true, taxRatePercent: 0,
        branches: [{ name: "Main", code: "main", isMain: true, address: null, latitude: null, longitude: null,
          phone: null, whatsAppNumber: null, availability: { isOpen: true, todayIntervals: [], nextOpeningUtc: null, nextClosingUtc: null },
          channels: { dineIn: true, takeaway: true, whatsAppOrdering: true, delivery: true }, deliveryFeeAmount: 150, deliveryRadiusKm: 10,
          paymentMethods: { cashAtCounter: true, cashOnDelivery: false, manualTransfer: true } }],
        theme: null,
      };
    }
    if (path.includes("/menu")) {
      return { storeName: "Shop", branchCode: "main", sections: [{ name: "Food", items: [
        { name: "Item", price: 100, orderCode: "1-0.0", variants: [], modifierGroups: [] }] }] };
    }
    if (path.includes("/orders")) { calls.placed.push(opts?.body); return { orderNumber: "DK-main-1", status: 0 }; }
    throw new Error(`unexpected ${path}`);
  }),
}));

describe("checkout place-order flow", () => {
  beforeEach(() => {
    sessionStorage.clear();
    sessionStorage.setItem("dk.cart.shop.main", JSON.stringify([
      { key: "X||", orderCode: "1-0.0", name: "Item", unitPrice: 100, quantity: 1, modifiers: [] },
    ]));
  });
  it("places an order on submit", async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={["/s/shop/checkout?branch=main"]}>
          <Routes><Route path="/s/:slug/checkout" element={<CheckoutPage />} /></Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    await screen.findByRole("button", { name: /Place order/i });
    const name = document.querySelector("#co-name") as HTMLElement; expect(name).toBeTruthy();
    fireEvent.change(name, { target: { value: "Browser Guest" } });
    const phone = document.querySelector("#co-phone") as HTMLElement;
    fireEvent.change(phone, { target: { value: "03217778888" } });
    // D-146B: only the branch's accepted methods are offered. This order
    // is pickup, so cash-at-counter (0) + bank transfer (2); the disabled
    // cash-on-delivery (1) never appears.
    const paymentValues = [...document.querySelectorAll('input[name="paymentIntent"]')]
      .map((el) => (el as HTMLInputElement).value);
    expect(paymentValues).toEqual(["0", "2"]);
    // Delivery is listed first; this order is pickup (value 0).
    const ot = document.querySelector('input[name="orderType"][value="0"]');
    fireEvent.click(ot as Element);
    const btn = screen.getByRole("button", { name: /Place order/i });
    fireEvent.click(btn);
    await waitFor(() => expect(calls.placed.length).toBe(1), { timeout: 3000 }).then(() => {
      const body = calls.placed[0] as { paymentIntent: unknown; expectedTotal: number };
      expect(body.paymentIntent).toBe(0);
      expect(body.expectedTotal).toBe(100);
    }).catch(async () => {
      console.log("BODY AFTER FAILED SUBMIT:", document.body.innerHTML.slice(0, 2000));
      throw new Error("order not placed");
    });
  });
});
