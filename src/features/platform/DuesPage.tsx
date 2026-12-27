import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { MessageCircle, Search } from "lucide-react";
import { EmptyState, ErrorState, PageHeader } from "@/components/shared";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge, Skeleton } from "@/components/ui/misc";
import { formatDate } from "@/lib/format";
import { money } from "@/features/subscription/model";
import { listDues } from "./api";
import { duePurposeLabel, duesTotalsByCurrency, duesWhatsAppUrl } from "./dues";
import { Pager, TableShell, TenantCell, tdCls, thCls } from "./shared";

/** Outstanding dues (all pages — P-15). WhatsApp reminder is a manual send
 *  by the admin personally; nothing is sent automatically. */
export default function DuesPage() {
  const query = useQuery({ queryKey: ["platform", "payments", "due"], queryFn: listDues });
  const [search, setSearch] = useState("");
  const [overdueOnly, setOverdueOnly] = useState(false);
  const all = query.data?.items ?? [];
  const needle = search.trim().toLowerCase();
  const items = all.filter((d) => {
    if (overdueOnly && !d.isOverdue) return false;
    if (!needle) return true;
    return (
      (d.tenantName ?? "").toLowerCase().includes(needle) ||
      (d.invoiceNumber ?? "").toLowerCase().includes(needle)
    );
  });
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
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative min-w-0 flex-1 basis-[200px]">
          <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden />
          <Input
            aria-label="Search dues"
            placeholder="Search by business or invoice number"
            className="ps-9"
            value={search}
            onChange={(e) => { setSearch(e.target.value); setPage(1); }}
          />
        </div>
        <label className="flex min-h-touch cursor-pointer items-center gap-2 text-sm text-ink lg:min-h-[38px]">
          <input
            type="checkbox"
            className="h-4 w-4 shrink-0"
            checked={overdueOnly}
            onChange={(e) => { setOverdueOnly(e.target.checked); setPage(1); }}
          />
          Overdue only
        </label>
      </div>
      {query.isLoading ? (
        <Skeleton className="h-24 w-full" />
      ) : query.isError ? (
        <ErrorState message="Dues could not be loaded." onRetry={() => void query.refetch()} />
      ) : items.length === 0 ? (
        <EmptyState
          kind={all.length === 0 ? "waiting" : "filtered"}
          title={all.length === 0 ? "No dues" : "No matching dues"}
          body={all.length === 0 ? "Every tenant is paid up. New dues will appear here when a bill is owed." : "Clear the search or overdue filter to see every due."}
          action={all.length === 0 ? undefined : <Button variant="outline" onClick={() => { setSearch(""); setOverdueOnly(false); setPage(1); }}>Clear filters</Button>}
        />
      ) : (
        <>
        {/* Mobile stacked cards (<768px) — desktop table below is unchanged. */}
        <ul className="space-y-3 md:hidden">
          {pageItems.map((d) => {
            const wa = duesWhatsAppUrl(d as unknown as Record<string, unknown>);
            return (
              <li key={d.invoiceId} className="rounded-card border border-line bg-surface p-3.5 shadow-card">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 font-semibold text-ink">
                    <TenantCell tenantId={d.tenantId} tenantName={d.tenantName} />
                  </div>
                  {d.isOverdue ? <Badge tone="danger">{d.daysOverdue}d overdue</Badge> : <Badge tone="neutral">Not due yet</Badge>}
                </div>
                <dl className="mt-2.5 space-y-1.5 border-t border-line/60 pt-2.5 text-sm">
                  <div className="flex flex-wrap justify-between gap-x-3">
                    <dt className="text-muted">Invoice</dt>
                    <dd className="text-end font-mono text-xs text-ink">
                      {d.invoiceNumber}
                      <span className="block font-sans text-muted">{duePurposeLabel(d.purpose)} · sent {formatDate(d.issuedAtUtc)}</span>
                    </dd>
                  </div>
                  <div className="flex flex-wrap justify-between gap-x-3">
                    <dt className="text-muted">Amount due</dt>
                    <dd className="font-semibold text-ink">
                      {money(d.amountDue, d.currency)}
                      {d.paid > 0 ? <span className="ms-1 font-normal text-xs text-muted">of {money(d.total, d.currency)}</span> : null}
                    </dd>
                  </div>
                  <div className="flex flex-wrap justify-between gap-x-3">
                    <dt className="text-muted">Due date</dt>
                    <dd className="text-ink">{formatDate(d.dueAtUtc)}</dd>
                  </div>
                </dl>
                <div className="mt-3 flex flex-col gap-2 border-t border-line/60 pt-2.5">
                  {wa ? (
                    <Button variant="accent" className="w-full" onClick={() => window.open(wa, "_blank", "noopener,noreferrer")}>
                      <MessageCircle className="h-4 w-4" aria-hidden /> Send reminder on WhatsApp
                    </Button>
                  ) : null}
                  <Link to={`/platform/tenants/${d.tenantId}?tab=billing`} className="block">
                    <Button variant="outline" className="w-full">Record cash / billing</Button>
                  </Link>
                </div>
              </li>
            );
          })}
        </ul>
        <TableShell className="hidden md:block" minWidthClassName="min-w-[680px]">
          <thead>
            <tr className="border-b border-line">
              <th className={thCls}>Tenant</th><th className={thCls}>Invoice</th><th className={thCls}>Amount due</th>
              <th className={thCls}>Due date</th><th className={thCls}>Overdue</th><th className={thCls}>Actions</th>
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
                    <div className="flex flex-wrap gap-2">
                      {wa ? (
                        <Button size="sm" variant="accent" onClick={() => window.open(wa, "_blank", "noopener,noreferrer")}>
                          <MessageCircle className="h-4 w-4" aria-hidden /> Send reminder on WhatsApp
                        </Button>
                      ) : null}
                      <Link to={`/platform/tenants/${d.tenantId}?tab=billing`}>
                        <Button size="sm" variant="outline">Record cash / billing</Button>
                      </Link>
                    </div>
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
