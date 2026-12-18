import { lazy, Suspense } from "react";
import { createBrowserRouter, Navigate, useLocation, useParams } from "react-router-dom";
import { AuthShell, LoadingFallback, NotFoundPage, PublicShell, RequireTenant, RouteErrorPage, StorefrontShell } from "./shells";
import { CustomDomainRoot } from "./customDomain";
import { storeTabRedirect } from "@/features/store-admin/storeTabs";

const lazyDefault = <T extends Record<string, unknown>>(
  loader: () => Promise<T>,
  key: keyof T,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
) => lazy(() => loader().then((m) => ({ default: m[key] as React.ComponentType<any> })));


// Marketing (public shell)
const HomePage = lazyDefault(() => import("@/features/marketing/pages"), "HomePage");
const FeaturesPage = lazyDefault(() => import("@/features/marketing/pages"), "FeaturesPage");
const HowItWorksPage = lazyDefault(() => import("@/features/marketing/pages"), "HowItWorksPage");
const PricingPage = lazyDefault(() => import("@/features/marketing/pages"), "PricingPage");
const FaqPage = lazyDefault(() => import("@/features/marketing/pages"), "FaqPage");
const ContactPage = lazyDefault(() => import("@/features/marketing/pages"), "ContactPage");
const LegalPage = lazyDefault(() => import("@/features/marketing/pages"), "LegalPage");
// DEV-only: separate module + conditional lazy import keeps the showcase
// out of the production bundle entirely (prod serves NotFound).
const DesignSystemPage = import.meta.env.DEV
  ? lazyDefault(() => import("@/features/marketing/designSystem"), "DesignSystemPage")
  : null;

// Auth
const LoginPage = lazyDefault(() => import("@/features/auth/pages"), "LoginPage");
const RegisterPage = lazyDefault(() => import("@/features/auth/pages"), "RegisterPage");
const VerifyEmailPage = lazyDefault(() => import("@/features/auth/pages"), "VerifyEmailPage");
const ForgotPasswordPage = lazyDefault(() => import("@/features/auth/pages"), "ForgotPasswordPage");
const ResetPasswordPage = lazyDefault(() => import("@/features/auth/pages"), "ResetPasswordPage");
const ActivateEmployeePage = lazyDefault(() => import("@/features/auth/pages"), "ActivateEmployeePage");
const ChangePasswordPage = lazyDefault(() => import("@/features/auth/pages"), "ChangePasswordPage");

// Storefront (own bundle: no tenant/platform code may land here)
const StorefrontPage = lazy(() => import("@/features/storefront/StorefrontPage"));
const CheckoutPage = lazy(() => import("@/features/storefront/CheckoutPage"));
const OrderStatusPage = lazy(() => import("@/features/storefront/OrderStatusPage"));
const TablePage = lazy(() => import("@/features/storefront/TablePage"));
const ShopContactPage = lazyDefault(() => import("@/features/storefront/ShopInfoPages"), "ShopContactPage");
const ShopBranchesPage = lazyDefault(() => import("@/features/storefront/ShopInfoPages"), "ShopBranchesPage");

// Tenant workspace (E-15: shell lazy too — customers never download it)
const TenantShell = lazyDefault(() => import("./shell/TenantShell"), "TenantShell");
const OnboardingPage = lazy(() => import("@/features/onboarding/OnboardingPage"));
const DashboardPage = lazy(() => import("@/features/orders/DashboardPage"));
const OrdersPage = lazy(() => import("@/features/orders/OrdersPage"));
const OrderDetailPage = lazy(() => import("@/features/orders/OrderDetailPage"));
const NewOrderPage = lazy(() => import("@/features/orders/NewOrderPage"));
const KitchenPage = lazy(() => import("@/features/orders/KitchenPage"));
const DeliveryPage = lazy(() => import("@/features/delivery/DeliveryPage"));
const NotificationsPage = lazy(() => import("@/features/orders/NotificationsPage"));
const ReceiptPage = lazy(() => import("@/features/orders/ReceiptPage"));
const TablesPage = lazy(() => import("@/features/tables/TablesPage"));
const SessionDetailPage = lazyDefault(() => import("@/features/tables/TablesPage"), "SessionDetailPage");
const ProductsPage = lazy(() => import("@/features/catalog/ProductsPage"));
const ProductEditorPage = lazy(() => import("@/features/catalog/ProductEditorPage"));
const MenuBuilderPage = lazy(() => import("@/features/catalog/MenuBuilderPage"));
const ImportPage = lazy(() => import("@/features/catalog/ImportPage"));
const AddonGroupsPage = lazy(() => import("@/features/catalog/AddonGroupsPage"));
const DealsPage = lazy(() => import("@/features/catalog/DealsPage"));
const BranchPricingPage = lazy(() => import("@/features/catalog/BranchPricingPage"));
const PreviewPage = lazy(() => import("@/features/catalog/PreviewPage"));
const CustomersPage = lazy(() => import("@/features/customers/CustomersPage"));
const CustomerDetailPage = lazyDefault(() => import("@/features/customers/CustomersPage"), "CustomerDetailPage");
const ReportsPage = lazy(() => import("@/features/reports/ReportsPage"));
// B2 Store workspace: one route with tabs; the old store page files
// live on as tab content inside it, and their old routes redirect.
const StoreWorkspacePage = lazy(() => import("@/features/store-admin/StoreWorkspacePage"));
const BranchesPage = lazy(() => import("@/features/store-admin/BranchesPage"));
const BranchDetailPage = lazy(() => import("@/features/store-admin/BranchDetailPage"));
const TeamPage = lazy(() => import("@/features/team/TeamPage"));
const SubscriptionPage = lazy(() => import("@/features/subscription/SubscriptionPage"));
const SettingsPage = lazy(() => import("@/features/settings/SettingsPage"));
const StoreGuidePage = lazy(() => import("@/features/guide/StoreGuidePage"));

// Platform portal
const PlatformLoginPage = lazy(() => import("@/features/platform/PlatformLoginPage"));
const PlatformShell = lazy(() => import("@/features/platform/PlatformShell"));
const PlatformOverview = lazy(() => import("@/features/platform/OverviewPage"));
const PlatformTenants = lazy(() => import("@/features/platform/TenantsPage"));
const PlatformTenantDetail = lazy(() => import("@/features/platform/TenantDetailPage"));
const PlatformPlans = lazy(() => import("@/features/platform/PlansPage"));
const PlatformFeatures = lazy(() => import("@/features/platform/FeaturesPage"));
const PlatformSubscriptions = lazy(() => import("@/features/platform/SubscriptionsPage"));
const PlatformPayments = lazy(() => import("@/features/platform/PaymentsPage"));
const PlatformDues = lazy(() => import("@/features/platform/DuesPage"));
const PlatformInstructions = lazy(() => import("@/features/platform/InstructionsPage"));
const PlatformMembers = lazy(() => import("@/features/platform/MembersPage"));
const PlatformUsers = lazy(() => import("@/features/platform/UsersPage"));
const PlatformAudit = lazy(() => import("@/features/platform/AuditPage"));
const PlatformOperations = lazy(() => import("@/features/platform/OperationsPage"));
const PlatformErasure = lazy(() => import("@/features/platform/ErasurePage"));
const PlatformDomains = lazy(() => import("@/features/platform/DomainsPage"));
const PlatformGuidePage = lazy(() => import("@/features/platform/PlatformGuidePage"));

/** Duplicate tables alias canonicalised: /app/tables/:sessionId (legacy
 *  deep links) redirects to /app/tables/sessions/:sessionId, preserving
 *  the query string. Both URLs keep working; one canonical route. */
function TableSessionAlias() {
  const { sessionId = "" } = useParams();
  const location = useLocation();
  return <Navigate to={`/app/tables/sessions/${sessionId}${location.search}`} replace />;
}

const wrap = (el: React.ReactNode) => <Suspense fallback={<LoadingFallback />}>{el}</Suspense>;

/** Old store route → its Shop workspace tab, preserving deep-link
 *  params (branchId). The shell guard has already applied the old
 *  route's own requirement before this redirect runs. */
function StoreTabRedirect() {
  const location = useLocation();
  const target = storeTabRedirect(location.pathname, location.search);
  return <Navigate to={target ?? "/app/store"} replace />;
}

export const router = createBrowserRouter([
  {
    element: <PublicShell />,
    errorElement: <RouteErrorPage />,
    children: [
      { index: true, element: <CustomDomainRoot>{wrap(<HomePage />)}</CustomDomainRoot> },
      { path: "features", element: wrap(<FeaturesPage />) },
      { path: "how-it-works", element: wrap(<HowItWorksPage />) },
      { path: "pricing", element: wrap(<PricingPage />) },
      { path: "faq", element: wrap(<FaqPage />) },
      { path: "contact", element: wrap(<ContactPage />) },
      { path: "design-system", element: DesignSystemPage ? wrap(<DesignSystemPage />) : wrap(<NotFoundPage />) },
      { path: "privacy", element: wrap(<LegalPage kind="privacy" />) },
      { path: "terms", element: wrap(<LegalPage kind="terms" />) },
    ],
  },
  {
    element: <AuthShell />,
    errorElement: <RouteErrorPage />,
    children: [
      { path: "/register", element: wrap(<RegisterPage />) },
      { path: "/login", element: wrap(<LoginPage />) },
      { path: "/verify-email", element: wrap(<VerifyEmailPage />) },
      { path: "/forgot-password", element: wrap(<ForgotPasswordPage />) },
      { path: "/reset-password", element: wrap(<ResetPasswordPage />) },
      { path: "/activate-employee", element: wrap(<ActivateEmployeePage />) },
      { path: "/change-password", element: wrap(<ChangePasswordPage />) },
    ],
  },
  {
    element: <StorefrontShell />,
    errorElement: <RouteErrorPage />,
    children: [
      { path: "/s/:slug", element: wrap(<StorefrontPage />) },
      { path: "/s/:slug/b/:branchCode", element: wrap(<StorefrontPage />) },
      // Legacy alias: branch QR codes now redirect to /s/:slug/b/:code
      // (backend D-146B); keep the old API-shaped path landing on the
      // shop too, for any already-printed material.
      { path: "/s/:slug/branches/:branchCode", element: wrap(<StorefrontPage />) },
      // Separate shop info pages (Contact/Branches). No hours page:
      // opening hours live in the View Hours popup (owner 2026-12-17).
      // The legacy /s/:slug/branches/:branchCode alias above keeps
      // working: it has one more segment than /s/:slug/branches.
      { path: "/s/:slug/contact", element: wrap(<ShopContactPage />) },
      { path: "/s/:slug/branches", element: wrap(<ShopBranchesPage />) },
      { path: "/s/:slug/checkout", element: wrap(<CheckoutPage />) },
      { path: "/s/:slug/order/:orderNumber", element: wrap(<OrderStatusPage />) },
      { path: "/t/:token", element: wrap(<TablePage />) },
      // Token-stripped table URL (TablePage keeps the token in
      // sessionStorage after validate; reload lands here).
      { path: "/t", element: wrap(<TablePage />) },
    ],
  },
  {
    path: "/onboarding",
    // FA-FE-02: every top-level route carries the shared error page, so
    // a failed lazy chunk here never leaves a blank screen.
    errorElement: <RouteErrorPage />,
    element: (
      <RequireTenant>
        <div className="min-h-screen bg-warm px-4 py-8">{wrap(<OnboardingPage />)}</div>
      </RequireTenant>
    ),
  },
  {
    path: "/app",
    errorElement: <RouteErrorPage />,
    element: (
      <RequireTenant>{wrap(<TenantShell />)}</RequireTenant>
    ),
    children: [
      { index: true, handle: { group: "Overview" }, element: wrap(<DashboardPage />) },
      { path: "orders", handle: { group: "Operations" }, element: wrap(<OrdersPage />) },
      { path: "orders/new", handle: { group: "Operations" }, element: wrap(<NewOrderPage />) },
      { path: "orders/:id", handle: { group: "Operations" }, element: wrap(<OrderDetailPage />) },
      { path: "orders/:id/receipt", handle: { group: "Operations" }, element: wrap(<ReceiptPage />) },
      { path: "kitchen", handle: { group: "Operations" }, element: wrap(<KitchenPage />) },
      { path: "delivery", handle: { group: "Operations" }, element: wrap(<DeliveryPage />) },
      { path: "notifications", handle: { group: "Overview" }, element: wrap(<NotificationsPage />) },
      { path: "tables", handle: { group: "Operations" }, element: wrap(<TablesPage />) },
      { path: "tables/sessions/:sessionId", handle: { group: "Operations" }, element: wrap(<SessionDetailPage />) },
      { path: "tables/:sessionId", handle: { group: "Operations" }, element: <TableSessionAlias /> },
      { path: "menu/products", handle: { group: "Menu" }, element: wrap(<ProductsPage />) },
      { path: "menu/products/new", handle: { group: "Menu" }, element: wrap(<ProductEditorPage />) },
      { path: "menu/products/:id", handle: { group: "Menu" }, element: wrap(<ProductEditorPage />) },
      { path: "menu/builder", handle: { group: "Menu" }, element: wrap(<MenuBuilderPage />) },
      { path: "menu/addons", handle: { group: "Menu" }, element: wrap(<AddonGroupsPage />) },
      { path: "menu/deals", handle: { group: "Menu" }, element: wrap(<DealsPage />) },
      { path: "menu/branch-prices", handle: { group: "Menu" }, element: wrap(<BranchPricingPage />) },
      { path: "menu/preview", handle: { group: "Menu" }, element: wrap(<PreviewPage />) },
      { path: "menu/import", handle: { group: "Menu" }, element: wrap(<ImportPage />) },
      { path: "customers", handle: { group: "Customers" }, element: wrap(<CustomersPage />) },
      { path: "customers/:id", handle: { group: "Customers" }, element: wrap(<CustomerDetailPage />) },
      { path: "reports", handle: { group: "Business" }, element: wrap(<ReportsPage />) },
      { path: "store", handle: { group: "Store" }, element: wrap(<StoreWorkspacePage />) },
      { path: "store/details", handle: { group: "Store" }, element: <StoreTabRedirect /> },
      { path: "store/tables-qr", handle: { group: "Store" }, element: <StoreTabRedirect /> },
      { path: "store/orders-payments", handle: { group: "Store" }, element: <StoreTabRedirect /> },
      { path: "store/online", handle: { group: "Store" }, element: <StoreTabRedirect /> },
      { path: "store/storefront", handle: { group: "Store" }, element: <StoreTabRedirect /> },
      { path: "store/domains", handle: { group: "Store" }, element: <StoreTabRedirect /> },
      { path: "store/branches", handle: { group: "Store" }, element: wrap(<BranchesPage />) },
      { path: "store/branches/:branchId/:section?", handle: { group: "Store" }, element: wrap(<BranchDetailPage />) },
      { path: "team", handle: { group: "Team" }, element: wrap(<TeamPage />) },
      { path: "subscription", handle: { group: "Business" }, element: wrap(<SubscriptionPage />) },
      { path: "settings", handle: { group: "Settings" }, element: wrap(<SettingsPage />) },
      { path: "guide", handle: { group: "Settings" }, element: wrap(<StoreGuidePage />) },
      { path: "*", element: <NotFoundPage home="/app" /> },
    ],
  },
  { path: "/platform/login", errorElement: <RouteErrorPage />, element: wrap(<PlatformLoginPage />) },
  {
    path: "/platform",
    errorElement: <RouteErrorPage />,
    element: wrap(<PlatformShell />),
    children: [
      { index: true, element: wrap(<PlatformOverview />) },
      { path: "tenants", element: wrap(<PlatformTenants />) },
      { path: "domains", element: wrap(<PlatformDomains />) },
      { path: "tenants/:id", element: wrap(<PlatformTenantDetail />) },
      { path: "plans", element: wrap(<PlatformPlans />) },
      { path: "features", element: wrap(<PlatformFeatures />) },
      { path: "subscriptions", element: wrap(<PlatformSubscriptions />) },
      { path: "payments", element: wrap(<PlatformPayments />) },
      { path: "dues", element: wrap(<PlatformDues />) },
      { path: "instructions", element: wrap(<PlatformInstructions />) },
      { path: "members", element: wrap(<PlatformMembers />) },
      { path: "users", element: wrap(<PlatformUsers />) },
      { path: "audit", element: wrap(<PlatformAudit />) },
      { path: "operations", element: wrap(<PlatformOperations />) },
      { path: "erasure", element: wrap(<PlatformErasure />) },
      { path: "guide", element: wrap(<PlatformGuidePage />) },
      { path: "*", element: <NotFoundPage home="/platform" /> },
    ],
  },
  { path: "/home", errorElement: <RouteErrorPage />, element: <Navigate to="/" replace /> },
  { path: "*", errorElement: <RouteErrorPage />, element: <NotFoundPage /> },
], {
  // Opt into React Router v7 behaviours now (owner saw the future-flag
  // console warning 2026-12-15): navigation state updates wrapped in
  // React.startTransition, and relative splat-path resolution. Both are
  // the v7 defaults, so the eventual upgrade changes nothing.
  future: { v7_relativeSplatPath: true },
});
