import { lazy, Suspense, type ComponentType } from "react";
import { Navigate, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { ScopeLabel } from "@/components/shared";
import { SkeletonPage } from "@/components/ui/misc";
import { TabPanel, Tabs } from "@/components/ui/tabs";
import { Banknote, Building2, Globe, History, Layers, LayoutDashboard, ListChecks, Percent, Receipt, ShieldAlert, ToggleLeft, Users, Wallet, type LucideIcon } from "lucide-react";

/** Approved icons (owner 2026-12-30), one meaning one icon. */
const VIEW_ICONS: Record<string, LucideIcon> = {
  overview: LayoutDashboard, operations: History, tenants: Building2,
  domains: Globe, plans: Layers, features: ListChecks,
  payments: Banknote, dues: Receipt, subscriptions: Wallet,
  commission: Percent, members: Users, users: Users, activity: History,
  instructions: Wallet, "feature-flags": ToggleLeft, erasure: ShieldAlert,
};
const VIEW_SHORT: Record<string, string> = {
  overview: "Needs you", operations: "Health", tenants: "Tenants",
  payments: "Payments", dues: "Dues", subscriptions: "Plans",
  members: "Staff", instructions: "Pay ways", "feature-flags": "Flags",
  erasure: "Danger",
};
import {
  platformSectionFor,
  platformViewUrl,
  usePlatformAccess,
  visibleViews,
} from "./platformAccess";

/**
 * One platform section (Overview / Tenants / Plans / Money / Platform
 * access / Settings): permission-true views as shared Tabs over the
 * existing pages — no page was rewritten or dropped, the old routes
 * redirect here (router). The active view lives in ?view= so it can be
 * deep-linked and Back restores it; other params (tenant-list search,
 * audit tab…) are preserved across view switches.
 */
const VIEWS: Record<string, ComponentType> = {
  overview: lazy(() => import("./OverviewPage")),
  operations: lazy(() => import("./OperationsPage")),
  tenants: lazy(() => import("./TenantsPage")),
  domains: lazy(() => import("./DomainsPage")),
  plans: lazy(() => import("./PlansPage")),
  features: lazy(() => import("./FeaturesPage")),
  payments: lazy(() => import("./PaymentsPage")),
  dues: lazy(() => import("./DuesPage")),
  subscriptions: lazy(() => import("./SubscriptionsPage")),
  commission: lazy(() => import("./CommissionPage")),
  members: lazy(() => import("./MembersPage")),
  users: lazy(() => import("./UsersPage")),
  activity: lazy(() => import("./AuditPage")),
  instructions: lazy(() => import("./InstructionsPage")),
  "feature-flags": lazy(() => import("./FeatureFlagsPage")),
  erasure: lazy(() => import("./ErasurePage")),
};

export default function PlatformSectionPage() {
  const location = useLocation();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const { can } = usePlatformAccess();
  const section = platformSectionFor(location.pathname);
  if (!section) return <Navigate to="/platform" replace />;
  const views = visibleViews(section, can);
  if (views.length === 0) return <Navigate to="/platform" replace />;
  const requested = params.get("view");
  const active = views.find((v) => v.key === requested) ?? views[0]!;
  // Unknown or not-permitted ?view=: land on the first view this person
  // may open, keeping other params — never a dead end or a hidden view.
  if (requested && requested !== active.key) {
    const next = new URLSearchParams(params);
    if (active.key === section.views[0]!.key) next.delete("view");
    else next.set("view", active.key);
    const qs = next.toString();
    return <Navigate to={qs ? `${section.to}?${qs}` : section.to} replace />;
  }
  const Active = VIEWS[active.key]!;
  const goTo = (key: string) => {
    const next = new URLSearchParams(params);
    if (key === section.views[0]!.key) next.delete("view");
    else next.set("view", key);
    const qs = next.toString();
    navigate(qs ? `${section.to}?${qs}` : platformViewUrl(section, key));
  };
  return (
    <div>
      <ScopeLabel>Platform · all businesses</ScopeLabel>
      {views.length > 1 ? (
        <Tabs
          idPrefix={`platform-${section.key}`}
          label={`${section.label} views`}
          variant="app"
          className="mb-4"
          items={views.map((v) => ({ value: v.key, label: v.label, icon: VIEW_ICONS[v.key], shortLabel: VIEW_SHORT[v.key] }))}
          value={active.key}
          onChange={goTo}
        />
      ) : null}
      {section.key === "money" ? (
        <p className="mb-4 text-sm text-muted" role="note">
          Verify or reject submitted transfers in Payment verification; fix orders waiting for a commission rate in Commission. To assign a plan, record cash,
          or make money corrections for one business, open that business&apos;s Subscription tab.
        </p>
      ) : null}
      <TabPanel idPrefix={`platform-${section.key}`} value={active.key}>
        <Suspense fallback={<SkeletonPage />}>
          <Active />
        </Suspense>
      </TabPanel>
    </div>
  );
}
