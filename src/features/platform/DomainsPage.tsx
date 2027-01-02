import { useState } from "react";
import { ErrorState, ListCard, PageHeader, Pager, TableShell, tdCls, thCls } from "@/components/shared";
import { useQuery } from "@tanstack/react-query";
import { Globe, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge, Skeleton } from "@/components/ui/misc";
import { formatDate } from "@/lib/format";
import { listAllPlatformDomains } from "./api";
import { domainStatusView } from "./contract";
import { TenantCell } from "./shared";

/** Platform oversight of tenant custom domains — read-only. tenantName rides
 *  the DTO (G-1) with shortId fallback; status is NUMERIC (P-14). */
export default function PlatformDomainsPage() {
  // B8: the endpoint is paged now; page through ALL of it so search
  // covers every domain, then page the display.
  const domains = useQuery({ queryKey: ["platform", "domains"], queryFn: () => listAllPlatformDomains() });
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const all = domains.data?.items ?? [];
  const q = search.trim().toLowerCase();
  const filtered = q
    ? all.filter(
        (d) =>
          d.host.toLowerCase().includes(q)
          || d.storeSlug.toLowerCase().includes(q)
          || (d.tenantName ?? "").toLowerCase().includes(q),
      )
    : all;
  const PAGE = 50;
  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE));
  const safePage = Math.min(page, pageCount);
  const items = filtered.slice((safePage - 1) * PAGE, safePage * PAGE);
  return (
    <div>
      <PageHeader icon={<Globe />} title="Domains" subtitle="Own web addresses businesses have connected to their shops. Read-only — businesses manage these themselves." />
      {all.length > 0 ? (
        <div className="relative mb-4">
          <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden />
          <Input aria-label="Search domains" placeholder="Search by web address or shop link name" className="ps-9"
            value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} />
        </div>
      ) : null}
      {domains.isLoading ? (
        <div className="space-y-3" role="status" aria-label="Loading">
          <Skeleton className="h-10 w-full" /><Skeleton className="h-10 w-full" /><Skeleton className="h-10 w-full" />
        </div>
      ) : domains.isError ? (
        <ErrorState message="Could not load domains." onRetry={() => void domains.refetch()} />
      ) : items.length === 0 ? (
        <div className="rounded-card border border-dashed border-strong/50 bg-surface p-4 text-center">
          <Globe className="mx-auto mb-2 h-8 w-8 text-muted" aria-hidden />
          <p className="text-base text-ink">{all.length === 0 ? "No custom domains yet." : "No domains match your search."}</p>
          <p className="mt-1 text-sm text-muted">
            {all.length === 0
              ? "When a business connects its own address, it will appear here."
              : `No web address matches “${search.trim()}”. Nothing was removed — clear the search to see every address.`}
          </p>
          {all.length > 0 ? (
            <Button variant="outline" className="mt-3" onClick={() => { setSearch(""); setPage(1); }}>
              Clear search
            </Button>
          ) : null}
        </div>
      ) : (
        <>
        <ul className="space-y-2 md:hidden">
          {items.map((d) => {
            const view = domainStatusView(d.status);
            return (
              <ListCard key={d.id} as="li" divide={false} className="p-3">
                <p className="font-medium"><bdi>{d.host}</bdi>{d.isPrimary ? <span className="ms-2 text-xs font-semibold text-brand-deep">Main</span> : null}</p>
                <p className="text-sm text-muted">{d.storeSlug}</p>
                <p className="text-sm"><TenantCell tenantId={d.tenantId} tenantName={d.tenantName} tab="business" /></p>
                <p className="mt-1 flex flex-wrap items-center gap-2"><Badge tone={view.tone}>{view.label}</Badge><span className="text-xs text-muted">Added {formatDate(d.createdAtUtc)}{d.verifiedAtUtc ? " · Verified " + formatDate(d.verifiedAtUtc) : ""}</span></p>
              </ListCard>
            );
          })}
        </ul>
        <TableShell className="hidden md:block">
          <thead><tr className="border-b border-line">
            <th className={thCls}>Web address</th><th className={thCls}>Store</th><th className={thCls}>Tenant</th>
            <th className={thCls}>Status</th><th className={thCls}>Added</th>
          </tr></thead>
          <tbody>
            {items.map((d) => {
              const view = domainStatusView(d.status);
              return (
                <tr key={d.id} className="border-b border-line/60">
                  <td className={`${tdCls} font-medium`}>
                    <bdi>{d.host}</bdi>
                    {d.isPrimary ? <span className="ms-2 text-xs font-semibold text-brand-deep">Main</span> : null}
                  </td>
                  <td className={tdCls}>{d.storeSlug}</td>
                  <td className={tdCls}><TenantCell tenantId={d.tenantId} tenantName={d.tenantName} tab="business" /></td>
                  <td className={tdCls}><Badge tone={view.tone}>{view.label}</Badge>
                    {d.verifiedAtUtc ? <span className="block text-xs text-muted">Verified {formatDate(d.verifiedAtUtc)}</span> : null}</td>
                  <td className={tdCls}>{formatDate(d.createdAtUtc)}</td>
                </tr>
              );
            })}
          </tbody>
        </TableShell>
        </>
      )}
      {!domains.isLoading && !domains.isError ? (
        <div className="mt-3">
          <Pager page={safePage} pageSize={PAGE} totalCount={filtered.length} onPage={setPage} noun="domains" />
          <p className="mt-1 text-xs text-muted">
            "Verified" alone does not mean the address is serving the shop — it must also be the
            main address on an entitled, active, public shop.
          </p>
        </div>
      ) : null}
    </div>
  );
}
