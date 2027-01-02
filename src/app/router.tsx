import { lazy, Suspense } from "react";
import { createBrowserRouter, Navigate, useLocation, useParams } from "react-router-dom";
import { LoadingFallback, NotFoundPage, RequireTenant, RouteErrorPage, StorefrontShell } from "./shells";
import { CustomDomainRoot } from "./customDomain";
import { ShopCustomRoute, ShopParamRoute } from "@/features/storefront/shopRoute";
import { branchLinkRedirect, legacyShopRedirect } from "@/features/storefront/shopLinks";
import { storeTabRedirect } from "@/features/store-admin/storeTabRedirect";
import { platformLegacyRedirect } from "@/features/platform/platformLegacyRedirect";
import { RouteErrorBoundary } from "./ErrorBoundary";

const lazyDefault = <T extends Record<string, unknown>>(
  loader: () => Promise<T>,
  key: keyof T,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
) => lazy(() => loader().then((m) => ({ default: m[key] as React.ComponentType<any> })));


// Marketing (public shell) — shell lazy too (2026-12-26 bundle trim):
// marketing/auth framing must not ride in the entry chunk every
// storefront guest downloads. StorefrontShell stays eager: it is a
// 15-line wrapper on the customer path itself.
const PublicShell = lazyDefault(() => import("./PublicShell"), "PublicShell");
const AuthShell = lazyDefault(() => import("./AuthShell"), "AuthShell");
const HomePage = lazyDefault(() => import("@/features/marketing/pages"), "HomePage");
const FeaturesPage = lazyDefault(() => import("@/features/marketing/pages"), "FeaturesPage");
const HowItWorksPage = lazyDefault(() => import("@/features/marketing/pages"), "HowItWorksPage");
const PricingPage = lazyDefault(() => import("@/features/marketing/pages"), "PricingPage");
const FaqPage = lazyDefault(() => import("@/features/marketing/pages"), "FaqPage");
const ContactPage = lazyDefault(() => import("@/features/marketing/pages"), "ContactPage");
const PublicStatusPage = lazyDefault(() => import("@/features/platform/ServerStatus"), "default");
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
const GoogleCompletePage = lazyDefault(() => import("@/features/auth/pages"), "GoogleCompletePage");
const GoogleReturnPage = lazyDefault(() => import("@/features/auth/pages"), "GoogleReturnPage");

// Storefront (own bundle: no tenant/platform code may land here)
const StorefrontPage = lazy(() => import("@/features/storefront/StorefrontPage"));
const CheckoutPage = lazy(() => import("@/features/storefront/CheckoutPage"));
const OrderStatusPage = lazy(() => import("@/features/storefront/OrderStatusPage"));
const TablePage = lazy(() => import("@/features/storefront/TablePage"));
const ShopContactPage = lazyDefault(() => import("@/features/storefront/ShopInfoPages"), "ShopContactPage");
const ShopBranchesPage = lazyDefault(() => import("@/features/storefront/ShopInfoPages"), "ShopBranchesPage");
const ShopPolicyPage = lazyDefault(() => import("@/features/storefront/ShopInfoPages"), "ShopPolicyPage");
const ShopHoursPage = lazyDefault(() => import("@/features/storefront/ShopInfoPages"), "ShopHoursPage");
const ShopAboutPage = lazyDefault(() => import("@/features/storefront/ShopInfoPages"), "ShopAboutPage");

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
const BranchDetailPage = lazy(() => import("@/features/store-admin/BranchDetailPage"));
const TeamPage = lazy(() => import("@/features/team/TeamPage"));
const SubscriptionPage = lazy(() => import("@/features/subscription/SubscriptionPage"));
const SettingsPage = lazy(() => import("@/features/settings/SettingsPage"));

// Platform portal
const PlatformLoginPage = lazy(() => import("@/features/platform/PlatformLoginPage"));
const PlatformShell = lazy(() => import("@/features/platform/PlatformShell"));
const PlatformSectionPage = lazy(() => import("@/features/platform/PlatformSectionPage"));
const PlatformTenantDetail = lazy(() => import("@/features/platform/TenantDetailPage"));

/** Duplicate tables alias canonicalised: /app/tables/:sessionId (legacy
 *  deep links) redirects to /app/tables/sessions/:sessionId, preserving
 *  the query string. Both URLs keep working; one canonical route. */
function TableSessionAlias() {
  const { sessionId = "" } = useParams();
  const location = useLocation();
  return <Navigate to={`/app/tables/sessions/${sessionId}${location.search}`} replace />;
}

// Route-level error boundary (OPS-03) around every page: a page
// crash shows plain words + Try again inside its shell instead of
// white-screening the app; navigating away clears the failure.
const wrap = (el: React.ReactNode) => (
  <RouteErrorBoundary>
    <Suspense fallback={<LoadingFallback />}>{el}</Suspense>
  </RouteErrorBoundary>
);

/** Old store route → its Shop workspace tab, preserving deep-link
 *  params (branchId). The shell guard has already applied the old
 *  route's own requirement before this redirect runs. */
/** Old platform route → its section + view (admin IA), preserving the
 *  query string. The shell guard has already applied the old route's
 *  own requirement before this redirect runs. */
function PlatformLegacyRedirect() {
  const location = useLocation();
  const target = platformLegacyRedirect(location.pathname, location.search);
  return <Navigate to={target ?? "/platform"} replace />;
}

function StoreTabRedirect() {
  const location = useLocation();
  const target = storeTabRedirect(location.pathname, location.search);
  return <Navigate to={target ?? "/app/store"} replace />;
}

/** Old /s/{slug}/… address → clean same page (branch/order/query
 *  kept; old branch links land on the tenant address, branch chosen
 *  inside). */
function LegacyShopRedirect() {
  const location = useLocation();
  const target = legacyShopRedirect(location.pathname, location.search, location.hash);
  return <Navigate to={target ?? "/"} replace />;
}

function BranchLinkRedirect() {
  const location = useLocation();
  const target = branchLinkRedirect(location.pathname, location.search, location.hash);
  return <Navigate to={target ?? "/"} replace />;
}

export const router = createBrowserRouter([
  {
    element: wrap(<PublicShell />),
    errorElement: <RouteErrorPage />,
    children: [
      { index: true, element: <CustomDomainRoot shopElement={<ShopCustomRoute>{wrap(<StorefrontPage />)}</ShopCustomRoute>}>{wrap(<HomePage />)}</CustomDomainRoot> },
      { path: "features", element: wrap(<FeaturesPage />) },
      { path: "how-it-works", element: wrap(<HowItWorksPage />) },
      { path: "pricing", element: wrap(<PricingPage />) },
      { path: "faq", element: wrap(<FaqPage />) },
      { path: "status", element: wrap(<PublicStatusPage />) },
      { path: "contact", element: <CustomDomainRoot shopElement={<ShopCustomRoute>{wrap(<ShopContactPage />)}</ShopCustomRoute>}>{wrap(<ContactPage />)}</CustomDomainRoot> },
      { path: "design-system", element: DesignSystemPage ? wrap(<DesignSystemPage />) : wrap(<NotFoundPage />) },
      { path: "privacy", element: <CustomDomainRoot shopElement={<ShopCustomRoute>{wrap(<ShopPolicyPage kind="PrivacyPolicy" />)}</ShopCustomRoute>}>{wrap(<LegalPage kind="privacy" />)}</CustomDomainRoot> },
      { path: "terms", element: wrap(<LegalPage kind="terms" />) },
    ],
  },
  {
    element: wrap(<AuthShell />),
    errorElement: <RouteErrorPage />,
    children: [
      { path: "/register", element: wrap(<RegisterPage />) },
      { path: "/login", element: wrap(<LoginPage />) },
      { path: "/verify-email", element: wrap(<VerifyEmailPage />) },
      { path: "/forgot-password", element: wrap(<ForgotPasswordPage />) },
      { path: "/reset-password", element: wrap(<ResetPasswordPage />) },
      { path: "/activate-employee", element: wrap(<ActivateEmployeePage />) },
      { path: "/change-password", element: wrap(<ChangePasswordPage />) },
      // Google sign-in landings (backend callback redirects here; no
      // token or identity data in these URLs — see googleApi.ts).
      { path: "/google/complete", element: wrap(<GoogleCompletePage />) },
      { path: "/google/return", element: wrap(<GoogleReturnPage />) },
    ],
  },
  {
    element: <StorefrontShell />,
    errorElement: <RouteErrorPage />,
    children: [
      // Clean customer addresses (2027-01-02): free /{slug} +
      // /{slug}/menu|checkout|contact|order/{n}; own domain / +
      // /menu|checkout|contact|order/{n} (slug never repeated).
      // Reserved names are never a shop slug (ShopParamRoute).
      { path: "/:slug", element: <ShopParamRoute>{wrap(<StorefrontPage />)}</ShopParamRoute> },
      { path: "/:slug/menu", element: <ShopParamRoute>{wrap(<StorefrontPage />)}</ShopParamRoute> },
      { path: "/menu", element: <ShopCustomRoute>{wrap(<StorefrontPage />)}</ShopCustomRoute> },
      { path: "/:slug/checkout", element: <ShopParamRoute>{wrap(<CheckoutPage />)}</ShopParamRoute> },
      { path: "/checkout", element: <ShopCustomRoute>{wrap(<CheckoutPage />)}</ShopCustomRoute> },
      { path: "/:slug/order/:orderNumber", element: <ShopParamRoute>{wrap(<OrderStatusPage />)}</ShopParamRoute> },
      { path: "/order/:orderNumber", element: <ShopCustomRoute>{wrap(<OrderStatusPage />)}</ShopCustomRoute> },
      { path: "/:slug/contact", element: <ShopParamRoute>{wrap(<ShopContactPage />)}</ShopParamRoute> },
      { path: "/:slug/branches", element: <ShopParamRoute>{wrap(<ShopBranchesPage />)}</ShopParamRoute> },
      { path: "/branches", element: <ShopCustomRoute>{wrap(<ShopBranchesPage />)}</ShopCustomRoute> },
      { path: "/:slug/hours", element: <ShopParamRoute>{wrap(<ShopHoursPage />)}</ShopParamRoute> },
      { path: "/hours", element: <ShopCustomRoute>{wrap(<ShopHoursPage />)}</ShopCustomRoute> },
      { path: "/:slug/about", element: <ShopParamRoute>{wrap(<ShopAboutPage />)}</ShopParamRoute> },
      { path: "/about", element: <ShopCustomRoute>{wrap(<ShopAboutPage />)}</ShopCustomRoute> },
      { path: "/:slug/privacy", element: <ShopParamRoute>{wrap(<ShopPolicyPage kind="PrivacyPolicy" />)}</ShopParamRoute> },
      { path: "/:slug/ordering-terms", element: <ShopParamRoute>{wrap(<ShopPolicyPage kind="OrderingTerms" />)}</ShopParamRoute> },
      { path: "/ordering-terms", element: <ShopCustomRoute>{wrap(<ShopPolicyPage kind="OrderingTerms" />)}</ShopCustomRoute> },
      // No branch links: old branch addresses land on the tenant
      // address; the customer chooses the branch inside (gate).
      { path: "/:slug/b/:branchCode", element: <BranchLinkRedirect /> },
      { path: "/:slug/branches/:branchCode", element: <BranchLinkRedirect /> },
      // Old /s/{slug}/… → clean same page, query/order kept.
      { path: "/s/:slug", element: <LegacyShopRedirect /> },
      { path: "/s/:slug/*", element: <LegacyShopRedirect /> },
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
        <div className="min-h-screen bg-warm px-3 py-4 sm:px-4 sm:py-6">{wrap(<OnboardingPage />)}</div>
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
      { index: true, handle: { group: "Dashboard" }, element: wrap(<DashboardPage />) },
      { path: "orders", handle: { group: "Orders" }, element: wrap(<OrdersPage />) },
      { path: "orders/new", handle: { group: "Orders" }, element: wrap(<NewOrderPage />) },
      { path: "orders/:id", handle: { group: "Orders" }, element: wrap(<OrderDetailPage />) },
      { path: "orders/:id/receipt", handle: { group: "Orders" }, element: wrap(<ReceiptPage />) },
      { path: "kitchen", handle: { group: "Orders" }, element: wrap(<KitchenPage />) },
      { path: "delivery", handle: { group: "Orders" }, element: wrap(<DeliveryPage />) },
      { path: "notifications", handle: { group: "Orders" }, element: wrap(<NotificationsPage />) },
      { path: "tables", handle: { group: "Orders" }, element: wrap(<TablesPage />) },
      { path: "tables/sessions/:sessionId", handle: { group: "Orders" }, element: wrap(<SessionDetailPage />) },
      { path: "tables/:sessionId", handle: { group: "Orders" }, element: <TableSessionAlias /> },
      { path: "menu/products", handle: { group: "Menu" }, element: wrap(<ProductsPage />) },
      { path: "menu/products/new", handle: { group: "Menu" }, element: wrap(<ProductEditorPage />) },
      { path: "menu/products/:id", handle: { group: "Menu" }, element: wrap(<ProductEditorPage />) },
      { path: "menu/builder", handle: { group: "Menu" }, element: wrap(<MenuBuilderPage />) },
      { path: "menu/addons", handle: { group: "Menu" }, element: wrap(<AddonGroupsPage />) },
      { path: "menu/deals", handle: { group: "Menu" }, element: wrap(<DealsPage />) },
      { path: "menu/branch-prices", handle: { group: "Menu" }, element: wrap(<BranchPricingPage />) },
      { path: "menu/preview", handle: { group: "Menu" }, element: wrap(<PreviewPage />) },
      { path: "menu/import", handle: { group: "Menu" }, element: wrap(<ImportPage />) },
      { path: "customers", handle: { group: "Reports & customers" }, element: wrap(<CustomersPage />) },
      { path: "customers/:id", handle: { group: "Reports & customers" }, element: wrap(<CustomerDetailPage />) },
      { path: "reports", handle: { group: "Reports & customers" }, element: wrap(<ReportsPage />) },
      { path: "store", handle: { group: "Shop" }, element: wrap(<StoreWorkspacePage />) },
      { path: "store/details", handle: { group: "Shop" }, element: <StoreTabRedirect /> },
      { path: "store/tables-qr", handle: { group: "Shop" }, element: <StoreTabRedirect /> },
      { path: "store/orders-payments", handle: { group: "Shop" }, element: <StoreTabRedirect /> },
      { path: "store/online", handle: { group: "Shop" }, element: <StoreTabRedirect /> },
      { path: "store/storefront", handle: { group: "Shop" }, element: <StoreTabRedirect /> },
      { path: "store/domains", handle: { group: "Shop" }, element: <StoreTabRedirect /> },
      { path: "store/branches", handle: { group: "Shop" }, element: <StoreTabRedirect /> },
      { path: "store/branches/:branchId/:section?", handle: { group: "Shop" }, element: wrap(<BranchDetailPage />) },
      { path: "team", handle: { group: "Team" }, element: wrap(<TeamPage />) },
      { path: "subscription", handle: { group: "Plan & bills" }, element: wrap(<SubscriptionPage />) },
      { path: "settings", handle: { group: "Settings" }, element: wrap(<SettingsPage />) },
      { path: "*", element: <NotFoundPage home="/app" /> },
    ],
  },
  { path: "/platform/login", errorElement: <RouteErrorPage />, element: wrap(<PlatformLoginPage />) },
  {
    path: "/platform",
    errorElement: <RouteErrorPage />,
    element: wrap(<PlatformShell />),
    children: [
      // Admin IA: six sections; each renders its permission-true views
      // as tabs. Every old route below redirects to section + view.
      { index: true, element: wrap(<PlatformSectionPage />) },
      { path: "requests", element: wrap(<PlatformSectionPage />) },
      { path: "tenants", element: wrap(<PlatformSectionPage />) },
      { path: "tenants/:id", element: wrap(<PlatformTenantDetail />) },
      { path: "plans", element: wrap(<PlatformSectionPage />) },
      { path: "money", element: wrap(<PlatformSectionPage />) },
      { path: "access", element: wrap(<PlatformSectionPage />) },
      { path: "settings", element: wrap(<PlatformSectionPage />) },
      { path: "domains", element: <PlatformLegacyRedirect /> },
      { path: "features", element: <PlatformLegacyRedirect /> },
      { path: "subscriptions", element: <PlatformLegacyRedirect /> },
      { path: "payments", element: <PlatformLegacyRedirect /> },
      { path: "dues", element: <PlatformLegacyRedirect /> },
      { path: "instructions", element: <PlatformLegacyRedirect /> },
      { path: "members", element: <PlatformLegacyRedirect /> },
      { path: "users", element: <PlatformLegacyRedirect /> },
      { path: "audit", element: <PlatformLegacyRedirect /> },
      { path: "operations", element: <PlatformLegacyRedirect /> },
      { path: "feature-flags", element: <PlatformLegacyRedirect /> },
      { path: "erasure", element: <PlatformLegacyRedirect /> },
      { path: "*", element: <NotFoundPage home="/platform" /> },
    ],
  },
  { path: "/home", errorElement: <RouteErrorPage />, element: <Navigate to="/" replace /> },
  { path: "*", errorElement: <RouteErrorPage />, element: <NotFoundPage /> },
]);
// React Router v7: startTransition navigation and relative splat-path
// resolution (the v6 future flags this router opted into on 2026-12-15)
// are the defaults, so no future option is passed.
