import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { BellRing, CheckCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SkeletonPage } from "@/components/ui/misc";
import { PageHeader, ErrorState, EmptyState, problemMessage } from "@/components/shared";
import { formatDateTime, pkr } from "@/lib/format";
import { ordersApi } from "./api";

/** New-order inbox. The backend stores facts (kind, order, total) — the words
 *  are rendered here, in the reader's language, by design. Read state is
 *  per-user on the server. */
export default function NotificationsPage() {
  const queryClient = useQueryClient();
  const list = useQuery({ queryKey: ["orders", "notifications"], queryFn: ordersApi.notifications });

  const markAll = async () => {
    const unread = (list.data?.items ?? []).filter((n) => !n.isRead);
    await Promise.all(unread.map((n) => ordersApi.markRead(n.id).catch(() => undefined)));
    await queryClient.invalidateQueries({ queryKey: ["orders", "notifications"] });
    await queryClient.invalidateQueries({ queryKey: ["orders", "notifications", "unread"] });
  };

  if (list.isLoading) return <SkeletonPage />;
  if (list.isError) return <ErrorState message={problemMessage(list.error)} onRetry={() => void list.refetch()} />;
  const items = list.data?.items ?? [];

  return (
    <div>
      <PageHeader
        title="New orders"
        subtitle="Orders that arrived and orders that were cancelled."
        action={
          <Button variant="outline" onClick={() => void markAll()}>
            <CheckCheck className="h-5 w-5" aria-hidden /> Mark all as seen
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
                  className={`flex items-start gap-3 rounded-xl border p-4 ${n.isRead ? "border-line bg-surface" : "border-brand bg-brand-soft/60"}`}
                >
                  <BellRing className={`mt-0.5 h-6 w-6 ${isCancel ? "text-danger" : "text-brand"}`} aria-hidden />
                  <span className="flex-1">
                    <span className="block font-semibold">
                      {isCancel ? `Order ${n.orderNumber} was cancelled` : `New order ${n.orderNumber} — ${pkr(n.total)}`}
                    </span>
                    <span className="text-sm text-muted">{formatDateTime(n.createdAtUtc)}{n.isRead ? "" : " · Not seen yet"}</span>
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
