import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { Activity, ArrowRight, Building2, CreditCard, Wallet } from "lucide-react";
import { PageHeader, ErrorState } from "@/components/shared";
import { Badge, Skeleton } from "@/components/ui/misc";
import { money } from "@/features/subscription/model";
import { duesTotalsByCurrency } from "./dues";
import { getOperationsHealth, listDues, listPendingPayments, listTenants } from "./api";
import { operationsSummary } from "./contract";
import { P, usePlatformAccess } from "./platformAccess";
import { Card } from "./shared";

/**
 * Platform overview, ordered as the admin's day: payments waiting for
 * review first, then dues to chase, then businesses, then health. Each
 * card (and its request) exists only when the role holds the permission
 * that screen's API enforces — a limited role never sees a misleading
 * zero from a refused request. Dues are paged in full before totalling
 * (P-15/P-21) — never a page-1 sum.
 */
export default function OverviewPage() {
  const { can } = usePlatformAccess();
  const canMoney = can(P.subscriptionsManage);
  const canTenants = can(P.tenantsPlatform);
  const canHealth = can(P.supportRead);
  const pending = useQuery({ queryKey: ["platform", "payments", "pending"], queryFn: listPendingPayments, enabled: canMoney });
  const dues = useQuery({ queryKey: ["platform", "payments", "due"], queryFn: listDues, enabled: canMoney });
  const tenants = useQuery({ queryKey: ["platform", "tenants", "count"], queryFn: () => listTenants({ pageSize: 1 }), enabled: canTenants });
  const health = useQuery({ queryKey: ["platform", "operations", "health"], queryFn: getOperationsHealth, enabled: canHealth });
  const duesTotal = duesTotalsByCurrency(dues.data?.items ?? []).map((t) => money(t.total, t.currency)).join(" + ") || money(0, "PKR");
  const summary = operationsSummary(health.data);
  const overdueCount = (dues.data?.items ?? []).filter((d) => d.isOverdue).length;
  // A failed load must never read as zero: error cards say so plainly.
  const stats = [
    canMoney && { label: "Payments waiting for review", hint: pending.isError ? "Could not load — open Payments to review to try again." : (pending.data?.totalCount ?? 0) > 0 ? "Review these first — verifying starts the paid period." : "Nothing waiting. New submissions appear here.", value: pending.isLoading ? null : pending.isError ? "—" : String(pending.data?.totalCount ?? 0), icon: CreditCard, to: "/platform/payments" },
    canMoney && { label: "Total dues outstanding", hint: dues.isError ? "Could not load — open Dues to chase to try again." : overdueCount > 0 ? `${overdueCount} invoice(s) overdue — chase on WhatsApp.` : "No overdue invoices.", value: dues.isLoading ? null : dues.isError ? "—" : duesTotal, icon: Wallet, to: "/platform/dues" },
    canTenants && { label: "Businesses (tenants)", hint: tenants.isError ? "Could not load — open Tenants to try again." : "Open one for support detail and actions.", value: tenants.isLoading ? null : tenants.isError ? "—" : String(tenants.data?.totalCount ?? 0), icon: Building2, to: "/platform/tenants" },
  ].filter(Boolean) as { label: string; hint: string; value: string | null; icon: typeof CreditCard; to: string }[];
  return (
    <div className="platform-overview">
      <PageHeader title="Platform overview" subtitle="The work that needs attention across Dastarkhwan." />
      {canMoney && (pending.data?.totalCount ?? 0) > 0 ? (
        <Link to="/platform/payments" className="platform-priority" aria-label={`${pending.data?.totalCount} payments need review`}>
          <span>
            <span className="platform-priority-label"><CreditCard className="h-4 w-4" aria-hidden /> Payments to review</span>
            <h2>{pending.data?.totalCount} payment submission{pending.data?.totalCount === 1 ? "" : "s"} need a decision</h2>
            <p>Check the reference and proof before marking any payment as received.</p>
          </span>
          <ArrowRight className="h-5 w-5 shrink-0" aria-hidden />
        </Link>
      ) : null}
      {stats.length === 0 && !canHealth ? (
        <div className="mb-4 rounded-card border border-dashed border-strong/50 bg-surface p-4 text-center">
          <p className="text-base text-ink">Your role has no daily screens yet.</p>
          <p className="mt-1 text-sm text-muted">Ask a platform administrator to give your role the permissions for your work.</p>
        </div>
      ) : null}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        {stats.map(({ label, hint, value, icon: Icon, to }) => (
          <Link key={label} to={to} className="rounded-card border border-line bg-surface p-4 hover:bg-brand-soft/40">
            <div className="mb-2 flex items-center gap-2 text-muted">
              <Icon className="h-5 w-5" aria-hidden /><span className="text-sm font-medium">{label}</span>
            </div>
            {value === null ? <Skeleton className="h-8 w-20" /> : <p className="text-2xl font-semibold text-ink">{value}</p>}
            <p className="mt-1 text-sm text-muted">{hint}</p>
          </Link>
        ))}
      </div>
      {canHealth ? (
      <div className="mt-4">
        <Card title="System health" action={<Activity className="h-5 w-5 text-muted" aria-hidden />}>
          {health.isLoading ? (
            <Skeleton className="h-6 w-40" />
          ) : health.isError ? (
            <ErrorState message="Health check could not be loaded." onRetry={() => void health.refetch()} />
          ) : (
            <p className="flex flex-wrap items-center gap-2 text-base text-ink">
              <Badge tone={summary.tone}>{summary.label}</Badge>
              <span className="text-sm text-muted">{summary.pending} waiting · {summary.failed} failed background message(s)</span>
              <Link to="/platform/operations" className="text-sm font-medium text-brand underline">Details</Link>
            </p>
          )}
        </Card>
      </div>
      ) : null}
    </div>
  );
}
