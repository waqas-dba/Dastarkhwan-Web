import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { PublicShell } from "./PublicShell";

vi.mock("@/lib/api/client", () => ({ apiRequest: vi.fn(async () => { throw new Error("no network in test"); }) }));

function renderShell() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={["/"]}>
        <Routes>
          <Route element={<PublicShell />}>
            <Route index element={<div>Home body</div>} />
            <Route path="pricing" element={<div>Prices body</div>} />
          </Route>
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("PublicShell mobile navigation (F-06)", () => {
  it("menu button toggles a panel reaching every public section, closes on navigate", async () => {
    renderShell();
    const button = screen.getByRole("button", { name: "Open menu" });
    expect(button.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(button);
    expect(screen.getByRole("button", { name: "Close menu" }).getAttribute("aria-expanded")).toBe("true");
    for (const label of ["Features", "How it works", "Prices", "Questions", "Contact"]) {
      expect(screen.getAllByRole("link", { name: label }).length).toBeGreaterThan(0);
    }
    const prices = screen.getAllByRole("link", { name: "Prices" });
    fireEvent.click(prices[prices.length - 1] as HTMLElement);
    expect(await screen.findByText("Prices body")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Open menu" }).getAttribute("aria-expanded")).toBe("false");
  });
  it("skip link moves focus to main (BR-04) and header nav waits for lg (BR-01)", () => {
    renderShell();
    const skip = screen.getByRole("link", { name: "Skip to main content" });
    fireEvent.click(skip);
    expect(document.activeElement?.id).toBe("main");
    // 768–873px overflow: inline nav must not appear below lg, and the
    // hamburger must stay available until lg.
    const nav = screen.getByRole("navigation", { name: "Main" });
    expect(nav.className).toContain("lg:flex");
    expect(nav.className).not.toContain("md:flex");
    expect(screen.getByRole("button", { name: "Open menu" }).className).toContain("lg:hidden");
  });
});
