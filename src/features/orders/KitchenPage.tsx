import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, ChefHat, Clock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/input";
import { ErrorState, problemMessage } from "@/components/shared";
import { elapsedLabel } from "@/lib/format";
import { enumName } from "@/lib/utils";
import { ORDER_STATUS, ORDER_TYPE } from "@/lib/enums";
import { storeApi } from "@/features/store-admin/api";
import { ordersApi } from "./api";

/**
 * Kitchen screen: a deliberately small, high-visibility view fed by
 * GET /orders/kitchen/queue — a need-to-know projection (no prices, no phone
 * numbers). Polls every 30s and pauses while the tab is hidden (TanStack
 * Query does not refetch hidden tabs on interval when focus is lost in
 * practice; we also gate on document visibility via refetchInterval fn).
 */
export default function KitchenPage() {
  const queryClient = useQueryClient();
  const branches = useQuery({ queryKey: ["store", "branches"], queryFn: storeApi.listBranches });
  const [branchId, setBranchId] = useState("");
  const activeBranch = branchId || branches.data?.items[0]?.id || "";
  const queue = useQuery({
    queryKey: ["orders", "kitchen", activeBranch],
    queryFn: () => ordersApi.kitchenQueue(activeBranch),
    enabled: !!activeBranch,
    refetchInterval: () => (document.hidden ? false : 30_000),
  });
  const [err, setErr] = useState<string | null>(null);

  const act = async (orderId: string, target: number) => {
    setErr(null);
    try {
      await ordersApi.kitchenTransition(orderId, target, null);
      await queryClient.invalidateQueries({ queryKey: ["orders", "kitchen", activeBranch] });
    } catch (e) {
      setErr(problemMessage(e));
    }
  };

  return (
    <div className="-m-4 min-h-screen bg-brand-fixed p-4 text-white sm:-m-6 sm:p-6">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h1 className="flex items-center gap-2 text-2xl font-bold">
          <ChefHat className="h-8 w-8" aria-hidden /> Kitchen
        </h1>
        <Select
          aria-label="Branch"
          value={activeBranch}
          onChange={(e) => setBranchId(e.target.value)}
          className="max-w-[240px] border-white/40 bg-brand-fixed text-white"
        >
          {(branches.data?.items ?? []).map((b) => (
            <option key={b.id} value={b.id}>{b.name}</option>
          ))}
        </Select>
      </div>
      {err ? <div className="mb-4"><ErrorState message={err} /></div> : null}
      {queue.isError ? <ErrorState message={problemMessage(queue.error)} onRetry={() => void queue.refetch()} /> : null}
      {queue.data && queue.data.length === 0 ? (
        <p className="rounded-xl bg-white/10 p-8 text-center text-xl">No orders waiting. All caught up.</p>
      ) : null}
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {(queue.data ?? []).map((o) => {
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
              {status === "Confirmed" ? (
                <Button size="lg" className="w-full text-lg" onClick={() => void act(o.id, 2)}>
                  <ChefHat className="h-6 w-6" aria-hidden /> Start cooking
                </Button>
              ) : (
                <Button size="lg" variant="accent" className="w-full text-lg" onClick={() => void act(o.id, 3)}>
                  <CheckCircle2 className="h-6 w-6" aria-hidden /> Food is ready
                </Button>
              )}
            </article>
          );
        })}
      </div>
    </div>
  );
}
