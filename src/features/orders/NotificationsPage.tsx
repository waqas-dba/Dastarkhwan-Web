import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { BellRing, CheckCheck, OctagonX } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SkeletonPage } from "@/components/ui/misc";
import { PageHeader, ErrorState, EmptyState, problemMessage } from "@/components/shared";
import { formatDateTime, pkr } from "@/lib/format";
import { enumName } from "@/lib/utils";
import { ORDER_CHANNEL, ORDER_TYPE } from "@/lib/enums";
import { ordersApi } from "./api";

const PAGE_SIZE = 50;

/** Order-alert inbox (new orders + cancellations). The backend stores facts
 *  (kind, order, total) — the words are rendered here. Read state is
 *  per-user on the server. Paged: older alerts stay reachable, and
 *  "Mark all as seen" walks every page, not just the first (M13). */
export default function NotificationsPage() {
  const queryClient = useQueryClient();
  const [page, setPage] = useState(1);
  const [marking, setMarking] = useState(false);
  const list = useQuery({
    queryKey: ["orders", "notifications", page],
    queryFn: () => ordersApi.notifications(page),
  });

  const markAll = async () => {
    setMarking(true);
    try {
      let p = 1;
      for (;;) {
        const data = await ordersApi.notifications(p);
        const unread = data.items.filter((n) => !n.isRead);
        await Promise.all(unread.map((n) => ordersApi.markRead(n.id).catch(() => undefined)));
        if (p * PAGE_SIZE >= data.totalCount || data.items.length === 0) break;
        p += 1;
      }
      await queryClient.invalidateQueries({ queryKey: ["orders", "notifications"] });
    } finally {
      setMarking(false);
    }
  };

  if (list.isLoading) return <SkeletonPage />;
  if (list.isError) return <ErrorState message={problemMessage(list.error)} onRetry={() => void list.refetch()} />;
  const items = list.data?.items ?? [];
  const total = list.data?.totalCount ?? 0;

  return (
    <div>
      <PageHeader
        title="Order alerts"
        subtitle="Orders that arrived and orders that were cancelled."
        action={
          <Button variant="outline" className="min-h-touchlg" disabled={marking} onClick={() => void markAll()}>
            <CheckCheck className="h-5 w-5" aria-hidden /> {marking ? "Marking…" : "Mark all as seen"}
          </Button>
        }
      />
      {items.length === 0 ? (
        <EmptyState title="Nothing new" body="When a new order arrives, it will show here." />
      ) : (
        <ul className="space-y-2">
          {items.map((n) => {
            const isCancel = Number(n.kind) === 1;
            return (
              <li key={n.id}>
                <Link
                  to={`/app/orders/${n.orderId}`}
                  onClick={() => void ordersApi.markRead(n.id).catch(() => undefined)}
                  className={`flex min-h-touchxl items-start gap-3 rounded-card border p-4 ${n.isRead ? "border-line bg-surface" : "border-2 border-brand bg-brand-soft/60"}`}
                >
                  {isCancel ? (
                    <OctagonX className="mt-0.5 h-7 w-7 shrink-0 text-danger" aria-hidden />
                  ) : (
                    <BellRing className="mt-0.5 h-7 w-7 shrink-0 text-brand" aria-hidden />
                  )}
                  <span className="flex-1">
                    <span className="block text-base font-semibold">
                      {isCancel ? `Order ${n.orderNumber} was cancelled` : `New order ${n.orderNumber} — ${pkr(n.total)}`}
                    </span>
                    {n.isPossibleDuplicate ? (
                      <span className="block text-base font-medium text-warning">Maybe a repeat order — please check</span>
                    ) : null}
                    <span className="text-base text-muted">
                      {formatDateTime(n.createdAtUtc)}
                      {n.channel != null ? ` · ${enumName(n.channel, ORDER_CHANNEL)}` : ""}
                      {n.orderType != null ? ` · ${enumName(n.orderType, ORDER_TYPE)}` : ""}
                      {n.isRead ? "" : " · Not seen yet"}
                    </span>
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
      {total > PAGE_SIZE ? (
        <div className="mt-4 flex items-center justify-between">
          <Button variant="outline" className="min-h-touchlg" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>Previous</Button>
          <span className="text-base text-muted">Page {page} of {Math.ceil(total / PAGE_SIZE)}</span>
          <Button variant="outline" className="min-h-touchlg" disabled={page * PAGE_SIZE >= total} onClick={() => setPage((p) => p + 1)}>Next</Button>
        </div>
      ) : null}
    </div>
  );
}
