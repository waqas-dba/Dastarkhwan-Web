import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { act, render, screen, fireEvent, waitFor, within } from "@testing-library/react";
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
  activationMode: "scan_and_order" as string,
  validateErrors: [] as { status: number; code: string }[],
  validateCalls: 0,
  validateBodies: [] as Record<string, unknown>[] ,
  billPayloads: [] as unknown[],
  termsPublished: false,
  privacyPublished: false,
  termsVersion: 2,
  termsSha: "terms-sha-2",
  termsContent: "Please check your order when it arrives.",
  policyErrors: [] as number[],
  policyBodies: [] as Record<string, unknown>[],
  isOpen: true as boolean | null,
  nextOpeningUtc: null as string | null,
  dineInAvailable: true as boolean | null,
  orderingPaused: false,
}));

vi.mock("@/lib/api/client", () => ({
  apiRequest: vi.fn(async (path: string, opts?: { body?: unknown }) => {
    if (path === "/qr/table/validate") {
      fx.validateCalls += 1;
      fx.validateBodies.push((opts?.body ?? {}) as Record<string, unknown>);
      const vErr = fx.validateErrors.shift();
      if (vErr) {
        const { ApiProblem } = await import("@/lib/api/problem");
        throw new ApiProblem(vErr.status, vErr.code, "nope");
      }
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
        activationMode: fx.activationMode,
        isOpen: fx.isOpen,
        nextOpeningUtc: fx.nextOpeningUtc,
        timezone: "Asia/Karachi",
        dineInAvailable: fx.dineInAvailable,
        orderingPaused: fx.orderingPaused,
        hasPublishedOrderingTerms: fx.termsPublished,
        orderingTermsVersion: fx.termsPublished ? fx.termsVersion : null,
        orderingTermsContentSha256: fx.termsPublished ? fx.termsSha : null,
        hasPublishedPrivacyPolicy: fx.privacyPublished,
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
    if (path === "/qr/table/policy") {
      const body = (opts?.body ?? {}) as Record<string, unknown>;
      fx.policyBodies.push(body);
      const status = fx.policyErrors.shift();
      if (status) {
        const { ApiProblem } = await import("@/lib/api/problem");
        throw new ApiProblem(status, "http.500", "nope");
      }
      if (body.kind === "privacy") {
        if (!fx.privacyPublished) {
          const { ApiProblem } = await import("@/lib/api/problem");
          throw new ApiProblem(404, "store.qr_invalid", "nope");
        }
        return {
          kind: "privacy", version: 1,
          content: "We use your phone number only to handle your order.",
          contentSha256: "privacy-sha-1",
          publishedAtUtc: "2026-12-20T08:00:00Z",
        };
      }
      if (!fx.termsPublished) {
        const { ApiProblem } = await import("@/lib/api/problem");
        throw new ApiProblem(404, "store.qr_invalid", "nope");
      }
      return {
        kind: "terms", version: fx.termsVersion, content: fx.termsContent,
        contentSha256: fx.termsSha,
        publishedAtUtc: "2026-12-20T08:00:00Z",
      };
    }
    if (path === "/qr/table/orders") {
      fx.orderAttempts += 1;
      const code = fx.orderErrorCodes.shift();
      if (code) {
        const { ApiProblem } = await import("@/lib/api/problem");
        throw new ApiProblem(
          code === "orders.terms_changed" ? 409
            : code === "orders.terms_acceptance_required" ? 400 : 422,
          code, "nope",
        );
      }
      fx.orderPosts.push(opts?.body as Record<string, unknown>);
      return { orderNumber: "DK-T-1", status: 0, accessToken: "xY9-_aB3xY9-_aB3xY9-_aB3xY9-_aB3xY9-_aB3xY9" };
    }
    if (path === "/qr/table/bill") {
      fx.billCalls += 1;
      // E-08 tests queue exact bill payloads (itemized / final).
      if (fx.billPayloads.length > 0) return fx.billPayloads.shift();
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
  fireEvent.click(await screen.findByRole("button", { name: /Add — Burger/i }));
  fireEvent.click(await screen.findByRole("button", { name: /Cart \d+ items?/i }));
}

/** E-02: optional details live on the page once food is chosen —
 *  fill them BEFORE opening the cart, like a guest who wants to. */
async function addBurgerFillGuestAndOpenDrawer() {
  fireEvent.click(await screen.findByRole("button", { name: /Add — Burger/i }));
  fireEvent.change(document.querySelector("#guestName") as Element, {
    target: { value: "Guest One" },
  });
  fireEvent.change(document.querySelector("#guestPhone") as Element, {
    target: { value: "03217778888" },
  });
  fireEvent.click(await screen.findByRole("button", { name: /Cart \d+ items?/i }));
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
  fx.activationMode = "scan_and_order";
  fx.validateErrors = [];
  fx.validateCalls = 0;
  fx.validateBodies = [];
  fx.billPayloads = [];
  fx.termsPublished = false;
  fx.privacyPublished = false;
  fx.termsVersion = 2;
  fx.termsSha = "terms-sha-2";
  fx.termsContent = "Please check your order when it arrives.";
  fx.policyErrors = [];
  fx.policyBodies = [];
  fx.isOpen = true;
  fx.nextOpeningUtc = null;
  fx.dineInAvailable = true;
  fx.orderingPaused = false;
  localStorage.clear();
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
  it("ordering paused: menu shows, exact paused words, cart kept, send blocked", async () => {
    fx.orderingPaused = true;
    renderTable();
    expect(await screen.findByText("Ordering paused, ask waiter")).toBeTruthy();
    expect(await screen.findByText("Burger")).toBeTruthy();
    await addBurgerAndOpenDrawer();
    const drawer = screen.getByRole("dialog");
    expect(within(drawer).getByText(/Burger/)).toBeTruthy();
    expect(within(drawer).getByText(/Ordering paused, ask waiter/)).toBeTruthy();
    expect(fx.orderAttempts).toBe(0);
  });

  it("mandatory location gate does NOT block table QR: menu + ordering with no saved location", async () => {
    localStorage.clear();
    renderTable();
    expect((await screen.findAllByText(/Table 4/)).length).toBeGreaterThan(0);
    expect(await screen.findByText("Burger")).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByRole("heading", { name: "Choose your location" })).toBeNull();
    expect(localStorage.getItem("dk.location.shop")).toBeNull();
    // Ordering path is live: Add works without any city/branch pick.
    fireEvent.click(screen.getByRole("button", { name: /Add — Burger/i }));
    expect(await screen.findByRole("button", { name: /Cart \d+ items?/i })).toBeTruthy();
  });

  it("send order & continue to WhatsApp: one order, bill auto-refreshes, token stripped from URL", async () => {
    renderTable();
    expect((await screen.findAllByText(/Table 4/)).length).toBeGreaterThan(0);
    // Token moved to sessionStorage and out of the address bar.
    expect(sessionStorage.getItem("dk.tableToken")).toBe("secret-token");
    expect(window.location.pathname).toBe("/t");

    await addBurgerFillGuestAndOpenDrawer();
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
    await addBurgerFillGuestAndOpenDrawer();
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
    await addBurgerFillGuestAndOpenDrawer();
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
    await addBurgerFillGuestAndOpenDrawer();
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
    await screen.findByRole("button", { name: /Cart 1 item/i });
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
    await screen.findByRole("button", { name: /Add — Burger/i });
    expect(screen.getByRole("button", { name: /Cart 0 items/i })).toBeTruthy();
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
    expect(await screen.findByRole("button", { name: /Add — Burger/i })).toBeTruthy();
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
    const link = screen.getByRole("link", { name: "Leave table ordering — shop page" });
    expect(link.getAttribute("href")).toBe("/s/shop");
    expect(link.className).toContain("min-h-touch"); // 44px phone target
  });

  it("bill asked for: Add is disabled with the plain reason on the card", async () => {
    fx.sessionStatus = "BillRequested";
    renderTable();
    await screen.findByText(/Your bill has been asked for/i);
    const add = await screen.findByRole("button", { name: /Add — Burger/i });
    expect(add).toBeDisabled();
    expect(screen.getByText(/Bill asked for — please tell our staff/i)).toBeTruthy();
  });

  it("E-02: first send succeeds with no name and no mobile; no dialog demands them", async () => {
    renderTable();
    await addBurgerAndOpenDrawer();
    // Plain Send (no WhatsApp promise without a mobile).
    fireEvent.click(await screen.findByRole("button", { name: /^Send order$/i }));
    await screen.findByText(/Sent! Your order number is DK-T-1/i);
    expect(fx.orderPosts).toHaveLength(1);
    expect(fx.orderPosts[0]).not.toHaveProperty("customerName");
    expect(fx.orderPosts[0]).not.toHaveProperty("customerPhone");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(await screen.findByText(/No mobile number was given/)).toBeTruthy();
    expect(fx.waCalls).toBe(0);
    // Nothing was remembered.
    expect(localStorage.getItem("dk.guest.shop")).toBeNull();
  });

  it("E-02: a mistyped mobile is named and blocks; clearing it sends without a number", async () => {
    renderTable();
    fireEvent.click(await screen.findByRole("button", { name: /Add — Burger/i }));
    fireEvent.change(document.querySelector("#guestPhone") as Element, {
      target: { value: "123" },
    });
    fireEvent.click(await screen.findByRole("button", { name: /Cart \d+ items?/i }));
    fireEvent.click(await screen.findByRole("button", { name: /^Send order$/i }));
    expect(
      (await screen.findAllByText(/mobile number does not look right.*clear it and send without a number/is)).length,
    ).toBeGreaterThan(0);
    expect(fx.orderPosts).toHaveLength(0);
    // Clear control wipes the typed detail; send then succeeds.
    fireEvent.click(screen.getByRole("button", { name: "Clear my details" }));
    expect((document.querySelector("#guestPhone") as HTMLInputElement).value).toBe("");
    fireEvent.click(await screen.findByRole("button", { name: /Cart \d+ items?/i }));
    fireEvent.click(await screen.findByRole("button", { name: /^Send order$/i }));
    await screen.findByText(/Sent! Your order number is DK-T-1/i);
    expect(fx.orderPosts[0]).not.toHaveProperty("customerPhone");
  });

  it("E-02: provided details are remembered only with the tick, prefilled on return, untick/Clear remove them", async () => {
    const first = renderTable();
    fireEvent.click(await screen.findByRole("button", { name: /Add — Burger/i }));
    fireEvent.change(document.querySelector("#guestName") as Element, {
      target: { value: "Guest One" },
    });
    fireEvent.change(document.querySelector("#guestPhone") as Element, {
      target: { value: "03217778888" },
    });
    // Unticked by default — saving needs the guest's explicit tick.
    const remember = screen.getByRole("checkbox", {
      name: /Remember my details on this phone/i,
    }) as HTMLInputElement;
    expect(remember.checked).toBe(false);
    fireEvent.click(remember);
    expect(remember.checked).toBe(true);
    fireEvent.click(await screen.findByRole("button", { name: /Cart \d+ items?/i }));
    fireEvent.click(
      await screen.findByRole("button", { name: /Send order & continue to WhatsApp/i }),
    );
    await screen.findByText(/Sent! Your order number is DK-T-1/i);
    expect(JSON.parse(localStorage.getItem("dk.guest.shop") ?? "{}")).toMatchObject({
      name: "Guest One",
      phone: "03217778888",
    });
    first.unmount();
    // A checkout delivery address saved under the same shop key must
    // survive table untick/Clear — only name/phone are the table's.
    localStorage.setItem(
      "dk.guest.shop",
      JSON.stringify({ name: "Guest One", phone: "03217778888", address: "House 1" }),
    );
    // Return visit: prefilled, saved note + clear control, box ticked
    // (checkout posture) so unticking removes them, no re-ask.
    renderTable();
    fireEvent.click(await screen.findByRole("button", { name: /Add — Burger/i }));
    expect((document.querySelector("#guestName") as HTMLInputElement).value).toBe("Guest One");
    expect((document.querySelector("#guestPhone") as HTMLInputElement).value).toBe("03217778888");
    expect(screen.getByText("Saved on this phone.")).toBeTruthy();
    const rememberAgain = screen.getByRole("checkbox", {
      name: /Remember my details on this phone/i,
    }) as HTMLInputElement;
    expect(rememberAgain.checked).toBe(true);
    // Unticking removes the remembered name/phone straight away; the
    // typed fields stay for this order, the checkout address stays.
    fireEvent.click(rememberAgain);
    expect(rememberAgain.checked).toBe(false);
    expect(JSON.parse(localStorage.getItem("dk.guest.shop") ?? "{}")).toEqual({
      name: "",
      phone: "",
      address: "House 1",
    });
    expect((document.querySelector("#guestName") as HTMLInputElement).value).toBe("Guest One");
    // Clear wipes the fields too.
    fireEvent.click(screen.getByRole("button", { name: "Clear my details" }));
    expect((document.querySelector("#guestName") as HTMLInputElement).value).toBe("");
    expect((document.querySelector("#guestPhone") as HTMLInputElement).value).toBe("");
    expect(JSON.parse(localStorage.getItem("dk.guest.shop") ?? "{}")).toEqual({
      name: "",
      phone: "",
      address: "House 1",
    });
  });

  it("E-02: unticked send uses the details for the order but saves nothing", async () => {
    renderTable();
    fireEvent.click(await screen.findByRole("button", { name: /Add — Burger/i }));
    fireEvent.change(document.querySelector("#guestName") as Element, {
      target: { value: "Guest One" },
    });
    fireEvent.change(document.querySelector("#guestPhone") as Element, {
      target: { value: "03217778888" },
    });
    expect(
      (screen.getByRole("checkbox", {
        name: /Remember my details on this phone/i,
      }) as HTMLInputElement).checked,
    ).toBe(false);
    fireEvent.click(await screen.findByRole("button", { name: /Cart \d+ items?/i }));
    fireEvent.click(
      await screen.findByRole("button", { name: /Send order & continue to WhatsApp/i }),
    );
    await screen.findByText(/Sent! Your order number is DK-T-1/i);
    expect(fx.orderPosts[0]).toMatchObject({
      customerName: "Guest One",
      customerPhone: "03217778888",
    });
    expect(localStorage.getItem("dk.guest.shop")).toBeNull();
  });
});

describe("plain quick-add + guest form (PS-13/PS-08)", () => {
  it("one tap adds a plain item, stepper steps in place, no sheet opens", async () => {
    renderTable();
    fireEvent.click(await screen.findByRole("button", { name: /Add — Burger/i }));
    // Stepper replaces Add; header Cart shows 1 item. No item sheet.
    expect(await screen.findByRole("button", { name: "More Burger" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Add ·/i })).toBeNull();
    expect(screen.getByRole("button", { name: /Cart 1 item/i })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "More Burger" }));
    expect(await screen.findByRole("button", { name: /Cart 2 items/i })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Less Burger" }));
    fireEvent.click(screen.getByRole("button", { name: "Less Burger" }));
    // Back to zero: Add returns, header Cart back to 0.
    expect(await screen.findByRole("button", { name: /Add — Burger/i })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Cart 0 items/i })).toBeTruthy();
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
    expect(await screen.findByRole("button", { name: "Finished — Burger is finished" })).toBeTruthy();
    fireEvent.click(await screen.findByRole("button", { name: /Cart \d+ items?/i }));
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
  // E-02: details were filled before the cart opened; after the
  // location step the order sends by itself — nothing to fill here.
}

async function openCartAndSend() {
  await addBurgerFillGuestAndOpenDrawer();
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
    // Branch named in the header (and again in the shared footer).
    expect(screen.getAllByText("Main").length).toBeGreaterThan(0);
    expect(fx.menuPaths).toContain("/qr/table/menu");
    expect(geo).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(await screen.findByRole("button", { name: /Add — Burger/i }));
    expect(geo).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /Cart \d+ items?/i }));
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
    expect(screen.getByRole("button", { name: /Cart 1 item/i })).toBeTruthy();
    // Next send does not re-prompt the browser: remembered denial
    // shows the message, Retry is the guest's explicit tap.
    fireEvent.click(screen.getByRole("button", { name: /Cart \d+ items?/i }));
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
    expect(screen.getByRole("button", { name: /Cart 1 item/i })).toBeTruthy();
    // Retry: fresh verification ask, then sends (guest already known).
    fireEvent.click(screen.getByRole("button", { name: /Cart \d+ items?/i }));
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
    geoOk(50);
    renderTable();
    await openCartAndSend();
    fireEvent.click(await screen.findByRole("button", { name: "Use my location" }));
    await fillGuestAndSend();
    expect(
      await screen.findByText(/not exact enough yet.*move near a window/is),
    ).toBeTruthy();
    expect(fx.orderPosts).toHaveLength(0);
    expect(screen.getByRole("button", { name: /Cart 1 item/i })).toBeTruthy();
  });

  it("Q-07 strict: fix weaker than branch maximum is stopped plainly before send", async () => {
    fx.policy = "strict";
    geoOk(800);
    renderTable();
    await openCartAndSend();
    fireEvent.click(await screen.findByRole("button", { name: "Use my location" }));
    expect(
      await screen.findByText(/not exact enough to check you are at the restaurant.*move near a window/is),
    ).toBeTruthy();
    expect(fx.orderAttempts).toBe(0);
    expect(screen.getByRole("button", { name: "Try location again" })).toBeTruthy();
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
    fireEvent.click(screen.getByRole("button", { name: /Cart \d+ items?/i }));
    fireEvent.click(
      await screen.findByRole("button", { name: /Send order & continue to WhatsApp/i }),
    );
    expect(
      await screen.findByText(/Allow location access to verify/),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Not now" })).toBeTruthy();
  });
});

describe("E-01 activation modes + E-11 plain states", () => {
  it("waiter mode: waiting-for-staff, Check again really rechecks and opens", async () => {
    fx.activationMode = "waiter_activation";
    fx.sessionStatus = "None";
    renderTable();
    expect(await screen.findByText(/ask our staff to open your table/i)).toBeTruthy();
    expect(await screen.findByText("Burger")).toBeTruthy(); // menu browsable
    const callsBefore = fx.validateCalls;
    fx.sessionStatus = "Open"; // staff opened it
    fireEvent.click(screen.getByRole("button", { name: "Check again" }));
    expect(await screen.findByText(/Your table is open/i)).toBeTruthy();
    expect(fx.validateCalls).toBeGreaterThan(callsBefore);
  });

  it("scan mode refused (closed branch): not-open state, Check again opens when serving", async () => {
    fx.activationMode = "scan_and_order";
    fx.sessionStatus = "None";
    renderTable();
    expect(await screen.findByText(/Ordering is not open right now/i)).toBeTruthy();
    expect(screen.queryByText(/ask our staff to open your table/i)).toBeNull();
    fx.sessionStatus = "Open";
    fireEvent.click(screen.getByRole("button", { name: "Check again" }));
    expect(await screen.findByText(/Your table is open/i)).toBeTruthy();
  });

  it("airplane-mode scan: connection problem with working Retry, cart kept, token scrubbed", async () => {
    sessionStorage.setItem(
      "dk.tableCart",
      JSON.stringify({
        token: "secret-token",
        lines: [
          { key: "B1||", orderCode: "B1", name: "Burger", unitPrice: 500, quantity: 1, modifiers: [] },
        ],
      }),
    );
    fx.validateErrors = [{ status: 0, code: "network.offline" }];
    renderTable();
    expect(await screen.findByRole("heading", { name: "Connection problem" })).toBeTruthy();
    expect(screen.getByText(/does not mean your table code is wrong/i)).toBeTruthy();
    expect(screen.getByText(/food list \(1 item\) is saved/i)).toBeTruthy();
    // Token scrubbed even though validate never succeeded (S-03).
    expect(window.location.pathname).toBe("/t");
    expect(sessionStorage.getItem("dk.tableToken")).toBe("secret-token");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Burger")).toBeTruthy();
    expect(await screen.findByRole("button", { name: /Cart 1 item/i })).toBeTruthy();
  });

  it("revoked code: invalid state asks staff, no retry-as-connection, token scrubbed", async () => {
    fx.validateErrors = [
      { status: 404, code: "store.not_found" },
      { status: 404, code: "store.not_found" },
    ];
    renderTable();
    expect(
      await screen.findByRole("heading", { name: /ask our staff for help/i }),
    ).toBeTruthy();
    expect(screen.getByText(/scan the code on your table again/i)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    expect(window.location.pathname).toBe("/t");
  });

  it("invalid code never shows another shop's stored contact (bound to slug/token)", async () => {
    // Contact learned from a different shop's table code earlier in
    // this tab session.
    sessionStorage.setItem(
      "dk.tableShopContact",
      JSON.stringify({
        slug: "other-shop",
        token: "other-table-token",
        name: "Other Shop",
        phone: "03009998888",
        whatsApp: null,
      }),
    );
    fx.validateErrors = [
      { status: 404, code: "store.not_found" },
      { status: 404, code: "store.not_found" },
    ];
    renderTable();
    expect(
      await screen.findByRole("heading", { name: /ask our staff for help/i }),
    ).toBeTruthy();
    expect(screen.queryByText(/Other Shop/)).toBeNull();
    expect(screen.queryByText(/03009998888/)).toBeNull();
    expect(screen.queryByRole("link", { name: /Call/i })).toBeNull();
  });

  it("invalid code with an unbound stored contact shows generic ask-staff only", async () => {
    // Older record with no slug/token binding — binding unknown.
    sessionStorage.setItem(
      "dk.tableShopContact",
      JSON.stringify({ name: "Some Shop", phone: "03001112222", whatsApp: null }),
    );
    fx.validateErrors = [
      { status: 404, code: "store.not_found" },
      { status: 404, code: "store.not_found" },
    ];
    renderTable();
    expect(
      await screen.findByRole("heading", { name: /ask our staff for help/i }),
    ).toBeTruthy();
    expect(screen.queryByText(/Some Shop/)).toBeNull();
    expect(screen.queryByText(/03001112222/)).toBeNull();
  });

  it("invalid code for the same table token still offers that shop's contact", async () => {
    sessionStorage.setItem(
      "dk.tableShopContact",
      JSON.stringify({
        slug: "shop",
        token: "secret-token",
        name: "Shop",
        phone: "03001234567",
        whatsApp: null,
      }),
    );
    fx.validateErrors = [
      { status: 404, code: "store.not_found" },
      { status: 404, code: "store.not_found" },
    ];
    renderTable();
    expect(
      await screen.findByRole("heading", { name: /ask our staff for help/i }),
    ).toBeTruthy();
    const call = screen.getByRole("link", { name: /Call 03001234567/i });
    expect(call.getAttribute("href")).toBe("tel:03001234567");
  });

  it("a successful scan stores the shop contact bound to slug and token", async () => {
    renderTable();
    await screen.findByText("Burger");
    await vi.waitFor(() => {
      const raw = sessionStorage.getItem("dk.tableShopContact");
      expect(raw).toBeTruthy();
      expect(JSON.parse(raw ?? "{}")).toMatchObject({
        slug: "shop",
        token: "secret-token",
        name: "Shop",
      });
    });
  });

  it("transient poll failure keeps the loaded page and cart, with Retry banner", async () => {
    fx.activationMode = "waiter_activation";
    fx.sessionStatus = "None";
    renderTable();
    fireEvent.click(await screen.findByRole("button", { name: /Add — Burger/i }));
    expect(await screen.findByRole("button", { name: /Cart 1 item/i })).toBeTruthy();
    fx.validateErrors = [{ status: 503, code: "http.503" }];
    fireEvent.click(screen.getByRole("button", { name: "Check again" }));
    expect(await screen.findByText(/Connection problem — we could not refresh/i)).toBeTruthy();
    // Page and cart survive; waiting state still truthful.
    expect(screen.getByText("Burger")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Cart 1 item/i })).toBeTruthy();
    expect(screen.getByText(/ask our staff to open your table/i)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText(/ask our staff to open your table/i)).toBeTruthy();
  });

  it("S-03: first validate is a fresh scan, later rechecks are join-only", async () => {
    renderTable();
    expect(await screen.findByText(/Your table is open/i)).toBeTruthy();
    expect(fx.validateBodies[0]).toMatchObject({ freshScan: true });
    // Staff close the table; a recheck must not fresh-scan (which
    // would reopen it) — it reports the closed state plainly.
    fx.sessionStatus = "None";
    fx.validateBodies = [];
  fx.billPayloads = [];
    // Trigger a recheck through a send refusal's validate refresh.
    fx.orderErrorCodes = ["orders.table_not_open"];
    await addBurgerAndOpenDrawer();
    fireEvent.click(screen.getByRole("button", { name: /Send order/i }));
    expect(await screen.findByText(/This table is closed/i)).toBeTruthy();
    expect(fx.validateBodies.length).toBeGreaterThan(0);
    expect(fx.validateBodies.every((b) => b.freshScan === false)).toBe(true);
    // Cart preserved through the closed refusal.
    // Q-12h modal isolation: background is inert behind the drawer.
    expect(screen.getByRole("button", { name: /Cart 1 item/i, hidden: true })).toBeTruthy();
    expect(screen.getAllByText(/scan the QR code on your table again/i).length).toBeGreaterThan(0);
  });

  it("S-03: pre-live polls are join-only — opened while closed, the page never auto-opens itself; Check again re-arms once", async () => {
    // Scan mode, but the fresh scan did not open a sitting (branch
    // closed / open-table cap full): sessionStatus stays None.
    fx.sessionStatus = "None";
    // Fake timers BEFORE render so the 10s pre-live poll is fake
    // too; shouldAdvanceTime lets findBy* settle the first lookup.
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      renderTable();
      expect(
        await screen.findByText(/Ordering is not open right now/i),
      ).toBeTruthy();
      expect(fx.validateBodies[0]).toMatchObject({ freshScan: true });
      // The branch opening (or the cap sliding) must not let this
      // already-open page auto-open the table: every poll after
      // the first validate settled is join-only.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(10_000);
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(10_000);
      });
      expect(fx.validateBodies.length).toBeGreaterThan(1);
      expect(
        fx.validateBodies.slice(1).every((b) => b.freshScan === false),
      ).toBe(true);
      expect(screen.getByText(/Ordering is not open right now/i)).toBeTruthy();
      // The guest's explicit Check again re-arms the fresh scan —
      // once: that validate carries it, the poll after it does not.
      const beforeCheckAgain = fx.validateBodies.length;
      fireEvent.click(screen.getByRole("button", { name: "Check again" }));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(fx.validateBodies[beforeCheckAgain]).toMatchObject({
        freshScan: true,
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(10_000);
      });
      expect(fx.validateBodies.length).toBeGreaterThan(beforeCheckAgain + 1);
      expect(
        fx.validateBodies
          .slice(beforeCheckAgain + 1)
          .every((b) => b.freshScan === false),
      ).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("S-03: a lost first response still consumes the fresh scan — the poll cannot reopen after staff close", async () => {
    // The server may have opened the sitting and staff closed it,
    // but the guest never saw the first response (transient error).
    fx.sessionStatus = "None";
    fx.validateErrors = [{ status: 503, code: "http.503" }];
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      renderTable();
      expect(
        await screen.findByRole("heading", { name: /Connection problem/i }),
      ).toBeTruthy();
      expect(fx.validateBodies[0]).toMatchObject({ freshScan: true });
      // No data yet, so the poll runs on the 30s interval — and it
      // is join-only, so it reports the closed table instead of
      // fresh-scanning it back open.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(30_000);
      });
      expect(fx.validateBodies.length).toBeGreaterThan(1);
      expect(
        fx.validateBodies.slice(1).every((b) => b.freshScan === false),
      ).toBe(true);
      expect(
        await screen.findByText(/Ordering is not open right now/i),
      ).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  it("S-03: strict branch with no session yet is ready — opens at send after the check", async () => {
    fx.policy = "strict";
    fx.sessionStatus = "None"; // validate does not auto-open here
    geoOk();
    renderTable();
    expect(
      await screen.findByText(/we will check you are here when you send/i),
    ).toBeTruthy();
    expect(screen.queryByText(/Ordering is not open right now/i)).toBeNull();
    await openCartAndSend();
    fireEvent.click(await screen.findByRole("button", { name: "Use my location" }));
    await screen.findByText(/Sent! Your order number is DK-T-1/i);
    expect(fx.orderPosts).toHaveLength(1);
  });

  it("S-04: table_not_open send refusal says table closed, cart saved", async () => {
    fx.orderErrorCodes = ["orders.table_not_open"];
    renderTable();
    await addBurgerAndOpenDrawer();
    fireEvent.click(screen.getByRole("button", { name: /Send order/i }));
    expect(
      await screen.findByText(/This table is closed, or its bill has been asked for/i),
    ).toBeTruthy();
    expect(screen.getByText(/Your food list is saved/i)).toBeTruthy();
    expect(screen.getByRole("button", { name: /Cart 1 item/i, hidden: true })).toBeTruthy();
    expect(fx.orderPosts).toHaveLength(0);
  });
});

describe("E-14 table cart Change + E-07 table confirmation", () => {
  it("Change edits quantity/note in place; sent confirmation is complete and survives reload", async () => {
    const first = renderTable();
    await addBurgerAndOpenDrawer();
    fireEvent.click(await screen.findByRole("button", { name: "Change Burger" }));
    expect(await screen.findByRole("button", { name: /Update order/ })).toBeTruthy();
    // Q-12h: nested sheet inerts menu+drawer — only its stepper is reachable.
    const moreButtons = screen.getAllByRole("button", { name: "More Burger" });
    expect(moreButtons).toHaveLength(1);
    fireEvent.click(moreButtons[0]!);
    fireEvent.change(document.querySelector("#line-note") as Element, {
      target: { value: "less spicy" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Update order/ }));
    // Drawer place preserved with the edited line: 2 × Rs 500.
    expect(await screen.findByText("Food total")).toBeTruthy();
    expect(screen.getAllByText(/1,000/).length).toBeGreaterThan(0);
    const storedTableCart = JSON.parse(sessionStorage.getItem("dk.tableCart") ?? "{}");
    expect(storedTableCart.lines).toHaveLength(1);
    expect(storedTableCart.lines[0]).toMatchObject({ quantity: 2, notes: "less spicy" });
    expect(screen.getByText(/less spicy/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Send order/ }));
    expect(await screen.findByText(/Sent! Your order number is DK-T-1/)).toBeTruthy();
    expect(screen.getByText(/Table · Table 4 · Main/)).toBeTruthy();
    expect(screen.getByText("Total for this order")).toBeTruthy();
    expect(screen.getByText(/On your table bill/)).toBeTruthy();
    expect(screen.getAllByText(/Waiting for staff to accept/).length).toBeGreaterThan(0);
    expect(fx.orderPosts).toHaveLength(1);
    // Reload same tab/table: confirmation snapshot restores,
    // labelled as the last order with status-when-sent (P1-3).
    first.unmount();
    renderTable();
    expect(await screen.findByText(/Your last order DK-T-1 was sent/)).toBeTruthy();
    expect(screen.getByText("Status when sent")).toBeTruthy();
    expect(screen.getByText("Total for this order")).toBeTruthy();
    expect(fx.orderPosts).toHaveLength(1);
  });

  it("P1-3 expired snapshot and no-live-sitting snapshot do not restore", async () => {
    const seed = (sentAt: number) =>
      sessionStorage.setItem("dk.tableSentOrder", JSON.stringify({
        token: "secret-token",
        snapshot: {
          number: "DK-T-9", status: 0,
          lines: [{ key: "B1|||", orderCode: "B1", name: "Burger", unitPrice: 500, quantity: 1, modifiers: [] }],
          total: 500, currency: null, sentAt,
        },
      }));
    seed(Date.now() - 3 * 60 * 60 * 1000);
    const a = renderTable();
    expect(await screen.findByText("Burger")).toBeTruthy();
    expect(screen.queryByText(/DK-T-9/)).toBeNull();
    expect(sessionStorage.getItem("dk.tableSentOrder")).toBeNull();
    a.unmount();
    // Fresh but the sitting is gone (None): previous party's
    // confirmation is cleared, not shown to the next party.
    fx.sessionStatus = "None";
    seed(Date.now());
    renderTable();
    expect(await screen.findByText("Burger")).toBeTruthy();
    await vi.waitFor(() => expect(sessionStorage.getItem("dk.tableSentOrder")).toBeNull());
    expect(screen.queryByText(/DK-T-9/)).toBeNull();
  });

  it("P2 idempotency_conflict routes to staff checking, not pressing Send again", async () => {
    fx.orderErrorCodes = ["orders.idempotency_conflict"];
    renderTable();
    await addBurgerAndOpenDrawer();
    fireEvent.click(screen.getByRole("button", { name: /Send order/ }));
    expect(await screen.findByText(/do not send it again yet/)).toBeTruthy();
    expect(screen.getByText(/ask our staff to check first/)).toBeTruthy();
    expect(screen.queryByText(/press Send once more/)).toBeNull();
  });
});

describe("E-08 guest running bill", () => {
  const itemizedBill = {
    status: "Open",
    isFinal: false,
    currency: "PKR",
    orders: [
      {
        orderNumber: "DK-T-1", status: "Preparing", paymentStatus: "PartiallyPaid",
        subtotal: 1000, discountAmount: 100, taxAmount: 90, serviceChargeAmount: 45,
        total: 1035, amountPaid: 535, amountRefunded: 0, outstandingAmount: 500,
        createdAtUtc: "2026-12-17T12:00:00Z",
        items: [{
          productName: "Zinger Burger", variantName: "Large", quantity: 2,
          unitPrice: 500, lineTotal: 1000, isDeal: false, components: null,
          modifiers: [{ modifierName: "Extra cheese", priceDelta: 0 }], notes: null,
        }],
      },
      {
        orderNumber: "DK-T-2", status: "PendingConfirmation", paymentStatus: "Unpaid",
        subtotal: 810, discountAmount: 0, taxAmount: 81, serviceChargeAmount: 40.5,
        total: 931.5, amountPaid: 0, amountRefunded: 0, outstandingAmount: 931.5,
        createdAtUtc: "2026-12-17T12:20:00Z",
        items: [{
          productName: "Family Deal", variantName: null, quantity: 1,
          unitPrice: 810, lineTotal: 810, isDeal: true,
          components: [
            { name: "Family Burger", quantity: 2 },
            { name: "Family Drink", quantity: 2 },
          ],
          modifiers: [], notes: null,
        }],
      },
    ],
    subtotal: 1810, discountAmount: 100, taxAmount: 171, serviceChargeAmount: 85.5,
    deliveryCharge: 0, total: 1966.5, amountPaid: 535, amountRefunded: 0,
    outstandingAmount: 1431.5,
  };

  it("itemized rounds: lines, deal contents, tax/discount/service, paid and still to pay", async () => {
    fx.billPayloads = [itemizedBill];
    renderTable();
    fireEvent.click(await screen.findByRole("button", { name: /See my bill/i }));
    expect(await screen.findByText("My bill")).toBeTruthy();
    // Both rounds with plain statuses.
    expect(screen.getByText("Order 1")).toBeTruthy();
    expect(screen.getByText("Order 2")).toBeTruthy();
    expect(screen.getByText("Being made")).toBeTruthy();
    expect(screen.getByText("Waiting for staff to accept")).toBeTruthy();
    // Lines as sold: name, variant, unit price × qty, line total, extras.
    expect(screen.getByText("Zinger Burger")).toBeTruthy();
    expect(screen.getByText("Large")).toBeTruthy();
    expect(screen.getByText(/500.*× 2/)).toBeTruthy();
    expect(screen.getByText(/Extra cheese/)).toBeTruthy();
    // Deal composition.
    expect(screen.getByText("Family Deal")).toBeTruthy();
    expect(screen.getByText(/Family Burger ×2 · Family Drink ×2/)).toBeTruthy();
    // Per-round and whole-bill money from the backend, not recomputed.
    expect(screen.getAllByText("Discount").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Tax").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Service charge").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Still to pay on this order")).toHaveLength(2);
    expect(screen.getByText("Still to pay")).toBeTruthy();
    expect(screen.getAllByText(/1,966\.50/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/1,431\.50/).length).toBeGreaterThan(0);
    // No guest settle/close action exists.
    expect(screen.queryByRole("button", { name: /pay now|settle|close/i })).toBeNull();
  });

  it("polls live while open, shows the final bill after close, then stops polling", async () => {
    const finalBill = {
      ...itemizedBill,
      status: "Closed",
      isFinal: true,
      closedAtUtc: "2026-12-17T13:00:00Z",
      amountPaid: 1966.5,
      outstandingAmount: 0,
      orders: itemizedBill.orders.map((o) => ({
        ...o, status: "Completed", amountPaid: o.total, outstandingAmount: 0,
      })),
    };
    fx.billPayloads = [itemizedBill, finalBill, finalBill];
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      renderTable();
      fireEvent.click(await screen.findByRole("button", { name: /See my bill/i }));
      expect(await screen.findByText("My bill")).toBeTruthy();
      const callsAfterOpen = fx.billCalls;
      // One 15s poll later the staff-closed final bill replaces it.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(15_000);
      });
      expect(await screen.findByText("Final bill")).toBeTruthy();
      expect(screen.getByText(/This table is closed\. This is your final bill\./)).toBeTruthy();
      expect(screen.getByText(/Paid in full/)).toBeTruthy();
      expect(fx.billCalls).toBeGreaterThan(callsAfterOpen);
      // Final = polling stops; the final bill stays on this phone and
      // is never replaced by a newer sitting's bill.
      const callsAtFinal = fx.billCalls;
      await act(async () => {
        await vi.advanceTimersByTimeAsync(60_000);
      });
      expect(fx.billCalls).toBe(callsAtFinal);
      expect(screen.getByText("Final bill")).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  it("cancelled final bill with nothing paid never claims paid in full", async () => {
    // Total 0 / paid 0 / outstanding 0 (every round cancelled) is
    // not a payment — the wording must not claim one.
    fx.billPayloads = [{
      ...itemizedBill,
      status: "Cancelled",
      isFinal: true,
      closedAtUtc: "2026-12-17T13:00:00Z",
      subtotal: 0, discountAmount: 0, taxAmount: 0, serviceChargeAmount: 0,
      total: 0, amountPaid: 0, amountRefunded: 0, outstandingAmount: 0,
      orders: itemizedBill.orders.map((o) => ({
        ...o, status: "Cancelled", amountPaid: 0, outstandingAmount: 0,
      })),
    }];
    renderTable();
    fireEvent.click(await screen.findByRole("button", { name: /See my bill/i }));
    expect(await screen.findByText("Final bill")).toBeTruthy();
    expect(screen.getByText(/This sitting was cancelled by our staff/)).toBeTruthy();
    expect(screen.queryByText(/Paid in full/)).toBeNull();
  });

  it("hiding the bill stops its polling", async () => {
    fx.billPayloads = [itemizedBill, itemizedBill, itemizedBill];
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      renderTable();
      fireEvent.click(await screen.findByRole("button", { name: /See my bill/i }));
      expect(await screen.findByText("My bill")).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: /Hide my bill/i }));
      expect(screen.queryByText("My bill")).toBeNull();
      const calls = fx.billCalls;
      await act(async () => {
        await vi.advanceTimersByTimeAsync(45_000);
      });
      expect(fx.billCalls).toBe(calls);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("E-09 table closed truth", () => {
  it("closed branch: banner names closed + opens-at, no ask-staff-to-open, Add disabled with reason", async () => {
    fx.sessionStatus = "None";
    fx.activationMode = "waiter_activation";
    fx.isOpen = false;
    fx.dineInAvailable = false;
    fx.nextOpeningUtc = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();
    renderTable();
    expect((await screen.findAllByText(/Closed now · Opens/)).length).toBeGreaterThan(0);
    expect(screen.queryByText(/ask our staff to open your table/i)).toBeNull();
    expect(screen.getAllByText(/You cannot send an order yet/).length).toBeGreaterThan(0);
  });

  it("branch_closed send refusal keeps the food list and names the reason", async () => {
    fx.orderErrorCodes = ["orders.branch_closed"];
    renderTable();
    await addBurgerAndOpenDrawer();
    fireEvent.click(await screen.findByRole("button", { name: /Send order/i }));
    expect(await screen.findByText(/Your order was not sent/)).toBeTruthy();
    expect(screen.queryByText(/could not be found/i)).toBeNull();
  });
});

describe("Q-06 token re-storage (review)", () => {
  const seedTokenCopies = () => {
    sessionStorage.setItem("dk.tableLocationDenied.secret-token", "1");
    sessionStorage.setItem("dk.tableSentOrder", JSON.stringify({
      token: "secret-token",
      snapshot: {
        number: "DK-T-9", status: 0,
        lines: [{ key: "B1|||", orderCode: "B1", name: "Burger", unitPrice: 500, quantity: 1, modifiers: [] }],
        total: 500, currency: null, sentAt: Date.now(),
      },
    }));
  };
  const expectAllCopiesGone = () => {
    expect(sessionStorage.getItem("dk.tableToken")).toBeNull();
    expect(sessionStorage.getItem("dk.tableShopContact")).toBeNull();
    expect(sessionStorage.getItem("dk.tableLocationDenied.secret-token")).toBeNull();
    expect(sessionStorage.getItem("dk.tableSentOrder")).toBeNull();
    expect(sessionStorage.getItem("dk.tableCart")).toBeNull();
  };

  it("close clears every token copy; Check again refetch does not re-persist; final bill stays", async () => {
    const openBill = {
      status: "Open", isFinal: false, currency: "PKR",
      orders: [{ orderNumber: "DK-T-1", status: "Preparing", total: 500, amountPaid: 0, outstandingAmount: 500, items: [] }],
      subtotal: 500, total: 500, amountPaid: 0, amountRefunded: 0, outstandingAmount: 500,
    };
    const finalBill = {
      ...openBill, status: "Closed", isFinal: true,
      amountPaid: 500, outstandingAmount: 0,
      orders: [{ ...openBill.orders[0], status: "Completed", amountPaid: 500, outstandingAmount: 0 }],
    };
    fx.billPayloads = [openBill, finalBill, finalBill, finalBill];
    seedTokenCopies();
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      renderTable();
      expect(await screen.findByText("Burger")).toBeTruthy();
      // Live sitting: token + shop contact are stored for reload.
      await vi.waitFor(() => {
        expect(sessionStorage.getItem("dk.tableToken")).toBe("secret-token");
        expect(sessionStorage.getItem("dk.tableShopContact")).toBeTruthy();
      });
      fireEvent.click(await screen.findByRole("button", { name: /See my bill/i }));
      expect(await screen.findByText("My bill")).toBeTruthy();

      // Staff close the sitting; the validate poll sees None.
      fx.sessionStatus = "None";
      await act(async () => {
        await vi.advanceTimersByTimeAsync(30_000);
      });
      expect(await screen.findByText("This table is closed.")).toBeTruthy();
      expect(await screen.findByText("Final bill")).toBeTruthy();
      expectAllCopiesGone();

      // Check again refetches validate (fresh ctx) — the cleared
      // token/contact must not come back, final bill preserved.
      const callsBefore = fx.validateCalls;
      fireEvent.click(screen.getByRole("button", { name: "Check again" }));
      await vi.waitFor(() => expect(fx.validateCalls).toBeGreaterThan(callsBefore));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1_000);
      });
      expectAllCopiesGone();
      expect(screen.getByText("Final bill")).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  it("dead code clears every token copy but still offers the shop number that visit", async () => {
    sessionStorage.setItem(
      "dk.tableShopContact",
      JSON.stringify({
        slug: "shop", token: "secret-token", name: "Shop",
        phone: "03001234567", whatsApp: null,
      }),
    );
    seedTokenCopies();
    fx.validateErrors = Array.from({ length: 6 }, () => ({
      status: 404, code: "store.not_found",
    }));
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      renderTable();
      expect(
        await screen.findByRole("heading", { name: /ask our staff for help/i }),
      ).toBeTruthy();
      // Contact offered from memory; no token copy left in storage.
      expect(screen.getByRole("link", { name: /Call 03001234567/i })).toBeTruthy();
      expectAllCopiesGone();
      // A later validate poll (still dead) re-persists nothing and
      // the number stays for this visit.
      const callsBefore = fx.validateCalls;
      await act(async () => {
        await vi.advanceTimersByTimeAsync(35_000);
      });
      expect(fx.validateCalls).toBeGreaterThan(callsBefore);
      expectAllCopiesGone();
      expect(screen.getByRole("link", { name: /Call 03001234567/i })).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("table Ordering Terms consent (checkout parity)", () => {
  const agreeBox = () =>
    document.querySelector("#accept-table-ordering-terms") as HTMLInputElement;
  const sendButton = () =>
    within(screen.getByRole("dialog")).getByRole("button", { name: /^Send order/ });

  it("published terms + privacy: readable terms gate Send, tick sends the hash, privacy opens inline by token", async () => {
    fx.termsPublished = true;
    fx.privacyPublished = true;
    renderTable();
    await addBurgerAndOpenDrawer();
    const drawer = within(screen.getByRole("dialog"));
    expect(
      await drawer.findByText(/Read this shop’s Ordering Terms \(version 2\)/),
    ).toBeTruthy();
    expect(drawer.getByText(/Please check your order when it arrives/)).toBeTruthy();
    // Terms content came by QR token, never the slug policy route.
    expect(fx.policyBodies).toContainEqual({ token: "secret-token", kind: "terms" });
    expect(agreeBox().checked).toBe(false);
    expect((sendButton() as HTMLButtonElement).disabled).toBe(true);
    expect(
      drawer.getByText("Please agree to this shop’s Ordering Terms before sending your order."),
    ).toBeTruthy();
    // Published Privacy Policy opens its fetched content inline.
    fireEvent.click(drawer.getByRole("button", { name: "Privacy Policy" }));
    expect(
      await drawer.findByText(/We use your phone number only to handle your order/),
    ).toBeTruthy();
    expect(fx.policyBodies).toContainEqual({ token: "secret-token", kind: "privacy" });
    expect(agreeBox().checked).toBe(false); // opening privacy never ticks consent

    fireEvent.click(agreeBox());
    expect((sendButton() as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(sendButton());
    await screen.findByText(/Sent! Your order number is DK-T-1/i);
    expect(fx.orderPosts).toHaveLength(1);
    expect(fx.orderPosts[0]).toMatchObject({
      acceptOrderingTerms: true,
      acceptedTermsContentSha256: "terms-sha-2",
    });
  });

  it("published terms, unpublished privacy: plain not-published words, no privacy action", async () => {
    fx.termsPublished = true;
    renderTable();
    await addBurgerAndOpenDrawer();
    const drawer = within(screen.getByRole("dialog"));
    expect(
      await drawer.findByText("This shop has not published a Privacy Policy."),
    ).toBeTruthy();
    expect(drawer.queryByRole("button", { name: "Privacy Policy" })).toBeNull();
    fireEvent.click(agreeBox());
    fireEvent.click(sendButton());
    await screen.findByText(/Sent! Your order number is DK-T-1/i);
    expect(fx.orderPosts[0]).toMatchObject({
      acceptOrderingTerms: true,
      acceptedTermsContentSha256: "terms-sha-2",
    });
  });

  it("unpublished terms: no consent block, Send live, payload false/null", async () => {
    renderTable();
    await addBurgerAndOpenDrawer();
    expect(agreeBox()).toBeNull();
    expect(screen.queryByText(/Ordering Terms/)).toBeNull();
    expect((sendButton() as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(sendButton());
    await screen.findByText(/Sent! Your order number is DK-T-1/i);
    expect(fx.orderPosts[0]).toMatchObject({
      acceptOrderingTerms: false,
      acceptedTermsContentSha256: null,
    });
    expect(fx.policyBodies).toHaveLength(0);
  });

  it("privacy-only shop: privacy opens inline, no consent checkbox, Send live", async () => {
    fx.termsPublished = false;
    fx.privacyPublished = true;
    renderTable();
    await addBurgerAndOpenDrawer();
    const drawer = within(screen.getByRole("dialog"));
    expect(agreeBox()).toBeNull();
    fireEvent.click(await drawer.findByRole("button", { name: "Privacy Policy" }));
    expect(
      await drawer.findByText(/We use your phone number only to handle your order/),
    ).toBeTruthy();
    expect(fx.policyBodies).toContainEqual({ token: "secret-token", kind: "privacy" });
    expect((sendButton() as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(sendButton());
    await screen.findByText(/Sent! Your order number is DK-T-1/i);
    expect(fx.orderPosts[0]).toMatchObject({
      acceptOrderingTerms: false,
      acceptedTermsContentSha256: null,
    });
  });

  it("terms load failure: Send stays disabled with plain reason, Try again recovers", async () => {
    fx.termsPublished = true;
    fx.policyErrors = [500];
    renderTable();
    await addBurgerAndOpenDrawer();
    const drawer = within(screen.getByRole("dialog"));
    expect(await drawer.findByText(/We could not load the shop’s Ordering Terms/)).toBeTruthy();
    expect((sendButton() as HTMLButtonElement).disabled).toBe(true);
    expect(
      drawer.getByText(
        "We could not load this shop’s Ordering Terms. Please try again before sending your order.",
      ),
    ).toBeTruthy();
    fireEvent.click(drawer.getByRole("button", { name: "Try again" }));
    expect(
      await drawer.findByText(/Read this shop’s Ordering Terms \(version 2\)/),
    ).toBeTruthy();
    expect(agreeBox().checked).toBe(false);
    expect((sendButton() as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(agreeBox());
    expect((sendButton() as HTMLButtonElement).disabled).toBe(false);
  });

  it("terms_changed 409: unticks, refetches new terms, cart kept, re-agree sends new hash", async () => {
    fx.termsPublished = true;
    fx.orderErrorCodes = ["orders.terms_changed"];
    renderTable();
    await addBurgerAndOpenDrawer();
    const drawer = within(screen.getByRole("dialog"));
    await drawer.findByText(/Read this shop’s Ordering Terms \(version 2\)/);
    fireEvent.click(agreeBox());
    // The shop republishes before the send lands.
    fx.termsVersion = 3;
    fx.termsSha = "terms-sha-3";
    fx.termsContent = "New terms: please pay at the counter.";
    fireEvent.click(sendButton());
    expect(
      await drawer.findByText(/The shop updated its Ordering Terms\. Please read the new version/),
    ).toBeTruthy();
    expect(
      await drawer.findByText(/Read this shop’s Ordering Terms \(version 3\)/),
    ).toBeTruthy();
    expect(drawer.getByText(/New terms: please pay at the counter/)).toBeTruthy();
    expect(agreeBox().checked).toBe(false);
    expect((sendButton() as HTMLButtonElement).disabled).toBe(true);
    // Cart kept exactly as left.
    expect(drawer.getByText("Burger")).toBeTruthy();
    expect(fx.orderPosts).toHaveLength(0);
    fireEvent.click(agreeBox());
    fireEvent.click(sendButton());
    await screen.findByText(/Sent! Your order number is DK-T-1/i);
    expect(fx.orderPosts).toHaveLength(1);
    expect(fx.orderPosts[0]).toMatchObject({
      acceptOrderingTerms: true,
      acceptedTermsContentSha256: "terms-sha-3",
    });
  });

  it("terms_acceptance_required 400: unticks with plain re-consent words, cart kept", async () => {
    fx.termsPublished = true;
    fx.orderErrorCodes = ["orders.terms_acceptance_required"];
    renderTable();
    await addBurgerAndOpenDrawer();
    const drawer = within(screen.getByRole("dialog"));
    await drawer.findByText(/Read this shop’s Ordering Terms \(version 2\)/);
    fireEvent.click(agreeBox());
    fireEvent.click(sendButton());
    expect(
      await drawer.findByText(/Please agree to this shop’s Ordering Terms before sending your order\. Your food list is saved\./),
    ).toBeTruthy();
    await waitFor(() => expect(agreeBox().checked).toBe(false));
    expect(drawer.getByText("Burger")).toBeTruthy();
    fireEvent.click(agreeBox());
    fireEvent.click(sendButton());
    await screen.findByText(/Sent! Your order number is DK-T-1/i);
    expect(fx.orderPosts[0]).toMatchObject({
      acceptOrderingTerms: true,
      acceptedTermsContentSha256: "terms-sha-2",
    });
  });

  it("terms taken offline after the tick: announced, first Send held, fresh Send sends false/null", async () => {
    fx.termsPublished = true;
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      renderTable();
      await addBurgerAndOpenDrawer();
      const drawer = within(screen.getByRole("dialog"));
      await drawer.findByText(/Read this shop’s Ordering Terms \(version 2\)/);
      fireEvent.click(agreeBox());
      expect(agreeBox().checked).toBe(true);
      expect((sendButton() as HTMLButtonElement).disabled).toBe(false);
      // The shop unpublishes mid-visit; the validate poll sees it.
      fx.termsPublished = false;
      await act(async () => {
        await vi.advanceTimersByTimeAsync(31_000);
      });
      // Announced in plain words even though the consent block is
      // gone — never a silent drop of the ticked consent.
      expect(
        await drawer.findByText(/The shop has taken its Ordering Terms offline/),
      ).toBeTruthy();
      expect(agreeBox()).toBeNull();
      expect(fx.orderPosts).toHaveLength(0);
      // First Send tap only acknowledges the announcement.
      fireEvent.click(sendButton());
      expect(
        await drawer.findByText(/press Send order again when you are ready/),
      ).toBeTruthy();
      expect(fx.orderPosts).toHaveLength(0);
      expect(drawer.getByText("Burger")).toBeTruthy();
      // The fresh explicit Send goes through with false/null.
      fireEvent.click(sendButton());
      await screen.findByText(/Sent! Your order number is DK-T-1/i);
      expect(fx.orderPosts).toHaveLength(1);
      expect(fx.orderPosts[0]).toMatchObject({
        acceptOrderingTerms: false,
        acceptedTermsContentSha256: null,
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("terms first published mid-visit: announced, agree box appears unticked and gates Send", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      renderTable();
      await addBurgerAndOpenDrawer();
      const drawer = within(screen.getByRole("dialog"));
      expect(agreeBox()).toBeNull();
      expect((sendButton() as HTMLButtonElement).disabled).toBe(false);
      // The shop publishes terms for the first time mid-visit.
      fx.termsPublished = true;
      await act(async () => {
        await vi.advanceTimersByTimeAsync(31_000);
      });
      expect(
        await drawer.findByText(/The shop has published Ordering Terms\. Please read them and agree/),
      ).toBeTruthy();
      expect(
        await drawer.findByText(/Read this shop’s Ordering Terms \(version 2\)/),
      ).toBeTruthy();
      expect(agreeBox().checked).toBe(false);
      expect((sendButton() as HTMLButtonElement).disabled).toBe(true);
      expect(fx.orderPosts).toHaveLength(0);
      // Ticking the new terms is the fresh agreement; Send then
      // carries the published hash.
      fireEvent.click(agreeBox());
      expect((sendButton() as HTMLButtonElement).disabled).toBe(false);
      fireEvent.click(sendButton());
      await screen.findByText(/Sent! Your order number is DK-T-1/i);
      expect(fx.orderPosts[0]).toMatchObject({
        acceptOrderingTerms: true,
        acceptedTermsContentSha256: "terms-sha-2",
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("validate poll sees a new terms hash: consent resets before any send", async () => {
    fx.termsPublished = true;
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      renderTable();
      await addBurgerAndOpenDrawer();
      const drawer = within(screen.getByRole("dialog"));
      await drawer.findByText(/Read this shop’s Ordering Terms \(version 2\)/);
      fireEvent.click(agreeBox());
      expect(agreeBox().checked).toBe(true);
      fx.termsVersion = 3;
      fx.termsSha = "terms-sha-3";
      fx.termsContent = "New terms: please pay at the counter.";
      // Open-session validate polls every 30s.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(31_000);
      });
      await waitFor(() => expect(agreeBox().checked).toBe(false));
      expect(
        await drawer.findByText(/Read this shop’s Ordering Terms \(version 3\)/),
      ).toBeTruthy();
      expect((sendButton() as HTMLButtonElement).disabled).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});
