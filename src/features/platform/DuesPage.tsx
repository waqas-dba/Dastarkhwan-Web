import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { MessageCircle } from "lucide-react";
import { EmptyState, ErrorState, PageHeader } from "@/components/shared";
import { Button } from "@/components/ui/button";
import { Badge, Skeleton } from "@/components/ui/misc";
import { formatDate } from "@/lib/format";
import { money } from "@/features/subscription/model";
import { listDues } from "./api";
import { duePurposeLabel, duesTotalsByCurrency, duesWhatsAppUrl } from "./dues";
import { Pager, TableShell, TenantCell, tdCls, thCls } from "./shared";
import { ShowMeHow } from "@/features/tutorials/Tutorials";

/** Outstanding dues (all pages — P-15). WhatsApp reminder is a manual send
 *  by the admin personally; nothing is sent automatically. */
export default function DuesPage() {
  const query = useQuery({ queryKey: ["platform", "payments", "due"], queryFn: listDues });
  const items = query.data?.items ?? [];
  const [page, setPage] = useState(1);
  const PAGE_SIZE = 50;
  const pageItems = items.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const totals = duesTotalsByCurrency(items).map((t) => money(t.total, t.currency)).join(" + ");
  return (
    <div className="space-y-4">
      <PageHeader
        title="Dues to chase"
        subtitle={items.length > 0 ? `${items.length} open due(s) — ${totals} outstanding in total. A due date is 14 days after the bill was sent; the shop's grace deadline can differ.` : "Who owes what, and since when."}
      />
      <ShowMeHow section="platform-dues" />
      {query.isLoading ? (
        <Skeleton className="h-24 w-full" />
      ) : query.isError ? (
        <ErrorState message="Dues could not be loaded." onRetry={() => void query.refetch()} />
      ) : items.length === 0 ? (
        <EmptyState title="No dues" body="Every tenant is paid up." />
      ) : (
        <>
        <TableShell>
          <thead>
            <tr className="border-b border-line">
              <th className={thCls}>Tenant</th><th className={thCls}>Invoice</th><th className={thCls}>Amount due</th>
              <th className={thCls}>Due date</th><th className={thCls}>Overdue</th><th className={thCls}>Remind</th>
            </tr>
          </thead>
          <tbody>
            {pageItems.map((d) => {
              const wa = duesWhatsAppUrl(d as unknown as Record<string, unknown>);
              return (
                <tr key={d.invoiceId} className="border-b border-line/60 last:border-0">
                  <td className={tdCls}><TenantCell tenantId={d.tenantId} tenantName={d.tenantName} /></td>
                  <td className={tdCls}><span className="font-mono text-xs">{d.invoiceNumber}</span><span className="block text-xs text-muted">{duePurposeLabel(d.purpose)} · sent {formatDate(d.issuedAtUtc)}</span></td>
                  <td className={tdCls}>{money(d.amountDue, d.currency)}
                    {d.paid > 0 ? <span className="block text-xs text-muted">of {money(d.total, d.currency)} ({money(d.paid, d.currency)} paid)</span> : null}</td>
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
        <Pager page={page} pageSize={PAGE_SIZE} totalCount={items.length} onPage={setPage} noun="open dues" />
        </>
      )}
    </div>
  );
}
