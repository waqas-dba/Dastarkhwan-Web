import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { TenantShell } from "./shell/TenantShell";
import { setTenantSession } from "@/lib/auth/session";

const state = vi.hoisted(() => ({
  permissions: [] as string[],
  logout: null as null | (() => Promise<boolean>),
}));

vi.mock("@/lib/api/client", () => ({
  logoutSession: vi.fn(async () => (state.logout ? state.logout() : true)),
  apiRequest: vi.fn(async (path: string) => {
    if (path === "/tenants/me") return [{ tenantId: "t1", name: "Test Foods", isOwner: true, isDefault: true }];
    if (path === "/identity/auth/switch-tenant")
      return {
        accessToken: `x.${btoa(JSON.stringify({ tenant_id: "t1" }))}.y`,
        user: { id: "u1", email: "a@b.c" },
      };
    if (path === "/access/me")
      return { isMember: true, isOwner: true, permissions: state.permissions, roles: ["Owner"] };
    if (path === "/orders/notifications/unread-count") return 0;
    if (path === "/subscription/current") {
      const { ApiProblem } = await import("@/lib/api/problem");
      throw new ApiProblem(404, "subscription.not_found", "No current subscription.");
    }
    throw new Error(`unexpected ${path}`);
  }),
}));

function renderShell() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={["/app"]}>
        <Routes>
          <Route path="/app" element={<TenantShell />}>
            <Route index element={<div>Dashboard body</div>} />
            <Route path="subscription" element={<div>Plan and bills body</div>} />
          </Route>
          <Route path="/login" element={<div>Login screen</div>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  state.logout = null;
  setTenantSession({ accessToken: "tok", user: { id: "u1", email: "a@b.c" } });
});

describe("TenantShell mobile More menu (G1)", () => {
  it("owner reaches Plan & bills from the mobile More menu", async () => {
    state.permissions = ["orders.view", "orders.create", "subscription.view", "subscription.manage", "store.manage", "catalog.manage", "catalog.view", "tenants.members.read"];
    renderShell();
    const button = await screen.findByRole("button", { name: "More" });
    expect(button.getAttribute("aria-expanded")).toBe("false");
    // Bottom bar: Today / Orders / New order (centre) / Menu + More.
    // Single-menu management (owner 2027-01-01): every Menu entry
    // lands on Foods; no builder/menu-picker navigation is shown.
    const menuHrefs = (await screen.findAllByRole("link", { name: "Menu" })).map((l) => l.getAttribute("href"));
    expect(menuHrefs.length).toBeGreaterThan(0);
    expect(menuHrefs.every((h) => h === "/app/menu/products")).toBe(true);
    // This mock business has no subscription (404 above): no-plan =
    // New order absent everywhere, header and bottom bar alike.
    expect(screen.queryAllByRole("link", { name: /New order/ })).toHaveLength(0);
    fireEvent.click(button);
    // More: separate homes directly under plain group headings
    // (headings, never expand/collapse buttons); Alerts stays in
    // the topbar, never a More row.
    expect(screen.queryByRole("button", { name: /group/ })).toBeNull();
    expect(button.getAttribute("aria-expanded")).toBe("true");
    // Desktop sidebar is also in the DOM; the mobile menu entry is last.
    const links = await screen.findAllByRole("link", { name: /Plan & bills/ });
    const link = links[links.length - 1] as HTMLElement;
    expect(link.getAttribute("href")).toBe("/app/subscription");
    fireEvent.click(link);
    expect(await screen.findByText("Plan and bills body")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "More" }).getAttribute("aria-expanded")).toBe("false");
  });

  it("Delivery is reachable on mobile with orders.view", async () => {
    state.permissions = ["orders.view", "orders.update"];
    renderShell();
    const links = await screen.findAllByRole("link", { name: /Delivery/ });
    expect(links.some((l) => l.getAttribute("href") === "/app/delivery")).toBe(true);
  });

  it("Escape closes the More menu", async () => {
    state.permissions = ["orders.view", "subscription.view"];
    renderShell();
    const button = await screen.findByRole("button", { name: "More" });
    fireEvent.click(button);
    expect(button.getAttribute("aria-expanded")).toBe("true");
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.getByRole("button", { name: "More" }).getAttribute("aria-expanded")).toBe("false");
  });

  it("More is separate homes only — nothing collapsed, Plan & bills visible", async () => {
    state.permissions = ["orders.view", "orders.create", "subscription.view", "subscription.manage", "store.manage", "catalog.manage", "catalog.view", "tenants.members.read"];
    renderShell();
    fireEvent.click(await screen.findByRole("button", { name: "More" }));
    const dialog = await screen.findByRole("dialog", { name: "More" });
    const { within } = await import("@testing-library/react");
    // This owner holds orders.view (Delivery home) but no
    // kitchen.view/tables.view, so Kitchen/Tables homes are absent
    // and Delivery leads More (bar holds Dashboard/Orders/Menu).
    expect(within(dialog).getAllByRole("link").map((a) => a.getAttribute("aria-label"))).toEqual([
      "Delivery", "Shop", "Reports & customers", "Team", "Plan & bills", "Settings",
    ]);
    expect(within(dialog).queryByRole("link", { name: "Kitchen" })).toBeNull();
    expect(within(dialog).queryByRole("link", { name: "Tables" })).toBeNull();
    // Group headings in order, as headings — nothing to expand.
    expect(within(dialog).getAllByRole("heading").map((h) => h.textContent)).toEqual([
      "Run today", "Run shop", "Account",
    ]);
    expect(within(dialog).queryByRole("button", { name: /group/ })).toBeNull();
    // Child destinations are not duplicated in More; they live in-home.
    expect(within(dialog).queryByRole("link", { name: /^Foods$/ })).toBeNull();
  });

  it("D-02: sign-out shows busy, disables repeat taps, and a failure still lands on login", async () => {
    state.permissions = ["orders.view"];
    let rejectLogout: (e: Error) => void = () => undefined;
    state.logout = () =>
      new Promise<boolean>((_resolve, reject) => {
        rejectLogout = reject;
      });
    renderShell();
    const buttons = await screen.findAllByRole("button", { name: "Sign out" });
    fireEvent.click(buttons[0]!);
    const busy = await screen.findAllByRole("button", { name: /Sign/ });
    expect(busy.some((b) => (b as HTMLButtonElement).disabled)).toBe(true);
    expect(screen.getAllByText("Signing out…").length).toBeGreaterThan(0);
    rejectLogout(new Error("push chunk failed"));
    expect(await screen.findByText("Login screen")).toBeInTheDocument();
  });

  it("staff without subscription.view get no Plan & bills entry in the menu", async () => {
    state.permissions = ["orders.view", "orders.create", "tables.view"];
    renderShell();
    fireEvent.click(await screen.findByRole("button", { name: "More" }));
    expect((await screen.findAllByRole("button", { name: "Sign out" })).length).toBeGreaterThan(0);
    expect(screen.queryByRole("link", { name: /Plan & bills/ })).not.toBeInTheDocument();
  });
});
