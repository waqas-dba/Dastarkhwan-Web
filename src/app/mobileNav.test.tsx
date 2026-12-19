import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { TenantShell } from "./shell/TenantShell";
import { setTenantSession } from "@/lib/auth/session";

const state = vi.hoisted(() => ({ permissions: [] as string[] }));

vi.mock("@/lib/api/client", () => ({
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
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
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
    // The More sheet carries the grouped destinations (Alerts included).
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
    // Sidebar + More share one collapsed-group state. While the More
    // sheet is open the sidebar behind it is inert (Q-12h), so only
    // the sheet's own Settings link is reachable.
    expect((await screen.findAllByRole("link", { name: "Settings" })).length).toBe(1);
    const settingsHeaders = screen.getAllByRole("button", { name: "Settings group" });
    const moreSettings = settingsHeaders[settingsHeaders.length - 1]!;
    expect(moreSettings.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(moreSettings);
    expect(moreSettings.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("link", { name: "Settings" })).toBeNull();
    // Persisted per user+business (preference only).
    const stored = Object.entries(localStorage).filter(([k]) => k.startsWith("dk-nav-groups:"));
    expect(stored.some(([, v]) => v.includes("Settings"))).toBe(true);
    // Collapsing Shop does not hide the pinned Plan & bills.
    const businessHeaders = screen.getAllByRole("button", { name: "Shop group" });
    fireEvent.click(businessHeaders[businessHeaders.length - 1]!);
    expect(screen.getAllByRole("link", { name: /Plan & bills/ }).length).toBeGreaterThan(0);
    // Close and reopen More: Settings is still collapsed.
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    const reopened = screen.getAllByRole("button", { name: "Settings group" });
    expect(reopened[reopened.length - 1]!.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("link", { name: "Settings" })).toBeNull();
    // Expand again from the header (sidebar still inert behind More).
    fireEvent.click(reopened[reopened.length - 1]!);
    expect((await screen.findAllByRole("link", { name: "Settings" })).length).toBe(1);
  });

  it("staff without subscription.view get no Plan & bills entry in the menu", async () => {
    state.permissions = ["orders.view", "orders.create", "tables.view"];
    renderShell();
    fireEvent.click(await screen.findByRole("button", { name: "More" }));
    expect((await screen.findAllByRole("button", { name: "Sign out" })).length).toBeGreaterThan(0);
    expect(screen.queryByRole("link", { name: /Plan & bills/ })).not.toBeInTheDocument();
  });
});
