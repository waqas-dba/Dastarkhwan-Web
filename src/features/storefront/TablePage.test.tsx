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
  policy: "qr_only" as string,
  orderErrorCodes: [] as string[],
  orderAttempts: 0,
  menuPaths: [] as string[],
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
        verification: {
          policy: fx.policy,
          areaMode: fx.policy === "qr_only" ? "disabled" : "radius",
          maxAccuracyMeters: 100,
        },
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
      fx.menuPaths.push(path);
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
      fx.orderAttempts += 1;
      const code = fx.orderErrorCodes.shift();
      if (code) {
        const { ApiProblem } = await import("@/lib/api/problem");
        throw new ApiProblem(422, code, "nope");
      }
      fx.orderPosts.push(opts?.body as Record<string, unknown>);
      return { orderNumber: "DK-T-1", status: 0, accessToken: "xY9-_aB3xY9-_aB3xY9-_aB3xY9-_aB3xY9-_aB3xY9" };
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
  fx.policy = "qr_only";
  fx.orderErrorCodes = [];
  fx.orderAttempts = 0;
  fx.menuPaths = [];
  // No geolocation unless a test installs it.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  delete (navigator as any).geolocation;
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

/* ---- dine-in location verification ---- */

function mockGeolocation(
  impl: (ok: (p: unknown) => void, err: (e: unknown) => void) => void,
) {
  const getCurrentPosition = vi.fn(impl);
  Object.defineProperty(navigator, "geolocation", {
    configurable: true,
    value: { getCurrentPosition },
  });
  return getCurrentPosition;
}
const geoOk = (accuracy = 24) =>
  mockGeolocation((ok) =>
    ok({ coords: { latitude: 33.7, longitude: 73.0, accuracy }, timestamp: 1 }),
  );
const geoError = (code: number) =>
  mockGeolocation((_ok, err) => err({ code, message: "x" }));

async function fillGuestAndSend() {
  await screen.findByRole("heading", { name: "Your name and mobile" });
  fireEvent.change(document.querySelector("#guestName") as Element, {
    target: { value: "Guest One" },
  });
  fireEvent.change(document.querySelector("#guestPhone") as Element, {
    target: { value: "03217778888" },
  });
  fireEvent.click(
    screen.getByRole("button", { name: /Send order & continue to WhatsApp/i }),
  );
}

async function openCartAndSend() {
  await addBurgerAndOpenDrawer();
  fireEvent.click(
    await screen.findByRole("button", { name: /Send order & continue to WhatsApp/i }),
  );
}

describe("dine-in location verification", () => {
  it("header and cart name the table; menu comes by QR token; no location ask on load", async () => {
    fx.policy = "strict";
    const geo = geoOk();
    renderTable();
    expect(await screen.findByText(/Dine-in · Table 4/)).toBeTruthy();
    expect(screen.getByText("Main")).toBeTruthy(); // branch in header
    expect(fx.menuPaths).toContain("/qr/table/menu");
    expect(geo).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(await screen.findByRole("button", { name: /Add Burger/i }));
    expect(geo).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /Cart,/i }));
    const drawer = await screen.findByRole("dialog");
    expect(drawer.textContent).toContain("Dine-in · Table 4");
    expect(drawer.textContent).toContain("Shop · Main");
  });

  it("check policy: guest shares location, order carries the fix and accuracy", async () => {
    fx.policy = "check";
    const geo = geoOk(24);
    renderTable();
    await openCartAndSend();
    // Explain first — browser prompt only after the tap.
    expect(
      await screen.findByText(
        /Allow location access to verify that you are ordering from this restaurant\./,
      ),
    ).toBeTruthy();
    expect(geo).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Use my location" }));
    expect(geo).toHaveBeenCalledWith(
      expect.any(Function),
      expect.any(Function),
      expect.objectContaining({ enableHighAccuracy: true, timeout: 15_000 }),
    );
    await fillGuestAndSend();
    await screen.findByText(/Sent! Your order number is DK-T-1/i);
    expect(fx.orderPosts[0]).toMatchObject({
      location: { latitude: 33.7, longitude: 73.0, accuracyMeters: 24 },
      locationStatus: "granted",
    });
  });

  it("check policy: denied location still sends, with denied status and no location", async () => {
    fx.policy = "check";
    geoError(1);
    renderTable();
    await openCartAndSend();
    fireEvent.click(await screen.findByRole("button", { name: "Use my location" }));
    await fillGuestAndSend();
    await screen.findByText(/Sent! Your order number is DK-T-1/i);
    expect(fx.orderPosts[0]).toMatchObject({ locationStatus: "denied" });
    expect(fx.orderPosts[0]).not.toHaveProperty("location");
  });

  it("check policy: Not now sends without asking the browser", async () => {
    fx.policy = "check";
    const geo = geoOk();
    renderTable();
    await openCartAndSend();
    fireEvent.click(await screen.findByRole("button", { name: "Not now" }));
    expect(geo).not.toHaveBeenCalled();
    await fillGuestAndSend();
    await screen.findByText(/Sent! Your order number is DK-T-1/i);
    expect(fx.orderPosts[0]).toMatchObject({ locationStatus: "denied" });
  });

  it("check policy: unavailable location still sends with unavailable status", async () => {
    fx.policy = "check";
    geoError(2);
    renderTable();
    await openCartAndSend();
    fireEvent.click(await screen.findByRole("button", { name: "Use my location" }));
    await fillGuestAndSend();
    await screen.findByText(/Sent! Your order number is DK-T-1/i);
    expect(fx.orderPosts[0]).toMatchObject({ locationStatus: "unavailable" });
  });

  it("strict policy: denied blocks with retry + ask staff, cart preserved, denial remembered", async () => {
    fx.policy = "strict";
    let calls = 0;
    const geo = mockGeolocation((ok, err) => {
      calls += 1;
      if (calls === 1) err({ code: 1, message: "x" });
      else ok({ coords: { latitude: 33.7, longitude: 73.0, accuracy: 20 }, timestamp: 1 });
    });
    renderTable();
    await openCartAndSend();
    // Strict has no Not now.
    expect(screen.queryByRole("button", { name: "Not now" })).toBeNull();
    fireEvent.click(await screen.findByRole("button", { name: "Use my location" }));
    expect(await screen.findByText(/ask our staff for help/i)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try location again" })).toBeTruthy();
    expect(fx.orderAttempts).toBe(0);
    // Cart untouched behind the dialog.
    fireEvent.click(screen.getByRole("button", { name: "Go back to my food" }));
    expect(screen.getByRole("button", { name: /Cart, 1 item/i })).toBeTruthy();
    // Next send does not re-prompt the browser: remembered denial
    // shows the message, Retry is the guest's explicit tap.
    fireEvent.click(screen.getByRole("button", { name: /Cart,/i }));
    fireEvent.click(
      await screen.findByRole("button", { name: /Send order & continue to WhatsApp/i }),
    );
    expect(await screen.findByText(/not given earlier/i)).toBeTruthy();
    expect(geo).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Try location again" }));
    await fillGuestAndSend();
    await screen.findByText(/Sent! Your order number is DK-T-1/i);
    expect(fx.orderPosts[0]).toMatchObject({ locationStatus: "granted" });
  });

  it("strict policy: unsupported browser gets ask-staff message, no order", async () => {
    fx.policy = "strict";
    renderTable();
    await openCartAndSend();
    fireEvent.click(await screen.findByRole("button", { name: "Use my location" }));
    expect(
      await screen.findByText(/cannot share location.*ask our staff/is),
    ).toBeTruthy();
    expect(fx.orderAttempts).toBe(0);
    expect(screen.getByRole("button", { name: "Try location again" })).toBeTruthy();
  });

  it("outside-area refusal: distinct message, cart preserved, retry asks fresh", async () => {
    fx.policy = "strict";
    fx.orderErrorCodes = ["orders.dine_in_outside_area"];
    geoOk();
    renderTable();
    await openCartAndSend();
    fireEvent.click(await screen.findByRole("button", { name: "Use my location" }));
    await fillGuestAndSend();
    expect(
      await screen.findByText(/location looks outside this restaurant.*move near a window/is),
    ).toBeTruthy();
    expect(fx.orderPosts).toHaveLength(0);
    expect(screen.getByRole("button", { name: /Cart, 1 item/i })).toBeTruthy();
    // Retry: fresh verification ask, then sends (guest already known).
    fireEvent.click(screen.getByRole("button", { name: /Cart,/i }));
    fireEvent.click(
      await screen.findByRole("button", { name: /Send order & continue to WhatsApp/i }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Use my location" }));
    await screen.findByText(/Sent! Your order number is DK-T-1/i);
    expect(fx.orderAttempts).toBe(2);
    expect(fx.orderPosts).toHaveLength(1);
  });

  it("accuracy-too-low (uncertain) refusal: move-near-window message, cart preserved", async () => {
    fx.policy = "strict";
    fx.orderErrorCodes = ["orders.dine_in_accuracy_too_low"];
    geoOk(800);
    renderTable();
    await openCartAndSend();
    fireEvent.click(await screen.findByRole("button", { name: "Use my location" }));
    await fillGuestAndSend();
    expect(
      await screen.findByText(/not exact enough yet.*move near a window/is),
    ).toBeTruthy();
    expect(fx.orderPosts).toHaveLength(0);
    expect(screen.getByRole("button", { name: /Cart, 1 item/i })).toBeTruthy();
  });

  it("location-required refusal clears remembered denial so next send asks again", async () => {
    fx.policy = "check";
    fx.orderErrorCodes = ["orders.dine_in_location_required"];
    geoOk();
    renderTable();
    await openCartAndSend();
    fireEvent.click(await screen.findByRole("button", { name: "Not now" }));
    await fillGuestAndSend();
    expect(
      await screen.findByText(/needs your location to accept a table order/is),
    ).toBeTruthy();
    expect(fx.orderPosts).toHaveLength(0);
    // Not-now is no longer remembered: the explain dialog returns.
    fireEvent.click(screen.getByRole("button", { name: /Cart,/i }));
    fireEvent.click(
      await screen.findByRole("button", { name: /Send order & continue to WhatsApp/i }),
    );
    expect(
      await screen.findByText(/Allow location access to verify/),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Not now" })).toBeTruthy();
  });
});
