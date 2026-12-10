import { useQuery } from "@tanstack/react-query";
import { MessageCircle } from "lucide-react";
import { EmptyState, ErrorState, PageHeader } from "@/components/shared";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/misc";
import { formatDate, pkr } from "@/lib/format";
import { listDues } from "./api";
import { duesWhatsAppUrl } from "./dues";
import { TableShell, num, pick, str, tdCls, thCls } from "./shared";

/** Outstanding dues. When the backend supplies a WhatsApp share link, the
 *  admin presses it personally — reminders are manual sends by design
 *  (no automated WhatsApp sending exists). */
export default function DuesPage() {
  const query = useQuery({ queryKey: ["platform", "payments", "due"], queryFn: listDues });
  const items = query.data?.items ?? [];
  const total = items.reduce((sum, d) => sum + num(pick(d, "amountDue", "amount", "totalDue")), 0);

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
              <th className={thCls}>Tenant</th>
              <th className={thCls}>Amount due</th>
              <th className={thCls}>Due date</th>
              <th className={thCls}>Days overdue</th>
              <th className={thCls}>Remind</th>
            </tr>
          </thead>
          <tbody>
            {items.map((d, i) => {
              const wa = duesWhatsAppUrl(d as Record<string, unknown>);
              return (
                <tr key={`${str(pick(d, "tenantId", "invoiceId"))}-${i}`} className="border-b border-line/60 last:border-0">
                  <td className={`${tdCls} font-medium`}>{str(pick(d, "tenantName", "tenant", "name"))}</td>
                  <td className={tdCls}>{pkr(num(pick(d, "amountDue", "amount", "totalDue")))}</td>
                  <td className={tdCls}>
                    {formatDate(str(pick(d, "dueAtUtc", "dueDateUtc", "dueDate")) === "—" ? undefined : String(pick(d, "dueAtUtc", "dueDateUtc", "dueDate")))}
                  </td>
                  <td className={tdCls}>{str(pick(d, "daysOverdue", "overdueDays"))}</td>
                  <td className={tdCls}>
                    {wa ? (
                      <Button
                        size="sm"
                        variant="accent"
                        onClick={() => window.open(wa, "_blank", "noopener,noreferrer")}
                      >
                        <MessageCircle className="h-4 w-4" aria-hidden /> Send reminder on WhatsApp
                      </Button>
                    ) : (
                      <span className="text-muted">—</span>
                    )}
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
