import { visibleRefetchInterval } from "@/lib/polling";
import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, ChefHat, Clock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/input";
import { ErrorState, problemMessage } from "@/components/shared";
import { elapsedLabel } from "@/lib/format";
import { enumName } from "@/lib/utils";
import { ORDER_STATUS, ORDER_TYPE } from "@/lib/enums";
import { usePermissions } from "@/lib/auth/useSession";
import { storeApi } from "@/features/store-admin/api";
import { ordersApi } from "./api";

const LAST_BRANCH_KEY = "dk-kitchen-branch";

/**
 * Kitchen screen: a deliberately small, high-visibility view fed by
 * GET /orders/kitchen/queue — a need-to-know projection (no prices, no phone
 * numbers). Polls every 30s and pauses while the tab is hidden.
 *
 * The queue needs a branchId; the branch list (GET /store/branches)
 * needs store.view, which the Kitchen template now holds (D-146A). For a
 * custom role without store.view we still derive candidate branchIds from
 * live orders (orders.view: Confirmed + Preparing) and remember the
 * last-used branch on this device. Honest limit: branch *names* and a
 * branch with zero live orders cannot be discovered that way.
 */
export default function KitchenPage() {
  const queryClient = useQueryClient();
  const { can } = usePermissions();
  const canReadStore = can("store.view");
  const canAct = can("kitchen.update");
  const branches = useQuery({
    queryKey: ["store", "branches"],
    queryFn: storeApi.listBranches,
    enabled: canReadStore,
  });
  // Branch discovery for kitchen-only users (see B1 note above).
  const liveConfirmed = useQuery({
    queryKey: ["orders", "list", "kitchen-branch-discovery", "1"],
    queryFn: () => ordersApi.list({ status: "1", page: 1 }),
    enabled: !canReadStore && can("orders.view"),
    refetchInterval: visibleRefetchInterval(30_000),
  });
  const livePreparing = useQuery({
    queryKey: ["orders", "list", "kitchen-branch-discovery", "2"],
    queryFn: () => ordersApi.list({ status: "2", page: 1 }),
    enabled: !canReadStore && can("orders.view"),
    refetchInterval: visibleRefetchInterval(30_000),
  });
  const [branchId, setBranchId] = useState("");
  const remembered = useMemo(() => {
    try {
      return window.localStorage.getItem(LAST_BRANCH_KEY) ?? "";
    } catch {
      return "";
    }
  }, []);
  const derivedBranchIds = useMemo(() => {
    const ids = new Set<string>();
    for (const o of [...(liveConfirmed.data?.items ?? []), ...(livePreparing.data?.items ?? [])])
      if (o.branchId) ids.add(o.branchId);
    if (remembered) ids.add(remembered);
    return [...ids];
  }, [liveConfirmed.data, livePreparing.data, remembered]);

  const namedBranches = branches.data?.items ?? [];
  const activeBranch =
    branchId ||
    namedBranches[0]?.id ||
    (remembered && derivedBranchIds.includes(remembered) ? remembered : "") ||
    derivedBranchIds[0] ||
    "";
  const queue = useQuery({
    queryKey: ["orders", "kitchen", activeBranch],
    queryFn: () => ordersApi.kitchenQueue(activeBranch),
    enabled: !!activeBranch,
    refetchInterval: visibleRefetchInterval(30_000),
  });
  const [err, setErr] = useState<string | null>(null);

  const chooseBranch = (id: string) => {
    setBranchId(id);
    try {
      window.localStorage.setItem(LAST_BRANCH_KEY, id);
    } catch {
      /* device storage unavailable — selection still applies for this visit */
    }
  };

  const act = async (orderId: string, target: number) => {
    setErr(null);
    try {
      await ordersApi.kitchenTransition(orderId, target, null);
      await queryClient.invalidateQueries({ queryKey: ["orders", "kitchen", activeBranch] });
    } catch (e) {
      setErr(problemMessage(e));
    }
  };

  const discovering = !canReadStore && (liveConfirmed.isLoading || livePreparing.isLoading);
  const discoveryError = !canReadStore && (liveConfirmed.isError || livePreparing.isError);

  return (
    <div className="-m-4 min-h-screen bg-brand-fixed p-4 text-white sm:-m-6 sm:p-6">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h1 className="flex items-center gap-2 text-2xl font-bold">
          <ChefHat className="h-8 w-8" aria-hidden /> Kitchen
        </h1>
        {namedBranches.length > 0 || derivedBranchIds.length > 1 ? (
          <Select
            aria-label="Branch"
            value={activeBranch}
            onChange={(e) => chooseBranch(e.target.value)}
            className="max-w-[240px] border-white/40 bg-brand-fixed text-white"
          >
            {namedBranches.length > 0
              ? namedBranches.map((b) => (
                  <option key={b.id} value={b.id}>{b.name}</option>
                ))
              : derivedBranchIds.map((id, i) => (
                  <option key={id} value={id}>
                    Branch {i + 1} (…{id.slice(-6)})
                  </option>
                ))}
          </Select>
        ) : null}
      </div>
      {err ? <div className="mb-4"><ErrorState message={err} /></div> : null}
      {branches.isError ? (
        <div className="mb-4">
          <ErrorState message={problemMessage(branches.error)} onRetry={() => void branches.refetch()} />
        </div>
      ) : null}
      {discoveryError ? (
        <div className="mb-4">
          <ErrorState
            message={problemMessage(liveConfirmed.error ?? livePreparing.error)}
            onRetry={() => {
              void liveConfirmed.refetch();
              void livePreparing.refetch();
            }}
          />
        </div>
      ) : null}
      {queue.isError ? <ErrorState message={problemMessage(queue.error)} onRetry={() => void queue.refetch()} /> : null}
      {!activeBranch && !discovering && !discoveryError ? (
        <p className="rounded-xl bg-white/10 p-8 text-center text-xl">
          {canReadStore
            ? "No branch yet. Once the owner adds a branch, its kitchen orders will appear here."
            : "No branch found yet. This screen finds your branch from live orders — when an order is accepted, it will appear here. If orders are waiting and nothing shows, ask the owner to check your kitchen access."}
        </p>
      ) : null}
      {discovering && !activeBranch ? (
        <p role="status" className="rounded-xl bg-white/10 p-8 text-center text-xl">Finding your branch…</p>
      ) : null}
      {queue.data?.hasMore ? (
        <p className="mb-4 rounded-xl bg-white/10 p-4 text-center">
          Showing the oldest {queue.data.orders.length} of {queue.data.totalCount} orders. Finish
          some and newer orders will appear.
        </p>
      ) : null}
      {queue.data && queue.data.orders.length === 0 ? (
        <p className="rounded-xl bg-white/10 p-8 text-center text-xl">No orders waiting. All caught up.</p>
      ) : null}
      {!canAct && (queue.data?.orders.length ?? 0) > 0 ? (
        <p className="mb-4 rounded-xl bg-white/10 p-4 text-center">
          You can see the queue, but your access does not include starting or finishing orders.
        </p>
      ) : null}
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {(queue.data?.orders ?? []).map((o) => {
          const status = enumName(o.status, ORDER_STATUS);
          return (
            <article key={o.id} className="rounded-2xl bg-surface p-4 text-ink shadow">
              <div className="mb-2 flex items-center justify-between">
                <span className="text-2xl font-bold">
                  <bdi>{o.orderNumber}</bdi>
                </span>
                <span className="flex items-center gap-1 text-base font-medium text-warning">
                  <Clock className="h-5 w-5" aria-hidden /> {elapsedLabel(o.createdAtUtc)}
                </span>
              </div>
              <p className="mb-2 text-base text-muted">
                {o.customerName} · {enumName(o.orderType, ORDER_TYPE)} · {status === "Confirmed" ? "Accepted — not started" : "Cooking"}
              </p>
              <ul className="mb-3 space-y-1 text-lg">
                {o.items.map((item) => (
                  <li key={item.id}>
                    <bdi className="font-bold">{item.quantity} ×</bdi> {item.productName}
                    {item.variantName ? ` (${item.variantName})` : ""}
                    {item.modifiers.length > 0 ? (
                      <span className="block ps-6 text-base text-muted">{item.modifiers.map((m) => m.modifierName).join(", ")}</span>
                    ) : null}
                    {item.notes ? <span className="block ps-6 text-base text-muted">Note: {item.notes}</span> : null}
                    {item.prepNotes ? <span className="block ps-6 text-base font-medium text-warning">{item.prepNotes}</span> : null}
                  </li>
                ))}
              </ul>
              {o.notes ? <p className="mb-3 text-base text-muted">Order note: {o.notes}</p> : null}
              {canAct ? (
                status === "Confirmed" ? (
                  <Button size="lg" className="w-full text-lg" onClick={() => void act(o.id, 2)}>
                    <ChefHat className="h-6 w-6" aria-hidden /> Start cooking
                  </Button>
                ) : (
                  <Button size="lg" variant="accent" className="w-full text-lg" onClick={() => void act(o.id, 3)}>
                    <CheckCircle2 className="h-6 w-6" aria-hidden /> Food is ready
                  </Button>
                )
              ) : null}
            </article>
          );
        })}
      </div>
    </div>
  );
}
