import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { act, render, screen, fireEvent } from "@testing-library/react";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import OrderStatusPage from "./OrderStatusPage";

/* S-01: the per-order access token issued at placement (43 base64url
 * chars). The mocked backend refuses every credential call without it,
 * exactly like the real one — number + phone alone finds nothing. */
const ACCESS_TOKEN = "xY9-_aB3xY9-_aB3xY9-_aB3xY9-_aB3xY9-_aB3xY9";

const fx = vi.hoisted(() => ({
  statusCalls: 0,
  waCalls: 0,
  waErrors: [] as string[],
  whatsAppNumber: "+923001234567" as string | null,
  orderPhone: "03217778888",
  waPhones: [] as string[],
  statusCode: 0,
  fulfillmentCode: 0,
  branches: [] as { name: string; code: string; whatsAppNumber: string | null }[],
  receiptBranchCode: "main" as string | null,
  receiptAddress: "House 4, Main Road" as string | null,
  statusErrors: [] as string[],
  receiptCalls: 0,
  receiptStatusCode: null as number | null,
  receiptItems: [] as unknown[],
}));

vi.mock("@/lib/api/client", () => ({
  apiRequest: vi.fn(async (path: string, opts?: { body?: { phone?: string; accessToken?: string | null } }) => {
    if (path === "/s/shop") {
      return {
        slug: "shop",
        name: "Shop",
        whatsAppNumber: fx.whatsAppNumber,
        phone: "+923001234567",
        digitalMenuEnabled: true,
        branches: fx.branches,
        theme: null,
      };
    }
    if (path.endsWith("/status")) {
      fx.statusCalls += 1;
      const statusError = fx.statusErrors.shift();
      if (statusError) {
        const { ApiProblem } = await import("@/lib/api/problem");
        throw new ApiProblem(500, statusError, "boom");
      }
      if (opts?.body?.phone !== fx.orderPhone || opts?.body?.accessToken !== ACCESS_TOKEN) {
        const { ApiProblem } = await import("@/lib/api/problem");
        throw new ApiProblem(404, "orders.not_found", "nope");
      }
      return {
        orderNumber: "DK-main-1",
        status: fx.statusCode,
        paymentStatus: 0,
        fulfillmentStatus: fx.fulfillmentCode,
        total: 250,
        currency: "PKR",
        createdAtUtc: null,
      };
    }
    if (path.endsWith("/receipt")) {
      fx.receiptCalls += 1;
      if (opts?.body?.phone !== fx.orderPhone || opts?.body?.accessToken !== ACCESS_TOKEN) {
        const { ApiProblem } = await import("@/lib/api/problem");
        throw new ApiProblem(404, "orders.not_found", "nope");
      }
      return {
        orderNumber: "DK-main-1", branchCode: fx.receiptBranchCode, branchName: "Main",
        storeName: "Shop", items: fx.receiptItems, subtotal: 250, total: 250, currency: "PKR",
        customerName: "Ali Raza", deliveryAddress: fx.receiptAddress,
        deliveryInstructions: "Ring twice", notes: "Less spicy",
        status: fx.receiptStatusCode, paymentStatus: fx.receiptStatusCode == null ? null : 0,
      };
    }
    if (path.endsWith("/whatsapp-link")) {
      fx.waCalls += 1;
      fx.waPhones.push(opts?.body?.phone ?? "");
      if (opts?.body?.phone !== fx.orderPhone || opts?.body?.accessToken !== ACCESS_TOKEN) {
        // Wrong credential: the same oracle-free 404 as a missing number.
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

function renderPage(entry = "/s/shop/order/DK-main-1") {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[entry]}>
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
  fx.statusCode = 0;
  fx.fulfillmentCode = 0;
  fx.branches = [];
  fx.receiptBranchCode = "main";
  fx.receiptAddress = "House 4, Main Road";
  fx.statusErrors = [];
  fx.receiptCalls = 0;
  fx.receiptStatusCode = null;
  fx.receiptItems = [];
  sessionStorage.clear();
  window.history.replaceState(null, "", "/");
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
    sessionStorage.setItem("dk.orderAccessToken.shop.DK-main-1", ACCESS_TOKEN);
    renderPage();
    await screen.findByText(/Waiting — the shop has your order/i);
    expect(fx.statusCalls).toBe(1);
  });

  it("receipt shows the customer's own name, address, instructions and note", async () => {
    sessionStorage.setItem("dk.orderPhone.shop.DK-main-1", "03217778888");
    sessionStorage.setItem("dk.orderAccessToken.shop.DK-main-1", ACCESS_TOKEN);
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: /See my bill/i }));
    expect(await screen.findByText("Ali Raza")).toBeInTheDocument();
    expect(screen.getByText(/House 4, Main Road/)).toBeInTheDocument();
    expect(screen.getByText("Ring twice")).toBeInTheDocument();
    expect(screen.getByText("Less spicy")).toBeInTheDocument();
  });

  it("receipt shows delivery instructions even without an address", async () => {
    fx.receiptAddress = null;
    sessionStorage.setItem("dk.orderPhone.shop.DK-main-1", "03217778888");
    sessionStorage.setItem("dk.orderAccessToken.shop.DK-main-1", ACCESS_TOKEN);
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: /See my bill/i }));
    expect(await screen.findByText("Delivery instructions")).toBeInTheDocument();
    expect(screen.getByText("Ring twice")).toBeInTheDocument();
    expect(screen.queryByText("Deliver to")).toBeNull();
  });

  it("WhatsApp handoff pre-opens, navigates, then offers Open WhatsApp again", async () => {
    sessionStorage.setItem("dk.orderPhone.shop.DK-main-1", "03217778888");
    sessionStorage.setItem("dk.orderAccessToken.shop.DK-main-1", ACCESS_TOKEN);
    renderPage();
    const btn = await screen.findByRole("button", { name: /Send order on WhatsApp/i });
    fireEvent.click(btn);
    await screen.findByRole("button", { name: /Open WhatsApp again/i });
    expect(fakeWindow.location.href).toContain("wa.me");
    expect(screen.getByText(/press Send there/i)).toBeTruthy();
  });

  it("editing the phone after lookup does not kill WhatsApp — handoff uses the verified phone", async () => {
    sessionStorage.setItem("dk.orderPhone.shop.DK-main-1", "03217778888");
    sessionStorage.setItem("dk.orderAccessToken.shop.DK-main-1", ACCESS_TOKEN);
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
    sessionStorage.setItem("dk.orderAccessToken.shop.DK-main-1", ACCESS_TOKEN);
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
    sessionStorage.setItem("dk.orderAccessToken.shop.DK-main-1", ACCESS_TOKEN);
    renderPage();
    await screen.findByText(/Waiting — the shop has your order/i);
    // Honest copy once gating knows there is truly no number (PS-06).
    await screen.findByText(/has not set up WhatsApp/i);
    expect(screen.queryByRole("button", { name: /WhatsApp/i })).toBeNull();
  });

  it("other-branch-only number hides WhatsApp on status (PS-06)", async () => {
    // Server uses the ORDER's branch (main: no number) then the store
    // (none) — the other branch's number must not promise a button.
    fx.whatsAppNumber = null;
    fx.branches = [
      { name: "Main", code: "main", whatsAppNumber: null },
      { name: "Other", code: "other", whatsAppNumber: "+923219998888" },
    ];
    fx.receiptBranchCode = "main";
    sessionStorage.setItem("dk.orderPhone.shop.DK-main-1", "03217778888");
    sessionStorage.setItem("dk.orderAccessToken.shop.DK-main-1", ACCESS_TOKEN);
    renderPage();
    await screen.findByText(/Waiting — the shop has your order/i);
    await screen.findByText(/has not set up WhatsApp/i);
    expect(screen.queryByRole("button", { name: /WhatsApp/i })).toBeNull();
  });

  it("order-branch number offers WhatsApp even with no store number (PS-06)", async () => {
    fx.whatsAppNumber = null;
    fx.branches = [
      { name: "Main", code: "main", whatsAppNumber: "0321 7778888" },
      { name: "Other", code: "other", whatsAppNumber: null },
    ];
    fx.receiptBranchCode = "main";
    sessionStorage.setItem("dk.orderPhone.shop.DK-main-1", "03217778888");
    sessionStorage.setItem("dk.orderAccessToken.shop.DK-main-1", ACCESS_TOKEN);
    renderPage();
    expect(
      await screen.findByRole("button", { name: /Send order on WhatsApp/i }),
    ).toBeTruthy();
  });

  it("poll failure keeps the verified order + quiet note; next poll recovers (PS-09)", async () => {
    sessionStorage.setItem("dk.orderPhone.shop.DK-main-1", "03217778888");
    sessionStorage.setItem("dk.orderAccessToken.shop.DK-main-1", ACCESS_TOKEN);
    // Fake timers BEFORE render so the 30s poll interval is fake too;
    // shouldAdvanceTime lets findBy* settle the first lookup.
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      renderPage();
      await screen.findByText(/Waiting — the shop has your order/i);
      fx.statusErrors = ["http.500"];
      // Q-01: healthy poll is 30s ±10% jitter — advance past the max.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(35_000);
      });
      // Still rendered, no not-found wipe, quiet couldn't-refresh note.
      expect(screen.getByText(/Waiting — the shop has your order/i)).toBeTruthy();
      expect(screen.getByText(/could not refresh just now/i)).toBeTruthy();
      expect(screen.queryByText(/could not find this order/i)).toBeNull();
      // Recovery: the next poll succeeds and the note clears.
      fx.statusCode = 2; // Preparing
      // Q-01: after a failure the next poll backs off to 60s ±10%.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(70_000);
      });
      expect(screen.queryByText(/could not refresh just now/i)).toBeNull();
      expect(screen.getAllByText(/Your food is being made/i).length).toBeGreaterThan(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("manual lookup failure shows the oracle-free not-found (PS-09)", async () => {
    sessionStorage.setItem("dk.orderPhone.shop.DK-main-1", "03217778888");
    sessionStorage.setItem("dk.orderAccessToken.shop.DK-main-1", ACCESS_TOKEN);
    renderPage();
    await screen.findByText(/Waiting — the shop has your order/i);
    fireEvent.change(document.querySelector("#os-phone") as Element, {
      target: { value: "03009998888" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Check my order/i }));
    await screen.findByText(/could not find this order/i);
    expect(screen.queryByText(/Waiting — the shop has your order/i)).toBeNull();
  });
});

describe("status journey (design lane)", () => {
  it("Preparing: icon+words journey with current step marked, what-happens-next, call action, self-updating note", async () => {
    fx.statusCode = 2; // Preparing
    sessionStorage.setItem("dk.orderPhone.shop.DK-main-1", "03217778888");
    sessionStorage.setItem("dk.orderAccessToken.shop.DK-main-1", ACCESS_TOKEN);
    renderPage();
     expect((await screen.findAllByText(/Your food is being made/i)).length).toBeGreaterThan(0);
    const journey = screen.getByLabelText("Order progress");
    for (const label of ["Waiting", "Accepted", "Being made", "Ready", "Done"]) {
      expect(journey.textContent).toContain(label);
    }
    const current = journey.querySelector('[aria-current="step"]');
    expect(current?.textContent).toContain("Being made");
    expect(screen.getByText(/What happens next/i)).toBeTruthy();
    expect(screen.getByText(/updates by itself/i)).toBeTruthy();
    const call = screen.getAllByRole("link", { name: /Call the shop/i })[0]!;
    expect(call.getAttribute("href")).toBe("tel:+923001234567");
    // No invented ETA anywhere on the page.
    expect(document.body.textContent).not.toMatch(/minutes|arriving in/i);
  });

  it("Rejected: no journey steps, honest next step instead", async () => {
    fx.statusCode = 5; // Rejected
    sessionStorage.setItem("dk.orderPhone.shop.DK-main-1", "03217778888");
    sessionStorage.setItem("dk.orderAccessToken.shop.DK-main-1", ACCESS_TOKEN);
    renderPage();
     expect((await screen.findAllByText(/The shop could not take this order/i)).length).toBeGreaterThan(0);
    expect(screen.queryByLabelText("Order progress")).toBeNull();
    expect(screen.getByText(/place a new order from the menu/i)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /WhatsApp/i })).toBeNull();
  });
});

describe("S-01 order access token", () => {
  it("without a token there is no phone-only lookup — recovery via the shop", async () => {
    // Even with the correct phone stashed, no token = no lookup form,
    // no status call: number + phone alone was the guessable credential.
    sessionStorage.setItem("dk.orderPhone.shop.DK-main-1", "03217778888");
    renderPage();
    expect(await screen.findByText(/Open your order link/i)).toBeTruthy();
    expect(screen.getByText(/contact the shop/i)).toBeTruthy();
    expect(screen.queryByLabelText(/Your mobile number/i)).toBeNull();
    expect(screen.queryByRole("button", { name: /Check my order/i })).toBeNull();
    expect((await screen.findAllByRole("link", { name: /Call the shop/i })).length).toBeGreaterThan(0);
    expect(fx.statusCalls).toBe(0);
  });

  it("the link fragment token + typed phone opens the order", async () => {
    renderPage(`/s/shop/order/DK-main-1#t=${ACCESS_TOKEN}`);
    fireEvent.change(await screen.findByLabelText(/Your mobile number/i), {
      target: { value: "03217778888" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Check my order/i }));
    await screen.findByText(/Waiting — the shop has your order/i);
    expect(fx.statusCalls).toBe(1);
  });

  it("the fragment token is scrubbed from the URL once stashed, and a refresh still opens the order", async () => {
    // S-01 fix cycle 1: the credential must not linger in the
    // address bar / history once this tab has it stashed.
    window.history.replaceState(
      null,
      "",
      `/s/shop/order/DK-main-1#t=${ACCESS_TOKEN}`,
    );
    const first = renderPage(`/s/shop/order/DK-main-1#t=${ACCESS_TOKEN}`);
    await screen.findByLabelText(/Your mobile number/i);
    expect(window.location.pathname).toBe("/s/shop/order/DK-main-1");
    expect(window.location.hash).toBe("");
    expect(sessionStorage.getItem("dk.orderAccessToken.shop.DK-main-1")).toBe(
      ACCESS_TOKEN,
    );
    fireEvent.change(screen.getByLabelText(/Your mobile number/i), {
      target: { value: "03217778888" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Check my order/i }));
    await screen.findByText(/Waiting — the shop has your order/i);

    // Refresh: no fragment in the URL any more — the same-tab stash
    // alone must still open the order, and Q-13i verified-phone
    // stash means it reopens by itself without retyping.
    first.unmount();
    renderPage("/s/shop/order/DK-main-1");
    await screen.findByText(/Waiting — the shop has your order/i);
    expect(fx.statusCalls).toBe(2);
  });

  it("a wrong token in the link is the same generic not-found", async () => {
    const wrong = "Z".repeat(43);
    sessionStorage.setItem("dk.orderPhone.shop.DK-main-1", "03217778888");
    renderPage(`/s/shop/order/DK-main-1#t=${wrong}`);
    await screen.findByText(/could not find this order/i);
    expect(screen.queryByText(/Waiting — the shop has your order/i)).toBeNull();
  });
});

describe("P2 receipt refresh on status change", () => {
  it("non-terminal change (Pending -> Confirmed) refreshes the receipt once", async () => {
    sessionStorage.setItem("dk.orderPhone.shop.DK-main-1", "03217778888");
    sessionStorage.setItem("dk.orderAccessToken.shop.DK-main-1", ACCESS_TOKEN);
    fx.receiptStatusCode = 0;
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      renderPage();
      expect((await screen.findAllByText(/Waiting — the shop has your order/i)).length).toBeGreaterThan(0);
      await screen.findByText("Ali Raza");
      expect(fx.receiptCalls).toBe(1);
      fx.statusCode = 1; // Confirmed — not terminal
      fx.receiptStatusCode = 1;
      await act(async () => {
        await vi.advanceTimersByTimeAsync(35_000);
      });
      expect(screen.getAllByText(/Accepted — the shop said yes/i).length).toBeGreaterThan(0);
      await vi.waitFor(() => expect(fx.receiptCalls).toBe(2));
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("E-07 receipt completeness on the status page", () => {
  it("verified lookup auto-loads the receipt: type, branch, items, total, payment", async () => {
    sessionStorage.setItem("dk.orderPhone.shop.DK-main-1", "03217778888");
    sessionStorage.setItem("dk.orderAccessToken.shop.DK-main-1", ACCESS_TOKEN);
    renderPage();
    // No "See my bill" tap: the receipt is already complete.
    expect(await screen.findByText("Ali Raza")).toBeInTheDocument();
    expect(screen.getByText("Total to pay")).toBeInTheDocument();
    expect(screen.getByText(/Waiting — the shop has your order/i)).toBeInTheDocument();
  });
});

describe("Q-03 receipt price history + Q-04 unknown status", () => {
  it("deal saving and discounted was-price render from snapshots; old lines show neither", async () => {
    fx.receiptItems = [
      { productName: "Family Deal", quantity: 2, unitPrice: 500, lineTotal: 1000,
        isDeal: true, components: [{ name: "Burger", quantity: 2 }],
        savingsAmount: 490, originalUnitPrice: 900, discountType: 1, discountValue: 10 },
      { productName: "Zinger", quantity: 1, unitPrice: 400, lineTotal: 400,
        savingsAmount: null, originalUnitPrice: 500, discountType: 1, discountValue: 20 },
      { productName: "Old Fries", quantity: 1, unitPrice: 200, lineTotal: 200 },
    ];
    sessionStorage.setItem("dk.orderPhone.shop.DK-main-1", "03217778888");
    sessionStorage.setItem("dk.orderAccessToken.shop.DK-main-1", ACCESS_TOKEN);
    renderPage();
    expect(await screen.findByText(/Save .*980/)).toBeInTheDocument();
    expect(screen.getByText(/Was .*500/)).toBeInTheDocument();
    expect(screen.queryByText(/Was .*1,?800/)).toBeNull();
  });

  it("unknown future status shows plain words, never the raw code", async () => {
    fx.statusCode = 99;
    sessionStorage.setItem("dk.orderPhone.shop.DK-main-1", "03217778888");
    sessionStorage.setItem("dk.orderAccessToken.shop.DK-main-1", ACCESS_TOKEN);
    renderPage();
    expect(await screen.findByText(/Ask the shop about this order/i)).toBeInTheDocument();
    expect(screen.queryByText(/^99$/)).toBeNull();
  });
});
