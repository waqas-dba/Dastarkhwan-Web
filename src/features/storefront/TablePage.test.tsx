import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import TablePage from "./TablePage";

const fx = vi.hoisted(() => ({
  orderPosts: [] as Record<string, unknown>[],
  billCalls: 0,
  waCalls: 0,
  waErrors: [] as string[],
  sessionStatus: "Open",
  profileFails: false,
  storeName: "Shop",
  menuFinished: false,
}));

vi.mock("@/lib/api/client", () => ({
  apiRequest: vi.fn(async (path: string, opts?: { body?: unknown }) => {
    if (path === "/qr/table/validate") {
      return {
        storeSlug: "shop",
        storeName: fx.storeName,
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
        name: fx.storeName,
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
        storeName: fx.storeName,
        branchCode: "main",
        sections: [
          {
            name: "Food",
            items: [
              { name: "Burger", price: 500, orderCode: "B1", variants: [], modifierGroups: [], isAvailable: !fx.menuFinished },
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


async function addBurgerAndOpenDrawer() {
  // PS-13: Burger is plain (no sizes/extras) — one tap adds it, no sheet.
  fireEvent.click(await screen.findByRole("button", { name: /Add Burger/i }));
  fireEvent.click(await screen.findByRole("button", { name: /Cart,/i }));
}

beforeEach(() => {
  fx.orderPosts = [];
  fx.billCalls = 0;
  fx.waCalls = 0;
  fx.waErrors = [];
  fx.sessionStatus = "Open";
  fx.profileFails = false;
  fx.storeName = "Shop";
  fx.menuFinished = false;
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
  it("mandatory location gate does NOT block table QR: menu + ordering with no saved location", async () => {
    localStorage.clear();
    renderTable();
    expect((await screen.findAllByText(/Table 4/)).length).toBeGreaterThan(0);
    expect(await screen.findByText("Burger")).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByRole("heading", { name: "Choose your location" })).toBeNull();
    expect(localStorage.getItem("dk.location.shop")).toBeNull();
    // Ordering path is live: Add works without any city/branch pick.
    fireEvent.click(screen.getByRole("button", { name: /Add Burger/i }));
    expect(await screen.findByRole("button", { name: /Cart,/i })).toBeTruthy();
  });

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
    // No WhatsApp retry — honest copy instead, order stands (PS-06).
    await screen.findByText(/has not set up WhatsApp/i);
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
    await screen.findByRole("button", { name: /Cart, 1 item/i });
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
    expect(screen.getByRole("button", { name: /Cart, 0 items/i })).toBeTruthy();
  });
});

describe("table identity + guest details (design lane)", () => {
  it("header names the restaurant, branch and table; open-session strip tells the truth", async () => {
    renderTable();
    expect(await screen.findByRole("heading", { name: "Shop" })).toBeTruthy();
    expect(screen.getAllByText(/Table 4/).length).toBeGreaterThan(0);
    expect(screen.getByText(/ordering for Table 4/i)).toBeTruthy();
    expect(screen.getByText(/Your table is open/i)).toBeTruthy();
    // Menu renders only what the published dine-in menu returns — no
    // invented sold-out badge exists in the contract to show.
    expect(await screen.findByRole("button", { name: /Add Burger/i })).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/sold out|finished/i);
  });

  it("long shop name is never truncated by the shop-page link (360px header)", async () => {
    fx.storeName = "Karachi Darbar";
    renderTable();
    const heading = await screen.findByRole("heading", { name: "Karachi Darbar" });
    expect(heading.textContent).toBe("Karachi Darbar");
    // Wraps over two lines instead of ellipsising to "Karachi…".
    expect(heading.className).not.toContain("truncate");
    expect(heading.className).toContain("line-clamp-2");
    expect(heading.className).toContain("break-words");
    // Identity keeps a real basis in a wrapping row, so the link
    // stacks below on narrow screens rather than squeezing the name.
    const identity = heading.closest(".basis-64");
    expect(identity).toBeTruthy();
    expect(identity!.parentElement!.className).toContain("flex-wrap");
    const link = screen.getByRole("link", { name: "See the shop page" });
    expect(link.getAttribute("href")).toBe("/s/shop");
    expect(link.className).toContain("min-h-touch"); // 44px phone target
  });

  it("bill asked for: Add is disabled with the plain reason on the card", async () => {
    fx.sessionStatus = "BillRequested";
    renderTable();
    await screen.findByText(/Your bill has been asked for/i);
    const add = await screen.findByRole("button", { name: /Add Burger/i });
    expect(add).toBeDisabled();
    expect(screen.getByText(/Bill asked for — please tell our staff/i)).toBeTruthy();
  });

  it("guest name/mobile errors are tied to their fields and focused", async () => {
    renderTable();
    await addBurgerAndOpenDrawer();
    fireEvent.click(
      await screen.findByRole("button", { name: /Send order & continue to WhatsApp/i }),
    );
    // Dialog summarises the table order before asking for details.
    // Section count + dialog summary both name the single item.
    expect(screen.getAllByText(/1 item/i).length).toBeGreaterThan(1);
    fireEvent.click(screen.getByRole("button", { name: /Send order & continue to WhatsApp/i }));
    expect(await screen.findByText("Please write your name.")).toBeTruthy();
    expect(document.activeElement?.id).toBe("guestName");
    fireEvent.change(document.querySelector("#guestName") as Element, {
      target: { value: "Guest One" },
    });
    fireEvent.change(document.querySelector("#guestPhone") as Element, {
      target: { value: "123" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Send order & continue to WhatsApp/i }));
    expect(
      await screen.findByText(/Pakistani mobile number, for example 0300 1234567/i),
    ).toBeTruthy();
    expect(document.activeElement?.id).toBe("guestPhone");
    expect(fx.orderPosts).toHaveLength(0);
  });
});

describe("plain quick-add + guest form (PS-13/PS-08)", () => {
  it("one tap adds a plain item, stepper steps in place, no sheet opens", async () => {
    renderTable();
    fireEvent.click(await screen.findByRole("button", { name: /Add Burger/i }));
    // Stepper replaces Add; header Cart shows 1 item. No item sheet.
    expect(await screen.findByRole("button", { name: "More Burger" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Add ·/i })).toBeNull();
    expect(screen.getByRole("button", { name: /Cart, 1 item/i })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "More Burger" }));
    expect(await screen.findByRole("button", { name: /Cart, 2 items/i })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Less Burger" }));
    fireEvent.click(screen.getByRole("button", { name: "Less Burger" }));
    // Back to zero: Add returns, header Cart back to 0.
    expect(await screen.findByRole("button", { name: /Add Burger/i })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Cart, 0 items/i })).toBeTruthy();
  });

  it("guest dialog is a form: Enter (submit) sends; initial focus marked, no textarea", async () => {
    renderTable();
    await addBurgerAndOpenDrawer();
    fireEvent.click(
      await screen.findByRole("button", { name: /Send order & continue to WhatsApp/i }),
    );
    const name = document.querySelector("#guestName") as HTMLInputElement;
    const phone = document.querySelector("#guestPhone") as HTMLInputElement;
    // PS-08: sensible initial control marked; nothing textarea-autofocused.
    expect(name.hasAttribute("data-dialog-initial")).toBe(true);
    expect(document.querySelector("[role='dialog'] textarea")).toBeNull();
    const form = name.closest("form");
    expect(form).toBeTruthy();
    expect(form!.contains(phone)).toBe(true);
    const submit = screen.getByRole("button", { name: /Send order & continue to WhatsApp/i });
    expect((submit as HTMLButtonElement).type).toBe("submit");
    expect(form!.contains(submit)).toBe(true);
    fireEvent.change(name, { target: { value: "Guest One" } });
    fireEvent.change(phone, { target: { value: "03217778888" } });
    // Enter in a field submits the form — same path as the button.
    fireEvent.submit(form!);
    await screen.findByText(/Sent! Your order number is DK-T-1/i);
    expect(fx.orderPosts).toHaveLength(1);
  });

  it("R-01: persisted line for a now-finished dish is flagged and cannot be sent", async () => {
    fx.menuFinished = true;
    sessionStorage.setItem(
      "dk.tableCart",
      JSON.stringify({
        token: "secret-token",
        lines: [
          { key: "B1||", orderCode: "B1", name: "Burger", unitPrice: 500, quantity: 1, modifiers: [] },
        ],
      }),
    );
    renderTable();
    // Menu card itself is greyed Finished; saved line is flagged in the drawer.
    expect(await screen.findByRole("button", { name: "Burger is finished" })).toBeTruthy();
    fireEvent.click(await screen.findByRole("button", { name: /Cart,/i }));
    expect(await screen.findByText("Finished — please remove this item")).toBeTruthy();
    expect(screen.getByText(/Finished — please remove Burger from your order/)).toBeTruthy();
    const send = screen.getByRole("button", { name: /Send order/i }) as HTMLButtonElement;
    expect(send.disabled).toBe(true);
    fireEvent.click(send);
    expect(fx.orderPosts).toHaveLength(0);
    // Removing the finished line unblocks the (now empty) order.
    fireEvent.click(screen.getByRole("button", { name: "Remove Burger" }));
    expect(screen.queryByText("Finished — please remove this item")).toBeNull();
  });
});
