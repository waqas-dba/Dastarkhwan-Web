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
    expect((await screen.findByRole("link", { name: "Menu" })).getAttribute("href")).toBe("/app/menu/builder");
    const newOrder = screen.getAllByRole("link", { name: /New order/ });
    expect(newOrder.some((l) => l.getAttribute("href") === "/app/orders/new")).toBe(true);
    fireEvent.click(button);
    // Groups start collapsed (first-use default); expanding Daily work
    // in the More sheet reveals its destinations (Alerts included).
    const dailyHeaders = await screen.findAllByRole("button", { name: "Daily work group" });
    fireEvent.click(dailyHeaders[dailyHeaders.length - 1]!);
    expect((await screen.findAllByRole("link", { name: /Alerts/ })).length).toBeGreaterThan(0);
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

  it("More groups collapse, persist, and never hide pinned Plan & bills (UX-022)", async () => {
    localStorage.clear();
    state.permissions = ["orders.view", "orders.create", "subscription.view", "subscription.manage", "store.manage", "catalog.manage", "catalog.view", "tenants.members.read"];
    renderShell();
    fireEvent.click(await screen.findByRole("button", { name: "More" }));
    // Sidebar + More share one collapsed-group state, and groups start
    // collapsed on first use. While the More sheet is open the sidebar
    // behind it is inert (Q-12h), so work the Menu group in the sheet:
    // expand it, then collapse it again.
    const menuHeaders = await screen.findAllByRole("button", { name: "Menu group" });
    const moreMenu = menuHeaders[menuHeaders.length - 1]!;
    expect(moreMenu.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(moreMenu);
    expect(moreMenu.getAttribute("aria-expanded")).toBe("true");
    expect((await screen.findAllByRole("link", { name: /^Foods$/ })).length).toBe(1);
    fireEvent.click(moreMenu);
    expect(moreMenu.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("link", { name: /^Foods$/ })).toBeNull();
    // Persisted per user+business (preference only).
    const stored = Object.entries(localStorage).filter(([k]) => k.startsWith("dk-nav-groups:"));
    expect(stored.some(([, v]) => v.includes("Menu"))).toBe(true);
    // Collapsed groups never hide the pinned Plan & bills.
    expect(screen.getAllByRole("link", { name: /Plan & bills/ }).length).toBeGreaterThan(0);
    // Close and reopen More: Menu is still collapsed.
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    const reopened = screen.getAllByRole("button", { name: "Menu group" });
    expect(reopened[reopened.length - 1]!.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("link", { name: /^Foods$/ })).toBeNull();
    // Expand again from the header (sidebar still inert behind More).
    fireEvent.click(reopened[reopened.length - 1]!);
    expect((await screen.findAllByRole("link", { name: /^Foods$/ })).length).toBe(1);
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
