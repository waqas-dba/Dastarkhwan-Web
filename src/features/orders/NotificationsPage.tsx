import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { BellRing, CheckCheck, OctagonX } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SkeletonPage } from "@/components/ui/misc";
import { PageHeader, ErrorState, EmptyState, problemMessage } from "@/components/shared";
import { formatDateTime, pkr } from "@/lib/format";
import { dineInTableLabel, orderChannelLabel, orderTypeLabel } from "./model";
import { ordersApi } from "./api";
import { ShowMeHow } from "@/features/tutorials/Tutorials";
import { useBranch } from "@/lib/branch/BranchContext";
import { qk } from "@/lib/api/queryKeys";

const PAGE_SIZE = 50;

/** Order-alert inbox (new orders + cancellations). The backend stores facts
 *  (kind, order, total) — the words are rendered here. Read state is
 *  per-user on the server. Paged: older alerts stay reachable.
 *  "Mark all as seen" is the set-based POST /orders/notifications/read-all
 *  (one call, idempotent) — never a page walk of single mark-reads. */
export default function NotificationsPage() {
  const queryClient = useQueryClient();
  // Same working-branch scope as the shell badge and dashboard count:
  // explicit branchId in the read AND in the key, so switching branch
  // never shows the previous branch's alerts from cache.
  const { selectedBranchId } = useBranch();
  const [page, setPage] = useState(1);
  useEffect(() => {
    setPage(1);
  }, [selectedBranchId]);
  const [marking, setMarking] = useState(false);
  const [markError, setMarkError] = useState<string | null>(null);
  const markOne = async (id: string) => {
    try {
      await ordersApi.markRead(id);
      await queryClient.invalidateQueries({ queryKey: ["orders", "notifications"] });
    } catch {
      setMarkError("That alert could not be marked as seen. It will still show as not seen.");
    }
  };
  const list = useQuery({
    queryKey: qk.notifications(page, selectedBranchId),
    queryFn: () => ordersApi.notifications(page, selectedBranchId ?? undefined),
  });

  const markAll = async () => {
    setMarking(true);
    setMarkError(null);
    try {
      await ordersApi.markAllRead();
      await queryClient.invalidateQueries({ queryKey: ["orders", "notifications"] });
    } catch (e) {
      // Say so plainly: silently re-enabling the button looks exactly
      // like success to someone who cannot re-read the list (R2-FE-07).
      // The unread styling stays truthful either way.
      setMarkError(`Could not mark as seen. Please try again. (${problemMessage(e)})`);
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
        subtitle="New, cancelled, rejected and ready orders, rider and cash alerts."
        action={
          <Button variant="outline" className="min-h-touch sm:min-h-[38px]" disabled={marking} onClick={() => void markAll()}>
            <CheckCheck className="h-5 w-5" aria-hidden /> {marking ? "Marking…" : "Mark all as seen"}
          </Button>
        }
      />
      <ShowMeHow section="alerts" />
      {markError ? (
        <p className="mb-3 rounded-control bg-danger/10 px-3 py-2 text-base font-medium text-danger" role="alert">
          {markError}
        </p>
      ) : null}
      {items.length === 0 ? (
        <EmptyState title="Nothing new" body="When a new order arrives, it will show here." />
      ) : (
        <ul className="space-y-2">
          {items.map((n) => {
            const kind = Number(n.kind);
            const isCancel = kind === 1 || kind === 2 || kind === 5;
            const headline =
              kind === 1 ? `Order ${n.orderNumber} was cancelled`
              : kind === 2 ? `Order ${n.orderNumber} was rejected`
              : kind === 3 ? `Order ${n.orderNumber} is ready`
              : kind === 4 ? `Rider assigned for order ${n.orderNumber}`
              : kind === 5 ? `Cash collection failed for order ${n.orderNumber}`
              : `New order ${n.orderNumber}${dineInTableLabel(n) ? ` — ${dineInTableLabel(n)}` : ""} — ${pkr(n.total)}`;
            return (
              <li key={n.id}>
                <Link
                  to={`/app/orders/${n.orderId}`}
                  onClick={() => void markOne(n.id)}
                  className={`flex min-h-touchxl items-start gap-3 rounded-card border p-4 ${n.isRead ? "border-line bg-surface" : "border-2 border-brand bg-brand-soft/60"}`}
                >
                  {isCancel ? (
                    <OctagonX className="mt-0.5 h-7 w-7 shrink-0 text-danger" aria-hidden />
                  ) : (
                    <BellRing className="mt-0.5 h-7 w-7 shrink-0 text-brand" aria-hidden />
                  )}
                  <span className="flex-1">
                    <span className="block text-base font-semibold">
                      {headline}
                    </span>
                    {n.isPossibleDuplicate ? (
                      <span className="block text-base font-medium text-warning">Maybe a repeat order — please check</span>
                    ) : null}
                    <span className="text-base text-muted">
                      {formatDateTime(n.createdAtUtc)}
                      {n.branchName ? ` · ${n.branchName}` : ""}
                      {n.channel != null ? ` · ${orderChannelLabel(n.channel)}` : ""}
                      {dineInTableLabel(n)
                        ? ` · ${dineInTableLabel(n)}`
                        : n.orderType != null
                          ? ` · ${orderTypeLabel(n.orderType)}`
                          : ""}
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
          <Button variant="outline" className="min-h-touch sm:min-h-[38px]" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>Previous</Button>
          <span className="text-base text-muted" role="status">
            Showing {(page - 1) * PAGE_SIZE + 1}–{(page - 1) * PAGE_SIZE + items.length} of{" "}
            {total} alerts · page {page} of {Math.ceil(total / PAGE_SIZE)}
          </span>
          <Button variant="outline" className="min-h-touch sm:min-h-[38px]" disabled={page * PAGE_SIZE >= total} onClick={() => setPage((p) => p + 1)}>Next</Button>
        </div>
      ) : null}
    </div>
  );
}
