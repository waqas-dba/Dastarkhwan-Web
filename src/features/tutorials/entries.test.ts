import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SECTION_TUTORIALS } from "./catalogue";

/** Doc 03 mapping: every mapped section renders its contextual entry in
 * the section's own file (in-context, never by leaving to the Guide). */
const SECTION_FILES: Record<string, string[]> = {
  home: ["src/features/orders/DashboardPage.tsx"],
  alerts: ["src/features/orders/NotificationsPage.tsx"],
  orders: ["src/features/orders/OrdersPage.tsx", "src/features/orders/OrderDetailPage.tsx"],
  "new-order": ["src/features/orders/NewOrderPage.tsx"],
  kitchen: ["src/features/orders/KitchenPage.tsx"],
  delivery: ["src/features/delivery/DeliveryPage.tsx"],
  tables: ["src/features/tables/TablesPage.tsx"],
  "table-setup": ["src/features/store-admin/TablesQrPage.tsx"],
  "menu-builder": ["src/features/catalog/MenuBuilderPage.tsx"],
  "all-foods": ["src/features/catalog/ProductsPage.tsx"],
  "product-form": ["src/features/catalog/ProductEditorPage.tsx"],
  "addon-groups": ["src/features/catalog/AddonGroupsPage.tsx"],
  deals: ["src/features/catalog/DealsPage.tsx"],
  "branch-prices": ["src/features/catalog/BranchPricingPage.tsx"],
  preview: ["src/features/catalog/PreviewPage.tsx"],
  "import-export": ["src/features/catalog/ImportPage.tsx"],
  customers: ["src/features/customers/CustomersPage.tsx"],
  reports: ["src/features/reports/ReportsPage.tsx"],
  branches: ["src/features/store-admin/BranchesPage.tsx"],
  hours: ["src/features/store-admin/BranchDetailPage.tsx"],
  employees: ["src/features/team/EmployeesSection.tsx"],
  roles: ["src/features/team/TeamPage.tsx"],
  "plan-bills": ["src/features/subscription/SubscriptionPage.tsx"],
  "storefront-settings": [
    "src/features/store-admin/OnlineShopPage.tsx",
    "src/features/storefront-theme/StorefrontThemePage.tsx",
  ],
  "store-settings": ["src/features/store-admin/StoreWorkspacePage.tsx"],
  settings: ["src/features/settings/SettingsPage.tsx"],
  guide: ["src/features/guide/StoreGuidePage.tsx"],
  ...Object.fromEntries(
    Array.from({ length: 9 }, (_, i) => [`onboarding-${i + 1}`, ["src/features/onboarding/OnboardingPage.tsx"]]),
  ),
  "platform-overview": ["src/features/platform/OverviewPage.tsx"],
  "platform-tenants": ["src/features/platform/TenantsPage.tsx"],
  "platform-plans": ["src/features/platform/PlansPage.tsx"],
  "platform-features": ["src/features/platform/FeaturesPage.tsx"],
  "platform-payments": ["src/features/platform/PaymentsPage.tsx"],
  "platform-dues": ["src/features/platform/DuesPage.tsx"],
  "platform-subscriptions": ["src/features/platform/SubscriptionsPage.tsx"],
  "platform-instructions": ["src/features/platform/InstructionsPage.tsx"],
  "platform-domains": ["src/features/platform/DomainsPage.tsx"],
  "platform-members": ["src/features/platform/MembersPage.tsx"],
  "platform-users": ["src/features/platform/UsersPage.tsx"],
  "platform-audit": ["src/features/platform/AuditPage.tsx"],
  "platform-operations": ["src/features/platform/OperationsPage.tsx"],
  "platform-erasure": ["src/features/platform/ErasurePage.tsx"],
};

describe("section entry mapping", () => {
  it("every mapped section has a ShowMeHow entry in its section file", () => {
    for (const section of Object.keys(SECTION_TUTORIALS)) {
      const files = SECTION_FILES[section];
      expect(files, `no file mapped for section ${section}`).toBeTruthy();
      if (section === "guide") continue; // Guide page is the index itself
      if (section.startsWith("onboarding-")) {
        // One dynamic per-step entry + provider with welcome disabled.
        const src = readFileSync(join(process.cwd(), files![0]!), "utf8");
        expect(src).toContain("section={`onboarding-${step}`}");
        expect(src).toContain("welcomeEnabled={false}");
        continue;
      }
      const found = files!.some((f) =>
        readFileSync(join(process.cwd(), f), "utf8").includes(`<ShowMeHow section="${section}" />`),
      );
      expect(found, `section ${section} entry missing`).toBe(true);
    }
  });

  it("no tutorial code is imported by the public storefront", () => {
    const storefrontFiles = [
      "StorefrontPage.tsx", "CheckoutPage.tsx", "OrderStatusPage.tsx", "TablePage.tsx",
      "ShopHeader.tsx", "ShopInfoPages.tsx", "components.tsx",
    ];
    for (const f of storefrontFiles) {
      const src = readFileSync(join(process.cwd(), "src/features/storefront", f), "utf8");
      expect(src, f).not.toContain("features/tutorials");
    }
  });
});
