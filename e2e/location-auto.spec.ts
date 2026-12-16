import { expect, test, type Page } from "@playwright/test";
import { mockApi, shopProfile, type MockState } from "./mockApi";

/**
 * §19 automatic current location journeys (mock API + mocked
 * browser geolocation — layout/flow only, no real device position).
 * First open auto-locates once: nearest city filled from real
 * branch data, branches sorted by plain distance, branch never
 * auto-selected. Denial leaves the manual §18 flow untouched.
 * Screenshots are captured only when LOCATION_AUTO_SHOTS=1 (the
 * §19 program evidence run), into ../shots beside the repo.
 */

function state(): MockState {
  return { permissions: [], placedOrders: [] };
}

const branch = (
  name: string,
  code: string,
  city: string,
  locality: string,
  latitude: number,
  longitude: number,
) => ({
  ...shopProfile.branches[0],
  name,
  code,
  isMain: code === "main",
  address: { locality, city },
  latitude,
  longitude,
});

const branches = [
  branch("Gulberg", "gulberg", "Lahore", "Gulberg", 31.55, 74.34),
  branch("Sector F", "sector-f", "Mirpur", "Sector F", 33.72, 73.02),
  branch("Main", "main", "Mirpur", "Cantt", 33.7, 73.0),
];

async function mockBranches(page: Page) {
  await mockApi(page, state());
  await page.route("**/s/shop", (route) =>
    route.request().resourceType() === "document"
      ? route.continue()
      : route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ ...shopProfile, branches }),
        }),
  );
  await page.route("**/s/shop/branches", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(branches),
    }),
  );
}

async function shot(page: Page, name: string) {
  if (process.env.LOCATION_AUTO_SHOTS !== "1") return;
  const project = test.info().project.name;
  await page.screenshot({ path: `../shots/${name}-${project}.png`, fullPage: false });
}

test("located: nearest city auto-filled, branches sorted by distance, confirm still required", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["geolocation"]);
  // Customer standing beside the Mirpur Main branch.
  await context.setGeolocation({ latitude: 33.701, longitude: 73.001 });
  await mockBranches(page);
  await page.goto("/s/shop");
  await expect(page.getByRole("heading", { name: "Choose your location" })).toBeVisible();
  await expect(page.getByText(/Nearest city filled/)).toBeVisible();
  await expect(page.getByRole("combobox", { name: "City" })).toHaveValue("Mirpur");
  // Never auto-open the nearest branch: nothing selected yet.
  await expect(page.getByRole("combobox", { name: "Branch" })).toHaveValue("");
  await expect(page.getByRole("button", { name: "Continue" })).toBeDisabled();
  await page.getByRole("combobox", { name: "Branch" }).click();
  const options = page.getByRole("option");
  await expect(options).toHaveCount(2);
  await expect(options.first()).toContainText("Main — 150 m");
  await expect(options.first()).toContainText("Nearest");
  await expect(options.nth(1)).toContainText(/Sector F — \d\.\d km/);
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth,
  );
  expect(overflow).toBe(false);
  await shot(page, "located");
  // Customer taps the nearest branch, then confirms.
  await options.first().click();
  await expect(page.getByRole("button", { name: "Continue" })).toBeEnabled();
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("denied: plain message, manual city+branch flow unchanged", async ({ page }) => {
  // No geolocation grant: Chromium answers PERMISSION_DENIED.
  await mockBranches(page);
  await page.goto("/s/shop");
  await expect(page.getByRole("heading", { name: "Choose your location" })).toBeVisible();
  await expect(
    page.getByText("Location not available. Choose your city."),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: /Use my location/ })).toBeVisible();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth,
  );
  expect(overflow).toBe(false);
  await shot(page, "denied");
  const city = page.getByRole("combobox", { name: "City" });
  await city.click();
  await page.getByRole("option", { name: /Lahore/ }).click();
  await page.getByRole("combobox", { name: "Branch" }).click();
  await page.getByRole("option", { name: /Gulberg/ }).click();
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
});
