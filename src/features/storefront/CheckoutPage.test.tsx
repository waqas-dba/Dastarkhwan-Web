import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import CheckoutPage from "./CheckoutPage";

/* Mutable fixture the mocked API reads; each test sets it before render. */
const fx = vi.hoisted(() => ({
  whatsAppNumber: "+923001234567" as string | null,
  branchWhatsAppNumber: null as string | null,
  attempts: [] as Record<string, unknown>[],
  deliveryRadiusKm: null as number | null,
  deliveryAreaType: null as string | null,
  deliveryPolygon: null as { latitude: number; longitude: number }[] | null,
  placed: [] as Record<string, unknown>[],
  waCalls: [] as { path: string; body?: unknown }[],
  orderErrors: [] as string[],
  waErrors: [] as string[],
  orderDelayMs: 0,
}));

vi.mock("@/lib/api/client", () => ({
  apiRequest: vi.fn(async (path: string, opts?: { body?: unknown }) => {
    if (path === "/s/shop") {
      return {
        slug: "shop", name: "Shop", phone: "+923001234567",
        whatsAppNumber: fx.whatsAppNumber,
        digitalMenuEnabled: true, taxRatePercent: 0, serviceChargeRatePercent: 0,
        branches: [{
          name: "Main", code: "main", isMain: true, address: null,
          latitude: 33.7, longitude: 73.0, phone: "+923001234567", whatsAppNumber: fx.branchWhatsAppNumber,
          availability: { isOpen: true, todayIntervals: [], nextOpeningUtc: null, nextClosingUtc: null },
          channels: { dineIn: true, takeaway: true, whatsAppOrdering: true, delivery: true },
          deliveryFeeAmount: 150, deliveryRadiusKm: fx.deliveryRadiusKm,
          deliveryAreaType: fx.deliveryAreaType, deliveryPolygon: fx.deliveryPolygon,
          paymentMethods: { cashAtCounter: true, cashOnDelivery: true, manualTransfer: true },
        }],
        theme: null,
      };
    }
    if (path.includes("/menu")) {
      return { storeName: "Shop", branchCode: "main", sections: [{ name: "Food", items: [
        { name: "Item", price: 100, orderCode: "1-0.0", variants: [], modifierGroups: [] }] }] };
    }
    if (path.includes("/whatsapp-link")) {
      fx.waCalls.push({ path, body: opts?.body });
      const code = fx.waErrors.shift();
      if (code) {
        const { ApiProblem } = await import("@/lib/api/problem");
        throw new ApiProblem(code === "orders.not_found" ? 404 : 500, code, "nope");
      }
      return { url: "https://wa.me/923001234567?text=order" };
    }
    if (path.includes("/orders")) {
      fx.attempts.push(opts?.body as Record<string, unknown>);
      if (fx.orderDelayMs) await new Promise((r) => setTimeout(r, fx.orderDelayMs));
      const code = fx.orderErrors.shift();
      if (code) {
        const { ApiProblem } = await import("@/lib/api/problem");
        throw new ApiProblem(409, code, "refused");
      }
      fx.placed.push(opts?.body as Record<string, unknown>);
      return { orderNumber: "DK-main-1", status: 0 };
    }
    throw new Error(`unexpected ${path}`);
  }),
}));

/* MapPicker is Leaflet; checkout wiring is tested against a pin stub. */
vi.mock("@/components/shared/MapPicker", () => ({
  MapPicker: ({ onChange }: { onChange: (v: unknown) => void }) => (
    <div>
      <p>Map stub</p>
      <button type="button" onClick={() => onChange({ latitude: 33.71, longitude: 73.01, radiusKm: null })}>
        Drop pin here
      </button>
    </div>
  ),
}));

interface FakeWindow {
  closed: boolean;
  opener: unknown;
  document: { title: string };
  location: { href: string };
  close: ReturnType<typeof vi.fn>;
}
let fakeWindows: FakeWindow[] = [];
let openBlocked = false;

function renderCheckout(entry = "/s/shop/checkout?branch=main") {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[entry]}>
        <Routes><Route path="/s/:slug/checkout" element={<CheckoutPage />} /></Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

async function fillContact() {
  await screen.findByRole("button", { name: /Place order/i });
  fireEvent.change(document.querySelector("#co-name") as Element, { target: { value: "Guest One" } });
  fireEvent.change(document.querySelector("#co-phone") as Element, { target: { value: "03217778888" } });
}

function tapType(value: string) {
  fireEvent.click(document.querySelector(`input[name="orderType"][value="${value}"]`) as Element);
}

function placeButton() {
  return screen.getByRole("button", { name: /Place order/i });
}

beforeEach(() => {
  fx.whatsAppNumber = "+923001234567";
  fx.branchWhatsAppNumber = "+923001234567";
  fx.attempts = [];
  fx.deliveryRadiusKm = null;
  fx.deliveryAreaType = null;
  fx.deliveryPolygon = null;
  fx.placed = [];
  fx.waCalls = [];
  fx.orderErrors = [];
  fx.waErrors = [];
  fx.orderDelayMs = 0;
  fakeWindows = [];
  openBlocked = false;
  sessionStorage.clear();
  localStorage.clear();
  sessionStorage.setItem("dk.cart.shop.main", JSON.stringify([
    { key: "X||", orderCode: "1-0.0", name: "Item", unitPrice: 100, quantity: 1, modifiers: [] },
  ]));
  vi.stubGlobal("open", vi.fn(() => {
    if (openBlocked) return null;
    const win: FakeWindow = {
      closed: false, opener: {}, document: { title: "" },
      location: { href: "" },
      close: vi.fn(() => { win.closed = true; }),
    };
    fakeWindows.push(win);
    return win;
  }));
});
afterEach(() => vi.unstubAllGlobals());

describe("checkout order-type switch (root-cause regression)", () => {
  it("Pickup preselected → tap Delivery: address, fee and COD appear; placed body is delivery", async () => {
    renderCheckout();
    await fillContact();
    expect(document.querySelector("#co-address")).toBeNull();
    tapType("2");
    // The bug: string "2" vs strict === 2 hid all of this.
    expect(document.querySelector("#co-address")).toBeTruthy();
    expect(screen.getByText("Delivery fee")).toBeTruthy();
    const paymentValues = [...document.querySelectorAll('input[name="paymentIntent"]')]
      .map((el) => (el as HTMLInputElement).value);
    expect(paymentValues).toEqual(["1"]); // COD only on delivery — no bank-transfer/online option
    fireEvent.change(document.querySelector("#co-address") as Element, {
      target: { value: "House 1, Street 2, Cantt" },
    });
    fireEvent.click(placeButton());
    await screen.findByText(/press\s*Send/i);
    expect(fx.placed).toHaveLength(1);
    expect(fx.placed[0]).toMatchObject({
      orderType: 2, deliveryAddress: "House 1, Street 2, Cantt",
      expectedTotal: 250, paymentIntent: 1,
      deliveryLatitude: null, deliveryLongitude: null,
    });
    // WhatsApp: link fetched for the placed order, pre-opened window navigated.
    expect(fx.waCalls).toHaveLength(1);
    expect(fx.waCalls[0]!.path).toBe("/s/shop/orders/DK-main-1/whatsapp-link");
    expect(fx.waCalls[0]!.body).toEqual({ phone: "03217778888" });
    expect(fakeWindows).toHaveLength(1);
    expect(fakeWindows[0]!.location.href).toContain("wa.me");
    expect(screen.queryByText(/Order on WhatsApp instead/i)).toBeNull();
  });

  it("Delivery preselected → tap Pickup: delivery fields and fee hide, body is takeaway", async () => {
    renderCheckout("/s/shop/checkout?branch=main&type=delivery");
    await fillContact();
    expect(document.querySelector("#co-address")).toBeTruthy();
    tapType("0");
    expect(document.querySelector("#co-address")).toBeNull();
    expect(screen.queryByText("Delivery fee")).toBeNull();
    fireEvent.click(placeButton());
    await screen.findByText(/Order placed/i);
    expect(fx.placed[0]).toMatchObject({
      orderType: 0, deliveryAddress: null, expectedTotal: 100, paymentIntent: 0,
    });
  });

  it("dine-in is never a public checkout option", async () => {
    renderCheckout();
    await fillContact();
    const values = [...document.querySelectorAll('input[name="orderType"]')]
      .map((el) => (el as HTMLInputElement).value);
    expect(values.sort()).toEqual(["0", "2"]);
    expect(screen.queryByText(/dine-in/i)).toBeNull();
  });

  it("delivery address required: visible error, focused, no request, no WhatsApp window", async () => {
    renderCheckout();
    await fillContact();
    tapType("2");
    fireEvent.click(placeButton());
    await screen.findByText(/write your delivery address/i);
    expect(document.activeElement?.id).toBe("co-address");
    expect(fx.placed).toHaveLength(0);
    expect(fakeWindows).toHaveLength(0);
  });

  it("direct checkout URL without branch finds the storefront cart", async () => {
    renderCheckout("/s/shop/checkout");
    await screen.findByRole("button", { name: /Place order/i });
    expect(screen.queryByText(/Your order is empty/i)).toBeNull();
  });
});

describe("WhatsApp handoff states", () => {
  it("popup blocked: order saved, retry opens WhatsApp, order POST exactly once", async () => {
    openBlocked = true;
    renderCheckout();
    await fillContact();
    fireEvent.click(placeButton());
    await screen.findByText(/WhatsApp did not open/i);
    expect(screen.getByText(/Do not place the order again/i)).toBeTruthy();
    openBlocked = false;
    fireEvent.click(screen.getByRole("button", { name: /Try WhatsApp again/i }));
    await screen.findByRole("button", { name: /Open WhatsApp again/i });
    expect(fx.placed).toHaveLength(1);
    expect(fx.waCalls).toHaveLength(2);
  });

  it("link fetch failure: retry fetches link only, never resubmits", async () => {
    fx.waErrors = ["http.500"];
    renderCheckout();
    await fillContact();
    fireEvent.click(placeButton());
    await screen.findByText(/WhatsApp did not open/i);
    expect(fakeWindows[0]!.close).toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /Try WhatsApp again/i }));
    await screen.findByRole("button", { name: /Open WhatsApp again/i });
    expect(fx.placed).toHaveLength(1);
  });

  it("no WhatsApp number: plain Place order, honest screen, call action, no window", async () => {
    fx.whatsAppNumber = null;
    fx.branchWhatsAppNumber = null;
    renderCheckout();
    await fillContact();
    expect(placeButton().textContent).not.toMatch(/WhatsApp/i);
    fireEvent.click(placeButton());
    await screen.findByText(/has not set up WhatsApp/i);
    expect(screen.getByRole("button", { name: /Call the shop/i })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /WhatsApp again/i })).toBeNull();
    expect(fakeWindows).toHaveLength(0);
    expect(fx.waCalls).toHaveLength(0);
    expect(fx.placed).toHaveLength(1);
  });

  it("double-click places exactly one order", async () => {
    fx.orderDelayMs = 50;
    renderCheckout();
    await fillContact();
    const btn = placeButton();
    fireEvent.click(btn);
    fireEvent.click(btn);
    await screen.findByText(/Order placed/i);
    expect(fx.placed).toHaveLength(1);
  });

  it("order failure closes the pre-opened window and never fetches a link", async () => {
    fx.orderErrors = ["orders.channel_not_eligible"];
    renderCheckout();
    await fillContact();
    fireEvent.click(placeButton());
    await screen.findByText(/cannot take this kind of order/i);
    expect(fakeWindows[0]!.close).toHaveBeenCalled();
    expect(fx.waCalls).toHaveLength(0);
  });

  it("price_changed: refresh-and-review, resubmit succeeds with a new key, no loop", async () => {
    fx.orderErrors = ["orders.price_changed"];
    renderCheckout();
    await fillContact();
    fireEvent.click(placeButton());
    await screen.findByText(/Prices changed/i);
    expect(fx.placed).toHaveLength(0);
    fireEvent.click(placeButton());
    await screen.findByText(/Order placed/i);
    expect(fx.placed).toHaveLength(1);
    // The resubmit is a new attempt: fresh idempotency key, not a replay
    // of the refused one.
    expect(fx.attempts).toHaveLength(2);
    expect(fx.attempts[0]!.idempotencyKey).toBeTruthy();
    expect(fx.attempts[1]!.idempotencyKey).not.toBe(fx.attempts[0]!.idempotencyKey);
  });
});

describe("branch WhatsApp (branch-own only)", () => {
  it("shop number alone (no branch number) does not offer the WhatsApp handoff", async () => {
    fx.whatsAppNumber = "+923001234567";
    fx.branchWhatsAppNumber = null;
    renderCheckout();
    await fillContact();
    expect(placeButton().textContent).not.toMatch(/WhatsApp/i);
  });

  it("branch number alone (no shop number) still offers the WhatsApp handoff", async () => {
    fx.whatsAppNumber = null;
    fx.branchWhatsAppNumber = "0300 1234567";
    renderCheckout();
    await fillContact();
    expect(placeButton().textContent).toMatch(/WhatsApp/i);
    fireEvent.click(placeButton());
    await screen.findByText(/press\s*Send/i);
    expect(fx.placed).toHaveLength(1);
    expect(fx.waCalls).toHaveLength(1);
    expect(fakeWindows[0]!.location.href).toContain("wa.me");
  });

  it("unusable branch number with a usable shop number: plain Place order", async () => {
    fx.whatsAppNumber = "+923001234567";
    fx.branchWhatsAppNumber = "04235781234"; // landline override
    renderCheckout();
    await fillContact();
    expect(placeButton().textContent).not.toMatch(/WhatsApp/i);
    fireEvent.click(placeButton());
    await screen.findByText(/has not set up WhatsApp/i);
    expect(fx.waCalls).toHaveLength(0);
    expect(fakeWindows).toHaveLength(0);
    expect(fx.placed).toHaveLength(1);
  });
});

describe("delivery location pin", () => {
  it("optional with no area configured: address-only order succeeds, Optional chip", async () => {
    renderCheckout();
    await fillContact();
    tapType("2");
    expect(screen.getByText("Optional")).toBeTruthy();
    fireEvent.change(document.querySelector("#co-address") as Element, {
      target: { value: "House 1, Cantt" },
    });
    expect(placeButton()).not.toBeDisabled();
    fireEvent.click(placeButton());
    await screen.findByText(/Order placed/i);
    expect(fx.placed[0]).toMatchObject({ deliveryLatitude: null, deliveryLongitude: null });
  });

  it("required with radius: disabled with reason until pin added on the map; change/clear work", async () => {
    fx.deliveryRadiusKm = 10;
    renderCheckout();
    await fillContact();
    tapType("2");
    expect(screen.getByText("Required")).toBeTruthy();
    fireEvent.change(document.querySelector("#co-address") as Element, {
      target: { value: "House 1, Cantt" },
    });
    expect(placeButton()).toBeDisabled();
    expect(screen.getByText(/Add your location pin/i)).toBeTruthy();
    // Manual pin.
    fireEvent.click(screen.getByRole("button", { name: /Choose location on map/i }));
    fireEvent.click(await screen.findByRole("button", { name: /Drop pin here/i }));
    expect(screen.getByText(/✓ Location added/i)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Save location/i }));
    expect(placeButton()).not.toBeDisabled();
    // Clear returns to required-missing.
    fireEvent.click(screen.getByRole("button", { name: /Clear location pin/i }));
    expect(placeButton()).toBeDisabled();
    // Re-add and place: coords sent together.
    fireEvent.click(screen.getByRole("button", { name: /Choose location on map/i }));
    fireEvent.click(await screen.findByRole("button", { name: /Drop pin here/i }));
    fireEvent.click(screen.getByRole("button", { name: /Save location/i }));
    fireEvent.click(placeButton());
    await screen.findByText(/Order placed/i);
    expect(fx.placed[0]).toMatchObject({ deliveryLatitude: 33.71, deliveryLongitude: 73.01 });
  });

  it("required in polygon mode; pin outside area warns and blocks with reason", async () => {
    fx.deliveryAreaType = "polygon";
    fx.deliveryPolygon = [
      { latitude: 33.69, longitude: 72.99 }, { latitude: 33.69, longitude: 73.01 },
      { latitude: 33.71, longitude: 73.01 }, { latitude: 33.71, longitude: 72.99 },
    ];
    Object.defineProperty(navigator, "geolocation", {
      configurable: true,
      value: {
        getCurrentPosition: (ok: (p: unknown) => void) =>
          ok({ coords: { latitude: 34.5, longitude: 74.5 } }),
      },
    });
    renderCheckout();
    await fillContact();
    tapType("2");
    expect(screen.getByText("Required")).toBeTruthy();
    fireEvent.change(document.querySelector("#co-address") as Element, {
      target: { value: "Far away house" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Use my current location/i }));
    expect((await screen.findAllByText(/outside the shop's delivery area/i)).length).toBeGreaterThan(0);
    expect(placeButton()).toBeDisabled();
    expect(fx.placed).toHaveLength(0);
  });

  it("pin outside the delivery radius warns and blocks before placement", async () => {
    // Branch pin is 33.7/73.0; the map stub drops 33.71/73.01, about
    // 1.4 km away — outside a 1 km radius.
    fx.deliveryRadiusKm = 1;
    renderCheckout();
    await fillContact();
    tapType("2");
    expect(screen.getByText("Required")).toBeTruthy();
    fireEvent.change(document.querySelector("#co-address") as Element, {
      target: { value: "House 1, Cantt" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Choose location on map/i }));
    fireEvent.click(await screen.findByRole("button", { name: /Drop pin here/i }));
    expect((await screen.findAllByText(/outside the shop's delivery area/i)).length).toBeGreaterThan(0);
    expect(placeButton()).toBeDisabled();
    expect(fx.placed).toHaveLength(0);
    expect(fakeWindows).toHaveLength(0);
  });

  it("geolocation denied: honest copy and manual pin path, address still counts", async () => {
    fx.deliveryRadiusKm = 10;
    Object.defineProperty(navigator, "geolocation", {
      configurable: true,
      value: {
        getCurrentPosition: (_ok: unknown, err: (e: unknown) => void) =>
          err({ code: 1, message: "denied" }),
      },
    });
    renderCheckout();
    await fillContact();
    tapType("2");
    fireEvent.change(document.querySelector("#co-address") as Element, {
      target: { value: "House 1, Cantt" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Use my current location/i }));
    await screen.findByText(/Location permission was not given/i);
    // Map opened for the manual path.
    fireEvent.click(await screen.findByRole("button", { name: /Drop pin here/i }));
    fireEvent.click(screen.getByRole("button", { name: /Save location/i }));
    expect(placeButton()).not.toBeDisabled();
  });

  it("server out-of-area refusal: clear message, address and cart retained", async () => {
    fx.orderErrors = ["orders.delivery_out_of_area"];
    renderCheckout();
    await fillContact();
    tapType("2");
    fireEvent.change(document.querySelector("#co-address") as Element, {
      target: { value: "House 9, Far Town" },
    });
    fireEvent.click(placeButton());
    await screen.findByText(/outside the delivery area/i);
    expect((document.querySelector("#co-address") as HTMLTextAreaElement).value)
      .toBe("House 9, Far Town");
    expect(screen.getByText(/^Item$/)).toBeTruthy();
    expect(screen.getByLabelText(/Quantity 1/)).toBeTruthy();
    await waitFor(() => expect(fakeWindows[0]!.close).toHaveBeenCalled());
  });
});
