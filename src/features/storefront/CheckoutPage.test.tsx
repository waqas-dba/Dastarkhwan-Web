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
  deliveryPolygon: null as [number, number][] | null,
  deliveryZones: undefined as unknown,
  cashOnDelivery: true,
  cashAtCounter: true,
  placed: [] as Record<string, unknown>[],
  waCalls: [] as { path: string; body?: unknown }[],
  orderErrors: [] as string[],
  waErrors: [] as string[],
  orderDelayMs: 0,
  taxRatePercent: 0 as number | null,
  serviceChargeRatePercent: 0 as number | null,
  paymentMethodsAbsent: false,
  itemPrice: 100,
  deliveryFeeAmount: 150 as number | null,
  menuFails: false,
  liveStatus: 0,
  termsPublished: false,
  privacyPublished: false,
  termsVersion: 2,
  termsSha: "abc123",
  termsContent: "These are the shop terms.",
}));

vi.mock("@/lib/api/client", () => ({
  apiRequest: vi.fn(async (path: string, opts?: { body?: unknown }) => {
    if (path === "/s/shop") {
      return {
        slug: "shop", name: "Shop", phone: "+923001234567",
        whatsAppNumber: fx.whatsAppNumber,
        hasPublishedOrderingTerms: fx.termsPublished,
        hasPublishedPrivacyPolicy: fx.privacyPublished,
        digitalMenuEnabled: true, taxRatePercent: fx.taxRatePercent, serviceChargeRatePercent: fx.serviceChargeRatePercent,
        branches: [{
          name: "Main", code: "main", isMain: true, address: null,
          latitude: 33.7, longitude: 73.0, phone: "+923001234567", whatsAppNumber: fx.branchWhatsAppNumber,
          availability: { isOpen: true, todayIntervals: [], nextOpeningUtc: null, nextClosingUtc: null },
          channels: { dineIn: true, takeaway: true, whatsAppOrdering: true, delivery: true },
          deliveryFeeAmount: fx.deliveryFeeAmount, deliveryRadiusKm: fx.deliveryRadiusKm,
          deliveryAreaType: fx.deliveryAreaType, deliveryPolygon: fx.deliveryPolygon,
          ...(fx.deliveryZones !== undefined ? { deliveryZones: fx.deliveryZones } : {}),
          ...(fx.paymentMethodsAbsent
            ? {}
            : { paymentMethods: { cashAtCounter: fx.cashAtCounter, cashOnDelivery: fx.cashOnDelivery } }),
        }],
        theme: null,
      };
    }
    if (path === "/s/shop/policies/terms") {
      if (fx.termsPublished) return { kind: 1, version: fx.termsVersion, content: fx.termsContent, contentSha256: fx.termsSha, publishedAtUtc: "2026-12-20T00:00:00Z" };
      const { ApiProblem } = await import("@/lib/api/problem");
      throw new ApiProblem(404, "store.policy_not_found", "not published");
    }
    if (path === "/s/shop/policies/privacy") {
      if (fx.privacyPublished) return { kind: 0, version: 1, content: "We use your phone number only to handle your order.", contentSha256: "privacy-sha-1", publishedAtUtc: "2026-12-20T00:00:00Z" };
      const { ApiProblem } = await import("@/lib/api/problem");
      throw new ApiProblem(404, "store.policy_not_found", "not published");
    }
    if (path.includes("/menu")) {
      if (fx.menuFails) {
        const { ApiProblem } = await import("@/lib/api/problem");
        throw new ApiProblem(500, "menu.unavailable", "nope");
      }
      return { storeName: "Shop", branchCode: "main", sections: [{ name: "Food", items: [
        { name: "Item", price: fx.itemPrice, orderCode: "1-0.0",
          variants: [{ name: "Large", price: 400, orderCode: "V1" }],
          modifierGroups: [{ name: "Extras", isRequired: false, minSelections: 0, maxSelections: 2,
            modifiers: [{ name: "Cheese", priceDelta: 50, orderCode: "M1" }] }] }] }] };
    }
    if (path.endsWith("/status")) {
      return { orderNumber: "DK-main-1", status: fx.liveStatus, paymentStatus: 0, fulfillmentStatus: 0, total: 100 };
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
      // S-01: placement issues the per-order access token once.
      return { orderNumber: "DK-main-1", status: 0, accessToken: "xY9-_aB3xY9-_aB3xY9-_aB3xY9-_aB3xY9-_aB3xY9" };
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

function renderCheckout(entry = "/s/shop/checkout?branch=main&type=pickup") {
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

/** R-02: after switching order type the new channel menu is checked
 *  before Place order enables — wait for that, like a customer would. */
async function placeReady() {
  await waitFor(() => expect(placeButton()).not.toBeDisabled());
}

beforeEach(() => {
  fx.whatsAppNumber = "+923001234567";
  fx.branchWhatsAppNumber = "+923001234567";
  fx.attempts = [];
  fx.deliveryRadiusKm = null;
  fx.deliveryAreaType = null;
  fx.deliveryPolygon = null;
  fx.deliveryZones = undefined;
  fx.cashOnDelivery = true;
  fx.cashAtCounter = true;
  fx.placed = [];
  fx.waCalls = [];
  fx.orderErrors = [];
  fx.waErrors = [];
  fx.orderDelayMs = 0;
  fx.taxRatePercent = 0;
  fx.serviceChargeRatePercent = 0;
  fx.paymentMethodsAbsent = false;
  fx.itemPrice = 100;
  fx.deliveryFeeAmount = 150;
  fx.menuFails = false;
  fx.liveStatus = 0;
  fx.termsPublished = false;
  fx.privacyPublished = false;
  fx.termsVersion = 2;
  fx.termsSha = "abc123";
  fx.termsContent = "These are the shop terms.";
  fakeWindows = [];
  openBlocked = false;
  sessionStorage.clear();
  localStorage.clear();
  // Mandatory location gate: checkout tests start as a customer who
  // already chose city+branch on the shop page (gate-specific tests
  // below clear this).
  localStorage.setItem("dk.location.shop", JSON.stringify({
    method: "pickup", branchCode: "main", city: null, area: null,
  }));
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
  it("saved location method preselects checkout; tap Delivery: address, fee and COD appear; placed body is delivery", async () => {
    renderCheckout("/s/shop/checkout?branch=main");
    await fillContact();
    // The mandatory gate means a method was explicitly chosen with
    // the branch; checkout preselects that saved method (pickup).
    expect(screen.queryByText(/Please choose delivery or pickup/)).toBeNull();
    const pickupCard = document
      .querySelector('input[name="orderType"][value="0"]')
      ?.closest("label");
    expect(pickupCard?.className).toContain("border-brand");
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
    await placeReady();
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
    // S-01: the WhatsApp-link fetch carries phone + access token.
    expect(fx.waCalls[0]!.body).toEqual({ phone: "03217778888", accessToken: "xY9-_aB3xY9-_aB3xY9-_aB3xY9-_aB3xY9-_aB3xY9" });
    // S-01: the confirmation link carries the token in its fragment
    // (never path/query), and the same-tab stash holds phone + token.
    const checkLink = screen.getByRole("link", { name: /Check my order/i });
    expect(checkLink.getAttribute("href")).toBe("/s/shop/order/DK-main-1#t=xY9-_aB3xY9-_aB3xY9-_aB3xY9-_aB3xY9-_aB3xY9");
    expect(sessionStorage.getItem("dk.orderAccessToken.shop.DK-main-1")).toBe("xY9-_aB3xY9-_aB3xY9-_aB3xY9-_aB3xY9-_aB3xY9");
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
    await placeReady();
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
    await placeReady();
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

describe("published Ordering Terms acceptance", () => {
  it("requires active agreement and sends the displayed content hash", async () => {
    fx.termsPublished = true;
    fx.whatsAppNumber = null;
    renderCheckout();
    await fillContact();
    expect(await screen.findByText(/Please agree to this shop’s Ordering Terms/)).toBeTruthy();
    expect(placeButton()).toBeDisabled();
    expect(screen.getAllByRole("link", { name: "Ordering Terms" }).some((link) => link.getAttribute("href") === "/s/shop/ordering-terms")).toBe(true);

    fireEvent.click(screen.getByRole("checkbox", { name: /I agree to this shop’s Ordering Terms/ }));
    await placeReady();
    fireEvent.click(placeButton());
    await waitFor(() => expect(fx.placed).toHaveLength(1));
    expect(fx.placed[0]?.acceptOrderingTerms).toBe(true);
    expect(fx.placed[0]?.acceptedTermsContentSha256).toBe("abc123");
  });

  it("consent links Privacy only when published; unpublished is plain honest text", async () => {
    fx.termsPublished = true;
    fx.privacyPublished = false;
    fx.whatsAppNumber = null;
    const { unmount } = renderCheckout();
    await fillContact();
    expect(await screen.findByText(/Please agree to this shop’s Ordering Terms/)).toBeTruthy();
    // No link to a not-published page (footer included); the plain
    // honest state stands in its place.
    expect(screen.queryByRole("link", { name: "Privacy Policy" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Privacy" })).toBeNull();
    expect(screen.getByText(/This shop has not published a Privacy Policy/)).toBeTruthy();
    unmount();

    fx.privacyPublished = true;
    renderCheckout();
    await fillContact();
    expect(await screen.findByText(/Please agree to this shop’s Ordering Terms/)).toBeTruthy();
    expect(
      screen.getByRole("link", { name: "Privacy Policy" }).getAttribute("href"),
    ).toBe("/s/shop/privacy");
    expect(screen.queryByText(/has not published a Privacy Policy/)).toBeNull();
  });
  it("privacy-only shop: privacy is readable at checkout, no checkbox, order places", async () => {
    fx.termsPublished = false;
    fx.privacyPublished = true;
    fx.whatsAppNumber = null;
    renderCheckout();
    await fillContact();
    // Expandable privacy + full-page link, and no consent checkbox.
    expect(await screen.findByText(/Read this shop’s Privacy Policy \(version 1\)/)).toBeTruthy();
    expect(screen.getByText("We use your phone number only to handle your order.")).toBeTruthy();
    expect(screen.queryByRole("checkbox", { name: /I agree/ })).toBeNull();
    await placeReady();
    fireEvent.click(placeButton());
    await waitFor(() => expect(fx.placed).toHaveLength(1));
    expect(fx.placed[0]?.acceptOrderingTerms).toBe(false);
    expect(fx.placed[0]?.acceptedTermsContentSha256).toBeNull();
  });

  it("terms republished mid-checkout: place attempt re-reads, unticks and stops", async () => {
    fx.termsPublished = true;
    fx.whatsAppNumber = null;
    renderCheckout();
    await fillContact();
    const box = await screen.findByRole("checkbox", { name: /I agree to this shop’s Ordering Terms/ });
    fireEvent.click(box);
    await placeReady();
    // Shop republishes before the customer presses Place order.
    fx.termsVersion = 3;
    fx.termsSha = "def456";
    fx.termsContent = "New shop terms, version three.";
    fireEvent.click(placeButton());
    expect(
      await screen.findByText(/updated its Ordering Terms while you were checking out/),
    ).toBeTruthy();
    expect(fx.placed).toHaveLength(0);
    await waitFor(() =>
      expect(
        (screen.getByRole("checkbox", { name: /I agree/ }) as HTMLInputElement).checked,
      ).toBe(false),
    );
    expect(await screen.findByText(/Read this shop’s Ordering Terms \(version 3\)/)).toBeTruthy();
    // Agreeing to the new version places with the new hash.
    fireEvent.click(screen.getByRole("checkbox", { name: /I agree/ }));
    await placeReady();
    fireEvent.click(placeButton());
    await waitFor(() => expect(fx.placed).toHaveLength(1));
    expect(fx.placed[0]?.acceptedTermsContentSha256).toBe("def456");
  });

  it("terms first published mid-checkout: place attempt stops for agreement", async () => {
    fx.termsPublished = false;
    fx.whatsAppNumber = null;
    renderCheckout();
    await fillContact();
    await placeReady();
    fx.termsPublished = true;
    fireEvent.click(placeButton());
    expect(
      await screen.findByText(/has published Ordering Terms\. Please read them and agree/),
    ).toBeTruthy();
    expect(fx.placed).toHaveLength(0);
    expect(await screen.findByRole("checkbox", { name: /I agree/ })).toBeTruthy();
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

  it("branch_closed (E-09): closed reason named, never could-not-be-found", async () => {
    fx.orderErrors = ["orders.branch_closed"];
    renderCheckout();
    await fillContact();
    fireEvent.click(placeButton());
    await screen.findByText(/Your order was not placed/i);
    expect(screen.queryByText(/could not be found/i)).toBeNull();
    expect(fakeWindows[0]!.close).toHaveBeenCalled();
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

  it("too_many_orders (S-02): plain slow-down guidance, retry reuses the same key", async () => {
    fx.orderErrors = ["orders.too_many_orders"];
    renderCheckout();
    await fillContact();
    fireEvent.click(placeButton());
    await screen.findByText(/Too many orders were sent in a short time/i);
    expect(screen.getByText(/wait a few minutes, then press Place order again/i)).toBeTruthy();
    expect(fx.placed).toHaveLength(0);
    fireEvent.click(placeButton());
    await screen.findByText(/Order placed/i);
    expect(fx.placed).toHaveLength(1);
    // Same attempt after the wait: the key is kept, not reminted.
    expect(fx.attempts).toHaveLength(2);
    expect(fx.attempts[1]!.idempotencyKey).toBe(fx.attempts[0]!.idempotencyKey);
  });
});

describe("WhatsApp gating: branch → store (PS-06, server rule)", () => {
  it("store-only number (no branch number) offers the WhatsApp handoff", async () => {
    // Server rule: branch number ?? store number — the store fallback
    // must be offered, not hidden (PS-06).
    fx.whatsAppNumber = "+923001234567";
    fx.branchWhatsAppNumber = null;
    renderCheckout();
    await fillContact();
    expect(placeButton().textContent).toMatch(/WhatsApp/i);
    fireEvent.click(placeButton());
    await screen.findByText(/press\s*Send/i);
    expect(fx.placed).toHaveLength(1);
    expect(fx.waCalls).toHaveLength(1);
    expect(fakeWindows[0]!.location.href).toContain("wa.me");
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
    await placeReady();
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
    // The disabled reason travels with the dock, directly above the button.
    const bar = screen.getByTestId("place-order-bar");
    expect(bar.contains(placeButton())).toBe(true);
    expect(bar.textContent).toMatch(/Add your location pin/i);
    // Manual pin.
    fireEvent.click(screen.getByRole("button", { name: /Choose location on map/i }));
    fireEvent.click(await screen.findByRole("button", { name: /Drop pin here/i }));
    expect(screen.getByText(/✓ Location added/i)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Save location/i }));
    await placeReady();
    // Clear returns to required-missing.
    fireEvent.click(screen.getByRole("button", { name: /Clear location pin/i }));
    expect(placeButton()).toBeDisabled();
    // Re-add and place: coords sent together.
    fireEvent.click(screen.getByRole("button", { name: /Choose location on map/i }));
    fireEvent.click(await screen.findByRole("button", { name: /Drop pin here/i }));
    fireEvent.click(screen.getByRole("button", { name: /Save location/i }));
    await placeReady();
    fireEvent.click(placeButton());
    await screen.findByText(/Order placed/i);
    expect(fx.placed[0]).toMatchObject({ deliveryLatitude: 33.71, deliveryLongitude: 73.01 });
  });

  it("E-17 keyboard pin: start at the shop and nudge with buttons, no map tap/drag", async () => {
    fx.deliveryRadiusKm = 10;
    renderCheckout();
    await fillContact();
    tapType("2");
    fireEvent.change(document.querySelector("#co-address") as Element, {
      target: { value: "House 1, Cantt" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Choose location on map/i }));
    fireEvent.click(await screen.findByRole("button", { name: /Start pin at the shop/i }));
    expect(screen.getByText(/Pin is at the shop/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Move pin up" }));
    fireEvent.click(screen.getByRole("button", { name: "Move pin right" }));
    fireEvent.click(screen.getByRole("button", { name: /Save location/i }));
    await placeReady();
    fireEvent.click(placeButton());
    await screen.findByText(/Order placed/i);
    // Branch pin 33.7/73.0 nudged one ~100 m step up and right.
    expect(fx.placed[0]!.deliveryLatitude).toBeCloseTo(33.7009, 6);
    expect(fx.placed[0]!.deliveryLongitude).toBeCloseTo(73.0009, 6);
  });

  it("required in polygon mode; pin outside area warns and blocks with reason", async () => {
    fx.deliveryAreaType = "polygon";
    fx.deliveryPolygon = [
      [33.69, 72.99], [33.69, 73.01], [33.71, 73.01], [33.71, 72.99],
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
    await placeReady();
  });

  it("server out-of-area refusal: clear message, address and cart retained", async () => {
    fx.orderErrors = ["orders.delivery_out_of_area"];
    renderCheckout();
    await fillContact();
    tapType("2");
    fireEvent.change(document.querySelector("#co-address") as Element, {
      target: { value: "House 9, Far Town" },
    });
    await placeReady();
    fireEvent.click(placeButton());
    await screen.findByText(/outside the delivery area/i);
    expect((document.querySelector("#co-address") as HTMLTextAreaElement).value)
      .toBe("House 9, Far Town");
    expect(screen.getByText(/^Item$/)).toBeTruthy();
    expect(screen.getByLabelText(/Quantity 1/)).toBeTruthy();
    await waitFor(() => expect(fakeWindows[0]!.close).toHaveBeenCalled());
  });

  it("server no-delivery-area refusal (no_delivery_area): plain guidance, not a pin problem", async () => {
    fx.orderErrors = ["orders.delivery_area_not_set"];
    renderCheckout();
    await fillContact();
    tapType("2");
    fireEvent.change(document.querySelector("#co-address") as Element, {
      target: { value: "House 9, Far Town" },
    });
    await placeReady();
    fireEvent.click(placeButton());
    await screen.findByText(/not delivering right now — no delivery area is turned on/i);
    expect(screen.queryByText(/outside the delivery area/i)).toBeNull();
    expect((document.querySelector("#co-address") as HTMLTextAreaElement).value)
      .toBe("House 9, Far Town");
  });
});

describe("order summary + fixed place-order dock (PS-01)", () => {
  it("summary shows variant, add-on, quantity and the backend-shaped breakdown; dock carries the same total", async () => {
    fx.taxRatePercent = 5;
    fx.serviceChargeRatePercent = 10;
    sessionStorage.setItem("dk.cart.shop.main", JSON.stringify([
      {
        key: "1-0.0|V1|M1|less spicy", orderCode: "1-0.0", name: "Item",
        unitPrice: 400, quantity: 2, variantOrderCode: "V1", variantName: "Large",
        modifiers: [{ orderCode: "M1", name: "Cheese", priceDelta: 50 }],
        notes: "less spicy", currency: "PKR",
      },
    ]));
    renderCheckout();
    const summary = await screen.findByLabelText("Your order");
    // Line truth: size, add-on with its price, note, unit x quantity.
    expect(summary.textContent).toContain("Large");
    expect(summary.textContent).toContain("+ Cheese");
    expect(summary.textContent).toContain("Note: less spicy");
    expect(screen.getByLabelText("Quantity 2")).toBeTruthy();
    // Breakdown mirrors the server composition: food 900 + service 10%
    // (90) + tax 5% (45) = 1,035 on pickup (no delivery fee, and no
    // discount line — discounts are staff-only, never invented here).
    expect(summary.textContent).toContain("Food total");
    expect(summary.textContent).toContain("Service charge (10%)");
    expect(summary.textContent).toContain("Tax (5%)");
    expect(summary.textContent).not.toContain("Delivery fee");
    expect(summary.textContent).not.toContain("Discount");
    expect(summary.textContent).toContain("1,035");
    expect(summary.textContent).toContain("Pickup from Shop (Main)");
    // PS-01 structural: the dock is FIXED to the viewport bottom and
    // lives inside the form but OUTSIDE the layout grid (as the last
    // grid row it could never stick); it carries button + total, and
    // the form reserves bottom padding so content is not obscured.
    const bar = screen.getByTestId("place-order-bar");
    const form = bar.closest("form");
    expect(form).toBeTruthy();
    const grid = form!.querySelector(":scope > div");
    expect(grid).toBeTruthy();
    expect(grid!.contains(bar)).toBe(false);
    expect(grid!.contains(summary)).toBe(true);
    expect(bar.className).toContain("fixed");
    expect(bar.className).toContain("bottom-0");
    expect(bar.className).toContain("safe-area-inset-bottom");
    expect(form!.className).toMatch(/pb-\[calc\(/);
    expect(bar.contains(placeButton())).toBe(true);
    expect(bar.textContent).toContain("1,035");
  });

  it("paisa totals show two decimals in summary and dock; whole rows stay whole", async () => {
    // Screenshot case: food 1,570 + delivery 150 + tax 5% (78.50)
    // = 1,798.50 — never "Rs 1,798.5".
    fx.taxRatePercent = 5;
    fx.itemPrice = 1570; // menu agrees, so no price-changed reprice
    sessionStorage.setItem("dk.cart.shop.main", JSON.stringify([
      { key: "X||", orderCode: "1-0.0", name: "Item", unitPrice: 1570, quantity: 1, modifiers: [], currency: "PKR" },
    ]));
    renderCheckout("/s/shop/checkout?branch=main&type=delivery");
    const summary = await screen.findByLabelText("Your order");
    expect(summary.textContent).toContain("78.50");
    expect(summary.textContent).toContain("1,798.50");
    expect(summary.textContent).not.toMatch(/1,798\.5(?!\d)/);
    expect(summary.textContent).toContain("1,570");
    expect(summary.textContent).not.toContain("1,570.00");
    const bar = screen.getByTestId("place-order-bar");
    expect(bar.textContent).toContain("1,798.50");
    expect(bar.textContent).not.toMatch(/1,798\.5(?!\d)/);
  });
});

describe("reduced motion (PS-12)", () => {
  it("invalid submit scrolls instantly, not smoothly, when prefers-reduced-motion", async () => {
    const scrollIntoView = vi.fn();
    Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
      configurable: true,
      value: scrollIntoView,
    });
    vi.stubGlobal(
      "matchMedia",
      vi.fn((query: string) => ({
        matches: query.includes("prefers-reduced-motion"),
        media: query,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      })),
    );
    renderCheckout();
    await screen.findByRole("button", { name: /Place order/i });
    // Empty name/phone: validation fails and scrolls to the first error.
    fireEvent.click(placeButton());
    await screen.findByText(/write your name/i);
    expect(scrollIntoView).toHaveBeenCalledWith(
      expect.objectContaining({ behavior: "auto" }),
    );
    expect(scrollIntoView).not.toHaveBeenCalledWith(
      expect.objectContaining({ behavior: "smooth" }),
    );
  });
});

describe("remembered guest details (saved on this phone)", () => {
  it("prefills name/phone/address, clear wipes them, placed order re-saves only with the tick", async () => {
    localStorage.setItem(
      "dk.guest.shop",
      JSON.stringify({ name: "Guest One", phone: "03217778888", address: "House 1, Cantt" }),
    );
    renderCheckout("/s/shop/checkout?branch=main&type=delivery");
    await screen.findByRole("button", { name: /Place order/i });
    expect((document.querySelector("#co-name") as HTMLInputElement).value).toBe("Guest One");
    expect((document.querySelector("#co-phone") as HTMLInputElement).value).toBe("03217778888");
    expect((document.querySelector("#co-address") as HTMLTextAreaElement).value).toBe("House 1, Cantt");
    expect(screen.getByText(/Saved on this phone/)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Clear saved details" }));
    expect(localStorage.getItem("dk.guest.shop")).toBeNull();
    expect((document.querySelector("#co-name") as HTMLInputElement).value).toBe("");
    expect(screen.queryByText(/Saved on this phone/)).toBeNull();

    // Placing an order remembers the (validated) details again ONLY with
    // the explicit opt-in tick (clearing unticked the box).
    const remember = screen.getByRole("checkbox", { name: /Save my name and phone on this phone/ }) as HTMLInputElement;
    expect(remember.checked).toBe(false);
    fireEvent.click(remember);
    fireEvent.change(document.querySelector("#co-name") as Element, { target: { value: "Guest Two" } });
    fireEvent.change(document.querySelector("#co-phone") as Element, { target: { value: "03219998888" } });
    fireEvent.change(document.querySelector("#co-address") as Element, { target: { value: "House 2" } });
    fireEvent.click(placeButton());
    await screen.findByText(/press\s*Send/i);
    expect(JSON.parse(localStorage.getItem("dk.guest.shop") ?? "{}")).toEqual({
      name: "Guest Two",
      phone: "03219998888",
      address: "House 2",
    });
  });
});

describe("guest details opt-in (privacy, shared phones)", () => {
  it("unchecked by default: placed order saves nothing", async () => {
    renderCheckout("/s/shop/checkout?branch=main&type=delivery");
    await fillContact();
    const remember = screen.getByRole("checkbox", {
      name: /Save my name and phone on this phone for next time/,
    }) as HTMLInputElement;
    expect(remember.checked).toBe(false);
    fireEvent.change(document.querySelector("#co-address") as Element, {
      target: { value: "House 1, Cantt" },
    });
    fireEvent.click(placeButton());
    await screen.findByText(/press\s*Send/i);
    expect(fx.placed).toHaveLength(1);
    expect(localStorage.getItem("dk.guest.shop")).toBeNull();
  });

  it("ticked: name, phone and address saved under the same opt-in", async () => {
    renderCheckout("/s/shop/checkout?branch=main&type=delivery");
    await fillContact();
    fireEvent.click(
      screen.getByRole("checkbox", { name: /Save my name and phone on this phone/ }),
    );
    fireEvent.change(document.querySelector("#co-address") as Element, {
      target: { value: "House 1, Cantt" },
    });
    fireEvent.click(placeButton());
    await screen.findByText(/press\s*Send/i);
    expect(JSON.parse(localStorage.getItem("dk.guest.shop") ?? "{}")).toEqual({
      name: "Guest One",
      phone: "03217778888",
      address: "House 1, Cantt",
    });
  });

  it("saved details prefill ticked; unticking removes them at once and placing saves nothing", async () => {
    localStorage.setItem(
      "dk.guest.shop",
      JSON.stringify({ name: "Guest One", phone: "03217778888", address: "House 1, Cantt" }),
    );
    renderCheckout("/s/shop/checkout?branch=main&type=delivery");
    await screen.findByRole("button", { name: /Place order/i });
    expect(screen.getByText(/Saved on this phone/)).toBeTruthy();
    const remember = screen.getByRole("checkbox", {
      name: /Save my name and phone on this phone/,
    }) as HTMLInputElement;
    expect(remember.checked).toBe(true);
    fireEvent.click(remember);
    expect(localStorage.getItem("dk.guest.shop")).toBeNull();
    expect(screen.queryByText(/Saved on this phone/)).toBeNull();
    // Typed/prefilled fields stay for this order; placing saves nothing.
    fireEvent.click(placeButton());
    await screen.findByText(/press\s*Send/i);
    expect(fx.placed).toHaveLength(1);
    expect(localStorage.getItem("dk.guest.shop")).toBeNull();
  });
});

describe("unknown delivery fee", () => {
  it("null fee never renders Free; total is partial and placement blocks plainly (E-13)", async () => {
    fx.deliveryFeeAmount = null;
    renderCheckout("/s/shop/checkout?branch=main&type=delivery");
    const summary = await screen.findByLabelText("Your order");
    expect(summary.textContent).toContain("Delivery fee");
    expect(summary.textContent).toContain("The shop will confirm the fee");
    expect(summary.textContent).not.toContain("Free");
    expect(summary.textContent).toContain("Total so far");
    expect(summary.textContent).toContain("delivery fee to confirm");
    // Placement blocks plainly rather than asserting a guessed
    // expectedTotal the server would contradict.
    await fillContact();
    expect(await screen.findByText(/cannot show your final total/i)).toBeTruthy();
    expect(placeButton()).toBeDisabled();
    expect(fx.placed).toHaveLength(0);
  });
});

describe("pay-cash line honesty (review P1-1)", () => {
  it("known total + cash offered: exact Pay Rs. X in cash line shows", async () => {
    renderCheckout("/s/shop/checkout?branch=main&type=pickup");
    expect(
      await screen.findByText(/Pay Rs\.?\s*100 in cash at the counter\./),
    ).toBeTruthy();
  });

  it("pickup with tax unknown: no exact cash line, never blames the delivery fee", async () => {
    fx.taxRatePercent = null;
    renderCheckout("/s/shop/checkout?branch=main&type=pickup");
    const summary = await screen.findByLabelText("Your order");
    // The unknown is named truthfully in the summary…
    expect(summary.textContent).toContain("Tax");
    expect(summary.textContent).toContain("tax/service to confirm");
    // …and no exact-amount cash promise or delivery-fee blame anywhere.
    expect(screen.queryByText(/Pay Rs\.?\s*[\d,]+ in cash/)).toBeNull();
    expect(screen.queryByText(/delivery fee is still to be confirmed/i)).toBeNull();
    expect(screen.queryByText(/\+ fee to confirm/)).toBeNull();
    await fillContact();
    expect(placeButton()).toBeDisabled();
  });

  it("money unknown (delivery fee unknown): no exact cash line even with COD offered", async () => {
    fx.deliveryFeeAmount = null;
    renderCheckout("/s/shop/checkout?branch=main&type=delivery");
    expect(await screen.findByText("Cash on delivery")).toBeTruthy();
    expect(screen.queryByText(/Pay Rs\.?\s*[\d,]+ in cash/)).toBeNull();
    expect(screen.queryByText(/delivery fee is still to be confirmed/i)).toBeNull();
    const summary = await screen.findByLabelText("Your order");
    expect(summary.textContent).toContain("delivery fee to confirm");
  });

  it("no payment options offered: no cash promise, plain pay-the-shop line only", async () => {
    fx.paymentMethodsAbsent = true;
    renderCheckout("/s/shop/checkout?branch=main&type=pickup");
    expect(await screen.findByText(/Pay the shop directly/)).toBeTruthy();
    expect(screen.queryByText(/Pay Rs\.?\s*[\d,]+ in cash/)).toBeNull();
    expect(screen.queryByText("Cash at the counter")).toBeNull();
  });
});

describe("COD-off and no-area honesty (E-03/E-04)", () => {
  it("COD off: delivery not offered, plain reason, no pay-on-arrival promise", async () => {
    fx.cashOnDelivery = false;
    renderCheckout("/s/shop/checkout?branch=main&type=delivery");
    expect(
      (await screen.findAllByText(/does not take cash on delivery/i)).length,
    ).toBeGreaterThan(0);
    expect(document.querySelector('input[name="orderType"][value="2"]')).toBeNull();
    expect(screen.queryByText(/when your order arrives/i)).toBeNull();
    expect(screen.queryByText("Cash on delivery")).toBeNull();
  });

  it("all delivery areas off: delivery not offered with plain reason", async () => {
    fx.deliveryZones = [];
    renderCheckout("/s/shop/checkout?branch=main&type=delivery");
    expect(
      (await screen.findAllByText(/not delivering right now/i)).length,
    ).toBeGreaterThan(0);
    expect(document.querySelector('input[name="orderType"][value="2"]')).toBeNull();
  });

  it("no area set up (null zones, no legacy geometry): delivery not offered", async () => {
    fx.deliveryZones = null;
    renderCheckout("/s/shop/checkout?branch=main&type=delivery");
    expect(
      (await screen.findAllByText(/no delivery area is set up/i)).length,
    ).toBeGreaterThan(0);
    expect(document.querySelector('input[name="orderType"][value="2"]')).toBeNull();
  });
});

describe("checkout menu-check fail-closed (R-02)", () => {
  it("menu cannot be checked → Place order blocked with retry; retry unblocks", async () => {
    fx.menuFails = true;
    renderCheckout();
    await fillContact();
    expect(await screen.findByText(/We could not check the menu just now/, undefined, { timeout: 8000 })).toBeTruthy();
    expect(placeButton()).toBeDisabled();
    fireEvent.click(placeButton());
    expect(fx.attempts).toHaveLength(0);
    fx.menuFails = false;
    fireEvent.click(screen.getByRole("button", { name: "Check the menu again" }));
    await waitFor(() => expect(placeButton()).not.toBeDisabled());
    fireEvent.click(placeButton());
    await screen.findByText(/Order placed/i);
    expect(fx.placed).toHaveLength(1);
  });
});


describe("mandatory location gate on checkout deep links", () => {
  it("no saved location: checkout content absent, popup non-dismissible, Continue enters checkout", async () => {
    localStorage.removeItem("dk.location.shop");
    renderCheckout("/s/shop/checkout?branch=main&type=delivery");
    expect(await screen.findByRole("heading", { name: "Choose your location" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Place order/i })).toBeNull();
    expect(screen.queryByRole("button", { name: "Close" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.getByRole("dialog")).toBeTruthy();
    // Branch named by the link preselects; Continue still required.
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(await screen.findByRole("button", { name: /Place order/i })).toBeTruthy();
    expect(JSON.parse(localStorage.getItem("dk.location.shop") ?? "{}")).toMatchObject({
      branchCode: "main",
    });
  });

  it("stale saved branch: gate re-asks before checkout", async () => {
    localStorage.setItem("dk.location.shop", JSON.stringify({
      method: "delivery", branchCode: "gone", city: null, area: null,
    }));
    renderCheckout("/s/shop/checkout?branch=main&type=delivery");
    expect(await screen.findByText(/no longer available/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Place order/i })).toBeNull();
  });
});

describe("E-07 confirmation completeness + E-14 checkout Change", () => {
  it("Change reopens the line prefilled; saving updates line and totals in place", async () => {
    renderCheckout();
    await fillContact();
    await placeReady();
    fireEvent.click(await screen.findByRole("button", { name: "Change Item" }));
    // Sheet prefilled from the line (plain, Rs 100); pick Large + Cheese.
    expect(await screen.findByRole("button", { name: /Update order/ })).toBeTruthy();
    fireEvent.click(screen.getByText("Large"));
    fireEvent.click(screen.getByText("Cheese"));
    fireEvent.click(screen.getByRole("button", { name: /Update order/ }));
    expect(await screen.findByText(/Updated Item\. Please check your new total/)).toBeTruthy();
    expect(screen.getByText("Large")).toBeTruthy();
    expect(screen.getAllByText(/Rs 450/).length).toBeGreaterThan(0);
    // Placed body carries the edited configuration, not the old line.
    await placeReady();
    fireEvent.click(placeButton());
    await screen.findByText(/Order placed/i);
    expect(fx.placed[0]).toMatchObject({ expectedTotal: 450 });
    expect((fx.placed[0]!.lines as Record<string, unknown>[])[0]).toMatchObject({
      variantOrderCode: "V1",
      modifierOrderCodes: ["M1"],
    });
  });

  it("confirmation shows type/shop/items/total/payment/status and survives a reload", async () => {
    const first = renderCheckout();
    await fillContact();
    await placeReady();
    fireEvent.click(placeButton());
    await screen.findByText(/Order placed/i);
    expect(screen.getByText(/Pickup · Shop \(Main\)/)).toBeTruthy();
    expect(screen.getByText("Total to pay")).toBeTruthy();
    expect(screen.getByText(/Cash at the counter — pay when you collect/)).toBeTruthy();
    expect(screen.getByText(/Waiting — the shop has your order/)).toBeTruthy();
    expect(screen.getAllByText(/Call \+923001234567/).length).toBeGreaterThan(0);
    // Reload same tab: cart is empty, confirmation restores complete
    // with the S-01 token link — no empty-cart dead end, no re-place.
    first.unmount();
    renderCheckout();
    // P1-3: a restore is labelled as the last order, not a fresh place.
    expect(await screen.findByText(/Your last order/i)).toBeTruthy();
    expect(screen.getByText(/Pickup · Shop \(Main\)/)).toBeTruthy();
    expect(screen.getByText("Total to pay")).toBeTruthy();
    expect(screen.getByText(/do not place it again/)).toBeTruthy();
    const checkLink = screen.getByRole("link", { name: /Check my order/i });
    expect(checkLink.getAttribute("href")).toContain("#t=");
    expect(fx.placed).toHaveLength(1);
  });

  it("P1-3 restored snapshot shows LIVE terminal status, never frozen Waiting", async () => {
    const first = renderCheckout();
    await fillContact();
    await placeReady();
    fireEvent.click(placeButton());
    await screen.findByText(/Order placed/i);
    first.unmount();
    fx.liveStatus = 5; // Rejected since placement
    renderCheckout();
    expect(await screen.findByText(/Your last order/i)).toBeTruthy();
    expect(await screen.findByText(/The shop could not take this order/)).toBeTruthy();
    expect(screen.queryByText(/Waiting — the shop has your order/)).toBeNull();
  });

  it("P1-3 expired / other-branch snapshot does not restore; new cart clears it", async () => {
    const seed = (over: Record<string, unknown>) =>
      sessionStorage.setItem("dk.placedOrder.shop", JSON.stringify({
        orderNumber: "DK-main-9", status: 0, orderType: 0,
        lines: [{ key: "X||", orderCode: "1-0.0", name: "Item", unitPrice: 100, quantity: 1, modifiers: [] }],
        total: 100, currency: null, paymentIntent: 0, branchName: "Main",
        branchCode: "main", placedAt: Date.now(), ...over,
      }));
    sessionStorage.removeItem("dk.cart.shop.main");
    seed({ placedAt: Date.now() - 3 * 60 * 60 * 1000 });
    const a = renderCheckout();
    expect(await screen.findByText(/Your order is empty/)).toBeTruthy();
    expect(sessionStorage.getItem("dk.placedOrder.shop")).toBeNull();
    a.unmount();
    seed({ branchCode: "west", branchName: "West" });
    const b = renderCheckout();
    expect(await screen.findByText(/Your order is empty/)).toBeTruthy();
    expect(screen.queryByText(/DK-main-9/)).toBeNull();
    b.unmount();
    seed({});
    sessionStorage.setItem("dk.cart.shop.main", JSON.stringify([
      { key: "X||", orderCode: "1-0.0", name: "Item", unitPrice: 100, quantity: 1, modifiers: [] },
    ]));
    renderCheckout();
    await screen.findByRole("button", { name: /Place order/i });
    await waitFor(() => expect(sessionStorage.getItem("dk.placedOrder.shop")).toBeNull());
  });

  it("P2 idempotency_conflict routes to checking with the shop, not pressing again", async () => {
    fx.orderErrors = ["orders.idempotency_conflict"];
    renderCheckout();
    await fillContact();
    await placeReady();
    fireEvent.click(placeButton());
    expect(await screen.findByText(/do not place it again yet/)).toBeTruthy();
    expect(screen.getByText(/call the shop to check first/)).toBeTruthy();
    expect(screen.queryByText(/press Place order once more/)).toBeNull();
  });

  it("network failure is ambiguous and honest; retry reuses the same attempt", async () => {
    fx.orderErrors = ["network.offline"];
    renderCheckout();
    await fillContact();
    await placeReady();
    fireEvent.click(placeButton());
    expect(
      await screen.findByText(/may already be with the shop/),
    ).toBeTruthy();
    expect(screen.getByText(/same order will not be placed twice/)).toBeTruthy();
    expect(fx.placed).toHaveLength(0);
    await placeReady();
    fireEvent.click(placeButton());
    await screen.findByText(/Order placed/i);
    expect(fx.attempts).toHaveLength(2);
    expect(fx.attempts[0]!.idempotencyKey).toBe(fx.attempts[1]!.idempotencyKey);
    expect(fx.placed).toHaveLength(1);
  });
});

describe("Q-13b/Q-13i validation + refresh draft", () => {
  it("refresh mid-checkout restores address, notes and pin from the session draft", async () => {
    sessionStorage.setItem(
      "dk.checkoutDraft.shop.main",
      JSON.stringify({
        values: {
          customerName: "Draft Guest",
          customerPhone: "03217778888",
          orderType: 2,
          deliveryAddress: "House 9, Draft Street",
          deliveryInstructions: "Blue gate",
          notes: "Less spicy",
        },
        coords: { lat: 33.71, lng: 73.01 },
        paymentIntent: 1,
      }),
    );
    renderCheckout("/s/shop/checkout?branch=main&type=delivery");
    await screen.findByRole("button", { name: /Place order/i });
    expect((document.querySelector("#co-name") as HTMLInputElement).value).toBe("Draft Guest");
    expect((document.querySelector("#co-address") as HTMLTextAreaElement).value).toBe(
      "House 9, Draft Street",
    );
    expect((document.querySelector("#co-delivery-notes") as HTMLInputElement).value).toBe("Blue gate");
    expect((document.querySelector("#co-notes") as HTMLTextAreaElement).value).toBe("Less spicy");
    expect(screen.getByText(/Location added/)).toBeTruthy();
    // Counter is described-by text, not silent truncation (Q-13b).
    expect(screen.getAllByText(/of 1000 letters/).length).toBeGreaterThan(0);
  });

  it("draft orderType never overrides an explicit choice carried into checkout (Q-13 review)", async () => {
    const draft = (orderType: number) =>
      sessionStorage.setItem(
        "dk.checkoutDraft.shop.main",
        JSON.stringify({
          values: {
            customerName: "Draft Guest",
            customerPhone: "03217778888",
            orderType,
            deliveryAddress: "House 9, Draft Street",
          },
          coords: null,
          paymentIntent: orderType === 2 ? 1 : 0,
        }),
      );
    const checked = (value: string) =>
      (document.querySelector(`input[name="orderType"][value="${value}"]`) as HTMLInputElement)
        .checked;

    // Draft says delivery, the customer explicitly arrived as pickup:
    // pickup wins; the typed draft details still restore.
    draft(2);
    const first = renderCheckout("/s/shop/checkout?branch=main&type=pickup");
    await screen.findByRole("button", { name: /Place order/i });
    expect(checked("0")).toBe(true);
    expect(checked("2")).toBe(false);
    expect(document.querySelector("#co-address")).toBeNull();
    expect((document.querySelector("#co-name") as HTMLInputElement).value).toBe("Draft Guest");
    first.unmount();

    // And the mirror: draft pickup, explicit delivery arrival.
    draft(0);
    renderCheckout("/s/shop/checkout?branch=main&type=delivery");
    await screen.findByRole("button", { name: /Place order/i });
    expect(checked("2")).toBe(true);
    expect(checked("0")).toBe(false);
    expect((document.querySelector("#co-address") as HTMLTextAreaElement).value).toBe(
      "House 9, Draft Street",
    );
  });

  it("typing saves a draft; placing the order clears it", async () => {
    renderCheckout();
    await fillContact();
    await waitFor(() => {
      const draft = JSON.parse(sessionStorage.getItem("dk.checkoutDraft.shop.main") ?? "null");
      expect(draft?.values?.customerName).toBe("Guest One");
    });
    await placeReady();
    fireEvent.click(placeButton());
    await screen.findByText(/press\s*Send/i);
    expect(sessionStorage.getItem("dk.checkoutDraft.shop.main")).toBeNull();
  });
});
