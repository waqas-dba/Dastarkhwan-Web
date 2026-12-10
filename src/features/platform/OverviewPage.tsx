import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { Activity, Building2, CreditCard, Wallet } from "lucide-react";
import { PageHeader, ErrorState } from "@/components/shared";
import { Skeleton } from "@/components/ui/misc";
import { pkr } from "@/lib/format";
import { getOperationsHealth, listDues, listPendingPayments, listTenants } from "./api";
import { Card, num, pick, str } from "./shared";

/** Platform overview: only numbers the APIs actually return — tenant count,
 *  pending payment reviews, dues total, and the operations health summary. */
export default function OverviewPage() {
  const tenants = useQuery({ queryKey: ["platform", "tenants"], queryFn: listTenants });
  const pending = useQuery({ queryKey: ["platform", "payments", "pending"], queryFn: listPendingPayments });
  const dues = useQuery({ queryKey: ["platform", "payments", "due"], queryFn: listDues });
  const health = useQuery({ queryKey: ["platform", "operations", "health"], queryFn: getOperationsHealth });

  const duesTotal = (dues.data?.items ?? []).reduce(
    (sum, d) => sum + num(pick(d, "amountDue", "amount", "totalDue")),
    0,
  );
  const healthStatus = str(pick(health.data, "status", "overallStatus", "state"));

  const stats = [
    {
      label: "Businesses (tenants)",
      value: tenants.isLoading ? null : String(tenants.data?.totalCount ?? 0),
      icon: Building2,
      to: "/platform/tenants",
    },
    {
      label: "Payments waiting for review",
      value: pending.isLoading ? null : String(pending.data?.totalCount ?? 0),
      icon: CreditCard,
      to: "/platform/payments",
    },
    {
      label: "Total dues outstanding",
      value: dues.isLoading ? null : pkr(duesTotal),
      icon: Wallet,
      to: "/platform/dues",
    },
  ];

  return (
    <div>
      <PageHeader title="Overview" subtitle="The whole platform at a glance." />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        {stats.map(({ label, value, icon: Icon, to }) => (
          <Link key={label} to={to} className="rounded-xl border border-line bg-surface p-4 hover:bg-brand-soft/40">
            <div className="mb-2 flex items-center gap-2 text-muted">
              <Icon className="h-5 w-5" aria-hidden />
              <span className="text-sm font-medium">{label}</span>
            </div>
            {value === null ? <Skeleton className="h-8 w-20" /> : <p className="text-2xl font-semibold text-ink">{value}</p>}
          </Link>
        ))}
      </div>

      <div className="mt-4">
        <Card title="System health" action={<Activity className="h-5 w-5 text-muted" aria-hidden />}>
          {health.isLoading ? (
            <Skeleton className="h-6 w-40" />
          ) : health.isError ? (
            <ErrorState message="Health check could not be loaded." onRetry={() => void health.refetch()} />
          ) : (
            <p className="text-base text-ink">
              Overall status: <span className="font-semibold">{healthStatus}</span>
            </p>
          )}
        </Card>
      </div>
    </div>
  );
}
