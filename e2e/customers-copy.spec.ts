import { expect, test } from "@playwright/test";
import { b11World, mockApi, signIn } from "./mockApi";

test("customers shows a short description and searchable list", async ({ page }) => {
  // Entitled world: without an active plan the customer book is
  // locked, so the b11 subscription must be present.
  await mockApi(page, {
    permissions: ["orders.view", "billing.view"],
    placedOrders: [],
    b11: b11World(),
  });
  // Customer book (2027-01-02): server-paged /book + /book-summary,
  // replacing the old plain list endpoint on this screen.
  await page.route("**/orders/customers/book-summary*", async (route) => {
    await route.fulfill({
      json: { total: 1, repeat: 1, new: 0, hasNotes: 0, away: 0 },
    });
  });
  await page.route("**/orders/customers/book?*", async (route) => {
    const search = new URL(route.request().url()).searchParams.get("search") ?? "";
    const items = search && !"sam".includes(search.toLowerCase()) ? [] : [{
      id: "c1", displayName: "Sam", normalizedPhone: "03001234567",
      orderCount: 2, lastOrderAtUtc: "2026-12-20T12:00:00Z", hasNotes: false,
      lastBranchName: "Main Branch", totalSpent: 900,
    }];
    await route.fulfill({
      json: { items, totalCount: items.length, page: 1, pageSize: 10 },
    });
  });
  await page.goto("/login?returnTo=%2Fapp%2Fcustomers");
  await signIn(page);
  await expect(page.getByRole("heading", { name: "Reports & customers", exact: true })).toBeVisible();
  await expect(
    page.getByRole("tablist", { name: "Reports and customers" })
      .getByRole("tab", { name: "Customers", exact: true }),
  ).toHaveAttribute("aria-selected", "true");
  // Compact header: explanation behind the (i), not a stacked subtitle.
  const helpText = /Sales reports and your customer book/;
  await expect(page.getByText(helpText)).toHaveCount(0);
  await page.getByRole("button", { name: "Help: Reports & customers" }).click();
  await expect(page.getByText(helpText)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("heading", { name: "Your customers" })).toBeVisible();
  await expect(page.getByText("Sam", { exact: true })).toBeVisible();
  await expect(page.getByText("2 orders")).toBeVisible();
  await page.getByLabel("Search customers").fill("Nobody");
  await expect(page.getByText(/No customer matches/)).toBeVisible();
});
