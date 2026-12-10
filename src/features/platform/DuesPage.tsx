import { useQuery } from "@tanstack/react-query";
import { MessageCircle } from "lucide-react";
import { EmptyState, ErrorState, PageHeader } from "@/components/shared";
import { Button } from "@/components/ui/button";
import { Badge, Skeleton } from "@/components/ui/misc";
import { formatDate, pkr } from "@/lib/format";
import { listDues } from "./api";
import { duesWhatsAppUrl } from "./dues";
import { TableShell, TenantCell, tdCls, thCls, useTenantNames } from "./shared";

/** Outstanding dues (all pages — P-15). WhatsApp reminder is a manual send
 *  by the admin personally; nothing is sent automatically. */
export default function DuesPage() {
  const query = useQuery({ queryKey: ["platform", "payments", "due"], queryFn: listDues });
  const names = useTenantNames();
  const items = query.data?.items ?? [];
  const total = items.reduce((sum, d) => sum + d.amountDue, 0);
  return (
    <div className="space-y-4">
      <PageHeader
        title="Dues"
        subtitle={items.length > 0 ? `${items.length} open due(s) — ${pkr(total)} outstanding in total.` : "Who owes what, and since when."}
      />
      {query.isLoading ? (
        <Skeleton className="h-24 w-full" />
      ) : query.isError ? (
        <ErrorState message="Dues could not be loaded." onRetry={() => void query.refetch()} />
      ) : items.length === 0 ? (
        <EmptyState title="No dues" body="Every tenant is paid up." />
      ) : (
        <TableShell>
          <thead>
            <tr className="border-b border-line">
              <th className={thCls}>Tenant</th><th className={thCls}>Invoice</th><th className={thCls}>Amount due</th>
              <th className={thCls}>Due date</th><th className={thCls}>Overdue</th><th className={thCls}>Remind</th>
            </tr>
          </thead>
          <tbody>
            {items.map((d) => {
              const wa = duesWhatsAppUrl(d as unknown as Record<string, unknown>);
              return (
                <tr key={d.invoiceId} className="border-b border-line/60 last:border-0">
                  <td className={tdCls}><TenantCell tenantId={d.tenantId} names={names} /></td>
                  <td className={tdCls}><span className="font-mono text-xs">{d.invoiceNumber}</span><span className="block text-xs text-muted">{d.purpose}</span></td>
                  <td className={tdCls}>{pkr(d.amountDue)} <span className="text-muted">{d.currency}</span>
                    {d.paid > 0 ? <span className="block text-xs text-muted">of {pkr(d.total)} ({pkr(d.paid)} paid)</span> : null}</td>
                  <td className={tdCls}>{formatDate(d.dueAtUtc)}</td>
                  <td className={tdCls}>{d.isOverdue ? <Badge tone="danger">{d.daysOverdue} day{d.daysOverdue === 1 ? "" : "s"}</Badge> : "Not yet"}</td>
                  <td className={tdCls}>
                    {wa ? (
                      <Button size="sm" variant="accent" onClick={() => window.open(wa, "_blank", "noopener,noreferrer")}>
                        <MessageCircle className="h-4 w-4" aria-hidden /> Send reminder on WhatsApp
                      </Button>
                    ) : <span className="text-muted">—</span>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </TableShell>
      )}
    </div>
  );
}
