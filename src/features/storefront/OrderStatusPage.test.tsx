import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import OrderStatusPage from "./OrderStatusPage";

const fx = vi.hoisted(() => ({
  statusCalls: 0,
  waCalls: 0,
  waErrors: [] as string[],
  whatsAppNumber: "+923001234567" as string | null,
  orderPhone: "03217778888",
  waPhones: [] as string[],
}));

vi.mock("@/lib/api/client", () => ({
  apiRequest: vi.fn(async (path: string, opts?: { body?: { phone?: string } }) => {
    if (path === "/s/shop") {
      return {
        slug: "shop",
        name: "Shop",
        whatsAppNumber: fx.whatsAppNumber,
        digitalMenuEnabled: true,
        branches: [],
        theme: null,
      };
    }
    if (path.endsWith("/status")) {
      fx.statusCalls += 1;
      if (opts?.body?.phone !== fx.orderPhone) {
        const { ApiProblem } = await import("@/lib/api/problem");
        throw new ApiProblem(404, "orders.not_found", "nope");
      }
      return {
        orderNumber: "DK-main-1",
        status: 0,
        paymentStatus: 0,
        fulfillmentStatus: 0,
        total: 250,
        currency: "PKR",
        createdAtUtc: null,
      };
    }
    if (path.endsWith("/whatsapp-link")) {
      fx.waCalls += 1;
      fx.waPhones.push(opts?.body?.phone ?? "");
      if (opts?.body?.phone !== fx.orderPhone) {
        // Wrong phone: the same oracle-free 404 as a missing number.
        const { ApiProblem } = await import("@/lib/api/problem");
        throw new ApiProblem(404, "orders.not_found", "nope");
      }
      const code = fx.waErrors.shift();
      if (code) {
        const { ApiProblem } = await import("@/lib/api/problem");
        throw new ApiProblem(404, code, "nope");
      }
      return { url: "https://wa.me/923001234567?text=order" };
    }
    throw new Error(`unexpected ${path}`);
  }),
}));

let fakeWindow: {
  closed: boolean;
  opener: unknown;
  document: { title: string };
  location: { href: string };
  close: ReturnType<typeof vi.fn>;
};

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={["/s/shop/order/DK-main-1"]}>
        <Routes>
          <Route path="/s/:slug/order/:orderNumber" element={<OrderStatusPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  fx.statusCalls = 0;
  fx.waCalls = 0;
  fx.waErrors = [];
  fx.whatsAppNumber = "+923001234567";
  fx.waPhones = [];
  sessionStorage.clear();
  fakeWindow = {
    closed: false,
    opener: {},
    document: { title: "" },
    location: { href: "" },
    close: vi.fn(),
  };
  vi.stubGlobal(
    "open",
    vi.fn(() => fakeWindow),
  );
});
afterEach(() => vi.unstubAllGlobals());

describe("order status page", () => {
  it("auto-loads status when the phone was stashed at placement", async () => {
    sessionStorage.setItem("dk.orderPhone.shop.DK-main-1", "03217778888");
    renderPage();
    await screen.findByText(/Waiting — the shop has your order/i);
    expect(fx.statusCalls).toBe(1);
  });

  it("WhatsApp handoff pre-opens, navigates, then offers Open WhatsApp again", async () => {
    sessionStorage.setItem("dk.orderPhone.shop.DK-main-1", "03217778888");
    renderPage();
    const btn = await screen.findByRole("button", { name: /Send order on WhatsApp/i });
    fireEvent.click(btn);
    await screen.findByRole("button", { name: /Open WhatsApp again/i });
    expect(fakeWindow.location.href).toContain("wa.me");
    expect(screen.getByText(/press Send there/i)).toBeTruthy();
  });

  it("editing the phone after lookup does not kill WhatsApp — handoff uses the verified phone", async () => {
    sessionStorage.setItem("dk.orderPhone.shop.DK-main-1", "03217778888");
    renderPage();
    const btn = await screen.findByRole("button", { name: /Send order on WhatsApp/i });
    // Customer edits the field to a different (wrong) mobile, then taps
    // WhatsApp. The handoff must still use the phone that verified.
    fireEvent.change(document.querySelector("#os-phone") as Element, {
      target: { value: "03009998888" },
    });
    fireEvent.click(btn);
    await screen.findByRole("button", { name: /Open WhatsApp again/i });
    expect(fx.waPhones).toEqual(["03217778888"]);
    expect(fakeWindow.location.href).toContain("wa.me");
  });

  it("a no-number verdict clears when the phone is edited, so the action returns", async () => {
    fx.waErrors = ["orders.not_found"];
    sessionStorage.setItem("dk.orderPhone.shop.DK-main-1", "03217778888");
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: /Send order on WhatsApp/i }));
    await screen.findByText(/has not set up WhatsApp/i);
    expect(screen.queryByRole("button", { name: /WhatsApp/i })).toBeNull();
    // Editing the phone resets the stale verdict; the action is back and
    // the retry succeeds with the verified phone.
    fireEvent.change(document.querySelector("#os-phone") as Element, {
      target: { value: "0321 7778888" },
    });
    fireEvent.click(await screen.findByRole("button", { name: /Send order on WhatsApp/i }));
    await screen.findByRole("button", { name: /Open WhatsApp again/i });
    expect(fx.waPhones).toEqual(["03217778888", "03217778888"]);
  });

  it("hides the WhatsApp action when the shop has no usable number", async () => {
    fx.whatsAppNumber = null;
    sessionStorage.setItem("dk.orderPhone.shop.DK-main-1", "03217778888");
    renderPage();
    await screen.findByText(/Waiting — the shop has your order/i);
    expect(screen.queryByRole("button", { name: /WhatsApp/i })).toBeNull();
  });
});
