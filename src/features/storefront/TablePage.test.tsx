import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { MemoryRouter, Routes, Route, useNavigate } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import TablePage from "./TablePage";

const fx = vi.hoisted(() => ({
  orderPosts: [] as Record<string, unknown>[],
  billCalls: 0,
  waCalls: 0,
  waErrors: [] as string[],
  sessionStatus: "Open",
  profileFails: false,
}));

vi.mock("@/lib/api/client", () => ({
  apiRequest: vi.fn(async (path: string, opts?: { body?: unknown }) => {
    if (path === "/qr/table/validate") {
      return {
        storeSlug: "shop",
        storeName: "Shop",
        branchName: "Main",
        branchCode: "main",
        tableName: "Table 4",
        sectionName: null,
        sessionStatus: fx.sessionStatus,
        hasOpenSession: fx.sessionStatus === "Open",
        taxRatePercent: 0,
        serviceChargeRatePercent: 0,
      };
    }
    if (path === "/s/shop") {
      if (fx.profileFails) {
        // Unpublic store: the public profile 404s while QR ordering works.
        const { ApiProblem } = await import("@/lib/api/problem");
        throw new ApiProblem(404, "store.not_found", "nope");
      }
      return {
        slug: "shop",
        name: "Shop",
        whatsAppNumber: "+923001234567",
        digitalMenuEnabled: true,
        taxRatePercent: 0,
        serviceChargeRatePercent: 0,
        branches: [{ name: "Main", code: "main", whatsAppNumber: null }],
        theme: null,
      };
    }
    if (path.includes("/menu")) {
      return {
        storeName: "Shop",
        branchCode: "main",
        sections: [
          {
            name: "Food",
            items: [
              { name: "Burger", price: 500, orderCode: "B1", variants: [], modifierGroups: [] },
            ],
          },
        ],
      };
    }
    if (path === "/qr/table/orders") {
      fx.orderPosts.push(opts?.body as Record<string, unknown>);
      return { orderNumber: "DK-T-1", status: 0 };
    }
    if (path === "/qr/table/bill") {
      fx.billCalls += 1;
      return {
        status: fx.sessionStatus,
        orders: fx.orderPosts.length ? [{ orderNumber: "DK-T-1", status: 0, total: 500 }] : [],
        subtotal: fx.orderPosts.length ? 500 : 0,
        total: fx.orderPosts.length ? 500 : 0,
        outstandingAmount: fx.orderPosts.length ? 500 : 0,
      };
    }
    if (path.includes("/whatsapp-link")) {
      fx.waCalls += 1;
      const code = fx.waErrors.shift();
      if (code) {
        const { ApiProblem } = await import("@/lib/api/problem");
        throw new ApiProblem(500, code, "nope");
      }
      return { url: "https://wa.me/923001234567?text=dinein" };
    }
    throw new Error(`unexpected ${path}`);
  }),
}));

let fakeWindows: {
  closed: boolean;
  opener: unknown;
  document: { title: string };
  location: { href: string };
  close: ReturnType<typeof vi.fn>;
}[] = [];

function renderTable() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={["/t/secret-token"]}>
        <Routes>
          <Route path="/t/:token" element={<TablePage />} />
          <Route path="/t" element={<TablePage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

function GoTo({ to }: { to: string }) {
  const navigate = useNavigate();
  return (
    <button type="button" onClick={() => navigate(to)}>
      go-to-other-table
    </button>
  );
}

async function addBurgerAndOpenDrawer() {
  fireEvent.click(await screen.findByRole("button", { name: /Add Burger/i }));
  fireEvent.click(await screen.findByRole("button", { name: /^Add ·/i }));
  fireEvent.click(await screen.findByRole("button", { name: /View order/i }));
}

beforeEach(() => {
  fx.orderPosts = [];
  fx.billCalls = 0;
  fx.waCalls = 0;
  fx.waErrors = [];
  fx.sessionStatus = "Open";
  fx.profileFails = false;
  fakeWindows = [];
  sessionStorage.clear();
  vi.stubGlobal(
    "open",
    vi.fn(() => {
      const win = {
        closed: false,
        opener: {},
        document: { title: "" },
        location: { href: "" },
        close: vi.fn(() => {
          win.closed = true;
        }),
      };
      fakeWindows.push(win);
      return win;
    }),
  );
});
afterEach(() => vi.unstubAllGlobals());

describe("table QR dine-in", () => {
  it("send order & continue to WhatsApp: one order, bill auto-refreshes, token stripped from URL", async () => {
    renderTable();
    expect((await screen.findAllByText(/Table 4/)).length).toBeGreaterThan(0);
    // Token moved to sessionStorage and out of the address bar.
    expect(sessionStorage.getItem("dk.tableToken")).toBe("secret-token");
    expect(window.location.pathname).toBe("/t");

    await addBurgerAndOpenDrawer();
    fireEvent.click(
      await screen.findByRole("button", { name: /Send order & continue to WhatsApp/i }),
    );
    fireEvent.change(document.querySelector("#guestName") as Element, {
      target: { value: "Guest One" },
    });
    fireEvent.change(document.querySelector("#guestPhone") as Element, {
      target: { value: "03217778888" },
    });
    const billBefore = fx.billCalls;
    fireEvent.click(screen.getByRole("button", { name: /Send order & continue to WhatsApp/i }));
    await screen.findByText(/Sent! Your order number is DK-T-1/i);
    expect(fx.orderPosts).toHaveLength(1);
    expect(fx.orderPosts[0]).toMatchObject({
      token: "secret-token",
      customerName: "Guest One",
      customerPhone: "03217778888",
    });
    // WhatsApp link for the placed dine-in order, pre-opened window navigated.
    expect(fx.waCalls).toBe(1);
    expect(fakeWindows[0]!.location.href).toContain("wa.me");
    await screen.findByText(/WhatsApp has opened/i);
    // Bill auto-refreshed after send and shows the order once.
    expect(fx.billCalls).toBeGreaterThan(billBefore);
    await screen.findByText("My bill");
    expect(screen.getAllByText(/DK-T-1/).length).toBeGreaterThan(0);
  });

  it("WhatsApp retry after link failure creates no second order", async () => {
    fx.waErrors = ["http.500"];
    renderTable();
    await addBurgerAndOpenDrawer();
    fireEvent.click(
      await screen.findByRole("button", { name: /Send order & continue to WhatsApp/i }),
    );
    fireEvent.change(document.querySelector("#guestName") as Element, {
      target: { value: "Guest One" },
    });
    fireEvent.change(document.querySelector("#guestPhone") as Element, {
      target: { value: "03217778888" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Send order & continue to WhatsApp/i }));
    await screen.findByText(/WhatsApp did not open/i);
    fireEvent.click(screen.getByRole("button", { name: /Try WhatsApp again/i }));
    await screen.findByRole("button", { name: /Open WhatsApp again/i });
    expect(fx.orderPosts).toHaveLength(1);
    expect(fx.waCalls).toBe(2);
  });

  it("profile unknown (unpublic store): handoff still attempted, server link opens", async () => {
    fx.profileFails = true;
    renderTable();
    await addBurgerAndOpenDrawer();
    fireEvent.click(
      await screen.findByRole("button", { name: /Send order & continue to WhatsApp/i }),
    );
    fireEvent.change(document.querySelector("#guestName") as Element, {
      target: { value: "Guest One" },
    });
    fireEvent.change(document.querySelector("#guestPhone") as Element, {
      target: { value: "03217778888" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Send order & continue to WhatsApp/i }));
    await screen.findByText(/Sent! Your order number is DK-T-1/i);
    expect(fx.orderPosts).toHaveLength(1);
    // The handoff was attempted despite the profile never loading.
    expect(fx.waCalls).toBe(1);
    await screen.findByText(/WhatsApp has opened/i);
    expect(fakeWindows[0]!.location.href).toContain("wa.me");
  });

  it("profile unknown and server has no number: 404 becomes quiet no-number, order stands", async () => {
    fx.profileFails = true;
    fx.waErrors = ["orders.not_found"];
    renderTable();
    await addBurgerAndOpenDrawer();
    fireEvent.click(
      await screen.findByRole("button", { name: /Send order & continue to WhatsApp/i }),
    );
    fireEvent.change(document.querySelector("#guestName") as Element, {
      target: { value: "Guest One" },
    });
    fireEvent.change(document.querySelector("#guestPhone") as Element, {
      target: { value: "03217778888" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Send order & continue to WhatsApp/i }));
    await screen.findByText(/Sent! Your order number is DK-T-1/i);
    expect(fx.orderPosts).toHaveLength(1);
    expect(fx.waCalls).toBe(1);
    // No WhatsApp panel/retry — the shop simply has no number.
    expect(screen.queryByRole("button", { name: /WhatsApp again/i })).toBeNull();
    expect(screen.queryByText(/WhatsApp did not open/i)).toBeNull();
  });

  it("bill-requested session locks ordering", async () => {
    fx.sessionStatus = "BillRequested";
    renderTable();
    await screen.findByText(/Your bill has been asked for/i);
    expect(screen.queryByRole("button", { name: /Send order/i })).toBeNull();
  });
});

describe("table cart survives a reload", () => {
  it("a rebuilt page for the same table still has the guest's food", async () => {
    const first = renderTable();
    await addBurgerAndOpenDrawer();
    first.unmount(); // tab reloaded or reclaimed by the phone
    renderTable();
    await screen.findByRole("button", { name: /View order/i });
  });

  it("another table's QR never inherits that cart", async () => {
    const first = renderTable();
    await addBurgerAndOpenDrawer();
    first.unmount();
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={["/t/other-table"]}>
          <Routes>
            <Route path="/t/:token" element={<TablePage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    await screen.findByRole("button", { name: /Add Burger/i });
    expect(screen.queryByRole("button", { name: /View order/i })).toBeNull();
  });
});
