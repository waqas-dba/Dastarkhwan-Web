import { useEffect, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { originState } from "@/lib/navigation/origin";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { BellRing, CheckCheck, OctagonX } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SkeletonPage } from "@/components/ui/misc";
import { PageHeader, ErrorState, EmptyState, problemMessage, Pager } from "@/components/shared";
import { formatDateTime, pkr } from "@/lib/format";
import { dineInTableLabel, orderChannelLabel, orderTypeLabel } from "./model";
import { ageLabel, orderAgeMinutes, unacceptedThresholdMinutes } from "./urgency";
import { ordersApi } from "./api";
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
  const location = useLocation();
  // Same working-branch scope as the shell badge and dashboard count:
  // explicit branchId in the read AND in the key, so switching branch
  // never shows the previous branch's alerts from cache.
  const { selectedBranchId, selectedBranch, branches } = useBranch();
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
  // ORD-UX-01: one row per alert id — a replayed page/refetch overlap
  // never shows the same alert twice.
  const items = [...new Map((list.data?.items ?? []).map((n) => [n.id, n])).values()];
  const total = list.data?.totalCount ?? 0;

  return (
    <div>
      <PageHeader
        title="Order alerts"
        subtitle="New, cancelled, rejected and ready orders, rider and cash alerts."
        scope={`Working branch: ${selectedBranch?.name ?? (branches?.length === 1 ? branches[0]!.name : "All branches")}`}
        action={
          <Button variant="outline" className="min-h-touch lg:min-h-control" disabled={marking} onClick={() => void markAll()}>
            <CheckCheck className="h-5 w-5" aria-hidden /> {marking ? "Marking…" : "Mark all as seen"}
          </Button>
        }
      />
      {markError ? (
        <p className="mb-3 rounded-control bg-danger/10 px-3 py-2 text-base font-medium text-danger" role="alert">
          {markError}
        </p>
      ) : null}
      {items.length === 0 ? (
        <EmptyState kind="waiting" title="Nothing new" body="When a new order arrives, it will show here." />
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
            // Overdue means the ORDER is still unanswered — the
            // current status rides the alert row now. An answered
            // order never claims "waiting" just because this person
            // has not opened the alert; unknown status (older
            // backend / order gone) says only what is known.
            const stillWaiting =
              n.orderStatus === 0 || n.orderStatus === "0" ||
              n.orderStatus === "PendingConfirmation";
            const statusKnown = n.orderStatus !== null && n.orderStatus !== undefined;
            const overdue =
              kind === 0 && !n.isRead &&
              orderAgeMinutes(n.createdAtUtc) >= unacceptedThresholdMinutes() &&
              (stillWaiting || !statusKnown);
            return (
              <li key={n.id}>
                <Link
                  to={`/app/orders/${n.orderId}`}
                  state={originState(`${location.pathname}${location.search}`, "Order alerts")}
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
                    {overdue ? (
                      <span className="block text-base font-bold text-danger" role="alert">
                        {stillWaiting
                          ? `Waiting too long — still not accepted after ${unacceptedThresholdMinutes()} minutes. Open it now.`
                          : `Not seen by you for over ${unacceptedThresholdMinutes()} minutes — it may already have been answered. Open it to check.`}
                      </span>
                    ) : null}
                    {kind !== 0 ? (
                      <span className="block text-base font-medium text-ink">{pkr(n.total)}</span>
                    ) : null}
                    {n.isPossibleDuplicate ? (
                      <span className="block text-base font-medium text-warning">Maybe a repeat order — please check</span>
                    ) : null}
                    <span className="text-base text-muted">
                      {formatDateTime(n.createdAtUtc)} · {ageLabel(n.createdAtUtc)}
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
      <Pager page={page} pageSize={PAGE_SIZE} totalCount={total} shownCount={items.length} noun="alerts" onPage={setPage} />
    </div>
  );
}
