import { expect, test } from "@playwright/test";
import { mockApi, signIn } from "./mockApi";

test("customers shows a short description and searchable list", async ({ page }) => {
  await mockApi(page, { permissions: ["orders.view", "billing.view"], placedOrders: [] });
  await page.route("**/orders/customers?*", async (route) => {
    const search = new URL(route.request().url()).searchParams.get("search") ?? "";
    const items = search && !"sam".includes(search.toLowerCase()) ? [] : [{
      id: "c1", displayName: "Sam", normalizedPhone: "03001234567",
      orderCount: 2, lastOrderAtUtc: "2026-12-20T12:00:00Z", hasNotes: false,
    }];
    await route.fulfill({ json: { items, totalCount: items.length } });
  });
  await page.goto("/login?returnTo=%2Fapp%2Fcustomers");
  await signIn(page);
  await expect(page.getByRole("heading", { name: "Customers", exact: true })).toBeVisible();
  // Compact header: explanation behind the (i), not a stacked subtitle.
  await expect(page.getByText("People who have ordered from your shop.")).toHaveCount(0);
  await page.getByRole("button", { name: "Help: Customers" }).click();
  await expect(page.getByText("People who have ordered from your shop.")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByText("Sam", { exact: true })).toBeVisible();
  await page.getByLabel("Search customers").fill("Nobody");
  await expect(page.getByText("No customer matches")).toBeVisible();
});
